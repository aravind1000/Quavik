package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.sql.*;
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
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:gemini-studio-core;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "GEMINI_API_KEY=synthetic-test-not-a-real-key"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class InterviewStudioIntegrationTest {
  @Autowired Db db;
  @Autowired InterviewStudioService studio;
  @Autowired InterviewCreditService credits;
  @Autowired MockMvc mvc;
  @MockitoBean Clock clock;
  @MockitoBean GeminiLiveProvider live;
  @MockitoBean GeminiInterviewGateway gateway;
  @MockitoBean InterviewStudioEvaluationService evaluations;
  static AtomicInteger days = new AtomicInteger();
  Instant now;
  String owner, other;

  @BeforeEach
  void init() {
    now = Instant.parse("2027-04-01T12:00:00Z").plus(Duration.ofDays(days.incrementAndGet()));
    when(clock.instant()).thenAnswer(i -> now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(live.configured()).thenReturn(true);
    when(gateway.configured()).thenReturn(false);
    owner = account();
    other = account();
    credits.sync(owner);
    when(evaluations.evaluateRound(anyString(), anyString(), anyString()))
        .thenReturn(
            Map.of(
                "available",
                true,
                "score",
                7.5,
                "outcome",
                "ADVANCE",
                "criteria",
                List.of(),
                "provenance",
                "TEST_FIXTURE",
                "evidenceStatus",
                "REVIEWED"));
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Synthetic Studio','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-real-hash",
        now.atOffset(ZoneOffset.UTC));
    return id;
  }

  Map<String, Object> create() {
    return create(Map.of());
  }

  Map<String, Object> create(Map<String, Object> extra) {
    var setup = new LinkedHashMap<String, Object>();
    setup.put("category", "TECH");
    setup.put("blueprintId", "backend-foundations");
    setup.put("durationMinutes", 5);
    setup.putAll(extra);
    return studio.create(
        owner, Map.of("clientRequestId", Db.id(), "aiConsent", true, "setup", setup));
  }

  Map<String, Object> action(Map<String, Object> s, String action, Map<String, Object> data) {
    var payload = new LinkedHashMap<String, Object>(data);
    if (Set.of("ready", "join", "resume").contains(action))
      payload.put(
          "deviceCheck", Map.of("version", 1, "cameraReady", true, "microphoneReady", true));
    return studio.action(
        owner,
        s.get("id").toString(),
        Map.of(
            "clientRequestId",
            Db.id(),
            "version",
            s.get("version"),
            "action",
            action,
            "data",
            payload));
  }

  Map<String, Object> r(Map<String, Object> s) {
    return InterviewStudioService.map(s.get("currentRound"));
  }

  InterviewStudioService.Lease join(Map<String, Object> s) {
    var l = connectWithoutOutput(s);
    studio.firstOutput(l);
    return l;
  }

  InterviewStudioService.Lease connectWithoutOutput(Map<String, Object> s) {
    s = action(s, "join", Map.of("authorizedMaxSeconds", r(s).get("maxSeconds")));
    var ticket = studio.ticket(owner, s.get("id").toString(), Map.of("version", s.get("version")));
    var l = studio.consume(owner, ticket.get("ticket").toString());
    studio.connected(l);
    return l;
  }

  Map<String, Object> refresh(Map<String, Object> s) {
    return studio.detail(owner, s.get("id").toString());
  }

  @Test
  void setupDurationsAndLanguageAreExactAndCreateReplayCannotDuplicate() {
    var body =
        Map.<String, Object>of(
            "clientRequestId",
            Db.id(),
            "aiConsent",
            true,
            "setup",
            Map.of("durationMinutes", 5, "codingLanguage", "python"));
    var a = studio.create(owner, body);
    var b = studio.create(owner, body);
    assertEquals(a.get("id"), b.get("id"));
    int seconds =
        ((List<?>) a.get("rounds"))
            .stream()
                .map(InterviewStudioService::map)
                .mapToInt(v -> ((Number) v.get("maxSeconds")).intValue())
                .sum();
    assertEquals(300, seconds);
    var codeRound =
        ((List<?>) a.get("rounds"))
            .stream()
                .map(InterviewStudioService::map)
                .filter(v -> "CODE".equals(InterviewStudioService.map(v.get("task")).get("kind")))
                .findFirst()
                .orElseThrow();
    assertEquals("TEXT", InterviewStudioService.map(r(a).get("task")).get("kind"));
    assertEquals("python", InterviewStudioService.map(codeRound.get("task")).get("language"));
    assertTrue(
        InterviewStudioService.map(codeRound.get("task"))
            .get("starterCode")
            .toString()
            .startsWith("def "));
  }

  @Test
  void explicitNullProfileCreatesAnUnbilledRoomWithoutAttachingFacts() throws Exception {
    var setup = new LinkedHashMap<String, Object>();
    setup.put("category", "TECH");
    setup.put("blueprintId", "backend-foundations");
    setup.put("durationMinutes", 5);
    setup.put("profileId", null);
    var body = new LinkedHashMap<String, Object>();
    body.put("clientRequestId", Db.id());
    body.put("aiConsent", true);
    body.put("setup", setup);
    var response =
        mvc.perform(
                post("/api/interview-studio/sessions")
                    .with(user(owner).roles("LEARNER"))
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(db.stringify(body)))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse();
    var created = db.parse(response.getContentAsString());
    assertEquals("READY", created.get("status"));
    var frozenSetup = InterviewStudioService.map(created.get("setup"));
    assertEquals("", frozenSetup.get("profileId"));
    assertTrue(InterviewStudioService.map(frozenSetup.get("approvedProfileSnapshot")).isEmpty());
    assertNull(
        db.one("select profile_id from ai_interview_sessions where id=?", created.get("id"))
            .get("profileId"));
    assertEquals(
        0, db.count("select count(*) from interview_credit_holds where account_id=?", owner));
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
    setup.put("profileId", 42);
    body.put("clientRequestId", Db.id());
    mvc.perform(
            post("/api/interview-studio/sessions")
                .with(user(owner).roles("LEARNER"))
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(body)))
        .andExpect(status().isBadRequest());
    assertEquals(
        1, db.count("select count(*) from ai_interview_sessions where account_id=?", owner));
  }

  @Test
  void crossUserEveryRoomArtifactAndTicketIsDeniedAndLearnerAdminIsForbidden() throws Exception {
    var s = create();
    String id = s.get("id").toString();
    assertThrows(RuntimeException.class, () -> studio.detail(other, id));
    assertThrows(RuntimeException.class, () -> studio.ticket(other, id, Map.of("version", 0)));
    assertThrows(
        RuntimeException.class,
        () ->
            studio.saveArtifact(
                other,
                id,
                "CODE",
                Map.of(
                    "expectedVersion",
                    0,
                    "content",
                    Map.of("language", "java", "code", "class Answer {}"))));
    mvc.perform(get("/api/interview-studio/sessions/" + id).with(user(other).roles("LEARNER")))
        .andExpect(status().isNotFound());
    mvc.perform(get("/api/admin/interview-studio/blueprints").with(user(owner).roles("LEARNER")))
        .andExpect(status().isForbidden());
    mvc.perform(
            post("/api/interview-studio/sessions")
                .with(user(owner).roles("LEARNER"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("{}"))
        .andExpect(status().isForbidden());
  }

  @Test
  void ticketsAreSingleUseExpiringAndBoundToOwnerAndOneActiveConnection() {
    var s = create();
    s = action(s, "join", Map.of("authorizedMaxSeconds", r(s).get("maxSeconds")));
    String id = s.get("id").toString();
    var t = studio.ticket(owner, id, Map.of("version", s.get("version")));
    assertThrows(RuntimeException.class, () -> studio.consume(other, t.get("ticket").toString()));
    var lease = studio.consume(owner, t.get("ticket").toString());
    assertThrows(RuntimeException.class, () -> studio.consume(owner, t.get("ticket").toString()));
    studio.connected(lease);
    var otherSession = create();
    assertThrows(
        RuntimeException.class,
        () ->
            action(
                otherSession,
                "join",
                Map.of("authorizedMaxSeconds", r(otherSession).get("maxSeconds"))));
  }

  @Test
  void pauseAndReconnectDowntimeDoNotSpendSecondsAndRoundingKeepsFractions() {
    var s = create();
    var lease = join(s);
    now = now.plusMillis(2500);
    studio.heartbeat(lease);
    assertEquals(2, ((Number) r(refresh(s)).get("activeSeconds")).intValue());
    now = now.plusMillis(700);
    studio.heartbeat(lease);
    assertEquals(3, ((Number) r(refresh(s)).get("activeSeconds")).intValue());
    s = action(refresh(s), "pause", Map.of());
    int used = ((Number) r(s).get("activeSeconds")).intValue();
    now = now.plusSeconds(90);
    studio.sweep();
    assertEquals(used, r(refresh(s)).get("activeSeconds"));
    var oldLease = lease;
    assertThrows(RuntimeException.class, () -> studio.heartbeat(oldLease));
    var resumedLease = join(refresh(s));
    now = now.plusSeconds(4);
    studio.heartbeat(resumedLease);
    assertEquals(used + 4, r(refresh(s)).get("activeSeconds"));
  }

  @Test
  void providerSetupAndFailureBeforeUsableOutputNeverSpendCredits() {
    var s = create();
    var lease = connectWithoutOutput(s);
    now = now.plusSeconds(10);
    studio.heartbeat(lease);
    studio.sweep();
    assertEquals(0, r(refresh(s)).get("activeSeconds"));
    studio.disconnected(lease, "PROVIDER_QUOTA");
    now = now.plusSeconds(20);
    action(refresh(s), "end", Map.of("confirmed", true));
    assertEquals(
        0,
        db.one(
                "select consumed_seconds from interview_credit_holds where round_id=?",
                lease.round())
            .get("consumedSeconds"));
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
    assertThrows(RuntimeException.class, () -> studio.firstOutput(lease));
  }

  @Test
  void firstOutputStartsOnceAndReconnectWaitsForFreshUsableOutput() {
    var s = create();
    var lease = connectWithoutOutput(s);
    now = now.plusSeconds(7);
    studio.heartbeat(lease);
    assertEquals(0, r(refresh(s)).get("activeSeconds"));
    studio.firstOutput(lease);
    now = now.plusMillis(2500);
    studio.heartbeat(lease);
    assertEquals(2, r(refresh(s)).get("activeSeconds"));
    studio.firstOutput(lease);
    now = now.plusMillis(700);
    studio.heartbeat(lease);
    assertEquals(3, r(refresh(s)).get("activeSeconds"));
    studio.disconnected(lease, "PROVIDER_TIMEOUT");
    now = now.plusSeconds(40);
    var fresh = connectWithoutOutput(refresh(s));
    now = now.plusSeconds(7);
    studio.heartbeat(fresh);
    assertEquals(3, r(refresh(s)).get("activeSeconds"));
    assertThrows(RuntimeException.class, () -> studio.firstOutput(lease));
    studio.firstOutput(fresh);
    now = now.plusSeconds(4);
    studio.heartbeat(fresh);
    assertEquals(7, r(refresh(s)).get("activeSeconds"));
    action(refresh(s), "end", Map.of("confirmed", true));
    assertEquals(
        7,
        db.one(
                "select consumed_seconds from interview_credit_holds where round_id=?",
                fresh.round())
            .get("consumedSeconds"));
  }

  @Test
  void staleReconnectBeforeFirstConfirmedHeartbeatCannotEraseEarlierBilledActivity() {
    var s = create();
    var lease = join(s);
    now = now.plusSeconds(5);
    studio.heartbeat(lease);
    studio.disconnected(lease, "INTERRUPTED");
    now = now.plusSeconds(1);
    var fresh = connectWithoutOutput(refresh(s));
    now = now.plusSeconds(5);
    studio.firstOutput(fresh);
    now = now.plusSeconds(9);
    studio.sweep();
    assertEquals("RECONNECTING", refresh(s).get("status"));
    assertEquals(5, r(refresh(s)).get("activeSeconds"));
  }

  @Test
  void staleHeartbeatRollsBackUnconfirmedTimeAndReleasesAbandonedHoldOnce() {
    var s = create();
    var lease = join(s);
    now = now.plusSeconds(5);
    studio.heartbeat(lease);
    now = now.plusSeconds(8);
    studio.sweep();
    assertEquals(13, r(refresh(s)).get("activeSeconds"));
    now = now.plusSeconds(6);
    studio.sweep();
    assertEquals("RECONNECTING", refresh(s).get("status"));
    assertEquals(5, r(refresh(s)).get("activeSeconds"));
    now = now.plusSeconds(121);
    studio.sweep();
    assertEquals("RECOVERABLE_ERROR", refresh(s).get("status"));
    assertEquals(
        5,
        db.one(
                "select consumed_seconds from interview_credit_holds where round_id=?",
                lease.round())
            .get("consumedSeconds"));
    studio.sweep();
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
  }

  @Test
  void artifactsUseIndependentCasNeverClaimTrustedExecutionAndSurvivePanels() {
    var s = create();
    String id = s.get("id").toString();
    var saved =
        studio.saveArtifact(
            owner,
            id,
            "CODE",
            Map.of(
                "expectedVersion",
                0,
                "content",
                Map.of(
                    "language",
                    "javascript",
                    "code",
                    "function solve(){return 3;}",
                    "execution",
                    Map.of("verified", true, "status", "ACCEPTED"))));
    var a = InterviewStudioService.map(((List<?>) saved.get("artifacts")).getFirst());
    var code = InterviewStudioService.map(a.get("content"));
    assertEquals(false, InterviewStudioService.map(code.get("execution")).get("verified"));
    assertEquals(
        "SELF_REPORTED", InterviewStudioService.map(code.get("execution")).get("provenance"));
    assertThrows(
        RuntimeException.class,
        () ->
            studio.saveArtifact(
                owner,
                id,
                "CODE",
                Map.of(
                    "expectedVersion",
                    0,
                    "content",
                    Map.of("language", "java", "code", "overwrite"))));
    var board = Map.of("version", 1, "objects", List.of(), "notes", "Queue owns retries");
    saved =
        studio.saveArtifact(
            owner,
            id,
            "WHITEBOARD",
            Map.of(
                "expectedVersion",
                0,
                "content",
                Map.of("board", board, "explanation", "Retries need an idempotency key.")));
    assertEquals(2, ((List<?>) saved.get("artifacts")).size());
    assertTrue(
        db.one("select content from ai_interview_artifacts where session_id=? and kind='CODE'", id)
            .get("content")
            .toString()
            .contains("function solve"));
  }

  @Test
  void spokenTranscriptDedupToolsCannotMutateCreditsAndConsequentialActionsRequireConfirmation() {
    var s = create();
    var lease = join(s);
    studio.transcript(
        lease,
        "LEARNER",
        "I keep a sliding sum and move the left boundary when the budget is exceeded.");
    studio.transcript(
        lease,
        "LEARNER",
        "I keep a sliding sum and move the left boundary when the budget is exceeded.");
    assertEquals(
        1,
        db.count(
            "select count(*) from ai_interview_events where session_id=? and role='LEARNER'",
            s.get("id")));
    assertThrows(
        RuntimeException.class, () -> studio.tool(lease, "grantCredits", Map.of("amount", 99999)));
    var result = studio.tool(lease, "proposeRoundCompletion", Map.of());
    assertEquals(true, result.get("requiresConfirmation"));
    assertThrows(RuntimeException.class, () -> action(refresh(s), "complete_round", Map.of()));
    studio.tool(
        lease,
        "askQuestion",
        Map.of("question", "Tell me about your queue experience.", "questionKind", "WARMUP"));
    for (int main = 0; main < 4; main++) {
      studio.transcript(
          lease,
          "LEARNER",
          "I use a bounded sliding window and track the accumulated cost for main " + main);
      studio.tool(
          lease,
          "askQuestion",
          Map.of(
              "question",
              "How would you handle workload scenario " + main + "?",
              "questionKind",
              "MAIN"));
      for (int probe = 0; probe < 3; probe++) {
        studio.transcript(
            lease,
            "LEARNER",
            "I use a bounded sliding window and keep its invariant for probe " + probe);
        studio.tool(
            lease,
            "askQuestion",
            Map.of(
                "question",
                "What changes in sliding window constraint " + main + "-" + probe + "?",
                "questionKind",
                "FOLLOW_UP",
                "groundedIn",
                "ANSWER",
                "evidenceQuote",
                "bounded sliding window"));
      }
    }
    assertEquals(
        17,
        db.count("select count(*) from ai_interview_questions where round_id=?", lease.round()));
    assertThrows(
        RuntimeException.class,
        () ->
            studio.tool(
                lease,
                "askQuestion",
                Map.of("question", "Unlimited extra question", "questionKind", "MAIN")));
  }

  @Test
  void evaluationIsAsyncIdempotentAndRetryingAFailedReportDoesNotBillTwice() throws Exception {
    var s = create(Map.of("journeyMode", "ROUND", "selectedRound", 0));
    var lease = join(s);
    now = now.plusSeconds(12);
    studio.heartbeat(lease);
    var data =
        Map.<String, Object>of(
            "clientRequestId",
            Db.id(),
            "version",
            refresh(s).get("version"),
            "action",
            "complete_round",
            "data",
            Map.of("confirmed", true));
    studio.action(owner, s.get("id").toString(), data);
    studio.action(owner, s.get("id").toString(), data);
    for (int i = 0; i < 100 && !refresh(s).get("status").equals("COMPLETED"); i++) Thread.sleep(10);
    assertEquals("COMPLETED", refresh(s).get("status"));
    verify(evaluations, times(1)).evaluateRound(eq(owner), eq(s.get("id").toString()), anyString());
    assertEquals(
        12,
        db.one(
                "select consumed_seconds from interview_credit_holds where round_id=?",
                lease.round())
            .get("consumedSeconds"));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
  }

  @Test
  void failedEvaluationCanRetryForFreeAndOriginalCompletedRoundsRemain() throws Exception {
    var s = create(Map.of("journeyMode", "ROUND", "selectedRound", 0));
    var lease = join(s);
    now = now.plusSeconds(6);
    studio.heartbeat(lease);
    when(evaluations.evaluateRound(anyString(), anyString(), anyString()))
        .thenReturn(
            Map.of(
                "available",
                false,
                "errorCode",
                "PROVIDER_QUOTA",
                "reason",
                "Synthetic quota failure"));
    action(refresh(s), "complete_round", Map.of("confirmed", true));
    for (int i = 0; i < 100 && !refresh(s).get("status").equals("RECOVERABLE_ERROR"); i++)
      Thread.sleep(10);
    assertEquals("RECOVERABLE_ERROR", refresh(s).get("status"));
    when(evaluations.evaluateRound(anyString(), anyString(), anyString()))
        .thenReturn(Map.of("available", true, "score", 7, "outcome", "ADVANCE"));
    action(refresh(s), "complete_round", Map.of("confirmed", true));
    for (int i = 0; i < 100 && !refresh(s).get("status").equals("COMPLETED"); i++) Thread.sleep(10);
    assertEquals("COMPLETED", refresh(s).get("status"));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
    var retry = action(refresh(s), "retry_round", Map.of());
    assertEquals(2, ((List<?>) retry.get("rounds")).size());
    assertEquals("READY", retry.get("status"));
  }

  @Test
  void deleteUnstartedAndCompletedContentPreservesOnlyFinancialAudit() {
    var s = create();
    var deleted = studio.delete(owner, s.get("id").toString());
    assertEquals(true, deleted.get("deleted"));
    assertThrows(RuntimeException.class, () -> refresh(s));
    assertEquals(
        0, db.count("select count(*) from ai_interview_events where session_id=?", s.get("id")));
    assertEquals(
        "{}",
        db.one("select setup_json from ai_interview_sessions where id=?", s.get("id"))
            .get("setupJson"));
  }

  @Test
  void providerToolRetriesCannotDuplicateAQuestionOrResetTheCodePanel() {
    var s = create();
    var lease = join(s);
    studio.tool(lease, "openCodingTask", Map.of(), "fixed-tool-code");
    var first =
        studio.tool(
            lease,
            "askQuestion",
            Map.of("question", "Explain the saved window invariant.", "questionKind", "WARMUP"),
            "fixed-tool-question");
    var replay =
        studio.tool(
            lease,
            "askQuestion",
            Map.of("question", "Explain the saved window invariant.", "questionKind", "WARMUP"),
            "fixed-tool-question");
    assertEquals(first, replay);
    assertEquals(
        1,
        db.one("select question_count from ai_interview_rounds where id=?", lease.round())
            .get("questionCount"));
    assertEquals("CODING", r(refresh(s)).get("taskKind"));
  }

  @Test
  void firstProfileAttachmentRequiresApprovalAndDoesNotFollowLaterEdits() {
    var s = create();
    String profile = Db.id();
    db.update(
        "insert into"
            + " interview_studio_profiles(id,account_id,version,approved,summary,target_role,created_at,updated_at)"
            + " values(?,?,0,false,'Built a synthetic event queue','Backend engineer',?,?)",
        profile,
        owner,
        Db.now(),
        Db.now());
    assertThrows(
        RuntimeException.class, () -> action(s, "attach_profile", Map.of("profileId", profile)));
    db.update("update interview_studio_profiles set approved=true where id=?", profile);
    var attached = action(s, "attach_profile", Map.of("profileId", profile));
    db.update("update interview_studio_profiles set summary='Changed later' where id=?", profile);
    var snapshot =
        InterviewStudioService.map(
            InterviewStudioService.map(refresh(s).get("setup")).get("approvedProfileSnapshot"));
    assertEquals("Built a synthetic event queue", snapshot.get("summary"));
    assertThrows(
        RuntimeException.class,
        () -> action(attached, "attach_profile", Map.of("profileId", profile)));
  }

  @Test
  void retentionDeletesOldPrivateContentButKeepsFinancialGrantAudit() {
    var s = create();
    action(s, "end", Map.of("confirmed", true));
    db.update(
        "update ai_interview_sessions set updated_at=? where id=?",
        now.minus(Duration.ofDays(91)).atOffset(ZoneOffset.UTC),
        s.get("id"));
    studio.cleanupRetention();
    assertThrows(RuntimeException.class, () -> refresh(s));
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='GRANT'",
            owner));
    assertEquals(
        0, db.count("select count(*) from ai_interview_events where session_id=?", s.get("id")));
  }

  @Test
  void authoredSqlTaskHasExecutableDataButStillRequiresTheLearnerAggregation() throws Exception {
    var task = InterviewStudioService.task("CODE", "sql");
    String schema = assertInstanceOf(String.class, task.get("schema"));
    String starter = assertInstanceOf(String.class, task.get("starterCode"));
    String reference =
        "SELECT customer_id,SUM(total) FROM orders GROUP BY customer_id ORDER BY customer_id";
    // Only fixed authored SQL is executed, in a connection separate from the application
    // datasource.
    try (var connection =
            DriverManager.getConnection("jdbc:h2:mem:studio-authored-sql-" + UUID.randomUUID());
        var statement = connection.createStatement()) {
      for (String command : schema.split(";")) {
        if (!command.isBlank()) statement.execute(command);
      }
      assertEquals(
          List.of("1|5", "1|20", "2|12"),
          authoredSqlRows(
              statement, "SELECT customer_id,total FROM orders ORDER BY customer_id,total"));
      assertEquals(3, authoredSqlRows(statement, starter).size());
      assertEquals(List.of("1|25", "2|12"), authoredSqlRows(statement, reference));
      statement.executeUpdate("INSERT INTO orders(customer_id,total) VALUES(1,5)");
      assertEquals(List.of("1|30", "2|12"), authoredSqlRows(statement, reference));
      statement.executeUpdate("DELETE FROM orders");
      assertEquals(List.of(), authoredSqlRows(statement, reference));
    }
  }

  @Test
  void sixSecondProviderSetupAcceptsKeepalivesWithoutChargingOrStartingTheRound() {
    var s = create();
    var joining = action(s, "join", Map.of("authorizedMaxSeconds", r(s).get("maxSeconds")));
    var ticket =
        studio.ticket(owner, s.get("id").toString(), Map.of("version", joining.get("version")));
    var lease = studio.consume(owner, ticket.get("ticket").toString());
    assertEquals(
        now.plusSeconds(30).toString(),
        db.one("select lease_until from ai_interview_rounds where id=?", lease.round())
            .get("leaseUntil"));
    now = now.plusSeconds(6);
    studio.validateProviderSetup(lease);
    studio.joiningHeartbeat(lease);
    assertEquals("JOINING", refresh(s).get("status"));
    assertEquals(0, r(refresh(s)).get("activeSeconds"));
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
    studio.connected(lease);
    studio.firstOutput(lease);
    now = now.plusSeconds(2);
    studio.heartbeat(lease);
    assertEquals(2, r(refresh(s)).get("activeSeconds"));
    action(refresh(s), "pause", Map.of());
    assertThrows(RuntimeException.class, () -> studio.joiningHeartbeat(lease));
    assertThrows(RuntimeException.class, () -> studio.validateProviderSetup(lease));
  }

  @Test
  void providerSetupDeadlineIsNotExtendedByKeepalivesOrSchedulerValidation() {
    var s = create();
    var joining = action(s, "join", Map.of("authorizedMaxSeconds", r(s).get("maxSeconds")));
    var ticket =
        studio.ticket(owner, s.get("id").toString(), Map.of("version", joining.get("version")));
    var lease = studio.consume(owner, ticket.get("ticket").toString());
    now = now.plusSeconds(29);
    studio.joiningHeartbeat(lease);
    studio.validateProviderSetup(lease);
    now = now.plusSeconds(2);
    var error =
        assertThrows(InterviewProvider.Failure.class, () -> studio.validateProviderSetup(lease));
    assertEquals("PROVIDER_TIMEOUT", error.code);
    assertEquals(0, r(refresh(s)).get("activeSeconds"));
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_credit_ledger where account_id=? and kind='SPEND'",
            owner));
  }

  @Test
  void newlyCreatedBlueprintMustMatchDifficultyButAnExistingFrozenRoomStillResumes() {
    var rejected =
        assertThrows(
            org.springframework.web.server.ResponseStatusException.class,
            () -> create(Map.of("difficulty", "INTERMEDIATE")));
    assertEquals(400, rejected.getStatusCode().value());
    assertEquals(
        0, db.count("select count(*) from ai_interview_sessions where account_id=?", owner));
    var existing = create();
    var snapshot = new LinkedHashMap<>(InterviewStudioService.map(existing.get("setup")));
    snapshot.put("difficulty", "INTERMEDIATE");
    db.update(
        "update ai_interview_sessions set setup_json=? where id=?",
        db.stringify(snapshot),
        existing.get("id"));
    join(existing);
    assertEquals("IN_PROGRESS", refresh(existing).get("status"));
  }

  @Test
  void modelSpokenCommandKeepsItsOriginSoTheRelayDoesNotAskTheModelToRepeatItAgain() {
    var s = create();
    var lease = join(s);
    studio.tool(lease, "interviewCommand", Map.of("command", "repeat"), "spoken-repeat-tool");
    var command =
        db.one(
            "select payload from ai_interview_events where session_id=? and kind='COMMAND' and"
                + " text_content='repeat'",
            s.get("id"));
    assertEquals("MODEL_TOOL", db.parse(command.get("payload").toString()).get("source"));
    studio.tool(lease, "interviewCommand", Map.of("command", "repeat"), "spoken-repeat-tool");
    assertEquals(
        1,
        db.count(
            "select count(*) from ai_interview_events where session_id=? and kind='COMMAND' and"
                + " text_content='repeat'",
            s.get("id")));
  }

  private static List<String> authoredSqlRows(Statement statement, String query)
      throws SQLException {
    var result = new ArrayList<String>();
    try (var rows = statement.executeQuery(query)) {
      int columns = rows.getMetaData().getColumnCount();
      while (rows.next()) {
        var values = new ArrayList<String>();
        for (int column = 1; column <= columns; column++) values.add(rows.getString(column));
        result.add(String.join("|", values));
      }
    }
    return result;
  }
}
