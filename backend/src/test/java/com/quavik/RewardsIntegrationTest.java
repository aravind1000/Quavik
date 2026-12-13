package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_REWARDS_TEST_URL:jdbc:h2:mem:quavik-rewards-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_REWARDS_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_REWARDS_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class RewardsIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired RewardsService rewards;
  @Autowired ContentService content;
  @MockitoBean Clock clock;
  Instant now;
  String ip;

  @BeforeEach
  void setup() {
    ip = "rewards-" + UUID.randomUUID();
    setTime(Instant.parse("2026-11-05T12:00:00Z"));
  }

  void setTime(Instant value) {
    now = value;
    when(clock.instant()).thenReturn(value);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    doAnswer(call -> Clock.fixed(clock.instant(), call.getArgument(0))).when(clock).withZone(any());
  }

  String account() {
    String owner = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Private reward learner','UTC','LEARNER',true,false,?)",
        owner,
        owner + "@example.test",
        "not-a-login-password",
        at(now.minusSeconds(86400L * 500)));
    return owner;
  }

  OffsetDateTime at(Instant instant) {
    return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, String owner) {
    return request
        .with(user(owner).roles("LEARNER"))
        .with(
            r -> {
              r.setRemoteAddr(ip);
              return r;
            });
  }

  Map<String, Object> read(ResultActions result) throws Exception {
    return db.parse(result.andReturn().getResponse().getContentAsString());
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> map(Object value) {
    return (Map<String, Object>) value;
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> list(Object value) {
    return (List<Map<String, Object>>) value;
  }

  long number(Object value) {
    return ((Number) value).longValue();
  }

  Map<String, Object> header(String owner) throws Exception {
    return read(mvc.perform(as(get("/api/header/mine"), owner)).andExpect(status().isOk()));
  }

  Map<String, Object> sync(String owner) throws Exception {
    return read(
        mvc.perform(
                as(post("/api/rewards/sync"), owner)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{}"))
            .andExpect(status().isOk()));
  }

  Map<String, Object> wallet(String owner) throws Exception {
    return read(mvc.perform(as(get("/api/rewards"), owner)).andExpect(status().isOk()));
  }

  void progress(String owner, String contentId, String status, Instant time) {
    db.update(
        "insert into progress(account_id,content_id,content_version,status,updated_at)"
            + " values(?,?,?,?,?)",
        owner,
        contentId,
        content.raw(contentId).get("version"),
        status,
        at(time));
  }

  void aptitude(String owner, Instant time) {
    db.update(
        "insert into"
            + " aptitude_attempts(id,account_id,question_id,question_version,selected_option,correct,attempted_at)"
            + " values(?,?,?,1,0,false,?)",
        Db.id(),
        owner,
        "aptitude-quant-ratio",
        at(time));
  }

  void attempt(String owner, String mode, String status, Instant time) {
    db.update(
        "insert into"
            + " attempts(id,account_id,content_id,content_version,mode,status,provenance,source,report,created_at,finished_at)"
            + " values(?,?,'dsa-window-sum',?,?,?,'UNVERIFIED','PRIVATE_CODE_MUST_NOT_LEAK','',?,?)",
        Db.id(),
        owner,
        content.raw("dsa-window-sum").get("version"),
        mode,
        status,
        at(time),
        at(time));
  }

  @Test
  void headerAndWalletAreAuthenticatedReadOnlyAndSyncRequiresCsrf() throws Exception {
    String owner = account();
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", now);
    mvc.perform(get("/api/header/mine")).andExpect(status().isUnauthorized());
    mvc.perform(get("/api/rewards")).andExpect(status().isUnauthorized());
    mvc.perform(post("/api/rewards/sync").with(csrf())).andExpect(status().isUnauthorized());
    mvc.perform(as(post("/api/rewards/sync"), owner)).andExpect(status().isForbidden());
    assertEquals(0, number(header(owner).get("coinBalance")));
    assertEquals(0, number(wallet(owner).get("balance")));
    assertEquals(0, db.count("select count(*) from reward_ledger where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from reward_sync_state where account_id=?", owner));
    assertEquals("Free", map(header(owner).get("plan")).get("label"));
    assertEquals(true, map(header(owner).get("streak")).get("activeToday"));
  }

  @Test
  void oneAwardPerEligibleUtcDateMatchesProfileAndExcludesFutureReadAndInfrastructureFailure()
      throws Exception {
    String owner = account();
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", now.minusSeconds(100));
    progress(owner, "dsa-stable-compaction", "CHECK_PASSED", now.minusSeconds(200));
    progress(owner, "lesson-collections", "READ", now.minusSeconds(86400L * 8));
    progress(owner, "dsa-pair-gap", "SELF_COMPLETED", now.plusSeconds(86400));
    aptitude(owner, now.minusSeconds(86400));
    attempt(owner, "SAMPLES", "SAMPLES_PASSED", now.minusSeconds(86400L * 3));
    attempt(owner, "SUBMIT", "INFRASTRUCTURE_ERROR", now.minusSeconds(86400L * 10));
    attempt(owner, "SUBMIT", "QUEUED", now.minusSeconds(86400L * 11));
    var before = header(owner);
    var profile =
        read(mvc.perform(as(get("/api/profile/me?year=2026"), owner)).andExpect(status().isOk()));
    var profileActivity = map(profile.get("activity"));
    for (String key :
        List.of("currentStreak", "longestStreak", "today", "timezone", "activeToday", "rules"))
      assertEquals(profileActivity.get(key), map(before.get("streak")).get(key));
    assertEquals(2, number(map(before.get("streak")).get("currentStreak")));
    var result = sync(owner);
    assertEquals(3, number(result.get("awardedDays")));
    assertEquals(15, number(result.get("balance")));
    assertEquals(false, result.get("hasMore"));
    assertEquals(0, db.count("select count(*) from entitlements where account_id=?", owner));
    var ledger = list(wallet(owner).get("items"));
    assertEquals(
        List.of("2026-11-05", "2026-11-04", "2026-11-02"),
        ledger.stream().map(r -> r.get("rewardDate")).toList());
    assertEquals(now.minusSeconds(200).toString(), ledger.getFirst().get("sourceActivityAt"));
    String output = db.stringify(wallet(owner));
    for (String secret :
        List.of(
            owner,
            "PRIVATE_CODE_MUST_NOT_LEAK",
            "@example.test",
            "password",
            "contentId",
            "attemptId")) assertFalse(output.contains(secret));
  }

  @Test
  void timezoneChangesNeverDuplicateUtcAwardsAndHeaderSharesProfileMidnightAndDstRules()
      throws Exception {
    String owner = account();
    setTime(Instant.parse("2026-11-05T00:30:00Z"));
    aptitude(owner, Instant.parse("2026-11-04T23:30:00Z"));
    db.update("update accounts set timezone='Pacific/Kiritimati' where id=?", owner);
    var first = map(header(owner).get("streak"));
    assertEquals("2026-11-05", first.get("today"));
    assertEquals(true, first.get("activeToday"));
    assertEquals(5, number(sync(owner).get("balance")));
    db.update("update accounts set timezone='Pacific/Pago_Pago' where id=?", owner);
    var second = map(header(owner).get("streak"));
    assertEquals("2026-11-04", second.get("today"));
    assertEquals(true, second.get("activeToday"));
    setTime(now.plusSeconds(11));
    assertEquals(0, number(sync(owner).get("awardedDays")));
    assertEquals("2026-11-04", list(wallet(owner).get("items")).getFirst().get("rewardDate"));
    String dst = account();
    setTime(Instant.parse("2026-11-01T06:30:00Z"));
    db.update("update accounts set timezone='America/New_York' where id=?", dst);
    aptitude(dst, Instant.parse("2026-11-01T05:30:00Z"));
    aptitude(dst, Instant.parse("2026-11-01T06:15:00Z"));
    var dstHeader = map(header(dst).get("streak"));
    assertEquals("2026-11-01", dstHeader.get("today"));
    assertEquals(1, number(dstHeader.get("currentStreak")));
    assertEquals(1, number(sync(dst).get("awardedDays")));
    String yesterday = account();
    aptitude(yesterday, now.minusSeconds(86400));
    var previous = map(header(yesterday).get("streak"));
    assertEquals(1, number(previous.get("currentStreak")));
    assertEquals(false, previous.get("activeToday"));
  }

  @Test
  void concurrentSyncClaimsAreIdempotentAndCooldownDoesNotScanAgain() throws Exception {
    String owner = account();
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", now);
    CountDownLatch ready = new CountDownLatch(8), go = new CountDownLatch(1);
    try (ExecutorService pool = Executors.newFixedThreadPool(8)) {
      List<Future<Map<String, Object>>> work = new ArrayList<>();
      for (int i = 0; i < 8; i++)
        work.add(
            pool.submit(
                () -> {
                  ready.countDown();
                  assertTrue(go.await(10, TimeUnit.SECONDS));
                  return rewards.sync(owner);
                }));
      assertTrue(ready.await(10, TimeUnit.SECONDS));
      go.countDown();
      long earned = 0, throttled = 0;
      for (var task : work) {
        var result = task.get(30, TimeUnit.SECONDS);
        earned += number(result.get("awardedCoins"));
        if (Boolean.TRUE.equals(result.get("throttled"))) throttled++;
      }
      assertEquals(5, earned);
      assertEquals(7, throttled);
    }
    assertEquals(1, db.count("select count(*) from reward_ledger where account_id=?", owner));
    aptitude(owner, now.minusSeconds(86400));
    var limited = sync(owner);
    assertEquals(true, limited.get("throttled"));
    assertEquals(0, number(limited.get("awardedCoins")));
    assertTrue(number(limited.get("retryAfterSeconds")) <= 10);
    setTime(now.plusSeconds(10));
    assertEquals(5, number(sync(owner).get("awardedCoins")));
    assertEquals(10, number(header(owner).get("coinBalance")));
  }

  @Test
  void historicalBackfillIsExplicitBoundedResumableAndLedgerPaginationIsStable() throws Exception {
    String owner = account();
    for (int i = 0; i < 367; i++) aptitude(owner, now.minusSeconds(86400L * i));
    assertEquals(0, number(header(owner).get("coinBalance")));
    var first = sync(owner);
    assertEquals(366, number(first.get("awardedDays")));
    assertEquals(true, first.get("hasMore"));
    assertEquals(1830, number(first.get("balance")));
    assertEquals(366, db.count("select count(*) from reward_ledger where account_id=?", owner));
    assertEquals(true, sync(owner).get("throttled"));
    setTime(now.plusSeconds(11));
    var second = sync(owner);
    assertEquals(1, number(second.get("awardedDays")));
    assertEquals(false, second.get("hasMore"));
    assertEquals(1835, number(second.get("balance")));
    var page0 =
        read(mvc.perform(as(get("/api/rewards?page=0&size=2"), owner)).andExpect(status().isOk()));
    var page1 =
        read(mvc.perform(as(get("/api/rewards?page=1&size=2"), owner)).andExpect(status().isOk()));
    assertEquals(367, number(page0.get("total")));
    Set<Object> ids = new HashSet<>();
    list(page0.get("items")).forEach(r -> assertTrue(ids.add(r.get("id"))));
    list(page1.get("items")).forEach(r -> assertTrue(ids.add(r.get("id"))));
    for (String query : List.of("size=0", "size=101", "page=-1", "page=100001", "page=1.5"))
      mvc.perform(as(get("/api/rewards?" + query), owner)).andExpect(status().isBadRequest());
    var rule = map(second.get("rules"));
    assertEquals("UTC", rule.get("dateBasis"));
    assertEquals(true, rule.get("historicalBackfill"));
  }

  @Test
  void ownershipExportProfilePrivacyAndTamperedSyncCannotExposeOrMintRewards() throws Exception {
    String owner = account(), other = account();
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", now);
    sync(owner);
    assertEquals(0, number(header(other).get("coinBalance")));
    assertTrue(list(wallet(other).get("items")).isEmpty());
    for (Object body :
        List.of(
            Map.of("balance", 999999),
            Map.of("accountId", owner),
            Map.of("rewardDate", "2026-11-05"),
            Map.of("amount", 5)))
      mvc.perform(
              as(post("/api/rewards/sync"), other)
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(db.stringify(body)))
          .andExpect(status().isBadRequest());
    mvc.perform(
            as(post("/api/rewards"), other)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"amount\":100}"))
        .andExpect(status().isMethodNotAllowed());
    var own = read(mvc.perform(as(get("/api/export"), owner)).andExpect(status().isOk()));
    var foreign = read(mvc.perform(as(get("/api/export"), other)).andExpect(status().isOk()));
    assertEquals(1, list(own.get("rewardLedger")).size());
    assertEquals(1, list(own.get("rewardSyncState")).size());
    assertTrue(list(foreign.get("rewardLedger")).isEmpty());
    assertTrue(list(foreign.get("rewardSyncState")).isEmpty());
    mvc.perform(get("/api/profiles/" + owner)).andExpect(status().isNotFound());
    assertEquals(5, number(header(owner).get("coinBalance")));
  }

  @Test
  void planNameUsesOnlyActualActiveProductTitlesAndCoinsNeverGrantPaidAccess() throws Exception {
    String owner = account();
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        owner,
        at(now));
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'company-pass',false,?)",
        owner,
        at(now));
    String title =
        db.one("select title from products where id='incident-pack'").get("title").toString();
    assertEquals(title, map(header(owner).get("plan")).get("label"));
    assertEquals(List.of("incident-pack"), map(header(owner).get("plan")).get("productIds"));
    db.update(
        "update entitlements set active=true where account_id=? and product_id='company-pass'",
        owner);
    var both = map(header(owner).get("plan"));
    assertEquals(List.of("company-pass", "incident-pack"), both.get("productIds"));
    assertFalse(both.get("label").toString().contains("Plus"));
    db.update("update entitlements set active=false where account_id=?", owner);
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", now);
    sync(owner);
    assertEquals("Free", map(header(owner).get("plan")).get("label"));
    assertEquals(
        0, db.count("select count(*) from entitlements where account_id=? and active=true", owner));
    mvc.perform(as(get("/api/content/the-slow-catalogue/solution"), owner))
        .andExpect(status().isForbidden());
  }

  @Test
  void awardedEvidenceSurvivesRecordRemovalButAccountDeletionCascadesOnlyItsLedger()
      throws Exception {
    String owner = account(), other = account();
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", now);
    progress(other, "dsa-window-sum", "SELF_COMPLETED", now);
    sync(owner);
    sync(other);
    db.update("delete from progress where account_id=?", owner);
    setTime(now.plusSeconds(11));
    assertEquals(5, number(sync(owner).get("balance")));
    assertEquals(0, number(map(header(owner).get("streak")).get("currentStreak")));
    db.update("delete from accounts where id=?", owner);
    assertEquals(0, db.count("select count(*) from reward_ledger where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from reward_sync_state where account_id=?", owner));
    assertEquals(5, number(header(other).get("coinBalance")));
  }

  @Test
  void v20UpgradePreservesExistingAccountAndNeverAutomaticallyBackfillsCoins() throws Exception {
    String url =
        "jdbc:h2:mem:reward-upgrade-"
            + Db.id()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("20").load().migrate();
    try (var connection = java.sql.DriverManager.getConnection(url, "sa", "");
        var statement = connection.createStatement()) {
      String owner = Db.id();
      statement.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('"
              + owner
              + "','migration@example.test','PRESERVED_HASH','Preserved"
              + " learner','Asia/Kolkata','LEARNER',true,false,CURRENT_TIMESTAMP)");
      var latest = Flyway.configure().dataSource(url, "sa", "").load();
      latest.migrate();
      assertTrue(latest.validateWithResult().validationSuccessful);
      assertEquals(0, latest.migrate().migrationsExecuted);
      try (var rows =
          statement.executeQuery(
              "select password_hash,display_name,timezone from accounts where id='"
                  + owner
                  + "'")) {
        assertTrue(rows.next());
        assertEquals("PRESERVED_HASH", rows.getString(1));
        assertEquals("Preserved learner", rows.getString(2));
        assertEquals("Asia/Kolkata", rows.getString(3));
      }
      try (var rows = statement.executeQuery("select count(*) from reward_ledger")) {
        assertTrue(rows.next());
        assertEquals(0, rows.getInt(1));
      }
      try (var rows = statement.executeQuery("select count(*) from reward_sync_state")) {
        assertTrue(rows.next());
        assertEquals(0, rows.getInt(1));
      }
    }
  }
}
