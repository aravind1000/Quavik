package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.*;
import org.springframework.test.web.servlet.*;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-prep-progress-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
@Transactional
class PrepProgressIntegrationTest {
  @Autowired MockMvc mvc;
  @MockitoSpyBean Db db;
  @Autowired ContentService content;
  @Autowired AdminStudioService studio;
  @MockitoBean Clock clock;
  final Instant now = Instant.parse("2026-11-05T10:00:00Z");
  String ip;

  @BeforeEach
  void setup() {
    ip = "prep-progress-" + UUID.randomUUID();
    when(clock.instant()).thenReturn(now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
  }

  String account() {
    String owner = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Synthetic prep learner','UTC','LEARNER',true,false,?)",
        owner,
        owner + "@example.test",
        "not-a-login-password",
        Db.now());
    return owner;
  }

  Map<String, Object> roadmap(String owner) throws Exception {
    var request =
        get("/api/roadmap")
            .with(
                r -> {
                  r.setRemoteAddr(ip);
                  return r;
                });
    if (owner != null) request = request.with(user(owner).roles("LEARNER"));
    return db.parse(
        mvc.perform(request)
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString());
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> rows(Object value) {
    return (List<Map<String, Object>>) value;
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> map(Object value) {
    return (Map<String, Object>) value;
  }

  Map<String, Object> item(Map<String, Object> roadmap, String id) {
    return rows(roadmap.get("items")).stream()
        .filter(row -> row.get("id").equals(id))
        .findFirst()
        .orElseThrow();
  }

  Map<String, Object> progress(Map<String, Object> roadmap, String id) {
    return map(item(roadmap, id).get("progress"));
  }

  void progress(String owner, String id, int version, String status) {
    db.update(
        "insert into progress(account_id,content_id,content_version,status,updated_at)"
            + " values(?,?,?,?,?)",
        owner,
        id,
        version,
        status,
        OffsetDateTime.ofInstant(now.minusSeconds(300), ZoneOffset.UTC));
  }

  void attempt(
      String owner,
      String id,
      int version,
      String mode,
      String status,
      String provenance,
      String runner,
      Instant finished) {
    db.update(
        "insert into"
            + " attempts(id,account_id,content_id,content_version,mode,status,provenance,source,report,runner_version,created_at,finished_at)"
            + " values(?,?,?,?,?,?,?,'PRIVATE_SOURCE_MARKER','PRIVATE_REPORT_MARKER',?,?,?)",
        Db.id(),
        owner,
        id,
        version,
        mode,
        status,
        provenance,
        runner,
        OffsetDateTime.ofInstant(now.minusSeconds(600), ZoneOffset.UTC),
        finished == null ? null : OffsetDateTime.ofInstant(finished, ZoneOffset.UTC));
  }

  void addToRoadmap(String id, int order) {
    String section =
        db.one("select id from track_sections order by sort_order,id limit 1").get("id").toString();
    db.update(
        "insert into track_entries(section_id,content_id,sort_order) values(?,?,?)",
        section,
        id,
        order);
  }

  String clone(String original, String publication) {
    var copy = new LinkedHashMap<>(content.raw(original));
    String id = "prep-" + UUID.randomUUID();
    copy.put("id", id);
    copy.put("version", 1);
    copy.put("referenceCode", "PRIVATE_REFERENCE_MARKER");
    copy.put("evaluationCases", List.of(Map.of("privateInput", "PRIVATE_EVALUATOR_MARKER")));
    content.insert(copy, publication, 1000);
    return id;
  }

  void assertDefaults(Map<String, Object> p) {
    assertEquals(
        Set.of("status", "contentVersion", "updatedAt", "versionChanged", "verified"), p.keySet());
    assertEquals("NOT_STARTED", p.get("status"));
    assertNull(p.get("contentVersion"));
    assertNull(p.get("updatedAt"));
    assertEquals(false, p.get("versionChanged"));
    assertEquals(false, p.get("verified"));
  }

  @Test
  void anonymousProgressIsAlwaysDefaultAndProtectedContentNeverEntersListing() throws Exception {
    String owner = account(), id = clone("dsa-window-sum", "PUBLISHED");
    addToRoadmap(id, 1000);
    progress(owner, id, 1, "CHECK_PASSED");
    attempt(owner, id, 1, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-trusted", now);
    var response = roadmap(null);
    for (var entry : rows(response.get("items"))) assertDefaults(map(entry.get("progress")));
    for (var section : rows(response.get("sections")))
      for (var entry : rows(section.get("items"))) assertDefaults(map(entry.get("progress")));
    String serialized = db.stringify(response);
    for (String privateValue :
        List.of(
            owner,
            "PRIVATE_SOURCE_MARKER",
            "PRIVATE_REPORT_MARKER",
            "PRIVATE_REFERENCE_MARKER",
            "PRIVATE_EVALUATOR_MARKER",
            "accountId",
            "runnerVersion",
            "evaluationCases",
            "referenceCode",
            "solution")) assertFalse(serialized.contains(privateValue), privateValue);
    assertEquals(true, item(response, "the-slow-catalogue").get("locked"));
  }

  @Test
  void ownedProgressAndTrustedEvidenceAreBatchedOnceAndCannotLeakAcrossAccounts() throws Exception {
    String a = account(), b = account();
    progress(a, "dsa-window-sum", 1, "SELF_COMPLETED");
    progress(b, "dsa-window-sum", 1, "CHECK_PASSED");
    attempt(b, "dsa-window-sum", 1, "SUBMIT", "ACCEPTED", "VERIFIED", "private-runner", now);
    clearInvocations(db);
    var first = roadmap(a);
    assertEquals("SELF_COMPLETED", progress(first, "dsa-window-sum").get("status"));
    assertEquals(false, progress(first, "dsa-window-sum").get("verified"));
    long progressQueries =
        mockingDetails(db).getInvocations().stream()
            .filter(
                call ->
                    call.getMethod().getName().equals("rows")
                        && call.getArgument(0)
                            .toString()
                            .contains("from progress where account_id=?"))
            .count();
    long trustedQueries =
        mockingDetails(db).getInvocations().stream()
            .filter(
                call ->
                    call.getMethod().getName().equals("rows")
                        && call.getArgument(0)
                            .toString()
                            .contains("from attempts a join content_items"))
            .count();
    long rowQueries =
        mockingDetails(db).getInvocations().stream()
            .filter(call -> call.getMethod().getName().equals("rows"))
            .count();
    assertEquals(1, progressQueries);
    assertEquals(1, trustedQueries);
    assertEquals(
        1, subscriptionQueries(), "Paid-period access is resolved once for the whole roadmap");
    assertTrue(rowQueries <= 7, "Six metadata/evidence queries plus one paid-period lookup");
    assertTrue(
        mockingDetails(db).getInvocations().stream()
            .noneMatch(call -> call.getMethod().getName().equals("update")),
        "Roadmap GET must not mutate learning data");
    for (int i = 0; i < 20; i++) addToRoadmap(clone("dsa-window-sum", "PUBLISHED"), 1000 + i);
    clearInvocations(db);
    var larger = roadmap(a);
    assertEquals(rows(first.get("items")).size() + 20, rows(larger.get("items")).size());
    assertEquals(
        rowQueries,
        mockingDetails(db).getInvocations().stream()
            .filter(call -> call.getMethod().getName().equals("rows"))
            .count(),
        "Twenty additional published items must not add any metadata/evidence queries");
    assertEquals(1, subscriptionQueries());
    assertTrue(
        mockingDetails(db).getInvocations().stream()
            .noneMatch(call -> call.getMethod().getName().equals("update")),
        "Larger roadmap GET remains read-only");
    var second = roadmap(b);
    assertEquals("CHECK_PASSED", progress(second, "dsa-window-sum").get("status"));
    assertEquals(true, progress(second, "dsa-window-sum").get("verified"));
    assertFalse(db.stringify(first).contains(b));
    assertFalse(db.stringify(second).contains(a));
  }

  private long subscriptionQueries() {
    return mockingDetails(db).getInvocations().stream()
        .filter(
            call ->
                call.getMethod().getName().equals("rows")
                    && call.getArgument(0)
                        .toString()
                        .contains("from plan_subscriptions s join subscription_invoices"))
        .count();
  }

  @Test
  void staleAndMissingRowsRemainTruthfulWhileCurrentTrustedProofHasIndependentPriority()
      throws Exception {
    String owner = account(), id = clone("dsa-window-sum", "PUBLISHED");
    addToRoadmap(id, 1000);
    progress(owner, id, 1, "SELF_COMPLETED");
    attempt(owner, id, 1, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v1", now.minusSeconds(60));
    var next = new LinkedHashMap<>(content.raw(id));
    next.put("version", 2);
    next.put("title", "A new published exercise version");
    content.insert(next, "PUBLISHED", 1000);
    var historical = progress(roadmap(owner), id);
    assertEquals("SELF_COMPLETED", historical.get("status"));
    assertEquals(1, ((Number) historical.get("contentVersion")).intValue());
    assertEquals(true, historical.get("versionChanged"));
    assertEquals(false, historical.get("verified"));
    String oldTimestamp = historical.get("updatedAt").toString();
    attempt(owner, id, 2, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v2", now);
    var current = progress(roadmap(owner), id);
    assertEquals("SELF_COMPLETED", current.get("status"));
    assertEquals(true, current.get("versionChanged"));
    assertEquals(true, current.get("verified"));
    assertEquals(oldTimestamp, current.get("updatedAt"));
    attempt(owner, "dsa-first-capacity", 1, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v1", now);
    var withoutRow = progress(roadmap(owner), "dsa-first-capacity");
    assertEquals("NOT_STARTED", withoutRow.get("status"));
    assertNull(withoutRow.get("contentVersion"));
    assertNull(withoutRow.get("updatedAt"));
    assertEquals(false, withoutRow.get("versionChanged"));
    assertEquals(true, withoutRow.get("verified"));
    progress(owner, "dsa-rotation-break", 1, "READ");
    attempt(owner, "dsa-rotation-break", 1, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v1", now);
    var read = progress(roadmap(owner), "dsa-rotation-break");
    assertEquals("READ", read.get("status"));
    assertEquals(true, read.get("verified"));
  }

  @Test
  void storedVerifiedSamplesSelfReportsMalformedRunnerAndFutureResultsNeverCreateProof()
      throws Exception {
    String owner = account();
    progress(owner, "dsa-window-sum", 1, "VERIFIED");
    progress(owner, "dsa-stable-compaction", 1, "CHECK_PASSED");
    progress(owner, "dsa-pair-gap", 1, "READ");
    attempt(owner, "dsa-window-sum", 1, "SAMPLES", "ACCEPTED", "VERIFIED", "runner-v1", now);
    attempt(
        owner, "the-last-seat", 2, "SELF_REPORT", "ACCEPTED", "SELF_REPORTED", "runner-v1", now);
    attempt(owner, "dsa-run-encoding", 1, "SUBMIT", "ACCEPTED", "VERIFIED", null, now);
    attempt(owner, "dsa-nearest-repeat", 1, "SUBMIT", "ACCEPTED", "VERIFIED", " \t\n ", now);
    attempt(
        owner,
        "dsa-bracket-depth",
        1,
        "SUBMIT",
        "ACCEPTED",
        "VERIFIED",
        "runner-v1",
        now.plusSeconds(1));
    attempt(owner, "dsa-window-maximum", 1, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v1", null);
    attempt(owner, "dsa-next-warmer", 1, "SUBMIT", "WRONG_ANSWER", "VERIFIED", "runner-v1", now);
    attempt(owner, "dsa-tree-ancestor", 1, "SUBMIT", "ACCEPTED", "UNVERIFIED", "runner-v1", now);
    attempt(owner, "lesson-collections", 1, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v1", now);
    String sql =
        db.one(
                "select content_id from content_versions where kind='SQL' order by content_id limit"
                    + " 1")
            .get("contentId")
            .toString();
    attempt(owner, sql, 1, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v1", now);
    attempt(owner, "the-slow-catalogue", 2, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-v1", now);
    var response = roadmap(owner);
    for (var entry : rows(response.get("items"))) {
      boolean expected =
          entry.get("id").equals(sql) || entry.get("id").equals("the-slow-catalogue");
      assertEquals(
          expected, map(entry.get("progress")).get("verified"), entry.get("id").toString());
    }
    assertEquals("VERIFIED", progress(response, "dsa-window-sum").get("status"));
    assertEquals(false, progress(response, "dsa-window-sum").get("verified"));
    assertEquals("CHECK_PASSED", progress(response, "dsa-stable-compaction").get("status"));
    assertEquals("READ", progress(response, "dsa-pair-gap").get("status"));
    assertEquals(true, item(response, "the-slow-catalogue").get("locked"));
  }

  @Test
  void administratorRoadmapOrderAndPublishedPointersDetermineEveryReturnedItem() throws Exception {
    String admin = db.one("select id from accounts where role='ADMIN'").get("id").toString();
    var old = studio.roadmap();
    studio.saveRoadmap(
        admin,
        new AdminStudioRequests.Roadmap(
            ((Number) old.get("version")).intValue(),
            "An authored reordered route",
            "An original description",
            List.of(
                new AdminStudioRequests.Section(
                    "prep-second-first",
                    "Start with strings",
                    "Authored first description",
                    List.of("dsa-nearest-repeat", "sql-quiet-customers")),
                new AdminStudioRequests.Section(
                    "prep-first-second",
                    "Then practise",
                    "Authored second description",
                    List.of("dsa-window-sum")))));
    var response = roadmap(null);
    var sections = rows(response.get("sections"));
    assertEquals(
        List.of("prep-second-first", "prep-first-second"),
        sections.stream().map(row -> row.get("id")).toList());
    assertEquals("Authored first description", sections.getFirst().get("description"));
    assertEquals(
        List.of("dsa-nearest-repeat", "sql-quiet-customers", "dsa-window-sum"),
        rows(response.get("items")).stream().map(row -> row.get("id")).toList());
    var unpublished = new LinkedHashMap<>(content.raw("dsa-window-sum"));
    unpublished.put("version", 2);
    unpublished.put("title", "PRIVATE_UNPUBLISHED_TITLE");
    content.insert(unpublished, "DRAFT", 1000);
    var live = roadmap(null);
    assertEquals(1, ((Number) item(live, "dsa-window-sum").get("version")).intValue());
    assertFalse(db.stringify(live).contains("PRIVATE_UNPUBLISHED_TITLE"));
    db.update("update content_items set publication='ARCHIVED' where id='dsa-nearest-repeat'");
    String draft = clone("sql-quiet-customers", "DRAFT");
    addToRoadmap(draft, 1000);
    var available = roadmap(null);
    assertEquals(
        List.of("sql-quiet-customers", "dsa-window-sum"),
        rows(available.get("items")).stream().map(row -> row.get("id")).toList());
    assertEquals(2, rows(available.get("sections")).size());
    assertTrue(
        rows(available.get("items")).stream().noneMatch(row -> "LESSON".equals(row.get("kind"))));
    // Retiring a discovery category must not break a previously saved lesson link.
    var historical =
        db.parse(
            mvc.perform(get("/api/content/lesson-collections"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    assertEquals("LESSON", historical.get("kind"));
  }
}
