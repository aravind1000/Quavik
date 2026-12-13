package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.FileTime;
import java.util.*;
import java.util.concurrent.*;
import org.apache.pdfbox.pdmodel.*;
import org.apache.pdfbox.pdmodel.font.*;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.request.AbstractMockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:studio-content;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "quavik.interview-studio-jobs-enabled=false",
      "quavik.interview-studio-upload-dir=./target/studio-content-uploads"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class InterviewStudioContentIntegrationTest {
  @Autowired Db db;
  @Autowired MockMvc mvc;
  @Autowired InterviewStudioContentService content;
  @Autowired InterviewStudioResumeService resumes;
  @Autowired InterviewStudioReportService reports;
  @Autowired InterviewStudioEvaluationService evaluation;
  @Autowired InterviewStudioProfileService profileService;
  @Autowired ContentService learningContent;
  @Autowired InterviewResumeStorage resumeStorage;
  @Autowired PlatformTransactionManager transactions;
  @MockitoBean GeminiInterviewGateway gemini;
  final Set<String> owners = new HashSet<>();
  String ip;

  @BeforeEach
  void setup() {
    ip = "studio-content-" + Db.id();
    when(gemini.configured()).thenReturn(true);
    when(gemini.model()).thenReturn("mock-gemini-evidence");
  }

  @AfterEach
  void cleanup() {
    for (String owner : owners)
      for (var row : db.rows("select id from interview_studio_resumes where account_id=?", owner))
        resumes.delete(owner, row.get("id").toString());
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Synthetic studio learner','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-real-password",
        Db.now());
    owners.add(id);
    return id;
  }

  <T extends AbstractMockHttpServletRequestBuilder<T>> T own(T r, String owner) {
    return r.with(user(owner).roles("LEARNER"))
        .with(
            req -> {
              req.setRemoteAddr(ip);
              return req;
            });
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder r, Object b) {
    return r.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(b));
  }

  Map<String, Object> result(RequestBuilder r, int status) throws Exception {
    return db.parse(
        mvc.perform(r)
            .andExpect(status().is(status))
            .andReturn()
            .getResponse()
            .getContentAsString());
  }

  Map<String, Object> profile() {
    var b = InterviewStudioProfileService.empty();
    b.put(
        "summary",
        "I build fictional backend services and explain deterministic correctness checks.");
    b.put("targetRole", "Backend engineer");
    b.put("skills", List.of("Java", "SQL"));
    return b;
  }

  @Test
  void originalBlueprintSeedIsUsefulAndIdempotent() {
    var seedIds =
        Set.of(
            "backend-foundations",
            "tech-intermediate",
            "tech-advanced",
            "management-beginner",
            "management-intermediate",
            "management-advanced",
            "general-beginner",
            "general-intermediate",
            "general-advanced");
    var all = content.adminList().stream().filter(b -> seedIds.contains(b.get("id"))).toList();
    assertEquals(9, all.size());
    assertEquals(
        seedIds, all.stream().map(b -> b.get("id")).collect(java.util.stream.Collectors.toSet()));
    assertEquals(3, all.stream().filter(b -> b.get("category").equals("TECH")).count());
    for (var b : all) {
      var rounds = InterviewStudioValues.objects(b.get("rounds"), 5);
      assertTrue(rounds.size() >= 3);
      for (var r : rounds)
        assertTrue(InterviewStudioValues.objects(r.get("criteria"), 8).size() >= 3);
      assertTrue((Boolean) b.get("generic"));
    }
    int before = db.count("select count(*) from interview_studio_blueprint_versions");
    content.run(null);
    assertEquals(before, db.count("select count(*) from interview_studio_blueprint_versions"));
  }

  @Test
  void privateProfileApprovalOwnershipCasAndValidationAreEnforced() throws Exception {
    String a = account(), b = account();
    var created = result(json(own(post("/api/interview-studio/profiles"), a), profile()), 200);
    String id = created.get("id").toString();
    assertEquals(false, created.get("approved"));
    assertThrows(
        org.springframework.web.server.ResponseStatusException.class,
        () -> content.approvedProfile(a, id));
    mvc.perform(own(get("/api/interview-studio/profiles/" + id), b))
        .andExpect(status().isNotFound());
    var update = profile();
    update.put("expectedVersion", 0);
    update.put("approved", true);
    var approved = result(json(own(put("/api/interview-studio/profiles/" + id), a), update), 200);
    assertEquals(1, ((Number) approved.get("version")).intValue());
    assertEquals("Backend engineer", content.approvedProfile(a, id).get("targetRole"));
    assertFalse(content.approvedProfile(a, id).containsKey("sourceResumeId"));
    mvc.perform(json(own(put("/api/interview-studio/profiles/" + id), a), update))
        .andExpect(status().isConflict());
    mvc.perform(json(own(put("/api/interview-studio/profiles/" + id), b), update))
        .andExpect(status().isNotFound());
    mvc.perform(own(delete("/api/interview-studio/profiles/" + id), b).with(csrf()))
        .andExpect(status().isNotFound());
    mvc.perform(
            own(post("/api/interview-studio/profiles"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(profile())))
        .andExpect(status().isForbidden());
    var invalid = profile();
    invalid.put("yearsExperience", "3");
    mvc.perform(json(own(post("/api/interview-studio/profiles"), a), invalid))
        .andExpect(status().isBadRequest());
    assertEquals(
        1, db.count("select count(*) from interview_studio_profiles where account_id=?", a));
  }

  byte[] pdf(int pages) throws Exception {
    try (var doc = new PDDocument();
        var out = new ByteArrayOutputStream()) {
      for (int i = 0; i < pages; i++) {
        var page = new PDPage();
        doc.addPage(page);
        try (var stream = new PDPageContentStream(doc, page)) {
          stream.beginText();
          stream.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
          stream.newLineAtOffset(40, 700);
          stream.showText("Skills: Java, SQL");
          stream.newLineAtOffset(0, -20);
          stream.showText("Summary");
          stream.newLineAtOffset(0, -20);
          stream.showText("Original synthetic resume text for private extraction.");
          stream.endText();
        }
      }
      doc.save(out);
      return out.toByteArray();
    }
  }

  @Test
  void pdfExtractionIsRealPrivateIdempotentAndRequiresExplicitApproval() throws Exception {
    String a = account(), b = account();
    byte[] bytes = pdf(1);
    var file =
        new MockMultipartFile("file", "../../fictional-resume.pdf", "application/pdf", bytes);
    var queued =
        result(own(multipart("/api/interview-studio/resumes").file(file).with(csrf()), a), 202);
    String id = queued.get("id").toString();
    assertEquals("QUEUED", queued.get("status"));
    assertFalse(queued.get("fileName").toString().contains("/"));
    resumes.runOne();
    var parsed = result(own(get("/api/interview-studio/resumes/" + id), a), 200);
    assertEquals("REVIEW_REQUIRED", parsed.get("status"));
    assertTrue(parsed.get("extractedText").toString().contains("Skills: Java, SQL"));
    var p = result(own(get("/api/interview-studio/profiles/" + parsed.get("profileId")), a), 200);
    assertEquals(false, p.get("approved"));
    assertEquals(List.of("Java", "SQL"), p.get("skills"));
    assertNull(p.get("yearsExperience"));
    var duplicate =
        result(own(multipart("/api/interview-studio/resumes").file(file).with(csrf()), a), 202);
    assertEquals(id, duplicate.get("id"));
    mvc.perform(own(get("/api/interview-studio/resumes/" + id), b))
        .andExpect(status().isNotFound());
    mvc.perform(own(delete("/api/interview-studio/resumes/" + id), b).with(csrf()))
        .andExpect(status().isNotFound());
    resumes.delete(a, id);
    assertEquals(0, db.count("select count(*) from interview_studio_resumes where id=?", id));
    assertNull(
        result(own(get("/api/interview-studio/profiles/" + p.get("id")), a), 200)
            .get("sourceResumeId"));
  }

  @Test
  void docxTextIsExtractedButOversizedAndOverPageLimitFilesNeverBecomeProfiles() throws Exception {
    String a = account();
    byte[] bytes;
    try (var doc = new XWPFDocument();
        var out = new ByteArrayOutputStream()) {
      doc.createParagraph().createRun().setText("Skills: Java, PostgreSQL");
      doc.createParagraph().createRun().setText("Fictional project: a bounded retry simulator.");
      doc.write(out);
      bytes = out.toByteArray();
    }
    var q =
        resumes.upload(
            a, new MockMultipartFile("file", "resume.docx", "application/octet-stream", bytes));
    resumes.runOne();
    assertTrue(
        resumes
            .get(a, q.get("id").toString())
            .get("extractedText")
            .toString()
            .contains("PostgreSQL"));
    var large = new MockMultipartFile("file", "large.pdf", "application/pdf", new byte[2097153]);
    mvc.perform(own(multipart("/api/interview-studio/resumes").file(large).with(csrf()), a))
        .andExpect(status().isPayloadTooLarge());
    var tooMany =
        resumes.upload(a, new MockMultipartFile("file", "long.pdf", "application/pdf", pdf(21)));
    resumes.runOne();
    assertEquals("FAILED", resumes.get(a, tooMany.get("id").toString()).get("status"));
    assertNull(resumes.get(a, tooMany.get("id").toString()).get("profileId"));
  }

  @Test
  void adminBlueprintDraftPublishEditArchivePreservesLiveVersionAndAudit() throws Exception {
    String admin = account(), learner = account(), id = "qa-blueprint-" + Db.id();
    var draft = db.parse(db.stringify(content.published("backend-foundations")));
    draft.put("id", id);
    draft.put("title", "Original QA rubric blueprint");
    var adminRequest =
        post("/api/admin/interview-studio/blueprints").with(user(admin).roles("ADMIN"));
    var created = result(json(adminRequest, draft), 200);
    assertEquals("DRAFT", created.get("publication"));
    mvc.perform(own(get("/api/interview-studio/blueprints/" + id), learner))
        .andExpect(status().isNotFound());
    mvc.perform(json(own(post("/api/admin/interview-studio/blueprints"), learner), draft))
        .andExpect(status().isForbidden());
    result(
        json(
            post("/api/admin/interview-studio/blueprints/" + id + "/publish")
                .with(user(admin).roles("ADMIN")),
            Map.of("expectedVersion", 1)),
        200);
    assertEquals(1, content.published(id).get("version"));
    draft.put("expectedVersion", 1);
    draft.put("title", "Revised private draft");
    result(
        json(
            put("/api/admin/interview-studio/blueprints/" + id).with(user(admin).roles("ADMIN")),
            draft),
        200);
    assertEquals("Original QA rubric blueprint", content.published(id).get("title"));
    mvc.perform(
            json(
                put("/api/admin/interview-studio/blueprints/" + id)
                    .with(user(admin).roles("ADMIN")),
                draft))
        .andExpect(status().isConflict());
    result(
        json(
            post("/api/admin/interview-studio/blueprints/" + id + "/archive")
                .with(user(admin).roles("ADMIN")),
            Map.of("expectedVersion", 2)),
        200);
    assertThrows(
        org.springframework.web.server.ResponseStatusException.class, () -> content.published(id));
    assertEquals(
        1,
        db.count(
            "select count(*) from audit_events where content_id=? and"
                + " action='STUDIO_BLUEPRINT_ARCHIVED'",
            id));
  }

  Map<String, String> fixture(String owner, boolean transcript) {
    String session = Db.id(), round = Db.id(), event = Db.id();
    var blueprint = content.published("backend-foundations");
    var definition = InterviewStudioValues.objects(blueprint.get("rounds"), 5).getFirst();
    db.update(
        "insert into"
            + " ai_interview_sessions(id,account_id,title,status,version,setup_json,blueprint_json,current_round,next_sequence,ai_consent,retention_days,created_at,updated_at,create_key,create_hash)"
            + " values(?,?,?,'COMPLETED',2,'{}',?,0,2,true,90,?,?,?,?)",
        session,
        owner,
        "Synthetic evidence fixture",
        db.stringify(blueprint),
        Db.now(),
        Db.now(),
        Db.id(),
        Db.hash(session));
    db.update(
        "insert into"
            + " ai_interview_rounds(id,session_id,position,title,status,active_seconds,max_seconds,task_kind,current_question,rubric_json,task_json)"
            + " values(?,?,0,?,'COMPLETED',120,900,'TEXT',?,?, '{}')",
        round,
        session,
        definition.get("title"),
        "Explain one shared invariant, a boundary test and an alternative.",
        db.stringify(definition.get("criteria")));
    if (transcript)
      db.update(
          "insert into"
              + " ai_interview_events(id,session_id,round_id,sequence_no,kind,role,text_content,payload,created_at)"
              + " values(?,?,?,1,'TRANSCRIPT','user',?,'{}',?)",
          event,
          session,
          round,
          "I used a conditional update and checked affected-row count. Two coordinated connections"
              + " verify that the final seat is reserved once; a local lock cannot coordinate"
              + " processes.",
          Db.now());
    return Map.of("session", session, "round", round, "event", event);
  }

  Map<String, Object> response(String evidence) {
    return Map.of(
        "summary",
        "The supplied explanation includes an invariant and an explicit boundary.",
        "criteria",
        List.of("contract", "reasoning", "validation", "tradeoffs").stream()
            .map(
                id ->
                    Map.of(
                        "criterionId",
                        id,
                        "score",
                        8,
                        "evidenceIds",
                        List.of(evidence),
                        "rationale",
                        "The cited learner transcript states a concrete assumption and validation"
                            + " boundary."))
            .toList());
  }

  @Test
  void structuredGeminiEvaluationUsesActualEvidenceAndDeterministicWeightsWithoutTestClaims() {
    String a = account();
    var f = fixture(a, true);
    when(gemini.structured(anyString(), anyMap(), anyMap(), anyList()))
        .thenReturn(response(f.get("event")));
    var result = evaluation.evaluateRound(a, f.get("session"), f.get("round"));
    assertEquals(8.0, result.get("score"));
    assertEquals("ADVANCE", result.get("outcome"));
    assertEquals("REVIEWED", result.get("evidenceStatus"));
    assertFalse(db.stringify(result).contains("\"evidenceStatus\":\"TESTED\""));
    var captured = org.mockito.ArgumentCaptor.forClass(Map.class);
    verify(gemini).structured(anyString(), captured.capture(), anyMap(), anyList());
    String input = db.stringify(captured.getValue());
    assertTrue(input.contains(f.get("event")));
    assertFalse(input.contains("accountId"));
    assertFalse(input.contains("password"));
    assertThrows(
        org.springframework.web.server.ResponseStatusException.class,
        () -> evaluation.evaluateRound(account(), f.get("session"), f.get("round")));
  }

  @Test
  void unknownEvidenceAndMissingProviderNeverGeneratePassingScores() {
    String a = account();
    var f = fixture(a, true);
    when(gemini.structured(anyString(), anyMap(), anyMap(), anyList()))
        .thenReturn(response(Db.id()));
    var result = evaluation.evaluateRound(a, f.get("session"), f.get("round"));
    assertNull(result.get("score"));
    assertEquals("INSUFFICIENT_EVIDENCE", result.get("outcome"));
    when(gemini.configured()).thenReturn(false);
    var unavailable = evaluation.evaluateRound(a, f.get("session"), f.get("round"));
    assertEquals(false, unavailable.get("available"));
    assertEquals("EVALUATION_UNAVAILABLE", unavailable.get("errorCode"));
    assertNull(unavailable.get("score"));
  }

  @Test
  void reportJobsAreOwnerScopedSnapshotIdempotentAndNeverCallOrRebillGemini() throws Exception {
    String a = account(), b = account();
    var f = fixture(a, true);
    String privateProviderHandle = "synthetic-provider-resumption-secret-" + Db.id(),
        privateLease = Db.id();
    db.update(
        "update ai_interview_rounds set provider_handle=?,lease_token=? where id=?",
        privateProviderHandle,
        privateLease,
        f.get("round"));
    when(gemini.structured(anyString(), anyMap(), anyMap(), anyList()))
        .thenReturn(response(f.get("event")));
    var evaluated = evaluation.evaluateRound(a, f.get("session"), f.get("round"));
    db.update(
        "update ai_interview_rounds set evaluation_json=?,outcome='ADVANCE' where id=?",
        db.stringify(evaluated),
        f.get("round"));
    clearInvocations(gemini);
    int ledger = db.count("select count(*) from interview_credit_ledger");
    String key = Db.id();
    var job = reports.request(a, f.get("session"), Map.of("clientRequestId", key));
    assertEquals(
        job.get("id"),
        reports.request(a, f.get("session"), Map.of("clientRequestId", key)).get("id"));
    assertEquals(
        job.get("id"),
        reports.request(a, f.get("session"), Map.of("clientRequestId", Db.id())).get("id"));
    reports.runOne();
    var ready = reports.job(a, job.get("id").toString());
    assertEquals("COMPLETED", ready.get("status"));
    var report = InterviewStudioValues.map(ready.get("result"));
    assertEquals(8.0, ((Number) report.get("overallScore")).doubleValue());
    assertEquals("INSUFFICIENT_EVIDENCE", report.get("outcome"));
    verifyNoInteractions(gemini);
    assertEquals(ledger, db.count("select count(*) from interview_credit_ledger"));
    mvc.perform(own(get("/api/interview-studio/reports/" + job.get("id")), b))
        .andExpect(status().isNotFound());
    var export =
        mvc.perform(own(get("/api/interview-studio/reports/" + job.get("id") + "/export"), a))
            .andExpect(status().isOk())
            .andExpect(
                header()
                    .string(
                        "Content-Disposition", org.hamcrest.Matchers.containsString("attachment")))
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertTrue(export.contains(f.get("event")));
    assertFalse(export.contains("password_hash"));
    assertFalse(export.contains("storage_key"));
    for (String excluded :
        List.of(
            privateProviderHandle,
            privateLease,
            "providerHandle",
            "provider_handle",
            "leaseToken",
            "lease_token",
            "liveTickets",
            "live_tickets",
            "apiKey",
            "api_key"))
      assertFalse(
          export.contains(excluded),
          "Private provider/session credentials must never enter a report export: " + excluded);
    assertEquals(0, ((List<?>) reports.history(b, 0, 20).get("items")).size());
    reports.delete(a, job.get("id").toString());
    assertEquals(ledger, db.count("select count(*) from interview_credit_ledger"));
  }

  @Test
  void diagramImageIsRealBoundedAndExcludedFromTheTextPayload() throws Exception {
    String owner = account();
    var f = fixture(owner, false);
    String artifact = Db.id();
    byte[] png;
    try (var output = new ByteArrayOutputStream()) {
      javax.imageio.ImageIO.write(
          new java.awt.image.BufferedImage(3, 2, java.awt.image.BufferedImage.TYPE_INT_RGB),
          "png",
          output);
      png = output.toByteArray();
    }
    var board =
        Map.of(
            "board",
            Map.of(
                "version",
                1,
                "objects",
                List.of(),
                "notes",
                "Compare the atomic write with a process-local lock."),
            "explanation",
            "The database owns the shared invariant.",
            "pngDataUrl",
            "data:image/png;base64," + Base64.getEncoder().encodeToString(png));
    db.update(
        "insert into"
            + " ai_interview_artifacts(id,session_id,round_id,kind,content,version,created_at,updated_at)"
            + " values(?,?,?,'WHITEBOARD',?,1,?,?)",
        artifact,
        f.get("session"),
        f.get("round"),
        db.stringify(board),
        Db.now(),
        Db.now());
    when(gemini.structured(anyString(), anyMap(), anyMap(), anyList()))
        .thenAnswer(
            call -> {
              List<GeminiInterviewGateway.Image> images = call.getArgument(3);
              assertEquals(1, images.size());
              assertArrayEquals(png, images.getFirst().data());
              assertEquals("image/png", images.getFirst().mimeType());
              String text = db.stringify(call.getArgument(1));
              assertFalse(text.contains("pngDataUrl"));
              assertFalse(text.contains("base64"));
              assertTrue(text.contains("shared invariant"));
              return response(artifact);
            });
    assertEquals(
        "ADVANCE",
        evaluation.evaluateRound(owner, f.get("session"), f.get("round")).get("outcome"));
  }

  @Test
  void weightsAndRequiredMissingEvidenceUseTransparentServerArithmetic() {
    var rubric =
        List.of(
            Map.<String, Object>of(
                "id", "reasoning", "title", "Reasoning", "weight", 3, "required", true),
            Map.<String, Object>of(
                "id", "boundaries", "title", "Boundaries", "weight", 1, "required", true));
    var answer =
        Map.<String, Object>of(
            "summary",
            "Specific evidence reviewed.",
            "criteria",
            List.of(
                Map.of(
                    "criterionId",
                    "reasoning",
                    "score",
                    10,
                    "evidenceIds",
                    List.of("real-evidence"),
                    "rationale",
                    "An invariant was supplied."),
                Map.of(
                    "criterionId",
                    "boundaries",
                    "score",
                    4,
                    "evidenceIds",
                    List.of("real-evidence"),
                    "rationale",
                    "One boundary remains unclear.")));
    assertEquals(
        8.5,
        evaluation
            .aggregate(rubric, answer, Set.of("real-evidence"), 8, "GEMINI_ADVISORY", "test")
            .get("score"));
    var missing = new LinkedHashMap<>(answer);
    missing.put(
        "criteria", List.of(InterviewStudioValues.objects(answer.get("criteria"), 8).getFirst()));
    var result =
        evaluation.aggregate(
            rubric, missing, Set.of("real-evidence"), 8, "GEMINI_ADVISORY", "test");
    assertEquals(10.0, result.get("score"));
    assertEquals("INSUFFICIENT_EVIDENCE", result.get("outcome"));
  }

  @Test
  void docxArchiveExpansionTraversalAndExternalRelationshipsAreRejected() throws Exception {
    for (String entry : List.of("../outside.xml", "word/_rels/document.xml.rels")) {
      try (var buffer = new ByteArrayOutputStream()) {
        try (var zip = new java.util.zip.ZipOutputStream(buffer)) {
          zip.putNextEntry(new java.util.zip.ZipEntry("word/document.xml"));
          zip.write("<document/>".getBytes(StandardCharsets.UTF_8));
          zip.closeEntry();
          zip.putNextEntry(new java.util.zip.ZipEntry(entry));
          zip.write(
              "<Relationship TargetMode=\"External\" Target=\"https://invalid.example/\"/>"
                  .getBytes(StandardCharsets.UTF_8));
          zip.closeEntry();
        }
        assertThrows(IOException.class, () -> resumes.checkZip(buffer.toByteArray()));
      }
    }
    try (var buffer = new ByteArrayOutputStream()) {
      try (var zip = new java.util.zip.ZipOutputStream(buffer)) {
        for (int i = 0; i < 101; i++) {
          zip.putNextEntry(new java.util.zip.ZipEntry(i == 0 ? "word/document.xml" : "part-" + i));
          zip.write(65);
          zip.closeEntry();
        }
      }
      assertThrows(IOException.class, () -> resumes.checkZip(buffer.toByteArray()));
    }
  }

  @Test
  void reportOfUnassessedEvidenceHasNoInventedScoreAndAnExpiredLeaseRecovers() {
    String owner = account();
    var f = fixture(owner, false);
    var job = reports.request(owner, f.get("session"), Map.of("clientRequestId", Db.id()));
    db.update(
        "update interview_studio_report_jobs set"
            + " state='RUNNING',attempts=1,lease_until=?,lease_token=? where id=?",
        java.time.OffsetDateTime.now(java.time.ZoneOffset.UTC).minusMinutes(1),
        Db.id(),
        job.get("id"));
    reports.runOne();
    var result =
        InterviewStudioValues.map(reports.job(owner, job.get("id").toString()).get("result"));
    assertNull(result.get("overallScore"));
    assertEquals("INSUFFICIENT_EVIDENCE", result.get("outcome"));
    assertEquals("DETERMINISTIC_EVIDENCE", result.get("provenance"));
    verify(gemini, never()).structured(anyString(), anyMap(), anyMap(), anyList());
  }

  @Test
  void reportUsesLatestCompletedRetryPerBlueprintSlotAndKeepsBothAttempts() {
    String owner = account();
    var f = fixture(owner, true);
    when(gemini.structured(anyString(), anyMap(), anyMap(), anyList()))
        .thenReturn(response(f.get("event")));
    var first = evaluation.evaluateRound(owner, f.get("session"), f.get("round"));
    db.update(
        "update ai_interview_rounds set evaluation_json=? where id=?",
        db.stringify(first),
        f.get("round"));
    var retry = new LinkedHashMap<>(first);
    retry.put("score", 6.0);
    retry.put("outcome", "RETRY_RECOMMENDED");
    String newer = Db.id();
    var original = db.one("select * from ai_interview_rounds where id=?", f.get("round"));
    db.update(
        "insert into"
            + " ai_interview_rounds(id,session_id,position,title,status,active_seconds,max_seconds,task_kind,current_question,rubric_json,task_json,evaluation_json)"
            + " values(?,?,3,?,'COMPLETED',120,900,'TEXT',?,?,?,?)",
        newer,
        f.get("session"),
        original.get("title"),
        original.get("currentQuestion"),
        original.get("rubricJson"),
        db.stringify(Map.of("blueprintPosition", 1)),
        db.stringify(retry));
    var job = reports.request(owner, f.get("session"), Map.of("clientRequestId", Db.id()));
    reports.runOne();
    var report =
        InterviewStudioValues.map(reports.job(owner, job.get("id").toString()).get("result"));
    assertEquals(6.0, ((Number) report.get("overallScore")).doubleValue());
    var rounds = InterviewStudioValues.objects(report.get("rounds"), 30);
    assertEquals(2, rounds.size());
    assertEquals(
        1, rounds.stream().filter(r -> Boolean.TRUE.equals(r.get("includedInOverall"))).count());
    assertEquals(
        newer,
        rounds.stream()
            .filter(r -> Boolean.TRUE.equals(r.get("includedInOverall")))
            .findFirst()
            .orElseThrow()
            .get("roundId"));
  }

  @Test
  void thirtyDayOriginalRetentionUsesClockKeepsProfilesAndSkipsActiveParsers() throws Exception {
    String owner = account();
    var uploaded =
        resumes.upload(
            owner, new MockMultipartFile("file", "retention.pdf", "application/pdf", pdf(1)));
    String id = uploaded.get("id").toString();
    resumes.runOne();
    String profileId = resumes.get(owner, id).get("profileId").toString();
    var fixed = java.time.Instant.parse("2035-06-01T12:00:00Z");
    var boundary = fixed.atOffset(java.time.ZoneOffset.UTC).minusDays(30);
    db.update(
        "update interview_studio_resumes set created_at=? where id=?",
        boundary.minusSeconds(1),
        id);
    var active =
        resumes.upload(
            owner, new MockMultipartFile("file", "active.pdf", "application/pdf", pdf(2)));
    db.update(
        "update interview_studio_resumes set created_at=?,state='PARSING' where id=?",
        boundary.minusDays(1),
        active.get("id"));
    var exact =
        resumes.upload(
            owner, new MockMultipartFile("file", "boundary.pdf", "application/pdf", pdf(3)));
    db.update(
        "update interview_studio_resumes set created_at=? where id=?", boundary, exact.get("id"));
    try (var cleaner =
        new InterviewStudioResumeService(
            db,
            java.time.Clock.fixed(fixed, java.time.ZoneOffset.UTC),
            resumeStorage,
            profileService,
            transactions,
            false)) {
      assertEquals(1, cleaner.cleanupExpired());
      assertEquals(0, cleaner.cleanupExpired());
    }
    assertEquals(0, db.count("select count(*) from interview_studio_resumes where id=?", id));
    assertThrows(IOException.class, () -> resumeStorage.read(id));
    var preserved =
        db.one(
            "select * from interview_studio_profiles where id=? and account_id=?",
            profileId,
            owner);
    assertNull(preserved.get("sourceResumeId"));
    assertEquals(
        2,
        db.count(
            "select count(*) from interview_studio_profile_entries where profile_id=? and"
                + " kind='SKILL'",
            profileId));
    assertEquals("PARSING", resumes.get(owner, active.get("id").toString()).get("status"));
    assertEquals("QUEUED", resumes.get(owner, exact.get("id").toString()).get("status"));
  }

  @Test
  void orphanCleanupOnlyDeletesOldUnreferencedGeneratedFiles() throws Exception {
    String owner = account();
    var referenced =
        resumes.upload(
            owner, new MockMultipartFile("file", "referenced.pdf", "application/pdf", pdf(1)));
    String referenceKey = referenced.get("id").toString(),
        oldKey = Db.id(),
        freshKey = Db.id(),
        directoryKey = Db.id();
    Path fixtureRoot = Path.of("target", "studio-storage-tests").toAbsolutePath().normalize();
    Files.createDirectories(fixtureRoot);
    Path directory = Files.createDirectory(fixtureRoot.resolve("case-" + Db.id()));
    assertEquals(fixtureRoot, directory.getParent());
    var fixed = java.time.Instant.parse("2035-06-01T12:00:00Z");
    var old = FileTime.from(fixed.minus(java.time.Duration.ofDays(31)));
    Path unrelated = directory.resolve("operator-owned.txt"),
        generatedDirectory = directory.resolve(directoryKey + ".bin");
    try {
      var store = new LocalInterviewResumeStorage(directory.toString());
      for (String key : List.of(referenceKey, oldKey, freshKey))
        store.save(key, new byte[] {1, 2, 3});
      Files.setLastModifiedTime(directory.resolve(referenceKey + ".bin"), old);
      Files.setLastModifiedTime(directory.resolve(oldKey + ".bin"), old);
      Files.setLastModifiedTime(directory.resolve(freshKey + ".bin"), FileTime.from(fixed));
      Files.writeString(unrelated, "Unrelated operator file must remain untouched");
      Files.setLastModifiedTime(unrelated, old);
      Files.createDirectory(generatedDirectory);
      Files.setLastModifiedTime(generatedDirectory, old);
      // Fresh metadata prevents normal expiry while the old file proves reference protection.
      db.update(
          "update interview_studio_resumes set created_at=? where id=?",
          fixed.atOffset(java.time.ZoneOffset.UTC),
          referenceKey);
      try (var cleaner =
          new InterviewStudioResumeService(
              db,
              java.time.Clock.fixed(fixed, java.time.ZoneOffset.UTC),
              store,
              profileService,
              transactions,
              false)) {
        assertEquals(1, cleaner.cleanupExpired());
        assertEquals(0, cleaner.cleanupExpired());
      }
      assertFalse(Files.exists(directory.resolve(oldKey + ".bin")));
      assertArrayEquals(new byte[] {1, 2, 3}, store.read(referenceKey));
      assertArrayEquals(new byte[] {1, 2, 3}, store.read(freshKey));
      assertTrue(Files.exists(unrelated));
      assertTrue(Files.isDirectory(generatedDirectory));
    } finally {
      // Only these generated direct fixture paths are eligible for cleanup; never recurse.
      assertEquals(fixtureRoot, directory.toAbsolutePath().normalize().getParent());
      for (String name :
          List.of(
              referenceKey + ".bin",
              oldKey + ".bin",
              freshKey + ".bin",
              unrelated.getFileName().toString(),
              directoryKey + ".bin")) Files.deleteIfExists(directory.resolve(name));
      Files.deleteIfExists(directory);
    }
  }

  @Test
  void selectedRoundReportAssessesOnlyTheFrozenSelectedSlotAndNeverClaimsFullJourney() {
    String owner = account();
    var f = fixture(owner, true);
    db.update(
        "update ai_interview_sessions set setup_json=? where id=?",
        db.stringify(Map.of("journeyMode", "ROUND", "selectedRound", 0)),
        f.get("session"));
    when(gemini.structured(anyString(), anyMap(), anyMap(), anyList()))
        .thenReturn(response(f.get("event")));
    var result = evaluation.evaluateRound(owner, f.get("session"), f.get("round"));
    db.update(
        "update ai_interview_rounds set evaluation_json=?,task_json=? where id=?",
        db.stringify(result),
        db.stringify(Map.of("blueprintPosition", 1)),
        f.get("round"));
    var job = reports.request(owner, f.get("session"), Map.of("clientRequestId", Db.id()));
    reports.runOne();
    var report =
        InterviewStudioValues.map(reports.job(owner, job.get("id").toString()).get("result"));
    assertEquals("ADVANCE", report.get("outcome"));
    assertEquals("Selected-round practice", report.get("scopeLabel"));
    assertTrue(report.get("summary").toString().contains("1 assessed rounds out of 1 planned"));
    assertTrue(report.get("aggregationRule").toString().startsWith("Selected-round practice."));
    // An evaluation for another original slot cannot substitute for the selected round.
    db.update(
        "update ai_interview_rounds set task_json=? where id=?",
        db.stringify(Map.of("blueprintPosition", 2)),
        f.get("round"));
    var wrongSlot = reports.request(owner, f.get("session"), Map.of("clientRequestId", Db.id()));
    reports.runOne();
    var unassessed =
        InterviewStudioValues.map(reports.job(owner, wrongSlot.get("id").toString()).get("result"));
    assertEquals("INSUFFICIENT_EVIDENCE", unassessed.get("outcome"));
    assertNull(unassessed.get("overallScore"));
  }

  @Test
  void concurrentUploadsAtomicallyRespectOwnerQuotaAndDeduplicateIdenticalBytes() throws Exception {
    String owner = account();
    for (int pages = 1; pages <= 9; pages++)
      resumes.upload(
          owner,
          new MockMultipartFile(
              "file", "synthetic-" + pages + ".pdf", "application/pdf", pdf(pages)));
    var nearCap = concurrentUploads(owner, pdf(10), pdf(11));
    assertEquals(1, nearCap.stream().filter(r -> r.containsKey("id")).count());
    assertEquals(1, nearCap.stream().filter(r -> Objects.equals(r.get("status"), 429)).count());
    assertEquals(
        10, db.count("select count(*) from interview_studio_resumes where account_id=?", owner));
    String other = account();
    byte[] same = pdf(1);
    var duplicates = concurrentUploads(other, same, same);
    assertTrue(duplicates.stream().allMatch(r -> r.containsKey("id")));
    assertEquals(duplicates.get(0).get("id"), duplicates.get(1).get("id"));
    assertEquals(
        1, db.count("select count(*) from interview_studio_resumes where account_id=?", other));
  }

  List<Map<String, Object>> concurrentUploads(String owner, byte[] first, byte[] second)
      throws Exception {
    var start = new CountDownLatch(1);
    try (var executor = Executors.newFixedThreadPool(2)) {
      var jobs = new ArrayList<Future<Map<String, Object>>>();
      for (byte[] bytes : List.of(first, second))
        jobs.add(
            executor.submit(
                () -> {
                  assertTrue(start.await(5, TimeUnit.SECONDS));
                  try {
                    return resumes.upload(
                        owner,
                        new MockMultipartFile("file", "concurrent.pdf", "application/pdf", bytes));
                  } catch (org.springframework.web.server.ResponseStatusException quota) {
                    assertEquals(429, quota.getStatusCode().value());
                    return Map.<String, Object>of("status", quota.getStatusCode().value());
                  }
                }));
      start.countDown();
      return List.of(jobs.get(0).get(10, TimeUnit.SECONDS), jobs.get(1).get(10, TimeUnit.SECONDS));
    }
  }

  @Test
  void globalSchedulingFlagGuardsWorkersEvenIfAnotherFeatureEnablesSpringScheduling()
      throws Exception {
    String owner = account();
    var upload =
        resumes.upload(
            owner, new MockMultipartFile("file", "scheduled.pdf", "application/pdf", pdf(1)));
    var frozenClock =
        java.time.Clock.fixed(
            java.time.Instant.parse("2035-06-01T12:00:00Z"), java.time.ZoneOffset.UTC);
    try (var worker =
        new InterviewStudioResumeService(
            db, frozenClock, resumeStorage, profileService, transactions, true)) {
      ReflectionTestUtils.setField(worker, "schedulingEnabled", false);
      worker.tick();
      assertEquals("QUEUED", resumes.get(owner, upload.get("id").toString()).get("status"));
      assertTrue(resumeStorage.read(upload.get("id").toString()).length > 0);
    }
    var f = fixture(owner, false);
    var job = reports.request(owner, f.get("session"), Map.of("clientRequestId", Db.id()));
    var reportWorker =
        new InterviewStudioReportService(db, frozenClock, transactions, learningContent, true);
    ReflectionTestUtils.setField(reportWorker, "schedulingEnabled", false);
    reportWorker.tick();
    assertEquals("QUEUED", reports.job(owner, job.get("id").toString()).get("status"));
    reports.delete(owner, job.get("id").toString());
  }
}
