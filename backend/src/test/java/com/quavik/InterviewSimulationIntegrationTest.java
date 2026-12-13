package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-interview-simulation-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "GEMINI_INTERVIEW_USER_DAILY_REQUESTS=20",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_REQUESTS=200",
      "GEMINI_INTERVIEW_USER_DAILY_TOKEN_BUDGET=1000000",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_TOKEN_BUDGET=10000000"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class InterviewSimulationIntegrationTest {
  // Retain historical state/data regressions without re-enabling this retired API in production.
  @MockitoBean RetiredFeatureRoutes historicalRouteGate;
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @MockitoBean InterviewProvider provider;
  @MockitoBean Clock clock;
  static AtomicInteger dates = new AtomicInteger();
  Instant now;
  String ip;

  @BeforeEach
  void setup() {
    now = Instant.parse("2027-06-01T12:00:00Z").plus(Duration.ofDays(dates.incrementAndGet()));
    when(clock.instant()).thenAnswer(i -> now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(i -> Clock.fixed(now, i.getArgument(0)));
    when(provider.configured()).thenReturn(true);
    when(provider.model()).thenReturn("test-provider");
    when(provider.assess(any()))
        .thenReturn(
            new InterviewProvider.Assessment(
                "Practice suggestions only",
                List.of(),
                List.of(),
                List.of("Explain a boundary"),
                "THIS MUST NOT REPLACE A FROZEN TASK",
                List.of("Reflection"),
                "Illustrative only"));
    when(provider.reviewRound(any())).thenAnswer(i -> assessment(i.getArgument(0)));
    ip = "simulation-" + Db.id();
  }

  InterviewProvider.RoundAssessment assessment(InterviewProvider.RoundInput input) {
    return new InterviewProvider.RoundAssessment(
        "The supplied practice evidence addresses these skills; code was not executed.",
        input.criteria().stream()
            .map(
                c ->
                    new InterviewProvider.CriterionEvidence(
                        c.id(),
                        c.required() ? "DEMONSTRATED" : "NOT_OBSERVED",
                        "A specific learner explanation is supplied; no test correctness is"
                            + " claimed.",
                        c.required()
                            ? List.of(
                                ((Number) input.answers().getFirst().get("position")).intValue())
                            : List.<Integer>of()))
            .toList());
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Simulation learner','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        Db.now());
    return id;
  }

  MockHttpServletRequestBuilder own(MockHttpServletRequestBuilder r, String owner) {
    return r.with(SecurityMockMvcRequestPostProcessors.user(owner).roles("LEARNER"))
        .with(
            req -> {
              req.setRemoteAddr(ip);
              return req;
            });
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder r, Object body) {
    return r.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(body));
  }

  Map<String, Object> result(ResultActions a) throws Exception {
    return db.parse(a.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> create(String owner, String mode) throws Exception {
    return result(
        mvc.perform(
                json(
                    own(post("/api/interviews/sessions"), owner),
                    Map.of(
                        "format",
                        "SIMULATION",
                        "title",
                        "Original practice simulation",
                        "track",
                        "MIXED",
                        "mode",
                        mode,
                        "maxTurns",
                        6,
                        "aiConsent",
                        mode.equals("AI"),
                        "cameraTelemetryConsent",
                        false)))
            .andExpect(status().isOk()));
  }

  String path(Map<String, Object> s) {
    return "/api/interviews/sessions/" + s.get("id");
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> sim(Map<String, Object> s) {
    return (Map<String, Object>) s.get("simulation");
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> q(Map<String, Object> s) {
    return (Map<String, Object>) s.get("currentQuestion");
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> rounds(Map<String, Object> s) {
    return (List<Map<String, Object>>) sim(s).get("rounds");
  }

  Map<String, Object> startBody(Map<String, Object> s) {
    return new LinkedHashMap<>(
        Map.of(
            "expectedVersion",
            sim(s).get("editVersion"),
            "clientRequestId",
            Db.id(),
            "acknowledged",
            true,
            "warmupAnswer",
            "I would reproduce a fictional failure and inspect an explicit invariant."));
  }

  Map<String, Object> start(String a, Map<String, Object> s, int n) throws Exception {
    return result(
        mvc.perform(json(own(post(path(s) + "/rounds/" + n + "/start"), a), startBody(s)))
            .andExpect(status().isOk()));
  }

  Map<String, Object> answer(String a, Map<String, Object> s, boolean code) throws Exception {
    return result(
        mvc.perform(
                json(
                    own(post(path(s) + "/answers"), a),
                    Map.of(
                        "clientRequestId",
                        Db.id(),
                        "expectedQuestionId",
                        q(s).get("id"),
                        "expectedQuestionPosition",
                        q(s).get("position"),
                        "answer",
                        "I would explain the invariant using a concrete boundary example and a"
                            + " fictional failure sequence.",
                        "code",
                        code
                            ? "class Main { /* learner discussion; never host-executed */ }"
                            : "")))
            .andExpect(status().isOk()));
  }

  Map<String, Object> saveDiagram(String a, Map<String, Object> s, boolean populated)
      throws Exception {
    int version =
        ((Number)
                db.one(
                        "select max(version) as version from interview_workspace_versions where"
                            + " session_id=?",
                        s.get("id"))
                    .get("version"))
            .intValue();
    var board =
        Map.of(
            "version",
            1,
            "notes",
            populated ? "Private diagram explanation" : "",
            "objects",
            populated
                ? List.of(
                    Map.of(
                        "id",
                        "database",
                        "type",
                        "text",
                        "x",
                        10,
                        "y",
                        20,
                        "text",
                        "Tenant boundary and durable job state",
                        "fontSize",
                        16,
                        "color",
                        "ink"))
                : List.of());
    mvc.perform(
            json(
                own(put(path(s) + "/workspace"), a),
                Map.of("expectedVersion", version, "whiteboard", board, "files", List.of())))
        .andExpect(status().isOk());
    return result(mvc.perform(own(get(path(s)), a)).andExpect(status().isOk()));
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> self(Map<String, Object> s, int n, boolean pass) {
    var r = rounds(s).get(n - 1);
    int first = ((Number) r.get("firstQuestionPosition")).intValue();
    return ((List<Map<String, Object>>) r.get("criteria"))
        .stream()
            .map(
                c ->
                    new LinkedHashMap<String, Object>(
                        Map.of(
                            "criterionId",
                            c.get("id"),
                            "rating",
                            Boolean.TRUE.equals(c.get("required"))
                                ? (pass ? "DEMONSTRATED" : "NEEDS_WORK")
                                : "NOT_OBSERVED",
                            "evidence",
                            "I explicitly self-report this reasoning and can identify the relevant"
                                + " task; I do not claim tested correctness.",
                            "questionPositions",
                            Boolean.TRUE.equals(c.get("required"))
                                ? List.of(first, first + 1)
                                : List.of())))
            .map(c -> (Map<String, Object>) c)
            .toList();
  }

  Map<String, Object> reviewBody(Map<String, Object> s, int n, boolean pass) {
    var body = new LinkedHashMap<String, Object>();
    body.put("expectedVersion", sim(s).get("editVersion"));
    body.put("clientRequestId", Db.id());
    if (s.get("mode").equals("GUIDED")) body.put("selfReview", self(s, n, pass));
    return body;
  }

  Map<String, Object> review(String a, Map<String, Object> s, int n, boolean pass)
      throws Exception {
    return result(
        mvc.perform(
                json(own(post(path(s) + "/rounds/" + n + "/review"), a), reviewBody(s, n, pass)))
            .andExpect(status().isOk()));
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> latestReview(Map<String, Object> s, int n) {
    return (Map<String, Object>) rounds(s).get(n - 1).get("review");
  }

  Map<String, Object> answeredRound(String a, String mode, boolean artifacts) throws Exception {
    var s = start(a, create(a, mode), 1);
    if (artifacts) s = saveDiagram(a, s, true);
    s = answer(a, s, artifacts);
    return answer(a, s, false);
  }

  @Test
  void threeAcknowledgedRoundsAndExplicitSelfReportsProduceOnlyASimulatedOffer() throws Exception {
    String a = account();
    var s = create(a, "GUIDED");
    assertEquals("INTRO", sim(s).get("phase"));
    assertNull(s.get("currentQuestion"));
    assertEquals(
        List.of("technical-one", "technical-two", "hr"),
        rounds(s).stream().map(r -> r.get("personaId")).toList());
    for (int n = 1; n <= 3; n++) {
      assertNull(s.get("currentQuestion"));
      s = start(a, s, n);
      assertEquals("ACTIVE", sim(s).get("phase"));
      assertNotNull(q(s).get("task"));
      s = saveDiagram(a, s, true);
      s = answer(a, s, true);
      s = answer(a, s, true);
      assertEquals("ROUND_REVIEW", sim(s).get("phase"));
      assertNull(s.get("currentQuestion"));
      s = review(a, s, n, true);
      assertEquals("ADVANCE", latestReview(s, n).get("decision"));
      assertEquals("SELF_REPORTED", latestReview(s, n).get("provenance"));
      if (n < 3) {
        assertEquals("INTRO", sim(s).get("phase"));
        assertEquals(n + 1, sim(s).get("currentRound"));
      }
    }
    assertEquals("COMPLETED", s.get("status"));
    assertEquals("SIMULATED_OFFER", sim(s).get("finalOutcome"));
    assertEquals("SELF_REPORTED", sim(s).get("finalProvenance"));
    assertTrue(sim(s).get("notice").toString().contains("not an employer decision"));
    assertEquals(6, s.get("turnCount"));
    verify(provider, never()).assess(any());
    verify(provider, never()).reviewRound(any());
    var export = result(mvc.perform(own(get("/api/export"), a)).andExpect(status().isOk()));
    assertEquals(3, ((List<?>) export.get("interviewRoundReviews")).size());
    assertFalse(db.stringify(export.get("interviewRoundReviews")).contains("leaseToken"));
    assertFalse(db.stringify(export.get("interviewQuestionTasks")).contains("checksJson"));
    mvc.perform(own(delete(path(s)), a).with(csrf())).andExpect(status().isOk());
    for (String table :
        List.of(
            "interview_simulations",
            "interview_rounds",
            "interview_round_criteria",
            "interview_question_tasks",
            "interview_round_reviews",
            "interview_round_evidence",
            "interview_round_evidence_positions"))
      assertEquals(
          0, db.count("select count(*) from " + table + " where session_id=?", s.get("id")));
  }

  @Test
  void introAcknowledgementCasOwnershipAndIdempotenceCannotBeBypassed() throws Exception {
    String a = account(), b = account();
    var s = create(a, "GUIDED");
    String p = path(s);
    var body = startBody(s);
    mvc.perform(own(get(p), b)).andExpect(status().isNotFound());
    mvc.perform(json(own(post(p + "/rounds/1/start"), b), body)).andExpect(status().isNotFound());
    mvc.perform(
            own(post(p + "/rounds/1/start"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(body)))
        .andExpect(status().isForbidden());
    var fractional = new LinkedHashMap<>(body);
    fractional.put("expectedVersion", 0.5);
    mvc.perform(json(own(post(p + "/rounds/1/start"), a), fractional))
        .andExpect(status().isBadRequest());
    var noAck = new LinkedHashMap<>(body);
    noAck.put("acknowledged", false);
    mvc.perform(json(own(post(p + "/rounds/1/start"), a), noAck))
        .andExpect(status().isBadRequest());
    mvc.perform(json(own(post(p + "/rounds/2/start"), a), body)).andExpect(status().isConflict());
    mvc.perform(own(post(p + "/complete"), a).with(csrf())).andExpect(status().isConflict());
    var started =
        result(
            mvc.perform(json(own(post(p + "/rounds/1/start"), a), body))
                .andExpect(status().isOk()));
    assertEquals(1, sim(started).get("editVersion"));
    mvc.perform(json(own(post(p + "/rounds/1/start"), a), body)).andExpect(status().isOk());
    var changed = new LinkedHashMap<>(body);
    changed.put("warmupAnswer", "Different acknowledgement");
    mvc.perform(json(own(post(p + "/rounds/1/start"), a), changed))
        .andExpect(status().isConflict());
    mvc.perform(json(own(post(p + "/rounds/1/review"), a), reviewBody(started, 1, true)))
        .andExpect(status().isConflict());
    assertFalse(((Map<?, ?>) q(started).get("task")).containsKey("referenceCode"));
    assertFalse(((Map<?, ?>) q(started).get("task")).containsKey("checks"));
    var foreign = result(mvc.perform(own(get("/api/export"), b)).andExpect(status().isOk()));
    assertEquals(List.of(), foreign.get("interviewSimulations"));
    assertEquals(List.of(), foreign.get("interviewRoundReviews"));
  }

  @Test
  void unsupportedSelfRatingsAndMissingCodeOrDiagramNeverAdvanceTheRound() throws Exception {
    String a = account();
    var s = answeredRound(a, "GUIDED", false);
    var body = reviewBody(s, 1, true);
    var duplicate = new ArrayList<Map<String, Object>>(self(s, 1, true));
    duplicate.set(1, duplicate.getFirst());
    body.put("selfReview", duplicate);
    mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), body))
        .andExpect(status().isBadRequest());
    assertEquals(
        0,
        db.count("select count(*) from interview_round_reviews where session_id=?", s.get("id")));
    s = review(a, s, 1, true);
    assertEquals("NOT_YET_READY", latestReview(s, 1).get("decision"));
    assertEquals("NOT_YET_READY", sim(s).get("finalOutcome"));
    String reasons = db.stringify(latestReview(s, 1).get("reasons"));
    assertTrue(reasons.contains("submitted code"));
    assertTrue(reasons.contains("saved diagram"));
    assertEquals("LOCKED", rounds(s).get(1).get("status"));
  }

  @Test
  void notYetReadyIsAnExplicitPracticeOutcomeAndDoesNotUnlockTheNextRound() throws Exception {
    String a = account();
    var s = review(a, answeredRound(a, "GUIDED", true), 1, false);
    assertEquals("COMPLETED", sim(s).get("phase"));
    assertEquals("NOT_YET_READY", sim(s).get("finalOutcome"));
    assertTrue(db.stringify(latestReview(s, 1).get("reasons")).contains("More practice evidence"));
    mvc.perform(json(own(post(path(s) + "/rounds/2/start"), a), startBody(s)))
        .andExpect(status().isConflict());
    assertEquals(2, s.get("turnCount"));
  }

  @Test
  void aiEvidenceUsesTheSharedQuotaAndCannotReplaceFrozenTasksOrTrustForgedSelfReview()
      throws Exception {
    String a = account();
    var s = start(a, create(a, "AI"), 1);
    s = saveDiagram(a, s, true);
    s = answer(a, s, true);
    assertEquals(
        InterviewSimulationContent.rounds().getFirst().tasks().get(1).id(), q(s).get("id"));
    s = answer(a, s, false);
    var forged = reviewBody(s, 1, true);
    forged.put("selfReview", self(s, 1, true));
    mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), forged))
        .andExpect(status().isBadRequest());
    var body = reviewBody(s, 1, true);
    var approved =
        result(
            mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), body))
                .andExpect(status().isOk()));
    assertEquals("AI_ADVISORY", latestReview(approved, 1).get("provenance"));
    assertEquals("ADVANCE", latestReview(approved, 1).get("decision"));
    assertEquals("INTRO", sim(approved).get("phase"));
    assertNull(approved.get("currentQuestion"));
    mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), body)).andExpect(status().isOk());
    verify(provider, times(1)).reviewRound(any());
    assertEquals(
        3,
        db.one("select requests from interview_ai_daily_usage where account_id=?", a)
            .get("requests"));
    var capture = ArgumentCaptor.forClass(InterviewProvider.RoundInput.class);
    verify(provider).reviewRound(capture.capture());
    String input = db.stringify(capture.getValue());
    assertTrue(input.contains("Private diagram explanation"));
    assertFalse(input.contains("camera"));
    assertFalse(input.contains("referenceCode"));
    assertFalse(input.contains(a));
    assertEquals(2, capture.getValue().answers().size());
  }

  @Test
  void providerFailureIsPersistedIdempotentAndOnlyExplicitSelfReviewCanRecoverIt()
      throws Exception {
    String a = account(), b = account();
    var s = answeredRound(a, "AI", true);
    doThrow(new InterviewProvider.Failure("UNAVAILABLE")).when(provider).reviewRound(any());
    var body = reviewBody(s, 1, true);
    var failed =
        result(
            mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), body))
                .andExpect(status().isServiceUnavailable()));
    var review = latestReview(failed, 1);
    assertEquals("PROVIDER_ERROR", review.get("status"));
    assertNull(review.get("decision"));
    assertNull(sim(failed).get("finalOutcome"));
    mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), body))
        .andExpect(status().isServiceUnavailable());
    verify(provider, times(1)).reviewRound(any());
    String fallback = path(s) + "/rounds/1/reviews/" + review.get("id") + "/self-review";
    var self =
        Map.of(
            "expectedVersion", sim(failed).get("editVersion"), "selfReview", self(failed, 1, true));
    mvc.perform(json(own(post(fallback), b), self)).andExpect(status().isNotFound());
    var recovered =
        result(mvc.perform(json(own(post(fallback), a), self)).andExpect(status().isOk()));
    assertEquals("GUIDED", recovered.get("mode"));
    assertEquals("SELF_REPORTED", latestReview(recovered, 1).get("provenance"));
    assertEquals("UNAVAILABLE", latestReview(recovered, 1).get("failureCode"));
    mvc.perform(json(own(post(fallback), a), self)).andExpect(status().isOk());
    assertEquals(
        3,
        db.one("select requests from interview_ai_daily_usage where account_id=?", a)
            .get("requests"));
  }

  @Test
  void roundReviewCannotInventFeedbackWhenKeyIsMissingOrDailyQuotaIsExhausted() throws Exception {
    String a = account();
    var s = answeredRound(a, "AI", true);
    when(provider.configured()).thenReturn(false);
    var failed =
        result(
            mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), reviewBody(s, 1, true)))
                .andExpect(status().isServiceUnavailable()));
    assertNull(latestReview(failed, 1).get("decision"));
    assertEquals("UNAVAILABLE", latestReview(failed, 1).get("failureCode"));
    verify(provider, never()).reviewRound(any());
    assertEquals(
        2,
        db.one("select requests from interview_ai_daily_usage where account_id=?", a)
            .get("requests"));
    when(provider.configured()).thenReturn(true);
    String other = account();
    var limited = answeredRound(other, "AI", true);
    db.update("update interview_ai_daily_usage set requests=20 where account_id=?", other);
    mvc.perform(
            json(
                own(post(path(limited) + "/rounds/1/review"), other), reviewBody(limited, 1, true)))
        .andExpect(status().isTooManyRequests());
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_round_reviews where session_id=?", limited.get("id")));
    verify(provider, never()).reviewRound(any());
  }

  @Test
  void concurrentSameReviewClaimsOnceAndExpiredResultCannotAdvanceTheRound() throws Exception {
    String a = account();
    var s = answeredRound(a, "AI", true);
    String p = path(s);
    var body = reviewBody(s, 1, true);
    CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
    doAnswer(
            i -> {
              entered.countDown();
              assertTrue(release.await(10, TimeUnit.SECONDS));
              return assessment(i.getArgument(0));
            })
        .when(provider)
        .reviewRound(any());
    var pool = Executors.newSingleThreadExecutor();
    try {
      var first =
          pool.submit(
              () ->
                  result(
                      mvc.perform(json(own(post(p + "/rounds/1/review"), a), body))
                          .andExpect(status().isServiceUnavailable())));
      assertTrue(entered.await(5, TimeUnit.SECONDS));
      mvc.perform(json(own(post(p + "/rounds/1/review"), a), body))
          .andExpect(status().isAccepted());
      mvc.perform(own(post(p + "/pause"), a).with(csrf())).andExpect(status().isConflict());
      mvc.perform(own(delete(p), a).with(csrf())).andExpect(status().isConflict());
      mvc.perform(
              json(
                  own(put(p + "/workspace"), a),
                  Map.of(
                      "expectedVersion",
                      1,
                      "whiteboard",
                      Map.of("version", 1, "notes", "", "objects", List.of()),
                      "files",
                      List.of())))
          .andExpect(status().isConflict());
      now = now.plusSeconds(95);
      var expired = result(mvc.perform(own(get(p), a)).andExpect(status().isOk()));
      assertEquals("INTERRUPTED", latestReview(expired, 1).get("status"));
      release.countDown();
      var done = first.get(10, TimeUnit.SECONDS);
      assertEquals("ROUND_REVIEW", sim(done).get("phase"));
      assertNull(latestReview(done, 1).get("decision"));
      verify(provider, times(1)).reviewRound(any());
      assertEquals(
          0, db.count("select count(*) from interview_ai_slots where lease_token is not null"));
    } finally {
      release.countDown();
      pool.shutdownNow();
    }
  }

  @Test
  void newTaskIdsUseThreeAuthoredProgressiveProbesWithoutAdvancingTheQuestion() throws Exception {
    String a = account();
    var s = start(a, create(a, "GUIDED"), 1);
    String p = path(s);
    var task = InterviewSimulationContent.rounds().getFirst().tasks().getFirst();
    for (int index = 0; index < 3; index++) {
      var body =
          Map.of(
              "clientRequestId",
              Db.id(),
              "expectedQuestionId",
              q(s).get("id"),
              "expectedQuestionPosition",
              0,
              "kind",
              "NUDGE",
              "message",
              "Ask about my current reasoning.",
              "answer",
              "I would state a monotone window invariant.",
              "code",
              "// draft context");
      var response =
          result(
              mvc.perform(json(own(post(p + "/clarifications"), a), body))
                  .andExpect(status().isOk()));
      @SuppressWarnings("unchecked")
      var events = (List<Map<String, Object>>) response.get("clarifications");
      String expectedProbe = task.probingQuestions().get(index);
      assertTrue(
          events.stream()
              .anyMatch(
                  e -> ((Map<?, ?>) e.get("response")).get("question").equals(expectedProbe)));
      assertEquals(q(s).get("id"), q(response).get("id"));
      assertEquals(0, response.get("turnCount"));
    }
    mvc.perform(
            json(
                own(post(p + "/clarifications"), a),
                Map.of(
                    "clientRequestId",
                    Db.id(),
                    "expectedQuestionId",
                    q(s).get("id"),
                    "expectedQuestionPosition",
                    0,
                    "kind",
                    "NUDGE",
                    "message",
                    "A fourth request")))
        .andExpect(status().isTooManyRequests());
    verify(provider, never()).clarify(any());
  }

  @Test
  void artifactRequirementsUseTheImmutableAnswerSnapshotRatherThanALaterDiagram() throws Exception {
    for (boolean diagramAtSubmission : List.of(true, false)) {
      String a = account();
      var s = start(a, create(a, "GUIDED"), 1);
      s = saveDiagram(a, s, diagramAtSubmission);
      s = answer(a, s, true);
      s = answer(a, s, false);
      s = saveDiagram(a, s, !diagramAtSubmission);
      s = review(a, s, 1, true);
      assertEquals(
          diagramAtSubmission ? "ADVANCE" : "NOT_YET_READY", latestReview(s, 1).get("decision"));
    }
  }

  @Test
  void aiCannotCiteOtherRoundsOrForgeAnUnsupportedPracticeDecision() throws Exception {
    String a = account();
    var s = answeredRound(a, "AI", true);
    doAnswer(
            i -> {
              InterviewProvider.RoundInput input = i.getArgument(0);
              return new InterviewProvider.RoundAssessment(
                  "Unsupported citations must fail validation",
                  input.criteria().stream()
                      .map(
                          c ->
                              new InterviewProvider.CriterionEvidence(
                                  c.id(),
                                  "DEMONSTRATED",
                                  "This refers to an unsubmitted later round.",
                                  List.of(5)))
                      .toList());
            })
        .when(provider)
        .reviewRound(any());
    var response =
        result(
            mvc.perform(json(own(post(path(s) + "/rounds/1/review"), a), reviewBody(s, 1, true)))
                .andExpect(status().isServiceUnavailable()));
    assertEquals("INVALID_RESPONSE", latestReview(response, 1).get("failureCode"));
    assertNull(latestReview(response, 1).get("decision"));
    assertNull(sim(response).get("finalOutcome"));
    assertEquals(
        0,
        db.count("select count(*) from interview_round_evidence where session_id=?", s.get("id")));
  }
}
