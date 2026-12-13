package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/interview-studio/credits")
public class InterviewCreditController {
  private final InterviewCreditService credits;
  private final BillingService billing;

  public InterviewCreditController(InterviewCreditService credits, BillingService billing) {
    this.credits = credits;
    this.billing = billing;
  }

  @GetMapping
  Map<String, Object> wallet(Authentication auth) {
    return credits.wallet(user(auth));
  }

  @PostMapping("/sync")
  Map<String, Object> sync(
      Authentication auth, @RequestBody(required = false) Map<String, Object> b) {
    empty(b);
    return credits.sync(user(auth));
  }

  @PostMapping("/quote")
  Map<String, Object> quote(Authentication auth, @RequestBody Map<String, Object> b) {
    InterviewCreditService.only(b, Set.of("maxSeconds"));
    return credits.quote(user(auth), InterviewCreditService.number(b, "maxSeconds", 1, 7200));
  }

  @GetMapping("/history")
  Map<String, Object> history(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return credits.history(user(auth), page, size);
  }

  @GetMapping("/packs")
  Map<String, Object> packs() {
    return credits.packs(false);
  }

  @PostMapping("/checkout")
  Map<String, Object> checkout(Authentication auth, @RequestBody Map<String, Object> b) {
    InterviewCreditService.only(b, Set.of("packId", "clientRequestId", "expectedVersion"));
    String request = InterviewCreditService.string(b, "clientRequestId", 36);
    BillingController.uuid(request);
    Integer version =
        b.containsKey("expectedVersion")
            ? InterviewCreditService.number(b, "expectedVersion", 0, Integer.MAX_VALUE)
            : null;
    return billing.checkout(
        user(auth),
        credits.checkoutProduct(user(auth), InterviewCreditService.string(b, "packId", 45)),
        request,
        version);
  }

  @GetMapping("/orders")
  Map<String, Object> orders(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return credits.creditOrders(user(auth), page, size, billing);
  }

  @GetMapping("/orders/{id}")
  Map<String, Object> order(Authentication auth, @PathVariable String id) {
    BillingController.uuid(id);
    credits.requireCreditOrder(user(auth), id);
    return billing.order(user(auth), id);
  }

  @PostMapping("/orders/{id}/reconcile")
  Map<String, Object> reconcile(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> b) {
    empty(b);
    BillingController.uuid(id);
    credits.requireCreditOrder(user(auth), id);
    return billing.reconcile(user(auth), id);
  }

  @PostMapping("/rewards/claim")
  Map<String, Object> reward(
      Authentication auth, @RequestBody(required = false) Map<String, Object> b) {
    empty(b);
    return credits.claimReward(user(auth));
  }

  @PostMapping("/promo")
  Map<String, Object> promo(Authentication auth, @RequestBody Map<String, Object> b) {
    InterviewCreditService.only(b, Set.of("code"));
    return credits.promo(user(auth), InterviewCreditService.string(b, "code", 64));
  }

  static void empty(Map<String, Object> b) {
    if (b != null && !b.isEmpty()) throw error(400, "This credit action accepts no fields");
  }

  @ExceptionHandler(InterviewCreditService.PackChanged.class)
  ResponseEntity<Map<String, Object>> changedPack() {
    return ResponseEntity.status(409)
        .body(
            Map.of(
                "code",
                "CREDIT_PACK_CHANGED",
                "message",
                "Credit pack changed before order creation. Review its current price and quantity"
                    + " before authorizing another request."));
  }
}
