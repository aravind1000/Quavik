package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.*;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:aptitude-practice-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
@Import(AptitudePracticeIntegrationTest.TimeConfig.class)
class AptitudePracticeIntegrationTest {
  @TestConfiguration
  static class TimeConfig {
    @Bean
    @Primary
    MutableClock practiceClock() {
      return new MutableClock();
    }
  }

  static class MutableClock extends Clock {
    private volatile Instant value = Instant.parse("2026-11-13T00:00:00Z");

    public ZoneId getZone() {
      return ZoneOffset.UTC;
    }

    public Clock withZone(ZoneId zone) {
      return Clock.fixed(value, zone);
    }

    public Instant instant() {
      return value;
    }

    void advance(long seconds) {
      value = value.plusSeconds(seconds);
    }
  }

  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired AptitudePracticeService practice;
  @Autowired AptitudeAuthoringService authoring;
  @Autowired MutableClock clock;
  @Autowired PlatformTransactionManager transactions;
  String owner, other, ip;
  List<String> custom = new ArrayList<>();

  @BeforeEach
  void setup() {
    clock.value = Instant.parse("2026-11-13T00:00:00Z");
    owner = account();
    other = account();
    ip = "aptitude-practice-" + UUID.randomUUID();
    custom.clear();
  }

  @AfterEach
  void archiveFixtures() {
    for (String id : custom)
      db.update("update aptitude_questions set publication='ARCHIVED' where id=?", id);
  }

  @Test
  void catalogueUsesRealPublishedPoolsAndNeverExposesKeys() throws Exception {
    var catalogue =
        object(mvc.perform(req(get("/api/aptitude/catalogue"))).andExpect(status().isOk()));
    assertEquals("SERVER_KNOWLEDGE_CHECK", catalogue.get("provenance"));
    var tracks = maps(catalogue.get("tracks"));
    assertEquals(3, tracks.size());
    for (var track : tracks) {
      assertEquals(24, num(track, "questionCount"));
      assertNull(track.get("completedCount"));
      var topics = maps(track.get("topics"));
      assertEquals(3, topics.size());
      for (var topic : topics) {
        assertEquals(8, num(topic, "questionCount"));
        assertFalse(topic.get("resourceMarkdown").toString().isBlank());
        var sets = maps(topic.get("sets"));
        assertEquals(6, sets.size());
        assertEquals(4, sets.stream().filter(s -> s.get("mode").equals("PRACTICE")).count());
        assertEquals(2, sets.stream().filter(s -> s.get("mode").equals("MOCK")).count());
        for (var set : sets) {
          assertNull(set.get("progress"));
          assertEquals(num(set, "questionCount"), ((List<?>) set.get("questionIds")).size());
        }
      }
    }
    var set =
        object(
            mvc.perform(req(get("/api/aptitude/sets/" + setId("MOCK"))))
                .andExpect(status().isOk()));
    for (var q : maps(set.get("questions"))) {
      assertFalse(q.containsKey("answer"));
      assertFalse(q.containsKey("explanation"));
      assertEquals(q.get("id"), q.get("questionId"));
      assertEquals(4, ((List<?>) q.get("options")).size());
    }
    mvc.perform(req(get("/api/aptitude/catalogue").param("section", "UNKNOWN")))
        .andExpect(status().isBadRequest());
  }

  @Test
  void authenticationCsrfAndStrictOptionValidationProtectEveryMutation() throws Exception {
    mvc.perform(
            req(post("/api/aptitude/sessions"))
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    db.stringify(
                        Map.of("setId", setId("PRACTICE"), "clientRequestId", requestId()))))
        .andExpect(status().isUnauthorized());
    mvc.perform(
            as(post("/api/aptitude/sessions"), owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    db.stringify(
                        Map.of("setId", setId("PRACTICE"), "clientRequestId", requestId()))))
        .andExpect(status().isForbidden());
    var s = start("PRACTICE");
    String id = s.get("id").toString(), qid = firstQuestion(s);
    mvc.perform(
            as(put("/api/aptitude/sessions/" + id + "/answers/" + qid), owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"selected\":0}"))
        .andExpect(status().isForbidden());
    for (String json :
        List.of(
            "{\"selected\":1.5}",
            "{\"selected\":1e0}",
            "{\"selected\":4}",
            "{\"selected\":-1}",
            "{\"selected\":\"0\"}",
            "{}",
            "{\"selected\":0,\"correct\":true}"))
      mvc.perform(
              as(put("/api/aptitude/sessions/" + id + "/answers/" + qid), owner)
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(json))
          .andExpect(status().isBadRequest());
    var saved =
        object(
            mvc.perform(
                    json(
                        put("/api/aptitude/sessions/" + id + "/answers/" + qid),
                        owner,
                        Map.of("selected", 0)))
                .andExpect(status().isOk()));
    assertEquals(0, num(maps(saved.get("questions")).getFirst(), "selected"));
    var clear = new HashMap<String, Object>();
    clear.put("selected", null);
    practice.answer(owner, id, qid, null);
    assertNull(maps(practice.session(owner, id).get("questions")).getFirst().get("selected"));
  }

  @Test
  void practiceGradesGenuineFrozenKeysLocksCheckedAnswersAndReplaysWithoutDuplicateAttempts()
      throws Exception {
    var s = start("PRACTICE");
    String id = s.get("id").toString(), qid = firstQuestion(s);
    int answer = answerKey(s, qid);
    practice.answer(owner, id, qid, (answer + 1) % 4);
    var checked =
        object(
            mvc.perform(
                    json(
                        post("/api/aptitude/sessions/" + id + "/check"),
                        owner,
                        Map.of("questionId", qid)))
                .andExpect(status().isOk()));
    var feedback = maps(checked.get("questions")).getFirst().get("feedback");
    assertFalse((Boolean) ((Map<?, ?>) feedback).get("correct"));
    assertEquals(answer, ((Number) ((Map<?, ?>) feedback).get("answer")).intValue());
    assertFalse(maps(checked.get("questions")).get(1).containsKey("feedback"));
    practice.check(owner, id, qid);
    assertEquals(1, attemptCount());
    assertStatus(409, () -> practice.answer(owner, id, qid, answer));
    var submitted = practice.action(owner, id, "submit");
    assertEquals("COMPLETED", submitted.get("status"));
    assertEquals(1, num(cast(submitted.get("result")), "unanswered"));
    assertEquals(0, num(cast(submitted.get("result")), "correct"));
    assertEquals(false, submitted.get("verifiedCoding"));
    assertEquals("SERVER_KNOWLEDGE_CHECK", submitted.get("provenance"));
    practice.action(owner, id, "submit");
    assertEquals(1, attemptCount());
    assertEquals(
        0,
        db.count("select count(*) from progress where account_id=? and status='VERIFIED'", owner));
    var summary = practice.set(owner, s.get("setId").toString());
    assertEquals(0, num(cast(summary.get("progress")), "bestCorrect"));
  }

  @Test
  void mockKeepsAllFeedbackPrivateUntilAnIdempotentSubmission() throws Exception {
    var s = start("MOCK");
    String id = s.get("id").toString();
    var questions = maps(s.get("questions"));
    for (int i = 0; i < questions.size(); i++) {
      String qid = questions.get(i).get("id").toString();
      practice.answer(owner, id, qid, i == 0 ? answerKey(s, qid) : (answerKey(s, qid) + 1) % 4);
    }
    mvc.perform(
            json(
                post("/api/aptitude/sessions/" + id + "/check"),
                owner,
                Map.of("questionId", firstQuestion(s))))
        .andExpect(status().isConflict());
    var before =
        object(
            mvc.perform(as(get("/api/aptitude/sessions/" + id), owner)).andExpect(status().isOk()));
    for (var q : maps(before.get("questions"))) {
      assertFalse(q.containsKey("feedback"));
      assertFalse(q.containsKey("answer"));
      assertFalse(q.containsKey("explanation"));
    }
    assertNull(before.get("result"));
    assertEquals(0, attemptCount());
    var result =
        object(
            mvc.perform(json(post("/api/aptitude/sessions/" + id + "/submit"), owner, Map.of()))
                .andExpect(status().isOk()));
    assertEquals(1, num(cast(result.get("result")), "correct"));
    assertEquals(questions.size(), attemptCount());
    for (var q : maps(result.get("questions"))) assertTrue(q.containsKey("feedback"));
    practice.action(owner, id, "submit");
    assertEquals(questions.size(), attemptCount());
  }

  @Test
  void serverClockPauseResumeExpiryAndReadOnlyGetPreserveSavedAnswers() throws Exception {
    var s = start("MOCK");
    String id = s.get("id").toString();
    clock.advance(35);
    var paused = practice.action(owner, id, "pause");
    assertEquals(35, num(paused, "elapsedSeconds"));
    clock.advance(500);
    assertEquals(35, num(practice.session(owner, id), "elapsedSeconds"));
    assertStatus(409, () -> practice.answer(owner, id, firstQuestion(s), 0));
    practice.action(owner, id, "pause");
    practice.action(owner, id, "resume");
    clock.advance(10);
    assertEquals(45, num(practice.session(owner, id), "elapsedSeconds"));
    clock.advance(num(s, "durationSeconds") + 5);
    var expired = practice.session(owner, id);
    assertEquals(true, expired.get("timedOut"));
    assertEquals(0, num(expired, "remainingSeconds"));
    assertEquals(num(s, "durationSeconds"), num(expired, "elapsedSeconds"));
    assertEquals("ACTIVE", expired.get("status"));
    assertEquals(0, attemptCount());
    assertStatus(409, () -> practice.answer(owner, id, firstQuestion(s), 0));
    practice.action(owner, id, "pause");
    assertStatus(409, () -> practice.action(owner, id, "resume"));
    var done = practice.action(owner, id, "submit");
    assertEquals("COMPLETED", done.get("status"));
    assertEquals(
        num(cast(done.get("result")), "total"), num(cast(done.get("result")), "unanswered"));
    assertEquals(0, attemptCount());
  }

  @Test
  void twoOwnersCannotReadChangeGradeOrRetakeEachOthersPrivateSessions() throws Exception {
    var s = start("PRACTICE");
    String id = s.get("id").toString(), qid = firstQuestion(s);
    mvc.perform(as(get("/api/aptitude/sessions/" + id), other)).andExpect(status().isNotFound());
    mvc.perform(
            json(
                put("/api/aptitude/sessions/" + id + "/answers/" + qid),
                other,
                Map.of("selected", 0)))
        .andExpect(status().isNotFound());
    for (String action : List.of("pause", "resume", "submit"))
      mvc.perform(json(post("/api/aptitude/sessions/" + id + "/" + action), other, Map.of()))
          .andExpect(status().isNotFound());
    mvc.perform(
            json(post("/api/aptitude/sessions/" + id + "/check"), other, Map.of("questionId", qid)))
        .andExpect(status().isNotFound());
    mvc.perform(
            json(
                post("/api/aptitude/sessions/" + id + "/retake"),
                other,
                Map.of("clientRequestId", requestId())))
        .andExpect(status().isNotFound());
    assertEquals(0, num(practice.sessions(other, "", 0), "total"));
    assertEquals(1, num(practice.sessions(owner, "", 0), "total"));
  }

  @Test
  void concurrentStartRequestAndSubmitClaimsAreIdempotent() throws Exception {
    String set = setId("MOCK"), request = requestId();
    var started = concurrently(6, () -> practice.start(owner, set, request, null));
    assertEquals(1, started.stream().map(s -> s.get("id")).distinct().count());
    assertEquals(
        1, db.count("select count(*) from aptitude_practice_sessions where account_id=?", owner));
    var s = started.getFirst();
    String id = s.get("id").toString();
    practice.answer(owner, id, firstQuestion(s), answerKey(s, firstQuestion(s)));
    var completed = concurrently(4, () -> practice.action(owner, id, "submit"));
    assertTrue(completed.stream().allMatch(row -> row.get("status").equals("COMPLETED")));
    assertEquals(1, attemptCount());
    assertStatus(409, () -> practice.start(owner, setId("PRACTICE"), request, null));
  }

  @Test
  void publishedEditsCreateNewSetEditionsButKeepOldSessionsAndGradesImmutable() throws Exception {
    String qid = customQuestion();
    String set = customSet(qid);
    var old = practice.start(owner, set, requestId(), null);
    String oldId = old.get("id").toString();
    var raw = authoring.raw(qid);
    raw.put("answer", 1);
    raw.put("title", "Reviewed second edition");
    authoring.edit(owner, qid, raw);
    authoring.publish(owner, qid, 2);
    var current = practice.start(owner, set, requestId(), null);
    assertEquals(2, num(current, "setVersion"));
    assertEquals(
        1, num(maps(practice.session(owner, oldId).get("questions")).getFirst(), "version"));
    assertEquals(2, num(maps(current.get("questions")).getFirst(), "version"));
    practice.answer(owner, oldId, qid, 0);
    assertTrue(
        (Boolean)
            cast(maps(practice.check(owner, oldId, qid).get("questions"))
                    .getFirst()
                    .get("feedback"))
                .get("correct"));
    assertEquals(0, topicCompleted(qid));
    practice.answer(owner, current.get("id").toString(), qid, 1);
    practice.check(owner, current.get("id").toString(), qid);
    assertEquals(1, topicCompleted(qid));
    authoring.archive(owner, qid, 2);
    assertStatus(404, () -> practice.set(owner, set));
    assertEquals(
        1, num(maps(practice.session(owner, oldId).get("questions")).getFirst(), "version"));
  }

  @Test
  void currentVersionCorrectProgressIsDistinctAndRetakesPreservePriorEvidence() throws Exception {
    String qid = customQuestion(), set = customSet(qid);
    var initial = practice.start(owner, set, requestId(), null);
    String id = initial.get("id").toString();
    assertStatus(409, () -> practice.retake(owner, id, requestId()));
    practice.answer(owner, id, qid, 0);
    practice.check(owner, id, qid);
    practice.action(owner, id, "submit");
    String request = requestId();
    var again = practice.retake(owner, id, request);
    assertNotEquals(id, again.get("id"));
    assertEquals(id, again.get("retakeOf"));
    assertEquals(again.get("id"), practice.retake(owner, id, request).get("id"));
    practice.answer(owner, again.get("id").toString(), qid, 0);
    practice.check(owner, again.get("id").toString(), qid);
    practice.action(owner, again.get("id").toString(), "submit");
    assertEquals(2, attemptCount());
    assertEquals(1, topicCompleted(qid));
    assertEquals("COMPLETED", practice.session(owner, id).get("status"));
  }

  @Test
  void activeAndDailySessionBudgetsCannotBeBypassedWithRequestIds() throws Exception {
    String set = setId("PRACTICE");
    var sessions = new ArrayList<Map<String, Object>>();
    for (int i = 0; i < 5; i++) sessions.add(practice.start(owner, set, requestId(), null));
    assertStatus(429, () -> practice.start(owner, set, requestId(), null));
    var one = sessions.getFirst();
    practice.action(owner, one.get("id").toString(), "submit");
    practice.start(owner, set, requestId(), null);
    for (var row :
        db.rows(
            "select id from aptitude_practice_sessions where account_id=? and status<>'COMPLETED'",
            owner)) practice.action(owner, row.get("id").toString(), "submit");
    for (int i = 6; i < 30; i++) {
      var s = practice.start(owner, set, requestId(), null);
      practice.action(owner, s.get("id").toString(), "submit");
    }
    assertStatus(429, () -> practice.start(owner, set, requestId(), null));
    assertEquals(
        30, db.count("select count(*) from aptitude_practice_sessions where account_id=?", owner));
    String replay =
        db.one(
                "select client_request_id from aptitude_practice_sessions where account_id=? limit"
                    + " 1",
                owner)
            .get("clientRequestId")
            .toString();
    assertNotNull(practice.start(owner, set, replay, null).get("id"));
  }

  @Test
  void quotaFailureRollsBackPartialMockGradesAndKeepsAnswersForRetry() throws Exception {
    var s = start("PRACTICE");
    String id = s.get("id").toString();
    for (var q : maps(s.get("questions"))) practice.answer(owner, id, q.get("id").toString(), 0);
    String qid = firstQuestion(s);
    int version = num(maps(s.get("questions")).getFirst(), "version");
    for (int i = 0; i < 299; i++)
      db.update(
          "insert into"
              + " aptitude_attempts(id,account_id,question_id,question_version,selected_option,correct,attempted_at)"
              + " values(?,?,?,?,0,false,?)",
          Db.id(),
          owner,
          qid,
          version,
          OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC));
    assertStatus(429, () -> practice.action(owner, id, "submit"));
    assertEquals(299, attemptCount());
    assertEquals("ACTIVE", practice.session(owner, id).get("status"));
    assertEquals(0, num(practice.session(owner, id), "checkedCount"));
    assertEquals(2, num(practice.session(owner, id), "answeredCount"));
    db.update("delete from aptitude_attempts where account_id=?", owner);
    practice.action(owner, id, "submit");
    assertEquals(2, attemptCount());
  }

  @Test
  void repeatedManifestImportPreservesSetVersionsAndLearnerProgress() throws Exception {
    var s = start("PRACTICE");
    String qid = firstQuestion(s);
    practice.answer(owner, s.get("id").toString(), qid, answerKey(s, qid));
    practice.check(owner, s.get("id").toString(), qid);
    int versions = db.count("select count(*) from aptitude_practice_set_versions");
    practice.run();
    practice.run();
    assertEquals(versions, db.count("select count(*) from aptitude_practice_set_versions"));
    assertEquals(1, attemptCount());
    assertEquals(1, num(practice.session(owner, s.get("id").toString()), "checkedCount"));
  }

  @Test
  void sessionWritesDoNotAcquireLocksOnSharedImmutableSetMetadata() throws Exception {
    var s = start("PRACTICE");
    var acquired = new CountDownLatch(1);
    var release = new CountDownLatch(1);
    var executor = Executors.newFixedThreadPool(2);
    try {
      var metadataLock =
          executor.submit(
              () ->
                  new TransactionTemplate(transactions)
                      .executeWithoutResult(
                          tx -> {
                            db.one(
                                "select set_id from aptitude_practice_set_versions where set_id=?"
                                    + " and version=? for update",
                                s.get("setId"),
                                s.get("setVersion"));
                            acquired.countDown();
                            try {
                              assertTrue(release.await(15, TimeUnit.SECONDS));
                            } catch (InterruptedException e) {
                              Thread.currentThread().interrupt();
                              throw new IllegalStateException(e);
                            }
                          }));
      assertTrue(acquired.await(10, TimeUnit.SECONDS));
      var paused = executor.submit(() -> practice.action(owner, s.get("id").toString(), "pause"));
      assertEquals("PAUSED", paused.get(5, TimeUnit.SECONDS).get("status"));
      release.countDown();
      metadataLock.get(10, TimeUnit.SECONDS);
    } finally {
      release.countDown();
      executor.shutdownNow();
      assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
    }
  }

  @Test
  void learningDataExportIncludesOnlyTheOwnersSavedSessionsAndAnswerEvidence() throws Exception {
    var own = start("PRACTICE");
    String ownId = own.get("id").toString(), qid = firstQuestion(own);
    practice.answer(owner, ownId, qid, answerKey(own, qid));
    practice.check(owner, ownId, qid);
    var foreign = practice.start(other, setId("MOCK"), requestId(), null);
    practice.answer(other, foreign.get("id").toString(), firstQuestion(foreign), 0);
    var exported = object(mvc.perform(as(get("/api/export"), owner)).andExpect(status().isOk()));
    var sessions = maps(exported.get("aptitudePracticeSessions"));
    assertEquals(1, sessions.size());
    assertEquals(ownId, sessions.getFirst().get("id"));
    var items = maps(exported.get("aptitudePracticeSessionItems"));
    assertEquals(2, items.size());
    assertTrue(items.stream().allMatch(row -> row.get("sessionId").equals(ownId)));
    assertEquals(
        true,
        items.stream()
            .filter(row -> row.get("questionId").equals(qid))
            .findFirst()
            .orElseThrow()
            .get("correct"));
    assertFalse(db.stringify(exported).contains(foreign.get("id").toString()));
    assertFalse(
        items.stream()
            .anyMatch(row -> row.containsKey("answer") || row.containsKey("explanation")));
  }

  @Test
  void archivedAuthoredQuestionsSurviveRestartImportsWithoutBreakingHistoricalSessions()
      throws Exception {
    var original = start("PRACTICE");
    String qid = firstQuestion(original),
        set = original.get("setId").toString(),
        id = original.get("id").toString();
    int version = num(authoring.raw(qid), "version");
    try {
      authoring.archive(owner, qid, version);
      practice.run();
      practice.run();
      assertStatus(404, () -> practice.set(owner, set));
      assertEquals(original.get("setVersion"), practice.session(owner, id).get("setVersion"));
      practice.answer(owner, id, qid, answerKey(original, qid));
      assertEquals(
          true,
          cast(maps(practice.check(owner, id, qid).get("questions")).getFirst().get("feedback"))
              .get("correct"));
    } finally {
      authoring.publish(owner, qid, version);
    }
  }

  @Test
  void sectionMovesCreateTruthfulFallbacksAndPreserveOriginalSessionContext() throws Exception {
    String qid = customQuestion(), set = customSet(qid);
    var old = practice.start(owner, set, requestId(), null);
    var updated = authoring.raw(qid);
    updated.put("section", "QUANTITATIVE");
    updated.put("topic", "Explicit quantities");
    authoring.edit(owner, qid, updated);
    authoring.publish(owner, qid, 2);
    practice.run();
    var live = practice.set(owner, set);
    assertEquals("QUANTITATIVE", live.get("section"));
    assertEquals(2, num(live, "version"));
    assertEquals("LOGICAL", practice.session(owner, old.get("id").toString()).get("section"));
    assertEquals(
        "LOGICAL",
        maps(practice.session(owner, old.get("id").toString()).get("questions"))
            .getFirst()
            .get("section"));
    assertEquals("QUANTITATIVE", maps(live.get("questions")).getFirst().get("section"));
    var moved =
        maps(practice.catalogue(owner, "QUANTITATIVE").get("topics")).stream()
            .filter(t -> t.get("id").equals(live.get("topicId")))
            .findFirst()
            .orElseThrow();
    assertEquals(1, num(moved, "questionCount"));
  }

  @Test
  void concurrentPublicationsShareOneAdditionalTopicWithoutLosingEitherQuestion() throws Exception {
    String topic = "Concurrent fixture " + UUID.randomUUID();
    var drafts = List.of(customDraft(topic), customDraft(topic), customDraft(topic));
    var position = new java.util.concurrent.atomic.AtomicInteger();
    var results =
        concurrently(3, () -> authoring.publish(owner, drafts.get(position.getAndIncrement()), 1));
    assertEquals(3, results.size());
    assertEquals(1, db.count("select count(*) from aptitude_practice_topics where title=?", topic));
    var topicRow =
        maps(practice.catalogue(owner, "LOGICAL").get("topics")).stream()
            .filter(row -> row.get("title").equals(topic))
            .findFirst()
            .orElseThrow();
    assertEquals(3, num(topicRow, "questionCount"));
    assertEquals(3, maps(topicRow.get("sets")).size());
    for (String id : drafts) assertEquals("PUBLISHED", authoring.raw(id).get("publication"));
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Practice QA','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        Db.now());
    return id;
  }

  String requestId() {
    return UUID.randomUUID().toString();
  }

  String setId(String mode) {
    return db.one(
            "select s.id from aptitude_practice_sets s join aptitude_practice_topics t on"
                + " t.id=s.topic_id join aptitude_practice_set_versions v on v.set_id=s.id and"
                + " v.version=s.current_version where t.source_kind='AUTHORED' and v.mode=? order"
                + " by t.sort_order,s.sort_order,s.id limit 1",
            mode)
        .get("id")
        .toString();
  }

  Map<String, Object> start(String mode) throws Exception {
    return object(
        mvc.perform(
                json(
                    post("/api/aptitude/sessions"),
                    owner,
                    Map.of("setId", setId(mode), "clientRequestId", requestId())))
            .andExpect(status().isOk()));
  }

  String firstQuestion(Map<String, Object> s) {
    return maps(s.get("questions")).getFirst().get("id").toString();
  }

  int answerKey(Map<String, Object> s, String qid) {
    var q =
        maps(s.get("questions")).stream()
            .filter(row -> row.get("id").equals(qid))
            .findFirst()
            .orElseThrow();
    return num(
        db.one(
            "select answer_index as answer from aptitude_question_versions where question_id=? and"
                + " version=?",
            qid,
            q.get("version")),
        "answer");
  }

  int attemptCount() {
    return db.count("select count(*) from aptitude_attempts where account_id=?", owner);
  }

  String customQuestion() {
    String id = customDraft("Owned fixture reasoning");
    authoring.publish(owner, id, 1);
    return id;
  }

  String customDraft(String topic) {
    String id = "aptitude-aaa-fixture-" + UUID.randomUUID();
    custom.add(id);
    authoring.create(
        owner,
        new LinkedHashMap<>(
            Map.ofEntries(
                Map.entry("id", id),
                Map.entry("title", "An additional original question"),
                Map.entry("section", "LOGICAL"),
                Map.entry("topic", topic),
                Map.entry("sortOrder", 0),
                Map.entry("difficulty", "Easy"),
                Map.entry("minutes", 2),
                Map.entry(
                    "prompt",
                    "The original fixture explicitly states that option one follows. Which option"
                        + " is consistent?"),
                Map.entry(
                    "options",
                    List.of("Stated result", "Different result", "Unrelated result", "No result")),
                Map.entry("answer", 0),
                Map.entry(
                    "explanation", "The stated result is the original reviewed fixture answer."),
                Map.entry("reviewed", true))));
    return id;
  }

  String customSet(String qid) {
    return db.one(
            "select s.id from aptitude_practice_sets s join aptitude_practice_set_questions q on"
                + " q.set_id=s.id and q.set_version=s.current_version where q.question_id=?",
            qid)
        .get("id")
        .toString();
  }

  int topicCompleted(String qid) {
    String topic =
        db.one("select topic_id from aptitude_practice_sets where id=?", customSet(qid))
            .get("topicId")
            .toString();
    return num(
        maps(practice.catalogue(owner, "").get("topics")).stream()
            .filter(row -> row.get("id").equals(topic))
            .findFirst()
            .orElseThrow(),
        "completedCount");
  }

  void assertStatus(int status, org.junit.jupiter.api.function.Executable work) {
    assertEquals(status, assertThrows(ResponseStatusException.class, work).getStatusCode().value());
  }

  List<Map<String, Object>> concurrently(int count, Callable<Map<String, Object>> work)
      throws Exception {
    var executor = Executors.newFixedThreadPool(count);
    try {
      var gate = new CountDownLatch(1);
      var futures = new ArrayList<Future<Map<String, Object>>>();
      for (int i = 0; i < count; i++)
        futures.add(
            executor.submit(
                () -> {
                  assertTrue(gate.await(10, TimeUnit.SECONDS));
                  return work.call();
                }));
      gate.countDown();
      var result = new ArrayList<Map<String, Object>>();
      for (var future : futures) result.add(future.get(30, TimeUnit.SECONDS));
      return result;
    } finally {
      executor.shutdownNow();
      assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
    }
  }

  MockHttpServletRequestBuilder req(MockHttpServletRequestBuilder b) {
    return b.with(
        r -> {
          r.setRemoteAddr(ip);
          return r;
        });
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder b, String who) {
    return req(b).with(user(who).roles("LEARNER"));
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder b, String who, Object body) {
    return as(b, who)
        .with(csrf())
        .contentType(MediaType.APPLICATION_JSON)
        .content(db.stringify(body));
  }

  Map<String, Object> object(ResultActions result) throws Exception {
    return db.parse(result.andReturn().getResponse().getContentAsString());
  }

  int num(Map<String, Object> row, String key) {
    return ((Number) row.get(key)).intValue();
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> cast(Object value) {
    return (Map<String, Object>) value;
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> maps(Object value) {
    return (List<Map<String, Object>>) value;
  }
}
