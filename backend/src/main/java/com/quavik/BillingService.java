package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** HTTP requests run outside transactions; grant mutations serialize on the account row. */
@Service
public class BillingService {
  private final Db db;
  private final PaymentProvider payments;
  private final ContentService content;
  private final TransactionTemplate tx;
  private final Clock clock;
  private final InterviewCreditService credits;
  private final PlanService plans;

  public BillingService(
      Db db,
      PaymentProvider payments,
      ContentService content,
      PlatformTransactionManager manager,
      Clock clock,
      InterviewCreditService credits,
      PlanService plans) {
    this.db = db;
    this.payments = payments;
    this.content = content;
    this.tx = new TransactionTemplate(manager);
    this.clock = clock;
    this.credits = credits;
    this.plans = plans;
  }

  private OffsetDateTime time() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  private void lock(String u) {
    db.one("select id from accounts where id=? for update", u);
  }

  private Map<String, Object> owned(String u, String id) {
    return db.one("select * from payment_orders where id=? and account_id=?", id, u);
  }

  public Map<String, Object> checkout(String u, String product, String request) {
    return checkout(u, product, request, null);
  }

  public Map<String, Object> checkout(
      String u, String product, String request, Integer expectedCreditPackVersion) {
    if (!payments.configured()) throw error(503, payments.unavailableReason());
    String fingerprint =
        hash(
            expectedCreditPackVersion == null
                ? product
                : product + ":" + expectedCreditPackVersion);
    var claim =
        tx.execute(
            s -> {
              lock(u);
              var old =
                  db.rows(
                      "select * from payment_orders where account_id=? and client_request_id=?",
                      u,
                      request);
              if (!old.isEmpty()) {
                if (!product.equals(old.getFirst().get("productId"))
                    || !fingerprint.equals(old.getFirst().get("requestHash")))
                  throw error(409, "This request ID belongs to another checkout");
                return Map.<String, Object>of("id", old.getFirst().get("id"), "create", false);
              }
              if (PlanService.PRODUCTS.contains(product))
                throw error(
                    410,
                    "New one-time learning plan purchases are retired. Choose a recurring"
                        + " subscription; existing purchases retain their access.");
              boolean creditProduct = credits.isCreditProduct(product);
              if (creditProduct) credits.lockCheckoutProduct(product, expectedCreditPackVersion);
              if (PlanService.PRODUCTS.contains(product))
                plans.checkout(u, product, expectedCreditPackVersion);
              if (!creditProduct && content.productAccess(u, product))
                throw error(409, "You already have this product's access");
              if (db.count(
                      "select count(*) from payment_orders where account_id=? and product_id=? and"
                          + " provider='RAZORPAY' and provider_mode=? and state in"
                          + " ('CREATING','CREATE_UNKNOWN','PENDING')",
                      u,
                      product,
                      payments.mode())
                  > 0)
                throw error(
                    409, "Reconcile your existing payment order before starting another checkout");
              if (db.count(
                      "select count(*) from payment_orders where account_id=? and created_at>?",
                      u,
                      time().minusHours(1))
                  >= 10) throw error(429, "Checkout limit reached; try again later");
              String id = id(), lease = id();
              db.update(
                  "insert into"
                      + " payment_orders(id,account_id,product_id,state,price_minor,currency,product_title,created_at,updated_at,provider,provider_mode,client_request_id,request_hash,operation_token,operation_until)"
                      + " select"
                      + " ?,?,?,'CREATING',price_minor,currency,title,?,?,'RAZORPAY',?,?,?,?,? from"
                      + " products where id=?",
                  id,
                  u,
                  product,
                  time(),
                  time(),
                  payments.mode(),
                  request,
                  fingerprint,
                  lease,
                  time().plusSeconds(45),
                  product);
              if (creditProduct) credits.snapshotOrder(id, product);
              return Map.<String, Object>of("id", id, "create", true, "lease", lease);
            });
    String id = claim.get("id").toString();
    if (Boolean.TRUE.equals(claim.get("create")))
      try {
        var link = payments.createCheckout(id);
        tx.executeWithoutResult(
            s -> {
              lock(u);
              var row =
                  db.one(
                      "select * from payment_orders where id=? and account_id=? for update", id, u);
              match(row, link);
              String url = required(link, "short_url", 500);
              if (!RazorpayPaymentProvider.safeCheckoutUrl(url))
                throw error(502, "Unexpected hosted checkout URL");
              RazorpayPaymentProvider.providerId(required(link, "id", 200), "plink_");
              if (!Objects.equals(row.get("operationToken"), claim.get("lease")))
                throw error(409, "Checkout changed; reconcile this order");
              db.update(
                  "update payment_orders set"
                      + " provider_session=?,provider_order_id=?,checkout_url=?,state='PENDING',operation_token=null,operation_until=null,failure_code=null,updated_at=?"
                      + " where id=?",
                  link.get("id"),
                  nullable(link.get("order_id")),
                  url,
                  time(),
                  id);
            });
      } catch (RuntimeException e) {
        tx.executeWithoutResult(
            s -> {
              lock(u);
              db.update(
                  "update payment_orders set"
                      + " state='CREATE_UNKNOWN',failure_code='CREATE_UNCONFIRMED',operation_token=null,operation_until=null,updated_at=?"
                      + " where id=? and operation_token=?",
                  time(),
                  id,
                  claim.get("lease"));
            });
      }
    return order(u, id);
  }

  public Map<String, Object> order(String u, String id) {
    return dto(owned(u, id));
  }

  public Map<String, Object> orders(String u, int page, int size) {
    return Map.of(
        "items",
        db
            .rows(
                "select * from payment_orders where account_id=? order by created_at desc,id limit"
                    + " ? offset ?",
                u,
                size,
                page * size)
            .stream()
            .map(this::dto)
            .toList(),
        "total",
        db.count("select count(*) from payment_orders where account_id=?", u),
        "page",
        page,
        "size",
        size);
  }

  private Map<String, Object> dto(Map<String, Object> r) {
    var m = new LinkedHashMap<String, Object>();
    for (String k :
        List.of(
            "id",
            "productId",
            "productTitle",
            "currency",
            "state",
            "createdAt",
            "updatedAt",
            "clientRequestId",
            "provider")) m.put(k, r.get(k));
    m.put("orderId", r.get("id"));
    m.put("mode", r.get("providerMode"));
    m.put("amountMinor", r.get("priceMinor"));
    boolean modern = "RAZORPAY".equals(r.get("provider"));
    m.put(
        "url",
        modern && payments.mode().equals(r.get("providerMode")) && "PENDING".equals(r.get("state"))
            ? r.get("checkoutUrl")
            : null);
    m.put(
        "canReconcile",
        modern && payments.configured() && Objects.equals(r.get("providerMode"), payments.mode()));
    m.put(
        "entitlementActive",
        content.productAccess(r.get("accountId").toString(), r.get("productId").toString()));
    m.put(
        "message",
        switch (r.get("state").toString()) {
          case "PAID" -> "Captured payment verified server-side.";
          case "REFUNDED" -> "A processed refund revoked this order's grant.";
          case "DISPUTED" -> "A provider-verified lost payment dispute revoked this order's grant.";
          case "CREATING", "CREATE_UNKNOWN" ->
              "Provider creation is unconfirmed. Reconcile this order before starting another"
                  + " checkout.";
          default ->
              modern
                  ? "A browser return is not payment proof. Access requires verified captured"
                      + " payment."
                  : "Historical order retained; its provider is no longer active.";
        });
    credits.enrichOrder(m);
    if ("quavik-max-upgrade".equals(r.get("productId")))
      m.put(
          "accessNotice",
          "This upgrade depends on active Quavik Plus. Refunding Plus disables upgraded Max access"
              + " without automatically refunding this order.");
    return m;
  }

  public Map<String, Object> reconcile(String u, String id) {
    return PaymentCallBudget.within(() -> reconcileWithinBudget(u, id));
  }

  private Map<String, Object> reconcileWithinBudget(String u, String id) {
    if (!payments.configured()) throw error(503, payments.unavailableReason());
    var row =
        tx.execute(
            s -> {
              lock(u);
              var r =
                  db.one(
                      "select * from payment_orders where id=? and account_id=? for update", id, u);
              active(r);
              if (r.get("operationUntil") != null
                  && Instant.parse(r.get("operationUntil").toString()).isAfter(clock.instant()))
                throw error(409, "Order operation is already in progress");
              if (r.get("reconciledAt") != null
                  && Instant.parse(r.get("reconciledAt").toString())
                      .isAfter(clock.instant().minusSeconds(5)))
                throw error(429, "Wait five seconds before reconciling again");
              db.update(
                  "update payment_orders set operation_until=?,reconciled_at=? where id=?",
                  time().plusSeconds(45),
                  time(),
                  id);
              return r;
            });
    try {
      var link =
          row.get("providerSession") == null
              ? payments.findCheckout(id)
              : payments.checkout(row.get("providerSession").toString());
      if (link != null) apply(verify(row, link, null), null, null, null);
    } finally {
      tx.executeWithoutResult(
          s -> {
            lock(u);
            db.update(
                "update payment_orders set operation_token=null,operation_until=null where id=? and"
                    + " account_id=?",
                id,
                u);
          });
    }
    return order(u, id);
  }

  public Map<String, Object> event(byte[] raw, String signature, String eventId) {
    return PaymentCallBudget.within(() -> eventWithinBudget(raw, signature, eventId));
  }

  private Map<String, Object> eventWithinBudget(byte[] raw, String signature, String eventId) {
    var body = payments.verifyEvent(raw, signature);
    if (eventId == null || !eventId.matches("[A-Za-z0-9_-]{1,180}"))
      throw error(400, "Valid Razorpay event ID required");
    String digest = hash(Base64.getEncoder().encodeToString(raw));
    if (duplicate(eventId, digest)) return Map.of("received", true, "duplicate", true);
    String type = required(body, "event", 100);
    if (!Set.of(
            "payment_link.paid",
            "payment.captured",
            "refund.processed",
            "payment.dispute.created",
            "payment.dispute.won",
            "payment.dispute.lost",
            "payment.dispute.closed",
            "payment.dispute.under_review",
            "payment.dispute.action_required")
        .contains(type)) {
      tx.executeWithoutResult(
          s -> {
            if (!duplicate(eventId, digest))
              db.update(
                  "insert into payment_events(id,event_type,created_at,provider,payload_hash)"
                      + " values(?,?,?,'RAZORPAY',?)",
                  eventId,
                  type,
                  time(),
                  digest);
          });
      return Map.of("received", true, "granted", false);
    }
    var payload = map(body.get("payload"));
    var lh = entity(payload, "payment_link");
    var ph = entity(payload, "payment");
    var rh = entity(payload, "refund");
    String linkId = nullable(lh.get("id")), paymentId = nullable(ph.get("id"));
    Map<String, Object> refund = null;
    Map<String, Object> dispute = null;
    if (type.equals("refund.processed")) {
      refund = payments.refund(required(rh, "id", 200));
      paymentId = required(refund, "payment_id", 200);
      if (!"processed".equals(refund.get("status")))
        return Map.of("received", true, "granted", false);
    }
    if (type.startsWith("payment.dispute.")) {
      String disputeId = required(entity(payload, "dispute"), "id", 200);
      dispute = payments.dispute(disputeId);
      if (!disputeId.equals(dispute.get("id"))) throw error(400, "Dispute identifier mismatch");
      paymentId = required(dispute, "payment_id", 200);
    }
    Map<String, Object> link = null;
    List<Map<String, Object>> matches = List.of();
    if (linkId != null) {
      link = payments.checkout(linkId);
      matches =
          db.rows(
              "select * from payment_orders where id=? and provider='RAZORPAY'",
              required(link, "reference_id", 40));
    } else if (paymentId != null) {
      var p = payments.payment(paymentId);
      matches =
          db.rows(
              "select * from payment_orders where provider='RAZORPAY' and (provider_payment=? or"
                  + " provider_order_id=?)",
              paymentId,
              nullable(p.get("order_id")));
      if (matches.size() == 1 && matches.getFirst().get("providerSession") != null)
        link = payments.checkout(matches.getFirst().get("providerSession").toString());
    }
    if (matches.size() != 1 || link == null)
      throw error(503, "Payment binding is not available yet; retry the event");
    apply(verify(matches.getFirst(), link, refund, dispute), eventId, type, digest);
    return Map.of("received", true);
  }

  private boolean duplicate(String id, String digest) {
    var rows = db.rows("select provider,payload_hash from payment_events where id=?", id);
    if (rows.isEmpty()) return false;
    if (!"RAZORPAY".equals(rows.getFirst().get("provider"))
        || !digest.equals(rows.getFirst().get("payloadHash")))
      throw error(400, "Event ID already belongs to different data");
    return true;
  }

  private record Verified(
      String id,
      Map<String, Object> link,
      String paymentId,
      boolean paid,
      boolean refunded,
      boolean disputed) {}

  private Verified verify(
      Map<String, Object> row, Map<String, Object> link, Map<String, Object> requiredRefund) {
    return verify(row, link, requiredRefund, null);
  }

  private Verified verify(
      Map<String, Object> row,
      Map<String, Object> link,
      Map<String, Object> requiredRefund,
      Map<String, Object> dispute) {
    active(row);
    match(row, link);
    RazorpayPaymentProvider.providerId(required(link, "id", 200), "plink_");
    if (row.get("providerSession") != null && !row.get("providerSession").equals(link.get("id")))
      throw error(400, "Payment link does not match order");
    if (!RazorpayPaymentProvider.safeCheckoutUrl(required(link, "short_url", 500)))
      throw error(400, "Invalid checkout URL");
    boolean paid = "paid".equals(link.get("status")), refunded = false;
    String paymentId = null;
    if (paid) {
      if (number(link.get("amount_paid")) != number(row.get("priceMinor")))
        throw error(400, "Paid link amount mismatch");
      var entries = list(link.get("payments"));
      if (entries.size() > 20) throw error(400, "Unexpected payment count");
      for (var e : entries) {
        if (!"captured".equals(e.get("status"))) continue;
        var p = payments.payment(required(e, "payment_id", 200));
        if (!Objects.equals(e.get("payment_id"), p.get("id"))
            || !Set.of("captured", "refunded").contains(Objects.toString(p.get("status")))
            || !Boolean.TRUE.equals(p.get("captured"))
            || number(p.get("amount")) != number(row.get("priceMinor"))
            || number(e.get("amount")) != number(row.get("priceMinor"))
            || !Objects.equals(p.get("currency"), row.get("currency"))
            || nullable(link.get("order_id")) == null
            || !Objects.equals(link.get("order_id"), p.get("order_id")))
          throw error(400, "Captured payment does not match order");
        if (paymentId != null) throw error(400, "Multiple full payments require support");
        paymentId = required(p, "id", 200);
        if (number(p.get("amount_refunded")) > 0) {
          var items = list(payments.refunds(paymentId).get("items"));
          if (items.size() >= 100)
            throw error(503, "Refund history requires manual reconciliation");
          for (var r : items) if (validRefund(r, paymentId, row)) refunded = true;
        }
        if (requiredRefund != null) {
          if (number(p.get("amount_refunded")) < number(requiredRefund.get("amount")))
            throw error(400, "Refund is not reflected in the fetched payment");
          if (!validRefund(requiredRefund, paymentId, row))
            throw error(400, "Invalid refund state");
          refunded = true;
        }
      }
      if (paymentId == null) throw error(400, "No full captured payment exists on this link");
    } else if (requiredRefund != null) throw error(400, "Refund link is not paid");
    boolean lost = false;
    if (dispute != null) {
      if (!paid
          || !Objects.equals(paymentId, dispute.get("payment_id"))
          || !Objects.equals(row.get("currency"), dispute.get("currency"))
          || number(dispute.get("amount")) <= 0
          || number(dispute.get("amount")) > number(row.get("priceMinor"))
          || !Set.of("open", "under_review", "won", "lost", "closed")
              .contains(Objects.toString(dispute.get("status"))))
        throw error(400, "Dispute does not match this captured order");
      lost = "lost".equals(dispute.get("status"));
      if (lost
          && (number(dispute.get("amount_deducted")) <= 0
              || number(dispute.get("amount_deducted")) > number(dispute.get("amount"))))
        throw error(503, "Lost dispute deduction is not yet confirmed");
    }
    return new Verified(row.get("id").toString(), link, paymentId, paid, refunded, lost);
  }

  private boolean validRefund(Map<String, Object> r, String payment, Map<String, Object> row) {
    if (!"processed".equals(r.get("status"))) return false;
    if (!Objects.equals(r.get("currency"), row.get("currency"))
        || !payment.equals(r.get("payment_id"))
        || number(r.get("amount")) <= 0
        || number(r.get("amount")) > number(row.get("priceMinor")))
      throw error(400, "Refund does not match order");
    return true;
  }

  private void apply(Verified v, String event, String type, String digest) {
    String u =
        db.one("select account_id from payment_orders where id=?", v.id())
            .get("accountId")
            .toString();
    tx.executeWithoutResult(
        s -> {
          lock(u);
          var row = db.one("select * from payment_orders where id=? for update", v.id());
          if (event != null && duplicate(event, digest)) return;
          active(row);
          match(row, v.link());
          if (row.get("providerSession") != null
              && !row.get("providerSession").equals(v.link().get("id")))
            throw error(400, "Payment binding changed");
          String state = row.get("state").toString();
          boolean wasPaid = state.equals("PAID");
          if (state.equals("REFUNDED") || v.refunded()) state = "REFUNDED";
          else if (state.equals("DISPUTED") || v.disputed()) state = "DISPUTED";
          else if (v.paid()) state = "PAID";
          else if (!wasPaid)
            state =
                switch (Objects.toString(v.link().get("status"), "")) {
                  case "expired" -> "EXPIRED";
                  case "cancelled" -> "CANCELLED";
                  default -> "PENDING";
                };
          db.update(
              "update payment_orders set"
                  + " state=?,provider_session=?,provider_order_id=?,provider_payment=coalesce(?,provider_payment),checkout_url=?,failure_code=null,updated_at=?"
                  + " where id=?",
              state,
              v.link().get("id"),
              nullable(v.link().get("order_id")),
              v.paymentId(),
              v.link().get("short_url"),
              time(),
              v.id());
          boolean creditProduct = credits.isCreditProduct(row.get("productId").toString());
          if (creditProduct) credits.paymentState(row, state);
          else if (state.equals("PAID") || state.equals("REFUNDED") || state.equals("DISPUTED"))
            refresh(u, row.get("productId").toString());
          if (!creditProduct && state.equals("PAID") && !wasPaid)
            content.event(
                u,
                (row.get("providerMode").equals("TEST") ? "TEST_" : "")
                    + (PlanService.PRODUCTS.contains(row.get("productId"))
                        ? "PLAN_PURCHASED"
                        : row.get("productId").equals("incident-pack")
                            ? "PACK_PURCHASED"
                            : "COMPANY_PASS_PURCHASED"),
                null);
          if (event != null)
            db.update(
                "insert into"
                    + " payment_events(id,event_type,created_at,provider,payload_hash,order_id)"
                    + " values(?,?,?,'RAZORPAY',?,?)",
                event,
                type,
                time(),
                digest,
                v.id());
        });
  }

  private void active(Map<String, Object> row) {
    if (!"RAZORPAY".equals(row.get("provider")) || !payments.mode().equals(row.get("providerMode")))
      throw error(409, "Order belongs to another or historical payment environment");
  }

  private void match(Map<String, Object> r, Map<String, Object> l) {
    var n = map(l.get("notes"));
    if (!Objects.equals(r.get("id"), l.get("reference_id"))
        || number(r.get("priceMinor")) != number(l.get("amount"))
        || !Objects.equals(r.get("currency"), l.get("currency"))
        || !Boolean.FALSE.equals(l.get("accept_partial"))
        || !Objects.equals(n.get("orderId"), r.get("id"))
        || !Objects.equals(n.get("productId"), r.get("productId"))
        || !Objects.equals(n.get("mode"), r.get("providerMode")))
      throw error(400, "Provider link does not match immutable order snapshot");
  }

  static long number(Object v) {
    if (!(v instanceof Number n) || n.doubleValue() != n.longValue() || n.longValue() < 0)
      throw error(400, "Invalid provider amount");
    return n.longValue();
  }

  static String nullable(Object o) {
    return o == null || o.toString().isBlank() ? null : o.toString();
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> map(Object o) {
    return o instanceof Map<?, ?> ? (Map<String, Object>) o : Map.of();
  }

  static List<Map<String, Object>> list(Object o) {
    if (!(o instanceof List<?> l)) throw error(400, "Invalid provider list");
    return l.stream().map(BillingService::map).toList();
  }

  static Map<String, Object> entity(Map<String, Object> p, String k) {
    return map(map(p.get(k)).get("entity"));
  }

  private void refresh(String u, String product) {
    if (db.count(
            "select count(*) from entitlements where account_id=? and product_id=? and source_order"
                + " is null and active=true",
            u,
            product)
        > 0) return;
    var paid =
        db.rows(
            "select id from payment_orders where account_id=? and product_id=? and state='PAID'"
                + " order by created_at desc,id limit 1",
            u,
            product);
    boolean active = !paid.isEmpty();
    Object source = active ? paid.getFirst().get("id") : null;
    if (db.update(
            "update entitlements set active=?,source_order=?,updated_at=? where account_id=? and"
                + " product_id=?",
            active,
            source,
            time(),
            u,
            product)
        == 0)
      db.update(
          "insert into entitlements(account_id,product_id,source_order,active,updated_at)"
              + " values(?,?,?,?,?)",
          u,
          product,
          source,
          active,
          time());
  }
}
