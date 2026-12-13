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
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_GAME_TEST_URL:jdbc:h2:mem:quavik-game-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_GAME_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_GAME_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class GamificationIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired GamificationService game;
  @Autowired FriendsService friends;
  @Autowired StudyChallengeService challenges;
  @MockitoBean Clock clock;
  List<String> owners = new ArrayList<>();
  Instant now;
  String ip;

  @BeforeEach
  void setup() {
    ip = "game-" + UUID.randomUUID();
    time(Instant.parse("2026-11-14T12:00:00Z"));
  }

  @AfterEach
  void cleanup() {
    for (String owner : owners) {
      db.update("delete from aptitude_attempts where account_id=?", owner);
      db.update("delete from accounts where id=?", owner);
    }
  }

  void time(Instant value) {
    now = value;
    when(clock.instant()).thenReturn(value);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    doAnswer(call -> Clock.fixed(clock.instant(), call.getArgument(0))).when(clock).withZone(any());
  }

  OffsetDateTime at(Instant at) {
    return OffsetDateTime.ofInstant(at, ZoneOffset.UTC);
  }

  String owner() {
    String id = Db.id();
    owners.add(id);
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'PRIVATE_REAL_NAME','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "PRESERVED_HASH",
        at(now.minusSeconds(86400L * 90)));
    return id;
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

  ResultActions request(String owner, String method, String path, Object body) throws Exception {
    var req =
        switch (method) {
          case "POST" -> post(path);
          case "PUT" -> put(path);
          case "DELETE" -> delete(path);
          default -> get(path);
        };
    req = as(req, owner);
    if (!method.equals("GET"))
      req =
          req.with(csrf())
              .contentType(MediaType.APPLICATION_JSON)
              .content(db.stringify(body == null ? Map.of() : body));
    return mvc.perform(req);
  }

  Map<String, Object> read(ResultActions result) throws Exception {
    return db.parse(result.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> ok(String owner, String method, String path, Object body) throws Exception {
    return read(request(owner, method, path, body).andExpect(status().isOk()));
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> map(Object o) {
    return (Map<String, Object>) o;
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> list(Object o) {
    return (List<Map<String, Object>>) o;
  }

  long n(Object o) {
    return ((Number) o).longValue();
  }

  Map<String, Object> pref(String owner, String alias, boolean opted) throws Exception {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put(
        "expectedVersion",
        map(ok(owner, "GET", "/api/gamification/me", null).get("preferences")).get("version"));
    body.put("alias", alias);
    body.put("optedIn", opted);
    body.put("equippedTitle", null);
    return ok(owner, "PUT", "/api/gamification/preferences", body);
  }

  void coins(String owner, LocalDate date) {
    db.update(
        "insert into"
            + " reward_ledger(id,account_id,rule_id,reward_date,amount,source_activity_at,awarded_at)"
            + " values(?,?,'STUDY_DAY_V1',?,5,?,?)",
        Db.id(),
        owner,
        date,
        at(date.atTime(0, 0).toInstant(ZoneOffset.UTC)),
        at(now));
  }

  void activity(String owner, Instant at) {
    db.update(
        "insert into"
            + " aptitude_attempts(id,account_id,question_id,question_version,selected_option,correct,attempted_at)"
            + " values(?,?,?,1,0,false,?)",
        Db.id(),
        owner,
        "synthetic-owned-attempt",
        at(at));
  }

  Map<String, Object> invite(String owner) throws Exception {
    return ok(owner, "POST", "/api/friends/invites", Map.of("expiresInDays", 1));
  }

  String connect(String a, String b) throws Exception {
    var inv = invite(a);
    return ok(b, "POST", "/api/friends/invites/accept", Map.of("token", inv.get("token")))
        .get("id")
        .toString();
  }

  Map<String, Object> challenge(String a, String friendship, String mode, int duration, int goal)
      throws Exception {
    return ok(
        a,
        "POST",
        "/api/challenges",
        Map.of(
            "friendshipId",
            friendship,
            "mode",
            mode,
            "durationDays",
            duration,
            "goalDays",
            goal,
            "clientRequestId",
            Db.id()));
  }

  String id(Map<String, Object> value) {
    return value.get("id").toString();
  }

  Map<String, Object> act(String owner, String id, String action) throws Exception {
    return ok(owner, "POST", "/api/challenges/" + id + "/" + action, Map.of());
  }

  @Test
  void optInIsPrivateDefaultStrictCasAndAliasCollisionSafe() throws Exception {
    String a = owner(), b = owner();
    mvc.perform(get("/api/gamification/leaderboard")).andExpect(status().isUnauthorized());
    mvc.perform(
            as(put("/api/gamification/preferences"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(status().isForbidden());
    var initial = ok(a, "GET", "/api/gamification/me", null);
    assertEquals(false, map(initial.get("preferences")).get("optedIn"));
    assertNull(initial.get("globalRank"));
    assertEquals(
        0, db.count("select count(*) from gamification_preferences where account_id=?", a));
    String alias = "learner-" + a.substring(0, 8);
    pref(a, alias.toUpperCase(Locale.ROOT), true);
    assertEquals(
        alias, map(ok(a, "GET", "/api/gamification/me", null).get("preferences")).get("alias"));
    request(
            b,
            "PUT",
            "/api/gamification/preferences",
            Map.of("expectedVersion", 0, "alias", alias, "optedIn", true))
        .andExpect(status().isConflict());
    assertEquals(
        0, db.count("select count(*) from gamification_preferences where account_id=?", b));
    for (Object version : List.of(-1, 0.5, "1", true))
      request(
              a,
              "PUT",
              "/api/gamification/preferences",
              Map.of("expectedVersion", version, "alias", alias, "optedIn", false))
          .andExpect(status().isBadRequest());
    request(
            a,
            "PUT",
            "/api/gamification/preferences",
            Map.of("expectedVersion", 0, "alias", alias, "optedIn", false))
        .andExpect(status().isConflict());
    request(
            a,
            "PUT",
            "/api/gamification/preferences",
            Map.of("expectedVersion", 1, "alias", alias, "optedIn", false, "score", 999))
        .andExpect(status().isBadRequest());
    for (String invalid : List.of("admin", "a", "bad@email", "a".repeat(25)))
      request(
              b,
              "PUT",
              "/api/gamification/preferences",
              Map.of("expectedVersion", 0, "alias", invalid, "optedIn", true))
          .andExpect(status().isBadRequest());
  }

  @Test
  void ranksUseUtcStudyDatesSharedTiesStableOrderingAndNoPrivateIdentity() throws Exception {
    String a = owner(), b = owner(), c = owner(), zero = owner();
    pref(a, "alpha-" + a.substring(0, 8), true);
    pref(b, "beta-" + b.substring(0, 8), true);
    pref(c, "charlie-" + c.substring(0, 8), true);
    pref(zero, "zero-" + zero.substring(0, 8), true);
    LocalDate today = LocalDate.ofInstant(now, ZoneOffset.UTC);
    coins(a, today);
    coins(a, today.minusDays(1));
    coins(b, today);
    coins(b, today.minusDays(1));
    coins(c, today);
    coins(c, today.withDayOfMonth(1).minusDays(1));
    coins(a, today.plusDays(1));
    var board =
        ok(a, "GET", "/api/gamification/leaderboard?period=MONTH&scope=GLOBAL&size=2", null);
    assertEquals(3, n(board.get("total")));
    assertEquals(
        List.of(1L, 1L), list(board.get("entries")).stream().map(r -> n(r.get("rank"))).toList());
    assertEquals(
        List.of(10L, 10L, 5L),
        list(board.get("top")).stream().map(r -> n(r.get("score"))).toList());
    assertEquals(3, n(list(board.get("top")).get(2).get("rank")));
    assertEquals(true, map(board.get("own")).get("isMe"));
    assertNull(ok(zero, "GET", "/api/gamification/leaderboard", null).get("own"));
    var all = ok(c, "GET", "/api/gamification/leaderboard?period=ALL_TIME", null);
    assertEquals(10, n(map(all.get("own")).get("score")));
    String json = db.stringify(board);
    for (String privateValue :
        List.of(a, b, c, zero, "@example.test", "PRIVATE_REAL_NAME", "accountId", "password"))
      assertFalse(json.contains(privateValue));
    var page2 = ok(a, "GET", "/api/gamification/leaderboard?page=1&size=2", null);
    assertEquals(1, list(page2.get("entries")).size());
    assertEquals(false, page2.get("hasNext"));
    for (String query : List.of("period=SCHOOL", "scope=SCHOOL", "size=51", "page=-1"))
      request(a, "GET", "/api/gamification/leaderboard?" + query, null)
          .andExpect(status().isBadRequest());
  }

  @Test
  void friendScopeRequiresAcceptedFriendAndOptOutRemovesImmediately() throws Exception {
    String a = owner(), b = owner(), c = owner();
    pref(a, "member-" + a.substring(0, 8), true);
    pref(b, "member-" + b.substring(0, 8), true);
    pref(c, "member-" + c.substring(0, 8), true);
    for (String owner : List.of(a, b, c)) coins(owner, LocalDate.ofInstant(now, ZoneOffset.UTC));
    assertEquals(
        1, n(ok(a, "GET", "/api/gamification/leaderboard?scope=FRIENDS", null).get("total")));
    connect(a, b);
    assertEquals(
        2, n(ok(a, "GET", "/api/gamification/leaderboard?scope=FRIENDS", null).get("total")));
    pref(b, "member-" + b.substring(0, 8), false);
    assertEquals(
        1, n(ok(a, "GET", "/api/gamification/leaderboard?scope=FRIENDS", null).get("total")));
    assertNull(ok(b, "GET", "/api/gamification/leaderboard", null).get("own"));
    assertEquals(1, n(ok(a, "GET", "/api/friends", null).get("total")));
  }

  @Test
  void titlesAndTrophiesRequireActualRewardedDayMilestones() throws Exception {
    String a = owner();
    String alias = "steady-" + a.substring(0, 8);
    pref(a, alias, true);
    request(
            a,
            "PUT",
            "/api/gamification/preferences",
            Map.of(
                "expectedVersion",
                1,
                "alias",
                alias,
                "optedIn",
                true,
                "equippedTitle",
                "STUDY_ANCHOR"))
        .andExpect(status().isBadRequest());
    for (int i = 0; i < 5; i++) coins(a, LocalDate.ofInstant(now, ZoneOffset.UTC).minusDays(i));
    var saved =
        ok(
            a,
            "PUT",
            "/api/gamification/preferences",
            Map.of(
                "expectedVersion",
                1,
                "alias",
                alias,
                "optedIn",
                true,
                "equippedTitle",
                "STEADY_STARTER"));
    assertEquals("Steady starter", saved.get("title"));
    assertEquals(true, list(saved.get("trophies")).getFirst().get("earned"));
    assertEquals(false, list(saved.get("trophies")).get(1).get("earned"));
    assertEquals(
        "Steady starter",
        map(ok(a, "GET", "/api/gamification/leaderboard", null).get("own")).get("title"));
  }

  @Test
  void inviteLinksAreHashedExpiringPrivateAndSingleUseWithExplicitAcceptance() throws Exception {
    String a = owner(), b = owner(), outsider = owner();
    pref(a, "host-" + a.substring(0, 8), false);
    var inv = invite(a);
    String token = inv.get("token").toString();
    var row = db.one("select * from friend_invites where id=?", map(inv.get("invite")).get("id"));
    assertEquals(Db.hash(token), row.get("tokenHash"));
    assertFalse(db.stringify(row).contains(token));
    var missingAlias = ok(b, "POST", "/api/friends/invites/preview", Map.of("token", token));
    assertEquals(false, missingAlias.get("canAccept"));
    assertEquals("ALIAS_REQUIRED", missingAlias.get("reason"));
    pref(b, "guest-" + b.substring(0, 8), false);
    assertEquals(
        true,
        ok(b, "POST", "/api/friends/invites/preview", Map.of("token", token)).get("canAccept"));
    request(a, "POST", "/api/friends/invites/accept", Map.of("token", token))
        .andExpect(status().isConflict());
    request(
            outsider,
            "POST",
            "/api/friends/invites/" + map(inv.get("invite")).get("id") + "/revoke",
            Map.of())
        .andExpect(status().isNotFound());
    ok(b, "POST", "/api/friends/invites/accept", Map.of("token", token));
    request(b, "POST", "/api/friends/invites/accept", Map.of("token", token))
        .andExpect(status().isNotFound());
    String list = db.stringify(ok(a, "GET", "/api/friends/invites", null));
    assertFalse(list.contains(token));
    assertFalse(list.contains("tokenHash"));
    assertEquals(1, n(ok(b, "GET", "/api/friends", null).get("total")));
    var expired = invite(a);
    time(now.plusSeconds(86400));
    request(b, "POST", "/api/friends/invites/preview", Map.of("token", expired.get("token")))
        .andExpect(status().isNotFound());
  }

  @Test
  void concurrentInviteAcceptanceCreatesOneFriendshipAndConsumesOnce() throws Exception {
    String a = owner(), b = owner();
    pref(a, "a-" + a.substring(0, 12), false);
    pref(b, "b-" + b.substring(0, 12), false);
    String token = invite(a).get("token").toString();
    CountDownLatch go = new CountDownLatch(1);
    try (ExecutorService pool = Executors.newFixedThreadPool(6)) {
      List<Future<Boolean>> tasks = new ArrayList<>();
      for (int i = 0; i < 6; i++)
        tasks.add(
            pool.submit(
                () -> {
                  go.await();
                  try {
                    friends.accept(b, token);
                    return true;
                  } catch (ResponseStatusException e) {
                    assertEquals(404, e.getStatusCode().value());
                    return false;
                  }
                }));
      go.countDown();
      int accepted = 0;
      for (var task : tasks) if (task.get(20, TimeUnit.SECONDS)) accepted++;
      assertEquals(1, accepted);
    }
    assertEquals(1, game.friendCount(a));
    assertEquals(1, game.friendCount(b));
  }

  @Test
  void challengeAcceptanceIsParticipantOnlyAndClientCannotSupplyScores() throws Exception {
    String a = owner(), b = owner(), c = owner();
    for (String owner : List.of(a, b, c)) pref(owner, "alias-" + owner.substring(0, 8), false);
    String friendship = connect(a, b);
    var created = challenge(a, friendship, "DUEL", 2, 2);
    assertEquals("PENDING", created.get("status"));
    assertNull(created.get("startedAt"));
    request(c, "GET", "/api/challenges/" + id(created), null).andExpect(status().isNotFound());
    request(c, "POST", "/api/challenges/" + id(created) + "/accept", Map.of())
        .andExpect(status().isNotFound());
    request(a, "POST", "/api/challenges/" + id(created) + "/accept", Map.of())
        .andExpect(status().isConflict());
    request(b, "POST", "/api/challenges/" + id(created) + "/accept", Map.of("score", 999))
        .andExpect(status().isBadRequest());
    var accepted = act(b, id(created), "accept");
    assertEquals("ACTIVE", accepted.get("status"));
    assertEquals(now.toString(), accepted.get("startedAt"));
    assertEquals(now.plusSeconds(86400L * 2).toString(), accepted.get("deadlineAt"));
    request(b, "POST", "/api/challenges/" + id(created) + "/accept", Map.of())
        .andExpect(status().isConflict());
    assertEquals(0, db.count("select count(*) from reward_ledger where account_id in (?,?)", a, b));
    String json = db.stringify(accepted);
    for (String secret : List.of(a, b, "@example.test", "PRIVATE_REAL_NAME"))
      assertFalse(json.contains(secret));
  }

  @Test
  void progressUsesExactAcceptanceInstantAndDeadlineAndGetNeverSettles() throws Exception {
    String a = owner(), b = owner();
    pref(a, "a-" + a.substring(0, 12), false);
    pref(b, "b-" + b.substring(0, 12), false);
    String friendship = connect(a, b);
    String id = id(challenge(a, friendship, "DUEL", 1, 1));
    activity(a, now.minusSeconds(1));
    activity(b, now.minusSeconds(3600));
    act(b, id, "accept");
    assertEquals(
        0,
        n(
            list(ok(a, "GET", "/api/challenges/" + id, null).get("participants"))
                .getFirst()
                .get("studyDays")));
    activity(a, now.plusSeconds(1));
    activity(b, now.plusSeconds(86400));
    time(now.plusSeconds(2));
    var updated = act(a, id, "refresh");
    assertEquals(1, n(list(updated.get("participants")).getFirst().get("studyDays")));
    assertEquals(0, n(list(updated.get("participants")).get(1).get("studyDays")));
    db.update("delete from aptitude_attempts where account_id=?", a);
    time(now.plusSeconds(86400));
    var derived = ok(a, "GET", "/api/challenges/" + id, null);
    assertEquals("COMPLETED", derived.get("status"));
    assertEquals(false, derived.get("settled"));
    assertEquals(
        "ACTIVE", db.one("select status from study_challenges where id=?", id).get("status"));
    var result = act(b, id, "refresh");
    assertEquals(true, result.get("settled"));
    assertEquals(
        list(result.get("participants")).getFirst().get("publicId"), result.get("winnerPublicId"));
    assertEquals(1, db.count("select count(*) from challenge_study_days where challenge_id=?", id));
    activity(b, now);
    assertEquals(
        result.get("winnerPublicId"),
        ok(b, "GET", "/api/challenges/" + id, null).get("winnerPublicId"));
  }

  @Test
  void duelDrawCooperativeCompletionAndUnmetGoalAreTransparent() throws Exception {
    String a = owner(), b = owner();
    pref(a, "a-" + a.substring(0, 12), false);
    pref(b, "b-" + b.substring(0, 12), false);
    String friendship = connect(a, b);
    String duel = id(challenge(a, friendship, "DUEL", 1, 1)),
        coop = id(challenge(a, friendship, "COOPERATIVE", 1, 1)),
        unmet = id(challenge(a, friendship, "DUEL", 2, 2));
    for (String id : List.of(duel, coop, unmet)) act(b, id, "accept");
    time(now.plusSeconds(1));
    activity(a, now);
    activity(b, now);
    time(now.plusSeconds(86400));
    var draw = act(a, duel, "refresh");
    assertEquals("DRAW", draw.get("status"));
    assertNull(draw.get("winnerPublicId"));
    var together = act(b, coop, "refresh");
    assertEquals("COMPLETED", together.get("status"));
    assertNull(together.get("winnerPublicId"));
    time(now.plusSeconds(86400));
    assertEquals("EXPIRED", act(a, unmet, "refresh").get("status"));
    assertEquals(0, db.count("select count(*) from reward_ledger where account_id in (?,?)", a, b));
  }

  @Test
  void challengeRequestsAreIdempotentAndRemovingFriendCancelsOnlyPending() throws Exception {
    String a = owner(), b = owner();
    pref(a, "a-" + a.substring(0, 12), false);
    pref(b, "b-" + b.substring(0, 12), false);
    String friendship = connect(a, b);
    var body =
        new LinkedHashMap<String, Object>(
            Map.of(
                "friendshipId",
                friendship,
                "mode",
                "DUEL",
                "durationDays",
                2,
                "goalDays",
                1,
                "clientRequestId",
                Db.id()));
    var first = ok(a, "POST", "/api/challenges", body);
    assertEquals(id(first), id(ok(a, "POST", "/api/challenges", body)));
    body.put("goalDays", 2);
    request(a, "POST", "/api/challenges", body).andExpect(status().isConflict());
    String active = id(challenge(a, friendship, "COOPERATIVE", 2, 1));
    act(b, active, "accept");
    ok(a, "DELETE", "/api/friends/" + friendship, null);
    assertEquals("CANCELLED", ok(a, "GET", "/api/challenges/" + id(first), null).get("status"));
    assertEquals("ACTIVE", ok(a, "GET", "/api/challenges/" + active, null).get("status"));
    request(
            a,
            "POST",
            "/api/challenges",
            Map.of(
                "friendshipId",
                friendship,
                "mode",
                "DUEL",
                "durationDays",
                1,
                "goalDays",
                1,
                "clientRequestId",
                Db.id()))
        .andExpect(status().isConflict());
    act(b, active, "cancel");
    assertEquals("CANCELLED", ok(a, "GET", "/api/challenges/" + active, null).get("status"));
  }

  @Test
  void limitsAndStrictIntegerBodiesAreEnforcedWithoutCreatingExtraRecords() throws Exception {
    String a = owner(), b = owner();
    pref(a, "a-" + a.substring(0, 12), false);
    pref(b, "b-" + b.substring(0, 12), false);
    String friendship = connect(a, b);
    for (int i = 0; i < 10; i++) invite(a);
    request(a, "POST", "/api/friends/invites", Map.of("expiresInDays", 1))
        .andExpect(status().isTooManyRequests());
    for (Object bad : List.of(0, 8, 1.2, "1", 2147483648L, Long.MAX_VALUE))
      request(b, "POST", "/api/friends/invites", Map.of("expiresInDays", bad))
          .andExpect(status().isBadRequest());
    for (String field : List.of("durationDays", "goalDays"))
      for (Object bad : List.of(-1, 0, 15, 2.5, "2", 2147483648L, Long.MAX_VALUE)) {
        Map<String, Object> invalid =
            new LinkedHashMap<>(
                Map.of(
                    "friendshipId",
                    friendship,
                    "mode",
                    "DUEL",
                    "durationDays",
                    2,
                    "goalDays",
                    1,
                    "clientRequestId",
                    Db.id()));
        invalid.put(field, bad);
        request(b, "POST", "/api/challenges", invalid).andExpect(status().isBadRequest());
      }
    assertEquals(0, db.count("select count(*) from study_challenges where creator_id=?", b));
    for (int i = 0; i < 10; i++) challenge(a, friendship, "DUEL", 1, 1);
    request(
            a,
            "POST",
            "/api/challenges",
            Map.of(
                "friendshipId",
                friendship,
                "mode",
                "DUEL",
                "durationDays",
                1,
                "goalDays",
                1,
                "clientRequestId",
                Db.id()))
        .andExpect(status().isTooManyRequests());
    request(
            b,
            "POST",
            "/api/challenges",
            Map.of(
                "friendshipId",
                friendship,
                "mode",
                "DUEL",
                "durationDays",
                1,
                "goalDays",
                2,
                "clientRequestId",
                Db.id()))
        .andExpect(status().isBadRequest());
    request(
            b,
            "POST",
            "/api/challenges",
            Map.of(
                "friendshipId",
                friendship,
                "mode",
                "DUEL",
                "durationDays",
                1,
                "goalDays",
                1,
                "clientRequestId",
                Db.id(),
                "winnerId",
                b))
        .andExpect(status().isBadRequest());
    assertEquals(10, db.count("select count(*) from study_challenges where creator_id=?", a));
  }

  @Test
  void exportContainsOwnNewRecordsWithoutInviteSecretsOrForeignActivity() throws Exception {
    String a = owner(), b = owner(), c = owner();
    pref(a, "a-" + a.substring(0, 12), false);
    pref(b, "b-" + b.substring(0, 12), false);
    String friendship = connect(a, b);
    var extra = invite(a);
    String id = id(challenge(a, friendship, "DUEL", 1, 1));
    act(b, id, "accept");
    time(now.plusSeconds(1));
    activity(a, now);
    activity(b, now);
    act(a, id, "refresh");
    var own = ok(a, "GET", "/api/export", null);
    assertEquals(1, list(own.get("gamificationPreferences")).size());
    assertEquals(1, list(own.get("friendships")).size());
    assertEquals(1, list(own.get("studyChallenges")).size());
    assertEquals(1, list(own.get("challengeStudyDays")).size());
    String social =
        db.stringify(
            List.of(
                own.get("friendInvites"),
                own.get("friendships"),
                own.get("studyChallenges"),
                own.get("challengeStudyDays")));
    assertFalse(social.contains(extra.get("token").toString()));
    assertFalse(social.contains("tokenHash"));
    assertFalse(social.contains(b));
    var foreign = ok(c, "GET", "/api/export", null);
    assertTrue(list(foreign.get("studyChallenges")).isEmpty());
    assertTrue(list(foreign.get("friendInvites")).isEmpty());
    db.update("delete from aptitude_attempts where account_id=?", a);
    db.update("delete from accounts where id=?", a);
    assertEquals(0, db.count("select count(*) from friendships where id=?", friendship));
    assertEquals(0, db.count("select count(*) from study_challenges where id=?", id));
    assertEquals(0, db.count("select count(*) from challenge_study_days where challenge_id=?", id));
  }

  @Test
  void pendingExpiryAndDeclineHaveNoAutomaticGetWrites() throws Exception {
    String a = owner(), b = owner();
    pref(a, "a-" + a.substring(0, 12), false);
    pref(b, "b-" + b.substring(0, 12), false);
    String friendship = connect(a, b);
    String declined = id(challenge(a, friendship, "DUEL", 1, 1));
    act(b, declined, "decline");
    assertEquals("DECLINED", ok(a, "GET", "/api/challenges/" + declined, null).get("status"));
    String expired = id(challenge(a, friendship, "DUEL", 1, 1));
    time(now.plusSeconds(86400L * 7));
    assertEquals("EXPIRED", ok(a, "GET", "/api/challenges/" + expired, null).get("status"));
    assertEquals(
        "PENDING", db.one("select status from study_challenges where id=?", expired).get("status"));
    request(b, "POST", "/api/challenges/" + expired + "/accept", Map.of())
        .andExpect(status().isConflict());
    assertEquals(true, act(a, expired, "refresh").get("settled"));
  }

  @Test
  void v21MigrationPreservesExistingCoinsWithoutOptingAnyoneIn() throws Exception {
    String url =
        "jdbc:h2:mem:game-upgrade-"
            + Db.id()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("21").load().migrate();
    try (var c = java.sql.DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      String id = Db.id();
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('"
              + id
              + "','game-migration@example.test','PRESERVED_HASH','Preserved','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " reward_ledger(id,account_id,rule_id,reward_date,amount,source_activity_at,awarded_at)"
              + " values('"
              + Db.id()
              + "','"
              + id
              + "','STUDY_DAY_V1',DATE '2026-11-01',5,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
      var migration = Flyway.configure().dataSource(url, "sa", "").load();
      migration.migrate();
      assertTrue(migration.validateWithResult().validationSuccessful);
      assertEquals(0, migration.migrate().migrationsExecuted);
      try (var r =
          s.executeQuery("select amount from reward_ledger where account_id='" + id + "'")) {
        assertTrue(r.next());
        assertEquals(5, r.getInt(1));
      }
      try (var r = s.executeQuery("select count(*) from gamification_preferences")) {
        assertTrue(r.next());
        assertEquals(0, r.getInt(1));
      }
    }
  }
}
