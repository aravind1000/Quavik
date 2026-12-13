package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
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
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-workspace-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class WorkspaceIntegrationTest {
  // Historical bug-notebook data tests bypass only MVC retirement registration, never ownership.
  // Focus/list/snippet flows remain live; the real retirement gate has its own integration suite.
  @MockitoBean RetiredFeatureRoutes historicalRouteGate;
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired ContentService content;
  @Autowired FocusSessionService focus;
  @MockitoBean Clock clock;
  String ip;
  Instant start;

  @BeforeEach
  void setup() {
    ip = "workspace-" + UUID.randomUUID();
    start = Instant.parse("2026-11-04T10:30:00Z");
    time(start);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(inv -> Clock.fixed(clock.instant(), inv.getArgument(0)));
  }

  void time(Instant instant) {
    when(clock.instant()).thenReturn(instant);
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Workspace learner','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        Db.now());
    return id;
  }

  MockHttpServletRequestBuilder request(MockHttpServletRequestBuilder request, String owner) {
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

  Map<String, Object> createList(String owner, String title, List<String> ids) throws Exception {
    return result(
        mvc.perform(
                json(
                    request(post("/api/workspace/lists"), owner),
                    Map.of("title", title, "description", "Private plan", "contentIds", ids)))
            .andExpect(status().isOk()));
  }

  Map<String, Object> start(String owner, int minutes) throws Exception {
    return result(
        mvc.perform(
                json(
                    request(post("/api/workspace/focus-sessions"), owner),
                    Map.of(
                        "label",
                        "Focused practice",
                        "plannedMinutes",
                        minutes,
                        "startedAt",
                        "2000-01-01T00:00:00Z")))
            .andExpect(status().isOk()));
  }

  @Test
  void listOrderingIsPersistedAndInvalidReplacementRollsBackWithoutCrossAccountAccess()
      throws Exception {
    String a = account(), b = account();
    var list = createList(a, "Interview practice", List.of("lesson-collections", "dsa-window-sum"));
    String id = list.get("id").toString();
    mvc.perform(
            json(
                request(put("/api/workspace/lists/" + id + "/items"), a),
                Map.of("contentIds", List.of("dsa-window-sum", "lesson-collections"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items[0].contentId").value("dsa-window-sum"));
    mvc.perform(
            json(
                request(put("/api/workspace/lists/" + id), a),
                Map.of("title", "Rename only", "description", "Keep my order")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.contentIds[0]").value("dsa-window-sum"));
    mvc.perform(
            json(
                request(put("/api/workspace/lists/" + id), a),
                Map.of("title", "Must roll back", "contentIds", List.of("the-slow-catalogue"))))
        .andExpect(status().isForbidden());
    mvc.perform(request(get("/api/workspace/lists/" + id), a))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title").value("Rename only"))
        .andExpect(jsonPath("$.itemCount").value(2));
    mvc.perform(
            json(
                request(post("/api/workspace/lists/" + id + "/items"), a),
                Map.of("contentId", "lesson-collections")))
        .andExpect(status().isConflict());
    mvc.perform(request(get("/api/workspace/lists/" + id), b)).andExpect(status().isNotFound());
    mvc.perform(json(request(put("/api/workspace/lists/" + id), b), Map.of("title", "Stolen")))
        .andExpect(status().isNotFound());
    mvc.perform(request(delete("/api/workspace/lists/" + id), b).with(csrf()))
        .andExpect(status().isNotFound());
    mvc.perform(request(get("/api/workspace/lists"), b)).andExpect(content().json("[]"));
    mvc.perform(
            json(
                request(put("/api/workspace/lists/" + id + "/items"), a),
                Map.of("contentIds", List.of("lesson-collections", "lesson-collections"))))
        .andExpect(status().isBadRequest());
  }

  @Test
  void listResolutionDoesNotLeakRevokedPaidOrArchivedContentAndAllowsExplicitRemoval()
      throws Exception {
    String a = account();
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        a,
        Db.now());
    String archived = "workspace-lesson-" + UUID.randomUUID();
    var lesson = new LinkedHashMap<>(content.raw("lesson-collections"));
    lesson.put("id", archived);
    lesson.put("version", 1);
    content.insert(lesson, "PUBLISHED", 999);
    var list = createList(a, "Gated list", List.of("the-slow-catalogue", archived));
    String id = list.get("id").toString();
    db.update("update entitlements set active=false where account_id=?", a);
    db.update("update content_items set publication='ARCHIVED' where id=?", archived);
    mvc.perform(
            json(
                request(put("/api/workspace/lists/" + id + "/items"), a),
                Map.of("contentIds", List.of(archived, "the-slow-catalogue"))))
        .andExpect(status().isOk());
    mvc.perform(
            json(
                request(put("/api/workspace/lists/" + id + "/items"), a),
                Map.of("contentIds", List.of("the-slow-catalogue", archived))))
        .andExpect(status().isOk());
    mvc.perform(request(get("/api/workspace/lists/" + id), a))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items[0].available").value(false))
        .andExpect(jsonPath("$.items[0].reason").value("ACCESS_REQUIRED"))
        .andExpect(jsonPath("$.items[0].title").doesNotExist())
        .andExpect(jsonPath("$.items[1].reason").value("UNPUBLISHED"))
        .andExpect(jsonPath("$.items[1].title").doesNotExist());
    mvc.perform(
            request(delete("/api/workspace/lists/" + id + "/items/the-slow-catalogue"), a)
                .with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.itemCount").value(1))
        .andExpect(jsonPath("$.items[0].position").value(0));
  }

  @Test
  void lossOfPackAccessDoesNotLockOwnedPrivateSnippetAndInvestigationEdits() throws Exception {
    String a = account();
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        a,
        Db.now());
    var snippetBody =
        new LinkedHashMap<String, Object>(
            Map.of(
                "title",
                "Owned paid-lab notes",
                "language",
                "JAVA",
                "code",
                "my original draft",
                "contentId",
                "the-slow-catalogue"));
    var snippet =
        result(
            mvc.perform(json(request(post("/api/workspace/snippets"), a), snippetBody))
                .andExpect(status().isOk()));
    var bugBody =
        new LinkedHashMap<String, Object>(
            Map.of(
                "title", "Own investigation", "status", "OPEN", "contentId", "the-slow-catalogue"));
    var bug =
        result(
            mvc.perform(json(request(post("/api/workspace/bugs"), a), bugBody))
                .andExpect(status().isOk()));
    db.update("update entitlements set active=false where account_id=?", a);
    snippetBody.put("code", "my revised original draft");
    mvc.perform(json(request(put("/api/workspace/snippets/" + snippet.get("id")), a), snippetBody))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.code").value("my revised original draft"))
        .andExpect(jsonPath("$.contentVersion").value(2));
    bugBody.put("status", "INVESTIGATING");
    mvc.perform(json(request(put("/api/workspace/bugs/" + bug.get("id")), a), bugBody))
        .andExpect(status().isOk());
    mvc.perform(json(request(post("/api/workspace/snippets"), a), snippetBody))
        .andExpect(status().isForbidden());
    mvc.perform(request(get("/api/content/the-slow-catalogue/solution"), a))
        .andExpect(status().isForbidden());
  }

  @Test
  void snippetSourceAndDisplayTagsArePreservedWithoutExecutionOrOtherAccountAccess()
      throws Exception {
    String a = account(), b = account(), source = "\n  DROP TABLE accounts; -- saved text only\r\n";
    var saved =
        result(
            mvc.perform(
                    json(
                        request(post("/api/workspace/snippets"), a),
                        Map.of(
                            "title",
                            "Transaction notes",
                            "language",
                            "SQL",
                            "code",
                            source,
                            "description",
                            "Inspect later",
                            "tags",
                            List.of("Transactions", "Review"))))
                .andExpect(status().isOk()));
    String id = saved.get("id").toString();
    assertEquals(source, saved.get("code"));
    assertEquals(List.of("Transactions", "Review"), saved.get("tags"));
    mvc.perform(request(get("/api/workspace/snippets").param("q", "transactions"), a))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].id").value(id))
        .andExpect(jsonPath("$[0].code").doesNotExist());
    mvc.perform(request(get("/api/workspace/snippets/" + id), a))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.code").value(source));
    mvc.perform(request(get("/api/workspace/snippets/" + id), b)).andExpect(status().isNotFound());
    mvc.perform(
            json(
                request(put("/api/workspace/snippets/" + id), b),
                Map.of("title", "Overwrite", "language", "JAVA", "code", "stolen")))
        .andExpect(status().isNotFound());
    mvc.perform(request(delete("/api/workspace/snippets/" + id), b).with(csrf()))
        .andExpect(status().isNotFound());
    mvc.perform(
            json(
                request(post("/api/workspace/snippets"), a),
                Map.of("title", "Invalid language", "language", "UNSUPPORTED", "code", "print(1)")))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors").isArray());
    mvc.perform(
            json(
                request(post("/api/workspace/snippets"), a),
                Map.of("title", "Too large", "language", "JAVA", "code", "x".repeat(100001))))
        .andExpect(status().isBadRequest());
    assertEquals(1, db.count("select count(*) from accounts where id=?", a));
    assertEquals(
        0, db.count("select count(*) from progress where account_id=? and status='VERIFIED'", a));
  }

  @Test
  void allPinnedEditorLanguagesPersistAsOwnedTextAndFiltersRejectUnknownIds() throws Exception {
    String a = account(), b = account(), python = null;
    assertEquals(91, SnippetLanguages.IDS.size());
    assertTrue(SnippetLanguages.IDS.stream().mapToInt(String::length).max().orElseThrow() > 40);
    for (String language : new TreeSet<>(SnippetLanguages.IDS)) {
      ip = "snippet-language-" + language + "-" + UUID.randomUUID();
      String source = "\n  Private " + language + " source, never executed\r\n";
      var saved =
          result(
              mvc.perform(
                      json(
                          request(post("/api/workspace/snippets"), a),
                          Map.of(
                              "title", "Editor " + language, "language", language, "code", source)))
                  .andExpect(status().isOk())
                  .andExpect(jsonPath("$.language").value(language))
                  .andExpect(jsonPath("$.code").value(source)));
      mvc.perform(request(get("/api/workspace/snippets").param("language", language), a))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.length()").value(1))
          .andExpect(jsonPath("$[0].language").value(language))
          .andExpect(jsonPath("$[0].code").doesNotExist());
      if (language.equals("PYTHON")) python = saved.get("id").toString();
    }
    assertNotNull(python);
    mvc.perform(request(get("/api/workspace/snippets/" + python), b))
        .andExpect(status().isNotFound());
    mvc.perform(
            json(
                request(put("/api/workspace/snippets/" + python), b),
                Map.of("title", "Not owned", "language", "RUST", "code", "fn main() {}")))
        .andExpect(status().isNotFound());
    mvc.perform(request(get("/api/workspace/snippets").param("language", "NOT_A_LANGUAGE"), a))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(
                request(post("/api/workspace/snippets"), a),
                Map.of("title", "Invalid", "language", "NOT_A_LANGUAGE", "code", "rawtext")))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.errors").isArray());
    assertEquals(91, db.count("select count(*) from workspace_snippets where account_id=?", a));
    assertEquals(0, db.count("select count(*) from attempts where account_id=?", a));
    assertEquals(
        0, db.count("select count(*) from progress where account_id=? and status='VERIFIED'", a));
  }

  @Test
  void privateInvestigationLifecycleIsSelfReportedAndCannotChangeAnotherAccount() throws Exception {
    String a = account(), b = account();
    var body =
        new LinkedHashMap<String, Object>(
            Map.of(
                "title",
                "Booking investigation",
                "description",
                "Reproduce before fixing",
                "status",
                "OPEN",
                "contentId",
                "the-last-seat",
                "rootCause",
                "",
                "resolution",
                ""));
    var saved =
        result(
            mvc.perform(json(request(post("/api/workspace/bugs"), a), body))
                .andExpect(status().isOk()));
    String id = saved.get("id").toString();
    body.put("status", "INVESTIGATING");
    mvc.perform(json(request(put("/api/workspace/bugs/" + id), a), body))
        .andExpect(status().isOk());
    body.put("status", "RESOLVED");
    body.put("rootCause", "Read then write race");
    body.put("resolution", "Database invariant");
    mvc.perform(json(request(put("/api/workspace/bugs/" + id), a), body))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.provenance").value("SELF_REPORTED"));
    mvc.perform(request(get("/api/workspace/bugs/" + id), b)).andExpect(status().isNotFound());
    mvc.perform(json(request(put("/api/workspace/bugs/" + id), b), body))
        .andExpect(status().isNotFound());
    mvc.perform(request(delete("/api/workspace/bugs/" + id), b).with(csrf()))
        .andExpect(status().isNotFound());
    assertEquals(0, db.count("select count(*) from attempts where account_id=?", a));
    assertEquals(0, db.count("select count(*) from progress where account_id=?", a));
  }

  @Test
  void orderedSubjectPinsAreOwnedPersistedAndValidatedInDashboard() throws Exception {
    String a = account(), b = account();
    mvc.perform(
            json(
                request(put("/api/workspace/pins"), a),
                Map.of("subjects", List.of("SQL", "DSA", "LESSON"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.subjects[0]").value("SQL"));
    mvc.perform(request(get("/api/dashboard"), a))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.pinnedSubjects[1]").value("DSA"))
        .andExpect(jsonPath("$.focusSecondsToday").value(0));
    mvc.perform(request(get("/api/workspace/pins"), b)).andExpect(jsonPath("$.subjects").isEmpty());
    mvc.perform(
            json(request(put("/api/workspace/pins"), a), Map.of("subjects", List.of("SQL", "SQL"))))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(
                request(put("/api/workspace/pins"), a), Map.of("subjects", List.of("UNSUPPORTED"))))
        .andExpect(status().isBadRequest());
    mvc.perform(request(get("/api/workspace/pins"), a))
        .andExpect(jsonPath("$.subjects[0]").value("SQL"));
  }

  @Test
  void focusUsesActualServerElapsedTimeExcludesPauseAndCompletesIdempotently() throws Exception {
    String a = account(), b = account();
    var session = start(a, 5);
    String id = session.get("id").toString();
    assertEquals(start.toString(), session.get("startedAt"));
    mvc.perform(
            json(
                request(post("/api/workspace/focus-sessions/" + id + "/complete"), a),
                Map.of("elapsedSeconds", 99999)))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(request(post("/api/workspace/focus-sessions"), a), Map.of("plannedMinutes", 5)))
        .andExpect(status().isConflict());
    mvc.perform(request(post("/api/workspace/focus-sessions/" + id + "/pause"), b).with(csrf()))
        .andExpect(status().isNotFound());
    time(start.plusSeconds(90));
    mvc.perform(request(get("/api/workspace/focus-sessions/" + id), a))
        .andExpect(jsonPath("$.elapsedSeconds").value(90))
        .andExpect(jsonPath("$.creditedSeconds").value(0));
    mvc.perform(request(post("/api/workspace/focus-sessions/" + id + "/pause"), a).with(csrf()))
        .andExpect(jsonPath("$.status").value("PAUSED"));
    time(start.plusSeconds(390));
    mvc.perform(request(get("/api/workspace/focus-sessions/" + id), a))
        .andExpect(jsonPath("$.elapsedSeconds").value(90));
    mvc.perform(request(post("/api/workspace/focus-sessions/" + id + "/resume"), a).with(csrf()))
        .andExpect(status().isOk());
    time(start.plusSeconds(420));
    mvc.perform(
            json(
                request(post("/api/workspace/focus-sessions/" + id + "/complete"), a),
                Map.of("durationMinutes", 50000)))
        .andExpect(status().isBadRequest());
    mvc.perform(
            json(request(post("/api/workspace/focus-sessions/" + id + "/complete"), a), Map.of()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.elapsedSeconds").value(120))
        .andExpect(jsonPath("$.creditedSeconds").value(120))
        .andExpect(jsonPath("$.provenance").value("RECORDED_TIMER"));
    mvc.perform(request(post("/api/workspace/focus-sessions/" + id + "/complete"), a).with(csrf()))
        .andExpect(jsonPath("$.creditedSeconds").value(120));
    mvc.perform(request(get("/api/dashboard"), a))
        .andExpect(jsonPath("$.focusSecondsToday").value(120));
    mvc.perform(request(get("/api/workspace/focus-sessions"), b))
        .andExpect(jsonPath("$.todaySeconds").value(0))
        .andExpect(jsonPath("$.active").doesNotExist());
    assertEquals(
        0, db.count("select count(*) from progress where account_id=? and status='VERIFIED'", a));
  }

  @Test
  void focusDateUsesStartTimezoneAndCreditCannotExceedPlannedTime() throws Exception {
    String a = account();
    db.update("update accounts set timezone='Pacific/Kiritimati' where id=?", a);
    var session = start(a, 5);
    String id = session.get("id").toString();
    assertEquals("2026-11-05", session.get("studyDate"));
    assertEquals("Pacific/Kiritimati", session.get("timezone"));
    db.update("update accounts set timezone='Pacific/Pago_Pago' where id=?", a);
    time(start.plusSeconds(600));
    mvc.perform(request(post("/api/workspace/focus-sessions/" + id + "/complete"), a).with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.creditedSeconds").value(300))
        .andExpect(jsonPath("$.elapsedSeconds").value(600))
        .andExpect(jsonPath("$.studyDate").value("2026-11-05"))
        .andExpect(jsonPath("$.timezone").value("Pacific/Kiritimati"));
  }

  @Test
  void expiredFocusCannotCreditAndDailyAllowanceIsEnforced() throws Exception {
    String a = account();
    String id = start(a, 5).get("id").toString();
    time(start.plus(Duration.ofHours(25)));
    mvc.perform(request(get("/api/workspace/focus-sessions/" + id), a))
        .andExpect(jsonPath("$.expired").value(true));
    mvc.perform(request(post("/api/workspace/focus-sessions/" + id + "/complete"), a).with(csrf()))
        .andExpect(status().isConflict());
    mvc.perform(request(post("/api/workspace/focus-sessions/" + id + "/cancel"), a).with(csrf()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.creditedSeconds").value(0));
    String b = account();
    LocalDate date = LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
    for (int i = 0; i < 4; i++)
      db.update(
          "insert into"
              + " focus_sessions(id,account_id,label,planned_minutes,status,measured_seconds,credited_seconds,timezone,study_date,started_at,finished_at,updated_at)"
              + " values(?,?,'Quota fixture',120,'COMPLETED',7200,7200,'UTC',?,?,?,?)",
          Db.id(),
          b,
          date,
          OffsetDateTime.ofInstant(clock.instant().minusSeconds(7200), ZoneOffset.UTC),
          OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC),
          OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC));
    mvc.perform(
            json(request(post("/api/workspace/focus-sessions"), b), Map.of("plannedMinutes", 5)))
        .andExpect(status().isConflict());
  }

  @Test
  void concurrentFocusStartsCannotCreateTwoActiveTimers() throws Exception {
    String a = account();
    var auth =
        new UsernamePasswordAuthenticationToken(
            a, null, List.of(new SimpleGrantedAuthority("ROLE_LEARNER")));
    var latch = new CountDownLatch(1);
    try (var executor = Executors.newFixedThreadPool(2)) {
      List<Future<Boolean>> results = new ArrayList<>();
      for (int i = 0; i < 2; i++)
        results.add(
            executor.submit(
                () -> {
                  latch.await();
                  try {
                    focus.start(auth, new WorkspaceRequests.FocusStart("Race", 5, null));
                    return true;
                  } catch (ResponseStatusException error) {
                    assertEquals(409, error.getStatusCode().value());
                    return false;
                  }
                }));
      latch.countDown();
      int successes = 0;
      for (var result : results) if (result.get(10, TimeUnit.SECONDS)) successes++;
      assertEquals(1, successes);
    }
    assertEquals(
        1,
        db.count(
            "select count(*) from focus_sessions where account_id=? and active_account_id=?",
            a,
            a));
  }

  @Test
  void workspaceExportContainsOnlyOwnedRowsAndCsrfRemainsRequired() throws Exception {
    String a = account(), b = account();
    createList(a, "Own export", List.of("lesson-collections"));
    createList(b, "Other private marker", List.of("lesson-collections"));
    mvc.perform(
            json(
                request(post("/api/workspace/snippets"), a),
                Map.of(
                    "title",
                    "Own snippet",
                    "language",
                    "JAVA",
                    "code",
                    "private own source",
                    "tags",
                    List.of("Owned"))))
        .andExpect(status().isOk());
    mvc.perform(
            json(
                request(post("/api/workspace/snippets"), b),
                Map.of(
                    "title",
                    "Other private marker",
                    "language",
                    "JAVA",
                    "code",
                    "other secret source")))
        .andExpect(status().isOk());
    start(a, 5);
    start(b, 5);
    var export = result(mvc.perform(request(get("/api/export"), a)).andExpect(status().isOk()));
    assertEquals(1, ((List<?>) export.get("workspaceLists")).size());
    assertEquals(1, ((List<?>) export.get("workspaceSnippets")).size());
    assertEquals(1, ((List<?>) export.get("workspaceSnippetTags")).size());
    assertEquals(1, ((List<?>) export.get("focusSessions")).size());
    assertFalse(db.stringify(export).contains("Other private marker"));
    assertFalse(db.stringify(export).contains("other secret source"));
    mvc.perform(
            request(post("/api/workspace/lists"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"title\":\"No CSRF\"}"))
        .andExpect(status().isForbidden());
    mvc.perform(get("/api/workspace/lists")).andExpect(status().isUnauthorized());
  }
}
