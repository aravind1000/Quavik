package com.quavik;

import java.util.*;

final class RazorpayTestFixtures {
  static Map<String, Object> link(Db db, String id) {
    var r = db.one("select * from payment_orders where id=?", id);
    var m = new LinkedHashMap<String, Object>();
    m.put("id", "plink_" + id.replace("-", ""));
    m.put("reference_id", id);
    m.put("amount", r.get("priceMinor"));
    m.put("currency", r.get("currency"));
    m.put("accept_partial", false);
    m.put("short_url", "https://rzp.io/i/" + id.replace("-", ""));
    m.put(
        "notes",
        Map.of("orderId", id, "productId", r.get("productId"), "mode", r.get("providerMode")));
    m.put("order_id", "order_" + id.replace("-", ""));
    m.put("status", "created");
    m.put("amount_paid", 0);
    m.put("payments", List.of());
    return m;
  }
}
