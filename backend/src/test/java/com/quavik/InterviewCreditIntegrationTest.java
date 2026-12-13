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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_CREDIT_TEST_URL:jdbc:h2:mem:quavik-credit-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_CREDIT_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_CREDIT_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class InterviewCreditIntegrationTest {
  @DynamicPropertySource
  static void guardDisposableDatabase(DynamicPropertyRegistry registry) {
    String url = System.getenv("QUAVIK_CREDIT_TEST_URL");
    if (url != null
        && !url.isBlank()
        && (!url.equals("jdbc:postgresql://127.0.0.1:55439/quavik_disposable_qa")
            || !"quavik_qa".equals(System.getenv("QUAVIK_CREDIT_TEST_USER"))))
      throw new IllegalStateException(
          "Credit PostgreSQL tests require the owned disposable database");
  }

  @Autowired Db db;
  @Autowired InterviewCreditService credits;
  @Autowired BillingService billing;
  @Autowired MockMvc mvc;
  @MockitoBean Clock clock;
  @MockitoBean PaymentProvider payments;
  Instant now;
  String owner, other, admin, ip;
  List<String> owners, packs, promos;

  @BeforeEach
  void setup() {
    now = Instant.parse("2027-06-01T12:00:00Z");
    when(clock.instant()).thenAnswer(i -> now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(i -> Clock.fixed(now, i.getArgument(0)));
    when(payments.mode()).thenReturn("TEST");
    when(payments.configured()).thenReturn(true);
    when(payments.unavailableReason()).thenReturn("");
    when(payments.createCheckout(anyString()))
        .thenAnswer(i -> RazorpayTestFixtures.link(db, i.getArgument(0)));
    owners = new ArrayList<>();
    packs = new ArrayList<>();
    promos = new ArrayList<>();
    owner = account(true, "LEARNER");
    other = account(true, "LEARNER");
    admin = account(true, "ADMIN");
    ip = "credits-" + Db.id();
    db.update(
        "update interview_credit_policy set"
            + " welcome_credits=15,welcome_expiry_days=30,monthly_plan_credits=10,reward_credits=5,reward_min_active_seconds=300,reward_expiry_days=30"
            + " where id=1");
  }

  String account(boolean verified, String role) {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Credit fixture','UTC',?,?,false,?)",
        id,
        id + "@credit.fixture",
        "not-a-password",
        role,
        verified,
        Db.now());
    owners.add(id);
    return id;
  }

  @Test
  void roundAwareQuoteRecognizesItsFundedPausedHoldWithoutInventingFreeBalance() {
    String r = round(owner, 900);
    db.update(
        "update ai_interview_sessions set status='READY' where id=(select session_id from"
            + " ai_interview_rounds where id=?)",
        r);
    assertEquals(false, credits.quoteForRound(owner, r, 900).get("canJoin"));
    credits.sync(owner);
    assertEquals(true, credits.quoteForRound(owner, r, 900).get("canJoin"));
    credits.reserve(owner, r, 900, "quote-round");
    db.update(
        "update ai_interview_sessions set status='PAUSED' where id=(select session_id from"
            + " ai_interview_rounds where id=?)",
        r);
    var paused = credits.quoteForRound(owner, r, 900);
    assertEquals(0L, ((Number) paused.get("availableSeconds")).longValue());
    assertEquals(false, paused.get("canReserve"));
    assertEquals(900, paused.get("heldForRoundSeconds"));
    assertEquals(true, paused.get("canJoin"));
    db.update(
        "update interview_credit_lots set revoked_at=? where account_id=?",
        now.atOffset(ZoneOffset.UTC),
        owner);
    assertEquals(false, credits.quoteForRound(owner, r, 900).get("canJoin"));
    credits.release(owner, r);
    assertEquals(false, credits.quoteForRound(owner, r, 900).get("canJoin"));
  }

  @AfterEach
  void cleanup() {
    for (String id : owners) {
      db.update(
          "delete from payment_events where order_id in(select id from payment_orders where"
              + " account_id=?)",
          id);
      db.update(
          "delete from interview_credit_order_packs where order_id in(select id from payment_orders"
              + " where account_id=?)",
          id);
      db.update("delete from entitlements where account_id=?", id);
      db.update("delete from payment_orders where account_id=?", id);
      db.update("delete from interview_credit_holds where account_id=?", id);
      db.update("delete from ai_interview_sessions where account_id=?", id);
      db.update("delete from audit_events where actor_id=?", id);
      db.update("delete from accounts where id=?", id);
    }
    for (String id : promos) db.update("delete from interview_credit_promos where id=?", id);
    for (String id : packs) {
      String product = "ai-credit-" + id;
      db.update("delete from interview_credit_packs where id=?", id);
      db.update("delete from products where id=?", product);
    }
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder r, String who) {
    return r.with(user(who).roles(who.equals(admin) ? "ADMIN" : "LEARNER"))
        .with(
            req -> {
              req.setRemoteAddr(ip);
              return req;
            });
  }

  Map<String, Object> request(MockHttpServletRequestBuilder r, String who, Object body, int status)
      throws Exception {
    if (who != null) r = as(r, who);
    if (body != null)
      r = r.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(body));
    var response = mvc.perform(r).andReturn().getResponse();
    assertEquals(status, response.getStatus(), response.getContentAsString());
    return response.getContentAsString().isBlank()
        ? Map.of()
        : db.parse(response.getContentAsString());
  }

  long available(String who) {
    return ((Number) credits.wallet(who).get("availableSeconds")).longValue();
  }

  long count(String sql, Object... args) {
    return ((Number) db.one(sql, args).values().iterator().next()).longValue();
  }

  String round(String who, int max) {
    String session = Db.id(), round = Db.id();
    db.update(
        "insert into"
            + " ai_interview_sessions(id,account_id,title,status,setup_json,blueprint_json,ai_consent,created_at,updated_at,create_key,create_hash)"
            + " values(?,?,'Credit test','IN_PROGRESS','{}','{}',true,?,?,?,?)",
        session,
        who,
        now.atOffset(ZoneOffset.UTC),
        now.atOffset(ZoneOffset.UTC),
        Db.id(),
        Db.hash(session));
    db.update(
        "insert into"
            + " ai_interview_rounds(id,session_id,position,title,status,active_seconds,max_seconds,task_kind,current_question,rubric_json,task_json)"
            + " values(?,?,0,'Bounded round','READY',0,?,'TEXT','Explain an invariant','[]','{}')",
        round,
        session,
        max);
    return round;
  }

  String pack(int creditCount) {
    String id = "fixture-" + Db.id();
    credits.savePack(
        admin,
        null,
        Map.of(
            "id",
            id,
            "title",
            "Test credit pack",
            "description",
            "Explicit synthetic TEST purchase",
            "credits",
            creditCount,
            "priceMinor",
            9900,
            "currency",
            "INR",
            "mode",
            "TEST",
            "enabled",
            true));
    packs.add(id);
    return id;
  }

  String promo(int creditCount, int limit, Instant expires) {
    String code = "QUAVIK_" + Db.id().replace("-", "").toUpperCase(Locale.ROOT);
    var body =
        new LinkedHashMap<String, Object>(
            Map.of(
                "label",
                "Synthetic promo",
                "code",
                code,
                "credits",
                creditCount,
                "maxRedemptions",
                limit,
                "enabled",
                true));
    body.put("expiresAt", expires == null ? null : expires.toString());
    var saved = credits.savePromo(admin, null, body);
    promos.add(saved.get("id").toString());
    return code;
  }

  Map<String, Object> buy(String who, String pack) {
    return billing.checkout(who, credits.checkoutProduct(who, pack), Db.id(), 0);
  }

  Map<String, Object> captured(String who, String pack) {
    var order = buy(who, pack);
    String id = order.get("id").toString(), pay = "pay_" + id.replace("-", "");
    var link = RazorpayTestFixtures.link(db, id);
    link.put("status", "paid");
    link.put("amount_paid", link.get("amount"));
    link.put(
        "payments",
        List.of(Map.of("payment_id", pay, "amount", link.get("amount"), "status", "captured")));
    var payment =
        new LinkedHashMap<String, Object>(
            Map.of(
                "id",
                pay,
                "order_id",
                link.get("order_id"),
                "status",
                "captured",
                "captured",
                true,
                "amount",
                link.get("amount"),
                "currency",
                link.get("currency"),
                "amount_refunded",
                0));
    when(payments.checkout(link.get("id").toString())).thenReturn(link);
    when(payments.payment(pay)).thenAnswer(i -> payment);
    when(payments.refunds(pay)).thenReturn(Map.of("items", List.of()));
    byte[] raw =
        db.stringify(
                Map.of(
                    "event",
                    "payment_link.paid",
                    "payload",
                    Map.of("payment_link", Map.of("entity", Map.of("id", link.get("id"))))))
            .getBytes(StandardCharsets.UTF_8);
    when(payments.verifyEvent(eq(raw), eq("signed")))
        .thenReturn(db.parse(new String(raw, StandardCharsets.UTF_8)));
    billing.event(raw, "signed", "evt_" + Db.id());
    return Map.of("order", order, "payment", payment, "link", link, "raw", raw);
  }

  @SuppressWarnings("unchecked")
  void refund(Map<String, Object> state) {
    var payment = (Map<String, Object>) state.get("payment");
    payment.put("amount_refunded", 1);
    String refund = "rfnd_" + Db.id().replace("-", "");
    var record =
        Map.<String, Object>of(
            "id",
            refund,
            "payment_id",
            payment.get("id"),
            "amount",
            1,
            "currency",
            payment.get("currency"),
            "status",
            "processed");
    when(payments.refund(refund)).thenReturn(record);
    when(payments.refunds(payment.get("id").toString()))
        .thenReturn(Map.of("items", List.of(record)));
    byte[] raw =
        db.stringify(
                Map.of(
                    "event",
                    "refund.processed",
                    "payload",
                    Map.of("refund", Map.of("entity", Map.of("id", refund)))))
            .getBytes(StandardCharsets.UTF_8);
    when(payments.verifyEvent(eq(raw), eq("signed")))
        .thenReturn(db.parse(new String(raw, StandardCharsets.UTF_8)));
    billing.event(raw, "signed", "evt_" + Db.id());
  }

  @Test
  void readOnlyWalletAndQuoteNeverMintAndVerifiedWelcomeIsOnceEvenConcurrently() throws Exception {
    assertEquals(0, available(owner));
    assertFalse((boolean) credits.quote(owner, 60).get("canReserve"));
    assertEquals(
        0, db.count("select count(*) from interview_credit_ledger where account_id=?", owner));
    var pool = Executors.newFixedThreadPool(2);
    try {
      var a = pool.submit(() -> credits.sync(owner));
      var b = pool.submit(() -> credits.sync(owner));
      a.get(10, TimeUnit.SECONDS);
      b.get(10, TimeUnit.SECONDS);
    } finally {
      pool.shutdownNow();
    }
    assertEquals(900, available(owner));
    assertEquals(
        1, db.count("select count(*) from interview_credit_ledger where account_id=?", owner));
    credits.sync(owner);
    assertEquals(900, available(owner));
    String unverified = account(false, "LEARNER");
    request(post("/api/interview-studio/credits/sync"), unverified, Map.of(), 403);
    assertEquals(0, available(unverified));
  }

  @Test
  void competingTabsCannotOverspendAndSourceSettlementUsesExactServerSeconds() throws Exception {
    credits.sync(owner);
    String first = round(owner, 600), second = round(owner, 600);
    var pool = Executors.newFixedThreadPool(2);
    try {
      var a =
          pool.submit(
              () -> {
                try {
                  credits.reserve(owner, first, 600, Db.id());
                  return true;
                } catch (RuntimeException e) {
                  return false;
                }
              });
      var b =
          pool.submit(
              () -> {
                try {
                  credits.reserve(owner, second, 600, Db.id());
                  return true;
                } catch (RuntimeException e) {
                  return false;
                }
              });
      assertNotEquals(a.get(10, TimeUnit.SECONDS), b.get(10, TimeUnit.SECONDS));
    } finally {
      pool.shutdownNow();
    }
    assertEquals(300, available(owner));
    String held =
        db.one("select round_id from interview_credit_holds where account_id=?", owner)
            .get("roundId")
            .toString();
    assertTrue(credits.fundingValid(owner, held));
    assertFalse(credits.fundingValid(owner, held.equals(first) ? second : first));
    db.update("update ai_interview_rounds set active_seconds=61 where id=?", held);
    assertThrows(RuntimeException.class, () -> credits.settle(owner, held, 60));
    credits.settle(owner, held, 61);
    assertEquals(839, available(owner));
    credits.settle(owner, held, 61);
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
    assertThrows(RuntimeException.class, () -> credits.settle(owner, held, 62));
  }

  @Test
  void reservationReplayAndChangedRequestAreSafeAndReleaseNeverErasesUsedTime() {
    credits.sync(owner);
    String r = round(owner, 600), key = Db.id();
    credits.reserve(owner, r, 600, key);
    credits.reserve(owner, r, 600, key);
    assertEquals(
        1, db.count("select count(*) from interview_credit_holds where account_id=?", owner));
    assertThrows(RuntimeException.class, () -> credits.reserve(owner, round(owner, 600), 600, key));
    db.update("update ai_interview_rounds set active_seconds=45 where id=?", r);
    credits.release(owner, r);
    assertEquals(855, available(owner));
    credits.release(owner, r);
    assertEquals(855, available(owner));
  }

  @Test
  void unstartedRoundReleaseIsReadOnlyAndCannotHideUnreservedActiveTime() {
    String r = round(owner, 600);
    credits.release(owner, r);
    credits.settle(owner, r, 0);
    assertEquals(
        0, db.count("select count(*) from interview_credit_holds where account_id=?", owner));
    assertEquals(
        0, db.count("select count(*) from interview_credit_ledger where account_id=?", owner));
    db.update("update ai_interview_rounds set active_seconds=1 where id=?", r);
    assertThrows(RuntimeException.class, () -> credits.release(owner, r));
  }

  @Test
  void ownedExportIncludesFinancialAndStudioEvidenceWithoutOtherOwnersOrProviderHandles()
      throws Exception {
    credits.sync(owner);
    credits.sync(other);
    String own = round(owner, 600), foreign = round(other, 600);
    credits.reserve(owner, own, 600, Db.id());
    credits.reserve(other, foreign, 600, Db.id());
    db.update(
        "update ai_interview_rounds set"
            + " provider_handle='private-provider-handle',lease_token='private-lease-token' where"
            + " id=?",
        own);
    var exported = request(get("/api/export"), owner, null, 200);
    String serialized = db.stringify(exported);
    assertTrue(serialized.contains(own));
    assertFalse(serialized.contains(foreign));
    assertFalse(serialized.contains("private-provider-handle"));
    assertFalse(serialized.contains("private-lease-token"));
    assertTrue(exported.containsKey("interviewCreditLedger"));
    assertTrue(exported.containsKey("interviewCreditAllocations"));
    @SuppressWarnings("unchecked")
    var lots = (List<Map<String, Object>>) exported.get("interviewCreditLots");
    assertEquals(1, lots.size());
    assertEquals(owner, lots.getFirst().get("accountId"));
    assertFalse(serialized.contains("providerHandle"));
    assertFalse(serialized.contains("leaseToken"));
  }

  @Test
  void expiredFreeLotsCannotFundNewRoundsButExistingHoldSettlesHonestly() {
    credits.sync(owner);
    String held = round(owner, 600);
    credits.reserve(owner, held, 600, Db.id());
    now = now.plus(Duration.ofDays(30));
    assertEquals(0, available(owner));
    assertThrows(
        RuntimeException.class, () -> credits.reserve(owner, round(owner, 60), 60, Db.id()));
    db.update("update ai_interview_rounds set active_seconds=60 where id=?", held);
    credits.settle(owner, held, 60);
    assertEquals(0, available(owner));
    credits.sync(owner);
    assertEquals(
        1, db.count("select count(*) from interview_credit_lots where account_id=?", owner));
  }

  @Test
  void ownerCsrfAndAdminBoundariesRejectClientMintingAndForgedMetering() throws Exception {
    request(get("/api/interview-studio/credits"), null, null, 401);
    request(post("/api/interview-studio/credits/sync"), owner, Map.of("seconds", 999), 400);
    mvc.perform(
            as(post("/api/interview-studio/credits/sync"), owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(r -> assertEquals(403, r.getResponse().getStatus()));
    request(put("/api/admin/interview-studio/credits/policy"), owner, Map.of(), 403);
    credits.sync(owner);
    String r = round(owner, 600);
    assertThrows(RuntimeException.class, () -> credits.reserve(other, r, 600, Db.id()));
    assertThrows(RuntimeException.class, () -> credits.settle(other, r, 0));
    request(
        post("/api/interview-studio/credits/settle"),
        owner,
        Map.of("roundId", r, "activeSeconds", 0),
        404);
    assertEquals(900, available(owner));
    assertEquals(0, available(other));
  }

  @Test
  void monthlyAllowanceIsUtcPeriodUniqueAndRequiresCurrentPaidAccess() {
    credits.sync(owner);
    assertEquals(900, available(owner));
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        owner,
        Db.now());
    credits.sync(owner);
    assertEquals(1500, available(owner));
    credits.sync(owner);
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='MONTHLY'",
            owner));
    now = Instant.parse("2027-07-01T00:00:00Z");
    credits.sync(owner);
    assertEquals(1500, available(owner));
    assertEquals(
        2,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='MONTHLY'",
            owner));
    db.update("update entitlements set active=false where account_id=?", owner);
    now = Instant.parse("2027-08-01T00:00:00Z");
    credits.sync(owner);
    assertEquals(0, available(owner));
  }

  @Test
  void promoIsHashStoredSingleUseAndGlobalCapIsAtomic() throws Exception {
    String code = promo(5, 1, now.plusSeconds(60));
    var pool = Executors.newFixedThreadPool(2);
    try {
      var a =
          pool.submit(
              () -> {
                try {
                  credits.promo(owner, code);
                  return true;
                } catch (RuntimeException e) {
                  return false;
                }
              });
      var b =
          pool.submit(
              () -> {
                try {
                  credits.promo(other, code);
                  return true;
                } catch (RuntimeException e) {
                  return false;
                }
              });
      assertNotEquals(a.get(10, TimeUnit.SECONDS), b.get(10, TimeUnit.SECONDS));
    } finally {
      pool.shutdownNow();
    }
    String winner = available(owner) > 0 ? owner : other;
    credits.promo(winner, code);
    assertEquals(300, available(winner));
    assertFalse(db.stringify(credits.promos()).contains(code));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_promo_claims where promo_id=?",
            promos.getFirst()));
    now = now.plusSeconds(60);
    assertEquals(0, available(winner));
  }

  @Test
  void invalidPromoAttemptsAreBoundedAndPersistEvenOnRejectedClaims() {
    for (int i = 0; i < 10; i++)
      assertThrows(RuntimeException.class, () -> credits.promo(owner, "INVALID_123456"));
    assertEquals(
        10,
        db.one("select attempts from interview_credit_promo_attempts where account_id=?", owner)
            .get("attempts"));
    assertThrows(RuntimeException.class, () -> credits.promo(owner, "INVALID_123456"));
    now = now.plusSeconds(61);
    assertThrows(RuntimeException.class, () -> credits.promo(owner, "INVALID_123456"));
    assertEquals(
        1,
        db.one("select attempts from interview_credit_promo_attempts where account_id=?", owner)
            .get("attempts"));
  }

  @Test
  void paidCreditsUseFrozenQuantityAndVerifiedCaptureNotRedirectOrRepeatEvents() throws Exception {
    String pack = pack(15);
    var state = captured(owner, pack);
    var order = (Map<?, ?>) state.get("order");
    assertEquals(900, available(owner));
    assertEquals(0, db.count("select count(*) from entitlements where account_id=?", owner));
    billing.event((byte[]) state.get("raw"), "signed", "evt_" + Db.id());
    assertEquals(900, available(owner));
    assertTrue((boolean) billing.order(owner, order.get("id").toString()).get("creditsGranted"));
    var edited =
        Map.<String, Object>of(
            "expectedVersion",
            0,
            "title",
            "Later price",
            "description",
            "Future purchases only",
            "credits",
            30,
            "priceMinor",
            19900,
            "currency",
            "INR",
            "mode",
            "TEST",
            "enabled",
            true);
    credits.savePack(admin, pack, edited);
    assertEquals(
        900,
        ((Number) billing.order(owner, order.get("id").toString()).get("creditQuantitySeconds"))
            .intValue());
    request(get("/api/interview-studio/credits/orders/" + order.get("id")), other, null, 404);
    assertEquals(0, available(other));
  }

  @Test
  void stalePackVersionRejectsBeforeOrderCreationWithSpecificCode() throws Exception {
    String pack = pack(15);
    credits.savePack(
        admin,
        pack,
        Map.of(
            "expectedVersion",
            0,
            "title",
            "Updated",
            "description",
            "Review updated quantity",
            "credits",
            30,
            "priceMinor",
            19900,
            "currency",
            "INR",
            "mode",
            "TEST",
            "enabled",
            true));
    var response =
        request(
            post("/api/interview-studio/credits/checkout"),
            owner,
            Map.of("packId", pack, "clientRequestId", Db.id(), "expectedVersion", 0),
            409);
    assertEquals("CREDIT_PACK_CHANGED", response.get("code"));
    assertEquals(0, db.count("select count(*) from payment_orders where account_id=?", owner));
    verify(payments, never()).createCheckout(anyString());
  }

  @Test
  void spentRefundBecomesDebtAndDoesNotRewriteEarnedOrSpentHistory() {
    String pack = pack(15);
    var state = captured(owner, pack);
    String round = round(owner, 600);
    credits.reserve(owner, round, 600, Db.id());
    db.update("update ai_interview_rounds set active_seconds=120 where id=?", round);
    credits.settle(owner, round, 120);
    var before =
        db.rows("select * from interview_credit_ledger where account_id=? order by id", owner);
    refund(state);
    assertEquals(-120, available(owner));
    refund(state);
    assertEquals(-120, available(owner));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='REVERSE'",
            owner));
    for (var row : before)
      assertEquals(row, db.one("select * from interview_credit_ledger where id=?", row.get("id")));
    billing.event((byte[]) state.get("raw"), "signed", "evt_" + Db.id());
    assertEquals(-120, available(owner));
    credits.sync(owner);
    assertEquals(780, available(owner));
  }

  @Test
  void refundInvalidatesHeldFundingAndReleaseChargesOnlyServerRecordedSeconds() {
    var state = captured(owner, pack(15));
    String r = round(owner, 600);
    credits.reserve(owner, r, 600, Db.id());
    refund(state);
    assertFalse(credits.fundingValid(owner, r));
    assertEquals(-600, available(owner));
    db.update("update ai_interview_rounds set active_seconds=30 where id=?", r);
    credits.release(owner, r);
    assertEquals(-30, available(owner));
  }

  @Test
  void welcomeRewardRequiresRealCompletedDurationAndLearnerFinalTranscript() {
    String r = round(owner, 600),
        session =
            db.one("select session_id from ai_interview_rounds where id=?", r)
                .get("sessionId")
                .toString();
    assertThrows(RuntimeException.class, () -> credits.claimReward(owner));
    db.update(
        "update ai_interview_sessions set status='COMPLETED',ended_at=? where id=?",
        now.atOffset(ZoneOffset.UTC),
        session);
    db.update("update ai_interview_rounds set active_seconds=299 where id=?", r);
    db.update(
        "insert into"
            + " ai_interview_events(id,session_id,round_id,sequence_no,kind,role,text_content,payload,created_at)"
            + " values(?,?,?,1,'TRANSCRIPT_FINAL','LEARNER','I described an invariant','{}',?)",
        Db.id(),
        session,
        r,
        now.atOffset(ZoneOffset.UTC));
    assertThrows(RuntimeException.class, () -> credits.claimReward(owner));
    db.update("update ai_interview_rounds set active_seconds=300 where id=?", r);
    credits.claimReward(owner);
    credits.claimReward(owner);
    assertEquals(300, available(owner));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='REWARD'",
            owner));
  }

  @Test
  void adminPolicyAndSeedImportAreVersionedAndFractionalMintRequestsAreRejected() throws Exception {
    int before = db.count("select count(*) from interview_credit_packs");
    credits.run();
    assertEquals(before, db.count("select count(*) from interview_credit_packs"));
    var policy = credits.policy();
    var body = new LinkedHashMap<String, Object>(policy);
    body.remove("version");
    body.remove("updatedAt");
    body.put("expectedVersion", policy.get("version"));
    body.put("welcomeCredits", 12);
    credits.savePolicy(admin, body);
    assertThrows(RuntimeException.class, () -> credits.savePolicy(admin, body));
    body.put("expectedVersion", credits.policy().get("version"));
    body.put("welcomeCredits", 12.5);
    request(put("/api/admin/interview-studio/credits/policy"), admin, body, 400);
    assertEquals(12, credits.policy().get("welcomeCredits"));
    assertTrue(
        db.count(
                "select count(*) from audit_events where actor_id=? and"
                    + " action='INTERVIEW_CREDIT_POLICY'",
                admin)
            > 0);
  }

  @Test
  void testPurchasedCreditsDoNotBecomeLiveFundsAndFreeWelcomeCannotBeClaimedTwiceAcrossModes() {
    captured(owner, pack(15));
    assertEquals(900, available(owner));
    when(payments.mode()).thenReturn("LIVE");
    assertEquals(0, available(owner));
    credits.sync(owner);
    assertEquals(900, available(owner));
    when(payments.mode()).thenReturn("TEST");
    credits.sync(owner);
    assertEquals(1800, available(owner));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='WELCOME'",
            owner));
  }

  @Test
  @SuppressWarnings("unchecked")
  void fetchedLostDisputeReversesCreditsAndOldPaidReplayCannotRegrant() {
    var state = captured(owner, pack(15));
    var payment = (Map<String, Object>) state.get("payment");
    String dispute = "disp_" + Db.id().replace("-", "");
    when(payments.dispute(dispute))
        .thenReturn(
            Map.of(
                "id",
                dispute,
                "payment_id",
                payment.get("id"),
                "status",
                "lost",
                "amount",
                payment.get("amount"),
                "amount_deducted",
                payment.get("amount"),
                "currency",
                payment.get("currency")));
    byte[] raw =
        db.stringify(
                Map.of(
                    "event",
                    "payment.dispute.lost",
                    "payload",
                    Map.of("dispute", Map.of("entity", Map.of("id", dispute)))))
            .getBytes(StandardCharsets.UTF_8);
    when(payments.verifyEvent(eq(raw), eq("signed")))
        .thenReturn(db.parse(new String(raw, StandardCharsets.UTF_8)));
    String event = "evt_" + Db.id();
    billing.event(raw, "signed", event);
    billing.event(raw, "signed", event);
    assertEquals(0, available(owner));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='REVERSE' and"
                + " reference_kind='DISPUTE'",
            owner));
    billing.event((byte[]) state.get("raw"), "signed", "evt_" + Db.id());
    assertEquals(0, available(owner));
    assertEquals(
        "DISPUTED",
        billing.order(owner, ((Map<?, ?>) state.get("order")).get("id").toString()).get("state"));
  }
}
