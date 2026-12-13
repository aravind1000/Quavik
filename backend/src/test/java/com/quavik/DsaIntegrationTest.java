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
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-dsa-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
@Transactional
class DsaIntegrationTest {
  @Autowired Db db;
  @Autowired DsaService dsa;
  @Autowired ContentService content;
  @Autowired MockMvc mvc;
  @MockitoBean PaymentProvider payments;
  String owner, other, admin, ip;

  @BeforeEach
  void setup() {
    owner = account("LEARNER");
    other = account("LEARNER");
    admin = account("ADMIN");
    ip = "dsa-" + UUID.randomUUID();
    when(payments.configured()).thenReturn(false);
  }

  String account(String role) {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'DSA test','UTC',?,true,false,?)",
        id,
        id + "@example.test",
        "not-a-password",
        role,
        Db.now());
    return id;
  }

  Map<String, Object> request(MockHttpServletRequestBuilder request, String user, int status)
      throws Exception {
    request =
        request.with(
            r -> {
              r.setRemoteAddr(ip);
              return r;
            });
    if (user != null)
      request = request.with(user(user).roles(user.equals(admin) ? "ADMIN" : "LEARNER"));
    var response = mvc.perform(request).andReturn().getResponse();
    assertEquals(status, response.getStatus(), response.getContentAsString());
    return response.getContentAsString().isBlank()
        ? Map.of()
        : db.parse(response.getContentAsString());
  }

  Map<String, Object> mutate(String path, String actor, Map<String, Object> body, int status)
      throws Exception {
    return request(
        post("/api" + path)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(body)),
        actor,
        status);
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> rows(Object o) {
    return (List<Map<String, Object>>) o;
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> map(Object o) {
    return (Map<String, Object>) o;
  }

  Map<String, Object> external(String id) {
    return new LinkedHashMap<>(
        Map.of(
            "id",
            id,
            "source",
            "LEETCODE",
            "url",
            "https://leetcode.com/problems/two-sum/",
            "title",
            "Owner supplied metadata",
            "topic",
            "Arrays",
            "difficulty",
            "Easy",
            "minutes",
            20));
  }

  Map<String, Object> folder(String slug, List<String> ids) {
    return new LinkedHashMap<>(
        Map.of(
            "slug",
            slug,
            "title",
            "Ordered original route",
            "summary",
            "Original collection, with no hiring claims.",
            "access",
            "FREE",
            "illustrative",
            false,
            "sections",
            List.of(Map.of("id", "first", "title", "First section", "problemIds", ids))));
  }

  String externalPublished() throws Exception {
    String id = "external-" + UUID.randomUUID();
    mutate("/admin/dsa/problems", admin, external(id), 200);
    mutate("/admin/dsa/problems/" + id + "/publish", admin, Map.of("expectedVersion", 1), 200);
    return id;
  }

  List<String> ids(Map<String, Object> folder) {
    return rows(map(rows(folder.get("sections")).getFirst()).get("problems")).stream()
        .map(r -> r.get("id").toString())
        .toList();
  }

  @Test
  void seedIsIdempotentAndPublicProjectionsContainOnlyOriginalMetadata() throws Exception {
    int versions = db.count("select count(*) from dsa_problem_versions");
    dsa.seed();
    dsa.seed();
    assertEquals(versions, db.count("select count(*) from dsa_problem_versions"));
    var overview = request(get("/api/dsa/overview"), null, 200);
    assertEquals(20, ((Number) map(overview.get("counts")).get("total")).intValue());
    assertEquals(3, rows(overview.get("folders")).size());
    assertEquals("ALFA_AVAILABLE", map(overview.get("source")).get("status"));
    assertEquals("alfa-leetcode-api", map(overview.get("source")).get("provider"));
    assertEquals(false, map(overview.get("product")).get("paymentAvailable"));
    var listing = request(get("/api/dsa/problems").param("size", "100"), null, 200);
    String serialized = db.stringify(listing);
    assertFalse(serialized.contains("referenceCode"));
    assertFalse(serialized.contains("evaluationCases"));
    assertFalse(serialized.contains("starterCode"));
    assertFalse(serialized.contains("accountId"));
    assertFalse(serialized.contains("company"));
    assertTrue(
        rows(listing.get("items")).stream().allMatch(r -> Boolean.FALSE.equals(r.get("verified"))));
  }

  @Test
  void companyMembershipCannotBeReadThroughDetailFiltersOrProgressCounterOracle() throws Exception {
    request(get("/api/dsa/folders/northstar-engineering"), null, 403);
    request(get("/api/dsa/folders/northstar-engineering"), owner, 403);
    request(get("/api/dsa/problems").param("folder", "northstar-engineering"), owner, 403);
    request(get("/api/dsa/problems").param("company", "Northstar Engineering"), null, 403);
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'incident-pack',true,?)",
        owner,
        Db.now());
    request(get("/api/dsa/folders/northstar-engineering"), owner, 403);
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    var summaries = rows(request(get("/api/dsa/overview"), owner, 200).get("folders"));
    var locked =
        summaries.stream()
            .filter(r -> r.get("slug").equals("northstar-engineering"))
            .findFirst()
            .orElseThrow();
    assertNull(locked.get("completedCount"));
    assertFalse(locked.containsKey("sections"));
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at)"
            + " values(?,'company-pass',true,?)",
        owner,
        Db.now());
    assertEquals(3, ids(request(get("/api/dsa/folders/northstar-engineering"), owner, 200)).size());
    request(get("/api/dsa/folders/northstar-engineering"), other, 403);
  }

  @Test
  void progressAndBookmarksAreOwnedSelfReportsAndRequireCsrf() throws Exception {
    String id = externalPublished();
    request(
        post("/api/dsa/problems/" + id + "/progress")
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"status\":\"SELF_COMPLETED\"}"),
        owner,
        403);
    var saved =
        mutate("/dsa/problems/" + id + "/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    assertEquals("SELF_COMPLETED", saved.get("status"));
    assertEquals(false, saved.get("verified"));
    request(
        put("/api/dsa/problems/" + id + "/bookmark")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"bookmarked\":true}"),
        owner,
        200);
    var mine = request(get("/api/dsa/problems/" + id), owner, 200);
    assertEquals(true, mine.get("bookmarked"));
    var theirs = request(get("/api/dsa/problems/" + id), other, 200);
    assertEquals("NOT_STARTED", theirs.get("status"));
    assertEquals(false, theirs.get("bookmarked"));
    mutate("/dsa/problems/" + id + "/progress", owner, Map.of("status", "VERIFIED"), 400);
    mutate(
        "/dsa/problems/" + id + "/progress",
        owner,
        Map.of("status", "REVIEW", "accountId", other),
        400);
    assertEquals(0, db.count("select count(*) from attempts where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from progress where account_id=?", owner));
    assertEquals(1, rows(request(get("/api/export"), owner, 200).get("dsaProblemProgress")).size());
    assertTrue(rows(request(get("/api/export"), other, 200).get("dsaProblemProgress")).isEmpty());
  }

  @Test
  void adminAndPublicationUseStrictVersionsAndKeepLiveMetadataUntilPublish() throws Exception {
    request(get("/api/admin/dsa/problems"), owner, 403);
    mutate("/admin/dsa/problems", owner, external("no-access"), 403);
    String id = externalPublished();
    var edit = external(id);
    edit.put("title", "Unpublished next title");
    edit.put("expectedVersion", 1);
    request(
        put("/api/admin/dsa/problems/" + id)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(edit)),
        admin,
        200);
    assertEquals(
        "Owner supplied metadata", request(get("/api/dsa/problems/" + id), null, 200).get("title"));
    assertEquals(
        "Unpublished next title",
        request(get("/api/admin/dsa/problems/" + id), admin, 200).get("title"));
    mutate("/admin/dsa/problems/" + id + "/publish", admin, Map.of("expectedVersion", 1), 409);
    mutate("/admin/dsa/problems/" + id + "/publish", admin, Map.of("expectedVersion", 2.0), 400);
    mutate("/admin/dsa/problems/" + id + "/publish", admin, Map.of("expectedVersion", 2), 200);
    assertEquals(
        "Unpublished next title", request(get("/api/dsa/problems/" + id), null, 200).get("title"));
    mutate("/admin/dsa/problems/" + id + "/archive", admin, Map.of("expectedVersion", 2), 200);
    request(get("/api/dsa/problems/" + id), null, 404);
    assertEquals(2, db.count("select count(*) from dsa_problem_versions where problem_id=?", id));
  }

  @Test
  void originalProgressReviewAndBookmarksConnectToExistingLearningWithoutErasingEvidence()
      throws Exception {
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    assertEquals(
        "SELF_COMPLETED",
        db.one(
                "select status from progress where account_id=? and content_id='dsa-window-sum'",
                owner)
            .get("status"));
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "REVIEW"), 200);
    assertEquals(
        "REQUESTED_REVIEW",
        db.one(
                "select reason from revision_items where account_id=? and"
                    + " content_id='dsa-window-sum'",
                owner)
            .get("reason"));
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "NOT_STARTED"), 200);
    assertEquals(
        0,
        db.count(
            "select count(*) from progress where account_id=? and content_id='dsa-window-sum'",
            owner));
    db.update(
        "insert into progress(account_id,content_id,content_version,status,updated_at)"
            + " values(?,'dsa-window-sum',1,'VERIFIED',?)",
        owner,
        Db.now());
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "NOT_STARTED"), 200);
    assertEquals(
        "VERIFIED",
        db.one(
                "select status from progress where account_id=? and content_id='dsa-window-sum'",
                owner)
            .get("status"));
    assertEquals(
        false, request(get("/api/dsa/problems/dsa-window-sum"), owner, 200).get("verified"));
    request(
        put("/api/dsa/problems/dsa-window-sum/bookmark")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"bookmarked\":true}"),
        owner,
        200);
    assertEquals(
        1,
        db.count(
            "select count(*) from bookmarks where account_id=? and content_id='dsa-window-sum'",
            owner));
    db.update("delete from bookmarks where account_id=?", owner);
    assertEquals(
        false, request(get("/api/dsa/problems/dsa-window-sum"), owner, 200).get("bookmarked"));
  }

  @Test
  void foldersPreserveOrderPreviewAndLivePointerAndValidateHonestClaims() throws Exception {
    String slug = "route-" + UUID.randomUUID();
    var original = folder(slug, List.of("dsa-window-sum", "dsa-stable-compaction"));
    mutate("/admin/dsa/folders", admin, original, 200);
    request(get("/api/dsa/folders/" + slug), null, 404);
    assertEquals(
        2, ids(request(get("/api/admin/dsa/folders/" + slug + "/preview"), admin, 200)).size());
    mutate("/admin/dsa/folders/" + slug + "/publish", admin, Map.of("expectedVersion", 1), 200);
    var edit = folder(slug, List.of("dsa-stable-compaction", "dsa-window-sum"));
    edit.put("expectedVersion", 1);
    request(
        put("/api/admin/dsa/folders/" + slug)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(edit)),
        admin,
        200);
    assertEquals(
        List.of("dsa-window-sum", "dsa-stable-compaction"),
        ids(request(get("/api/dsa/folders/" + slug), null, 200)));
    mutate("/admin/dsa/folders/" + slug + "/publish", admin, Map.of("expectedVersion", 1), 409);
    mutate("/admin/dsa/folders/" + slug + "/publish", admin, Map.of("expectedVersion", 2), 200);
    assertEquals(
        List.of("dsa-stable-compaction", "dsa-window-sum"),
        ids(request(get("/api/dsa/folders/" + slug), null, 200)));
    var dishonest = folder("dishonest", List.of("dsa-window-sum"));
    dishonest.put("company", "A real company hiring list");
    dishonest.put("access", "COMPANY_PASS");
    mutate("/admin/dsa/folders", admin, dishonest, 400);
    mutate(
        "/admin/dsa/folders",
        admin,
        folder("duplicate-list", List.of("dsa-window-sum", "dsa-window-sum")),
        400);
    mutate("/admin/dsa/folders/" + slug + "/archive", admin, Map.of("expectedVersion", 2), 200);
    request(get("/api/dsa/folders/" + slug), null, 404);
  }

  @Test
  void folderCannotPublishUnavailableProblemsAndOriginalArchivalHidesLibraryRecord()
      throws Exception {
    String id = "draft-" + UUID.randomUUID();
    mutate("/admin/dsa/problems", admin, external(id), 200);
    String slug = "blocked-" + UUID.randomUUID();
    mutate("/admin/dsa/folders", admin, folder(slug, List.of(id)), 200);
    mutate("/admin/dsa/folders/" + slug + "/publish", admin, Map.of("expectedVersion", 1), 400);
    request(get("/api/dsa/folders/" + slug), null, 404);
    db.update("update content_items set publication='ARCHIVED' where id='dsa-window-sum'");
    request(get("/api/dsa/problems/dsa-window-sum"), null, 404);
  }

  @Test
  void metadataImportIsAtomicDryRunIdempotentAndNeverFetchesOrAcceptsProtectedMaterial()
      throws Exception {
    var item =
        Map.of(
            "title",
            "Two Sum metadata",
            "url",
            "https://leetcode.com/problems/two-sum/",
            "topic",
            "Arrays",
            "difficulty",
            "Easy",
            "minutes",
            20);
    var body =
        new LinkedHashMap<String, Object>(
            Map.of("format", "JSON", "items", List.of(item, item), "dryRun", true));
    assertEquals(
        1,
        ((Number) mutate("/admin/dsa/problems/import", admin, body, 200).get("created"))
            .intValue());
    assertEquals(0, db.count("select count(*) from dsa_problems where id='leetcode-two-sum'"));
    body.put("dryRun", false);
    mutate("/admin/dsa/problems/import", admin, body, 200);
    assertEquals(
        1,
        ((Number) mutate("/admin/dsa/problems/import", admin, body, 200).get("unchanged"))
            .intValue());
    assertEquals(
        1,
        db.count("select count(*) from dsa_problem_versions where problem_id='leetcode-two-sum'"));
    request(get("/api/dsa/problems/leetcode-two-sum"), null, 404);
    var poisoned = new LinkedHashMap<String, Object>(item);
    poisoned.put("statement", "Copied statement");
    mutate(
        "/admin/dsa/problems/import",
        admin,
        Map.of("format", "JSON", "items", List.of(poisoned), "dryRun", false),
        400);
    var good = new LinkedHashMap<String, Object>(item);
    good.put("url", "https://leetcode.com/problems/three-sum/");
    var bad = new LinkedHashMap<String, Object>(item);
    bad.put("url", "https://127.0.0.1/private");
    mutate(
        "/admin/dsa/problems/import",
        admin,
        Map.of("format", "JSON", "items", List.of(good, bad), "dryRun", false),
        400);
    assertEquals(0, db.count("select count(*) from dsa_problems where id='leetcode-three-sum'"));
    var changed = new LinkedHashMap<String, Object>(item);
    changed.put("title", "Updated metadata title");
    body.put("items", List.of(changed));
    mutate("/admin/dsa/problems/import", admin, body, 200);
    assertEquals(
        2,
        db.count("select count(*) from dsa_problem_versions where problem_id='leetcode-two-sum'"));
  }

  @Test
  void csvImportUnderstandsQuotedFieldsAndRejectsEscapeUrlsAndUnboundedInput() throws Exception {
    String csv =
        "title,url,topic,difficulty,minutes\r\n"
            + "\"Two Sum, metadata\",https://leetcode.com/problems/two-sum/,Arrays,Easy,20\r\n";
    var result =
        mutate(
            "/admin/dsa/problems/import",
            admin,
            Map.of("format", "CSV", "csv", csv, "dryRun", false),
            200);
    assertEquals("Two Sum, metadata", rows(result.get("items")).getFirst().get("title"));
    for (String url :
        List.of(
            "http://leetcode.com/problems/two-sum/",
            "https://leetcode.com.evil.test/problems/two-sum/",
            "https://user@leetcode.com/problems/two-sum/",
            "https://leetcode.com:443/problems/two-sum/",
            "https://leetcode.com/problems/two-sum/?private=1",
            "https://leetcode.com/problems/%2e%2e/",
            "https://leetcode.com./problems/two-sum/",
            "https://leetcode.com/problems/two-sum/#fragment")) {
      var input = external("url-check");
      input.put("url", url);
      mutate("/admin/dsa/problems", admin, input, 400);
    }
    mutate(
        "/admin/dsa/problems/import",
        admin,
        Map.of(
            "format",
            "CSV",
            "csv",
            "title,url,topic,difficulty,minutes\n\"unfinished",
            "dryRun",
            false),
        400);
  }

  @Test
  void manualAndImportedCanonicalMetadataShareOneStableProblemIdentity() throws Exception {
    String id = "manual-" + UUID.randomUUID();
    mutate("/admin/dsa/problems", admin, external(id), 200);
    var duplicate = external("other-" + UUID.randomUUID());
    mutate("/admin/dsa/problems", admin, duplicate, 409);
    var imported =
        Map.of(
            "title",
            "Owner supplied metadata",
            "url",
            "https://leetcode.com/problems/two-sum/",
            "topic",
            "Arrays",
            "difficulty",
            "Easy",
            "minutes",
            20);
    var result =
        mutate(
            "/admin/dsa/problems/import",
            admin,
            Map.of("format", "JSON", "items", List.of(imported), "dryRun", false),
            200);
    assertEquals(1, ((Number) result.get("unchanged")).intValue());
    assertEquals(id, rows(result.get("items")).getFirst().get("id"));
    assertEquals(0, db.count("select count(*) from dsa_problems where id='leetcode-two-sum'"));
    assertEquals(1, db.count("select count(*) from dsa_problem_versions where problem_id=?", id));
  }

  @Test
  void verifiedCountsRequireCurrentTrustedSubmitAndNeverPromoteExternalSelfReports()
      throws Exception {
    String external = externalPublished();
    mutate(
        "/dsa/problems/" + external + "/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    for (String mode : List.of("SAMPLES", "SUBMIT"))
      db.update(
          "insert into"
              + " attempts(id,account_id,content_id,content_version,mode,status,provenance,source,report,runner_version,created_at,finished_at)"
              + " values(?,?,?,1,?,'ACCEPTED','VERIFIED','PRIVATE_SOURCE','PRIVATE_REPORT','runner-test',?,?)",
          Db.id(),
          owner,
          "dsa-window-sum",
          mode,
          Db.now().minusMinutes(1),
          Db.now().minusSeconds(1));
    var counts = map(request(get("/api/dsa/overview"), owner, 200).get("counts"));
    assertEquals(2, ((Number) counts.get("completed")).intValue());
    assertEquals(1, ((Number) counts.get("verified")).intValue());
    assertEquals(false, request(get("/api/dsa/problems/" + external), owner, 200).get("verified"));
    assertEquals(
        true, request(get("/api/dsa/problems/dsa-window-sum"), owner, 200).get("verified"));
    assertEquals(
        0,
        ((Number) map(request(get("/api/dsa/overview"), other, 200).get("counts")).get("verified"))
            .intValue());
    db.update("update attempts set mode='SAMPLES' where account_id=?", owner);
    assertEquals(
        false, request(get("/api/dsa/problems/dsa-window-sum"), owner, 200).get("verified"));
  }

  @Test
  void staleSelfReportsDoNotCountCurrentCompletionAfterMetadataPublication() throws Exception {
    String id = externalPublished();
    mutate("/dsa/problems/" + id + "/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    var edit = external(id);
    edit.put("title", "New metadata edition");
    edit.put("expectedVersion", 1);
    request(
        put("/api/admin/dsa/problems/" + id)
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(edit)),
        admin,
        200);
    mutate("/admin/dsa/problems/" + id + "/publish", admin, Map.of("expectedVersion", 2), 200);
    var item = request(get("/api/dsa/problems/" + id), owner, 200);
    assertEquals(true, item.get("versionChanged"));
    assertEquals(1, item.get("progressVersion"));
    assertEquals(
        0,
        ((Number) map(request(get("/api/dsa/overview"), owner, 200).get("counts")).get("completed"))
            .intValue());
  }

  @Test
  void originalStatementEditionChangesInvalidateOldSelfReportsUntilReviewedAgain()
      throws Exception {
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    var edition = new LinkedHashMap<>(content.raw("dsa-window-sum"));
    edition.put("version", 2);
    content.insert(edition, "PUBLISHED", 10);
    assertEquals(
        true, request(get("/api/dsa/problems/dsa-window-sum"), owner, 200).get("versionChanged"));
    assertEquals(
        0,
        ((Number) map(request(get("/api/dsa/overview"), owner, 200).get("counts")).get("completed"))
            .intValue());
    mutate("/dsa/problems/dsa-window-sum/progress", owner, Map.of("status", "SELF_COMPLETED"), 200);
    assertEquals(
        false, request(get("/api/dsa/problems/dsa-window-sum"), owner, 200).get("versionChanged"));
    assertEquals(
        2,
        db.one(
                "select original_content_version from dsa_problem_progress where account_id=? and"
                    + " problem_id='dsa-window-sum'",
                owner)
            .get("originalContentVersion"));
    assertEquals(
        2,
        db.one(
                "select content_version from progress where account_id=? and"
                    + " content_id='dsa-window-sum'",
                owner)
            .get("contentVersion"));
  }

  @Test
  void productPriceIsServerSnapshotAndCheckoutDefaultsRemainCompatible() throws Exception {
    request(
        post("/api/billing/checkout")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(db.stringify(Map.of("productId", "company-pass", "clientRequestId", Db.id()))),
        owner,
        503);
    assertEquals(0, db.count("select count(*) from payment_orders where account_id=?", owner));
    var product = dsa.product();
    request(
        put("/api/admin/dsa/product")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(
                db.stringify(
                    Map.of(
                        "title",
                        "Company practice",
                        "priceMinor",
                        2900,
                        "currency",
                        "EUR",
                        "expectedVersion",
                        product.get("editVersion")))),
        admin,
        200);
    when(payments.configured()).thenReturn(true);
    when(payments.mode()).thenReturn("TEST");
    when(payments.createCheckout(anyString()))
        .thenAnswer(call -> RazorpayTestFixtures.link(db, call.getArgument(0)));
    var checkout =
        mutate(
            "/billing/checkout",
            owner,
            Map.of("productId", "company-pass", "clientRequestId", Db.id()),
            200);
    var order = db.one("select * from payment_orders where id=?", checkout.get("orderId"));
    assertEquals("company-pass", order.get("productId"));
    assertEquals(2900, order.get("priceMinor"));
    assertEquals("EUR", order.get("currency"));
    mutate(
        "/billing/checkout",
        owner,
        Map.of("productId", "incident-pack", "clientRequestId", Db.id()),
        200);
    assertEquals(
        1,
        db.count(
            "select count(*) from payment_orders where account_id=? and product_id='incident-pack'",
            owner));
    request(
        put("/api/admin/dsa/product")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(
                db.stringify(
                    Map.of(
                        "title",
                        "Later price",
                        "priceMinor",
                        3900,
                        "currency",
                        "USD",
                        "expectedVersion",
                        2))),
        admin,
        200);
    assertEquals(
        2900,
        db.one("select price_minor from payment_orders where id=?", checkout.get("orderId"))
            .get("priceMinor"));
    request(
        put("/api/admin/dsa/product")
            .with(csrf())
            .contentType(MediaType.APPLICATION_JSON)
            .content(
                db.stringify(
                    Map.of(
                        "title",
                        "Invalid",
                        "priceMinor",
                        1900.5,
                        "currency",
                        "USD",
                        "expectedVersion",
                        3))),
        admin,
        400);
  }
}
