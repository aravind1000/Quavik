package com.quavik;

import jakarta.annotation.PreDestroy;
import java.time.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Bounded background recovery uses a separate daemon so network waits never block interview ticks.
 */
@Component
public class SubscriptionReconciliationWorker {
  private final Db db;
  private final SubscriptionService service;
  private final SubscriptionProvider provider;
  private final Clock clock;

  @Value("${quavik.interview.scheduling-enabled:true}")
  boolean scheduling = true;

  @Value("${quavik.subscriptions.jobs-enabled:true}")
  boolean enabled = true;

  private final AtomicBoolean running = new AtomicBoolean();
  private final ExecutorService executor =
      Executors.newSingleThreadExecutor(
          r -> {
            Thread t = new Thread(r, "subscription-recovery");
            t.setDaemon(true);
            return t;
          });

  public SubscriptionReconciliationWorker(
      Db db, SubscriptionService service, SubscriptionProvider provider, Clock clock) {
    this.db = db;
    this.service = service;
    this.provider = provider;
    this.clock = clock;
  }

  @Scheduled(fixedDelay = 60000)
  public void tick() {
    if (!scheduling || !enabled || !provider.operational() || !running.compareAndSet(false, true))
      return;
    executor.submit(
        () -> {
          try {
            runOnce();
          } finally {
            running.set(false);
          }
        });
  }

  void runOnce() {
    if (!provider.operational()) return;
    var now = clock.instant().atOffset(ZoneOffset.UTC);
    var due =
        db.rows(
            "select id,account_id from plan_subscriptions where provider_mode=? and"
                + " provider_subscription_id is not null and active_account_id is not null and"
                + " (operation_until is null or operation_until<=?) and (reconciled_at is null or"
                + " reconciled_at<?) order by coalesce(reconciled_at,created_at),id limit 3",
            provider.mode(),
            now,
            now.minusMinutes(5));
    for (var row : due) {
      if (Thread.currentThread().isInterrupted()) return;
      try {
        service.reconcile(row.get("accountId").toString(), row.get("id").toString());
      } catch (RuntimeException unavailable) {
        /* Persisted lease/cooldown and paid-period expiry remain authoritative. No raw provider logs. */
      }
    }
  }

  @PreDestroy
  void close() {
    executor.shutdownNow();
  }
}
