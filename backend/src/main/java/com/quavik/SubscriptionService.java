package com.quavik;

import static com.quavik.Db.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.function.Supplier;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Provider calls are bounded and outside row locks. Only fetched, bound captured invoices grant
 * access.
 */
@Service
public class SubscriptionService {
  private static final Set<String> TERMINAL = Set.of("CANCELLED", "COMPLETED", "EXPIRED", "FAILED");
  private final Db db;
  private final SubscriptionProvider provider;
  private final PaymentAccessService access;
  private final SubscriptionAccessService evidence;
  private final Clock clock;
  private final TransactionTemplate tx;

  public SubscriptionService(
      Db db,
      SubscriptionProvider provider,
      PaymentAccessService access,
      SubscriptionAccessService evidence,
      Clock clock,
      PlatformTransactionManager manager) {
    this.db = db;
    this.provider = provider;
    this.access = access;
    this.evidence = evidence;
    this.clock = clock;
    this.tx = new TransactionTemplate(manager);
  }

  private OffsetDateTime now() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  private void lock(String owner) {
    db.one("select id from accounts where id=? for update", owner);
  }

  private Map<String, Object> owned(String owner, String id) {
    return db.one("select * from plan_subscriptions where id=? and account_id=?", id, owner);
  }

  public Map<String, Object> dispatch(byte[] raw, String signature, String event) {
    if (!provider.operational()) return null;
    try {
      String type =
          Objects.toString(db.parse(new String(raw, StandardCharsets.UTF_8)).get("event"), "");
      if (type.startsWith("payment_link.")) return null;
    } catch (IllegalStateException invalid) {
      return null;
    }
    return event(raw, signature, event, true);
  }

  private static int n(Map<String, Object> m, String key) {
    long n = BillingService.number(m.get(key));
    if (n > Integer.MAX_VALUE) throw error(502, "Invalid subscription numeric field");
    return (int) n;
  }

  private static String s(Map<String, Object> m, String key) {
    return Objects.toString(m.get(key), "");
  }

  private static Map<String, Object> map(Object value) {
    return BillingService.map(value);
  }

  private static List<Map<String, Object>> items(Map<String, Object> raw) {
    var result = BillingService.list(raw.get("items"));
    if (result.size() > 100) throw error(502, "Provider page exceeded the safety bound");
    return result;
  }

  private void mode(Map<String, Object> row) {
    if (!provider.mode().equals(row.get("providerMode")))
      throw error(409, "Subscription belongs to another payment environment");
  }

  private boolean futurePaid(String id) {
    return db.count(
            "select count(*) from subscription_invoices i join subscription_payments p on"
                + " p.provider_invoice_id=i.provider_invoice_id where i.subscription_id=? and"
                + " i.state='PAID' and p.state='CAPTURED' and i.period_end>?",
            id,
            now())
        > 0;
  }

  public boolean grandfathered(String owner) {
    return !"free".equals(access.grandfatheredTier(owner));
  }

  private boolean blocking(Map<String, Object> row) {
    return !TERMINAL.contains(s(row, "state")) || futurePaid(s(row, "id"));
  }

  public Map<String, Object> current(String owner) {
    var rows =
        db.rows(
            "select * from plan_subscriptions where account_id=? and active_account_id=? and"
                + " provider_mode=? order by created_at desc,id desc",
            owner,
            owner,
            provider.mode());
    return rows.isEmpty() || !blocking(rows.getFirst()) ? null : dto(rows.getFirst());
  }

  public boolean purchaseAllowed(String owner) {
    return !"quavik-max".equals(access.grandfatheredTier(owner)) && current(owner) == null;
  }

  public Map<String, Object> get(String owner, String id) {
    return dto(owned(owner, id));
  }

  public Map<String, Object> list(String owner, int page, int size) {
    if (page < 0 || page > 10000 || size < 1 || size > 50) throw error(400, "Invalid pagination");
    return Map.of(
        "items",
        db
            .rows(
                "select * from plan_subscriptions where account_id=? order by created_at desc,id"
                    + " desc limit ? offset ?",
                owner,
                size,
                page * size)
            .stream()
            .map(this::dto)
            .toList(),
        "total",
        db.count("select count(*) from plan_subscriptions where account_id=?", owner),
        "page",
        page,
        "size",
        size);
  }

  private Map<String, Object> dto(Map<String, Object> r) {
    var out = new LinkedHashMap<String, Object>();
    for (String k :
        List.of(
            "id",
            "offerId",
            "offerVersion",
            "planId",
            "planName",
            "termMonths",
            "currency",
            "state",
            "providerStatus",
            "clientRequestId",
            "createdAt",
            "updatedAt",
            "totalCycles",
            "billedCycles",
            "failureCode")) out.put(k, r.get(k));
    out.put("providerBilledCycles", r.get("billedCycles"));
    out.put(
        "billedCycles",
        db.count(
            "select count(*) from subscription_invoices where subscription_id=?", r.get("id")));
    out.put("subscriptionId", r.get("id"));
    out.put("amountMinor", r.get("priceMinor"));
    out.put("mode", r.get("providerMode"));
    out.put("provider", "RAZORPAY");
    boolean same = provider.mode().equals(r.get("providerMode"));
    String paid = evidence.paidUntil(s(r, "id"));
    out.put("paidUntil", paid);
    boolean active = same && paid != null;
    out.put("accessActive", active);
    boolean cancelled =
        Boolean.TRUE.equals(r.get("cancelAtEnd")) || TERMINAL.contains(r.get("state"));
    out.put("cancelAtEnd", r.get("cancelAtEnd"));
    out.put("cancelRequested", r.get("cancelRequested"));
    out.put("autoRenews", !cancelled && n(r, "billedCycles") < n(r, "totalCycles"));
    out.put(
        "url",
        same && Set.of("CREATED", "AUTHENTICATED").contains(r.get("state"))
            ? r.get("checkoutUrl")
            : null);
    out.put("canReconcile", same && provider.operational() && !"FAILED".equals(r.get("state")));
    out.put(
        "canCancel",
        same
            && provider.operational()
            && r.get("providerSubscriptionId") != null
            && !cancelled
            && n(r, "billedCycles") < n(r, "totalCycles"));
    out.put(
        "message",
        s(r, "state").equals("FAILED")
            ? "Razorpay rejected creation before a mandate was created. Check merchant"
                + " Subscriptions eligibility and configuration, review the current offer, and"
                + " explicitly authorize a new request."
            : s(r, "state").equals("CREATE_UNKNOWN")
                ? "Provider creation is unconfirmed. Reconcile this same subscription; do not"
                    + " authorize another mandate."
                : Boolean.TRUE.equals(r.get("cancelRequested")) && !cancelled
                    ? "Cancellation is unconfirmed. Reconcile or retry cancellation; the mandate"
                        + " may still renew."
                    : cancelled
                        ? "Renewal is stopped or scheduled to stop. Any verified, unrefunded paid"
                            + " period remains available until its end."
                        : "Authorization or browser return is not payment proof. Access follows"
                            + " verified captured billing periods; AI credits are separate. The"
                            + " mandate is bounded to ten years.");
    return out;
  }

  public Map<String, Object> create(String owner, String offer, int version, String request) {
    BillingController.uuid(request);
    return PaymentCallBudget.within(
        () -> {
          var claim =
              tx.execute(
                  t -> {
                    lock(owner);
                    String hash = Db.hash(offer + ":" + version);
                    var old =
                        db.rows(
                            "select * from plan_subscriptions where account_id=? and"
                                + " client_request_id=?",
                            owner,
                            request);
                    if (!old.isEmpty()) {
                      if (!hash.equals(old.getFirst().get("requestHash")))
                        throw error(409, "This request ID belongs to another subscription");
                      return Map.<String, Object>of(
                          "id", old.getFirst().get("id"), "create", false);
                    }
                    if (!provider.configured()) throw error(503, provider.unavailableReason());
                    String legacy = access.grandfatheredTier(owner);
                    if (legacy.equals("quavik-max"))
                      throw error(409, "Your grandfathered Max access already covers these plans");
                    for (var prior :
                        db.rows(
                            "select * from plan_subscriptions where active_account_id=? and"
                                + " provider_mode=? for update",
                            owner,
                            provider.mode())) {
                      if (blocking(prior))
                        throw error(
                            409,
                            "Manage your existing mandate and wait until its paid period ends"
                                + " before changing plans");
                      db.update(
                          "update plan_subscriptions set active_account_id=null where id=?",
                          prior.get("id"));
                    }
                    if (db.count(
                            "select count(*) from payment_orders where account_id=? and"
                                + " provider_mode=? and product_id in"
                                + " ('quavik-plus','quavik-max','quavik-max-upgrade') and state in"
                                + " ('CREATING','CREATE_UNKNOWN','PENDING')",
                            owner,
                            provider.mode())
                        > 0)
                      throw error(
                          409,
                          "Reconcile your previous plan checkout before creating a subscription");
                    var o =
                        db.one(
                            "select o.*,v.price_minor,v.currency,t.name as plan_name from"
                                + " subscription_offers o join subscription_offer_versions v on"
                                + " v.offer_id=o.id and v.version=o.current_version join plan_tiers"
                                + " t on t.id=o.plan_id where o.id=? and o.enabled=true for update",
                            offer);
                    if (n(o, "currentVersion") != version)
                      throw new SubscriptionCatalogueService.PriceChanged();
                    if (legacy.equals("quavik-plus") && o.get("planId").equals("quavik-plus"))
                      throw error(409, "Your grandfathered Plus access already covers this plan");
                    if (db.count(
                            "select count(*) from plan_subscriptions where account_id=? and"
                                + " created_at>?",
                            owner,
                            now().minusHours(1))
                        >= 5) throw error(429, "Subscription creation limit reached");
                    String id = Db.id(), lease = Db.id();
                    db.update(
                        "insert into"
                            + " plan_subscriptions(id,account_id,active_account_id,offer_id,offer_version,plan_id,plan_name,term_months,price_minor,currency,provider_mode,client_request_id,request_hash,state,total_cycles,operation_token,operation_until,created_at,updated_at)"
                            + " values(?,?,?,?,?,?,?,?,?,?,?,?,?,'CREATING',?,?,?,?,?)",
                        id,
                        owner,
                        owner,
                        offer,
                        version,
                        o.get("planId"),
                        o.get("planName"),
                        o.get("termMonths"),
                        o.get("priceMinor"),
                        "INR",
                        provider.mode(),
                        request,
                        hash,
                        120 / n(o, "termMonths"),
                        lease,
                        now().plusSeconds(45),
                        now(),
                        now());
                    return Map.<String, Object>of("id", id, "create", true, "lease", lease);
                  });
          String id = claim.get("id").toString();
          if (Boolean.TRUE.equals(claim.get("create")))
            try {
              createOrRecover(owned(owner, id), claim.get("lease").toString());
            } catch (RuntimeException unavailable) {
              if (unavailable instanceof CreationRejected)
                rejected(owner, id, claim.get("lease").toString());
              else unknown(owner, id, claim.get("lease").toString());
            }
          return get(owner, id);
        });
  }

  private void unknown(String owner, String id, String lease) {
    tx.executeWithoutResult(
        t -> {
          lock(owner);
          db.update(
              "update plan_subscriptions set state=case when state in ('CREATING','CREATE_UNKNOWN')"
                  + " then 'CREATE_UNKNOWN' else state"
                  + " end,failure_code='PROVIDER_UNCONFIRMED',operation_token=null,operation_until=null,updated_at=?"
                  + " where id=? and operation_token=?",
              now(),
              id,
              lease);
        });
  }

  private static final class CreationRejected extends RuntimeException {}

  private <T> T creation(Supplier<T> call) {
    try {
      return call.get();
    } catch (RazorpayApiFailure rejected) {
      if (rejected.isDefinitiveCreateRejection()) throw new CreationRejected();
      throw rejected;
    }
  }

  private void rejected(String owner, String id, String lease) {
    tx.executeWithoutResult(
        t -> {
          lock(owner);
          db.update(
              "update plan_subscriptions set"
                  + " state='FAILED',active_account_id=null,failure_code='PROVIDER_REJECTED',operation_token=null,operation_until=null,updated_at=?"
                  + " where id=? and operation_token=? and provider_subscription_id is null",
              now(),
              id,
              lease);
        });
  }

  private Map<String, Object> mapping(Map<String, Object> sub) {
    return tx.execute(
        t -> {
          db.one("select id from subscription_offers where id=? for update", sub.get("offerId"));
          var rows =
              db.rows(
                  "select * from subscription_provider_plans where offer_id=? and offer_version=?"
                      + " and provider_mode=? for update",
                  sub.get("offerId"),
                  sub.get("offerVersion"),
                  sub.get("providerMode"));
          if (!rows.isEmpty()) {
            var r = rows.getFirst();
            if ("READY".equals(r.get("state"))) return r;
            if (r.get("operationUntil") != null
                && Instant.parse(r.get("operationUntil").toString()).isAfter(clock.instant()))
              throw error(503, "Provider plan preparation is already in progress");
            var next = new LinkedHashMap<>(r);
            next.put("create", "REJECTED".equals(r.get("state")));
            next.put("lease", Db.id());
            db.update(
                "update subscription_provider_plans set operation_token=?,operation_until=? where"
                    + " id=?",
                next.get("lease"),
                now().plusSeconds(45),
                r.get("id"));
            return next;
          }
          String id = Db.id(), lease = Db.id();
          db.update(
              "insert into"
                  + " subscription_provider_plans(id,offer_id,offer_version,provider_mode,state,operation_token,operation_until,created_at,updated_at)"
                  + " values(?,?,?,?,'CREATING',?,?,?,?)",
              id,
              sub.get("offerId"),
              sub.get("offerVersion"),
              sub.get("providerMode"),
              lease,
              now().plusSeconds(45),
              now(),
              now());
          return Map.<String, Object>of("id", id, "create", true, "lease", lease);
        });
  }

  private Map<String, Object> scan(
      java.util.function.IntFunction<Map<String, Object>> query, String note, String value) {
    Map<String, Object> found = null;
    for (int page = 0; page < 3; page++) {
      var entries = items(query.apply(page * 100));
      for (var row : entries)
        if (value.equals(Objects.toString(map(row.get("notes")).get(note), ""))) {
          if (found != null && !found.get("id").equals(row.get("id")))
            throw error(502, "Multiple matching provider records need merchant support");
          found = row;
        }
      if (entries.size() < 100) return found;
    }
    throw error(503, "Provider recovery exceeded its bounded scan; merchant support is required");
  }

  private Map<String, Object> ensurePlan(Map<String, Object> sub) {
    var mapping = mapping(sub);
    if ("READY".equals(mapping.get("state"))) {
      var p = provider.plan(s(mapping, "providerPlanId"));
      verifyPlan(sub, mapping, p);
      return mapping;
    }
    String id = s(mapping, "id"), lease = s(mapping, "lease");
    try {
      var p =
          Boolean.TRUE.equals(mapping.get("create"))
              ? creation(() -> provider.createPlan(sub, id))
              : scan(provider::plans, "quavikPlanVersion", id);
      if (p == null) throw error(503, "Provider plan creation remains unconfirmed");
      verifyPlan(sub, mapping, p);
      tx.executeWithoutResult(
          t ->
              db.update(
                  "update subscription_provider_plans set"
                      + " state='READY',provider_plan_id=?,operation_token=null,operation_until=null,updated_at=?"
                      + " where id=? and operation_token=?",
                  p.get("id"),
                  now(),
                  id,
                  lease));
      return db.one("select * from subscription_provider_plans where id=?", id);
    } catch (RuntimeException e) {
      tx.executeWithoutResult(
          t ->
              db.update(
                  "update subscription_provider_plans set"
                      + " state=?,operation_token=null,operation_until=null,updated_at=?"
                      + " where id=? and operation_token=?",
                  e instanceof CreationRejected ? "REJECTED" : "CREATE_UNKNOWN",
                  now(),
                  id,
                  lease));
      throw e;
    }
  }

  private void verifyPlan(
      Map<String, Object> sub, Map<String, Object> mapping, Map<String, Object> p) {
    RazorpaySubscriptionProvider.id(s(p, "id"), "plan_");
    var item = map(p.get("item"));
    var notes = map(p.get("notes"));
    if (!"monthly".equals(p.get("period"))
        || n(p, "interval") != n(sub, "termMonths")
        || n(item, "amount") != n(sub, "priceMinor")
        || !"INR".equals(item.get("currency"))
        || !s(mapping, "id").equals(notes.get("quavikPlanVersion"))
        || !s(sub, "offerId").equals(notes.get("offerId"))
        || !s(sub, "offerVersion").equals(Objects.toString(notes.get("offerVersion"), ""))
        || !s(sub, "providerMode").equals(notes.get("mode")))
      throw error(502, "Provider plan does not match the immutable offer");
  }

  private void verifySubscription(Map<String, Object> sub, Map<String, Object> remote) {
    var mapping =
        db.one(
            "select * from subscription_provider_plans where id=?", sub.get("providerPlanRowId"));
    var notes = map(remote.get("notes"));
    RazorpaySubscriptionProvider.id(s(remote, "id"), "sub_");
    if (!s(mapping, "providerPlanId").equals(remote.get("plan_id"))
        || n(remote, "quantity") != 1
        || n(remote, "total_count") != n(sub, "totalCycles")
        || !s(sub, "id").equals(notes.get("quavikSubscriptionId"))
        || !s(sub, "offerId").equals(notes.get("offerId"))
        || !s(sub, "offerVersion").equals(Objects.toString(notes.get("offerVersion"), ""))
        || !s(sub, "providerMode").equals(notes.get("mode"))
        || (sub.get("providerSubscriptionId") != null
            && !sub.get("providerSubscriptionId").equals(remote.get("id"))))
      throw error(502, "Provider mandate does not match the saved subscription");
  }

  private void createOrRecover(Map<String, Object> original, String lease) {
    String owner = s(original, "accountId"), id = s(original, "id");
    var plan = ensurePlan(original);
    var claimed =
        tx.execute(
            t -> {
              lock(owner);
              var row = db.one("select * from plan_subscriptions where id=? for update", id);
              if (!lease.equals(row.get("operationToken")))
                throw error(409, "Subscription operation changed");
              boolean sent = Boolean.TRUE.equals(row.get("createSent"));
              db.update(
                  "update plan_subscriptions set provider_plan_row_id=?,create_sent=true where"
                      + " id=?",
                  plan.get("id"),
                  id);
              var r = new LinkedHashMap<>(row);
              r.put("providerPlanRowId", plan.get("id"));
              r.put("recover", sent);
              return r;
            });
    var remote =
        Boolean.TRUE.equals(claimed.get("recover"))
            ? scan(
                offset -> provider.subscriptions(s(plan, "providerPlanId"), offset),
                "quavikSubscriptionId",
                id)
            : creation(() -> provider.createSubscription(claimed, s(plan, "providerPlanId")));
    if (remote == null) throw error(503, "Provider mandate creation remains unconfirmed");
    verifySubscription(claimed, remote);
    apply(claimed, remote, cycles(claimed, remote, null, null, false), null, null, null, false);
  }

  private record Cycle(
      Map<String, Object> invoice,
      Map<String, Object> payment,
      List<Map<String, Object>> adjustments,
      String state,
      int refunded) {}

  private static long epoch(Object value) {
    long n = BillingService.number(value);
    if (n < 1 || n > 4102444800L) throw error(502, "Invalid provider timestamp");
    return n;
  }

  private List<Cycle> cycles(
      Map<String, Object> sub,
      Map<String, Object> remote,
      Map<String, Object> target,
      Map<String, Object> requiredAdjustment,
      boolean dispute) {
    var candidates = new LinkedHashMap<String, Map<String, Object>>();
    boolean finished = false;
    for (int page = 0; page < 3; page++) {
      var rows = items(provider.invoices(s(remote, "id"), page * 100));
      for (var row : rows) {
        if (!remote.get("id").equals(row.get("subscription_id")))
          throw error(502, "Invoice belongs to another mandate");
        if ("paid".equals(row.get("status"))
            && row.get("billing_start") != null
            && row.get("billing_end") != null
            && epoch(row.get("billing_end")) > clock.instant().getEpochSecond())
          candidates.put(s(row, "id"), row);
      }
      if (rows.size() < 100) {
        finished = true;
        break;
      }
    }
    if (!finished) throw error(503, "Invoice history exceeds the bounded reconciliation window");
    for (var r :
        db.rows(
            "select provider_invoice_id from subscription_invoices where subscription_id=? and"
                + " period_end>?",
            sub.get("id"),
            now()))
      candidates.putIfAbsent(
          s(r, "providerInvoiceId"), provider.invoice(s(r, "providerInvoiceId")));
    if (target != null) candidates.put(s(target, "id"), target);
    if (candidates.size() > 6)
      throw error(503, "Unexpected overlapping billing periods require merchant support");
    var verified = new ArrayList<Cycle>();
    for (var inv : candidates.values()) {
      if (!"paid".equals(inv.get("status"))
          || inv.get("billing_start") == null
          || inv.get("billing_end") == null) continue;
      verified.add(verifyCycle(sub, remote, inv, requiredAdjustment, dispute));
    }
    return verified;
  }

  private Cycle verifyCycle(
      Map<String, Object> sub,
      Map<String, Object> remote,
      Map<String, Object> inv,
      Map<String, Object> requiredAdjustment,
      boolean dispute) {
    String invoice = RazorpaySubscriptionProvider.id(s(inv, "id"), "inv_"),
        payment = RazorpaySubscriptionProvider.id(s(inv, "payment_id"), "pay_"),
        order = RazorpaySubscriptionProvider.id(s(inv, "order_id"), "order_");
    long start = epoch(inv.get("billing_start")),
        end = epoch(inv.get("billing_end")),
        paid = epoch(inv.get("paid_at"));
    long days = (end - start) / 86400, term = n(sub, "termMonths");
    if (!remote.get("id").equals(inv.get("subscription_id"))
        || n(inv, "amount") != n(sub, "priceMinor")
        || n(inv, "amount_paid") != n(sub, "priceMinor")
        || n(inv, "amount_due") != 0
        || !"INR".equals(inv.get("currency"))
        || Boolean.TRUE.equals(inv.get("partial_payment"))
        || paid > clock.instant().getEpochSecond()
        || end <= start
        || days < 28 * term - 2
        || days > 31 * term + 2)
      throw error(502, "Paid invoice does not match the saved billing term");
    var p = provider.payment(payment);
    if (!payment.equals(p.get("id"))
        || !invoice.equals(p.get("invoice_id"))
        || !order.equals(p.get("order_id"))
        || !Boolean.TRUE.equals(p.get("captured"))
        || !Set.of("captured", "refunded").contains(s(p, "status"))
        || n(p, "amount") != n(sub, "priceMinor")
        || !"INR".equals(p.get("currency"))
        || epoch(p.get("created_at")) > clock.instant().getEpochSecond())
      throw error(502, "Captured payment does not match the subscription invoice");
    var adjustments = new LinkedHashMap<String, Map<String, Object>>();
    int refunded = 0;
    if (n(p, "amount_refunded") > 0) {
      var refunds = items(provider.refunds(payment));
      if (refunds.size() >= 100)
        throw error(503, "Refund history requires merchant reconciliation");
      for (var refund : refunds)
        if ("processed".equals(refund.get("status"))) {
          validAdjustment(sub, p, refund, false);
          adjustments.put(s(refund, "id"), refund);
          refunded = Math.addExact(refunded, n(refund, "amount"));
        }
      if (refunded == 0 || refunded > n(p, "amount") || refunded > n(p, "amount_refunded"))
        throw error(503, "Processed refunds are not yet consistent with the fetched payment");
    }
    String state = refunded > 0 ? "REFUNDED" : "PAID";
    if (requiredAdjustment != null && payment.equals(requiredAdjustment.get("payment_id"))) {
      validAdjustment(sub, p, requiredAdjustment, dispute);
      if (dispute && "lost".equals(requiredAdjustment.get("status"))) {
        state = "DISPUTED";
        adjustments.put(s(requiredAdjustment, "id"), requiredAdjustment);
      } else if (!dispute) {
        if (n(p, "amount_refunded") < n(requiredAdjustment, "amount"))
          throw error(503, "Refund is not yet reflected on the captured payment");
        state = "REFUNDED";
        adjustments.put(s(requiredAdjustment, "id"), requiredAdjustment);
        refunded = Math.max(refunded, n(requiredAdjustment, "amount"));
      }
    }
    return new Cycle(inv, p, List.copyOf(adjustments.values()), state, refunded);
  }

  private void validAdjustment(
      Map<String, Object> sub,
      Map<String, Object> payment,
      Map<String, Object> a,
      boolean dispute) {
    RazorpaySubscriptionProvider.id(s(a, "id"), dispute ? "disp_" : "rfnd_");
    if (!payment.get("id").equals(a.get("payment_id"))
        || !"INR".equals(a.get("currency"))
        || n(a, "amount") < 1
        || n(a, "amount") > n(sub, "priceMinor")
        || (!dispute && !"processed".equals(a.get("status"))))
      throw error(502, "Provider adjustment does not match the captured cycle");
    if (dispute
        && "lost".equals(a.get("status"))
        && (n(a, "amount_deducted") < 1 || n(a, "amount_deducted") > n(a, "amount")))
      throw error(503, "Lost dispute deduction is not yet verified");
  }

  private boolean duplicate(String event, String digest) {
    var rows = db.rows("select payload_hash from subscription_events where id=?", event);
    if (rows.isEmpty()) return false;
    if (!digest.equals(rows.getFirst().get("payloadHash")))
      throw error(400, "Event ID belongs to different data");
    return true;
  }

  private void apply(
      Map<String, Object> original,
      Map<String, Object> remote,
      List<Cycle> cycles,
      String event,
      String type,
      String digest,
      boolean cancellationConfirmed) {
    String owner = s(original, "accountId");
    tx.executeWithoutResult(
        t -> {
          lock(owner);
          var row =
              db.one(
                  "select * from plan_subscriptions where id=? and account_id=? for update",
                  original.get("id"),
                  owner);
          mode(row);
          verifySubscription(row, remote);
          if (event != null && duplicate(event, digest)) return;
          String state = s(remote, "status").toUpperCase(Locale.ROOT);
          if (!Set.of(
                  "CREATED",
                  "AUTHENTICATED",
                  "ACTIVE",
                  "PENDING",
                  "HALTED",
                  "PAUSED",
                  "CANCELLED",
                  "COMPLETED",
                  "EXPIRED")
              .contains(state)) throw error(502, "Unsupported provider subscription state");
          if (TERMINAL.contains(row.get("state"))) state = s(row, "state");
          String url = s(remote, "short_url");
          if (!url.isBlank() && !RazorpayPaymentProvider.safeCheckoutUrl(url))
            throw error(502, "Invalid hosted authorization URL");
          if (n(remote, "paid_count") > n(row, "totalCycles"))
            throw error(502, "Invalid provider billing count");
          for (var c : cycles) {
            var i = c.invoice;
            String iid = s(i, "id"), pid = s(c.payment, "id");
            var old =
                db.rows(
                    "select * from subscription_invoices where provider_invoice_id=? for update",
                    iid);
            String cycleState = c.state;
            if (!old.isEmpty()) {
              var before = old.getFirst();
              if (!row.get("id").equals(before.get("subscriptionId"))
                  || !pid.equals(before.get("providerPaymentId"))
                  || !s(i, "order_id").equals(before.get("providerOrderId"))
                  || epoch(i.get("billing_start"))
                      != Instant.parse(s(before, "periodStart")).getEpochSecond()
                  || epoch(i.get("billing_end"))
                      != Instant.parse(s(before, "periodEnd")).getEpochSecond()
                  || n(i, "amount") != n(before, "priceMinor"))
                throw error(502, "An immutable invoice binding changed");
              if (!"PAID".equals(before.get("state"))) cycleState = s(before, "state");
              db.update(
                  "update subscription_invoices set state=?,verified_at=? where"
                      + " provider_invoice_id=?",
                  cycleState,
                  now(),
                  iid);
              db.update(
                  "update subscription_payments set"
                      + " refunded_minor=greatest(refunded_minor,?),state=? where"
                      + " provider_payment_id=?",
                  c.refunded,
                  cycleState.equals("PAID") ? "CAPTURED" : cycleState,
                  pid);
            } else {
              db.update(
                  "insert into"
                      + " subscription_invoices(provider_invoice_id,subscription_id,provider_order_id,provider_payment_id,price_minor,currency,period_start,period_end,paid_at,verified_at,state)"
                      + " values(?,?,?,?,?,'INR',?,?,?,?,?)",
                  iid,
                  row.get("id"),
                  i.get("order_id"),
                  pid,
                  i.get("amount"),
                  Instant.ofEpochSecond(epoch(i.get("billing_start"))).atOffset(ZoneOffset.UTC),
                  Instant.ofEpochSecond(epoch(i.get("billing_end"))).atOffset(ZoneOffset.UTC),
                  Instant.ofEpochSecond(epoch(i.get("paid_at"))).atOffset(ZoneOffset.UTC),
                  now(),
                  cycleState);
              db.update(
                  "insert into"
                      + " subscription_payments(provider_payment_id,provider_invoice_id,amount_minor,currency,captured_at,refunded_minor,state)"
                      + " values(?,?,?,'INR',?,?,?)",
                  pid,
                  iid,
                  c.payment.get("amount"),
                  Instant.ofEpochSecond(epoch(c.payment.get("created_at")))
                      .atOffset(ZoneOffset.UTC),
                  c.refunded,
                  cycleState.equals("PAID") ? "CAPTURED" : cycleState);
            }
            for (var adjustment : c.adjustments) {
              var prior =
                  db.rows(
                      "select provider_payment_id from subscription_adjustments where"
                          + " provider_id=?",
                      adjustment.get("id"));
              if (!prior.isEmpty() && !pid.equals(prior.getFirst().get("providerPaymentId")))
                throw error(502, "Adjustment belongs to another cycle");
              if (prior.isEmpty())
                db.update(
                    "insert into"
                        + " subscription_adjustments(provider_id,provider_payment_id,kind,amount_minor,currency,verified_at)"
                        + " values(?,?,?,?,'INR',?)",
                    adjustment.get("id"),
                    pid,
                    s(adjustment, "id").startsWith("rfnd_") ? "REFUND" : "DISPUTE",
                    adjustment.get("amount"),
                    now());
            }
          }
          boolean ended = TERMINAL.contains(state),
              confirmed = cancellationConfirmed || Boolean.TRUE.equals(row.get("cancelAtEnd"));
          db.update(
              "update plan_subscriptions set"
                  + " state=?,provider_status=?,provider_subscription_id=?,checkout_url=?,billed_cycles=greatest(billed_cycles,?),cancel_at_end=?,cancel_confirmed_at=case"
                  + " when ? then coalesce(cancel_confirmed_at,?) else cancel_confirmed_at"
                  + " end,operation_token=null,operation_until=null,failure_code=null,updated_at=?"
                  + " where id=?",
              state,
              s(remote, "status"),
              remote.get("id"),
              url.isBlank() ? null : url,
              n(remote, "paid_count"),
              confirmed,
              cancellationConfirmed,
              now(),
              now(),
              row.get("id"));
          if (ended && !futurePaid(s(row, "id")))
            db.update(
                "update plan_subscriptions set active_account_id=null where id=?", row.get("id"));
          if (event != null)
            db.update(
                "insert into"
                    + " subscription_events(id,event_type,payload_hash,subscription_id,created_at)"
                    + " values(?,?,?,?,?)",
                event,
                type,
                digest,
                row.get("id"),
                now());
        });
  }

  public Map<String, Object> reconcile(String owner, String id) {
    if ("FAILED".equals(owned(owner, id).get("state"))) return get(owner, id);
    return PaymentCallBudget.within(
        () -> {
          var claim = operation(owner, id);
          String lease = s(claim, "operationToken");
          try {
            if (claim.get("providerSubscriptionId") == null) createOrRecover(claim, lease);
            var row = owned(owner, id);
            if (row.get("providerSubscriptionId") != null) {
              var remote = provider.subscription(s(row, "providerSubscriptionId"));
              verifySubscription(row, remote);
              apply(row, remote, cycles(row, remote, null, null, false), null, null, null, false);
            }
            return get(owner, id);
          } catch (RuntimeException e) {
            if (e instanceof CreationRejected) {
              rejected(owner, id, lease);
              return get(owner, id);
            }
            unknown(owner, id, lease);
            throw e;
          }
        });
  }

  private Map<String, Object> operation(String owner, String id) {
    return tx.execute(
        t -> {
          lock(owner);
          var row =
              db.one(
                  "select * from plan_subscriptions where id=? and account_id=? for update",
                  id,
                  owner);
          mode(row);
          if (!provider.operational()) throw error(503, provider.unavailableReason());
          if (row.get("operationUntil") != null
              && Instant.parse(s(row, "operationUntil")).isAfter(clock.instant()))
            throw error(409, "A subscription operation is already in progress");
          if (row.get("reconciledAt") != null
              && Instant.parse(s(row, "reconciledAt")).isAfter(clock.instant().minusSeconds(5)))
            throw error(429, "Wait five seconds before reconciling again");
          String lease = Db.id();
          db.update(
              "update plan_subscriptions set operation_token=?,operation_until=?,reconciled_at=?"
                  + " where id=?",
              lease,
              now().plusSeconds(45),
              now(),
              id);
          var result = new LinkedHashMap<>(row);
          result.put("operationToken", lease);
          return result;
        });
  }

  public Map<String, Object> cancel(String owner, String id) {
    return PaymentCallBudget.within(
        () -> {
          var before = owned(owner, id);
          if (Boolean.TRUE.equals(before.get("cancelAtEnd"))
              || TERMINAL.contains(before.get("state"))) return dto(before);
          var row = operation(owner, id);
          if (row.get("providerSubscriptionId") == null) {
            unknown(owner, id, s(row, "operationToken"));
            throw error(409, "First reconcile the unconfirmed mandate before cancelling");
          }
          tx.executeWithoutResult(
              t -> {
                lock(owner);
                db.update(
                    "update plan_subscriptions set cancel_requested=true where id=? and"
                        + " account_id=?",
                    id,
                    owner);
              });
          try {
            var remote = provider.subscription(s(row, "providerSubscriptionId"));
            verifySubscription(row, remote);
            var verified = cycles(row, remote, null, null, false);
            boolean paidCurrent =
                verified.stream()
                    .anyMatch(
                        c ->
                            c.state.equals("PAID")
                                && epoch(c.invoice.get("billing_start"))
                                    <= clock.instant().getEpochSecond()
                                && epoch(c.invoice.get("billing_end"))
                                    > clock.instant().getEpochSecond());
            boolean end = "active".equals(remote.get("status")) && paidCurrent;
            var cancelled = provider.cancel(s(remote, "id"), end);
            verifySubscription(row, cancelled);
            if (!end && !TERMINAL.contains(s(cancelled, "status").toUpperCase(Locale.ROOT)))
              throw error(503, "Provider cancellation remains unconfirmed");
            apply(
                row, cancelled, cycles(row, cancelled, null, null, false), null, null, null, true);
            return get(owner, id);
          } catch (RuntimeException e) {
            unknown(owner, id, s(row, "operationToken"));
            throw e;
          }
        });
  }

  public Map<String, Object> event(
      byte[] raw, String signature, String event, boolean allowUnrelated) {
    return PaymentCallBudget.within(
        () -> {
          if (event == null || !event.matches("[A-Za-z0-9_-]{1,150}"))
            throw error(400, "A bounded Razorpay event ID is required");
          var body = provider.verifyEvent(raw, signature);
          String type = s(body, "event"), digest = Db.hash(new String(raw, StandardCharsets.UTF_8));
          if (duplicate(event, digest)) return Map.of("received", true, "duplicate", true);
          var payload = map(body.get("payload"));
          Map<String, Object> target = null, adjustment = null, remote;
          boolean dispute = false;
          String subId = null;
          if (type.startsWith("subscription.")) {
            String id = s(map(map(payload.get("subscription")).get("entity")), "id");
            RazorpaySubscriptionProvider.id(id, "sub_");
            subId = id;
          } else if (type.equals("invoice.paid")) {
            String id = s(map(map(payload.get("invoice")).get("entity")), "id");
            target = provider.invoice(RazorpaySubscriptionProvider.id(id, "inv_"));
            subId = s(target, "subscription_id");
          } else if (Set.of(
                  "payment.captured",
                  "refund.processed",
                  "payment.dispute.lost",
                  "payment.dispute.created",
                  "payment.dispute.won")
              .contains(type)) {
            Map<String, Object> payment;
            if (type.startsWith("refund.")) {
              adjustment =
                  provider.refund(
                      RazorpaySubscriptionProvider.id(
                          s(map(map(payload.get("refund")).get("entity")), "id"), "rfnd_"));
              if (!"processed".equals(adjustment.get("status")))
                return Map.of("received", true, "ignored", true);
              payment = provider.payment(s(adjustment, "payment_id"));
            } else if (type.startsWith("payment.dispute.")) {
              dispute = true;
              adjustment =
                  provider.dispute(
                      RazorpaySubscriptionProvider.id(
                          s(map(map(payload.get("dispute")).get("entity")), "id"), "disp_"));
              payment = provider.payment(s(adjustment, "payment_id"));
            } else
              payment =
                  provider.payment(
                      RazorpaySubscriptionProvider.id(
                          s(map(map(payload.get("payment")).get("entity")), "id"), "pay_"));
            if (payment.get("invoice_id") == null)
              return allowUnrelated ? null : Map.of("received", true, "ignored", true);
            target = provider.invoice(s(payment, "invoice_id"));
            subId = s(target, "subscription_id");
          } else return allowUnrelated ? null : Map.of("received", true, "ignored", true);
          if (subId == null || subId.isBlank())
            return allowUnrelated ? null : Map.of("received", true, "ignored", true);
          var rows =
              db.rows("select * from plan_subscriptions where provider_subscription_id=?", subId);
          if (rows.isEmpty()) {
            if (type.startsWith("subscription.")) {
              var fetched = provider.subscription(RazorpaySubscriptionProvider.id(subId, "sub_"));
              String local = s(map(fetched.get("notes")), "quavikSubscriptionId");
              rows = db.rows("select * from plan_subscriptions where id=?", local);
              if (!rows.isEmpty() && rows.getFirst().get("providerPlanRowId") != null)
                remote = fetched;
              else return Map.of("received", true, "ignored", true);
            } else return allowUnrelated ? null : Map.of("received", true, "ignored", true);
          } else remote = provider.subscription(subId);
          var row = rows.getFirst();
          mode(row);
          verifySubscription(row, remote);
          apply(
              row,
              remote,
              cycles(row, remote, target, adjustment, dispute),
              event,
              type,
              digest,
              false);
          return Map.of("received", true);
        });
  }
}
