package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_SEARCH_TEST_URL:jdbc:h2:mem:quavik-search-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_SEARCH_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_SEARCH_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
@Transactional
class SearchIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  String ip, term;

  @BeforeEach
  void setup() {
    ip = "search-test-" + UUID.randomUUID();
    term = "find" + UUID.randomUUID().toString().replace("-", "");
  }

  @Test
  void emptyQueryProvidesHonestPublicQuickLinksAndValidatesAllBounds() throws Exception {
    var empty = search(null, "", "ALL", 0, 20);
    assertEquals(0, number(empty, "total"));
    assertTrue(items(empty).isEmpty());
    assertEquals(false, empty.get("authenticated"));
    assertEquals(4, rows(empty, "quickLinks").size());
    assertTrue(rows(empty, "facets").stream().allMatch(f -> number(f, "total") == 0));
    for (var query :
        List.of(
            Map.of("q", "x"),
            Map.of("q", "a".repeat(101)),
            Map.of("q", "ab\ncd"),
            Map.of("q", "arrays", "page", "-1"),
            Map.of("q", "arrays", "size", "51"),
            Map.of("q", "arrays", "size", "1.5"),
            Map.of("q", "arrays", "page", "2147483647"),
            Map.of("q", "arrays", "type", "ADMIN"),
            Map.of("q", "arrays", "owner", UUID.randomUUID().toString()))) {
      var request = req(get("/api/search"));
      query.forEach(request::param);
      mvc.perform(request).andExpect(status().isBadRequest());
    }
  }

  @Test
  void paginatesAllExternalMetadataBeyondOldHundredItemLimitWithStableRankingAndFacets()
      throws Exception {
    for (int i = 0; i < 137; i++)
      external(
          "DSA", "item-" + i, term + " item " + String.format("%03d", i), "Arrays", "PUBLISHED");
    external("SQL", "sql-item", term + " joined rows", "Joins", "PUBLISHED");
    external("DSA", "exact", term, "Arrays", "PUBLISHED");
    external("DSA", "draft", term + " forbidden draft", "Arrays", "DRAFT");
    external("DSA", "archived", term + " forbidden archive", "Arrays", "ARCHIVED");
    // A pending v2 must not replace the published v1 title in search.
    String firstId = problemId("item-0");
    db.update(
        "insert into"
            + " dsa_problem_versions(problem_id,version,title,source,url,topic,difficulty,minutes,created_at,source_premium)"
            + " values(?,2,?,'LEETCODE','https://leetcode.com/problems/search-hidden/','Hidden','Easy',10,?,false)",
        firstId,
        term + " unpublished revision",
        Db.now());
    var first = search(null, term, "all", 0, 20);
    assertEquals(139, number(first, "total"));
    assertEquals(20, items(first).size());
    assertEquals(problemId("exact"), items(first).getFirst().get("id"));
    assertEquals(true, first.get("hasNext"));
    assertEquals(138, facet(first, "DSA"));
    assertEquals(1, facet(first, "SQL"));
    Set<String> ids = new LinkedHashSet<>();
    for (int page = 0; page < 7; page++) {
      var result = search(null, term, "ALL", page, 20);
      for (var row : items(result)) {
        assertTrue(ids.add(row.get("id").toString()), "Stable pages may not repeat a result");
        assertEquals("PUBLIC", row.get("scope"));
        assertEquals(1, number(row, "version"));
        assertEquals(true, row.get("external"));
        assertTrue(row.get("href").toString().startsWith("https://leetcode.com/problems/"));
        assertFalse(row.get("title").toString().contains("forbidden"));
        assertFalse(row.get("title").toString().contains("unpublished"));
      }
    }
    assertEquals(139, ids.size());
    assertEquals(items(first), items(search(null, term, "ALL", 0, 20)));
    var sql = search(null, term, "SQL", 0, 20);
    assertEquals(1, number(sql, "total"));
    assertEquals(
        138, facet(sql, "DSA"), "Facets describe the query across types, not just this page");
    assertTrue(items(search(null, term, "DSA", 10000, 20)).isEmpty());
  }

  @Test
  void publishedOnlyCatalogueAndPaidMetadataNeverExposeProtectedContent() throws Exception {
    String published = content("live", term + " live", "INCIDENT", "PACK", "PUBLISHED");
    content("draft", term + " hidden", "DSA", "FREE", "DRAFT");
    content("archived", term + " archived", "DESIGN", "FREE", "ARCHIVED");
    content("retired", term + " retired", "LESSON", "FREE", "PUBLISHED");
    String secret = "protected-answer-" + UUID.randomUUID();
    db.update(
        "update content_versions set body=?,payload=? where content_id=?",
        secret,
        "{\"solution\":\"" + secret + "\",\"tests\":[\"hidden\"]}",
        published);
    var result = search(null, term, "ALL", 0, 20);
    assertEquals(1, number(result, "total"));
    var row = items(result).getFirst();
    assertEquals(published, row.get("id"));
    assertEquals(true, row.get("locked"));
    assertEquals("/pricing", row.get("href"));
    assertFalse(db.stringify(result).contains(secret));
    assertEquals(0, number(search(null, secret, "ALL", 0, 20), "total"));
    assertEquals(0, number(search(null, term, "LESSON", 0, 20), "total"));
    String owner = account();
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        owner,
        Db.now());
    assertEquals(
        "/labs/" + published, items(search(owner, term, "INCIDENT", 0, 20)).getFirst().get("href"));
    assertEquals(false, items(search(owner, term, "INCIDENT", 0, 20)).getFirst().get("locked"));
  }

  @Test
  void originalCuratedMetadataDeduplicatesCatalogueAndKeepsLiveEditionUntilPublication()
      throws Exception {
    String contentId =
        content("original", term + " old catalogue title", "DSA", "PACK", "PUBLISHED");
    String problemId = problemId("original");
    db.update(
        "insert into dsa_problems(id,publication,created_at) values(?,'DRAFT',?)",
        problemId,
        Db.now());
    db.update(
        "insert into"
            + " dsa_problem_versions(problem_id,version,title,source,content_id,topic,difficulty,minutes,created_at,source_premium)"
            + " values(?,1,?,'ORIGINAL',?,'Arrays','Easy',10,?,false)",
        problemId,
        term + " curated title",
        contentId,
        Db.now());
    db.update(
        "update dsa_problems set live_version=1,publication='PUBLISHED' where id=?", problemId);
    db.update(
        "insert into"
            + " dsa_problem_versions(problem_id,version,title,source,content_id,topic,difficulty,minutes,created_at,source_premium)"
            + " values(?,2,?,'ORIGINAL',?,'Arrays','Easy',10,?,false)",
        problemId,
        term + " new unpublished title",
        contentId,
        Db.now());
    var result = search(null, term, "DSA", 0, 20);
    assertEquals(1, number(result, "total"));
    var row = items(result).getFirst();
    assertEquals(problemId, row.get("id"));
    assertEquals(term + " curated title", row.get("title"));
    assertEquals("DSA_LIBRARY", row.get("source"));
    assertEquals(1, number(row, "version"));
    assertEquals(false, row.get("external"));
    assertEquals(true, row.get("locked"));
    assertEquals("/pricing", row.get("href"));
    db.update("update dsa_problems set publication='ARCHIVED' where id=?", problemId);
    var fallback = items(search(null, term, "DSA", 0, 20)).getFirst();
    assertEquals(contentId, fallback.get("id"));
    assertEquals("CATALOGUE", fallback.get("source"));
  }

  @Test
  void collectionMetadataUsesPublishedPointersAndEnforcesCompanyAccessOnLinks() throws Exception {
    String slug = "search-folder-" + UUID.randomUUID();
    db.update(
        "insert into sql_folders(slug,publication,created_at) values(?,'DRAFT',?)", slug, Db.now());
    db.update(
        "insert into"
            + " sql_folder_versions(folder_slug,version,title,summary,company,access,illustrative,created_at)"
            + " values(?,1,?,?,'Fictional Team','COMPANY_PASS',true,?)",
        slug,
        term + " SQL collection",
        "Original synthetic collection metadata",
        Db.now());
    db.update("update sql_folders set live_version=1,publication='PUBLISHED' where slug=?", slug);
    var visitor = items(search(null, term, "COLLECTION", 0, 20)).getFirst();
    assertEquals("SQL", visitor.get("subject"));
    assertEquals("/pricing", visitor.get("href"));
    assertEquals(true, visitor.get("locked"));
    String owner = account();
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'company-pass',true,?)",
        owner,
        Db.now());
    assertEquals(
        "/sql/companies/" + slug,
        items(search(owner, term, "COLLECTION", 0, 20)).getFirst().get("href"));
    db.update("update sql_folders set publication='ARCHIVED' where slug=?", slug);
    assertTrue(items(search(owner, term, "COLLECTION", 0, 20)).isEmpty());
  }

  @Test
  void everyPrivateSourceIsOwnerFilteredAndRawCodeAndPrivateBodiesNeverAppear() throws Exception {
    String alice = account(), bob = account();
    String contentId = content("note", term + " note title", "DSA", "FREE", "PUBLISHED");
    String secret = "privatebody" + UUID.randomUUID().toString().replace("-", "");
    var owned = privateRecords(alice, contentId, secret);
    var other = privateRecords(bob, contentId, secret);
    var visitor = search(null, term, "ALL", 0, 50);
    assertTrue(items(visitor).stream().noneMatch(r -> "PRIVATE".equals(r.get("scope"))));
    for (String type : List.of("NOTE", "LIST", "INTERVIEW", "PLANNER")) {
      var a = search(alice, term, type, 0, 20);
      var b = search(bob, term, type, 0, 20);
      assertEquals(1, number(a, "total"));
      assertEquals(1, number(b, "total"));
      assertEquals(owned.get(type), items(a).getFirst().get("id"));
      assertEquals(other.get(type), items(b).getFirst().get("id"));
      assertEquals("PRIVATE", items(a).getFirst().get("scope"));
      assertFalse(db.stringify(a).contains(secret));
      assertEquals(0, number(search(null, term, type, 0, 20), "total"));
    }
    for (String retired : List.of("CODE", "BUG")) {
      mvc.perform(req(get("/api/search")).param("q", term).param("type", retired))
          .andExpect(status().isBadRequest());
    }
    var all = items(search(alice, term, "ALL", 0, 50));
    assertTrue(
        all.stream()
            .noneMatch(
                r ->
                    Set.of(owned.get("CODE"), owned.get("BUG"), other.get("CODE"), other.get("BUG"))
                        .contains(r.get("id"))));
    assertFalse(db.stringify(all).contains("legacy=1"));
    var note = search(alice, secret, "NOTE", 0, 20);
    assertEquals(1, number(note, "total"), "Owned note text may match server-side");
    assertFalse(
        db.stringify(items(note)).contains(secret),
        "The query may be echoed; matching private bodies never appear in result projections");
  }

  @Test
  void privateProjectionDoesNotReturnMatchingNoteTextOrSourceAndHasStableExactLinks()
      throws Exception {
    String alice = account();
    String contentId = content("links", term + " note", "DSA", "FREE", "PUBLISHED");
    String secret = "notebody" + UUID.randomUUID().toString().replace("-", "");
    var records = privateRecords(alice, contentId, secret);
    var result = search(alice, secret, "NOTE", 0, 20);
    assertEquals(1, items(result).size());
    assertFalse(db.stringify(items(result)).contains(secret));
    var prefixes =
        Map.of(
            "NOTE",
            "/notes?note=",
            "LIST",
            "/lists?list=",
            "INTERVIEW",
            "/interview?session=",
            "PLANNER",
            "/planner?task=");
    for (var type : prefixes.keySet()) {
      var row = items(search(alice, term, type, 0, 20)).getFirst();
      assertEquals(prefixes.get(type) + records.get(type), row.get("href"));
      assertEquals(
          Set.of(
              "id",
              "type",
              "title",
              "summary",
              "href",
              "scope",
              "source",
              "subject",
              "version",
              "locked",
              "external",
              "externalPremium"),
          row.keySet());
    }
  }

  @Test
  void unicodeWhitespaceSynonymsAndLiteralWildcardsAreDeterministicNotSqlSyntax() throws Exception {
    external("DSA", "binary", term + " binary search", "Binary search", "PUBLISHED");
    external("SQL", "joins", term + " linked accounts", "Joins", "PUBLISHED");
    external("DSA", "unicode", "Café " + term, "Strings", "PUBLISHED");
    external("DSA", "percent", term + " 100%_! literal", "Strings", "PUBLISHED");
    assertEquals(
        1, number(search(null, "  " + term + "\u00a0binarysearch  ", "DSA", 0, 20), "total"));
    assertEquals(1, number(search(null, term + " SQL joins", "SQL", 0, 20), "total"));
    assertEquals(1, number(search(null, "CAFÉ " + term, "DSA", 0, 20), "total"));
    assertEquals(1, number(search(null, "%_!", "DSA", 0, 20), "total"));
    assertEquals(0, number(search(null, "' OR 1=1 --", "ALL", 0, 20), "total"));
    assertEquals(0, number(search(null, "nothing" + term, "ALL", 0, 20), "total"));
  }

  @Test
  void aptitudeTopicsAreDiscoverableWithoutQuestionAnswersAndBecomeHiddenWhenSetsArchive()
      throws Exception {
    var first =
        db.one(
            "select id,title,section from aptitude_practice_topics where id in (select topic_id"
                + " from aptitude_practice_sets where publication='PUBLISHED') order by id limit"
                + " 1");
    var result = search(null, first.get("title").toString(), "APTITUDE", 0, 20);
    var row =
        items(result).stream()
            .filter(r -> first.get("id").equals(r.get("id")))
            .findFirst()
            .orElseThrow();
    assertEquals(
        "/aptitude/"
            + first.get("section").toString().toLowerCase(Locale.ROOT)
            + "?mode=resources&resource="
            + first.get("id"),
        row.get("href"));
    assertNull(row.get("version"), "Topics do not have an invented version");
    assertFalse(row.containsKey("answer"));
    assertFalse(row.containsKey("explanation"));
    assertFalse(row.containsKey("questionIds"));
    db.update(
        "update aptitude_practice_sets set publication='ARCHIVED' where topic_id=?",
        first.get("id"));
    assertTrue(
        items(search(null, first.get("title").toString(), "APTITUDE", 0, 20)).stream()
            .noneMatch(r -> first.get("id").equals(r.get("id"))));
  }

  @Test
  void malformedAndUnsafeDestinationsAreNeverReturnedAsClickableLinks() {
    for (String href :
        List.of(
            "javascript:alert(1)",
            "https://evil.test/problems/a/",
            "https://leetcode.com@evil.test/problems/a/",
            "https://leetcode.com/problems/a/?token=leak",
            "https://leetcode.com:444/problems/a/",
            "https://leetcode.com/problems/a/#fragment"))
      assertEquals("/search", SearchService.safeHref(href, true));
    for (String href :
        List.of(
            "//evil.test",
            "/admin",
            "/notes?owner=other",
            "/labs/../../secret",
            "/content/id#secret",
            "/interview?legacy=0&session=x",
            "/interview?legacy=1&session=x&owner=other",
            "/code-workspace?snippet=x&owner=other"))
      assertEquals("/search", SearchService.safeHref(href, false));
    assertEquals(
        "https://leetcode.com/problems/two-sum/",
        SearchService.safeHref("https://leetcode.com/problems/two-sum/", true));
  }

  Map<String, String> privateRecords(String owner, String contentId, String secret) {
    Map<String, String> records = new LinkedHashMap<>();
    for (String type : List.of("NOTE", "LIST", "CODE", "BUG", "INTERVIEW", "PLANNER"))
      records.put(type, Db.id());
    db.update(
        "insert into notes(id,account_id,content_id,text,updated_at) values(?,?,?,?,?)",
        records.get("NOTE"),
        owner,
        contentId,
        secret,
        Db.now());
    db.update(
        "insert into workspace_lists(id,account_id,title,description,created_at,updated_at)"
            + " values(?,?,?,?,?,?)",
        records.get("LIST"),
        owner,
        term + " list",
        secret,
        Db.now(),
        Db.now());
    db.update(
        "insert into"
            + " workspace_snippets(id,account_id,title,language,code,description,created_at,updated_at)"
            + " values(?,?,?,'JAVA',?,?,?,?)",
        records.get("CODE"),
        owner,
        term + " code",
        secret,
        secret,
        Db.now(),
        Db.now());
    db.update(
        "insert into workspace_snippet_tags(snippet_id,tag,search_key,position)"
            + " values(?,'tagneedle','tagneedle',0)",
        records.get("CODE"));
    db.update(
        "insert into"
            + " workspace_bugs(id,account_id,title,description,status,root_cause,resolution,created_at,updated_at)"
            + " values(?,?,?,?,'OPEN',?,?,?,?)",
        records.get("BUG"),
        owner,
        term + " bug",
        secret,
        secret,
        secret,
        Db.now(),
        Db.now());
    db.update(
        "insert into"
            + " interview_sessions(id,account_id,title,mode,track,status,max_turns,turn_count,ai_consent,camera_telemetry_consent,created_at,updated_at)"
            + " values(?,?,?,'GUIDED','JAVA','ACTIVE',2,0,false,false,?,?)",
        Db.id(),
        owner,
        term + " retired interview",
        Db.now(),
        Db.now());
    db.update(
        "insert into"
            + " ai_interview_sessions(id,account_id,title,status,setup_json,blueprint_json,created_at,updated_at,create_key,create_hash)"
            + " values(?,?,?,'READY','{}','{}',?,?,?,?)",
        records.get("INTERVIEW"),
        owner,
        term + " interview",
        Db.now(),
        Db.now(),
        Db.id(),
        "a".repeat(64));
    db.update(
        "insert into"
            + " planner_tasks(id,account_id,content_id,scheduled_date,minutes,status,manual,created_at,custom_title,priority,notes,edit_version,updated_at)"
            + " values(?,?,null,null,20,'PENDING',true,?,?,'HIGH',?,1,?)",
        records.get("PLANNER"),
        owner,
        Db.now(),
        term + " planned task",
        secret,
        Db.now());
    return records;
  }

  String content(String suffix, String title, String kind, String access, String publication) {
    String id = "search-" + suffix + "-" + UUID.randomUUID();
    db.update(
        "insert into content_items(id,current_version,publication,sort_order,created_at)"
            + " values(?,1,?,0,?)",
        id,
        publication,
        Db.now());
    db.update(
        "insert into"
            + " content_versions(content_id,version,kind,title,topic,difficulty,minutes,access,summary,body,payload,created_at)"
            + " values(?,1,?,?,'Search fixture','Easy',10,?,'Public metadata only','Protected"
            + " body','{}',?)",
        id,
        kind,
        title,
        access,
        Db.now());
    return id;
  }

  String problemId(String suffix) {
    return "search-" + term + "-" + suffix;
  }

  void external(String subject, String suffix, String title, String topic, String publication) {
    String prefix = subject.toLowerCase(Locale.ROOT);
    String id = problemId(suffix);
    db.update(
        "insert into " + prefix + "_problems(id,publication,created_at) values(?,'DRAFT',?)",
        id,
        Db.now());
    db.update(
        "insert into "
            + prefix
            + "_problem_versions(problem_id,version,title,source,url,topic,difficulty,minutes,created_at,source_premium)"
            + " values(?,1,?,'LEETCODE',?,?,'Easy',10,?,false)",
        id,
        title,
        "https://leetcode.com/problems/" + id + "/",
        topic,
        Db.now());
    db.update(
        "update " + prefix + "_problems set live_version=1,publication=? where id=?",
        publication,
        id);
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,'not-a-login-password','Search QA','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        Db.now());
    return id;
  }

  Map<String, Object> search(String owner, String query, String type, int page, int size)
      throws Exception {
    var request =
        req(
            get("/api/search")
                .param("q", query)
                .param("type", type)
                .param("page", String.valueOf(page))
                .param("size", String.valueOf(size)));
    if (owner != null)
      request.with(SecurityMockMvcRequestPostProcessors.user(owner).roles("LEARNER"));
    return db.parse(
        mvc.perform(request)
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString());
  }

  MockHttpServletRequestBuilder req(MockHttpServletRequestBuilder builder) {
    return builder.with(
        request -> {
          request.setRemoteAddr(ip);
          return request;
        });
  }

  int number(Map<String, Object> row, String name) {
    return ((Number) row.get(name)).intValue();
  }

  int facet(Map<String, Object> result, String type) {
    return number(
        rows(result, "facets").stream()
            .filter(f -> type.equals(f.get("type")))
            .findFirst()
            .orElseThrow(),
        "total");
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> rows(Map<String, Object> result, String key) {
    return (List<Map<String, Object>>) result.get(key);
  }

  List<Map<String, Object>> items(Map<String, Object> result) {
    return rows(result, "items");
  }
}
