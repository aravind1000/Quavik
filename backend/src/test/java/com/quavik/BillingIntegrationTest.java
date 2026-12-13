package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** Transaction and HTTP authorization tests. The provider here is an explicit test double. */
@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_BILLING_TEST_URL:jdbc:h2:mem:quavik-billing-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_BILLING_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_BILLING_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class BillingIntegrationTest {
  @Autowired Db db;
  @Autowired BillingService billing;
  @Autowired ContentService content;
  @Autowired MockMvc mvc;
  @MockitoBean PaymentProvider payments;
  @MockitoBean RazorpayProperties properties;
  String owner, other, order;
  Map<String, Object> link, payment;
  String mode;

  @BeforeEach
  void setup() {
    owner = account();
    other = account();
    mode = "TEST";
    when(properties.selectedMode()).thenAnswer(i -> mode);
    when(payments.mode()).thenAnswer(i -> mode);
    when(payments.configured()).thenReturn(true);
    when(payments.unavailableReason()).thenReturn("Unavailable test credentials");
    when(payments.createCheckout(anyString()))
        .thenAnswer(i -> RazorpayTestFixtures.link(db, i.getArgument(0)));
  }

  String account() {
    String u = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Billing test','UTC','LEARNER',true,false,?)",
        u,
        u + "@example.test",
        "not-a-password",
        Db.now());
    return u;
  }

  @AfterEach
  void cleanup() {
    for (String u : List.of(owner, other)) {
      db.update(
          "delete from payment_events where order_id in(select id from payment_orders where"
              + " account_id=?)",
          u);
      db.update("delete from entitlements where account_id=?", u);
      db.update("delete from payment_orders where account_id=?", u);
      db.update("delete from accounts where id=?", u);
    }
  }

  Map<String, Object> create(String product) {
    return billing.checkout(owner, product, Db.id());
  }

  void captured() {
    order = create("incident-pack").get("id").toString();
    link = RazorpayTestFixtures.link(db, order);
    link.put("status", "paid");
    link.put("amount_paid", link.get("amount"));
    link.put(
        "payments",
        List.of(
            Map.of("payment_id", "pay_unit", "amount", link.get("amount"), "status", "captured")));
    payment =
        new LinkedHashMap<>(
            Map.of(
                "id",
                "pay_unit",
                "order_id",
                link.get("order_id"),
                "amount",
                link.get("amount"),
                "currency",
                link.get("currency"),
                "status",
                "captured",
                "captured",
                true,
                "amount_refunded",
                0));
    when(payments.checkout(link.get("id").toString())).thenAnswer(i -> link);
    when(payments.payment("pay_unit")).thenAnswer(i -> payment);
    when(payments.refunds("pay_unit")).thenReturn(Map.of("items", List.of()));
  }

  byte[] body(String type, String token) {
    var payload =
        type.equals("refund.processed")
            ? Map.of("refund", Map.of("entity", Map.of("id", "rfnd_unit")))
            : Map.of("payment_link", Map.of("entity", Map.of("id", link.get("id"))));
    byte[] raw =
        db.stringify(Map.of("event", type, "payload", payload, "test", token))
            .getBytes(StandardCharsets.UTF_8);
    when(payments.verifyEvent(eq(raw), eq("signature")))
        .thenReturn(db.parse(new String(raw, StandardCharsets.UTF_8)));
    return raw;
  }

  void paid() {
    billing.event(body("payment_link.paid", Db.id()), "signature", "evt_" + Db.id());
  }

  Map<String, Object> refund() {
    payment.put("amount_refunded", 1);
    var refund =
        Map.<String, Object>of(
            "id",
            "rfnd_unit",
            "payment_id",
            "pay_unit",
            "amount",
            1,
            "status",
            "processed",
            "currency",
            link.get("currency"));
    when(payments.refund("rfnd_unit")).thenReturn(refund);
    when(payments.refunds("pay_unit")).thenReturn(Map.of("items", List.of(refund)));
    return refund;
  }

  boolean access() {
    return content.productAccess(owner, "incident-pack");
  }

  @Test
  void duplicateEventAndDistinctPaidEventsGrantOnce() {
    captured();
    byte[] raw = body("payment_link.paid", "same");
    String event = "evt_" + Db.id();
    billing.event(raw, "signature", event);
    billing.event(raw, "signature", event);
    paid();
    assertTrue(access());
    assertEquals(1, db.count("select count(*) from entitlements where account_id=?", owner));
    assertEquals(
        1,
        db.count(
            "select count(*) from product_events where account_id=? and"
                + " event_type='TEST_PACK_PURCHASED'",
            owner));
    verify(payments, times(2)).checkout(link.get("id").toString());
  }

  @Test
  void amountMismatchCannotCommitEventOrGrant() {
    captured();
    link.put("amount_paid", 1);
    String evt = "evt_" + Db.id();
    assertThrows(
        RuntimeException.class,
        () -> billing.event(body("payment_link.paid", "wrong"), "signature", evt));
    assertFalse(access());
    assertEquals(0, db.count("select count(*) from payment_events where id=?", evt));
  }

  @Test
  void capturedFlagOrderBindingAndCurrencyAreAllRequired() {
    captured();
    payment.put("captured", false);
    assertThrows(RuntimeException.class, this::paid);
    payment.put("captured", true);
    payment.put("order_id", "order_wrong");
    assertThrows(RuntimeException.class, this::paid);
    payment.put("order_id", link.get("order_id"));
    payment.put("currency", "JPY");
    assertThrows(RuntimeException.class, this::paid);
    assertFalse(access());
  }

  @Test
  void processedPartialRefundRevokesAndDelayedPaidCannotRegrant() {
    captured();
    paid();
    assertTrue(access());
    refund();
    billing.event(body("refund.processed", "refund"), "signature", "evt_" + Db.id());
    assertFalse(access());
    payment.put("amount_refunded", 0);
    paid();
    assertFalse(access());
    assertEquals("REFUNDED", billing.order(owner, order).get("state"));
  }

  @Test
  void refundBeforePaidIsDetectedFromFetchedCurrentState() {
    captured();
    refund();
    paid();
    assertFalse(access());
    assertEquals("REFUNDED", billing.order(owner, order).get("state"));
  }

  @Test
  void pendingAndFailedRefundDoNotRevokeCapturedPayment() {
    captured();
    paid();
    payment.put("amount_refunded", 1);
    when(payments.refunds("pay_unit"))
        .thenReturn(
            Map.of(
                "items",
                List.of(Map.of("payment_id", "pay_unit", "amount", 1, "status", "failed"))));
    paid();
    assertTrue(access());
  }

  @Test
  void otherPaidOrderKeepsAccessAndProductsAreIndependent() {
    captured();
    paid();
    String otherOrder = Db.id();
    db.update(
        "insert into"
            + " payment_orders(id,account_id,product_id,state,price_minor,currency,product_title,created_at,provider,provider_mode)"
            + " values(?,?,'incident-pack','PAID',1900,'USD','Other purchase',?,'RAZORPAY','TEST')",
        otherOrder,
        owner,
        Db.now());
    refund();
    billing.event(body("refund.processed", "r"), "signature", "evt_" + Db.id());
    assertTrue(access());
    var company = create("company-pass");
    assertEquals("company-pass", company.get("productId"));
  }

  @Test
  void ambiguousCreateRetainsSameOrderAndRecoveryNeverPostsAgain() {
    doThrow(new RuntimeException("network timeout")).when(payments).createCheckout(anyString());
    String request = Db.id();
    var first = billing.checkout(owner, "incident-pack", request);
    assertEquals("CREATE_UNKNOWN", first.get("state"));
    assertNull(first.get("url"));
    assertEquals(first.get("id"), billing.checkout(owner, "incident-pack", request).get("id"));
    assertThrows(RuntimeException.class, () -> create("incident-pack"));
    String id = first.get("id").toString();
    when(payments.findCheckout(id)).thenReturn(RazorpayTestFixtures.link(db, id));
    assertEquals("PENDING", billing.reconcile(owner, id).get("state"));
    verify(payments, times(1)).createCheckout(id);
  }

  @Test
  void changedIdempotentPayloadIsRejected() {
    String request = Db.id();
    billing.checkout(owner, "incident-pack", request);
    assertThrows(RuntimeException.class, () -> billing.checkout(owner, "company-pass", request));
    assertEquals(1, db.count("select count(*) from payment_orders where account_id=?", owner));
  }

  @Test
  void concurrentDifferentRequestsCannotCreateTwoActiveCheckouts() throws Exception {
    var pool = Executors.newFixedThreadPool(2);
    try {
      var a =
          pool.submit(
              () -> {
                try {
                  return create("incident-pack").get("state").toString();
                } catch (RuntimeException e) {
                  return "CONFLICT";
                }
              });
      var b =
          pool.submit(
              () -> {
                try {
                  return create("incident-pack").get("state").toString();
                } catch (RuntimeException e) {
                  return "CONFLICT";
                }
              });
      assertEquals(
          Set.of("PENDING", "CONFLICT"),
          Set.of(a.get(20, TimeUnit.SECONDS), b.get(20, TimeUnit.SECONDS)));
      assertEquals(1, db.count("select count(*) from payment_orders where account_id=?", owner));
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void ownerIsolationCsrfStrictBodyAndNoRedirectGrant() throws Exception {
    captured();
    String path = "/api/billing/orders/" + order;
    mvc.perform(get(path).with(user(other).roles("LEARNER")))
        .andExpect(r -> assertEquals(404, r.getResponse().getStatus()));
    mvc.perform(
            post(path + "/reconcile")
                .with(user(other).roles("LEARNER"))
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(r -> assertEquals(404, r.getResponse().getStatus()));
    mvc.perform(
            post(path + "/reconcile")
                .with(user(owner).roles("LEARNER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(r -> assertEquals(403, r.getResponse().getStatus()));
    mvc.perform(get(path + "?payment_id=pay_fake&status=paid").with(user(owner).roles("LEARNER")))
        .andExpect(r -> assertEquals(200, r.getResponse().getStatus()));
    assertFalse(access());
    mvc.perform(
            post("/api/billing/checkout")
                .with(user(other).roles("LEARNER"))
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    db.stringify(
                        Map.of(
                            "productId",
                            "incident-pack",
                            "clientRequestId",
                            Db.id(),
                            "amount",
                            1))))
        .andExpect(r -> assertEquals(400, r.getResponse().getStatus()));
  }

  @Test
  void eventIdCannotBeReusedForDifferentSignedData() {
    captured();
    String id = "evt_" + Db.id();
    billing.event(body("payment_link.paid", "one"), "signature", id);
    assertThrows(
        RuntimeException.class,
        () -> billing.event(body("payment_link.paid", "two"), "signature", id));
  }

  @Test
  void modeSwitchDoesNotExposeTestAccessOrBlockLiveCheckout() {
    captured();
    paid();
    var live =
        new PaymentAccessService(db, new RazorpayProperties("LIVE", null, null, null, false));
    assertFalse(live.active(owner, "incident-pack"));
    assertTrue(access());
    mode = "LIVE";
    var active = billing.checkout(owner, "incident-pack", Db.id());
    assertEquals("LIVE", active.get("mode"));
    assertEquals("PENDING", active.get("state"));
  }

  @Test
  void retainedLegacyRowsAreReadOnlyAndNeverLiveProof() {
    String id = Db.id();
    db.update(
        "insert into payment_orders(id,account_id,product_id,state,price_minor,currency,created_at)"
            + " values(?,?,'incident-pack','PAID',1900,'USD',?)",
        id,
        owner,
        Db.now());
    db.update(
        "insert into entitlements(account_id,product_id,source_order,active,updated_at)"
            + " values(?,'incident-pack',?,true,?)",
        owner,
        id,
        Db.now());
    assertTrue(access());
    assertFalse(
        new PaymentAccessService(db, new RazorpayProperties("LIVE", null, null, null, false))
            .active(owner, "incident-pack"));
    assertEquals("LEGACY", billing.order(owner, id).get("provider"));
    assertThrows(RuntimeException.class, () -> billing.reconcile(owner, id));
  }

  @Test
  void manualGrantSurvivesUnrelatedPaymentRefund() {
    captured();
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        owner,
        Db.now());
    refund();
    paid();
    assertTrue(access());
    assertNull(
        db.one("select source_order from entitlements where account_id=?", owner)
            .get("sourceOrder"));
  }

  @Test
  void testPendingDoesNotBlockLiveAndHistoryNeverReturnsCrossModeCheckoutUrl() {
    var test = create("incident-pack");
    mode = "LIVE";
    assertNull(billing.order(owner, test.get("id").toString()).get("url"));
    var live = create("incident-pack");
    assertEquals("LIVE", live.get("mode"));
    assertNotEquals(test.get("id"), live.get("id"));
    assertFalse(access());
  }

  @Test
  void mixedModeRefundPreservesOtherModesGrantWhenSwitchingBack() {
    captured();
    paid();
    String testOrder = order;
    String live = Db.id();
    db.update(
        "insert into"
            + " payment_orders(id,account_id,product_id,state,price_minor,currency,created_at,provider,provider_mode)"
            + " values(?,?,'incident-pack','PAID',1900,'USD',?,'RAZORPAY','LIVE')",
        live,
        owner,
        Db.now());
    mode = "LIVE";
    assertTrue(access());
    mode = "TEST";
    refund();
    billing.event(body("refund.processed", "mixed"), "signature", "evt_" + Db.id());
    assertFalse(access());
    mode = "LIVE";
    assertTrue(access());
    mode = "TEST";
    assertFalse(access());
    mode = "LIVE";
    assertTrue(access());
    assertEquals("REFUNDED", billing.order(owner, testOrder).get("state"));
    assertEquals(
        0,
        db.count(
            "select count(*) from product_events where account_id=? and"
                + " event_type='PACK_PURCHASED'",
            owner));
  }

  @Test
  void concurrentRefundsForTwoOrdersCannotLeaveStaleEntitlement() throws Exception {
    captured();
    paid();
    refund();
    String second = Db.id(),
        linkId = "plink_" + second.replace("-", ""),
        providerOrder = "order_" + second.replace("-", "");
    db.update(
        "insert into"
            + " payment_orders(id,account_id,product_id,state,price_minor,currency,product_title,created_at,provider,provider_mode,provider_session,provider_order_id,provider_payment)"
            + " values(?,?,'incident-pack','PAID',? ,?,'Second',?,'RAZORPAY','TEST',?,?,?)",
        second,
        owner,
        link.get("amount"),
        link.get("currency"),
        Db.now(),
        linkId,
        providerOrder,
        "pay_second");
    var secondLink = RazorpayTestFixtures.link(db, second);
    secondLink.put("status", "paid");
    secondLink.put("amount_paid", link.get("amount"));
    secondLink.put(
        "payments",
        List.of(
            Map.of(
                "payment_id", "pay_second", "amount", link.get("amount"), "status", "captured")));
    var secondPayment = new LinkedHashMap<>(payment);
    secondPayment.put("id", "pay_second");
    secondPayment.put("order_id", providerOrder);
    var secondRefund =
        Map.<String, Object>of(
            "id",
            "rfnd_second",
            "payment_id",
            "pay_second",
            "amount",
            1,
            "currency",
            link.get("currency"),
            "status",
            "processed");
    when(payments.checkout(linkId)).thenReturn(secondLink);
    when(payments.payment("pay_second")).thenReturn(secondPayment);
    when(payments.refund("rfnd_second")).thenReturn(secondRefund);
    when(payments.refunds("pay_second")).thenReturn(Map.of("items", List.of(secondRefund)));
    byte[] raw1 = body("refund.processed", "first"),
        raw2 =
            db.stringify(
                    Map.of(
                        "event",
                        "refund.processed",
                        "payload",
                        Map.of("refund", Map.of("entity", Map.of("id", "rfnd_second")))))
                .getBytes(StandardCharsets.UTF_8);
    when(payments.verifyEvent(eq(raw2), eq("signature")))
        .thenReturn(db.parse(new String(raw2, StandardCharsets.UTF_8)));
    var pool = Executors.newFixedThreadPool(2);
    try (var connection = db.jdbc.getDataSource().getConnection()) {
      connection.setAutoCommit(false);
      try (var statement =
          connection.prepareStatement("select id from accounts where id=? for update")) {
        statement.setString(1, owner);
        try (var result = statement.executeQuery()) {
          assertTrue(result.next());
        }
      }
      var a = pool.submit(() -> billing.event(raw1, "signature", "evt_" + Db.id()));
      var b = pool.submit(() -> billing.event(raw2, "signature", "evt_" + Db.id()));
      Thread.sleep(100);
      assertFalse(a.isDone());
      assertFalse(b.isDone());
      connection.commit();
      a.get(20, TimeUnit.SECONDS);
      b.get(20, TimeUnit.SECONDS);
      assertFalse(access());
      assertEquals(
          2,
          db.count(
              "select count(*) from payment_orders where account_id=? and state='REFUNDED'",
              owner));
    } finally {
      pool.shutdownNow();
    }
  }
}
