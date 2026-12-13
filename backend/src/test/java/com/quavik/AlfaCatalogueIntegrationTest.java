package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:alfa-catalogue-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "quavik.alfa.worker-enabled=false"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class AlfaCatalogueIntegrationTest {
  @Autowired Db db;
  @Autowired MockMvc mvc;
  @Autowired AlfaCatalogueService catalogue;
  @MockitoBean AlfaLeetcodeClient client;
  String admin, learner, ip;

  @BeforeEach
  void setup() {
    db.update("delete from alfa_catalogue_tags");
    db.update("delete from alfa_catalogue_problems");
    db.update(
        "update alfa_source_state set current_run_id=null,next_sync_at=null,last_completed_at=null"
            + " where id='ALFA'");
    db.update("delete from alfa_sync_runs");
    admin = account("ADMIN");
    learner = account("LEARNER");
    ip = "alfa-" + UUID.randomUUID();
    reset(client);
    when(client.baseUrl()).thenReturn("https://alfa-leetcode-api.onrender.com");
  }

  String account(String role) {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Alfa test','UTC',?,true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        role,
        Db.now());
    return id;
  }

  Map<String, Object> req(MockHttpServletRequestBuilder request, String actor, int status)
      throws Exception {
    request =
        request.with(
            r -> {
              r.setRemoteAddr(ip);
              return r;
            });
    if (actor != null)
      request = request.with(user(actor).roles(actor.equals(admin) ? "ADMIN" : "LEARNER"));
    var response = mvc.perform(request).andReturn().getResponse();
    assertEquals(status, response.getStatus(), response.getContentAsString());
    return response.getContentAsString().isBlank()
        ? Map.of()
        : db.parse(response.getContentAsString());
  }

  Map<String, Object> post(String path, Map<String, Object> body, int status) throws Exception {
    return req(
        org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                "/api/admin/problem-sources/alfa" + path)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(body)),
        admin,
        status);
  }

  AlfaLeetcodeClient.Problem problem(String slug, String subject, boolean premium) {
    return new AlfaLeetcodeClient.Problem(
        slug,
        "10",
        "Source " + slug,
        "Easy",
        subject,
        subject.equals("SQL") ? "Database" : "Array",
        premium,
        List.of(
            new AlfaLeetcodeClient.Tag(
                subject.equals("SQL") ? "database" : "array",
                subject.equals("SQL") ? "Database" : "Array")));
  }

  void due() {
    db.update(
        "update alfa_sync_runs set next_attempt_at=? where id=(select current_run_id from"
            + " alfa_source_state where id='ALFA')",
        Db.now().minusMinutes(1));
  }

  @Test
  void sourceEndpointsRequireAdministratorAndCsrf() throws Exception {
    req(get("/api/admin/problem-sources/alfa/status"), null, 401);
    req(get("/api/admin/problem-sources/alfa/status"), learner, 403);
    req(
        org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                "/api/admin/problem-sources/alfa/sync")
            .contentType(MediaType.APPLICATION_JSON)
            .content("{}"),
        admin,
        403);
    assertEquals(0, db.count("select count(*) from alfa_sync_runs"));
    verifyNoInteractions(client);
  }

  @Test
  void allPagesAreStagedIdempotentlyAndCompletionDoesNotPublish() throws Exception {
    when(client.fetch(0, 100))
        .thenReturn(
            new AlfaLeetcodeClient.Page(
                3,
                List.of(
                    problem("array-sync-fixture", "DSA", false),
                    problem("sql-sync-fixture", "SQL", true))));
    when(client.fetch(2, 100))
        .thenReturn(
            new AlfaLeetcodeClient.Page(3, List.of(problem("second-array-fixture", "DSA", false))));
    var run = post("/sync", Map.of(), 200);
    assertEquals(run.get("id"), post("/sync", Map.of(), 200).get("id"));
    catalogue.runNext();
    assertEquals("WAITING", ((Map<?, ?>) catalogue.status().get("run")).get("state"));
    catalogue.runNext();
    verify(client, times(1)).fetch(0, 100);
    verify(client, never()).fetch(2, 100);
    due();
    catalogue.runNext();
    var status = catalogue.status();
    var complete = (Map<?, ?>) status.get("run");
    assertEquals("COMPLETE", complete.get("state"));
    assertEquals(3, complete.get("fetched"));
    assertEquals(2, ((Map<?, ?>) status.get("catalogue")).get("DSA"));
    assertEquals(1, ((Map<?, ?>) status.get("catalogue")).get("SQL"));
    assertEquals(false, status.get("canSync"));
    assertEquals(
        0, db.count("select count(*) from dsa_problems where id='leetcode-array-sync-fixture'"));
    post("/sync", Map.of(), 429);
  }

  @Test
  void rateLimitAndAbandonedLeaseRetainCursorAndNeverInventCompletion() throws Exception {
    when(client.fetch(anyInt(), eq(100)))
        .thenThrow(new AlfaLeetcodeClient.ProviderFailure("Provider rate limit reached.", 120));
    var run = post("/sync", Map.of(), 200);
    catalogue.runNext();
    var current = (Map<?, ?>) catalogue.status().get("run");
    assertEquals("WAITING", current.get("state"));
    assertEquals(0, current.get("cursor"));
    assertNotNull(current.get("nextAttemptAt"));
    catalogue.runNext();
    verify(client, times(1)).fetch(0, 100);
    post("/sync/" + run.get("id") + "/resume", Map.of(), 409);
    db.update(
        "update alfa_sync_runs set"
            + " state='RUNNING',lease_token='abandoned',lease_until=?,next_attempt_at=null where"
            + " id=?",
        Db.now().minusMinutes(1),
        run.get("id"));
    doReturn(new AlfaLeetcodeClient.Page(1, List.of(problem("recovered-fixture", "DSA", false))))
        .when(client)
        .fetch(0, 100);
    catalogue.runNext();
    assertEquals("COMPLETE", ((Map<?, ?>) catalogue.status().get("run")).get("state"));
    assertEquals(1, db.count("select count(*) from alfa_catalogue_problems"));
  }

  @Test
  void cancellationCannotBypassProviderRetryAfter() throws Exception {
    when(client.fetch(0, 100))
        .thenThrow(new AlfaLeetcodeClient.ProviderFailure("Provider rate limit reached.", 120));
    var run = post("/sync", Map.of(), 200);
    catalogue.runNext();
    var before = (Map<?, ?>) catalogue.status().get("run");
    post("/sync/" + run.get("id") + "/cancel", Map.of(), 200);
    assertEquals(
        before.get("nextAttemptAt"),
        ((Map<?, ?>) catalogue.status().get("run")).get("nextAttemptAt"));
    post("/sync/" + run.get("id") + "/resume", Map.of(), 409);
    catalogue.runNext();
    verify(client, times(1)).fetch(0, 100);
    due();
    post("/sync/" + run.get("id") + "/resume", Map.of(), 200);
    doReturn(new AlfaLeetcodeClient.Page(1, List.of(problem("after-cooldown", "DSA", false))))
        .when(client)
        .fetch(0, 100);
    catalogue.runNext();
    assertEquals("COMPLETE", ((Map<?, ?>) catalogue.status().get("run")).get("state"));
  }

  @Test
  void shrinkingProviderTotalRollsBackThePageWithoutClaimingCompletion() throws Exception {
    when(client.fetch(0, 100))
        .thenReturn(
            new AlfaLeetcodeClient.Page(
                3,
                List.of(
                    problem("first-shrink", "DSA", false),
                    problem("second-shrink", "SQL", false))));
    when(client.fetch(2, 100))
        .thenReturn(new AlfaLeetcodeClient.Page(2, List.of(problem("third-shrink", "DSA", false))));
    post("/sync", Map.of(), 200);
    catalogue.runNext();
    due();
    catalogue.runNext();
    var run = (Map<?, ?>) catalogue.status().get("run");
    assertEquals("WAITING", run.get("state"));
    assertEquals(2, run.get("cursor"));
    assertEquals(2, run.get("fetched"));
    assertNull(run.get("completedAt"));
    assertTrue(run.get("message").toString().contains("total changed"));
    assertEquals(
        0, db.count("select count(*) from alfa_catalogue_problems where slug='third-shrink'"));
  }

  @Test
  void cancelDiscardsLatePageAndResumeContinuesTheSameRun() throws Exception {
    var run = post("/sync", Map.of(), 200);
    String id = run.get("id").toString();
    when(client.fetch(0, 100))
        .thenAnswer(
            call -> {
              catalogue.cancel(admin, id);
              return new AlfaLeetcodeClient.Page(1, List.of(problem("late-fixture", "DSA", false)));
            });
    catalogue.runNext();
    assertEquals(0, db.count("select count(*) from alfa_catalogue_problems"));
    assertEquals("CANCELLED", ((Map<?, ?>) catalogue.status().get("run")).get("state"));
    post("/sync/" + id + "/resume", Map.of(), 200);
    doReturn(new AlfaLeetcodeClient.Page(1, List.of(problem("resumed-fixture", "DSA", false))))
        .when(client)
        .fetch(0, 100);
    catalogue.runNext();
    assertEquals(id, ((Map<?, ?>) catalogue.status().get("run")).get("id"));
    assertEquals(1, db.count("select count(*) from alfa_catalogue_problems"));
  }

  @Test
  void selectedSqlMetadataCreatesOnlyDraftsAndDoesNotOverwriteCuratedChanges() throws Exception {
    when(client.fetch(0, 100))
        .thenReturn(
            new AlfaLeetcodeClient.Page(
                2,
                List.of(
                    problem("premium-sql-fixture", "SQL", true),
                    problem("separate-array-fixture", "DSA", false))));
    post("/sync", Map.of(), 200);
    catalogue.runNext();
    var page = catalogue.problems("SQL", "", "", "all", 0, 25);
    assertEquals(1, page.get("total"));
    var safe = (Map<?, ?>) ((List<?>) page.get("items")).getFirst();
    assertEquals(true, safe.get("externalPremium"));
    for (String secret : List.of("body", "solution", "referenceCode", "schema", "seedRows"))
      assertFalse(safe.containsKey(secret));
    post("/import", Map.of("subject", "SQL", "ids", List.of("separate-array-fixture")), 404);
    var imported =
        post("/import", Map.of("subject", "SQL", "ids", List.of("premium-sql-fixture")), 200);
    assertEquals(1, imported.get("created"));
    var row = db.one("select * from sql_problems where id='leetcode-premium-sql-fixture'");
    assertEquals("DRAFT", row.get("publication"));
    req(get("/api/sql/problems/leetcode-premium-sql-fixture"), learner, 404);
    assertEquals(
        0, db.count("select count(*) from dsa_problems where id='leetcode-premium-sql-fixture'"));
    db.update(
        "update sql_problem_versions set title='Curated title' where"
            + " problem_id='leetcode-premium-sql-fixture'");
    var repeated =
        post("/import", Map.of("subject", "SQL", "ids", List.of("premium-sql-fixture")), 200);
    assertEquals(1, repeated.get("unchanged"));
    assertEquals(
        "Curated title",
        db.one(
                "select title from sql_problem_versions where"
                    + " problem_id='leetcode-premium-sql-fixture'")
            .get("title"));
  }

  @Test
  void brokenPaginationIsAnHonestFailureAndPartialPagesAreNotRetriedAsSuccess() throws Exception {
    var problem = problem("repeat-fixture", "DSA", false);
    when(client.fetch(anyInt(), eq(100)))
        .thenReturn(new AlfaLeetcodeClient.Page(2, List.of(problem)));
    post("/sync", Map.of(), 200);
    catalogue.runNext();
    due();
    catalogue.runNext();
    var current = (Map<?, ?>) catalogue.status().get("run");
    assertEquals("WAITING", current.get("state"));
    assertEquals(1, current.get("cursor"));
    assertEquals(1, current.get("fetched"));
    assertTrue(current.get("message").toString().contains("repeated"));
    assertNull(current.get("completedAt"));
  }
}
