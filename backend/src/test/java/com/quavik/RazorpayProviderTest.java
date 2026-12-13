package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.*;
import tools.jackson.databind.json.JsonMapper;

/** Real HTTP adapter and raw HMAC against an isolated loopback fixture, never a live merchant. */
class RazorpayProviderTest {
  HttpServer server;
  Db db;
  RazorpayPaymentProvider provider;
  String order;
  Map<String, Object> snapshot;
  AtomicReference<String> path = new AtomicReference<>(),
      requestBody = new AtomicReference<>(),
      authorization = new AtomicReference<>();
  String response = "{}";
  int status = 200;
  CountDownLatch headers = new CountDownLatch(1), releaseBody = new CountDownLatch(1);
  boolean stallBody;
  Clock clock = Clock.fixed(Instant.parse("2026-11-14T12:00:00Z"), ZoneOffset.UTC);
  RazorpayProperties keys =
      new RazorpayProperties("TEST", "rzp_test_unit", "api-secret", "webhook-secret", false);

  @BeforeEach
  void setup() throws Exception {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/",
        ex -> {
          path.set(ex.getRequestURI().toASCIIString());
          requestBody.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
          authorization.set(ex.getRequestHeaders().getFirst("Authorization"));
          byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
          if (status == 302) ex.getResponseHeaders().add("Location", "http://127.0.0.1:1/stolen");
          ex.sendResponseHeaders(status, bytes.length);
          try (var out = ex.getResponseBody()) {
            if (stallBody) {
              out.write(bytes[0]);
              out.flush();
              headers.countDown();
              try {
                releaseBody.await(3, TimeUnit.SECONDS);
              } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
              }
            }
            out.write(bytes);
          }
        });
    server.start();
    db = spy(new Db(null, JsonMapper.builder().build()));
    order = Db.id();
    snapshot =
        Map.of(
            "id",
            order,
            "priceMinor",
            2350,
            "currency",
            "EUR",
            "productTitle",
            "Immutable pack",
            "productId",
            "incident-pack",
            "providerMode",
            "TEST");
    doReturn(snapshot).when(db).one("select * from payment_orders where id=?", order);
    provider =
        new RazorpayPaymentProvider(
            keys,
            new ApplicationSecurityTest().props(true),
            db,
            clock,
            URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1/"));
  }

  @AfterEach
  void stop() {
    releaseBody.countDown();
    server.stop(0);
  }

  @Test
  void stalledBodyHonorsAggregateDeadlineAndDoesNotResetItForAnotherCall() throws Exception {
    stallBody = true;
    response = "{\"id\":\"plink_stalled\"}";
    long started = System.nanoTime();
    try {
      assertThrows(
          RuntimeException.class,
          () ->
              PaymentCallBudget.within(
                  Duration.ofMillis(700), () -> provider.checkout("plink_stalled")));
      assertTrue(
          headers.await(1, TimeUnit.SECONDS),
          "Fixture must actually send headers and then stall its body");
      assertTrue(
          Duration.ofNanos(System.nanoTime() - started).compareTo(Duration.ofSeconds(2)) < 0);
      assertThrows(
          RuntimeException.class,
          () ->
              PaymentCallBudget.within(
                  Duration.ofMillis(1),
                  () -> {
                    try {
                      Thread.sleep(5);
                    } catch (InterruptedException e) {
                      Thread.currentThread().interrupt();
                    }
                    return provider.checkout("plink_expired");
                  }));
    } finally {
      releaseBody.countDown();
    }
    assertEquals(
        15000,
        PaymentCallBudget.remainingMillis(),
        "Deadline must not leak to another request on this thread");
  }

  @Test
  void standardLinkUsesServerSnapshotNoNotificationsAndBasicAuth() {
    response = "{\"id\":\"plink_fixture\"}";
    provider.createCheckout(order);
    assertEquals("/v1/payment_links", path.get());
    assertEquals(
        "Basic "
            + Base64.getEncoder()
                .encodeToString("rzp_test_unit:api-secret".getBytes(StandardCharsets.UTF_8)),
        authorization.get());
    var body = db.parse(requestBody.get());
    assertEquals(2350, body.get("amount"));
    assertEquals("EUR", body.get("currency"));
    assertEquals("Immutable pack", body.get("description"));
    assertEquals(order, body.get("reference_id"));
    assertEquals(false, body.get("accept_partial"));
    assertEquals(Map.of("sms", false, "email", false), body.get("notify"));
    assertEquals(false, body.get("reminder_enable"));
    assertEquals(
        clock.instant().plusSeconds(1800).getEpochSecond(),
        ((Number) body.get("expire_by")).longValue());
    assertEquals("http://localhost:5173/billing/return?order=" + order, body.get("callback_url"));
    assertFalse(body.containsKey("customer"));
  }

  @Test
  void recoveryUsesDocumentedReferenceFilterAndExactMatch() {
    response =
        db.stringify(
            Map.of(
                "payment_links",
                List.of(
                    Map.of("reference_id", "other"),
                    Map.of("reference_id", order, "id", "plink_fixture"))));
    assertEquals("plink_fixture", provider.findCheckout(order).get("id"));
    assertEquals("/v1/payment_links?reference_id=" + order + "&count=100", path.get());
    response =
        db.stringify(
            Map.of(
                "payment_links",
                List.of(Map.of("reference_id", order), Map.of("reference_id", order))));
    assertThrows(RuntimeException.class, () -> provider.findCheckout(order));
  }

  @Test
  void rawHmacCannotBeReusedForWhitespaceChangedBody() throws Exception {
    byte[] raw =
        "{\"event\":\"payment_link.paid\",\"label\":\"café\"}".getBytes(StandardCharsets.UTF_8);
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec("webhook-secret".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    String sig = HexFormat.of().formatHex(mac.doFinal(raw));
    assertEquals("payment_link.paid", provider.verifyEvent(raw, sig).get("event"));
    assertThrows(
        RuntimeException.class,
        () ->
            provider.verifyEvent(
                (new String(raw, StandardCharsets.UTF_8) + " ").getBytes(StandardCharsets.UTF_8),
                sig));
    assertThrows(RuntimeException.class, () -> provider.verifyEvent(raw, null));
    assertThrows(RuntimeException.class, () -> provider.verifyEvent(raw, "0".repeat(64)));
  }

  @Test
  void invalidCredentialsAndLiveDefaultFailClosedWithoutNetwork() {
    var app = new ApplicationSecurityTest().props(true);
    var production =
        new RazorpayPaymentProvider(
            new RazorpayProperties("LIVE", "rzp_live_unit", "secret", "webhook", false),
            app,
            db,
            clock);
    assertFalse(production.configured());
    assertThrows(RuntimeException.class, () -> production.createCheckout(order));
    assertNull(path.get());
    assertFalse(
        new RazorpayPaymentProvider(
                new RazorpayProperties("TEST", "rzp_live_unit", "secret", "webhook", false),
                app,
                db,
                clock)
            .configured());
    assertThrows(
        IllegalArgumentException.class,
        () ->
            new RazorpayPaymentProvider(
                keys, app, db, clock, URI.create("http://remote.example/v1/")));
    assertThrows(
        IllegalArgumentException.class,
        () ->
            new RazorpayPaymentProvider(
                new RazorpayProperties("LIVE", "rzp_live_unit", "s", "w", true),
                app,
                db,
                clock,
                URI.create("http://localhost/v1/")));
  }

  @Test
  void redirectsAndOversizedOrInvalidResponsesNeverBecomeProviderFacts() {
    status = 302;
    assertThrows(RuntimeException.class, () -> provider.checkout("plink_fixture"));
    status = 200;
    response = "x".repeat(262145);
    assertThrows(RuntimeException.class, () -> provider.checkout("plink_fixture"));
    response = "not-json";
    assertThrows(RuntimeException.class, () -> provider.checkout("plink_fixture"));
    assertThrows(RuntimeException.class, () -> provider.payment("pay_../../escape"));
  }

  @Test
  void hostedUrlValidationIsExactOriginAndSafeCanonicalPath() {
    for (String value : List.of("https://rzp.io/i/valid", "https://rzp.io/valid"))
      assertTrue(RazorpayPaymentProvider.safeCheckoutUrl(value));
    for (String value :
        List.of(
            "http://rzp.io/i/valid",
            "https://rzp.io.evil/i/valid",
            "https://u@rzp.io/i/valid",
            "https://rzp.io:443/i/valid",
            "https://rzp.io/i/valid?q=x",
            "https://rzp.io/i/valid#x",
            "https://rzp.io/i/../valid",
            "https://rzp.io//valid",
            "https://rzp.io/i/%61"))
      assertFalse(RazorpayPaymentProvider.safeCheckoutUrl(value), value);
  }

  @Test
  void disputeLookupUsesFixedReadOnlyProviderResourceAndRejectsTraversal() {
    response = "{\"id\":\"disp_fixture\",\"status\":\"lost\"}";
    assertEquals("lost", provider.dispute("disp_fixture").get("status"));
    assertEquals("/v1/disputes/disp_fixture", path.get());
    assertThrows(RuntimeException.class, () -> provider.dispute("disp_../../payments"));
  }
}
