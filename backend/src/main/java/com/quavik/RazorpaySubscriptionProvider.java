package com.quavik;

import static com.quavik.Db.*;

import java.net.URI;
import java.time.Clock;
import java.util.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/** Fixed official API; only the package-private TEST constructor permits a loopback fixture. */
@Component
public class RazorpaySubscriptionProvider implements SubscriptionProvider {
  private final RazorpayPaymentProvider transport;
  private final SubscriptionSettings settings;

  @Autowired
  public RazorpaySubscriptionProvider(
      RazorpayProperties keys,
      AppProperties app,
      Db db,
      Clock clock,
      SubscriptionSettings settings) {
    this(new RazorpayPaymentProvider(keys, app, db, clock), settings);
  }

  private RazorpaySubscriptionProvider(
      RazorpayPaymentProvider transport, SubscriptionSettings settings) {
    this.transport = transport;
    this.settings = settings;
  }

  RazorpaySubscriptionProvider(
      RazorpayProperties keys,
      AppProperties app,
      Db db,
      Clock clock,
      SubscriptionSettings settings,
      URI base) {
    this(new RazorpayPaymentProvider(keys, app, db, clock, base), settings);
  }

  public boolean configured() {
    return settings.enabled() && transport.configured();
  }

  public boolean operational() {
    return transport.configured();
  }

  public String mode() {
    return transport.mode();
  }

  public String unavailableReason() {
    return !settings.enabled()
        ? "Recurring subscriptions are not enabled. Existing paid access is retained."
        : transport.unavailableReason();
  }

  public Map<String, Object> createPlan(Map<String, Object> s, String mapping) {
    return transport.request(
        "POST",
        "plans",
        Map.of(
            "period",
            "monthly",
            "interval",
            s.get("termMonths"),
            "item",
            Map.of(
                "name",
                s.get("planName") + " / " + s.get("termMonths") + " months",
                "description",
                "Quavik recurring learning plan. AI interview credits are separate.",
                "amount",
                s.get("priceMinor"),
                "currency",
                "INR"),
            "notes",
            Map.of(
                "quavikPlanVersion",
                mapping,
                "offerId",
                s.get("offerId"),
                "offerVersion",
                s.get("offerVersion").toString(),
                "mode",
                mode())));
  }

  public Map<String, Object> createSubscription(Map<String, Object> s, String plan) {
    return transport.request(
        "POST",
        "subscriptions",
        Map.of(
            "plan_id",
            id(plan, "plan_"),
            "quantity",
            1,
            "total_count",
            s.get("totalCycles"),
            "customer_notify",
            false,
            "notes",
            Map.of(
                "quavikSubscriptionId",
                s.get("id"),
                "offerId",
                s.get("offerId"),
                "offerVersion",
                s.get("offerVersion").toString(),
                "mode",
                mode())));
  }

  static String id(String id, String prefix) {
    return RazorpayPaymentProvider.providerId(id, prefix);
  }

  private static int skip(int skip) {
    if (skip < 0 || skip > 1200) throw error(400, "Invalid provider pagination");
    return skip;
  }

  public Map<String, Object> plan(String id) {
    return transport.request("GET", "plans/" + id(id, "plan_"), null);
  }

  public Map<String, Object> plans(int offset) {
    return transport.request("GET", "plans?count=100&skip=" + skip(offset), null);
  }

  public Map<String, Object> subscription(String id) {
    return transport.request("GET", "subscriptions/" + id(id, "sub_"), null);
  }

  public Map<String, Object> subscriptions(String plan, int offset) {
    return transport.request(
        "GET",
        "subscriptions?plan_id=" + id(plan, "plan_") + "&count=100&skip=" + skip(offset),
        null);
  }

  public Map<String, Object> invoices(String sub, int offset) {
    return transport.request(
        "GET",
        "invoices?subscription_id=" + id(sub, "sub_") + "&count=100&skip=" + skip(offset),
        null);
  }

  public Map<String, Object> invoice(String id) {
    return transport.request("GET", "invoices/" + id(id, "inv_"), null);
  }

  public Map<String, Object> payment(String id) {
    return transport.payment(id);
  }

  public Map<String, Object> refunds(String id) {
    return transport.refunds(id);
  }

  public Map<String, Object> refund(String id) {
    return transport.refund(id);
  }

  public Map<String, Object> dispute(String id) {
    return transport.dispute(id);
  }

  public Map<String, Object> cancel(String id, boolean end) {
    return transport.request(
        "POST", "subscriptions/" + id(id, "sub_") + "/cancel", Map.of("cancel_at_cycle_end", end));
  }

  public Map<String, Object> verifyEvent(byte[] bytes, String signature) {
    return transport.verifyEvent(bytes, signature);
  }
}
