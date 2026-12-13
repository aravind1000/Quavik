package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import tools.jackson.databind.json.JsonMapper;

/**
 * Real loopback HTTP contract checks. No merchant credentials, application grants or real charges.
 */
class RazorpaySubscriptionProviderTest {
  HttpServer server;
  Db db;
  RazorpaySubscriptionProvider provider;
  final AtomicReference<String> path = new AtomicReference<>(),
      method = new AtomicReference<>(),
      requestBody = new AtomicReference<>(),
      authorization = new AtomicReference<>();
  final AtomicInteger requests = new AtomicInteger();
  final Clock clock = Clock.fixed(Instant.parse("2026-11-15T00:00:00Z"), ZoneOffset.UTC);
  final RazorpayProperties keys =
      new RazorpayProperties(
          "TEST", "rzp_test_subunit", "synthetic-secret", "synthetic-webhook", false);
  String response = "{}";
  int responseStatus = 200;

  @BeforeEach
  void setup() throws Exception {
    db = new Db(null, JsonMapper.builder().build());
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/",
        exchange -> {
          requests.incrementAndGet();
          path.set(exchange.getRequestURI().toASCIIString());
          method.set(exchange.getRequestMethod());
          requestBody.set(
              new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
          authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
          byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(responseStatus, bytes.length);
          try (var out = exchange.getResponseBody()) {
            out.write(bytes);
          }
        });
    server.start();
    provider = provider(new SubscriptionSettings(true), keys, base());
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  URI base() {
    return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/");
  }

  RazorpaySubscriptionProvider provider(
      SubscriptionSettings settings, RazorpayProperties config, URI uri) {
    return new RazorpaySubscriptionProvider(
        config, new ApplicationSecurityTest().props(true), db, clock, settings, uri);
  }

  Map<String, Object> snapshot(int term) {
    return Map.of(
        "id",
        "11111111-1111-4111-8111-111111111111",
        "offerId",
        "plus-" + term + "m",
        "offerVersion",
        3,
        "planName",
        "Quavik Plus",
        "termMonths",
        term,
        "priceMinor",
        39900 * term,
        "totalCycles",
        120 / term);
  }

  @Test
  void createPlansUseExactImmutableTermAmountAndMappingNotes() {
    for (int term : List.of(1, 6, 12)) {
      var snapshot = snapshot(term);
      provider.createPlan(snapshot, "22222222-2222-4222-8222-222222222222");
      assertEquals("POST", method.get());
      assertEquals("/v1/plans", path.get());
      var body = db.parse(requestBody.get());
      assertEquals(Set.of("period", "interval", "item", "notes"), body.keySet());
      assertEquals("monthly", body.get("period"));
      assertEquals(term, body.get("interval"));
      @SuppressWarnings("unchecked")
      var item = (Map<String, Object>) body.get("item");
      assertEquals(39900 * term, item.get("amount"));
      assertEquals("INR", item.get("currency"));
      assertEquals("Quavik Plus / " + term + " months", item.get("name"));
      assertEquals(
          Map.of(
              "quavikPlanVersion", "22222222-2222-4222-8222-222222222222",
              "offerId", "plus-" + term + "m",
              "offerVersion", "3",
              "mode", "TEST"),
          body.get("notes"));
      assertEquals(39900 * term, snapshot.get("priceMinor"));
    }
    assertEquals(
        "Basic "
            + Base64.getEncoder()
                .encodeToString(
                    "rzp_test_subunit:synthetic-secret".getBytes(StandardCharsets.UTF_8)),
        authorization.get());
  }

  @Test
  void mandatesUseFiniteTenYearCountsAndNoPaymentLinkCallbacksOrAddons() {
    for (int term : List.of(1, 6, 12)) {
      provider.createSubscription(snapshot(term), "plan_Synthetic123");
      assertEquals("POST", method.get());
      assertEquals("/v1/subscriptions", path.get());
      var body = db.parse(requestBody.get());
      assertEquals(
          Set.of("plan_id", "quantity", "total_count", "customer_notify", "notes"), body.keySet());
      assertEquals("plan_Synthetic123", body.get("plan_id"));
      assertEquals(1, body.get("quantity"));
      assertEquals(120 / term, body.get("total_count"));
      assertEquals(false, body.get("customer_notify"));
      assertEquals(
          Map.of(
              "quavikSubscriptionId", "11111111-1111-4111-8111-111111111111",
              "offerId", "plus-" + term + "m",
              "offerVersion", "3",
              "mode", "TEST"),
          body.get("notes"));
      assertFalse(body.containsKey("callback_url"));
      assertFalse(body.containsKey("addons"));
    }
  }

  @Test
  void recoveryListsUseOnlyValidatedPlanAndInvoiceSubscriptionFilters() {
    response = "{\"items\":[],\"count\":0,\"entity\":\"collection\"}";
    provider.plans(100);
    assertEquals("/v1/plans?count=100&skip=100", path.get());
    provider.subscriptions("plan_Synthetic123", 200);
    assertEquals("/v1/subscriptions?plan_id=plan_Synthetic123&count=100&skip=200", path.get());
    provider.invoices("sub_Synthetic123", 1200);
    assertEquals("/v1/invoices?subscription_id=sub_Synthetic123&count=100&skip=1200", path.get());
    assertEquals("GET", method.get());
    assertEquals("", requestBody.get());
    int before = requests.get();
    for (int offset : List.of(-1, 1201, Integer.MAX_VALUE))
      assertThrows(RuntimeException.class, () -> provider.invoices("sub_Synthetic123", offset));
    for (String id : List.of("sub_../payments", "sub_abc?owner=other", "https://outside.invalid"))
      assertThrows(RuntimeException.class, () -> provider.invoices(id, 0));
    assertThrows(RuntimeException.class, () -> provider.subscriptions("sub_WrongKind", 0));
    assertEquals(before, requests.get(), "Rejected identifiers must never make an HTTP request");
  }

  @Test
  void invoiceAndPaymentProofAreFetchedIndependentlyFromExactPaths() {
    response =
        "{\"id\":\"inv_Synthetic123\",\"subscription_id\":\"sub_Synthetic123\",\"payment_id\":\"pay_Synthetic123\",\"billing_start\":1794700800,\"billing_end\":1797292800}";
    var invoice = provider.invoice("inv_Synthetic123");
    assertEquals("/v1/invoices/inv_Synthetic123", path.get());
    assertEquals("sub_Synthetic123", invoice.get("subscription_id"));
    assertTrue(invoice.containsKey("billing_start"));
    response =
        "{\"id\":\"pay_Synthetic123\",\"invoice_id\":\"inv_Synthetic123\",\"captured\":true,\"status\":\"captured\"}";
    assertEquals(true, provider.payment("pay_Synthetic123").get("captured"));
    assertEquals("/v1/payments/pay_Synthetic123", path.get());
    provider.refunds("pay_Synthetic123");
    assertEquals("/v1/payments/pay_Synthetic123/refunds?count=100", path.get());
    provider.refund("rfnd_Synthetic123");
    assertEquals("/v1/refunds/rfnd_Synthetic123", path.get());
    provider.dispute("disp_Synthetic123");
    assertEquals("/v1/disputes/disp_Synthetic123", path.get());
  }

  @Test
  void cancellationSendsAnExplicitBooleanAndKeepsProviderStatusUninterpreted() {
    response = "{\"id\":\"sub_Synthetic123\",\"status\":\"active\",\"current_end\":1797292800}";
    assertEquals("active", provider.cancel("sub_Synthetic123", true).get("status"));
    assertEquals("POST", method.get());
    assertEquals("/v1/subscriptions/sub_Synthetic123/cancel", path.get());
    assertEquals(Map.of("cancel_at_cycle_end", true), db.parse(requestBody.get()));
    response = "{\"id\":\"sub_Synthetic123\",\"status\":\"cancelled\"}";
    assertEquals("cancelled", provider.cancel("sub_Synthetic123", false).get("status"));
    assertEquals(Map.of("cancel_at_cycle_end", false), db.parse(requestBody.get()));
  }

  @Test
  void disabledNewSalesRemainOperationalForExistingMandateManagement() {
    var disabled = provider(new SubscriptionSettings(false), keys, base());
    assertFalse(disabled.configured());
    assertTrue(
        disabled.operational(),
        "Turning off new sales must not block cancellation or reconciliation");
    assertTrue(disabled.unavailableReason().contains("not enabled"));
    assertEquals(0, requests.get());
  }

  @Test
  void testTransportCannotBeUsedForLiveCredentialsOrNonLoopbackOrigins() {
    var live = new RazorpayProperties("LIVE", "rzp_live_unit", "secret", "webhook", true);
    assertThrows(
        IllegalArgumentException.class,
        () -> provider(new SubscriptionSettings(true), live, base()));
    for (String uri :
        List.of(
            "https://api.razorpay.com/v1/",
            "http://remote.invalid/v1/",
            "http://127.0.0.1/v2/",
            "http://user:secret@127.0.0.1/v1/",
            "http://127.0.0.1/v1/?mode=LIVE"))
      assertThrows(
          IllegalArgumentException.class,
          () -> provider(new SubscriptionSettings(true), keys, URI.create(uri)));
    assertEquals(0, requests.get());
  }

  @Test
  void definitiveRejectionRetainsOnlyStatusWhileThrottlesRemainAmbiguous() {
    response =
        "{\"error\":{\"description\":\"PRIVATE_SENTINEL rzp_test_not_a_real_key raw provider"
            + " detail\"}}";
    responseStatus = 400;
    var rejection =
        assertThrows(
            RazorpayApiFailure.class,
            () -> provider.createSubscription(snapshot(1), "plan_Synthetic123"));
    assertEquals(400, rejection.upstreamStatus());
    assertEquals(503, rejection.getStatusCode().value());
    assertTrue(rejection.isDefinitiveCreateRejection());
    assertFalse(rejection.getMessage().contains("PRIVATE_SENTINEL"));
    assertFalse(rejection.getMessage().contains("rzp_test_not_a_real_key"));
    responseStatus = 429;
    var throttled =
        assertThrows(
            RazorpayApiFailure.class,
            () -> provider.createSubscription(snapshot(1), "plan_Synthetic123"));
    assertEquals(429, throttled.upstreamStatus());
    assertFalse(throttled.isDefinitiveCreateRejection());
    assertFalse(throttled.getMessage().contains("raw provider detail"));
  }
}
