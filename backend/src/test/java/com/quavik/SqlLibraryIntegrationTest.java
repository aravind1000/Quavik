package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.aop.support.AopUtils;
import org.springframework.beans.factory.annotation.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-sql-library-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
@Transactional
class SqlLibraryIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired SqlService sql;
  @Autowired DsaService dsa;
  @Autowired ContentService content;

  @Autowired
  @Qualifier("sqlPracticeLibrary")
  PracticeLibraryService sqlLibrary;

  @Autowired
  @Qualifier("dsaPracticeLibrary")
  PracticeLibraryService dsaLibrary;

  String owner, other, admin, ip;

  @BeforeEach
  void setup() {
    owner = account("LEARNER");
    other = account("LEARNER");
    admin = account("ADMIN");
    ip = "sql-library-" + UUID.randomUUID();
  }

  String account(String role) {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'SQL library fixture','UTC',?,true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        role,
        Db.now());
    return id;
  }

  Map<String, Object> request(MockHttpServletRequestBuilder r, String actor, int expected)
      throws Exception {
    r =
        r.with(
            req -> {
              req.setRemoteAddr(ip);
              return req;
            });
    if (actor != null) r = r.with(user(actor).roles(actor.equals(admin) ? "ADMIN" : "LEARNER"));
    var response = mvc.perform(r).andReturn().getResponse();
    assertEquals(expected, response.getStatus(), response.getContentAsString());
    return response.getContentAsString().isBlank()
        ? Map.of()
        : db.parse(response.getContentAsString());
  }

  Map<String, Object> mutate(String path, String actor, Map<String, Object> body, int expected)
      throws Exception {
    return request(
        post("/api" + path)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(body)),
        actor,
        expected);
  }

  Map<String, Object> update(String path, String actor, Map<String, Object> body, int expected)
      throws Exception {
    return request(
        put("/api" + path)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(body)),
        actor,
        expected);
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> map(Object value) {
    return (Map<String, Object>) value;
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> rows(Object value) {
    return (List<Map<String, Object>>) value;
  }

  Map<String, Object> external(String id) {
    return new LinkedHashMap<>(
        Map.of(
            "id",
            id,
            "source",
            "LEETCODE",
            "url",
            "https://leetcode.com/problems/combine-two-tables/",
            "title",
            "Administrator supplied SQL metadata",
            "topic",
            "Joins",
            "difficulty",
            "Easy",
            "minutes",
            20,
            "externalPremium",
            true));
  }

  String published() throws Exception {
    String id = "sql-metadata-" + UUID.randomUUID();
    mutate("/admin/sql/problems", admin, external(id), 200);
    mutate("/admin/sql/problems/" + id + "/publish", admin, Map.of("expectedVersion", 1), 200);
    return id;
  }

  Map<String, Object> folder(String slug, List<String> ids) {
    return new LinkedHashMap<>(
        Map.of(
            "slug",
            slug,
            "title",
            "Original SQL collection",
            "summary",
            "An authored practice route with no reported hiring claims.",
            "access",
            "FREE",
            "illustrative",
            false,
            "sections",
            List.of(Map.of("id", "first", "title", "Joins and groups", "problemIds", ids))));
  }

  List<String> problemIds(Map<String, Object> folder) {
    return rows(map(rows(folder.get("sections")).getFirst()).get("problems")).stream()
        .map(p -> p.get("id").toString())
        .toList();
  }

  @Test
  void sharedNamedServicesRemainTransactionalAndSeedEightSqlWithoutChangingDsaOrPrice()
      throws Exception {
    assertTrue(AopUtils.isAopProxy(sqlLibrary));
    assertTrue(AopUtils.isAopProxy(dsaLibrary));
    assertNotSame(sqlLibrary, dsaLibrary);
    int dsaVersions = db.count("select count(*) from dsa_problem_versions"),
        sqlVersions = db.count("select count(*) from sql_problem_versions");
    db.update("update products set price_minor=7300,currency='EUR' where id='company-pass'");
    sql.seed();
    sql.seed();
    dsa.seed();
    assertEquals(dsaVersions, db.count("select count(*) from dsa_problem_versions"));
    assertEquals(sqlVersions, db.count("select count(*) from sql_problem_versions"));
    var overview = request(get("/api/sql/overview"), null, 200);
    assertEquals(8, ((Number) map(overview.get("counts")).get("total")).intValue());
    assertEquals(3, rows(overview.get("folders")).size());
    assertEquals(
        7300, db.one("select price_minor from products where id='company-pass'").get("priceMinor"));
    assertEquals(
        "EUR", db.one("select currency from products where id='company-pass'").get("currency"));
    assertEquals(49900, map(overview.get("product")).get("priceMinor"));
    assertEquals("INR", map(overview.get("product")).get("currency"));
    assertEquals("quavik-max", map(overview.get("product")).get("id"));
    assertEquals(
        20,
        ((Number) map(request(get("/api/dsa/overview"), null, 200).get("counts")).get("original"))
            .intValue());
    var listing = request(get("/api/sql/problems").param("size", "100"), null, 200);
    for (var item : rows(listing.get("items"))) {
      assertTrue(item.get("contentId").toString().startsWith("sql-"));
      assertEquals(false, item.get("externalPremium"));
      for (String field :
          List.of("schema", "sqlSeed", "referenceCode", "evaluationCases", "solution", "accountId"))
        assertFalse(item.containsKey(field));
    }
  }

  @Test
  void subjectBoundariesRejectCrossKindReferencesAndCrossCategoryMemberships() throws Exception {
    var input =
        new LinkedHashMap<String, Object>(
            Map.of(
                "id",
                "cross-kind",
                "source",
                "ORIGINAL",
                "contentId",
                "dsa-window-sum",
                "title",
                "Wrong kind",
                "topic",
                "SQL",
                "difficulty",
                "Easy",
                "minutes",
                20));
    mutate("/admin/sql/problems", admin, input, 400);
    input.put("contentId", "sql-quiet-customers");
    mutate("/admin/dsa/problems", admin, input, 400);
    mutate("/admin/sql/folders", admin, folder("cross-subject", List.of("dsa-window-sum")), 404);
    request(get("/api/sql/problems/dsa-window-sum"), null, 404);
    request(get("/api/dsa/problems/sql-quiet-customers"), null, 404);
    input.put("id", "original-premium");
    input.put("externalPremium", true);
    mutate("/admin/sql/problems", admin, input, 400);
  }

  @Test
  void oneCompanyPassUnlocksBothLibrariesWhileLockedCountersAndFiltersDoNotLeakMembers()
      throws Exception {
    request(get("/api/sql/folders/northstar-engineering-sql"), null, 403);
    request(get("/api/sql/problems").param("folder", "northstar-engineering-sql"), owner, 403);
    request(get("/api/sql/problems").param("company", "Northstar Engineering"), owner, 403);
    var locked =
        rows(request(get("/api/sql/overview"), owner, 200).get("folders")).stream()
            .filter(r -> Boolean.TRUE.equals(r.get("locked")))
            .findFirst()
            .orElseThrow();
    assertNull(locked.get("completedCount"));
    assertFalse(locked.containsKey("sections"));
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'company-pass',true,?)",
        owner,
        Db.now());
    assertEquals(
        3,
        problemIds(request(get("/api/sql/folders/northstar-engineering-sql"), owner, 200)).size());
    request(get("/api/dsa/folders/northstar-engineering"), owner, 200);
    request(get("/api/sql/folders/northstar-engineering-sql"), other, 403);
    db.update(
        "update entitlements set active=false where account_id=? and product_id='company-pass'",
        owner);
    request(get("/api/sql/folders/northstar-engineering-sql"), owner, 403);
    request(get("/api/dsa/folders/northstar-engineering"), owner, 403);
  }

  @Test
  void sqlAdminCrudKeepsPublishedVersionUntilExplicitCasPublishAndArchive() throws Exception {
    request(get("/api/admin/sql/problems"), owner, 403);
    mutate("/admin/sql/problems", owner, external("forbidden"), 403);
    String id = published();
    var edit = external(id);
    edit.put("title", "SQL draft edition two");
    edit.put("expectedVersion", 1);
    update("/admin/sql/problems/" + id, admin, edit, 200);
    assertEquals(
        "Administrator supplied SQL metadata",
        request(get("/api/sql/problems/" + id), null, 200).get("title"));
    assertEquals(
        "SQL draft edition two",
        request(get("/api/admin/sql/problems/" + id), admin, 200).get("title"));
    mutate("/admin/sql/problems/" + id + "/publish", admin, Map.of("expectedVersion", 1), 409);
    mutate("/admin/sql/problems/" + id + "/publish", admin, Map.of("expectedVersion", 2.0), 400);
    mutate("/admin/sql/problems/" + id + "/publish", admin, Map.of("expectedVersion", 2), 200);
    var live = request(get("/api/sql/problems/" + id), null, 200);
    assertEquals("SQL draft edition two", live.get("title"));
    assertEquals(true, live.get("externalPremium"));
    mutate("/admin/sql/problems/" + id + "/archive", admin, Map.of("expectedVersion", 2), 200);
    request(get("/api/sql/problems/" + id), null, 404);
    assertEquals(2, db.count("select count(*) from sql_problem_versions where problem_id=?", id));
  }

  @Test
  void orderedSqlFoldersValidateDraftsPreviewAndPublicationWithoutDsaSideEffects()
      throws Exception {
    String slug = "sql-route-" + UUID.randomUUID();
    // Resolve a second original from the actual published SQL library rather than assuming a seed
    // ID.
    String second =
        rows(request(get("/api/sql/problems").param("size", "100"), null, 200).get("items"))
            .stream()
            .map(p -> p.get("id").toString())
            .filter(id -> !id.equals("sql-quiet-customers"))
            .findFirst()
            .orElseThrow();
    var input = folder(slug, List.of("sql-quiet-customers", second));
    mutate("/admin/sql/folders", admin, input, 200);
    assertEquals(
        List.of("sql-quiet-customers", second),
        problemIds(request(get("/api/admin/sql/folders/" + slug + "/preview"), admin, 200)));
    request(get("/api/sql/folders/" + slug), null, 404);
    mutate("/admin/sql/folders/" + slug + "/publish", admin, Map.of("expectedVersion", 1), 200);
    var next = folder(slug, List.of(second, "sql-quiet-customers"));
    next.put("expectedVersion", 1);
    update("/admin/sql/folders/" + slug, admin, next, 200);
    assertEquals(
        List.of("sql-quiet-customers", second),
        problemIds(request(get("/api/sql/folders/" + slug), null, 200)));
    mutate("/admin/sql/folders/" + slug + "/publish", admin, Map.of("expectedVersion", 2), 200);
    assertEquals(
        List.of(second, "sql-quiet-customers"),
        problemIds(request(get("/api/sql/folders/" + slug), null, 200)));
    mutate("/admin/sql/folders", admin, folder("sql-duplicates", List.of(second, second)), 400);
    mutate("/admin/sql/folders/" + slug + "/archive", admin, Map.of("expectedVersion", 2), 200);
    request(get("/api/sql/folders/" + slug), null, 404);
    assertEquals(
        20,
        ((Number) map(request(get("/api/dsa/overview"), null, 200).get("counts")).get("original"))
            .intValue());
  }

  @Test
  void sqlProgressAndBookmarksAreOwnedAndOriginalRecordsBridgeExistingLearning() throws Exception {
    String id = published();
    request(
        post("/api/sql/problems/" + id + "/progress")
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"status\":\"SELF_COMPLETED\"}"),
        owner,
        403);
    mutate("/sql/problems/" + id + "/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    update("/sql/problems/" + id + "/bookmark", owner, Map.of("bookmarked", true), 200);
    var mine = request(get("/api/sql/problems/" + id), owner, 200);
    assertEquals(true, mine.get("bookmarked"));
    assertEquals(false, mine.get("verified"));
    assertEquals("NOT_STARTED", request(get("/api/sql/problems/" + id), other, 200).get("status"));
    mutate("/sql/problems/" + id + "/progress", owner, Map.of("status", "VERIFIED"), 400);
    mutate(
        "/sql/problems/sql-quiet-customers/progress",
        owner,
        Map.of("status", "SELF_COMPLETED"),
        200);
    assertEquals(
        "SELF_COMPLETED",
        db.one(
                "select status from progress where account_id=? and"
                    + " content_id='sql-quiet-customers'",
                owner)
            .get("status"));
    mutate("/sql/problems/sql-quiet-customers/progress", owner, Map.of("status", "REVIEW"), 200);
    assertEquals(
        "REQUESTED_REVIEW",
        db.one(
                "select reason from revision_items where account_id=? and"
                    + " content_id='sql-quiet-customers'",
                owner)
            .get("reason"));
    update("/sql/problems/sql-quiet-customers/bookmark", owner, Map.of("bookmarked", true), 200);
    assertEquals(
        1,
        db.count(
            "select count(*) from bookmarks where account_id=? and"
                + " content_id='sql-quiet-customers'",
            owner));
    mutate(
        "/sql/problems/sql-quiet-customers/progress", owner, Map.of("status", "NOT_STARTED"), 200);
    assertEquals(
        0,
        db.count(
            "select count(*) from progress where account_id=? and content_id='sql-quiet-customers'",
            owner));
    assertEquals(2, rows(request(get("/api/export"), owner, 200).get("sqlProblemProgress")).size());
    assertTrue(rows(request(get("/api/export"), other, 200).get("sqlProblemProgress")).isEmpty());
    assertEquals(0, db.count("select count(*) from attempts where account_id=?", owner));
  }

  @Test
  void currentSqlEvidenceIsIndependentOfSelfReportsAndContentEditionChanges() throws Exception {
    mutate(
        "/sql/problems/sql-quiet-customers/progress",
        owner,
        Map.of("status", "SELF_COMPLETED"),
        200);
    db.update(
        "insert into"
            + " attempts(id,account_id,content_id,content_version,mode,status,provenance,source,report,runner_version,created_at,finished_at)"
            + " values(?,?,'sql-quiet-customers',1,'SAMPLES','ACCEPTED','VERIFIED','PRIVATE','PRIVATE','runner',?,?)",
        Db.id(),
        owner,
        Db.now().minusMinutes(1),
        Db.now().minusSeconds(1));
    assertEquals(
        false, request(get("/api/sql/problems/sql-quiet-customers"), owner, 200).get("verified"));
    db.update("update attempts set mode='SUBMIT' where account_id=?", owner);
    assertEquals(
        true, request(get("/api/sql/problems/sql-quiet-customers"), owner, 200).get("verified"));
    var edition = new LinkedHashMap<>(content.raw("sql-quiet-customers"));
    edition.put("version", 2);
    content.insert(edition, "PUBLISHED", 30);
    var stale = request(get("/api/sql/problems/sql-quiet-customers"), owner, 200);
    assertEquals(true, stale.get("versionChanged"));
    assertEquals(false, stale.get("verified"));
    mutate(
        "/sql/problems/sql-quiet-customers/progress",
        owner,
        Map.of("status", "SELF_COMPLETED"),
        200);
    assertEquals(
        false,
        request(get("/api/sql/problems/sql-quiet-customers"), owner, 200).get("versionChanged"));
    db.update(
        "update progress set status='VERIFIED' where account_id=? and"
            + " content_id='sql-quiet-customers'",
        owner);
    mutate(
        "/sql/problems/sql-quiet-customers/progress", owner, Map.of("status", "NOT_STARTED"), 200);
    assertEquals(
        "VERIFIED",
        db.one(
                "select status from progress where account_id=? and"
                    + " content_id='sql-quiet-customers'",
                owner)
            .get("status"));
  }

  @Test
  void metadataImportsAreDryRunIdempotentPremiumAwareAndRejectSqlDatasetCopies() throws Exception {
    var item =
        Map.of(
            "title",
            "SQL metadata only",
            "url",
            "https://leetcode.com/problems/combine-two-tables/",
            "topic",
            "Joins",
            "difficulty",
            "Easy",
            "minutes",
            20,
            "externalPremium",
            true);
    var body =
        new LinkedHashMap<String, Object>(
            Map.of("format", "JSON", "items", List.of(item, item), "dryRun", true));
    assertEquals(1, mutate("/admin/sql/problems/import", admin, body, 200).get("created"));
    assertEquals(
        0, db.count("select count(*) from sql_problems where id='leetcode-combine-two-tables'"));
    body.put("dryRun", false);
    mutate("/admin/sql/problems/import", admin, body, 200);
    assertEquals(1, mutate("/admin/sql/problems/import", admin, body, 200).get("unchanged"));
    assertEquals(
        true,
        request(get("/api/admin/sql/problems/leetcode-combine-two-tables"), admin, 200)
            .get("externalPremium"));
    for (String forbidden : List.of("statement", "schema", "sqlSeed", "solution", "companyTags")) {
      var bad = new LinkedHashMap<String, Object>(item);
      bad.put(forbidden, "Not metadata");
      mutate(
          "/admin/sql/problems/import",
          admin,
          Map.of("format", "JSON", "items", List.of(bad), "dryRun", false),
          400);
    }
    var invalid = new LinkedHashMap<String, Object>(item);
    invalid.put("externalPremium", "true");
    mutate(
        "/admin/sql/problems/import",
        admin,
        Map.of("format", "JSON", "items", List.of(invalid), "dryRun", false),
        400);
    mutate(
        "/admin/sql/problems/import",
        admin,
        Map.of(
            "format",
            "CSV",
            "csv",
            "title,url,topic,difficulty,minutes,externalPremium\n"
                + "Second SQL"
                + " metadata,https://leetcode.com/problems/second-highest-salary/,Aggregation,Medium,25,true\n",
            "dryRun",
            false),
        200);
    assertEquals(
        true,
        request(get("/api/admin/sql/problems/leetcode-second-highest-salary"), admin, 200)
            .get("externalPremium"));
  }

  @Test
  void bothSubjectsSupportLongCanonicalSlugsWithoutChangingExistingIds() throws Exception {
    String slug = "long-database-metadata-" + "a".repeat(115),
        url = "https://leetcode.com/problems/" + slug + "/";
    String expected = "leetcode-" + slug.substring(0, 70) + "-" + Db.hash(slug).substring(0, 20);
    assertEquals(100, expected.length());
    for (String subject : List.of("dsa", "sql")) {
      var body =
          Map.of(
              "format",
              "JSON",
              "items",
              List.of(
                  Map.of(
                      "title",
                      "Long provider metadata",
                      "url",
                      url,
                      "topic",
                      "Metadata",
                      "difficulty",
                      "Medium",
                      "minutes",
                      30,
                      "externalPremium",
                      false)),
              "dryRun",
              false);
      var result = mutate("/admin/" + subject + "/problems/import", admin, body, 200);
      assertEquals(expected, rows(result.get("items")).getFirst().get("id"));
      assertEquals(
          1, mutate("/admin/" + subject + "/problems/import", admin, body, 200).get("unchanged"));
    }
    assertEquals(1, db.count("select count(*) from dsa_problems where id=?", expected));
    assertEquals(1, db.count("select count(*) from sql_problems where id=?", expected));
  }

  @Test
  @Transactional(propagation = Propagation.NOT_SUPPORTED)
  void generatedIdCollisionRollsBackAnEntireSharedServiceImport() throws Exception {
    try {
      var conflict = external("leetcode-second-highest-salary");
      conflict.put(
          "url", "https://leetcode.com/problems/employees-earning-more-than-their-managers/");
      mutate("/admin/sql/problems", admin, conflict, 200);
      var first =
          Map.of(
              "title",
              "First SQL metadata",
              "url",
              "https://leetcode.com/problems/combine-two-tables/",
              "topic",
              "Joins",
              "difficulty",
              "Easy",
              "minutes",
              20);
      var collision =
          Map.of(
              "title",
              "Second SQL metadata",
              "url",
              "https://leetcode.com/problems/second-highest-salary/",
              "topic",
              "Aggregation",
              "difficulty",
              "Medium",
              "minutes",
              25);
      mutate(
          "/admin/sql/problems/import",
          admin,
          Map.of("format", "JSON", "items", List.of(first, collision), "dryRun", false),
          409);
      assertEquals(
          0, db.count("select count(*) from sql_problems where id='leetcode-combine-two-tables'"));
      assertEquals(
          1,
          db.count(
              "select count(*) from sql_problem_versions where"
                  + " problem_id='leetcode-second-highest-salary'"));
    } finally {
      db.update(
          "delete from sql_problems where id='leetcode-second-highest-salary' and"
              + " publication='DRAFT'");
      db.update("delete from audit_events where actor_id=?", admin);
      for (String account : List.of(owner, other, admin))
        db.update("delete from accounts where id=?", account);
    }
  }
}
