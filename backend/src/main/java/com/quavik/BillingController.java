package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/billing")
public class BillingController {
  private final Db db;
  private final BillingService billing;
  private final PaymentAccessService access;
  private final SubscriptionService subscriptions;

  public BillingController(
      Db db,
      BillingService billing,
      PaymentAccessService access,
      SubscriptionService subscriptions) {
    this.db = db;
    this.billing = billing;
    this.access = access;
    this.subscriptions = subscriptions;
  }

  @PostMapping("/checkout")
  Map<String, Object> checkout(Authentication auth, @RequestBody Map<String, Object> b) {
    if (!Set.of("productId", "clientRequestId", "expectedVersion").containsAll(b.keySet())
        || !b.keySet().containsAll(Set.of("productId", "clientRequestId"))
        || !(b.get("productId") instanceof String product)
        || !(Set.of("incident-pack", "company-pass").contains(product)
            || PlanService.PRODUCTS.contains(product))
        || !(b.get("clientRequestId") instanceof String request))
      throw error(400, "Only productId and clientRequestId are accepted and required");
    uuid(request);
    if (b.containsKey("expectedVersion") && !PlanService.PRODUCTS.contains(product))
      throw error(400, "Versioned checkout is supported only for plans here");
    Integer version =
        b.containsKey("expectedVersion")
            ? InterviewCreditService.number(b, "expectedVersion", 0, Integer.MAX_VALUE)
            : null;
    return billing.checkout(user(auth), product, request, version);
  }

  @GetMapping("/orders")
  Map<String, Object> orders(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    if (page < 0 || page > 10000 || size < 1 || size > 50) throw error(400, "Invalid pagination");
    return billing.orders(user(auth), page, size);
  }

  @GetMapping("/orders/{id}")
  Map<String, Object> order(Authentication auth, @PathVariable String id) {
    uuid(id);
    return billing.order(user(auth), id);
  }

  @PostMapping("/orders/{id}/reconcile")
  Map<String, Object> reconcile(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> body) {
    uuid(id);
    if (body != null && !body.isEmpty()) throw error(400, "Reconciliation accepts no fields");
    return billing.reconcile(user(auth), id);
  }

  @PostMapping("/webhook")
  Map<String, Object> webhook(
      @RequestBody byte[] raw,
      @RequestHeader(value = "X-Razorpay-Signature", required = false) String signature,
      @RequestHeader(value = "X-Razorpay-Event-Id", required = false) String event) {
    return PaymentCallBudget.within(
        () -> {
          Map<String, Object> routed = subscriptions.dispatch(raw, signature, event);
          return routed == null ? billing.event(raw, signature, event) : routed;
        });
  }

  @GetMapping("/entitlements")
  List<Map<String, Object>> entitlements(Authentication auth) {
    return access.entitlements(user(auth));
  }

  static void uuid(String raw) {
    try {
      if (!UUID.fromString(raw).toString().equals(raw)) throw new IllegalArgumentException();
    } catch (RuntimeException e) {
      throw error(400, "A canonical UUID is required");
    }
  }

  @ExceptionHandler(PlanService.PriceChanged.class)
  ResponseEntity<Map<String, Object>> priceChanged() {
    return ResponseEntity.status(409)
        .body(
            Map.of(
                "code",
                "PLAN_PRICE_CHANGED",
                "message",
                "Plan pricing changed before order creation. Review the current server price before"
                    + " authorizing another request."));
  }
}
