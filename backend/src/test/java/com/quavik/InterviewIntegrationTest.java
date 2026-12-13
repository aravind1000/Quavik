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
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-interview-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "GEMINI_INTERVIEW_USER_DAILY_REQUESTS=2",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_REQUESTS=3",
      "GEMINI_INTERVIEW_USER_DAILY_TOKEN_BUDGET=100000",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_TOKEN_BUDGET=300000"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class InterviewIntegrationTest {
  // Historical controller/data regressions only. Production retirement is asserted independently
  // by RetiredFeatureIntegrationTest with the real MVC gate; no production opt-in exists.
  @MockitoBean RetiredFeatureRoutes historicalRouteGate;
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired InterviewService service;
  @MockitoBean InterviewProvider provider;
  @MockitoBean Clock clock;
  static AtomicInteger date = new AtomicInteger();
  Instant start;
  String ip;
  final Map<String, Map<String, Object>> expectedQuestions = new ConcurrentHashMap<>();

  @BeforeEach
  void setup() {
    start = Instant.parse("2026-12-01T10:00:00Z").plus(Duration.ofDays(date.incrementAndGet()));
    when(clock.instant()).thenReturn(start);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(inv -> Clock.fixed(clock.instant(), inv.getArgument(0)));
    when(provider.configured()).thenReturn(true);
    when(provider.model()).thenReturn("test-interview-provider");
    when(provider.assess(any())).thenReturn(assessment());
    ip = "interview-" + UUID.randomUUID();
  }

  InterviewProvider.Assessment assessment() {
    return new InterviewProvider.Assessment(
        "Discuss the key invariant and how you would test it.",
        List.of("You identified an observable symptom."),
        List.of("Explain the cross-instance boundary."),
        List.of("Write a deterministic interleaving test."),
        "What changes if two service instances handle the same key?",
        List.of("State the database invariant", "Explain recovery after a timeout"),
        "A unique database key and transactional request fingerprint can coordinate independent"
            + " instances. This is an illustrative discussion, not verified code.");
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Interview learner','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        Db.now());
    return id;
  }

  MockHttpServletRequestBuilder own(MockHttpServletRequestBuilder request, String owner) {
    return request
        .with(
            r -> {
              r.setRemoteAddr(ip);
              return r;
            })
        .with(SecurityMockMvcRequestPostProcessors.user(owner).roles("LEARNER"));
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, Object body) {
    return request.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(body));
  }

  Map<String, Object> result(ResultActions action) throws Exception {
    return db.parse(action.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> create(String owner, String mode, int turns, boolean camera)
      throws Exception {
    return result(
        mvc.perform(
                json(
                    own(post("/api/interviews/sessions"), owner),
                    Map.of(
                        "title",
                        "Private practice",
                        "mode",
                        mode,
                        "track",
                        "JAVA",
                        "maxTurns",
                        turns,
                        "aiConsent",
                        mode.equals("AI"),
                        "cameraTelemetryConsent",
                        camera)))
            .andExpect(status().isOk()));
  }

  Map<String, Object> answerBody(String request) {
    return Map.of(
        "clientRequestId",
        request,
        "answer",
        "I would identify the key invariant and test the failure with controlled concurrency.",
        "code",
        "  record Key(String tenant, String requestId) {}\n");
  }

  ResultActions submit(String owner, String id, String request) throws Exception {
    var body = answerBody(request);
    return mvc.perform(
        json(
            own(post("/api/interviews/sessions/" + id + "/answers"), owner),
            submission(id, request, body.get("answer").toString(), body.get("code").toString())));
  }

  InterviewRequests.Answer submission(String session, String request, String answer, String code) {
    Map<String, Object> expected =
        expectedQuestions.computeIfAbsent(
            session + ":" + request.toLowerCase(Locale.ROOT),
            key ->
                db.one(
                    "select q.question_id,q.position from interview_questions q join"
                        + " interview_sessions s on s.id=q.session_id where q.session_id=? and"
                        + " q.position=s.turn_count",
                    session));
    return new InterviewRequests.Answer(
        request,
        expected.get("questionId").toString(),
        ((Number) expected.get("position")).intValue(),
        answer,
        code);
  }

  InterviewRequests.Draft draftBody(String session, String answer, String code) {
    var expected =
        db.one(
            "select q.question_id,q.position from interview_questions q join interview_sessions s"
                + " on s.id=q.session_id where q.session_id=? and q.position=s.turn_count",
            session);
    return new InterviewRequests.Draft(
        expected.get("questionId").toString(),
        ((Number) expected.get("position")).intValue(),
        answer,
        code);
  }

  String id(Map<String, Object> map) {
    return map.get("id").toString();
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> turns(Map<String, Object> map) {
    return (List<Map<String, Object>>) map.get("turns");
  }

  org.springframework.security.core.Authentication auth(String owner) {
    return new UsernamePasswordAuthenticationToken(
        owner, null, List.of(new SimpleGrantedAuthority("ROLE_LEARNER")));
  }

  @Test
  void everyPrivateObjectMutationChecksOwnershipAndCsrf() throws Exception {
    String a = account(), b = account();
    mvc.perform(get("/api/interviews/config")).andExpect(status().isUnauthorized());
    mvc.perform(
            own(post("/api/interviews/sessions"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(status().isForbidden());
    String id = id(create(a, "GUIDED", 2, false));
    mvc.perform(own(get("/api/interviews/sessions/" + id), b)).andExpect(status().isNotFound());
    mvc.perform(own(get("/api/interviews/sessions"), b))
        .andExpect(jsonPath("$.items.length()").value(0));
    mvc.perform(
            json(
                own(put("/api/interviews/sessions/" + id + "/draft"), b),
                draftBody(id, "Stolen", "")))
        .andExpect(status().isNotFound());
    submit(b, id, Db.id()).andExpect(status().isNotFound());
    for (String action : List.of("pause", "resume", "complete"))
      mvc.perform(own(post("/api/interviews/sessions/" + id + "/" + action), b).with(csrf()))
          .andExpect(status().isNotFound());
    mvc.perform(
            own(post("/api/interviews/sessions/" + id + "/answers/" + Db.id() + "/self-review"), b)
                .with(csrf()))
        .andExpect(status().isNotFound());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), b),
                camera(1, 1, 0, 0, 0, 1)))
        .andExpect(status().isNotFound());
    mvc.perform(own(delete("/api/interviews/sessions/" + id), b).with(csrf()))
        .andExpect(status().isNotFound());
    mvc.perform(own(delete("/api/interviews/sessions/" + id + "/camera-summary"), b).with(csrf()))
        .andExpect(status().isNotFound());
    assertEquals(
        1, db.count("select count(*) from interview_sessions where id=? and account_id=?", id, a));
    verify(provider, never()).assess(any());
  }

  @Test
  void guidedAnswersAreImmutableIdempotentAndNeverVerified() throws Exception {
    String owner = account();
    String id = id(create(owner, "GUIDED", 2, false));
    mvc.perform(own(get("/api/interviews/sessions/" + id), owner))
        .andExpect(jsonPath("$.currentQuestion.modelAnswer").doesNotExist());
    mvc.perform(
            json(
                own(put("/api/interviews/sessions/" + id + "/draft"), owner),
                draftBody(id, "  Keep my draft  ", "  // untouched\n")))
        .andExpect(jsonPath("$.draft.code").value("  // untouched\n"));
    mvc.perform(own(post("/api/interviews/sessions/" + id + "/pause"), owner).with(csrf()))
        .andExpect(jsonPath("$.status").value("PAUSED"));
    submit(owner, id, Db.id()).andExpect(status().isConflict());
    mvc.perform(own(post("/api/interviews/sessions/" + id + "/resume"), owner).with(csrf()))
        .andExpect(status().isOk());
    String request = Db.id();
    Map<String, Object> reviewed =
        result(
            submit(owner, id, request)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.turnCount").value(1))
                .andExpect(jsonPath("$.turns[0].provenance").value("GUIDED_SELF_REVIEW"))
                .andExpect(jsonPath("$.turns[0].question.modelAnswer").isString())
                .andExpect(jsonPath("$.currentQuestion.modelAnswer").doesNotExist())
                .andExpect(jsonPath("$.draft.answer").value("")));
    assertEquals(
        "  record Key(String tenant, String requestId) {}\n",
        turns(reviewed).getFirst().get("code"));
    submit(owner, id, request)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.turnCount").value(1));
    submit(owner, id, request.toUpperCase(Locale.ROOT))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.turnCount").value(1));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/answers"), owner),
                submission(id, request, "Changed immutable answer", "")))
        .andExpect(status().isConflict());
    submit(owner, id, Db.id())
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("COMPLETED"))
        .andExpect(jsonPath("$.turnCount").value(2))
        .andExpect(jsonPath("$.currentQuestion").isEmpty());
    assertEquals(0, db.count("select count(*) from attempts where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from progress where account_id=?", owner));
    verify(provider, never()).assess(any());
  }

  @Test
  void staleQuestionSnapshotsCannotCreateTurnsChangeDraftsOrChargeAndConcurrentTabsConflict()
      throws Exception {
    String owner = account();
    Map<String, Object> created = create(owner, "AI", 4, false);
    String session = id(created);
    Map<?, ?> original = (Map<?, ?>) created.get("currentQuestion");
    InterviewRequests.Answer stale =
        new InterviewRequests.Answer(
            Db.id(),
            original.get("id").toString(),
            0,
            "Answer written for the old question",
            "// stale tab source");
    String first = Db.id();
    Map<String, Object> reviewed = result(submit(owner, session, first).andExpect(status().isOk()));
    Map<?, ?> next = (Map<?, ?>) reviewed.get("currentQuestion");
    mvc.perform(
            json(
                own(put("/api/interviews/sessions/" + session + "/draft"), owner),
                draftBody(session, "Keep this next-question draft", "// next question")))
        .andExpect(status().isOk());
    mvc.perform(
            json(
                own(put("/api/interviews/sessions/" + session + "/draft"), owner),
                new InterviewRequests.Draft(
                    original.get("id").toString(),
                    0,
                    "Old tab must not overwrite a new-question draft",
                    "// old tab")))
        .andExpect(status().isConflict());
    mvc.perform(json(own(post("/api/interviews/sessions/" + session + "/answers"), owner), stale))
        .andExpect(status().isConflict());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + session + "/answers"), owner),
                new InterviewRequests.Answer(
                    Db.id(), next.get("id").toString(), 0, "Right ID but stale position", "")))
        .andExpect(status().isConflict());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + session + "/answers"), owner),
                new InterviewRequests.Answer(
                    Db.id(), original.get("id").toString(), 1, "Right position but stale ID", "")))
        .andExpect(status().isConflict());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + session + "/answers"), owner),
                answerBody(Db.id())))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + session + "/answers"), owner),
                new InterviewRequests.Answer(
                    first,
                    next.get("id").toString(),
                    1,
                    answerBody(first).get("answer").toString(),
                    answerBody(first).get("code").toString())))
        .andExpect(status().isConflict());
    submit(owner, session, first)
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.turnCount").value(1));
    assertEquals(
        "Keep this next-question draft",
        db.one("select answer from interview_drafts where session_id=?", session).get("answer"));
    assertEquals(1, db.count("select count(*) from interview_turns where session_id=?", session));
    assertEquals(
        1, db.count("select requests from interview_ai_daily_usage where account_id=?", owner));

    Map<String, Object> guided = create(owner, "GUIDED", 3, false);
    String guidedId = id(guided);
    Map<?, ?> question = (Map<?, ?>) guided.get("currentQuestion");
    List<InterviewRequests.Answer> competing =
        List.of(
            new InterviewRequests.Answer(
                Db.id(), question.get("id").toString(), 0, "Tab A explanation", ""),
            new InterviewRequests.Answer(
                Db.id(), question.get("id").toString(), 0, "Tab B explanation", ""));
    CountDownLatch startBoth = new CountDownLatch(1);
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      List<Future<Integer>> outcomes = new ArrayList<>();
      for (var candidate : competing)
        outcomes.add(
            pool.submit(
                () -> {
                  assertTrue(startBoth.await(5, TimeUnit.SECONDS));
                  try {
                    return service.answer(auth(owner), guidedId, candidate).status();
                  } catch (org.springframework.web.server.ResponseStatusException conflict) {
                    return conflict.getStatusCode().value();
                  }
                }));
      startBoth.countDown();
      List<Integer> statuses = new ArrayList<>();
      for (var outcome : outcomes) statuses.add(outcome.get(5, TimeUnit.SECONDS));
      Collections.sort(statuses);
      assertEquals(List.of(200, 409), statuses);
    } finally {
      startBoth.countDown();
      pool.shutdownNow();
    }
    assertEquals(1, db.count("select count(*) from interview_turns where session_id=?", guidedId));
    assertEquals(1, db.count("select turn_count from interview_sessions where id=?", guidedId));
    verify(provider, times(1)).assess(any());
  }

  @Test
  void missingProviderAndMissingOptInAreHonestAndGuidedNeedsNeither() throws Exception {
    String owner = account();
    when(provider.configured()).thenReturn(false);
    mvc.perform(own(get("/api/interviews/config"), owner))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.aiAvailable").value(false))
        .andExpect(jsonPath("$.modes.length()").value(1));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions"), owner),
                Map.of("mode", "AI", "track", "JAVA", "maxTurns", 2, "aiConsent", false)))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions"), owner),
                Map.of("mode", "AI", "track", "JAVA", "maxTurns", 2, "aiConsent", true)))
        .andExpect(status().isServiceUnavailable());
    assertEquals(0, db.count("select count(*) from interview_sessions where account_id=?", owner));
    String id =
        id(
            result(
                mvc.perform(
                        json(
                            own(post("/api/interviews/sessions"), owner),
                            Map.of("mode", "GUIDED", "track", "JAVA", "maxTurns", 1)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.aiConsent").value(false))
                    .andExpect(jsonPath("$.cameraTelemetryConsent").value(false))));
    submit(owner, id, Db.id()).andExpect(status().isOk());
    verify(provider, never()).assess(any());
  }

  @Test
  void aiFeedbackIsAdvisoryAndFollowUpIsAdaptiveWithoutCameraOrAccountPayload() throws Exception {
    String owner = account();
    String id = id(create(owner, "AI", 3, true));
    when(clock.instant()).thenReturn(start.plusSeconds(10));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), owner),
                camera(5, 4, 1, 1, 2, 10)))
        .andExpect(status().isOk());
    submit(owner, id, Db.id())
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.turns[0].provenance").value("AI_ADVISORY"))
        .andExpect(
            jsonPath("$.turns[0].feedback.label")
                .value("AI suggestions: advisory, not test results"))
        .andExpect(jsonPath("$.currentQuestion.prompt").value(assessment().followUpQuestion()))
        .andExpect(jsonPath("$.currentQuestion.origin").value("AI_ADVISORY"))
        .andExpect(jsonPath("$.currentQuestion.modelAnswer").doesNotExist());
    ArgumentCaptor<InterviewProvider.Input> sent =
        ArgumentCaptor.forClass(InterviewProvider.Input.class);
    verify(provider).assess(sent.capture());
    String payload = db.stringify(sent.getValue());
    assertFalse(payload.contains(owner));
    assertFalse(payload.contains("camera"));
    assertFalse(payload.contains("facePresent"));
    assertEquals(
        1, db.count("select requests from interview_ai_daily_usage where account_id=?", owner));
  }

  @Test
  void providerFailureRetainsAnswerAndDraftWithoutRetryAndExplicitGuidedRecoveryAdvancesOnce()
      throws Exception {
    String owner = account();
    String id = id(create(owner, "AI", 3, false));
    when(provider.assess(any())).thenThrow(new InterviewProvider.Failure("UNAVAILABLE"));
    String request = Db.id();
    Map<String, Object> failed =
        result(
            submit(owner, id, request)
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.turns[0].status").value("PROVIDER_ERROR"))
                .andExpect(jsonPath("$.turnCount").value(0))
                .andExpect(jsonPath("$.draft.answer").isNotEmpty()));
    String turn = id(turns(failed).getFirst());
    submit(owner, id, request).andExpect(status().isServiceUnavailable());
    mvc.perform(
            json(
                own(put("/api/interviews/sessions/" + id + "/draft"), owner),
                draftBody(id, "Unsubmitted edits must not disappear on guided recovery", "")))
        .andExpect(status().isConflict());
    assertEquals(
        answerBody(request).get("answer"),
        db.one("select answer from interview_drafts where session_id=?", id).get("answer"));
    submit(owner, id, Db.id()).andExpect(status().isConflict());
    mvc.perform(own(post("/api/interviews/sessions/" + id + "/complete"), owner).with(csrf()))
        .andExpect(status().isConflict());
    mvc.perform(
            own(post("/api/interviews/sessions/" + id + "/answers/" + turn + "/self-review"), owner)
                .with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.mode").value("GUIDED"))
        .andExpect(jsonPath("$.turnCount").value(1))
        .andExpect(jsonPath("$.turns[0].provenance").value("GUIDED_FALLBACK"));
    mvc.perform(
            own(post("/api/interviews/sessions/" + id + "/answers/" + turn + "/self-review"), owner)
                .with(csrf()))
        .andExpect(jsonPath("$.turnCount").value(1));
    submit(owner, id, Db.id())
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.turnCount").value(2));
    verify(provider, times(1)).assess(any());
    assertEquals(
        1, db.count("select requests from interview_ai_daily_usage where account_id=?", owner));
  }

  @Test
  void refusalAndConfigurationLossNeverBecomeSuccessfulAiAssessments() throws Exception {
    String owner = account();
    String id = id(create(owner, "AI", 2, false));
    when(provider.assess(any())).thenThrow(new InterviewProvider.Failure("REFUSED"));
    submit(owner, id, Db.id())
        .andExpect(status().isServiceUnavailable())
        .andExpect(jsonPath("$.turns[0].status").value("REFUSED"))
        .andExpect(jsonPath("$.turns[0].feedback").isEmpty());
    String another = id(create(owner, "AI", 1, false));
    when(provider.configured()).thenReturn(false);
    submit(owner, another, Db.id())
        .andExpect(status().isServiceUnavailable())
        .andExpect(jsonPath("$.turns[0].failureCode").value("UNAVAILABLE"));
    verify(provider, times(1)).assess(any());
  }

  @Test
  void duplicateConcurrentAnswerReturnsPendingWithoutProviderCallOrDatabaseLockHeld()
      throws Exception {
    String owner = account();
    String id = id(create(owner, "AI", 2, false));
    String request = Db.id();
    CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
    when(provider.assess(any()))
        .thenAnswer(
            inv -> {
              entered.countDown();
              assertTrue(release.await(10, TimeUnit.SECONDS));
              return assessment();
            });
    ExecutorService pool = Executors.newSingleThreadExecutor();
    try {
      Future<InterviewService.AnswerResult> first =
          pool.submit(
              () ->
                  service.answer(
                      auth(owner),
                      id,
                      submission(id, request, "Explain ownership", "// not executed")));
      assertTrue(entered.await(5, TimeUnit.SECONDS));
      long started = System.nanoTime();
      var duplicate =
          service.answer(
              auth(owner), id, submission(id, request, "Explain ownership", "// not executed"));
      assertEquals(202, duplicate.status());
      assertTrue(Duration.ofNanos(System.nanoTime() - started).toSeconds() < 3);
      mvc.perform(own(post("/api/interviews/sessions/" + id + "/pause"), owner).with(csrf()))
          .andExpect(status().isConflict());
      mvc.perform(own(delete("/api/interviews/sessions/" + id), owner).with(csrf()))
          .andExpect(status().isConflict());
      release.countDown();
      assertEquals(200, first.get(5, TimeUnit.SECONDS).status());
    } finally {
      release.countDown();
      pool.shutdownNow();
    }
    verify(provider, times(1)).assess(any());
    assertEquals(1, db.count("select count(*) from interview_turns where session_id=?", id));
  }

  @Test
  void dailyUserGlobalAndTokenReservationsBoundCallsAndKeepRejectedDrafts() throws Exception {
    String a = account(), b = account();
    String first = id(create(a, "AI", 8, false)), second = id(create(b, "AI", 8, false));
    submit(a, first, Db.id()).andExpect(status().isOk());
    submit(a, first, Db.id()).andExpect(status().isOk());
    submit(a, first, Db.id())
        .andExpect(status().isTooManyRequests())
        .andExpect(jsonPath("$.turnCount").value(2))
        .andExpect(jsonPath("$.draft.answer").isNotEmpty());
    submit(b, second, Db.id()).andExpect(status().isOk());
    submit(b, second, Db.id()).andExpect(status().isTooManyRequests());
    verify(provider, times(3)).assess(any());
    when(clock.instant()).thenReturn(start.plus(Duration.ofDays(1)));
    db.update(
        "insert into interview_ai_daily_usage(account_id,usage_day,requests,reserved_tokens)"
            + " values(?,?,0,99999)",
        a,
        LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC));
    submit(a, first, Db.id()).andExpect(status().isTooManyRequests());
    verify(provider, times(3)).assess(any());
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_turns where session_id=? and status='PENDING'", first));
  }

  @Test
  void expiredLeasePreservesAnswerAndLateProviderCannotOverwriteGuidedRecovery() throws Exception {
    String owner = account();
    String id = id(create(owner, "AI", 3, false));
    String request = Db.id();
    CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
    when(provider.assess(any()))
        .thenAnswer(
            inv -> {
              entered.countDown();
              assertTrue(release.await(10, TimeUnit.SECONDS));
              return assessment();
            });
    ExecutorService pool = Executors.newSingleThreadExecutor();
    try {
      Future<InterviewService.AnswerResult> first =
          pool.submit(
              () ->
                  service.answer(
                      auth(owner),
                      id,
                      submission(id, request, "Keep this first answer", "// first source")));
      assertTrue(entered.await(5, TimeUnit.SECONDS));
      when(clock.instant()).thenReturn(start.plusSeconds(91));
      Map<String, Object> recovered = service.detail(auth(owner), id);
      String turn = id(turns(recovered).getFirst());
      assertEquals("INTERRUPTED", turns(recovered).getFirst().get("status"));
      service.selfReview(auth(owner), id, turn);
      release.countDown();
      assertEquals(200, first.get(5, TimeUnit.SECONDS).status());
      Map<String, Object> after = service.detail(auth(owner), id);
      assertEquals("GUIDED", after.get("mode"));
      assertEquals(1, after.get("turnCount"));
      assertEquals("GUIDED_FALLBACK", turns(after).getFirst().get("provenance"));
      assertNotEquals(
          assessment().followUpQuestion(),
          ((Map<?, ?>) after.get("currentQuestion")).get("prompt"));
    } finally {
      release.countDown();
      pool.shutdownNow();
    }
    verify(provider, times(1)).assess(any());
  }

  Map<String, Object> camera(
      int samples, int present, int multiple, int away, int movement, int seconds) {
    return Map.of(
        "samples",
        samples,
        "facePresentSamples",
        present,
        "multipleFacesSamples",
        multiple,
        "awaySamples",
        away,
        "movementEvents",
        movement,
        "durationSeconds",
        seconds);
  }

  @Test
  void cameraCountsRequireSeparateConsentAreCumulativeAndNeverGradeLearning() throws Exception {
    String owner = account();
    String denied = id(create(owner, "GUIDED", 2, false));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + denied + "/camera-summary"), owner),
                camera(1, 1, 0, 0, 0, 1)))
        .andExpect(status().isForbidden());
    String id = id(create(owner, "GUIDED", 2, true));
    when(clock.instant()).thenReturn(start.plusSeconds(10));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), owner),
                camera(5, 6, 0, 0, 0, 10)))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), owner),
                camera(5, 4, 1, 1, 2, 100)))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), owner),
                camera(5, 4, 1, 1, 2, 10)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.cameraSummary.samples").value(5));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), owner),
                camera(4, 4, 1, 1, 2, 10)))
        .andExpect(status().isConflict());
    assertEquals(0, db.count("select count(*) from attempts where account_id=?", owner));
    verify(provider, never()).assess(any());
  }

  @Test
  void twoGlobalLeasedSlotsPreventThirdCallAndRetryAfterCapacityReturnsDoesNotDoubleCharge()
      throws Exception {
    String a = account(), b = account(), c = account();
    String sa = id(create(a, "AI", 2, false)),
        sb = id(create(b, "AI", 2, false)),
        sc = id(create(c, "AI", 2, false));
    CountDownLatch entered = new CountDownLatch(2), release = new CountDownLatch(1);
    when(provider.assess(any()))
        .thenAnswer(
            inv -> {
              entered.countDown();
              assertTrue(release.await(10, TimeUnit.SECONDS));
              return assessment();
            });
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      Future<?> first =
          pool.submit(() -> service.answer(auth(a), sa, submission(sa, Db.id(), "A answer", "")));
      Future<?> second =
          pool.submit(() -> service.answer(auth(b), sb, submission(sb, Db.id(), "B answer", "")));
      assertTrue(entered.await(5, TimeUnit.SECONDS));
      String request = Db.id();
      var rejected = service.answer(auth(c), sc, submission(sc, request, "C draft", ""));
      assertEquals(429, rejected.status());
      assertEquals(0, db.count("select count(*) from interview_turns where session_id=?", sc));
      release.countDown();
      first.get(5, TimeUnit.SECONDS);
      second.get(5, TimeUnit.SECONDS);
      assertEquals(
          200, service.answer(auth(c), sc, submission(sc, request, "C draft", "")).status());
      assertEquals(
          1, db.count("select requests from interview_ai_daily_usage where account_id=?", c));
    } finally {
      release.countDown();
      pool.shutdownNow();
    }
    verify(provider, times(3)).assess(any());
  }

  @Test
  void deletingOwnedSessionCascadesPrivateRecordsWithoutResettingDailyProviderQuota()
      throws Exception {
    String owner = account();
    String id = id(create(owner, "AI", 1, true));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), owner),
                camera(0, 0, 0, 0, 0, 0)))
        .andExpect(status().isOk());
    submit(owner, id, Db.id()).andExpect(status().isOk());
    mvc.perform(
            own(delete("/api/interviews/sessions/" + id + "/camera-summary"), owner).with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.cameraSummary").isEmpty())
        .andExpect(jsonPath("$.cameraTelemetryConsent").value(false))
        .andExpect(jsonPath("$.turns.length()").value(1));
    mvc.perform(
            json(
                own(post("/api/interviews/sessions/" + id + "/camera-summary"), owner),
                camera(1, 1, 0, 0, 0, 0)))
        .andExpect(status().isForbidden());
    mvc.perform(own(delete("/api/interviews/sessions/" + id), owner).with(csrf()))
        .andExpect(status().isOk());
    for (String table :
        List.of(
            "interview_questions",
            "interview_turns",
            "interview_drafts",
            "interview_camera_summaries"))
      assertEquals(0, db.count("select count(*) from " + table + " where session_id=?", id));
    assertEquals(
        1, db.count("select requests from interview_ai_daily_usage where account_id=?", owner));
    mvc.perform(own(get("/api/interviews/sessions/" + id), owner)).andExpect(status().isNotFound());
  }
}
