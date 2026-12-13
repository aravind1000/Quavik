package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.nio.charset.StandardCharsets;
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
      "spring.datasource.url=jdbc:h2:mem:quavik-interview-workspace-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "GEMINI_INTERVIEW_USER_DAILY_REQUESTS=3",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_REQUESTS=10",
      "GEMINI_INTERVIEW_USER_DAILY_TOKEN_BUDGET=1000000",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_TOKEN_BUDGET=10000000"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class InterviewWorkspaceIntegrationTest {
  // Historical persistence regression; real public retirement has separate integration coverage.
  @MockitoBean RetiredFeatureRoutes historicalRouteGate;
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired InterviewWorkspaceService workspaces;
  @MockitoBean InterviewProvider provider;
  @MockitoBean Clock clock;
  static AtomicInteger dates = new AtomicInteger();
  Instant now;
  String ip;

  @BeforeEach
  void setup() {
    now = Instant.parse("2027-01-01T12:00:00Z").plus(Duration.ofDays(dates.incrementAndGet()));
    when(clock.instant()).thenAnswer(i -> now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(i -> Clock.fixed(now, i.getArgument(0)));
    when(provider.configured()).thenReturn(true);
    when(provider.model()).thenReturn("test-provider");
    when(provider.clarify(any()))
        .thenReturn(
            new InterviewProvider.Interjection(
                "Let's examine the invariant.",
                "How would a second instance change your approach?",
                List.of("Shared state")));
    when(provider.assess(any()))
        .thenReturn(
            new InterviewProvider.Assessment(
                "State your invariant.",
                List.of(),
                List.of(),
                List.of("Test a race"),
                "What changes with a second process?",
                List.of("Shared invariant"),
                "An illustrative discussion, not verified code."));
    ip = "workspace-" + UUID.randomUUID();
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Private learner','UTC','LEARNER',true,false,?)",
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

  Map<String, Object> result(ResultActions r) throws Exception {
    return db.parse(r.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> create(String owner, String mode, int turns) throws Exception {
    return result(
        mvc.perform(
                json(
                    own(post("/api/interviews/sessions"), owner),
                    Map.of(
                        "mode",
                        mode,
                        "track",
                        "JAVA",
                        "maxTurns",
                        turns,
                        "aiConsent",
                        mode.equals("AI"),
                        "cameraTelemetryConsent",
                        true)))
            .andExpect(status().isOk()));
  }

  String path(Map<String, Object> s) {
    return "/api/interviews/sessions/" + s.get("id");
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> question(Map<String, Object> s) {
    return (Map<String, Object>) s.get("currentQuestion");
  }

  Map<String, Object> clarification(Map<String, Object> s, String id) {
    return new LinkedHashMap<>(
        Map.of(
            "clientRequestId",
            id,
            "expectedQuestionId",
            question(s).get("id"),
            "expectedQuestionPosition",
            question(s).get("position"),
            "kind",
            "NUDGE",
            "message",
            "Ask a useful follow-up about my current approach.",
            "answer",
            "I would enforce a shared invariant.",
            "code",
            "// private draft"));
  }

  Map<String, Object> submission(Map<String, Object> s) {
    return Map.of(
        "clientRequestId",
        Db.id(),
        "expectedQuestionId",
        question(s).get("id"),
        "expectedQuestionPosition",
        question(s).get("position"),
        "answer",
        "I would enforce a shared invariant.",
        "code",
        "// never executed");
  }

  Map<String, Object> board() {
    return new LinkedHashMap<>(
        Map.of(
            "version",
            1,
            "notes",
            "Private diagram reasoning",
            "objects",
            List.of(
                Map.of(
                    "id",
                    "stroke",
                    "type",
                    "stroke",
                    "points",
                    List.of(List.of(0, 0), List.of(1200, 800)),
                    "color",
                    "ink",
                    "width",
                    2),
                Map.of(
                    "id",
                    "rect",
                    "type",
                    "rect",
                    "x",
                    100,
                    "y",
                    100,
                    "width",
                    200,
                    "height",
                    100,
                    "color",
                    "blue",
                    "strokeWidth",
                    4),
                Map.of(
                    "id",
                    "arrow",
                    "type",
                    "arrow",
                    "x1",
                    10,
                    "y1",
                    10,
                    "x2",
                    30,
                    "y2",
                    40,
                    "color",
                    "accent",
                    "strokeWidth",
                    2),
                Map.of(
                    "id",
                    "label",
                    "type",
                    "text",
                    "x",
                    10,
                    "y",
                    10,
                    "text",
                    "Shared booking invariant",
                    "fontSize",
                    16,
                    "color",
                    "green"))));
  }

  Map<String, Object> workspace(int version) {
    return new LinkedHashMap<>(
        Map.of(
            "expectedVersion",
            version,
            "whiteboard",
            board(),
            "files",
            List.of(
                Map.of(
                    "id",
                    "service",
                    "path",
                    "src/Service.java",
                    "language",
                    "JAVA",
                    "content",
                    "class Service { /* private source */ }"))));
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> events(Map<String, Object> s) {
    return (List<Map<String, Object>>) s.get("clarifications");
  }

  @Test
  void workspacePersistsAllShapesWithCasAndImmutableSnapshotsAndOwnerPrivacy() throws Exception {
    String a = account(), b = account();
    var s = create(a, "GUIDED", 2);
    String p = path(s);
    mvc.perform(get(p + "/workspace")).andExpect(status().isUnauthorized());
    mvc.perform(own(get(p + "/workspace"), b)).andExpect(status().isNotFound());
    mvc.perform(
            own(put(p + "/workspace"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(workspace(0))))
        .andExpect(status().isForbidden());
    var first =
        result(
            mvc.perform(json(own(put(p + "/workspace"), a), workspace(0)))
                .andExpect(status().isOk()));
    assertEquals(1, first.get("version"));
    assertEquals(4, ((List<?>) ((Map<?, ?>) first.get("whiteboard")).get("objects")).size());
    var second = workspace(1);
    second.put(
        "whiteboard", Map.of("version", 1, "objects", List.of(), "notes", "A different design"));
    mvc.perform(json(own(put(p + "/workspace"), a), second)).andExpect(status().isOk());
    mvc.perform(json(own(put(p + "/workspace"), a), workspace(1))).andExpect(status().isConflict());
    assertEquals(
        "Private diagram reasoning",
        db.one(
                "select notes from interview_workspace_versions where session_id=? and version=1",
                s.get("id"))
            .get("notes"));
    assertEquals(
        4,
        db.count(
            "select count(*) from interview_workspace_objects where session_id=? and"
                + " workspace_version=1",
            s.get("id")));
    mvc.perform(json(own(put(p + "/workspace"), b), workspace(2))).andExpect(status().isNotFound());
    var export = result(mvc.perform(own(get("/api/export"), a)).andExpect(status().isOk()));
    assertTrue(db.stringify(export.get("interviewWorkspaceFiles")).contains("private source"));
    assertFalse(
        db.stringify(export.get("interviewQuestions")).contains("An illustrative discussion"));
    var foreign = result(mvc.perform(own(get("/api/export"), b)).andExpect(status().isOk()));
    assertFalse(db.stringify(foreign).contains("private source"));
    mvc.perform(json(own(post(p + "/answers"), a), submission(s))).andExpect(status().isOk());
    assertEquals(
        2,
        db.one("select workspace_version from interview_turns where session_id=?", s.get("id"))
            .get("workspaceVersion"));
    mvc.perform(own(delete(p), a).with(csrf())).andExpect(status().isOk());
    for (String table :
        List.of(
            "interview_workspace_versions",
            "interview_workspace_objects",
            "interview_workspace_files",
            "interview_clarifications"))
      assertEquals(
          0, db.count("select count(*) from " + table + " where session_id=?", s.get("id")));
  }

  @Test
  void malformedDrawingSourceAndFractionalVersionsFailWithoutWriting() throws Exception {
    String a = account();
    var s = create(a, "GUIDED", 2);
    String p = path(s);
    var invalid = new ArrayList<Map<String, Object>>();
    var fraction = workspace(0);
    fraction.put("expectedVersion", 0.5);
    invalid.add(fraction);
    var exponent = workspace(0);
    exponent.put("expectedVersion", 0.0);
    invalid.add(exponent);
    var unknown = workspace(0);
    unknown.put("cameraFrames", List.of("never allowed"));
    invalid.add(unknown);
    for (String bad :
        List.of(
            "../secret.java",
            "/absolute.java",
            "C:/secret.java",
            "src\\Service.java",
            "https://host/file.java")) {
      var v = workspace(0);
      v.put(
          "files", List.of(Map.of("id", "file", "path", bad, "language", "JAVA", "content", "x")));
      invalid.add(v);
    }
    for (Object object :
        List.of(
            Map.of(
                "id",
                "text",
                "type",
                "text",
                "x",
                1201,
                "y",
                0,
                "color",
                "ink",
                "text",
                "outside",
                "fontSize",
                16),
            Map.of(
                "id",
                "rect",
                "type",
                "rect",
                "x",
                1199,
                "y",
                0,
                "width",
                2,
                "height",
                1,
                "color",
                "ink",
                "strokeWidth",
                2),
            Map.of(
                "id",
                "stroke",
                "type",
                "stroke",
                "points",
                List.of(List.of(1, 1)),
                "color",
                "ink",
                "width",
                2),
            Map.of("id", "html", "type", "html", "content", "<script/>"))) {
      var v = workspace(0);
      v.put("whiteboard", Map.of("version", 1, "notes", "", "objects", List.of(object)));
      invalid.add(v);
    }
    var tooMuch = workspace(0);
    tooMuch.put(
        "files",
        List.of(
            Map.of(
                "id",
                "large",
                "path",
                "Main.java",
                "language",
                "JAVA",
                "content",
                "x".repeat(12001))));
    invalid.add(tooMuch);
    var duplicate = workspace(0);
    duplicate.put(
        "files",
        List.of(
            Map.of("id", "a", "path", "Main.java", "language", "JAVA", "content", ""),
            Map.of("id", "b", "path", "main.java", "language", "JAVA", "content", "")));
    invalid.add(duplicate);
    for (var v : invalid)
      mvc.perform(json(own(put(p + "/workspace"), a), v)).andExpect(status().isBadRequest());
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_workspace_versions where session_id=?", s.get("id")));
  }

  @Test
  void pausedWorkspaceCanBeSavedButCompletedWorkspaceCannotChange() throws Exception {
    String a = account();
    var s = create(a, "GUIDED", 1);
    String p = path(s);
    mvc.perform(own(post(p + "/pause"), a).with(csrf())).andExpect(status().isOk());
    mvc.perform(json(own(put(p + "/workspace"), a), workspace(0))).andExpect(status().isOk());
    mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
        .andExpect(status().isConflict());
    mvc.perform(own(post(p + "/resume"), a).with(csrf())).andExpect(status().isOk());
    mvc.perform(json(own(post(p + "/answers"), a), submission(s))).andExpect(status().isOk());
    mvc.perform(json(own(put(p + "/workspace"), a), workspace(1))).andExpect(status().isConflict());
  }

  @Test
  void guidedProbesDoNotGradeAdvanceOrRevealReferenceAndAreBoundedIdempotent() throws Exception {
    String a = account();
    var s = create(a, "GUIDED", 2);
    String p = path(s);
    var request = clarification(s, Db.id());
    mvc.perform(
            own(post(p + "/clarifications"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(request)))
        .andExpect(status().isForbidden());
    var reply =
        result(
            mvc.perform(json(own(post(p + "/clarifications"), a), request))
                .andExpect(status().isOk()));
    var event = events(reply).getFirst();
    assertEquals("GUIDED", event.get("provenance"));
    assertEquals("REVIEWED", event.get("status"));
    assertEquals(question(s).get("id"), event.get("questionId"));
    assertEquals(0, event.get("questionPosition"));
    assertEquals(0, reply.get("turnCount"));
    assertFalse(question(reply).containsKey("modelAnswer"));
    assertTrue(db.stringify(event.get("response")).contains("no automated assessment"));
    verify(provider, never()).clarify(any());
    mvc.perform(json(own(post(p + "/clarifications"), a), request)).andExpect(status().isOk());
    assertEquals(
        1,
        db.count("select count(*) from interview_clarifications where session_id=?", s.get("id")));
    for (int i = 0; i < 2; i++)
      mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
          .andExpect(status().isOk());
    mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
        .andExpect(status().isTooManyRequests());
    mvc.perform(json(own(post(p + "/answers"), a), submission(s))).andExpect(status().isOk());
    mvc.perform(json(own(post(p + "/clarifications"), a), request)).andExpect(status().isOk());
    var changed = new LinkedHashMap<>(request);
    changed.put("message", "A different request");
    mvc.perform(json(own(post(p + "/clarifications"), a), changed))
        .andExpect(status().isConflict());
    mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
        .andExpect(status().isConflict());
  }

  @Test
  void actualAiAdapterInputUsesWorkspaceAndBoundedHistoryButNoCameraOrReferenceAnswer()
      throws Exception {
    String a = account();
    var s = create(a, "AI", 4);
    String p = path(s);
    mvc.perform(json(own(put(p + "/workspace"), a), workspace(0))).andExpect(status().isOk());
    for (int i = 0; i < 2; i++)
      s =
          result(
              mvc.perform(json(own(post(p + "/answers"), a), submission(s)))
                  .andExpect(status().isOk()));
    db.update(
        "insert into"
            + " interview_camera_summaries(session_id,samples,face_present_samples,multiple_faces_samples,away_samples,movement_events,duration_seconds,updated_at)"
            + " values(?,10,8,0,2,3,0,?)",
        s.get("id"),
        Db.now());
    var request = clarification(s, Db.id());
    request.put("answer", "Current unsaved answer context");
    var reply =
        result(
            mvc.perform(json(own(post(p + "/clarifications"), a), request))
                .andExpect(status().isOk()));
    assertEquals(2, reply.get("turnCount"));
    assertEquals("AI_ADVISORY", events(reply).getFirst().get("provenance"));
    var capture = ArgumentCaptor.forClass(InterviewProvider.ClarificationInput.class);
    verify(provider).clarify(capture.capture());
    var input = capture.getValue();
    assertEquals("Current unsaved answer context", input.answer());
    assertEquals(2, input.context().size());
    String serialized = db.stringify(input);
    assertTrue(serialized.contains("Private diagram reasoning"));
    assertTrue(serialized.contains("Shared booking invariant"));
    assertTrue(serialized.contains("private source"));
    assertFalse(serialized.contains("movementEvents"));
    assertFalse(serialized.contains("facePresentSamples"));
    assertFalse(serialized.contains("modelAnswer"));
    assertFalse(serialized.contains("An illustrative discussion"));
    assertFalse(serialized.contains(a));
    @SuppressWarnings("unchecked")
    var structure = (Map<String, Object>) input.workspace().get("diagramStructure");
    @SuppressWarnings("unchecked")
    var layout = (List<Map<String, Object>>) structure.get("objects");
    var arrow =
        layout.stream().filter(o -> o.get("type").equals("arrow")).findFirst().orElseThrow();
    assertEquals(List.of(10d, 10d), arrow.get("from"));
    assertEquals(List.of(30d, 40d), arrow.get("to"));
    var rect = layout.stream().filter(o -> o.get("type").equals("rect")).findFirst().orElseThrow();
    assertEquals(List.of(100d, 100d, 200d, 100d), rect.get("bounds"));
    assertEquals(1, structure.get("strokeCount"));
    assertTrue(db.stringify(structure).getBytes(StandardCharsets.UTF_8).length <= 2000);
    assertFalse(db.stringify(structure).contains("points"));
    assertEquals(1, events(reply).getFirst().get("workspaceVersion"));
    var history = result(mvc.perform(own(get("/api/export"), a)).andExpect(status().isOk()));
    assertTrue(
        db.stringify(history.get("interviewClarifications"))
            .contains("Current unsaved answer context"));
    assertFalse(db.stringify(history.get("interviewClarifications")).contains("leaseToken"));
  }

  @Test
  void failedAiProbeIsSavedReplayNeverCallsTwiceAndExplicitGuidedRecoveryWorks() throws Exception {
    String a = account(), b = account();
    var s = create(a, "AI", 2);
    String p = path(s);
    when(provider.clarify(any())).thenThrow(new InterviewProvider.Failure("REFUSED"));
    var request = clarification(s, Db.id());
    var failed =
        result(
            mvc.perform(json(own(post(p + "/clarifications"), a), request))
                .andExpect(status().isServiceUnavailable()));
    var event = events(failed).getFirst();
    assertEquals("REFUSED", event.get("status"));
    assertNull(event.get("response"));
    assertEquals(0, failed.get("turnCount"));
    mvc.perform(json(own(post(p + "/clarifications"), a), request))
        .andExpect(status().isServiceUnavailable());
    verify(provider, times(1)).clarify(any());
    String recovery = p + "/clarifications/" + event.get("id") + "/guided";
    mvc.perform(own(post(recovery), b).with(csrf())).andExpect(status().isNotFound());
    var guided =
        result(mvc.perform(own(post(recovery), a).with(csrf())).andExpect(status().isOk()));
    assertEquals("GUIDED", guided.get("mode"));
    assertEquals("GUIDED", events(guided).getFirst().get("provenance"));
    mvc.perform(own(post(recovery), a).with(csrf())).andExpect(status().isOk());
    mvc.perform(own(delete(p), a).with(csrf())).andExpect(status().isOk());
    assertEquals(
        0,
        db.count("select count(*) from interview_clarifications where session_id=?", s.get("id")));
  }

  @Test
  void missingProviderDoesNotFabricateAnAiReplyOrChargeQuota() throws Exception {
    String a = account();
    var s = create(a, "AI", 2);
    when(provider.configured()).thenReturn(false);
    var reply =
        result(
            mvc.perform(json(own(post(path(s) + "/clarifications"), a), clarification(s, Db.id())))
                .andExpect(status().isServiceUnavailable()));
    assertNull(events(reply).getFirst().get("response"));
    assertEquals("UNAVAILABLE", events(reply).getFirst().get("failureCode"));
    assertEquals(
        0, db.count("select count(*) from interview_ai_daily_usage where account_id=?", a));
    verify(provider, never()).clarify(any());
  }

  @Test
  void answersAndClarificationsShareTheSameRealQuota() throws Exception {
    String a = account();
    var s = create(a, "AI", 3);
    s =
        result(
            mvc.perform(json(own(post(path(s) + "/answers"), a), submission(s)))
                .andExpect(status().isOk()));
    String p = path(s);
    for (int i = 0; i < 2; i++)
      mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
          .andExpect(status().isOk());
    mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
        .andExpect(status().isTooManyRequests());
    assertEquals(
        2,
        db.count("select count(*) from interview_clarifications where session_id=?", s.get("id")));
    assertEquals(
        3,
        db.one("select requests from interview_ai_daily_usage where account_id=?", a)
            .get("requests"));
    verify(provider, times(2)).clarify(any());
    verify(provider, times(1)).assess(any());
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> clarificationUsage(Map<String, Object> session) {
    return (Map<String, Object>) session.get("clarificationUsage");
  }

  @Test
  void providerQuotaFailuresKeepAuditAndDailyQuotaButDoNotConsumeRepliesAndGuidedCannotBypassCap()
      throws Exception {
    String a = account();
    var s = create(a, "AI", 2);
    String p = path(s);
    List<String> failedIds = new ArrayList<>();
    doThrow(new InterviewProvider.Failure("PROVIDER_QUOTA")).when(provider).clarify(any());
    for (int i = 0; i < 3; i++) {
      var request = clarification(s, Db.id());
      var failed =
          result(
              mvc.perform(json(own(post(p + "/clarifications"), a), request))
                  .andExpect(status().isServiceUnavailable()));
      var saved = events(failed).getLast();
      failedIds.add(saved.get("id").toString());
      assertEquals("PROVIDER_QUOTA", saved.get("failureCode"));
      assertEquals("PROVIDER_ERROR", saved.get("status"));
      assertNull(saved.get("response"));
      assertEquals(0, clarificationUsage(failed).get("replyQuestionCount"));
      assertEquals(i + 1, clarificationUsage(failed).get("attemptQuestionCount"));
      assertNotNull(clarificationUsage(failed).get("cooldownUntil"));
      mvc.perform(json(own(post(p + "/clarifications"), a), request))
          .andExpect(status().isServiceUnavailable());
      mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
          .andExpect(status().isTooManyRequests());
      now = now.plusSeconds(11);
    }
    assertEquals(
        3,
        db.one("select sum(requests) as total from interview_ai_daily_usage where account_id=?", a)
                    .get("total")
                instanceof Number n
            ? n.intValue()
            : -1);
    mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
        .andExpect(status().isTooManyRequests());
    verify(provider, times(3)).clarify(any());
    now = now.plus(Duration.ofDays(1));
    doReturn(
            new InterviewProvider.Interjection(
                "State one invariant.", "What changes across processes?", List.of("Shared state")))
        .when(provider)
        .clarify(any());
    var accepted =
        result(
            mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
                .andExpect(status().isOk()));
    assertEquals(1, clarificationUsage(accepted).get("replyQuestionCount"));
    assertEquals(4, clarificationUsage(accepted).get("attemptQuestionCount"));
    for (int i = 0; i < 2; i++) {
      var recovered =
          result(
              mvc.perform(
                      own(post(p + "/clarifications/" + failedIds.get(i) + "/guided"), a)
                          .with(csrf()))
                  .andExpect(status().isOk()));
      assertEquals(i + 2, clarificationUsage(recovered).get("replyQuestionCount"));
      assertEquals(
          i + 1,
          db.one("select probe_index from interview_clarifications where id=?", failedIds.get(i))
              .get("probeIndex"));
    }
    mvc.perform(own(post(p + "/clarifications/" + failedIds.get(2) + "/guided"), a).with(csrf()))
        .andExpect(status().isTooManyRequests());
    mvc.perform(
            own(post(p + "/clarifications/" + failedIds.getFirst() + "/guided"), a).with(csrf()))
        .andExpect(status().isOk());
    assertEquals(
        "PROVIDER_ERROR",
        db.one("select status from interview_clarifications where id=?", failedIds.get(2))
            .get("status"));
    assertEquals(
        4,
        ((Number)
                db.one(
                        "select sum(requests) as total from interview_ai_daily_usage where"
                            + " account_id=?",
                        a)
                    .get("total"))
            .intValue());
    assertEquals(
        4,
        db.count("select count(*) from interview_clarifications where session_id=?", s.get("id")));
  }

  @Test
  void sixFailedAttemptsPerQuestionAreBoundedEvenAcrossQuotaDays() throws Exception {
    String a = account();
    var s = create(a, "AI", 2);
    String p = path(s);
    doThrow(new InterviewProvider.Failure("PROVIDER_AUTH")).when(provider).clarify(any());
    for (int i = 0; i < 6; i++) {
      mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
          .andExpect(status().isServiceUnavailable());
      now = now.plus(Duration.ofDays(1));
    }
    mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
        .andExpect(status().isTooManyRequests());
    var detail = result(mvc.perform(own(get(p), a)).andExpect(status().isOk()));
    assertEquals(0, clarificationUsage(detail).get("replyQuestionCount"));
    assertEquals(6, clarificationUsage(detail).get("attemptQuestionCount"));
    assertNull(clarificationUsage(detail).get("cooldownUntil"));
    verify(provider, times(6)).clarify(any());
    assertEquals(
        6,
        ((Number)
                db.one(
                        "select sum(requests) as total from interview_ai_daily_usage where"
                            + " account_id=?",
                        a)
                    .get("total"))
            .intValue());
  }

  @Test
  void sessionAttemptLimitStopsFailuresSpreadAcrossQuestionsWithoutRefundingQuota()
      throws Exception {
    String a = account();
    var s = create(a, "AI", 8);
    String p = path(s);
    now = now.plus(Duration.ofDays(1000));
    doThrow(new InterviewProvider.Failure("PROVIDER_RATE_LIMIT")).when(provider).clarify(any());
    for (int position = 0; position < 6; position++) {
      for (int i = 0; i < 5; i++) {
        mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
            .andExpect(status().isServiceUnavailable());
        now = now.plus(Duration.ofDays(1));
      }
      s =
          result(
              mvc.perform(json(own(post(p + "/answers"), a), submission(s)))
                  .andExpect(status().isOk()));
    }
    for (int i = 0; i < 2; i++) {
      mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
          .andExpect(status().isServiceUnavailable());
      now = now.plus(Duration.ofDays(1));
    }
    mvc.perform(json(own(post(p + "/clarifications"), a), clarification(s, Db.id())))
        .andExpect(status().isTooManyRequests());
    var detail = result(mvc.perform(own(get(p), a)).andExpect(status().isOk()));
    assertEquals(32, clarificationUsage(detail).get("attemptSessionCount"));
    assertEquals(0, clarificationUsage(detail).get("replySessionCount"));
    assertEquals(6, detail.get("turnCount"));
    verify(provider, times(32)).clarify(any());
    assertEquals(
        38,
        ((Number)
                db.one(
                        "select sum(requests) as total from interview_ai_daily_usage where"
                            + " account_id=?",
                        a)
                    .get("total"))
            .intValue());
  }

  @Test
  void failedSimulationProbesDoNotSkipTheFirstAuthoredGuidedProbe() throws Exception {
    String a = account();
    var s =
        result(
            mvc.perform(
                    json(
                        own(post("/api/interviews/sessions"), a),
                        Map.of(
                            "format",
                            "SIMULATION",
                            "mode",
                            "AI",
                            "track",
                            "MIXED",
                            "maxTurns",
                            6,
                            "aiConsent",
                            true)))
                .andExpect(status().isOk()));
    @SuppressWarnings("unchecked")
    var sim = (Map<String, Object>) s.get("simulation");
    s =
        result(
            mvc.perform(
                    json(
                        own(post(path(s) + "/rounds/1/start"), a),
                        Map.of(
                            "expectedVersion",
                            sim.get("editVersion"),
                            "clientRequestId",
                            Db.id(),
                            "acknowledged",
                            true,
                            "warmupAnswer",
                            "I would reproduce a fictional failure and inspect an invariant.")))
                .andExpect(status().isOk()));
    doThrow(new InterviewProvider.Failure("PROVIDER_QUOTA")).when(provider).clarify(any());
    var failed =
        result(
            mvc.perform(json(own(post(path(s) + "/clarifications"), a), clarification(s, Db.id())))
                .andExpect(status().isServiceUnavailable()));
    var recovered =
        result(
            mvc.perform(
                    own(
                            post(
                                path(s)
                                    + "/clarifications/"
                                    + events(failed).getFirst().get("id")
                                    + "/guided"),
                            a)
                        .with(csrf()))
                .andExpect(status().isOk()));
    @SuppressWarnings("unchecked")
    var response = (Map<String, Object>) events(recovered).getFirst().get("response");
    assertEquals(
        InterviewSimulationContent.rounds()
            .getFirst()
            .tasks()
            .getFirst()
            .probingQuestions()
            .getFirst(),
        response.get("question"));
    assertEquals(1, clarificationUsage(recovered).get("replyQuestionCount"));
  }

  @Test
  void concurrentReplayUsesOneProviderCallAndLeaseRecoveryRejectsLateResult() throws Exception {
    String a = account();
    var s = create(a, "AI", 2);
    String p = path(s);
    var request = clarification(s, Db.id());
    CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1);
    when(provider.clarify(any()))
        .thenAnswer(
            i -> {
              entered.countDown();
              assertTrue(release.await(10, TimeUnit.SECONDS));
              return new InterviewProvider.Interjection(
                  "Late result", "Never displayed after lease expiry", List.of());
            });
    var pool = Executors.newSingleThreadExecutor();
    try {
      var first =
          pool.submit(
              () ->
                  result(
                      mvc.perform(json(own(post(p + "/clarifications"), a), request))
                          .andExpect(status().isServiceUnavailable())));
      assertTrue(entered.await(5, TimeUnit.SECONDS));
      mvc.perform(json(own(post(p + "/clarifications"), a), request))
          .andExpect(status().isAccepted());
      mvc.perform(own(post(p + "/pause"), a).with(csrf())).andExpect(status().isConflict());
      mvc.perform(json(own(post(p + "/answers"), a), submission(s)))
          .andExpect(status().isConflict());
      mvc.perform(own(delete(p), a).with(csrf())).andExpect(status().isConflict());
      now = now.plusSeconds(95);
      var recovered = result(mvc.perform(own(get(p), a)).andExpect(status().isOk()));
      assertEquals("INTERRUPTED", events(recovered).getFirst().get("status"));
      release.countDown();
      var finished = first.get(10, TimeUnit.SECONDS);
      assertNull(events(finished).getFirst().get("response"));
      verify(provider, times(1)).clarify(any());
      assertEquals(
          0, db.count("select count(*) from interview_ai_slots where lease_token is not null"));
    } finally {
      release.countDown();
      pool.shutdownNow();
    }
  }

  @Test
  void providerDiagramLayoutIsBoundedAndExplicitlyMarksOmittedObjects() {
    var objects = new ArrayList<Map<String, Object>>();
    for (int i = 0; i < 100; i++)
      objects.add(
          Map.of(
              "id",
              "label-" + i,
              "type",
              "text",
              "x",
              i,
              "y",
              i,
              "text",
              "A lengthy diagram label " + "data ".repeat(20)));
    var summary = workspaces.diagramStructure(objects);
    assertTrue(db.stringify(summary).getBytes(StandardCharsets.UTF_8).length <= 2000);
    assertTrue(((List<?>) summary.get("objects")).size() <= 40);
    assertTrue(((Number) summary.get("omittedCount")).intValue() > 0);
    assertEquals(
        100,
        ((List<?>) summary.get("objects")).size()
            + ((Number) summary.get("omittedCount")).intValue());
    assertTrue(summary.get("notice").toString().contains("not image analysis"));
  }
}
