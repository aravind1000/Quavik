package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

/**
 * Real HTTP authorization, transaction, metering and billing evidence; provider network is mocked.
 */
@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_SUBSCRIPTION_TEST_URL:jdbc:h2:mem:quavik-subscriptions;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_SUBSCRIPTION_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_SUBSCRIPTION_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class SubscriptionIntegrationTest {
  @Autowired Db db;
  @Autowired SubscriptionService service;
  @Autowired SubscriptionCatalogueService catalogue;
  @Autowired PlanService plans;
  @Autowired PaymentAccessService access;
  @Autowired BillingService billing;
  @Autowired MockMvc mvc;
  @Autowired InterviewCreditService credits;
  @MockitoBean SubscriptionProvider provider;
  @MockitoBean PaymentProvider payments;
  @MockitoBean RazorpayProperties settings;
  @MockitoBean Clock clock;
  volatile Instant instant;
  String owner, other, mode, nonce;
  boolean configured;
  AtomicInteger ids;
  Map<String, Map<String, Object>> remotePlans, remoteSubs, invoices, paymentRows, adjustments;
  Map<String, List<Map<String, Object>>> refunds;

  @BeforeEach
  void setup() {
    instant = Instant.parse("2026-11-15T12:00:00Z");
    owner = account();
    other = account();
    mode = "TEST";
    nonce = Db.id().replace("-", "");
    freshOffers();
    configured = true;
    ids = new AtomicInteger();
    remotePlans = new ConcurrentHashMap<>();
    remoteSubs = new ConcurrentHashMap<>();
    invoices = new ConcurrentHashMap<>();
    paymentRows = new ConcurrentHashMap<>();
    adjustments = new ConcurrentHashMap<>();
    refunds = new ConcurrentHashMap<>();
    when(clock.instant()).thenAnswer(i -> instant);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(i -> Clock.fixed(instant, i.getArgument(0)));
    when(provider.mode()).thenAnswer(i -> mode);
    when(settings.selectedMode()).thenAnswer(i -> mode);
    when(provider.configured()).thenAnswer(i -> configured);
    when(provider.operational()).thenReturn(true);
    when(provider.unavailableReason())
        .thenReturn("Recurring subscriptions disabled or merchant configuration unavailable");
    when(payments.mode()).thenAnswer(i -> mode);
    when(payments.configured()).thenReturn(true);
    when(provider.createPlan(anyMap(), anyString()))
        .thenAnswer(i -> plan(i.getArgument(0), i.getArgument(1)));
    when(provider.plan(anyString())).thenAnswer(i -> remotePlans.get(i.getArgument(0)));
    when(provider.plans(anyInt()))
        .thenAnswer(i -> page(remotePlans.values().stream().toList(), i.getArgument(0)));
    when(provider.createSubscription(anyMap(), anyString()))
        .thenAnswer(i -> subscription(i.getArgument(0), i.getArgument(1)));
    when(provider.subscription(anyString())).thenAnswer(i -> remoteSubs.get(i.getArgument(0)));
    when(provider.subscriptions(anyString(), anyInt()))
        .thenAnswer(
            i ->
                page(
                    remoteSubs.values().stream()
                        .filter(v -> i.getArgument(0).equals(v.get("plan_id")))
                        .toList(),
                    i.getArgument(1)));
    when(provider.invoices(anyString(), anyInt()))
        .thenAnswer(
            i ->
                page(
                    invoices.values().stream()
                        .filter(v -> i.getArgument(0).equals(v.get("subscription_id")))
                        .toList(),
                    i.getArgument(1)));
    when(provider.invoice(anyString())).thenAnswer(i -> invoices.get(i.getArgument(0)));
    when(provider.payment(anyString())).thenAnswer(i -> paymentRows.get(i.getArgument(0)));
    when(provider.refund(anyString())).thenAnswer(i -> adjustments.get(i.getArgument(0)));
    when(provider.dispute(anyString())).thenAnswer(i -> adjustments.get(i.getArgument(0)));
    when(provider.refunds(anyString()))
        .thenAnswer(i -> Map.of("items", refunds.getOrDefault(i.getArgument(0), List.of())));
    when(provider.verifyEvent(any(byte[].class), any()))
        .thenAnswer(
            i -> {
              if (!"signature".equals(i.getArgument(1))) throw Db.error(400, "Invalid signature");
              return db.parse(new String(i.getArgument(0), StandardCharsets.UTF_8));
            });
    when(provider.cancel(anyString(), anyBoolean()))
        .thenAnswer(
            i -> {
              var sub = remoteSubs.get(i.getArgument(0));
              if (!Boolean.TRUE.equals(i.getArgument(1))) sub.put("status", "cancelled");
              else sub.put("has_scheduled_changes", true);
              return sub;
            });
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Subscription fixture','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-password",
        Db.now());
    return id;
  }

  void freshOffers() {
    /* Isolate provider mocks using new immutable fixture revisions, preserving every prior price and mandate. */
    for (var row :
        db.rows(
            "select o.id,o.current_version,v.price_minor from subscription_offers o join"
                + " subscription_offer_versions v on v.offer_id=o.id and"
                + " v.version=o.current_version")) {
      int next = ((Number) row.get("currentVersion")).intValue() + 1;
      db.update(
          "insert into"
              + " subscription_offer_versions(offer_id,version,price_minor,currency,created_at)"
              + " values(?,?,?,'INR',?)",
          row.get("id"),
          next,
          row.get("priceMinor"),
          Db.now());
      db.update("update subscription_offers set current_version=? where id=?", next, row.get("id"));
    }
  }

  int version(String offer) {
    return ((Number)
            db.one("select current_version from subscription_offers where id=?", offer)
                .get("currentVersion"))
        .intValue();
  }

  Map<String, Object> page(List<Map<String, Object>> rows, int offset) {
    return Map.of("items", rows.stream().skip(offset).limit(100).toList());
  }

  Map<String, Object> plan(Map<String, Object> s, String mapping) {
    var m = new LinkedHashMap<String, Object>();
    String id = "plan_Qa" + nonce + ids.incrementAndGet();
    m.put("id", id);
    m.put("period", "monthly");
    m.put("interval", s.get("termMonths"));
    m.put("item", Map.of("amount", s.get("priceMinor"), "currency", "INR"));
    m.put(
        "notes",
        Map.of(
            "quavikPlanVersion",
            mapping,
            "offerId",
            s.get("offerId"),
            "offerVersion",
            s.get("offerVersion").toString(),
            "mode",
            mode));
    remotePlans.put(id, m);
    return m;
  }

  Map<String, Object> subscription(Map<String, Object> s, String plan) {
    String id = "sub_Qa" + nonce + ids.incrementAndGet();
    var m = new LinkedHashMap<String, Object>();
    m.put("id", id);
    m.put("plan_id", plan);
    m.put("quantity", 1);
    m.put("total_count", s.get("totalCycles"));
    m.put("paid_count", 0);
    m.put("status", "created");
    m.put("short_url", "https://rzp.io/rzp/" + id);
    m.put(
        "notes",
        Map.of(
            "quavikSubscriptionId",
            s.get("id"),
            "offerId",
            s.get("offerId"),
            "offerVersion",
            s.get("offerVersion").toString(),
            "mode",
            mode));
    remoteSubs.put(id, m);
    return m;
  }

  Map<String, Object> create(String u, String offer) {
    return service.create(u, offer, version(offer), Db.id());
  }

  Map<String, Object> remote(Map<String, Object> local) {
    return remoteSubs.get(
        db.one(
                "select provider_subscription_id from plan_subscriptions where id=?",
                local.get("id"))
            .get("providerSubscriptionId"));
  }

  Map<String, Object> charge(Map<String, Object> local, Instant start) {
    var sub = remote(local);
    int term = ((Number) local.get("termMonths")).intValue();
    Instant end = start.atOffset(ZoneOffset.UTC).plusMonths(term).toInstant();
    String id = "inv_Qa" + nonce + ids.incrementAndGet(),
        pay = "pay_Qa" + nonce + ids.incrementAndGet(),
        order = "order_Qa" + nonce + ids.incrementAndGet();
    var inv = new LinkedHashMap<String, Object>();
    inv.put("id", id);
    inv.put("subscription_id", sub.get("id"));
    inv.put("payment_id", pay);
    inv.put("order_id", order);
    inv.put("status", "paid");
    inv.put("amount", local.get("amountMinor"));
    inv.put("amount_paid", local.get("amountMinor"));
    inv.put("amount_due", 0);
    inv.put("currency", "INR");
    inv.put("billing_start", start.getEpochSecond());
    inv.put("billing_end", end.getEpochSecond());
    inv.put("paid_at", instant.getEpochSecond());
    invoices.put(id, inv);
    var payment = new LinkedHashMap<String, Object>();
    payment.put("id", pay);
    payment.put("invoice_id", id);
    payment.put("order_id", order);
    payment.put("amount", local.get("amountMinor"));
    payment.put("currency", "INR");
    payment.put("status", "captured");
    payment.put("captured", true);
    payment.put("created_at", instant.getEpochSecond());
    payment.put("amount_refunded", 0);
    paymentRows.put(pay, payment);
    sub.put("status", "active");
    sub.put("current_start", start.getEpochSecond());
    sub.put("current_end", end.getEpochSecond());
    sub.put("paid_count", ((Number) sub.get("paid_count")).intValue() + 1);
    return inv;
  }

  byte[] raw(String type, String object, String id) {
    return db.stringify(
            Map.of("event", type, "payload", Map.of(object, Map.of("entity", Map.of("id", id)))))
        .getBytes(StandardCharsets.UTF_8);
  }

  void event(String type, String object, String id) {
    service.event(raw(type, object, id), "signature", "evt_" + Db.id(), false);
  }

  void paid(Map<String, Object> inv) {
    event("invoice.paid", "invoice", inv.get("id").toString());
  }

  Map<String, Object> refund(Map<String, Object> inv, String state) {
    var p = paymentRows.get(inv.get("payment_id"));
    String id = "rfnd_Qa" + nonce + ids.incrementAndGet();
    var r =
        Map.<String, Object>of(
            "id", id, "payment_id", p.get("id"), "amount", 1, "currency", "INR", "status", state);
    adjustments.put(id, r);
    refunds.put(p.get("id").toString(), List.of(r));
    p.put("amount_refunded", 1);
    return r;
  }

  MockHttpServletRequestBuilder own(MockHttpServletRequestBuilder r, String u) {
    return r.with(user(u).roles("LEARNER"))
        .with(
            q -> {
              q.setRemoteAddr("subscription-" + owner);
              return q;
            });
  }

  ResultActions body(MockHttpServletRequestBuilder r, String u, Object b) throws Exception {
    return mvc.perform(
        own(r, u).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(b)));
  }

  @Test
  void definitivePlanRejectionIsReplaySafeAndNewReviewedAuthorizationCanRecover() {
    doThrow(new RazorpayApiFailure(400)).when(provider).createPlan(anyMap(), anyString());
    String request = Db.id();
    var failed = service.create(owner, "plus-1m", version("plus-1m"), request);
    assertEquals("FAILED", failed.get("state"));
    assertEquals("PROVIDER_REJECTED", failed.get("failureCode"));
    assertEquals(false, failed.get("canReconcile"));
    assertTrue(service.purchaseAllowed(owner));
    assertEquals(failed, service.create(owner, "plus-1m", version("plus-1m"), request));
    verify(provider, times(1)).createPlan(anyMap(), anyString());
    verify(provider, never()).createSubscription(anyMap(), anyString());
    doAnswer(i -> plan(i.getArgument(0), i.getArgument(1)))
        .when(provider)
        .createPlan(anyMap(), anyString());
    assertEquals("CREATED", create(owner, "plus-1m").get("state"));
    assertEquals(1, remoteSubs.size());
  }

  @Test
  void definitiveMandateRejectionIsDistinctFromAReadFailureAfterARealCreate() {
    doThrow(new RazorpayApiFailure(403)).when(provider).createSubscription(anyMap(), anyString());
    var failed = create(owner, "plus-1m");
    assertEquals("FAILED", failed.get("state"));
    assertEquals(0, remoteSubs.size());
    assertEquals(failed, service.reconcile(owner, failed.get("id").toString()));
    doAnswer(i -> subscription(i.getArgument(0), i.getArgument(1)))
        .when(provider)
        .createSubscription(anyMap(), anyString());
    assertEquals("CREATED", create(owner, "plus-1m").get("state"));
    doThrow(new RazorpayApiFailure(400)).when(provider).invoices(anyString(), anyInt());
    var unknown = create(other, "plus-1m");
    assertEquals("CREATE_UNKNOWN", unknown.get("state"));
    assertFalse(service.purchaseAllowed(other));
    doAnswer(
            i ->
                page(
                    invoices.values().stream()
                        .filter(v -> i.getArgument(0).equals(v.get("subscription_id")))
                        .toList(),
                    i.getArgument(1)))
        .when(provider)
        .invoices(anyString(), anyInt());
    assertEquals("CREATED", service.reconcile(other, unknown.get("id").toString()).get("state"));
    verify(provider, times(3)).createSubscription(anyMap(), anyString());
    assertEquals(2, remoteSubs.size());
  }

  @Test
  void boundedBackgroundRecoveryVerifiesMissedChargeWithoutLearnerActionOrNewCreates() {
    var local = create(owner, "plus-1m");
    charge(local, instant);
    db.update(
        "update plan_subscriptions set created_at=?,reconciled_at=null where id=?",
        instant.minus(Duration.ofDays(3650)).atOffset(ZoneOffset.UTC),
        local.get("id"));
    var worker = new SubscriptionReconciliationWorker(db, service, provider, clock);
    try {
      clearInvocations(provider);
      worker.scheduling = false;
      worker.tick();
      verifyNoInteractions(provider);
      worker.runOnce();
      assertEquals("quavik-plus", plans.effective(owner));
      assertEquals(
          0,
          db.count(
              "select count(*) from subscription_events where subscription_id=?", local.get("id")));
      verify(provider, never()).createPlan(anyMap(), anyString());
      verify(provider, never()).createSubscription(anyMap(), anyString());
      clearInvocations(provider);
      when(provider.operational()).thenReturn(false);
      clearInvocations(provider);
      worker.runOnce();
      verify(provider, never()).subscription(anyString());
    } finally {
      worker.close();
    }
  }

  @Test
  void malformedPricesVersionsAndBrowserGrantFieldsAreRejectedBeforeProviderCalls()
      throws Exception {
    for (Object invalid : List.of("1", 1.5, 2147483648L, -1)) {
      body(
              post("/api/billing/subscriptions"),
              owner,
              Map.of("offerId", "plus-1m", "expectedVersion", invalid, "clientRequestId", Db.id()))
          .andExpect(status().isBadRequest());
    }
    body(
            post("/api/billing/subscriptions"),
            owner,
            Map.of(
                "offerId",
                "plus-1m",
                "expectedVersion",
                version("plus-1m"),
                "clientRequestId",
                Db.id(),
                "amountMinor",
                1))
        .andExpect(status().isBadRequest());
    assertEquals(0, db.count("select count(*) from plan_subscriptions where account_id=?", owner));
    verify(provider, never()).createSubscription(anyMap(), anyString());
  }

  @Test
  void catalogueHasSixHonestTermsAndDisabledCheckoutNeverCreatesProviderOrLocalRecords()
      throws Exception {
    configured = false;
    mvc.perform(get("/api/plans"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.plans[1].offers[0].priceMinor").value(29900))
        .andExpect(jsonPath("$.plans[1].offers[1].priceMinor").value(149900))
        .andExpect(jsonPath("$.plans[1].offers[2].priceMinor").value(239900))
        .andExpect(jsonPath("$.plans[2].offers[2].priceMinor").value(399900))
        .andExpect(jsonPath("$.plans[1].offers[1].savingPercent").value(16))
        .andExpect(jsonPath("$.plans[2].offers[2].savingPercent").value(33))
        .andExpect(jsonPath("$.paymentAvailable").value(false));
    assertEquals(
        503,
        assertThrows(ResponseStatusException.class, () -> create(owner, "plus-1m"))
            .getStatusCode()
            .value());
    assertEquals(0, db.count("select count(*) from plan_subscriptions where account_id=?", owner));
    verify(provider, never()).createPlan(anyMap(), anyString());
    assertEquals(
        410,
        assertThrows(
                ResponseStatusException.class,
                () -> billing.checkout(owner, "quavik-plus", Db.id()))
            .getStatusCode()
            .value());
  }

  @Test
  void authorizationIsNotPaidAccessAndOwnerCsrfAndStrictBodiesAreEnforced() throws Exception {
    var local = create(owner, "plus-1m");
    assertEquals("CREATED", local.get("state"));
    assertEquals(false, local.get("accessActive"));
    var sub = remote(local);
    sub.put("status", "authenticated");
    sub.put("current_end", instant.plusSeconds(86400).getEpochSecond());
    event("subscription.authenticated", "subscription", sub.get("id").toString());
    assertEquals("free", plans.effective(owner));
    assertNull(service.get(owner, local.get("id").toString()).get("paidUntil"));
    mvc.perform(own(get("/api/billing/subscriptions/" + local.get("id")), other))
        .andExpect(status().isNotFound());
    mvc.perform(
            own(post("/api/billing/subscriptions"), other)
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    db.stringify(
                        Map.of(
                            "offerId",
                            "plus-1m",
                            "expectedVersion",
                            version("plus-1m"),
                            "clientRequestId",
                            Db.id()))))
        .andExpect(status().isForbidden());
    body(
            post("/api/billing/subscriptions"),
            other,
            Map.of(
                "offerId",
                "max-1m",
                "expectedVersion",
                version("max-1m"),
                "clientRequestId",
                Db.id(),
                "paidUntil",
                "2099-01-01"))
        .andExpect(status().isBadRequest());
    assertEquals(1, db.count("select count(*) from plan_subscriptions where account_id=?", owner));
  }

  @Test
  void capturedMonthlyRenewalAndClockExpiryControlAccessAndFocusWithoutGetMutations() {
    var local = create(owner, "plus-1m");
    var inv = charge(local, instant);
    paid(inv);
    assertEquals("quavik-plus", plans.effective(owner));
    assertEquals(12, plans.focus(owner).get("maxStartsPerDay"));
    assertFalse(access.active(owner, "company-pass"));
    int before = db.count("select count(*) from subscription_events");
    assertEquals(1, service.get(owner, local.get("id").toString()).get("billedCycles"));
    assertEquals(before, db.count("select count(*) from subscription_events"));
    instant = Instant.ofEpochSecond(((Number) inv.get("billing_end")).longValue());
    assertEquals("free", plans.effective(owner));
    var next = charge(local, instant);
    paid(next);
    assertEquals("quavik-plus", plans.effective(owner));
    assertEquals(2, service.get(owner, local.get("id").toString()).get("billedCycles"));
    instant = Instant.ofEpochSecond(((Number) next.get("billing_end")).longValue());
    assertEquals("free", plans.effective(owner));
    assertEquals(3, plans.focus(owner).get("maxStartsPerDay"));
  }

  @Test
  void duplicateAndLatePaidEventsCannotUndoProcessedPartialRefund() {
    var local = create(owner, "max-6m");
    var inv = charge(local, instant);
    byte[] raw = raw("invoice.paid", "invoice", inv.get("id").toString());
    String event = "evt_" + Db.id();
    service.event(raw, "signature", event, false);
    service.event(raw, "signature", event, false);
    assertEquals(
        1,
        db.count(
            "select count(*) from subscription_invoices where subscription_id=?", local.get("id")));
    var r = refund(inv, "processed");
    event("refund.processed", "refund", r.get("id").toString());
    assertEquals("free", plans.effective(owner));
    paymentRows.get(inv.get("payment_id")).put("amount_refunded", 0);
    refunds.clear();
    paid(inv);
    assertEquals("free", plans.effective(owner));
    assertEquals(
        "REFUNDED",
        db.one("select state from subscription_invoices where provider_invoice_id=?", inv.get("id"))
            .get("state"));
    assertEquals(
        400,
        assertThrows(
                ResponseStatusException.class,
                () ->
                    service.event(
                        raw(
                            "subscription.charged",
                            "subscription",
                            remote(local).get("id").toString()),
                        "signature",
                        event,
                        false))
            .getStatusCode()
            .value());
  }

  @Test
  void refundBeforeFirstPaidEventNeverGrantsAndPendingRefundIsNotTreatedAsProcessed() {
    var local = create(owner, "plus-1m");
    var inv = charge(local, instant);
    var r = refund(inv, "processed");
    event("refund.processed", "refund", r.get("id").toString());
    assertEquals("free", plans.effective(owner));
    assertEquals(
        "REFUNDED",
        db.one("select state from subscription_invoices where provider_invoice_id=?", inv.get("id"))
            .get("state"));
    var second = create(other, "max-1m");
    var i = charge(second, instant);
    var pending = refund(i, "pending");
    event("refund.processed", "refund", pending.get("id").toString());
    assertEquals(
        0,
        db.count(
            "select count(*) from subscription_invoices where subscription_id=?",
            second.get("id")));
  }

  @Test
  void ambiguousCreationReusesSameLocalIdAndRecoveryNeverPostsAnotherMandate() {
    doAnswer(
            i -> {
              subscription(i.getArgument(0), i.getArgument(1));
              throw Db.error(503, "Connection interrupted");
            })
        .when(provider)
        .createSubscription(anyMap(), anyString());
    String request = Db.id();
    var first = service.create(owner, "plus-1m", version("plus-1m"), request);
    assertEquals("CREATE_UNKNOWN", first.get("state"));
    assertEquals(first, service.create(owner, "plus-1m", version("plus-1m"), request));
    var recovered = service.reconcile(owner, first.get("id").toString());
    assertEquals("CREATED", recovered.get("state"));
    assertEquals(first.get("id"), recovered.get("id"));
    verify(provider, times(1)).createSubscription(anyMap(), anyString());
    assertEquals(1, remoteSubs.size());
  }

  @Test
  void ambiguousPlanRecoveryCreatesTheMandateOnlyAfterFindingExactImmutablePlan() {
    doAnswer(
            i -> {
              plan(i.getArgument(0), i.getArgument(1));
              throw Db.error(503, "Connection interrupted");
            })
        .when(provider)
        .createPlan(anyMap(), anyString());
    var first = create(owner, "max-12m");
    assertEquals("CREATE_UNKNOWN", first.get("state"));
    verify(provider, never()).createSubscription(anyMap(), anyString());
    assertEquals("CREATED", service.reconcile(owner, first.get("id").toString()).get("state"));
    verify(provider, times(1)).createPlan(anyMap(), anyString());
    verify(provider, times(1)).createSubscription(anyMap(), anyString());
  }

  @Test
  void competingTabsCannotCreateOverlappingMandatesAndSameRequestCannotChangeQuote()
      throws Exception {
    var latch = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var calls = new ArrayList<Future<Boolean>>();
      for (String offer : List.of("plus-1m", "max-12m"))
        calls.add(
            pool.submit(
                () -> {
                  latch.await();
                  try {
                    create(owner, offer);
                    return true;
                  } catch (ResponseStatusException e) {
                    assertEquals(409, e.getStatusCode().value());
                    return false;
                  }
                }));
      latch.countDown();
      int success = 0;
      for (var call : calls) if (call.get(10, TimeUnit.SECONDS)) success++;
      assertEquals(1, success);
    }
    assertEquals(1, remoteSubs.size());
    var row = db.one("select * from plan_subscriptions where account_id=?", owner);
    assertEquals(
        409,
        assertThrows(
                ResponseStatusException.class,
                () ->
                    service.create(
                        owner, "max-6m", version("max-6m"), row.get("clientRequestId").toString()))
            .getStatusCode()
            .value());
  }

  @Test
  void cancellationAtPaidEndPreservesPeriodAndBlocksSwitchUntilServerClockEndsIt() {
    var local = create(owner, "plus-1m");
    var inv = charge(local, instant);
    paid(inv);
    var cancelled = service.cancel(owner, local.get("id").toString());
    verify(provider).cancel(remote(local).get("id").toString(), true);
    assertEquals(true, cancelled.get("cancelAtEnd"));
    assertEquals(false, cancelled.get("autoRenews"));
    assertEquals("quavik-plus", plans.effective(owner));
    assertFalse(service.purchaseAllowed(owner));
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> create(owner, "max-1m"))
            .getStatusCode()
            .value());
    instant = Instant.ofEpochSecond(((Number) inv.get("billing_end")).longValue());
    remote(local).put("status", "cancelled");
    event("subscription.cancelled", "subscription", remote(local).get("id").toString());
    assertTrue(service.purchaseAllowed(owner));
    assertEquals("CREATED", create(owner, "max-1m").get("state"));
  }

  @Test
  void unpaidAuthenticatedMandateWithCurrentEndCancelsImmediatelyWithoutInventedPaidAccess() {
    var local = create(owner, "plus-1m");
    var sub = remote(local);
    sub.put("status", "authenticated");
    sub.put("current_end", instant.plusSeconds(86400).getEpochSecond());
    service.cancel(owner, local.get("id").toString());
    verify(provider).cancel(sub.get("id").toString(), false);
    assertEquals("free", plans.effective(owner));
    assertTrue(service.purchaseAllowed(owner));
  }

  @Test
  void
      grandfatheredPlusCanSubscribeToMaxAndFallsBackAfterExpiryButGrandfatheredMaxCannotBeCharged() {
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'quavik-plus',true,?)",
        owner,
        Db.now());
    assertTrue(service.purchaseAllowed(owner));
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> create(owner, "plus-1m"))
            .getStatusCode()
            .value());
    var local = create(owner, "max-1m");
    var inv = charge(local, instant);
    paid(inv);
    assertEquals("quavik-max", plans.effective(owner));
    instant = Instant.ofEpochSecond(((Number) inv.get("billing_end")).longValue());
    assertEquals("quavik-plus", plans.effective(owner));
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'quavik-max',true,?)",
        other,
        Db.now());
    assertFalse(service.purchaseAllowed(other));
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> create(other, "max-1m"))
            .getStatusCode()
            .value());
  }

  @Test
  void testModePeriodsNeverGrantLiveAndModeScopedMandatesRemainIndependent() {
    var local = create(owner, "max-1m");
    paid(charge(local, instant));
    assertEquals("quavik-max", plans.effective(owner));
    mode = "LIVE";
    assertEquals("free", plans.effective(owner));
    assertNull(service.current(owner));
    assertEquals(
        409,
        assertThrows(
                ResponseStatusException.class,
                () -> service.reconcile(owner, local.get("id").toString()))
            .getStatusCode()
            .value());
    var live = create(owner, "plus-1m");
    paid(charge(live, instant));
    assertEquals("quavik-plus", plans.effective(owner));
    mode = "TEST";
    assertEquals("quavik-max", plans.effective(owner));
    assertNull(service.get(owner, live.get("id").toString()).get("url"));
  }

  @Test
  void forgedInvoicePaymentAmountCurrencyAndPeriodBindingsCannotGrant() {
    for (String bad :
        List.of("amount", "currency", "paymentOrder", "paymentInvoice", "captured", "futurePaid")) {
      String u = account();
      var local = create(u, "plus-1m");
      var inv = charge(local, instant);
      var p = paymentRows.get(inv.get("payment_id"));
      switch (bad) {
        case "amount" -> inv.put("amount_paid", 1);
        case "currency" -> p.put("currency", "USD");
        case "paymentOrder" -> p.put("order_id", "order_wrong");
        case "paymentInvoice" -> p.put("invoice_id", "inv_wrong");
        case "captured" -> p.put("captured", false);
        case "futurePaid" -> inv.put("paid_at", instant.plusSeconds(60).getEpochSecond());
      }
      assertThrows(ResponseStatusException.class, () -> paid(inv), bad);
      assertEquals("free", plans.effective(u));
      assertEquals(
          0,
          db.count(
              "select count(*) from subscription_invoices where subscription_id=?",
              local.get("id")));
    }
  }

  @Test
  void lostDisputeRevokesItsCapturedPeriodAndCannotBeUndoneByLatePaidEvents() {
    var local = create(owner, "max-1m");
    var inv = charge(local, instant);
    paid(inv);
    String id = "disp_Qa" + nonce + ids.incrementAndGet();
    adjustments.put(
        id,
        Map.of(
            "id",
            id,
            "payment_id",
            inv.get("payment_id"),
            "amount",
            100,
            "amount_deducted",
            100,
            "currency",
            "INR",
            "status",
            "lost"));
    event("payment.dispute.lost", "dispute", id);
    assertEquals("free", plans.effective(owner));
    paid(inv);
    assertEquals("free", plans.effective(owner));
    assertEquals(
        1, db.count("select count(*) from subscription_adjustments where provider_id=?", id));
  }

  @Test
  void newSubscriptionsDoNotMintLegacyMonthlyCreditsAndFinancialExportIsOwnerScoped()
      throws Exception {
    var local = create(owner, "max-1m");
    paid(charge(local, instant));
    credits.sync(owner);
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='MONTHLY'",
            owner));
    var a =
        db.parse(
            mvc.perform(own(get("/api/export"), owner))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    var b =
        db.parse(
            mvc.perform(own(get("/api/export"), other))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    assertEquals(1, ((List<?>) a.get("planSubscriptions")).size());
    assertEquals(0, ((List<?>) b.get("planSubscriptions")).size());
    assertFalse(db.stringify(a.get("planSubscriptions")).contains("operationToken"));
    assertFalse(db.stringify(a.get("planSubscriptions")).contains("requestHash"));
    assertEquals(1, ((List<?>) a.get("subscriptionInvoices")).size());
  }

  @Test
  void offerPriceChangesAreCasAndNeverAlterAnExistingMandateOrProviderPlan() throws Exception {
    var local = create(owner, "plus-1m");
    int oldVersion = version("plus-1m");
    var oldPrices =
        db.rows(
            "select o.id,v.price_minor from subscription_offers o join subscription_offer_versions"
                + " v on v.offer_id=o.id and v.version=o.current_version order by o.id");
    int pricing = ((Number) plans.pricing().get("version")).intValue();
    var changed = new ArrayList<Map<String, Object>>();
    oldPrices.forEach(
        r ->
            changed.add(
                Map.of(
                    "id",
                    r.get("id"),
                    "priceMinor",
                    ((Number) r.get("priceMinor")).intValue() + 100)));
    var body = Map.<String, Object>of("expectedVersion", pricing, "offers", changed);
    try {
      plans.pricing(owner, body);
      assertEquals(
          409,
          assertThrows(ResponseStatusException.class, () -> plans.pricing(owner, body))
              .getStatusCode()
              .value());
      body(
              post("/api/billing/subscriptions"),
              other,
              Map.of(
                  "offerId", "plus-1m", "expectedVersion", oldVersion, "clientRequestId", Db.id()))
          .andExpect(status().isConflict())
          .andExpect(jsonPath("$.code").value("SUBSCRIPTION_PRICE_CHANGED"));
      assertEquals(
          0, db.count("select count(*) from plan_subscriptions where account_id=?", other));
      var newer = create(other, "plus-1m");
      assertEquals(((Number) local.get("amountMinor")).intValue() + 100, newer.get("amountMinor"));
      assertNotEquals(remote(local).get("plan_id"), remote(newer).get("plan_id"));
      paid(charge(local, instant));
      assertEquals("quavik-plus", plans.effective(owner));
      assertEquals(
          local.get("amountMinor"),
          service.get(owner, local.get("id").toString()).get("amountMinor"));
    } finally {
      plans.pricing(
          owner,
          Map.of(
              "expectedVersion",
              plans.pricing().get("version"),
              "offers",
              oldPrices.stream()
                  .map(r -> Map.of("id", r.get("id"), "priceMinor", r.get("priceMinor")))
                  .toList()));
    }
  }
}
