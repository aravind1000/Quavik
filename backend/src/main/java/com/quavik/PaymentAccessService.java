package com.quavik;

import java.util.*;
import org.springframework.stereotype.Service;

/** A mode switch cannot promote test purchases to live access. Source-less grants are manual. */
@Service
public class PaymentAccessService {
  static final String ELIGIBLE =
      "e.active=true and (e.source_order is null or exists (select 1 from payment_orders po where"
          + " po.account_id=e.account_id and po.product_id=e.product_id and po.state='PAID' and"
          + " ((po.provider='RAZORPAY' and po.provider_mode=?) or (po.provider='LEGACY' and"
          + " ?='TEST'))))";
  private final Db db;
  private final RazorpayProperties properties;
  private final SubscriptionAccessService subscriptions;

  @org.springframework.beans.factory.annotation.Autowired
  public PaymentAccessService(
      Db db, RazorpayProperties properties, SubscriptionAccessService subscriptions) {
    this.db = db;
    this.properties = properties;
    this.subscriptions = subscriptions;
  }

  public PaymentAccessService(Db db, RazorpayProperties properties) {
    this(
        db, properties, new SubscriptionAccessService(db, properties, java.time.Clock.systemUTC()));
  }

  public boolean active(String owner, String product) {
    var owned = ids(directProducts(owner));
    String tier = subscriptions.tier(owner);
    return active(owned, product)
        || switch (product) {
          case "incident-pack", "quavik-plus" -> !tier.equals("free");
          case "company-pass", "quavik-max" -> tier.equals("quavik-max");
          default -> false;
        };
  }

  public String grandfatheredTier(String owner) {
    var owned = ids(directProducts(owner));
    if (active(owned, "quavik-max") || active(owned, "quavik-max-upgrade")) return "quavik-max";
    if (active(owned, "quavik-plus")) return "quavik-plus";
    return "free";
  }

  private Set<String> ids(List<Map<String, Object>> rows) {
    var ids = new HashSet<String>();
    rows.forEach(r -> ids.add(r.get("id").toString()));
    return ids;
  }

  private boolean active(Set<String> owned, String product) {
    boolean plus = owned.contains("quavik-plus");
    boolean max = owned.contains("quavik-max") || (plus && owned.contains("quavik-max-upgrade"));
    return switch (product) {
      case "incident-pack" -> owned.contains(product) || plus || max;
      case "company-pass" -> owned.contains(product) || max;
      case "quavik-max-upgrade" -> plus && owned.contains(product);
      default -> owned.contains(product);
    };
  }

  private List<Map<String, Object>> directProducts(String owner) {
    String mode = properties.selectedMode();
    return db.rows(
        "select p.id,p.title from entitlements e join products p on p.id=e.product_id where"
            + " e.account_id=? and "
            + ELIGIBLE
            + " order by p.id",
        owner,
        mode,
        mode);
  }

  public List<Map<String, Object>> products(String owner) {
    var rows = directProducts(owner);
    var owned = ids(rows);
    return rows.stream().filter(r -> active(owned, r.get("id").toString())).toList();
  }

  public List<Map<String, Object>> entitlements(String owner) {
    var owned = ids(directProducts(owner));
    return db
        .rows("select product_id,updated_at from entitlements where account_id=?", owner)
        .stream()
        .map(
            row -> {
              var result = new LinkedHashMap<>(row);
              result.put("active", active(owned, row.get("productId").toString()));
              return (Map<String, Object>) result;
            })
        .toList();
  }
}
