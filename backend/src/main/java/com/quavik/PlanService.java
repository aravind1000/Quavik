package com.quavik;

import static com.quavik.Db.*;

import java.util.*;
import org.springframework.stereotype.Service;

/**
 * Capabilities combine grandfathered purchases and currently verified paid subscription periods.
 */
@Service
public class PlanService {
  public static final Set<String> PRODUCTS =
      Set.of("quavik-plus", "quavik-max", "quavik-max-upgrade");
  private final Db db;
  private final PaymentAccessService access;
  private final SubscriptionProvider provider;
  private final SubscriptionCatalogueService offers;
  private final SubscriptionService subscriptions;

  public PlanService(
      Db db,
      PaymentAccessService access,
      SubscriptionProvider provider,
      SubscriptionCatalogueService offers,
      SubscriptionService subscriptions) {
    this.db = db;
    this.access = access;
    this.provider = provider;
    this.offers = offers;
    this.subscriptions = subscriptions;
  }

  public String effective(String owner) {
    if (access.active(owner, "quavik-max") || access.active(owner, "quavik-max-upgrade"))
      return "quavik-max";
    if (access.active(owner, "quavik-plus")) return "quavik-plus";
    return "free";
  }

  public boolean incidentAccess(String owner) {
    return access.active(owner, "incident-pack");
  }

  public Map<String, Object> focus(String owner) {
    return focusRow(effective(owner));
  }

  private Map<String, Object> focusRow(String plan) {
    var r = db.one("select * from plan_tiers where id=?", plan);
    var out = new LinkedHashMap<String, Object>();
    out.put("planId", plan);
    out.put("planName", r.get("name"));
    for (String k :
        List.of(
            "maxStartsPerDay",
            "maxMinutes",
            "historyDays",
            "exportAllowed",
            "routinesAllowed",
            "maxRoutines")) out.put(k, r.get(k));
    out.put("dailyLimitSeconds", 28800);
    return out;
  }

  public Map<String, Object> catalogue() {
    var plans = new ArrayList<Map<String, Object>>();
    for (var r : db.rows("select * from plan_tiers order by max_starts_per_day")) {
      String id = r.get("id").toString();
      var item = new LinkedHashMap<String, Object>();
      for (String k : List.of("id", "name", "description", "featured")) item.put(k, r.get(k));
      var prices = offers.offers(id);
      item.put("offers", prices);
      item.put("priceMinor", prices.isEmpty() ? 0 : prices.getFirst().get("priceMinor"));
      item.put("editVersion", prices.isEmpty() ? 0 : prices.getFirst().get("editVersion"));
      item.put("currency", "INR");
      item.put("focus", focusRow(id));
      item.put("incidentAccess", id.equals("free") ? "FIRST" : "ALL");
      item.put("companyAccess", id.equals("quavik-max"));
      plans.add(item);
    }
    return Map.of(
        "plans",
        plans,
        "paymentAvailable",
        provider.configured(),
        "paymentMode",
        provider.mode(),
        "paymentUnavailableReason",
        Objects.toString(provider.unavailableReason(), ""),
        "pricingNote",
        "Auto-renews at the selected 1, 6 or 12 month interval, for at most ten years. Cancel"
            + " renewal to keep verified paid access until its period ends. AI interview credits"
            + " are separate. Previous one-time purchases keep their original access.");
  }

  public Map<String, Object> mine(String owner) {
    String id = effective(owner);
    var m = new LinkedHashMap<String, Object>();
    m.put("planId", id);
    m.put("planName", focusRow(id).get("planName"));
    m.put("focus", focusRow(id));
    m.put("ownedProductIds", access.products(owner).stream().map(p -> p.get("id")).toList());
    m.put("incidentAccess", access.active(owner, "incident-pack") ? "ALL" : "FIRST");
    m.put("companyAccess", access.active(owner, "company-pass"));
    m.put("paymentMode", provider.mode());
    m.put("paymentAvailable", provider.configured());
    m.put("paymentUnavailableReason", Objects.toString(provider.unavailableReason(), ""));
    m.put("grandfathered", subscriptions.grandfathered(owner));
    m.put("subscriptionPurchaseAllowed", subscriptions.purchaseAllowed(owner));
    m.put("currentSubscription", subscriptions.current(owner));
    m.put("upgradeEligible", false);
    for (String k :
        List.of("upgradeProductId", "upgradePriceMinor", "upgradeCurrency", "upgradeEditVersion"))
      m.put(k, null);
    m.put(
        "notice",
        "Existing one-time purchases retain their capabilities. A recurring tier is active only"
            + " during a verified, unrefunded paid billing period. Changing a recurring plan"
            + " requires cancellation and waiting until the current paid period ends. AI interview"
            + " credits are separate.");
    return m;
  }

  public void checkout(String owner, String product, Integer version) {
    if (PRODUCTS.contains(product))
      throw error(410, "New one-time plans are retired; choose a recurring subscription");
  }

  public Map<String, Object> pricing() {
    var result = new LinkedHashMap<>(catalogue());
    result.put("version", db.one("select version from plan_pricing where id=1").get("version"));
    return result;
  }

  public Map<String, Object> pricing(String owner, Map<String, Object> body) {
    offers.pricing(owner, body);
    return pricing();
  }

  /** Retained only for compatibility with the retired checkout error handler. */
  public static final class PriceChanged extends RuntimeException {}
}
