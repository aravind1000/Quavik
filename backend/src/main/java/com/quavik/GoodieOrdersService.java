package com.quavik;

import static com.quavik.Db.*;
import static com.quavik.GoodiesRequests.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GoodieOrdersService {
  private final Db db;
  private final GoodiesService goods;
  private final CoinWalletService coins;

  public GoodieOrdersService(Db db, GoodiesService goods, CoinWalletService coins) {
    this.db = db;
    this.goods = goods;
    this.coins = coins;
  }

  @SuppressWarnings("unchecked")
  private Map<String, Object> shipping(Object input, boolean required) {
    if (!required) {
      if (input != null)
        throw error(
            400, "This goodie does not require shipping; do not submit contact information");
      return null;
    }
    if (!(input instanceof Map<?, ?>))
      throw error(400, "Shipping and a contact method are required");
    Map<String, Object> body = (Map<String, Object>) input;
    keys(
        body,
        Set.of(
            "recipientName",
            "addressLine1",
            "addressLine2",
            "city",
            "region",
            "postalCode",
            "countryCode",
            "contactEmail",
            "phone"));
    Map<String, Object> p = new LinkedHashMap<>();
    p.put("recipientName", text(body, "recipientName", 1, 80, false));
    p.put("addressLine1", text(body, "addressLine1", 1, 160, false));
    p.put("addressLine2", optionalText(body, "addressLine2", 160));
    p.put("city", text(body, "city", 1, 80, false));
    p.put("region", optionalText(body, "region", 80));
    p.put("postalCode", text(body, "postalCode", 1, 24, false));
    String country = text(body, "countryCode", 2, 2, false);
    if (!country.matches("[A-Z]{2}")) throw error(400, "Use a two-letter uppercase country code");
    p.put("countryCode", country);
    String email = optionalText(body, "contactEmail", 254).toLowerCase(Locale.ROOT),
        phone = optionalText(body, "phone", 40);
    if (!email.isEmpty() && !email.matches("[^\\s@]+@[^\\s@]+\\.[^\\s@]+"))
      throw error(400, "Enter a valid contact email");
    if (!phone.isEmpty() && !phone.matches("[+0-9][0-9 ()+.-]{4,39}"))
      throw error(400, "Enter a valid contact phone");
    if (email.isEmpty() && phone.isEmpty())
      throw error(400, "A contact email or phone is required");
    p.put("contactEmail", email);
    p.put("phone", phone);
    return p;
  }

  private String digest(String product, int version, Map<String, Object> address) {
    return hash(
        db.stringify(
            List.of(
                product,
                version,
                address == null ? List.of() : new ArrayList<>(address.values()))));
  }

  private Map<String, Object> owned(String owner, String id) {
    return db.one("select * from goodie_orders where id=? and account_id=?", id, owner);
  }

  private Map<String, Object> dto(Map<String, Object> row) {
    Map<String, Object> out = new LinkedHashMap<>();
    for (String key :
        List.of(
            "id",
            "version",
            "productId",
            "productVersion",
            "title",
            "priceCoins",
            "category",
            "fulfilment",
            "illustrationId",
            "status",
            "requiresShipping",
            "fulfilmentSlaDays",
            "fulfilmentInstructions",
            "fulfilmentNote",
            "refundReason",
            "createdAt",
            "updatedAt",
            "processedAt",
            "fulfilledAt",
            "refundedAt",
            "downloadedAt")) out.put(key, row.get(key));
    var addresses =
        db.rows(
            "select"
                + " recipient_name,address_line1,address_line2,city,region,postal_code,country_code,contact_email,phone"
                + " from goodie_shipping where order_id=?",
            row.get("id"));
    out.put("shipping", addresses.isEmpty() ? null : addresses.getFirst());
    boolean download =
        row.get("fulfilment").equals("DIGITAL")
            && row.get("status").equals("FULFILLED")
            && row.get("refundedAt") == null;
    out.put("downloadAvailable", download);
    out.put("downloadHref", download ? "/api/goodies/orders/" + row.get("id") + "/download" : null);
    out.put(
        "canCancel", row.get("fulfilment").equals("MANUAL") && row.get("status").equals("PLACED"));
    out.put(
        "provenance",
        row.get("fulfilment").equals("DIGITAL")
            ? "SERVER_DIGITAL_FULFILMENT"
            : "ADMIN_REPORTED_MANUAL_FULFILMENT");
    out.put(
        "history",
        db.rows(
            "select id,actor_role,from_status,to_status,note,reason,created_at from"
                + " goodie_order_events where order_id=? order by created_at,id",
            row.get("id")));
    return out;
  }

  @Transactional(readOnly = true)
  public Map<String, Object> wallet(String owner) {
    Map<String, Object> out = new LinkedHashMap<>(coins.snapshot(owner));
    out.put("coinName", "Quavik Coins");
    out.put("rules", goods.rules());
    return out;
  }

  @Transactional(readOnly = true)
  public Map<String, Object> get(String owner, String id, boolean admin) {
    return dto(admin ? db.one("select * from goodie_orders where id=?", id) : owned(owner, id));
  }

  @Transactional(readOnly = true)
  public Map<String, Object> list(String owner, boolean admin, String status, int page, int size) {
    GamificationService.page(page, size, 50);
    if (!Set.of("ALL", "PLACED", "PROCESSING", "FULFILLED", "CANCELLED", "REFUNDED")
        .contains(status)) throw error(400, "Unknown order status");
    List<Object> params = new ArrayList<>();
    String where = admin ? " where 1=1" : " where account_id=?";
    if (!admin) params.add(owner);
    if (!status.equals("ALL")) {
      where += " and status=?";
      params.add(status);
    }
    int total =
        ((Number)
                db.one("select count(*) as total from goodie_orders" + where, params.toArray())
                    .get("total"))
            .intValue();
    params.add(size);
    params.add((long) page * size);
    var items =
        db
            .rows(
                "select * from goodie_orders"
                    + where
                    + " order by created_at desc,id limit ? offset ?",
                params.toArray())
            .stream()
            .map(this::dto)
            .toList();
    return Map.of(
        "items",
        items,
        "total",
        total,
        "page",
        page,
        "size",
        size,
        "hasNext",
        ((long) page + 1) * size < total);
  }

  private void event(
      String order,
      String actor,
      String role,
      String previous,
      String next,
      String note,
      String reason) {
    db.update(
        "insert into"
            + " goodie_order_events(id,order_id,actor_id,actor_role,from_status,to_status,note,reason,created_at)"
            + " values(?,?,?,?,?,?,?,?,?)",
        id(),
        order,
        actor,
        role,
        previous,
        next,
        note,
        reason,
        goods.time());
  }

  @Transactional
  public Map<String, Object> redeem(String owner, Map<String, Object> body) {
    keys(body, Set.of("productId", "expectedVersion", "clientRequestId", "shipping"));
    String product = slug(body.get("productId")), request = uuid(body);
    int expected = integer(body, "expectedVersion", 1, Integer.MAX_VALUE);
    goods.lockAccounts(owner);
    var prior =
        db.rows(
            "select * from goodie_orders where account_id=? and client_request_id=?",
            owner,
            request);
    if (!prior.isEmpty()) {
      var original = prior.getFirst();
      var address =
          shipping(body.get("shipping"), Boolean.TRUE.equals(original.get("requiresShipping")));
      if (!original.get("requestHash").equals(digest(product, expected, address)))
        throw error(409, "This request ID was already used with another redemption");
      return dto(original);
    }
    db.one("select id from goodie_products where id=? for update", product);
    var p = goods.raw(product, false);
    if (!p.get("version").equals(expected))
      throw error(409, "Goodie price or edition changed; review it before confirming");
    if (!p.get("publication").equals("PUBLISHED")
        || !Boolean.TRUE.equals(goods.dto(p, false).get("available")))
      throw error(409, "This goodie is unavailable or out of stock");
    boolean manual = p.get("fulfilment").equals("MANUAL"),
        requiresShipping = Boolean.TRUE.equals(p.get("requiresShipping"));
    var address = shipping(body.get("shipping"), requiresShipping);
    int price = ((Number) p.get("priceCoins")).intValue();
    if (coins.available(owner) < price) throw error(409, "Not enough available Quavik Coins");
    if (db.count(
            "select count(*) from goodie_orders where account_id=? and created_at>=?",
            owner,
            goods.time().minusDays(1))
        >= 20) throw error(429, "At most20 redemptions can be placed per24 hours");
    if (manual
        && db.count(
                "select count(*) from goodie_orders where account_id=? and status in"
                    + " ('PLACED','PROCESSING')",
                owner)
            >= 5) throw error(429, "At most5 manual orders can await fulfilment");
    if (!manual
        && db.count(
                "select count(*) from goodie_orders where account_id=? and artifact_id=? and"
                    + " status='FULFILLED'",
                owner,
                p.get("artifactId"))
            > 0) throw error(409, "You already own this reward; open My orders to download");
    String order = id(), state = manual ? "PLACED" : "FULFILLED";
    db.update(
        "insert into"
            + " goodie_orders(id,account_id,product_id,product_version,client_request_id,request_hash,title,price_coins,category,fulfilment,illustration_id,status,requires_shipping,stock_reserved,artifact_id,fulfilment_sla_days,fulfilment_instructions,fulfilment_note,refund_reason,created_at,updated_at,fulfilled_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'','',?,?,?)",
        order,
        owner,
        product,
        expected,
        request,
        digest(product, expected, address),
        p.get("title"),
        price,
        p.get("category"),
        p.get("fulfilment"),
        p.get("illustrationId"),
        state,
        requiresShipping,
        manual,
        manual ? null : p.get("artifactId"),
        p.get("fulfilmentSlaDays"),
        p.get("fulfilmentInstructions"),
        goods.time(),
        goods.time(),
        manual ? null : goods.time());
    if (address != null)
      db.update(
          "insert into"
              + " goodie_shipping(order_id,recipient_name,address_line1,address_line2,city,region,postal_code,country_code,contact_email,phone)"
              + " values(?,?,?,?,?,?,?,?,?,?)",
          order,
          address.get("recipientName"),
          address.get("addressLine1"),
          address.get("addressLine2"),
          address.get("city"),
          address.get("region"),
          address.get("postalCode"),
          address.get("countryCode"),
          address.get("contactEmail"),
          address.get("phone"));
    db.update(
        "insert into coin_spending_ledger(id,account_id,order_id,entry_type,amount,created_at)"
            + " values(?,?,?,'DEBIT',?,?)",
        id(),
        owner,
        order,
        price,
        goods.time());
    if (manual)
      db.update(
          "update goodie_products set"
              + " stock_remaining=stock_remaining-1,stock_version=stock_version+1,updated_at=?"
              + " where id=?",
          goods.time(),
          product);
    event(order, owner, manual ? "LEARNER" : "SYSTEM", null, state, "", "");
    return dto(owned(owner, order));
  }

  private Map<String, Object> locked(String actor, String owner, String id) {
    var lookup = owned(owner, id);
    goods.lockAccounts(actor, owner);
    db.one("select id from goodie_products where id=? for update", lookup.get("productId"));
    return db.one("select * from goodie_orders where id=? and account_id=? for update", id, owner);
  }

  private void refund(
      Map<String, Object> order, String status, String reason, String actor, String role) {
    String id = order.get("id").toString();
    int price = ((Number) order.get("priceCoins")).intValue();
    if (db.count(
            "select count(*) from coin_spending_ledger where order_id=? and entry_type='DEBIT' and"
                + " amount=?",
            id,
            price)
        != 1) throw error(409, "Order debit evidence is missing; no refund was issued");
    db.update(
        "insert into coin_spending_ledger(id,account_id,order_id,entry_type,amount,created_at)"
            + " values(?,?,?,'REFUND',?,?)",
        id(),
        order.get("accountId"),
        id,
        price,
        goods.time());
    if (Boolean.TRUE.equals(order.get("stockReserved")))
      db.update(
          "update goodie_products set"
              + " stock_remaining=stock_remaining+1,stock_version=stock_version+1,updated_at=?"
              + " where id=?",
          goods.time(),
          order.get("productId"));
    db.update(
        "update goodie_orders set"
            + " status=?,refund_reason=?,refunded_at=?,updated_at=?,stock_reserved=false,version=version+1"
            + " where id=?",
        status,
        reason,
        goods.time(),
        goods.time(),
        id);
    event(id, actor, role, order.get("status").toString(), status, "", reason);
  }

  @Transactional
  public Map<String, Object> cancel(String owner, String id, Map<String, Object> body) {
    keys(body, Set.of("expectedVersion"));
    int expected = integer(body, "expectedVersion", 1, Integer.MAX_VALUE);
    var order = locked(owner, owner, id);
    if (order.get("status").equals("CANCELLED")) return dto(order);
    if (!order.get("fulfilment").equals("MANUAL") || !order.get("status").equals("PLACED"))
      throw error(409, "Only a placed manual order can be cancelled");
    if (((Number) order.get("version")).intValue() != expected)
      throw error(409, "Order changed; reload before cancelling");
    refund(order, "CANCELLED", "Cancelled by learner before processing", owner, "LEARNER");
    return dto(owned(owner, id));
  }

  @Transactional
  public Map<String, Object> transition(String actor, String id, Map<String, Object> body) {
    keys(body, Set.of("expectedVersion", "status", "note", "reason"));
    int expected = integer(body, "expectedVersion", 1, Integer.MAX_VALUE);
    String
        status = choice(body, "status", Set.of("PROCESSING", "FULFILLED", "CANCELLED", "REFUNDED")),
        note = body.get("note") == null ? "" : text(body, "note", 0, 2000, true),
        reason = optionalText(body, "reason", 500);
    var lookup = db.one("select * from goodie_orders where id=?", id);
    String owner = lookup.get("accountId").toString();
    var order = locked(actor, owner, id);
    String previous = order.get("status").toString();
    if (previous.equals(status)) return dto(order);
    if (((Number) order.get("version")).intValue() != expected)
      throw error(409, "Order changed; reload before updating");
    if (Set.of("REFUNDED", "CANCELLED").contains(previous))
      throw error(409, "This order was already refunded");
    if (status.equals("REFUNDED") || status.equals("CANCELLED")) {
      if (reason.length() < 5)
        throw error(400, "Provide a meaningful cancellation or refund reason");
      if (status.equals("CANCELLED")
          && (!order.get("fulfilment").equals("MANUAL") || previous.equals("FULFILLED")))
        throw error(409, "Use an explicit refund for a fulfilled order");
      refund(order, status, reason, actor, "ADMIN");
    } else {
      if (!order.get("fulfilment").equals("MANUAL")
          || !(status.equals("PROCESSING") && previous.equals("PLACED")
              || status.equals("FULFILLED") && previous.equals("PROCESSING")))
        throw error(409, "Unsupported order transition");
      if (status.equals("FULFILLED") && note.length() < 10)
        throw error(400, "Record how manual fulfilment was completed");
      db.update(
          "update goodie_orders set status=?,fulfilment_note=?,processed_at=case when"
              + " ?='PROCESSING' then ? else processed_at end,fulfilled_at=case when ?='FULFILLED'"
              + " then ? else fulfilled_at end,stock_reserved=case when ?='FULFILLED' then false"
              + " else stock_reserved end,updated_at=?,version=version+1 where id=?",
          status,
          note,
          status,
          goods.time(),
          status,
          goods.time(),
          status,
          goods.time(),
          id);
      event(id, actor, "ADMIN", previous, status, note, reason);
    }
    goods.audit(actor, "GOODIE_ORDER_" + status, id);
    return dto(owned(owner, id));
  }

  @Transactional
  public Map<String, Object> download(String owner, String id) {
    goods.lockAccounts(owner);
    var order =
        db.one("select * from goodie_orders where id=? and account_id=? for update", id, owner);
    if (!order.get("fulfilment").equals("DIGITAL")
        || !order.get("status").equals("FULFILLED")
        || order.get("refundedAt") != null)
      throw error(403, "This order does not have an active digital download");
    if (order.get("downloadedAt") == null)
      db.update(
          "update goodie_orders set downloaded_at=?,updated_at=?,version=version+1 where id=?",
          goods.time(),
          goods.time(),
          id);
    return goods.artifact(order.get("artifactId").toString());
  }
}
