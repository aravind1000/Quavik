package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.server.ResponseStatusException;

/** Real billing service and verified-state mutations; the network provider is a test double. */
@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_PLAN_TEST_URL:jdbc:h2:mem:quavik-plans;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_PLAN_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_PLAN_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class PlanIntegrationTest {
  @Autowired Db db;
  @Autowired BillingService billing;
  @Autowired PlanService plans;
  @Autowired PaymentAccessService access;
  @Autowired MockMvc mvc;
  @Autowired InterviewCreditService credits;
  @MockitoBean PaymentProvider payments;
  @MockitoBean RazorpayProperties properties;
  String owner, other, mode;
  Map<String, Map<String, Object>> links, paymentRows;
  Map<String, List<Map<String, Object>>> refunds;

  @BeforeEach
  void setup() {
    owner = account();
    other = account();
    mode = "TEST";
    links = new HashMap<>();
    paymentRows = new HashMap<>();
    refunds = new HashMap<>();
    when(payments.mode()).thenAnswer(i -> mode);
    when(properties.selectedMode()).thenAnswer(i -> mode);
    when(payments.configured()).thenReturn(true);
    when(payments.createCheckout(anyString()))
        .thenAnswer(
            i -> {
              String id = i.getArgument(0);
              var link = RazorpayTestFixtures.link(db, id);
              links.put(link.get("id").toString(), link);
              return link;
            });
    when(payments.checkout(anyString())).thenAnswer(i -> links.get(i.getArgument(0)));
    when(payments.payment(anyString())).thenAnswer(i -> paymentRows.get(i.getArgument(0)));
    when(payments.refunds(anyString()))
        .thenAnswer(i -> Map.of("items", refunds.getOrDefault(i.getArgument(0), List.of())));
    when(payments.verifyEvent(any(byte[].class), anyString()))
        .thenAnswer(i -> db.parse(new String(i.getArgument(0), StandardCharsets.UTF_8)));
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Plan test','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-password",
        Db.now());
    return id;
  }

  String checkout(String product) {
    // A frozen pending order created before subscriptions replaced one-time sales.
    String id = Db.id(), request = Db.id();
    db.update(
        "insert into"
            + " payment_orders(id,account_id,product_id,state,price_minor,currency,product_title,created_at,updated_at,provider,provider_mode,client_request_id,request_hash)"
            + " select ?,?,?,'PENDING',price_minor,currency,title,?,?,'RAZORPAY',?,?,? from"
            + " products where id=?",
        id,
        owner,
        product,
        Db.now(),
        Db.now(),
        mode,
        request,
        Db.hash(product),
        product);
    var link = RazorpayTestFixtures.link(db, id);
    links.put(link.get("id").toString(), link);
    db.update(
        "update payment_orders set provider_session=?,provider_order_id=?,checkout_url=? where"
            + " id=?",
        link.get("id"),
        link.get("order_id"),
        link.get("short_url"),
        id);
    assertEquals(id, billing.checkout(owner, product, request).get("id"));
    return id;
  }

  void event(String type, Map<String, Object> payload, String event) {
    billing.event(
        db.stringify(Map.of("event", type, "payload", payload)).getBytes(StandardCharsets.UTF_8),
        "signature",
        event);
  }

  String paid(String order) {
    var row = db.one("select provider_session from payment_orders where id=?", order);
    var link = links.get(row.get("providerSession"));
    String p = "pay_" + order.replace("-", "");
    link.put("status", "paid");
    link.put("amount_paid", link.get("amount"));
    link.put(
        "payments",
        List.of(Map.of("payment_id", p, "amount", link.get("amount"), "status", "captured")));
    paymentRows.put(
        p,
        new LinkedHashMap<>(
            Map.of(
                "id",
                p,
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
                0)));
    event(
        "payment_link.paid",
        Map.of("payment_link", Map.of("entity", Map.of("id", link.get("id")))),
        "evt_" + Db.id());
    return p;
  }

  void refund(String order) {
    String p = "pay_" + order.replace("-", "");
    var payment = paymentRows.get(p);
    payment.put("amount_refunded", 1);
    String id = "rfnd_" + order.replace("-", "");
    var refund =
        Map.<String, Object>of(
            "id",
            id,
            "payment_id",
            p,
            "amount",
            1,
            "status",
            "processed",
            "currency",
            payment.get("currency"));
    refunds.put(p, List.of(refund));
    when(payments.refund(id)).thenReturn(refund);
    event(
        "refund.processed", Map.of("refund", Map.of("entity", Map.of("id", id))), "evt_" + Db.id());
  }

  @Test
  void newPlanDoesNotMintMonthlyAiCreditsWhileLegacyAllowanceRemains() {
    paid(checkout("quavik-max"));
    credits.sync(owner);
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='WELCOME'",
            owner));
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='MONTHLY'",
            owner));
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        other,
        Db.now());
    credits.sync(other);
    credits.sync(other);
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='MONTHLY'",
            other));
  }

  @Test
  void capturedPlusAndDependentUpgradeGrantOnlyOwnSkuAndRefundsRestoreCorrectTier() {
    String plus = checkout("quavik-plus");
    assertEquals("free", plans.effective(owner));
    paid(plus);
    assertEquals("quavik-plus", plans.effective(owner));
    assertTrue(access.active(owner, "incident-pack"));
    assertFalse(access.active(owner, "company-pass"));
    assertEquals(1, db.count("select count(*) from entitlements where account_id=?", owner));
    assertEquals(
        410,
        assertThrows(
                ResponseStatusException.class, () -> billing.checkout(owner, "quavik-max", Db.id()))
            .getStatusCode()
            .value());
    String upgrade = checkout("quavik-max-upgrade");
    assertEquals(100000, billing.order(owner, upgrade).get("amountMinor"));
    paid(upgrade);
    assertEquals("quavik-max", plans.effective(owner));
    assertTrue(access.active(owner, "company-pass"));
    assertEquals(2, db.count("select count(*) from entitlements where account_id=?", owner));
    refund(upgrade);
    assertEquals("quavik-plus", plans.effective(owner));
    assertFalse(access.active(owner, "company-pass"));
    refund(plus);
    assertEquals("free", plans.effective(owner));
  }

  @Test
  void refundingBaseDisablesDependentUpgradeButNeverRevokesIndependentFullMaxOrLegacyAccess() {
    String plus = checkout("quavik-plus");
    paid(plus);
    String upgrade = checkout("quavik-max-upgrade");
    paid(upgrade);
    refund(plus);
    assertEquals("free", plans.effective(owner));
    assertEquals("PAID", billing.order(owner, upgrade).get("state"));
    assertFalse((Boolean) billing.order(owner, upgrade).get("entitlementActive"));
    assertTrue(
        billing
            .order(owner, upgrade)
            .get("accessNotice")
            .toString()
            .contains("without automatically refunding"));
    String full = checkout("quavik-max");
    paid(full);
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        owner,
        Db.now());
    assertEquals("quavik-max", plans.effective(owner));
    refund(upgrade);
    assertEquals("quavik-max", plans.effective(owner));
    refund(full);
    assertEquals("free", plans.effective(owner));
    assertTrue(access.active(owner, "incident-pack"));
    assertFalse(access.active(owner, "company-pass"));
  }

  @Test
  void testAndLivePlanPurchasesNeverCrossModesAndOtherModeRefundCannotHidePaidAccess() {
    String testPlus = checkout("quavik-plus");
    paid(testPlus);
    mode = "LIVE";
    assertEquals("free", plans.effective(owner));
    assertFalse(access.active(owner, "incident-pack"));
    String liveMax = checkout("quavik-max");
    paid(liveMax);
    assertEquals("quavik-max", plans.effective(owner));
    mode = "TEST";
    assertEquals("quavik-plus", plans.effective(owner));
    refund(testPlus);
    assertEquals("free", plans.effective(owner));
    mode = "LIVE";
    assertEquals("quavik-max", plans.effective(owner));
    assertTrue(access.active(owner, "company-pass"));
  }

  @Test
  void newOneTimeRequestsAreRetiredButFrozenPendingRequestsReplayWithoutNewCharge() {
    String id = checkout("quavik-plus");
    var row = db.one("select client_request_id from payment_orders where id=?", id);
    assertEquals(
        id,
        billing.checkout(owner, "quavik-plus", row.get("clientRequestId").toString()).get("id"));
    assertEquals(
        410,
        assertThrows(
                ResponseStatusException.class, () -> billing.checkout(owner, "quavik-max", Db.id()))
            .getStatusCode()
            .value());
    assertEquals(1, db.count("select count(*) from payment_orders where account_id=?", owner));
    mode = "LIVE";
    assertNull(billing.order(owner, id).get("url"));
    verify(payments, never()).createCheckout(anyString());
  }

  @Test
  void unavailablePaymentsAndForgedBodiesCannotCreatePlansAndOrdersStayOwnerPrivate()
      throws Exception {
    mvc.perform(
            post("/api/billing/checkout")
                .with(user(owner).roles("LEARNER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    db.stringify(Map.of("productId", "quavik-plus", "clientRequestId", Db.id()))))
        .andExpect(status().isForbidden());
    for (Object version : List.of("1", 1.5, 2147483648L, -1))
      mvc.perform(
              post("/api/billing/checkout")
                  .with(user(owner).roles("LEARNER"))
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(
                      db.stringify(
                          Map.of(
                              "productId",
                              "quavik-plus",
                              "clientRequestId",
                              Db.id(),
                              "expectedVersion",
                              version))))
          .andExpect(status().isBadRequest());
    when(payments.configured()).thenReturn(false);
    assertEquals(
        503,
        assertThrows(
                ResponseStatusException.class,
                () -> billing.checkout(owner, "quavik-plus", Db.id()))
            .getStatusCode()
            .value());
    assertEquals(0, db.count("select count(*) from payment_orders where account_id=?", owner));
    when(payments.configured()).thenReturn(true);
    String order = checkout("quavik-max");
    mvc.perform(get("/api/billing/orders/" + order).with(user(other).roles("LEARNER")))
        .andExpect(status().isNotFound());
    assertEquals("free", plans.effective(owner));
  }

  @Test
  void subscriptionPriceVersionsNeverChangeGrandfatheredOrderOrLegacyProductPrices()
      throws Exception {
    String order = checkout("quavik-plus");
    Object amount = billing.order(owner, order).get("amountMinor");
    var prices =
        db.rows(
            "select o.id,v.price_minor from subscription_offers o join subscription_offer_versions"
                + " v on v.offer_id=o.id and v.version=o.current_version order by o.id");
    int version = ((Number) plans.pricing().get("version")).intValue();
    var changed =
        prices.stream()
            .map(
                r ->
                    Map.of(
                        "id",
                        r.get("id"),
                        "priceMinor",
                        ((Number) r.get("priceMinor")).intValue() + 100))
            .toList();
    var body = Map.<String, Object>of("expectedVersion", version, "offers", changed);
    try {
      mvc.perform(
              put("/api/admin/plans/pricing")
                  .with(user(owner).roles("LEARNER"))
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(db.stringify(body)))
          .andExpect(status().isForbidden());
      plans.pricing(owner, body);
      assertEquals(
          409,
          assertThrows(ResponseStatusException.class, () -> plans.pricing(owner, body))
              .getStatusCode()
              .value());
      assertEquals(amount, billing.order(owner, order).get("amountMinor"));
      assertEquals(
          amount,
          db.one("select price_minor from products where id='quavik-plus'").get("priceMinor"));
      paid(order);
      assertEquals("quavik-plus", plans.effective(owner));
    } finally {
      plans.pricing(
          owner,
          Map.of(
              "expectedVersion",
              plans.pricing().get("version"),
              "offers",
              prices.stream()
                  .map(r -> Map.of("id", r.get("id"), "priceMinor", r.get("priceMinor")))
                  .toList()));
    }
  }
}
