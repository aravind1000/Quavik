package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SubscriptionCatalogueService {
  private final Db db;
  private final Clock clock;
  private final ContentService content;

  public SubscriptionCatalogueService(Db db, Clock clock, ContentService content) {
    this.db = db;
    this.clock = clock;
    this.content = content;
  }

  public List<Map<String, Object>> offers(String plan) {
    var rows =
        db.rows(
            "select o.id,o.plan_id,o.term_months,v.price_minor,v.currency,v.version as edit_version"
                + " from subscription_offers o join subscription_offer_versions v on"
                + " v.offer_id=o.id and v.version=o.current_version where o.plan_id=? and"
                + " o.enabled=true order by o.term_months",
            plan);
    int monthly = rows.isEmpty() ? 0 : ((Number) rows.getFirst().get("priceMinor")).intValue();
    return rows.stream()
        .map(
            r -> {
              var v = new LinkedHashMap<>(r);
              int term = ((Number) r.get("termMonths")).intValue(),
                  amount = ((Number) r.get("priceMinor")).intValue();
              long baseline = (long) monthly * term;
              v.put("monthlyBaselineMinor", monthly);
              v.put("baselineTermMinor", baseline);
              v.put(
                  "savingPercent",
                  baseline == 0 ? 0 : Math.max(0, (baseline - amount) * 100 / baseline));
              v.put("autoRenew", true);
              v.put("totalCycles", 120 / term);
              return (Map<String, Object>) v;
            })
        .toList();
  }

  @Transactional
  public void pricing(String actor, Map<String, Object> b) {
    InterviewCreditService.only(b, Set.of("expectedVersion", "offers"));
    db.one("select id from accounts where id=? for update", actor);
    var version = db.one("select version from plan_pricing where id=1 for update");
    if (InterviewCreditService.number(b, "expectedVersion", 0, Integer.MAX_VALUE)
        != ((Number) version.get("version")).intValue())
      throw error(409, "Plan pricing changed; reload before saving");
    if (!(b.get("offers") instanceof List<?> list) || list.size() != 6)
      throw error(400, "Exactly six subscription offers are required");
    var prices = new TreeMap<String, Integer>();
    for (Object raw : list) {
      if (!(raw instanceof Map<?, ?> m)
          || m.size() != 2
          || !m.containsKey("id")
          || !m.containsKey("priceMinor")
          || !(m.get("id") instanceof String id))
        throw error(400, "Each offer requires id and priceMinor only");
      @SuppressWarnings("unchecked")
      var item = (Map<String, Object>) m;
      int price = InterviewCreditService.number(item, "priceMinor", 100, 100000000);
      if (prices.putIfAbsent(id, price) != null) throw error(400, "Duplicate offer");
    }
    var ids =
        db.rows("select id from subscription_offers order by id").stream()
            .map(r -> r.get("id").toString())
            .toList();
    if (!prices.keySet().equals(new TreeSet<>(ids)))
      throw error(400, "Unknown or missing subscription offer");
    for (String id : ids) {
      var o = db.one("select current_version from subscription_offers where id=? for update", id);
      int next = ((Number) o.get("currentVersion")).intValue() + 1;
      db.update(
          "insert into"
              + " subscription_offer_versions(offer_id,version,price_minor,currency,created_at)"
              + " values(?,?,?,'INR',?)",
          id,
          next,
          prices.get(id),
          clock.instant().atOffset(ZoneOffset.UTC));
      db.update("update subscription_offers set current_version=? where id=?", next, id);
    }
    db.update(
        "update plan_pricing set version=version+1,updated_at=? where id=1",
        clock.instant().atOffset(ZoneOffset.UTC));
    content.audit(
        actor,
        "SUBSCRIPTION_PRICING",
        null,
        "Created six immutable subscription price versions; existing mandates retain their captured"
            + " prices");
  }

  public static final class PriceChanged extends RuntimeException {}
}
