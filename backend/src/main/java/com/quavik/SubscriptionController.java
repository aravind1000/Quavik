package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/billing/subscriptions")
public class SubscriptionController {
  private final SubscriptionService subscriptions;

  public SubscriptionController(SubscriptionService subscriptions) {
    this.subscriptions = subscriptions;
  }

  @PostMapping
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> b) {
    InterviewCreditService.only(b, Set.of("offerId", "expectedVersion", "clientRequestId"));
    if (!(b.get("offerId") instanceof String offer)
        || !offer.matches("(plus|max)-(1|6|12)m")
        || !(b.get("clientRequestId") instanceof String request))
      throw error(400, "A valid offer and request UUID are required");
    return subscriptions.create(
        user(auth),
        offer,
        InterviewCreditService.number(b, "expectedVersion", 1, Integer.MAX_VALUE),
        request);
  }

  @GetMapping
  Map<String, Object> list(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return subscriptions.list(user(auth), page, size);
  }

  @GetMapping("/{id}")
  Map<String, Object> get(Authentication auth, @PathVariable String id) {
    BillingController.uuid(id);
    return subscriptions.get(user(auth), id);
  }

  private void empty(Map<String, Object> b) {
    if (b != null && !b.isEmpty()) throw error(400, "This action accepts no fields");
  }

  @PostMapping("/{id}/reconcile")
  Map<String, Object> reconcile(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> b) {
    BillingController.uuid(id);
    empty(b);
    return subscriptions.reconcile(user(auth), id);
  }

  @PostMapping("/{id}/cancel")
  Map<String, Object> cancel(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> b) {
    BillingController.uuid(id);
    empty(b);
    return subscriptions.cancel(user(auth), id);
  }

  @PostMapping("/webhook")
  Map<String, Object> webhook(
      @RequestBody byte[] raw,
      @RequestHeader(value = "X-Razorpay-Signature", required = false) String signature,
      @RequestHeader(value = "X-Razorpay-Event-Id", required = false) String event) {
    return subscriptions.event(raw, signature, event, false);
  }

  @ExceptionHandler(SubscriptionCatalogueService.PriceChanged.class)
  ResponseEntity<Map<String, Object>> price() {
    return ResponseEntity.status(409)
        .body(
            Map.of(
                "code",
                "SUBSCRIPTION_PRICE_CHANGED",
                "message",
                "The subscription price changed before mandate creation. Review the current quote"
                    + " before authorizing a new request."));
  }
}
