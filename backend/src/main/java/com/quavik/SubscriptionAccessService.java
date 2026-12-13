package com.quavik;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;

/** Read-only, clock- and payment-mode-scoped paid invoice evidence; no GET grants. */
@Service
public class SubscriptionAccessService {
  private final Db db;
  private final RazorpayProperties mode;
  private final Clock clock;

  public SubscriptionAccessService(Db db, RazorpayProperties mode, Clock clock) {
    this.db = db;
    this.mode = mode;
    this.clock = clock;
  }

  public String tier(String owner) {
    var rows =
        db.rows(
            "select s.plan_id from plan_subscriptions s join subscription_invoices i on"
                + " i.subscription_id=s.id join subscription_payments p on"
                + " p.provider_invoice_id=i.provider_invoice_id where s.account_id=? and"
                + " s.provider_mode=? and i.state='PAID' and p.state='CAPTURED' and"
                + " i.period_start<=? and i.period_end>? and i.paid_at<=? and i.verified_at<=?"
                + " order by case when s.plan_id='quavik-max' then 0 else 1 end,i.period_end desc"
                + " limit 1",
            owner,
            mode.selectedMode(),
            now(),
            now(),
            now(),
            now());
    return rows.isEmpty() ? "free" : rows.getFirst().get("planId").toString();
  }

  OffsetDateTime now() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  public String paidUntil(String id) {
    var r =
        db.one(
            "select max(i.period_end) as paid_until from subscription_invoices i join"
                + " subscription_payments p on p.provider_invoice_id=i.provider_invoice_id where"
                + " i.subscription_id=? and i.state='PAID' and p.state='CAPTURED' and"
                + " i.period_start<=? and i.period_end>? and i.paid_at<=? and i.verified_at<=?",
            id,
            now(),
            now(),
            now(),
            now());
    return r.get("paidUntil") == null ? null : r.get("paidUntil").toString();
  }
}
