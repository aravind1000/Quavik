package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_STUDIO_MEDIA_TEST_URL:jdbc:h2:mem:studio-media;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_STUDIO_MEDIA_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_STUDIO_MEDIA_TEST_PASSWORD:}",
      "GEMINI_API_KEY=synthetic-not-real",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class InterviewStudioMediaIntegrationTest {
  @DynamicPropertySource
  static void guardDisposableDatabase(DynamicPropertyRegistry registry) {
    String url = System.getenv("QUAVIK_STUDIO_MEDIA_TEST_URL");
    if (url != null
        && !url.isBlank()
        && (!url.equals("jdbc:postgresql://127.0.0.1:55439/quavik_disposable_qa")
            || !"quavik_qa".equals(System.getenv("QUAVIK_STUDIO_MEDIA_TEST_USER"))))
      throw new IllegalStateException(
          "Media PostgreSQL tests require the owned disposable database");
  }

  @Autowired Db db;
  @Autowired InterviewStudioService studio;
  @Autowired InterviewCreditService credits;
  @Autowired MockMvc mvc;
  @MockitoBean Clock clock;
  @MockitoBean GeminiLiveProvider provider;
  @MockitoBean GeminiInterviewGateway gateway;
  Instant now;
  String owner, other;
  static final Map<String, Object> READY =
      Map.of("version", 1, "cameraReady", true, "microphoneReady", true);

  @BeforeEach
  void setup() {
    now = Instant.parse("2027-06-15T12:00:00Z");
    when(clock.instant()).thenAnswer(i -> now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(provider.configured()).thenReturn(true);
    when(gateway.configured()).thenReturn(false);
    owner = account();
    other = account();
    credits.sync(owner);
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Synthetic','UTC','LEARNER',true,false,?)",
        id,
        id + "@media.test",
        "fixture",
        now.atOffset(ZoneOffset.UTC));
    return id;
  }

  Map<String, Object> create() {
    return studio.create(
        owner,
        Map.of(
            "clientRequestId",
            Db.id(),
            "aiConsent",
            true,
            "setup",
            Map.of(
                "durationMinutes",
                5,
                "company",
                "Synthetic Forge",
                "role",
                "Queue engineer",
                "targetSkills",
                List.of("Backpressure", "SQL"))));
  }

  Map<String, Object> round(Map<String, Object> s) {
    return InterviewStudioService.map(s.get("currentRound"));
  }

  Map<String, Object> action(Map<String, Object> s, String a, Map<String, Object> d) {
    return studio.action(
        owner,
        s.get("id").toString(),
        Map.of("clientRequestId", Db.id(), "version", s.get("version"), "action", a, "data", d));
  }

  Map<String, Object> refresh(Map<String, Object> s) {
    return studio.detail(owner, s.get("id").toString());
  }

  InterviewStudioService.Lease join(Map<String, Object> s) {
    s =
        action(
            s,
            "join",
            Map.of("authorizedMaxSeconds", round(s).get("maxSeconds"), "deviceCheck", READY));
    var t = studio.ticket(owner, s.get("id").toString(), Map.of("version", s.get("version")));
    var l = studio.consume(owner, t.get("ticket").toString());
    studio.connected(l);
    return l;
  }

  void question(InterviewStudioService.Lease l, String kind, String q) {
    studio.tool(l, "askQuestion", Map.of("question", q, "questionKind", kind));
  }

  @Test
  void missingFalseForgedOrTypingOnlyDevicesCannotCreateHoldAndCrossOwnerCannotJoin()
      throws Exception {
    var s = create();
    assertEquals(true, InterviewStudioService.map(s.get("mediaRequirements")).get("required"));
    for (Object check :
        List.of(
            Map.of(),
            Map.of("version", 1, "cameraReady", false, "microphoneReady", true),
            Map.of("version", 1, "cameraReady", "true", "microphoneReady", true),
            Map.of("version", 1.0, "cameraReady", true, "microphoneReady", true),
            Map.of("version", 1, "cameraReady", true, "microphoneReady", true, "attested", true))) {
      assertThrows(
          RuntimeException.class,
          () ->
              action(
                  s,
                  "join",
                  Map.of(
                      "authorizedMaxSeconds", round(s).get("maxSeconds"), "deviceCheck", check)));
    }
    assertThrows(
        RuntimeException.class,
        () -> action(s, "ready", Map.of("typingAccommodation", true, "deviceCheck", READY)));
    assertThrows(
        RuntimeException.class,
        () ->
            studio.create(
                owner,
                Map.of("clientRequestId", Db.id(), "setup", Map.of("typingAccommodation", true))));
    assertThrows(
        RuntimeException.class,
        () ->
            studio.action(
                other,
                s.get("id").toString(),
                Map.of(
                    "clientRequestId",
                    Db.id(),
                    "version",
                    s.get("version"),
                    "action",
                    "join",
                    "data",
                    Map.of(
                        "authorizedMaxSeconds",
                        round(s).get("maxSeconds"),
                        "deviceCheck",
                        READY))));
    assertEquals(
        0, db.count("select count(*) from interview_credit_holds where account_id=?", owner));
    String body =
        db.stringify(
            Map.of(
                "clientRequestId",
                Db.id(),
                "version",
                s.get("version"),
                "action",
                "ready",
                "data",
                Map.of("deviceCheck", READY)));
    assertEquals(
        403,
        mvc.perform(
                post("/api/interview-studio/sessions/" + s.get("id") + "/actions")
                    .with(user(owner))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(body))
            .andReturn()
            .getResponse()
            .getStatus());
  }

  @Test
  void staleMediaLossPausesOnceWithoutBillingSetupAndResumeNeedsFreshReadiness() {
    var s = create();
    var l = join(s);
    now = now.plusSeconds(6);
    studio.heartbeat(l);
    var body =
        Map.<String, Object>of(
            "clientRequestId",
            Db.id(),
            "version",
            s.get("version"),
            "action",
            "media_lost",
            "data",
            Map.of(
                "deviceCheck",
                Map.of("version", 1, "cameraReady", false, "microphoneReady", true)));
    var paused = studio.action(owner, s.get("id").toString(), body);
    assertEquals("PAUSED", paused.get("status"));
    assertEquals(0, round(paused).get("activeSeconds"));
    assertEquals(
        paused.get("version"), studio.action(owner, s.get("id").toString(), body).get("version"));
    assertEquals(
        1,
        db.count(
            "select count(*) from ai_interview_events where session_id=? and kind='MEDIA_LOST'",
            s.get("id")));
    assertThrows(RuntimeException.class, () -> studio.heartbeat(l));
    assertThrows(
        RuntimeException.class,
        () -> action(paused, "resume", Map.of("authorizedMaxSeconds", round(s).get("maxSeconds"))));
    assertThrows(
        RuntimeException.class, () -> action(paused, "text_answer", Map.of("text", "bypass")));
    var resumed =
        action(
            paused,
            "resume",
            Map.of("authorizedMaxSeconds", round(s).get("maxSeconds"), "deviceCheck", READY));
    assertEquals("JOINING", resumed.get("status"));
  }

  @Test
  void lossAfterOutputCheckpointsOnlyActualSecondsAndRevokesTicket() {
    var s = create();
    var l = join(s);
    studio.firstOutput(l);
    now = now.plusSeconds(7);
    var paused =
        action(
            refresh(s),
            "media_lost",
            Map.of(
                "deviceCheck",
                Map.of("version", 1, "cameraReady", true, "microphoneReady", false)));
    assertEquals(7, round(paused).get("activeSeconds"));
    assertNull(InterviewStudioService.map(paused.get("mediaRequirements")).get("lastConfirmedAt"));
    now = now.plusSeconds(45);
    assertEquals(7, round(refresh(s)).get("activeSeconds"));
  }

  @Test
  void requiredReadinessExpiresForTicketButLegacySessionsRemainReadableAndJoinable() {
    var s = create();
    var joining =
        action(
            s,
            "join",
            Map.of("authorizedMaxSeconds", round(s).get("maxSeconds"), "deviceCheck", READY));
    now = now.plusSeconds(61);
    assertThrows(
        RuntimeException.class,
        () ->
            studio.ticket(
                owner, s.get("id").toString(), Map.of("version", joining.get("version"))));
    action(refresh(s), "pause", Map.of());
    var legacy = create();
    db.update(
        "update ai_interview_sessions set media_policy='LEGACY_OPTIONAL' where id=?",
        legacy.get("id"));
    assertEquals(
        false,
        InterviewStudioService.map(refresh(legacy).get("mediaRequirements")).get("required"));
    assertThrows(
        RuntimeException.class,
        () ->
            action(
                legacy, "join", Map.of("authorizedMaxSeconds", round(legacy).get("maxSeconds"))));
    var upgraded =
        action(
            legacy,
            "join",
            Map.of("authorizedMaxSeconds", round(legacy).get("maxSeconds"), "deviceCheck", READY));
    assertEquals("JOINING", upgraded.get("status"));
    assertEquals(
        true, InterviewStudioService.map(upgraded.get("mediaRequirements")).get("required"));
  }

  @Test
  void pendingQuestionGroundingAndPerMainDepthAreEnforcedWithoutLosingLateAnswer() {
    var s = create();
    var l = join(s);
    question(l, "WARMUP", "What queue experience can you describe?");
    assertThrows(
        RuntimeException.class, () -> question(l, "MAIN", "How do you bound queue growth?"));
    studio.transcript(l, "LEARNER", "I built a BOUNDED queue with backpressure.");
    question(l, "MAIN", "How do you bound queue growth?");
    for (int i = 0; i < 3; i++) {
      studio.transcript(
          l, "LEARNER", "I use a bounded queue, rejecting work when capacity is reached " + i);
      if (i == 0)
        assertThrows(
            RuntimeException.class,
            () ->
                studio.tool(
                    l,
                    "askQuestion",
                    Map.of(
                        "question",
                        "What about a made-up event?",
                        "questionKind",
                        "FOLLOW_UP",
                        "groundedIn",
                        "ANSWER",
                        "evidenceQuote",
                        "invented achievement")));
      studio.tool(
          l,
          "askQuestion",
          Map.of(
              "question",
              "What if bounded queue capacity changes " + i + "?",
              "questionKind",
              "FOLLOW_UP",
              "groundedIn",
              "ANSWER",
              "evidenceQuote",
              "BOUNDED, queue"));
    }
    studio.transcript(l, "LEARNER", "I would maintain the bounded queue invariant under load.");
    assertThrows(
        RuntimeException.class,
        () ->
            studio.tool(
                l,
                "askQuestion",
                Map.of(
                    "question",
                    "An unnecessary fourth probe?",
                    "questionKind",
                    "FOLLOW_UP",
                    "groundedIn",
                    "ANSWER",
                    "evidenceQuote",
                    "bounded queue")));
    question(l, "MAIN", "How would you measure query fanout?");
    assertEquals(
        6, db.count("select count(*) from ai_interview_questions where round_id=?", l.round()));
    var context =
        studio.providerContext(
            studio.owned(owner, s.get("id").toString(), false),
            studio.round(studio.owned(owner, s.get("id").toString(), false)));
    var events = (List<?>) context.get("recentEvents");
    long previous = 0;
    for (Object raw : events) {
      var e = InterviewStudioService.map(raw);
      long seq = ((Number) e.get("sequenceNo")).longValue();
      assertTrue(seq > previous);
      previous = seq;
      assertNotNull(e.get("roundId"));
    }
    assertEquals(
        "Synthetic Forge", InterviewStudioService.map(context.get("setup")).get("company"));
  }

  @Test
  void realSavedCodeGroundingIsRequiredAndQuestionReplayIsIdempotent() {
    var s = create();
    var l = join(s);
    question(l, "WARMUP", "What have you built?");
    studio.transcript(l, "LEARNER", "I wrote a queue and verified its overflow handling.");
    question(l, "MAIN", "Please discuss the queue implementation.");
    studio.transcript(l, "LEARNER", "I guard the left index before updating the window.");
    var args =
        Map.<String, Object>of(
            "question",
            "How is lo bounded?",
            "questionKind",
            "FOLLOW_UP",
            "groundedIn",
            "CODE",
            "evidenceQuote",
            "lo");
    assertThrows(
        RuntimeException.class, () -> studio.tool(l, "askQuestion", args, "code-question"));
    studio.saveArtifact(
        owner,
        s.get("id").toString(),
        "CODE",
        Map.of(
            "version",
            0,
            "content",
            Map.of("language", "java", "code", "int lo = 0; // current learner source")));
    var first = studio.tool(l, "askQuestion", args, "code-question");
    assertEquals(first, studio.tool(l, "askQuestion", args, "code-question"));
    assertEquals(
        3, db.count("select count(*) from ai_interview_questions where round_id=?", l.round()));
    assertThrows(
        RuntimeException.class,
        () ->
            studio.tool(
                l,
                "askQuestion",
                Map.of(
                    "question",
                    "Camera looks nervous?",
                    "questionKind",
                    "FOLLOW_UP",
                    "groundedIn",
                    "CAMERA",
                    "evidenceQuote",
                    "nervous")));
  }

  @Test
  void tokenSnapshotsDoNotAccumulateIntoAnArtificialFourQuestionLimit() {
    var s = create();
    var l = join(s);
    for (int i = 1; i <= 17; i++)
      assertTrue(
          studio.providerUsage(
              l,
              i,
              Map.of(
                  "promptTokenCount", 8000, "responseTokenCount", 2000, "totalTokenCount", 10000)));
    assertFalse(
        studio.providerUsage(
            l,
            18,
            Map.of(
                "promptTokenCount", 40000, "responseTokenCount", 2000, "totalTokenCount", 42000)));
    assertEquals(
        18, db.count("select count(*) from ai_interview_usage where round_id=?", l.round()));
    assertEquals(0, round(refresh(s)).get("activeSeconds"));
    assertThrows(
        RuntimeException.class, () -> studio.providerUsage(l, 19, Map.of("totalTokenCount", -1)));
  }

  @Test
  void futureWelcomeClaimAndSeedOffersAreRealIdempotentAndOldClaimsAreNotReminted() {
    assertEquals(1800L, ((Number) credits.wallet(owner).get("availableSeconds")).longValue());
    credits.sync(owner);
    assertEquals(
        1,
        db.count(
            "select count(*) from interview_credit_lots where account_id=? and"
                + " source_kind='WELCOME'",
            owner));
    db.update(
        "update interview_credit_lots set granted_seconds=900 where account_id=? and"
            + " source_kind='WELCOME'",
        owner);
    db.update(
        "update interview_credit_ledger set amount_seconds=900 where account_id=? and kind='GRANT'",
        owner);
    credits.sync(owner);
    assertEquals(900L, ((Number) credits.wallet(owner).get("availableSeconds")).longValue());
    credits.run();
    credits.run();
    var packs =
        db.rows(
            "select c.id,c.credit_seconds,p.price_minor,p.currency,c.provider_mode,c.enabled from"
                + " interview_credit_packs c join products p on p.id=c.product_id where c.id in"
                + " ('practice-30-test','practice-90-test','practice-240-test') order by"
                + " c.credit_seconds");
    assertEquals(3, packs.size());
    int[] seconds = {1800, 5400, 14400}, prices = {17900, 44900, 99900};
    for (int i = 0; i < 3; i++) {
      assertEquals(seconds[i], packs.get(i).get("creditSeconds"));
      assertEquals(prices[i], packs.get(i).get("priceMinor"));
      assertEquals("INR", packs.get(i).get("currency"));
      assertEquals("TEST", packs.get(i).get("providerMode"));
      assertEquals(true, packs.get(i).get("enabled"));
    }
    assertEquals(
        0,
        db.count(
            "select count(*) from interview_credit_packs where enabled=true and id in"
                + " ('practice-15-test','practice-45-test','practice-120-test')"));
  }

  @Test
  void resumedLegacyRoundGetsNewQuestionBudgetWithoutInventingHistoricalWarmup() {
    var s = create();
    db.update(
        "update ai_interview_sessions set media_policy='LEGACY_OPTIONAL' where id=?", s.get("id"));
    db.update(
        "update ai_interview_rounds set question_count=4,current_question='Retained fourth"
            + " question' where id=?",
        round(s).get("id"));
    db.update(
        "update ai_interview_rounds set provider_handle='old-tool-config-handle' where id=?",
        round(s).get("id"));
    var l = join(s);
    assertNull(l.handle());
    assertEquals(true, l.context().get("continuingRound"));
    assertEquals("Retained fourth question", round(refresh(s)).get("currentQuestion"));
    studio.transcript(
        l, "LEARNER", "My retained fourth answer describes a bounded transaction boundary.");
    question(l, "MAIN", "Which transaction boundary fails under retries?");
    assertEquals(
        5,
        db.one("select question_count from ai_interview_rounds where id=?", l.round())
            .get("questionCount"));
    assertEquals(
        1,
        db.count(
            "select count(*) from ai_interview_questions where round_id=? and kind='MAIN'",
            l.round()));
    assertEquals(
        0,
        db.count(
            "select count(*) from ai_interview_questions where round_id=? and kind='WARMUP'",
            l.round()));
    assertEquals(
        1,
        db.count(
            "select count(*) from ai_interview_events where session_id=? and"
                + " kind='MEDIA_POLICY_UPGRADED'",
            s.get("id")));
  }

  @Test
  void privateQuestionAndUsageExportIsOwnerJoinedAndNeverIncludesLeaseSecrets() throws Exception {
    var s = create();
    var l = join(s);
    question(l, "WARMUP", "Owner-only question marker " + s.get("id"));
    studio.providerUsage(l, 1, Map.of("promptTokenCount", 500, "totalTokenCount", 600));
    String own =
        mvc.perform(get("/api/export").with(user(owner)))
            .andReturn()
            .getResponse()
            .getContentAsString();
    String theirs =
        mvc.perform(get("/api/export").with(user(other)))
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertTrue(own.contains("studioQuestions"));
    assertTrue(own.contains("Owner-only question marker"));
    assertTrue(own.contains("studioProviderUsage"));
    assertFalse(own.contains(l.token()));
    assertFalse(own.contains("connectionKey"));
    assertFalse(theirs.contains("Owner-only question marker"));
    assertFalse(theirs.contains(l.round()));
  }

  @Test
  void deletionAndRetentionEraseNewPrivateEvidenceWhileKeepingFinancialAudit() {
    var s = create();
    var l = join(s);
    question(l, "WARMUP", "Private question and exact answer evidence");
    studio.providerUsage(l, 1, Map.of("totalTokenCount", 600));
    assertThrows(RuntimeException.class, () -> studio.delete(other, s.get("id").toString()));
    assertEquals(
        1, db.count("select count(*) from ai_interview_questions where round_id=?", l.round()));
    studio.delete(owner, s.get("id").toString());
    assertEquals(
        0, db.count("select count(*) from ai_interview_questions where round_id=?", l.round()));
    assertEquals(
        0, db.count("select count(*) from ai_interview_usage where round_id=?", l.round()));
    assertEquals(
        1, db.count("select count(*) from interview_credit_holds where account_id=?", owner));
    assertEquals(
        1, db.count("select count(*) from interview_credit_lots where account_id=?", owner));
    var retained = create();
    var lease = join(retained);
    question(lease, "WARMUP", "Expired private context");
    studio.providerUsage(lease, 1, Map.of("totalTokenCount", 500));
    action(refresh(retained), "end", Map.of("confirmed", true));
    db.update(
        "update ai_interview_sessions set updated_at=? where id=?",
        now.minus(Duration.ofDays(91)).atOffset(ZoneOffset.UTC),
        retained.get("id"));
    studio.cleanupRetention();
    assertEquals(
        0, db.count("select count(*) from ai_interview_questions where round_id=?", lease.round()));
    assertEquals(
        0, db.count("select count(*) from ai_interview_usage where round_id=?", lease.round()));
    assertThrows(RuntimeException.class, () -> refresh(retained));
  }

  @Test
  void reconnectTextContextKeepsRealTranscriptAndBoardNotesWithoutEncodedImageWaste() {
    var s = create();
    var l = join(s);
    studio.transcript(
        l, "LEARNER", "I placed a durable queue between the API and worker to absorb bursts.");
    db.update(
        "insert into"
            + " ai_interview_artifacts(id,session_id,round_id,kind,content,version,created_at,updated_at)"
            + " values(?,?,?,'WHITEBOARD',?,1,?,?)",
        Db.id(),
        s.get("id"),
        l.round(),
        db.stringify(
            Map.of(
                "pngDataUrl",
                "data:image/png;base64," + "a".repeat(160000),
                "board",
                Map.of("notes", "API -> durable queue -> worker"),
                "explanation",
                "Bounded retries and a dead-letter path")),
        now.atOffset(ZoneOffset.UTC),
        now.atOffset(ZoneOffset.UTC));
    var stored = studio.owned(owner, s.get("id").toString(), false);
    var context = studio.providerContext(stored, studio.round(stored));
    String json = db.stringify(context);
    assertFalse(json.contains("pngDataUrl"));
    assertFalse(json.contains("base64"));
    assertTrue(json.contains("absorb bursts"));
    assertTrue(json.contains("durable queue"));
    assertTrue(json.contains("dead-letter path"));
    assertEquals(1, ((List<?>) context.get("recentEvents")).size());
    assertTrue(
        db.one("select content from ai_interview_artifacts where round_id=?", l.round())
            .get("content")
            .toString()
            .contains("pngDataUrl"));
  }

  @Test
  void genuineHanddrawnArtifactReferenceNeedsCurrentOwnedVersionAndNeverAnInventedQuote() {
    var s = create();
    var l = join(s);
    question(l, "WARMUP", "What architecture have you drawn?");
    studio.transcript(l, "LEARNER", "I have drawn a queue and a worker with bounded retries.");
    question(l, "MAIN", "How do the queue and worker communicate?");
    studio.tool(
        l, "openWhiteboardTask", Map.of("taskId", studio.task("WHITEBOARD", "java").get("id")));
    var blank = Map.of("version", 1, "objects", List.of(), "notes", "");
    studio.saveArtifact(
        owner,
        s.get("id").toString(),
        "WHITEBOARD",
        Map.of("content", Map.of("board", blank, "explanation", "")));
    var artifact =
        db.one("select id,version from ai_interview_artifacts where round_id=?", l.round());
    String id = artifact.get("id").toString();
    studio.transcript(
        l, "LEARNER", "The diagram shows my queue boundary and the worker retry path.");
    var proposal =
        new LinkedHashMap<String, Object>(
            Map.of(
                "question",
                "Where does the drawn retry path terminate?",
                "questionKind",
                "FOLLOW_UP",
                "groundedIn",
                "WHITEBOARD",
                "artifactId",
                id,
                "artifactVersion",
                1));
    assertThrows(RuntimeException.class, () -> studio.tool(l, "askQuestion", proposal));
    var drawing =
        Map.of(
            "version",
            1,
            "objects",
            List.of(
                Map.of(
                    "id",
                    "handdrawn-stroke",
                    "type",
                    "stroke",
                    "color",
                    "ink",
                    "width",
                    2,
                    "points",
                    List.of(List.of(20, 20), List.of(75, 95), List.of(130, 20)))),
            "notes",
            "");
    studio.saveArtifact(
        owner,
        s.get("id").toString(),
        "WHITEBOARD",
        Map.of("expectedVersion", 1, "content", Map.of("board", drawing, "explanation", "")));
    assertThrows(RuntimeException.class, () -> studio.tool(l, "askQuestion", proposal));
    proposal.put("artifactVersion", 2);
    proposal.put("artifactId", Db.id());
    assertThrows(RuntimeException.class, () -> studio.tool(l, "askQuestion", proposal));
    proposal.put("artifactId", id);
    proposal.remove("artifactVersion");
    assertThrows(RuntimeException.class, () -> studio.tool(l, "askQuestion", proposal));
    proposal.put("artifactVersion", 2);
    var accepted = studio.tool(l, "askQuestion", proposal, "drawn-reference");
    assertEquals("ARTIFACT_REFERENCE", accepted.get("groundingMethod"));
    assertNull(accepted.get("evidenceQuote"));
    assertEquals(id, accepted.get("artifactId"));
    assertEquals(2, accepted.get("artifactVersion"));
    var audit =
        db.one(
            "select payload from ai_interview_events where round_id=? and kind='TOOL_ACCEPTED' and"
                + " text_content='askQuestion' order by sequence_no desc limit 1",
            l.round());
    assertTrue(audit.get("payload").toString().contains("ARTIFACT_REFERENCE"));
    assertNull(
        db.one(
                "select evidence_quote from ai_interview_questions where round_id=? and"
                    + " kind='FOLLOW_UP'",
                l.round())
            .get("evidenceQuote"));
  }

  @Test
  void sourceReferenceRejectsBlankAndOtherRoundSourceButAllowsActualCurrentCode() {
    var s = create();
    var l = join(s);
    question(l, "WARMUP", "Which source have you prepared?");
    studio.transcript(l, "LEARNER", "I prepared a window function to maintain bounded cost.");
    question(l, "MAIN", "Please explain your window invariant.");
    studio.tool(l, "openCodingTask", Map.of("taskId", studio.task("CODE", "java").get("id")));
    studio.saveArtifact(
        owner,
        s.get("id").toString(),
        "CODE",
        Map.of("content", Map.of("language", "java", "code", "  ")));
    var artifact =
        db.one("select id,version from ai_interview_artifacts where round_id=?", l.round());
    studio.transcript(l, "LEARNER", "I move lo while the accumulated cost is above the budget.");
    var proposal =
        new LinkedHashMap<String, Object>(
            Map.of(
                "question",
                "Which boundary protects the saved window?",
                "questionKind",
                "FOLLOW_UP",
                "groundedIn",
                "CODE",
                "artifactId",
                artifact.get("id"),
                "artifactVersion",
                1));
    assertThrows(RuntimeException.class, () -> studio.tool(l, "askQuestion", proposal));
    studio.saveArtifact(
        owner,
        s.get("id").toString(),
        "CODE",
        Map.of(
            "expectedVersion",
            1,
            "content",
            Map.of("language", "java", "code", "int lo=0; while (sum>budget) sum-=cost[lo++];")));
    var otherSession =
        studio.create(
            other, Map.of("clientRequestId", Db.id(), "setup", Map.of("durationMinutes", 5)));
    studio.saveArtifact(
        other,
        otherSession.get("id").toString(),
        "CODE",
        Map.of("content", Map.of("language", "java", "code", "int foreignOnly = 1;")));
    var foreign =
        db.one("select id from ai_interview_artifacts where session_id=?", otherSession.get("id"));
    proposal.put("artifactVersion", 2);
    proposal.put("artifactId", foreign.get("id"));
    assertThrows(RuntimeException.class, () -> studio.tool(l, "askQuestion", proposal));
    proposal.put("artifactId", artifact.get("id"));
    var accepted = studio.tool(l, "askQuestion", proposal);
    assertEquals("ARTIFACT_REFERENCE", accepted.get("groundingMethod"));
    assertEquals(2, accepted.get("artifactVersion"));
    assertFalse(db.stringify(accepted).contains("foreignOnly"));
  }
}
