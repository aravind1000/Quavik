package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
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
      "spring.datasource.url=jdbc:h2:mem:quavik-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class ApiIntegrationTest {
  // Historical portfolio/revision lifecycle regressions are retained behind this test-only mock.
  // RetiredFeatureIntegrationTest proves those endpoints are gone with the actual configuration.
  @MockitoBean RetiredFeatureRoutes historicalRouteGate;

  @Test
  void incidentScenarioFieldsArePublicWhileProtectedContentStaysPrivate() throws Exception {
    String id = "scenario-" + UUID.randomUUID();
    var incident = new LinkedHashMap<>(content.raw("the-last-seat"));
    incident.put("id", id);
    incident.put("version", 1);
    var scenario =
        Map.of(
            "ticket",
            "Fictional support ticket: seat reserved twice.",
            "overview",
            "Synthetic booking service with one seat.",
            "symptom",
            "Two controlled requests return the same reservation.",
            "baselineFailure",
            "Reproduce the duplicate reservation under the controlled barrier.",
            "referenceGuarantee",
            "The authored acceptance criterion is one successful reservation.");
    incident.putAll(scenario);
    incident.put("referenceCode", "Protected reviewed reference fixture");
    incident.put("evaluationCases", List.of(Map.of("privateInput", "hidden-evaluator-fixture")));
    incident.put("evalCases", List.of("private-evaluator-alias"));
    content.insert(incident, "PUBLISHED", 999);
    var response = mvc.perform(req(get("/api/content/" + id))).andExpect(status().isOk());
    for (var field : scenario.entrySet())
      response.andExpect(jsonPath("$." + field.getKey()).value(field.getValue()));
    response
        .andExpect(jsonPath("$.referenceCode").doesNotExist())
        .andExpect(jsonPath("$.solution").doesNotExist())
        .andExpect(jsonPath("$.evaluationCases").doesNotExist())
        .andExpect(jsonPath("$.evalCases").doesNotExist());
    String paidId = "paid-scenario-" + UUID.randomUUID();
    incident.put("id", paidId);
    incident.put("access", "PACK");
    content.insert(incident, "PUBLISHED", 1000);
    for (String endpoint :
        List.of("/api/content/" + paidId, "/api/content/" + paidId + "/solution"))
      mvc.perform(as(get(endpoint), learner()))
          .andExpect(status().isForbidden())
          .andExpect(
              jsonPath("$.message").value("This content requires the one-time pack entitlement."))
          .andExpect(jsonPath("$.ticket").doesNotExist())
          .andExpect(jsonPath("$.referenceCode").doesNotExist());
    var paidProblem = new LinkedHashMap<>(content.raw("dsa-window-sum"));
    String problemId = "paid-problem-" + UUID.randomUUID();
    paidProblem.put("id", problemId);
    paidProblem.put("version", 1);
    paidProblem.put("access", "PACK");
    content.insert(paidProblem, "PUBLISHED", 1001);
    mvc.perform(req(get("/api/content/" + problemId)))
        .andExpect(status().isForbidden())
        .andExpect(
            jsonPath("$.message").value("This content requires the one-time pack entitlement."));
  }

  @Test
  void knownScenarioFieldsRequireBoundedTextAndLegacySeedsStayCompatible() throws Exception {
    String administrator = learner();
    for (String field :
        List.of("ticket", "overview", "symptom", "baselineFailure", "referenceGuarantee")) {
      for (Object invalid : List.of(Map.of("nested", "not plain text"), "x".repeat(20001))) {
        var incident = new LinkedHashMap<>(content.raw("the-last-seat"));
        String id = "invalid-scenario-" + UUID.randomUUID();
        incident.put("id", id);
        incident.put("version", 1);
        incident.put(field, invalid);
        mvc.perform(
                json(
                    req(post("/api/admin/content"))
                        .with(
                            SecurityMockMvcRequestPostProcessors.user(administrator)
                                .roles("ADMIN")),
                    incident))
            .andExpect(status().isBadRequest());
        assertEquals(0, db.count("select count(*) from content_items where id=?", id));
      }
    }
    mvc.perform(req(get("/api/content/the-last-seat")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.referenceCode").doesNotExist());
  }

  @Test
  void anIncidentWithoutMatchingStarterAndReferenceBundlesCannotPublish() throws Exception {
    String administrator = learner(), id = "unbundled-" + UUID.randomUUID();
    var draft = new LinkedHashMap<>(content.raw("the-last-seat"));
    draft.put("id", id);
    draft.put("title", "Unbundled draft incident");
    draft.put("version", 1);
    mvc.perform(
            json(
                req(post("/api/admin/content"))
                    .with(SecurityMockMvcRequestPostProcessors.user(administrator).roles("ADMIN")),
                draft))
        .andExpect(status().isOk());
    var validation =
        result(
            mvc.perform(
                    json(
                        req(post("/api/admin/content/" + id + "/validate"))
                            .with(
                                SecurityMockMvcRequestPostProcessors.user(administrator)
                                    .roles("ADMIN")),
                        Map.of()))
                .andExpect(status().isOk()));
    assertEquals(false, validation.get("valid"));
    assertTrue(validation.get("errors").toString().contains("starter bundle"));
    assertTrue(validation.get("errors").toString().contains("reference bundle"));
    mvc.perform(
            json(
                req(post("/api/admin/content/" + id + "/publish"))
                    .with(SecurityMockMvcRequestPostProcessors.user(administrator).roles("ADMIN")),
                Map.of()))
        .andExpect(status().isBadRequest());
    mvc.perform(req(get("/api/content/" + id))).andExpect(status().isNotFound());
    assertEquals("DRAFT", content.raw(id).get("publication"));
  }

  @Test
  void savingAnAdminDraftKeepsThePublishedVersionLiveUntilExplicitPublication() throws Exception {
    String administrator = learner(), id = "cms-" + UUID.randomUUID();
    var original = new LinkedHashMap<>(content.raw("design-booking-desk"));
    original.put("id", id);
    original.put("title", "Published CMS lesson " + id);
    original.put("version", 1);
    content.insert(original, "PUBLISHED", 999);
    var edited = new LinkedHashMap<>(original);
    edited.put("title", "Revised CMS lesson " + id);
    edited.put("body", "An unpublished revision that must stay in preview.");
    var saved =
        result(
            mvc.perform(
                    json(
                        req(put("/api/admin/content/" + id))
                            .with(
                                SecurityMockMvcRequestPostProcessors.user(administrator)
                                    .roles("ADMIN")),
                        edited))
                .andExpect(status().isOk()));
    assertEquals("DRAFT", saved.get("publication"));
    assertEquals(2, ((Number) saved.get("version")).intValue());
    assertEquals(1, ((Number) saved.get("liveVersion")).intValue());
    mvc.perform(req(get("/api/content/" + id)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(1))
        .andExpect(jsonPath("$.title").value(original.get("title")));
    mvc.perform(
            req(get("/api/admin/content/" + id))
                .with(SecurityMockMvcRequestPostProcessors.user(administrator).roles("ADMIN")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(2));
    mvc.perform(req(get("/api/catalogue").param("q", "Published CMS lesson " + id)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.total").value(1));
    mvc.perform(req(get("/api/catalogue").param("q", "Revised CMS lesson " + id)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.total").value(0));
    mvc.perform(
            json(
                req(post("/api/admin/content/" + id + "/publish"))
                    .with(SecurityMockMvcRequestPostProcessors.user(administrator).roles("ADMIN")),
                Map.of()))
        .andExpect(status().isOk());
    mvc.perform(req(get("/api/content/" + id)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(2))
        .andExpect(jsonPath("$.title").value(edited.get("title")));
    assertEquals(original.get("title"), content.rawVersion(id, 1).get("title"));
    mvc.perform(
            json(
                req(post("/api/admin/content/" + id + "/archive"))
                    .with(SecurityMockMvcRequestPostProcessors.user(administrator).roles("ADMIN")),
                Map.of()))
        .andExpect(status().isOk());
    mvc.perform(req(get("/api/content/" + id))).andExpect(status().isNotFound());
  }

  @Test
  void successfulLoginInvalidatesTheAnonymousCsrfToken() throws Exception {
    var initial = mvc.perform(req(get("/api/auth/csrf"))).andExpect(status().isOk()).andReturn();
    var token = db.parse(initial.getResponse().getContentAsString());
    var initialCookie = initial.getResponse().getCookie("SESSION");
    assertNotNull(initialCookie);
    var loggedIn =
        mvc.perform(
                req(post("/api/auth/login"))
                    .cookie(initialCookie)
                    .header(token.get("headerName").toString(), token.get("token"))
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        db.stringify(
                            Map.of(
                                "email", "learner@quavik.local", "password", "LearnQuavik!2026"))))
            .andExpect(status().isOk())
            .andReturn();
    var authenticatedCookie = loggedIn.getResponse().getCookie("SESSION");
    assertNotNull(authenticatedCookie);
    var note = Map.of("contentId", "lesson-collections", "text", "Fresh-token note");
    mvc.perform(
            req(post("/api/notes"))
                .cookie(authenticatedCookie)
                .header(token.get("headerName").toString(), token.get("token"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(note)))
        .andExpect(status().isForbidden());
    var refreshed =
        result(
            mvc.perform(req(get("/api/auth/csrf")).cookie(authenticatedCookie))
                .andExpect(status().isOk()));
    mvc.perform(
            req(post("/api/notes"))
                .cookie(authenticatedCookie)
                .header(refreshed.get("headerName").toString(), refreshed.get("token"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(note)))
        .andExpect(status().isOk());
  }

  @Test
  void expiredVerificationCanBeResentAndEarlierLinkRemainsInvalid() throws Exception {
    String email = UUID.randomUUID() + "@example.test";
    var registered =
        result(
            mvc.perform(
                    json(
                        req(post("/api/auth/register")),
                        Map.of(
                            "email",
                            email,
                            "password",
                            "Correct-password!2026",
                            "displayName",
                            "Resend learner",
                            "timezone",
                            "UTC")))
                .andExpect(status().isOk()));
    String oldToken = registered.get("developmentVerificationToken").toString();
    db.update(
        "update auth_tokens set expires_at=? where token_hash=?",
        Db.now().minusSeconds(1),
        Db.hash(oldToken));
    mvc.perform(json(req(post("/api/auth/verify")), Map.of("token", oldToken)))
        .andExpect(status().isBadRequest());
    var resent =
        result(
            mvc.perform(json(req(post("/api/auth/resend-verification")), Map.of("email", email)))
                .andExpect(status().isOk()));
    String newToken = resent.get("developmentVerificationToken").toString();
    assertNotEquals(oldToken, newToken);
    mvc.perform(json(req(post("/api/auth/verify")), Map.of("token", newToken)))
        .andExpect(status().isOk());
    mvc.perform(json(req(post("/api/auth/verify")), Map.of("token", oldToken)))
        .andExpect(status().isBadRequest());
  }

  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired Bootstrap bootstrap;
  @Autowired ContentService content;
  @MockitoBean Clock clock;
  String ip;

  @BeforeEach
  void setup() {
    ip = "test-" + UUID.randomUUID();
    when(clock.instant()).thenReturn(Instant.parse("2026-11-04T10:30:00Z"));
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(inv -> Clock.fixed(clock.instant(), inv.getArgument(0)));
  }

  String learner() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Test learner','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        Db.now());
    return id;
  }

  MockHttpServletRequestBuilder req(MockHttpServletRequestBuilder request) {
    return request.with(
        r -> {
          r.setRemoteAddr(ip);
          return r;
        });
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, String user) {
    return req(request).with(SecurityMockMvcRequestPostProcessors.user(user).roles("LEARNER"));
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, Object body) {
    return request.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(body));
  }

  Map<String, Object> result(ResultActions actions) throws Exception {
    return db.parse(actions.andReturn().getResponse().getContentAsString());
  }

  @Test
  void migrationsAndRepeatedImportAreIdempotent() throws Exception {
    int versions = db.count("select count(*) from content_versions"),
        items = db.count("select count(*) from content_items");
    assertTrue(items >= 45);
    bootstrap.importContent();
    bootstrap.importContent();
    assertEquals(items, db.count("select count(*) from content_items"));
    assertEquals(versions, db.count("select count(*) from content_versions"));
  }

  @Test
  void registrationVerificationAndSingleUseReset() throws Exception {
    String email = UUID.randomUUID() + "@example.test";
    String password = "  Correct-password!2026  ";
    var registration =
        result(
            mvc.perform(
                    json(
                        req(post("/api/auth/register")),
                        Map.of(
                            "email",
                            email,
                            "password",
                            password,
                            "displayName",
                            "Test account",
                            "timezone",
                            "UTC")))
                .andExpect(status().isOk()));
    String token = registration.get("developmentVerificationToken").toString();
    String account = db.one("select id from accounts where email=?", email).get("id").toString();
    assertEquals(0, db.count("select count(*) from auth_tokens where token_hash=?", token));
    assertEquals(
        1, db.count("select count(*) from auth_tokens where token_hash=?", Db.hash(token)));
    mvc.perform(json(req(post("/api/auth/login")), Map.of("email", email, "password", password)))
        .andExpect(status().isForbidden());
    mvc.perform(json(req(post("/api/auth/verify")), Map.of("token", token)))
        .andExpect(status().isOk());
    mvc.perform(json(req(post("/api/auth/verify")), Map.of("token", token)))
        .andExpect(status().isBadRequest());
    mvc.perform(json(req(post("/api/auth/login")), Map.of("email", email, "password", password)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.emailVerified").value(true));
    mvc.perform(json(req(post("/api/auth/forgot-password")), Map.of("email", email)))
        .andExpect(status().isOk());
    String resetLink =
        db.one(
                "select body from mail_messages where account_id=? and subject='Reset your"
                    + " password'",
                account)
            .get("body")
            .toString();
    String reset = resetLink.substring(resetLink.indexOf("token=") + 6);
    mvc.perform(
            json(
                req(post("/api/auth/reset-password")),
                Map.of("token", reset, "password", "NewCorrect-password!2026")))
        .andExpect(status().isOk());
    mvc.perform(
            json(
                req(post("/api/auth/reset-password")),
                Map.of("token", reset, "password", "NewCorrect-password!2026")))
        .andExpect(status().isBadRequest());
    mvc.perform(json(req(post("/api/auth/login")), Map.of("email", email, "password", password)))
        .andExpect(status().isUnauthorized());
  }

  @Test
  void expiredResetAndUtf8OversizePasswordAreRejected() throws Exception {
    String u = learner(), token = Db.token();
    db.update(
        "insert into auth_tokens(token_hash,account_id,purpose,expires_at) values(?,?,'RESET',?)",
        Db.hash(token),
        u,
        Db.now().minusSeconds(1));
    mvc.perform(
            json(
                req(post("/api/auth/reset-password")),
                Map.of("token", token, "password", "Updated-password!2026")))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(
                req(post("/api/auth/register")),
                Map.of(
                    "email",
                    UUID.randomUUID() + "@example.test",
                    "password",
                    "密".repeat(30),
                    "displayName",
                    "Too long",
                    "timezone",
                    "UTC")))
        .andExpect(status().isBadRequest());
  }

  @Test
  void csrfAndRoleChecksCannotBeBypassed() throws Exception {
    String u = learner();
    mvc.perform(as(post("/api/notes"), u).contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isForbidden());
    mvc.perform(as(get("/api/admin/content"), u)).andExpect(status().isForbidden());
    mvc.perform(req(get("/api/dashboard"))).andExpect(status().isUnauthorized());
  }

  @Test
  void noteDraftPlannerAndPortfolioOwnershipAreEnforced() throws Exception {
    String a = learner(), b = learner();
    var note =
        result(
            mvc.perform(
                    json(
                        as(post("/api/notes"), a),
                        Map.of("contentId", "lesson-collections", "text", "Private learning note")))
                .andExpect(status().isOk()));
    String id = note.get("id").toString();
    mvc.perform(
            json(
                as(put("/api/notes/" + id), b),
                Map.of("contentId", "lesson-collections", "text", "Overwrite")))
        .andExpect(status().isNotFound());
    mvc.perform(as(get("/api/notes"), b)).andExpect(content().json("[]"));
    mvc.perform(json(as(put("/api/drafts/dsa-window-sum"), a), Map.of("code", "private draft")))
        .andExpect(status().isOk());
    mvc.perform(as(get("/api/drafts/dsa-window-sum"), b))
        .andExpect(jsonPath("$.code").value(org.hamcrest.Matchers.not("private draft")));
    var p =
        result(
            mvc.perform(
                    json(
                        as(post("/api/portfolio"), a),
                        Map.of("contentId", "the-last-seat", "title", "Private case study")))
                .andExpect(status().isOk()));
    mvc.perform(json(as(put("/api/portfolio/" + p.get("id")), b), Map.of("title", "Steal")))
        .andExpect(status().isNotFound());
  }

  @Test
  void paidBodiesHintsSolutionsSubmissionsAndDownloadsAreGated() throws Exception {
    String u = learner();
    for (String suffix : List.of("", "/solution", "/hints/0"))
      mvc.perform(as(get("/api/content/the-slow-catalogue" + suffix), u))
          .andExpect(status().isForbidden());
    mvc.perform(as(get("/api/labs/the-slow-catalogue/download"), u))
        .andExpect(status().isForbidden());
    mvc.perform(
            json(
                as(post("/api/attempts"), u),
                Map.of("contentId", "the-slow-catalogue", "mode", "SELF_REPORT", "report", "done")))
        .andExpect(status().isForbidden());
    mvc.perform(req(get("/api/labs/the-last-seat/download"))).andExpect(status().isOk());
  }

  @Test
  void publicContentNeverExposesEvaluatorMaterialOrCheckAnswers() throws Exception {
    var lesson =
        result(mvc.perform(req(get("/api/content/lesson-collections"))).andExpect(status().isOk()));
    assertFalse(lesson.containsKey("solution"));
    assertFalse(lesson.containsKey("referenceCode"));
    assertFalse(
        ((List<Map<String, Object>>) lesson.get("checks")).getFirst().containsKey("answer"));
    var dsa =
        result(mvc.perform(req(get("/api/content/dsa-window-sum"))).andExpect(status().isOk()));
    assertFalse(dsa.containsKey("tests"));
    assertFalse(dsa.containsKey("referenceCode"));
  }

  @Test
  void workerUnavailableNeverAwardsAcceptanceForWrongOrReferenceCode() throws Exception {
    String u = learner();
    for (String code :
        List.of("not Java", content.raw("dsa-window-sum").get("referenceCode").toString()))
      mvc.perform(
              json(
                  as(post("/api/attempts"), u),
                  Map.of("contentId", "dsa-window-sum", "mode", "SUBMIT", "code", code)))
          .andExpect(status().isServiceUnavailable())
          .andExpect(jsonPath("$.code").value("EXECUTION_UNAVAILABLE"))
          .andExpect(jsonPath("$.status").value("EXECUTION_UNAVAILABLE"))
          .andExpect(jsonPath("$.provenance").value("NOT_EXECUTED"))
          .andExpect(jsonPath("$.executionAvailable").value(false))
          .andExpect(jsonPath("$.id").doesNotExist())
          .andExpect(jsonPath("$.verified").value(false));
    assertEquals(0, db.count("select count(*) from attempts where account_id=?", u));
    assertEquals(
        0, db.count("select count(*) from progress where account_id=? and status='VERIFIED'", u));
    assertEquals(0, db.count("select count(*) from revision_items where account_id=?", u));
  }

  @Test
  void sqlWritesEscapesAndMultiStatementsAreRejectedWithoutApplicationMutation() throws Exception {
    String u = learner(),
        sqlId =
            db.one("select content_id from content_versions where kind='SQL' limit 1")
                .get("contentId")
                .toString();
    int accounts = db.count("select count(*) from accounts");
    for (String sql :
        List.of(
            "delete from accounts",
            "select pg_read_binary_file('/etc/passwd')",
            "select * from information_schema.tables",
            "select 1; drop table accounts",
            "WITH a AS (DELETE FROM accounts RETURNING *) SELECT * FROM a"))
      mvc.perform(
              json(
                  as(post("/api/attempts"), u),
                  Map.of("contentId", sqlId, "mode", "SUBMIT", "code", sql)))
          .andExpect(status().isBadRequest());
    assertEquals(accounts, db.count("select count(*) from accounts"));
    mvc.perform(
            json(
                as(post("/api/attempts"), u),
                Map.of("contentId", sqlId, "mode", "SUBMIT", "code", "select 1")))
        .andExpect(status().isServiceUnavailable());
  }

  @Test
  void failedKnowledgeCheckCreatesRevisionAndScheduleRecordsInputs() throws Exception {
    String u = learner();
    mvc.perform(
            json(
                as(post("/api/content/lesson-collections/check"), u),
                Map.of("answers", List.of(0))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.passed").value(false));
    var r =
        db.one(
            "select * from revision_items where account_id=? and content_id='lesson-collections'",
            u);
    assertEquals("KNOWLEDGE_CHECK_FAILED", r.get("reason"));
    mvc.perform(
            json(
                as(post("/api/revision/" + r.get("id") + "/feedback"), u),
                Map.of("rating", "COMFORTABLE")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.intervalDays").value(3));
    var feedback = db.one("select * from revision_feedback where revision_id=?", r.get("id"));
    assertEquals(1, ((Number) feedback.get("previousInterval")).intValue());
    assertEquals(3, ((Number) feedback.get("nextInterval")).intValue());
  }

  @Test
  void readingSelfCompletionAndKnowledgePassAreDistinct() throws Exception {
    String u = learner();
    mvc.perform(json(as(post("/api/progress/lesson-collections"), u), Map.of("status", "READ")))
        .andExpect(status().isOk());
    mvc.perform(as(get("/api/dashboard"), u))
        .andExpect(jsonPath("$.read").value(1))
        .andExpect(jsonPath("$.completed").value(0));
    mvc.perform(
            json(
                as(post("/api/content/lesson-collections/check"), u),
                Map.of("answers", List.of(1))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.passed").value(true));
    mvc.perform(json(as(post("/api/progress/lesson-collections"), u), Map.of("status", "READ")))
        .andExpect(status().isOk());
    assertEquals(
        "CHECK_PASSED",
        db.one(
                "select status from progress where account_id=? and"
                    + " content_id='lesson-collections'",
                u)
            .get("status"));
  }

  Map<String, Object> plan(String u, int minutes, String date, List<String> goals)
      throws Exception {
    return result(
        mvc.perform(
                json(
                    as(post("/api/planner/generate"), u),
                    Map.of(
                        "days",
                        List.of(1, 2, 3, 4, 5, 6, 7),
                        "minutesPerDay",
                        minutes,
                        "targetDate",
                        date,
                        "goals",
                        goals)))
            .andExpect(status().isOk()));
  }

  @Test
  void insufficientCapacityNeverSchedulesAChildOfAnUnscheduledPrerequisite() throws Exception {
    String u = learner();
    String parent = "capacity-parent-" + UUID.randomUUID();
    String child = "capacity-child-" + UUID.randomUUID();
    var fixture = new LinkedHashMap<>(content.raw("dsa-window-sum"));
    fixture.put("id", parent);
    fixture.put("version", 1);
    fixture.put("minutes", 30);
    fixture.put("prerequisites", List.of());
    content.insert(fixture, "PUBLISHED", 999);
    fixture.put("id", child);
    fixture.put("minutes", 20);
    fixture.put("prerequisites", List.of(parent));
    content.insert(fixture, "PUBLISHED", 1000);
    try {
      var p = plan(u, 10, "2026-11-05", List.of(child));
      assertEquals(0, ((List<?>) p.get("tasks")).size());
      assertTrue(((Number) p.get("shortfallMinutes")).intValue() > 0);
      assertTrue(((List<?>) p.get("unscheduledContentIds")).containsAll(List.of(parent, child)));
    } finally {
      db.update("update content_items set publication='ARCHIVED' where id in (?,?)", parent, child);
    }
  }

  @Test
  void regenerationPreservesCompletedAndManualTasksAndAvoidsDuplicates() throws Exception {
    String u = learner();
    var p = plan(u, 120, "2026-11-06", List.of("dsa-window-sum", "sql-quiet-customers"));
    List<Map<String, Object>> tasks = (List<Map<String, Object>>) p.get("tasks");
    var first = tasks.getFirst();
    mvc.perform(
            json(
                as(patch("/api/planner/" + first.get("id")), u),
                Map.of("status", "COMPLETED", "date", "2026-11-04")))
        .andExpect(status().isOk());
    var second = tasks.getLast();
    mvc.perform(
            json(as(patch("/api/planner/" + second.get("id")), u), Map.of("date", "2026-11-06")))
        .andExpect(status().isOk());
    plan(u, 120, "2026-11-07", List.of("dsa-window-sum", "sql-quiet-customers"));
    assertEquals(
        "COMPLETED",
        db.one("select status from planner_tasks where id=?", first.get("id")).get("status"));
    assertEquals(
        "2026-11-06",
        db.one("select scheduled_date from planner_tasks where id=?", second.get("id"))
            .get("scheduledDate"));
    assertEquals(2, db.count("select count(*) from planner_tasks where account_id=?", u));
    mvc.perform(
            json(
                as(patch("/api/planner/" + first.get("id")), learner()),
                Map.of("status", "SKIPPED")))
        .andExpect(status().isNotFound());
  }

  @Test
  void fixedUtcInstantUsesLearnerDateAcrossInternationalDateBoundary() throws Exception {
    when(clock.instant()).thenReturn(Instant.parse("2026-11-04T10:30:00Z"));
    String east = learner(), west = learner();
    db.update("update accounts set timezone='Pacific/Kiritimati' where id=?", east);
    db.update("update accounts set timezone='Pacific/Pago_Pago' where id=?", west);
    mvc.perform(as(get("/api/dashboard"), east)).andExpect(jsonPath("$.today").value("2026-11-05"));
    mvc.perform(as(get("/api/dashboard"), west)).andExpect(jsonPath("$.today").value("2026-11-03"));
    var eastPlan = plan(east, 60, "2026-11-05", List.of("dsa-window-sum"));
    var westPlan = plan(west, 60, "2026-11-03", List.of("dsa-window-sum"));
    assertEquals(
        "2026-11-05",
        ((List<Map<String, Object>>) eastPlan.get("tasks")).getFirst().get("scheduledDate"));
    assertEquals(
        "2026-11-03",
        ((List<Map<String, Object>>) westPlan.get("tasks")).getFirst().get("scheduledDate"));
  }

  @Test
  void selfReportedPortfolioIsPrivateUntilPublishAndRevocable() throws Exception {
    String u = learner();
    mvc.perform(
            json(
                as(post("/api/attempts"), u),
                Map.of(
                    "contentId",
                    "the-last-seat",
                    "mode",
                    "SELF_REPORT",
                    "report",
                    "Local tests passed according to learner")))
        .andExpect(status().isCreated())
        .andExpect(jsonPath("$.verified").value(false));
    var p =
        result(
            mvc.perform(
                    json(
                        as(post("/api/portfolio"), u),
                        Map.of(
                            "contentId",
                            "the-last-seat",
                            "title",
                            "My investigation",
                            "explanation",
                            "Race caused a duplicate booking",
                            "patchSummary",
                            "Guard the database write",
                            "limitations",
                            "Only a self-reported local run")))
                .andExpect(status().isOk()));
    assertEquals(false, p.get("published"));
    var shared =
        result(
            mvc.perform(json(as(post("/api/portfolio/" + p.get("id") + "/publish"), u), Map.of()))
                .andExpect(status().isOk()));
    String token = shared.get("token").toString();
    var publicView =
        result(mvc.perform(req(get("/api/shares/" + token))).andExpect(status().isOk()));
    assertEquals("SELF_REPORTED", publicView.get("provenance"));
    for (String forbidden :
        List.of("accountId", "source", "report", "notes", "solution", "referenceCode", "shareHash"))
      assertFalse(publicView.containsKey(forbidden));
    mvc.perform(json(as(post("/api/portfolio/" + p.get("id") + "/revoke"), u), Map.of()))
        .andExpect(status().isOk());
    mvc.perform(req(get("/api/shares/" + token))).andExpect(status().isNotFound());
  }

  @Test
  void paidReferenceAndLearnerPrivateStateNeverEnterPublicShare() throws Exception {
    String u = learner();
    mvc.perform(
            json(
                as(post("/api/billing/checkout"), u),
                Map.of("productId", "incident-pack", "clientRequestId", Db.id())))
        .andExpect(status().isServiceUnavailable());
    assertEquals(0, db.count("select count(*) from entitlements where account_id=?", u));
    mvc.perform(
            req(post("/api/billing/webhook")).contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isServiceUnavailable());
  }

  @Test
  void oversizedRequestIsRejectedEvenWhenLengthIsUnknown() throws Exception {
    mvc.perform(
            req(post("/api/auth/register"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("x".repeat(524289))
                .with(
                    r -> {
                      r.addHeader("Transfer-Encoding", "chunked");
                      return r;
                    }))
        .andExpect(status().isPayloadTooLarge());
  }

  @Test
  void roadmapPreservesActiveAuthoredSectionsAndRetiresLessons() throws Exception {
    var route = result(mvc.perform(req(get("/api/roadmap"))).andExpect(status().isOk()));
    assertEquals(5, ((List<?>) route.get("sections")).size());
    assertEquals(
        "dsa-stable-compaction",
        ((List<Map<String, Object>>) route.get("items")).getFirst().get("id"));
    assertTrue(
        ((List<Map<String, Object>>) route.get("items"))
            .stream().noneMatch(item -> "LESSON".equals(item.get("kind"))));
  }

  @Test
  void reproductionAndFixNotesPersistAndFirstExplanationSurvivesFollowup() throws Exception {
    String u = learner();
    Map<String, Object> initial =
        Map.of(
            "step",
            4,
            "hypothesis",
            "Race condition",
            "reproduction",
            "Two controlled concurrent requests",
            "fix",
            "Atomic update",
            "rootCause",
            "Read and write were separated",
            "chosenFix",
            "Database invariant",
            "monitoring",
            "Count conflicts");
    mvc.perform(json(as(put("/api/labs/the-last-seat/progress"), u), initial))
        .andExpect(status().isOk());
    mvc.perform(as(get("/api/labs/the-last-seat/progress"), u))
        .andExpect(jsonPath("$.reproduction").value("Two controlled concurrent requests"))
        .andExpect(jsonPath("$.fix").value("Atomic update"));
    Map<String, Object> followup = new LinkedHashMap<>(initial);
    followup.put("rootCause", "New follow-up explanation");
    followup.put("followUp", "Two instances share the database");
    mvc.perform(json(as(put("/api/labs/the-last-seat/progress"), u), followup))
        .andExpect(status().isOk());
    assertEquals(
        "Read and write were separated",
        db.one(
                "select root_cause from lab_explanations where account_id=? and"
                    + " content_id='the-last-seat' and phase='INITIAL'",
                u)
            .get("rootCause"));
    var export = result(mvc.perform(as(get("/api/export"), u)).andExpect(status().isOk()));
    assertFalse(((List<?>) export.get("labExplanations")).isEmpty());
  }

  @Test
  void contentUpdateDoesNotRewriteHistoricalPortfolioEvidence() throws Exception {
    String u = learner(), id = "historical-" + UUID.randomUUID();
    var original = new LinkedHashMap<>(content.raw("the-last-seat"));
    original.put("id", id);
    original.put("version", 1);
    original.put("title", "Original incident title");
    content.insert(original, "PUBLISHED", 999);
    mvc.perform(
            json(
                as(post("/api/attempts"), u),
                Map.of("contentId", id, "mode", "SELF_REPORT", "report", "Version one report")))
        .andExpect(status().isCreated());
    var draft =
        result(
            mvc.perform(
                    json(
                        as(post("/api/portfolio"), u),
                        Map.of(
                            "contentId",
                            id,
                            "title",
                            "Historical study",
                            "explanation",
                            "Original explanation",
                            "patchSummary",
                            "Guarded writes",
                            "limitations",
                            "Self-reported")))
                .andExpect(status().isOk()));
    var newer = new LinkedHashMap<>(original);
    newer.put("version", 2);
    newer.put("title", "Revised incident title");
    content.insert(newer, "PUBLISHED", 999);
    var published =
        result(
            mvc.perform(
                    json(as(post("/api/portfolio/" + draft.get("id") + "/publish"), u), Map.of()))
                .andExpect(status().isOk()));
    mvc.perform(req(get("/api/shares/" + published.get("token"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.incidentTitle").value("Original incident title"))
        .andExpect(jsonPath("$.contentVersion").value(1));
  }

  @Test
  void paidReferenceCopiedWithChangedWhitespaceCannotBePublished() throws Exception {
    String u = learner();
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        u,
        Db.now());
    mvc.perform(
            json(
                as(post("/api/attempts"), u),
                Map.of(
                    "contentId",
                    "the-slow-catalogue",
                    "mode",
                    "SELF_REPORT",
                    "report",
                    "Local report")))
        .andExpect(status().isCreated());
    String protectedText = content.raw("the-slow-catalogue").get("solution").toString();
    assertTrue(protectedText.length() > 80);
    var p =
        result(
            mvc.perform(
                    json(
                        as(post("/api/portfolio"), u),
                        Map.of(
                            "contentId",
                            "the-slow-catalogue",
                            "title",
                            "Unsafe copied reference",
                            "explanation",
                            protectedText.replaceAll("\\s+", "  "),
                            "patchSummary",
                            "Query projection",
                            "limitations",
                            "Self-reported")))
                .andExpect(status().isOk()));
    mvc.perform(json(as(post("/api/portfolio/" + p.get("id") + "/publish"), u), Map.of()))
        .andExpect(status().isBadRequest());
    assertEquals(
        false, db.one("select published from portfolio where id=?", p.get("id")).get("published"));
  }

  @Test
  void mismatchedBundleVersionIsUnavailableRatherThanServingOldCode() {
    var storage = new LocalArtifactStorage(new ApplicationSecurityTest().props(true), db);
    var error =
        assertThrows(
            org.springframework.web.server.ResponseStatusException.class,
            () -> storage.labBundle("the-last-seat", "starter", 999));
    assertEquals(503, error.getStatusCode().value());
  }
}
