package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-profile-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class ProfileIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired ContentService content;
  @Autowired ProfileService profiles;
  @MockitoBean Clock clock;
  String ip;
  Instant now;

  @BeforeEach
  void setup() {
    ip = "profile-" + UUID.randomUUID();
    setTime(Instant.parse("2026-11-05T12:00:00Z"));
  }

  void setTime(Instant value) {
    now = value;
    when(clock.instant()).thenReturn(value);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    doAnswer(call -> Clock.fixed(clock.instant(), call.getArgument(0))).when(clock).withZone(any());
  }

  String account() {
    String owner = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Private learner','UTC','LEARNER',true,false,?)",
        owner,
        owner + "@example.test",
        "not-a-login-password",
        OffsetDateTime.ofInstant(now.minusSeconds(86400), ZoneOffset.UTC));
    return owner;
  }

  String handle() {
    return "learner-" + UUID.randomUUID().toString().substring(0, 16);
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder r, String owner) {
    return r.with(user(owner).roles("LEARNER"))
        .with(
            request -> {
              request.setRemoteAddr(ip);
              return request;
            });
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder r, Object value) {
    return r.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(value));
  }

  Map<String, Object> read(ResultActions response) throws Exception {
    return db.parse(response.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> edit(Object version, String handle) {
    Map<String, Object> value = new LinkedHashMap<>();
    value.put("expectedVersion", version);
    value.put("displayName", "Original learner");
    value.put("timezone", "UTC");
    value.put("handle", handle);
    value.put("headline", "Java developer practising deliberately");
    value.put("bio", "An original learner biography.");
    value.put("location", "Remote");
    value.put("githubUrl", "https://github.com/example");
    value.put("linkedinUrl", "");
    value.put("websiteUrl", "https://example.test/work");
    value.put("avatarColor", "TEAL");
    value.put("isPublic", false);
    value.put("showActivity", false);
    value.put("showStats", false);
    return value;
  }

  Map<String, Object> save(String owner, Map<String, Object> value) throws Exception {
    return read(
        mvc.perform(json(as(put("/api/profile/me"), owner), value)).andExpect(status().isOk()));
  }

  Map<String, Object> mine(String owner, int year) throws Exception {
    return read(
        mvc.perform(as(get("/api/profile/me?year=" + year), owner)).andExpect(status().isOk()));
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> map(Object value) {
    return (Map<String, Object>) value;
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> list(Object value) {
    return (List<Map<String, Object>>) value;
  }

  int integer(Object value) {
    return ((Number) value).intValue();
  }

  int countOn(Map<String, Object> response, String date) {
    return list(map(response.get("activity")).get("days")).stream()
        .filter(day -> day.get("date").equals(date))
        .mapToInt(day -> integer(day.get("count")))
        .findFirst()
        .orElseThrow();
  }

  void progress(String owner, String id, String status, Instant at) {
    db.update(
        "insert into progress(account_id,content_id,content_version,status,updated_at)"
            + " values(?,?,?,?,?)",
        owner,
        id,
        content.raw(id).get("version"),
        status,
        OffsetDateTime.ofInstant(at, ZoneOffset.UTC));
  }

  String attempt(
      String owner,
      String id,
      String mode,
      String status,
      String provenance,
      String runner,
      Instant at,
      boolean finished) {
    String key = Db.id();
    db.update(
        "insert into"
            + " attempts(id,account_id,content_id,content_version,mode,status,provenance,source,report,runner_version,created_at,finished_at)"
            + " values(?,?,?,?,?,?,?,'PRIVATE_SOURCE_MARKER','PRIVATE_REPORT_MARKER',?,?,?)",
        key,
        owner,
        id,
        content.raw(id).get("version"),
        mode,
        status,
        provenance,
        runner,
        OffsetDateTime.ofInstant(at, ZoneOffset.UTC),
        finished ? OffsetDateTime.ofInstant(at, ZoneOffset.UTC) : null);
    return key;
  }

  void focus(String owner, int credited, Instant at) {
    db.update(
        "insert into"
            + " focus_sessions(id,account_id,active_account_id,label,planned_minutes,status,measured_seconds,credited_seconds,timezone,study_date,started_at,running_since,finished_at,updated_at)"
            + " values(?,?,null,'PRIVATE_FOCUS_LABEL',5,'COMPLETED',?,?,'UTC',?,?,null,?,?)",
        Db.id(),
        owner,
        credited,
        credited,
        LocalDate.ofInstant(at, ZoneOffset.UTC),
        OffsetDateTime.ofInstant(at.minusSeconds(credited), ZoneOffset.UTC),
        OffsetDateTime.ofInstant(at, ZoneOffset.UTC),
        OffsetDateTime.ofInstant(at, ZoneOffset.UTC));
  }

  @Test
  void ownerReadsArePrivateReadOnlyAndZeroActivityHasAReal365DayCalendar() throws Exception {
    String owner = account();
    int rows = db.count("select count(*) from learner_profiles");
    var response = mine(owner, 2026);
    assertEquals(rows, db.count("select count(*) from learner_profiles"));
    assertEquals(true, response.get("isOwner"));
    var profile = map(response.get("profile"));
    assertEquals(0, integer(profile.get("version")));
    assertEquals("", profile.get("handle"));
    assertEquals(false, profile.get("isPublic"));
    assertEquals(false, profile.get("showActivity"));
    assertEquals(false, profile.get("showStats"));
    assertEquals("UTC", profile.get("timezone"));
    assertEquals(0, integer(map(map(response.get("stats")).get("verified")).get("total")));
    var activity = map(response.get("activity"));
    assertEquals(365, list(activity.get("days")).size());
    assertEquals(0, integer(activity.get("totalActivities")));
    assertEquals(0, integer(activity.get("currentStreak")));
    assertEquals(List.of(), response.get("recentActivity"));
    mvc.perform(get("/api/profile/me")).andExpect(status().isUnauthorized());
    mvc.perform(get("/api/profile/me/preview")).andExpect(status().isUnauthorized());
    var preview =
        read(
            mvc.perform(as(get("/api/profile/me/preview?year=2026"), owner))
                .andExpect(status().isOk()));
    assertEquals(false, preview.get("isOwner"));
    assertEquals(true, preview.get("preview"));
    assertFalse(preview.containsKey("stats"));
    assertFalse(preview.containsKey("activity"));
    assertFalse(preview.containsKey("recentActivity"));
    assertFalse(preview.containsKey("availableYears"));
    assertFalse(map(preview.get("profile")).containsKey("timezone"));
    assertFalse(map(preview.get("profile")).containsKey("version"));
    assertEquals(rows, db.count("select count(*) from learner_profiles"));
  }

  @Test
  void updatesRequireCsrfAndCannotMutateAnotherIdentityOrAccountAuthorization() throws Exception {
    String a = account(), b = account();
    var body = edit(0, handle());
    mvc.perform(
            as(put("/api/profile/me"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(body)))
        .andExpect(status().isForbidden());
    body.put("accountId", b);
    body.put("email", "attacker@example.test");
    body.put("role", "ADMIN");
    body.put("verified", 9999);
    var saved = save(a, body);
    assertEquals(1, integer(map(saved.get("profile")).get("version")));
    assertEquals(
        "Private learner",
        db.one("select display_name from accounts where id=?", b).get("displayName"));
    assertEquals("LEARNER", db.one("select role from accounts where id=?", a).get("role"));
    assertEquals(
        a + "@example.test", db.one("select email from accounts where id=?", a).get("email"));
    assertEquals(0, integer(map(mine(b, 2026).get("profile")).get("version")));
    mvc.perform(get("/api/profiles/" + body.get("handle")))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.message").value("Profile not found"));
    mvc.perform(as(get("/api/profiles/" + body.get("handle")), a)).andExpect(status().isNotFound());
  }

  @Test
  void publicPrivacyProjectionAndOwnerPreviewExposeTheSameAllowlistedFields() throws Exception {
    String owner = account();
    var body = edit(0, handle());
    body.put("timezone", "Pacific/Auckland");
    body.put("isPublic", true);
    save(owner, body);
    db.update(
        "insert into notes(id,account_id,content_id,text,updated_at)"
            + " values(?,?,'dsa-window-sum','PRIVATE_NOTE_MARKER',?)",
        Db.id(),
        owner,
        Db.now());
    var publicResult =
        mvc.perform(get("/api/profiles/" + body.get("handle")))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"));
    var value = read(publicResult);
    String serialized = db.stringify(value);
    for (String privateValue :
        List.of(
            owner,
            owner + "@example.test",
            "Pacific/Auckland",
            "PRIVATE_NOTE_MARKER",
            "passwordHash",
            "accountId",
            "runnerVersion")) assertFalse(serialized.contains(privateValue), privateValue);
    for (String key : List.of("stats", "activity", "recentActivity", "availableYears"))
      assertFalse(value.containsKey(key));
    assertEquals(false, value.get("isOwner"));
    assertFalse(map(value.get("profile")).containsKey("version"));
    var preview =
        read(mvc.perform(as(get("/api/profile/me/preview"), owner)).andExpect(status().isOk()));
    preview.remove("preview");
    assertEquals(value, preview);
    body.put("expectedVersion", 1);
    body.put("isPublic", false);
    save(owner, body);
    mvc.perform(get("/api/profiles/" + body.get("handle"))).andExpect(status().isNotFound());
    mvc.perform(get("/api/profiles/nonexistent-person"))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.message").value("Profile not found"));
    var privatePreview =
        read(mvc.perform(as(get("/api/profile/me/preview"), owner)).andExpect(status().isOk()));
    assertEquals(false, map(privatePreview.get("profile")).get("isPublic"));
    assertEquals(false, privatePreview.get("isOwner"));
  }

  @Test
  void versionTokensRejectMissingNegativeFractionalAndExponentValuesBeforeAnyWrite()
      throws Exception {
    String owner = account();
    String chosen = handle();
    for (Object invalid : List.of(-1, 0.0, 0.5, "0", true, Map.of("version", 0), Long.MAX_VALUE)) {
      var body = edit(invalid, chosen);
      mvc.perform(json(as(put("/api/profile/me"), owner), body)).andExpect(status().isBadRequest());
    }
    var missing = edit(0, chosen);
    missing.remove("expectedVersion");
    mvc.perform(json(as(put("/api/profile/me"), owner), missing))
        .andExpect(status().isBadRequest());
    String exponent =
        db.stringify(edit(0, chosen)).replace("\"expectedVersion\":0", "\"expectedVersion\":0e0");
    assertTrue(exponent.contains("0e0"));
    mvc.perform(
            as(put("/api/profile/me"), owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(exponent))
        .andExpect(status().isBadRequest());
    assertEquals(0, db.count("select count(*) from learner_profiles where account_id=?", owner));
    assertEquals(
        "Private learner",
        db.one("select display_name from accounts where id=?", owner).get("displayName"));
    save(owner, edit(0, chosen));
    var stale = edit(0, chosen);
    stale.put("displayName", "Must not overwrite");
    mvc.perform(json(as(put("/api/profile/me"), owner), stale)).andExpect(status().isConflict());
    assertEquals(
        "Original learner",
        db.one("select display_name from accounts where id=?", owner).get("displayName"));
  }

  @Test
  void handlesAreCaseNormalizedUniqueReservedAndChangedLinksStopResolving() throws Exception {
    String a = account(), b = account(), chosen = handle();
    var first = edit(0, " " + chosen.toUpperCase(Locale.ROOT) + " ");
    first.put("isPublic", true);
    var saved = save(a, first);
    assertEquals(chosen, map(saved.get("profile")).get("handle"));
    var duplicate = edit(0, chosen);
    duplicate.put("displayName", "Collision must roll back");
    mvc.perform(json(as(put("/api/profile/me"), b), duplicate)).andExpect(status().isConflict());
    assertEquals(
        "Private learner",
        db.one("select display_name from accounts where id=?", b).get("displayName"));
    for (String invalid :
        List.of("admin", "ME", "settings", "a", "../profile", "_starts-wrong", "x".repeat(31))) {
      var body = edit(0, invalid);
      mvc.perform(json(as(put("/api/profile/me"), b), body)).andExpect(status().isBadRequest());
    }
    var rename = edit(1, handle());
    rename.put("isPublic", true);
    save(a, rename);
    mvc.perform(get("/api/profiles/" + chosen)).andExpect(status().isNotFound());
    mvc.perform(get("/api/profiles/" + rename.get("handle"))).andExpect(status().isOk());
  }

  @Test
  void unsafeLinksAndMissingPrivacyChoicesAreRejectedWithoutPartialAccountUpdates()
      throws Exception {
    String owner = account();
    for (String invalid :
        List.of(
            "javascript:alert(1)",
            "http://example.test",
            "https://localhost",
            "https://api.localhost/a",
            "https://127.0.0.1/x",
            "https://[::1]/",
            "https://name:password@example.test",
            "https://example.test/\\hidden",
            "https://example.test/%0a",
            "https://example.test:65536/",
            "https://example.test/\n")) {
      var body = edit(0, handle());
      body.put("websiteUrl", invalid);
      mvc.perform(json(as(put("/api/profile/me"), owner), body)).andExpect(status().isBadRequest());
    }
    var body = edit(0, handle());
    body.remove("showActivity");
    mvc.perform(json(as(put("/api/profile/me"), owner), body)).andExpect(status().isBadRequest());
    body = edit(0, "");
    body.put("isPublic", true);
    mvc.perform(json(as(put("/api/profile/me"), owner), body)).andExpect(status().isBadRequest());
    assertEquals(0, db.count("select count(*) from learner_profiles where account_id=?", owner));
    assertEquals(
        "Private learner",
        db.one("select display_name from accounts where id=?", owner).get("displayName"));
  }

  @Test
  void trustedSubmissionsRemainDistinctFromSamplesSelfReportsAndProgressFlags() throws Exception {
    String owner = account();
    String sql =
        db.one(
                "select content_id from content_versions where kind='SQL' order by content_id limit"
                    + " 1")
            .get("contentId")
            .toString();
    attempt(
        owner,
        "dsa-window-sum",
        "SUBMIT",
        "ACCEPTED",
        "VERIFIED",
        "runner-test-v1",
        now.minusSeconds(10),
        true);
    attempt(
        owner,
        "dsa-window-sum",
        "SUBMIT",
        "ACCEPTED",
        "VERIFIED",
        "runner-test-v1",
        now.minusSeconds(11),
        true);
    attempt(
        owner, sql, "SUBMIT", "ACCEPTED", "VERIFIED", "runner-test-v1", now.minusSeconds(12), true);
    attempt(
        owner,
        "the-last-seat",
        "SUBMIT",
        "ACCEPTED",
        "VERIFIED",
        "runner-test-v1",
        now.minusSeconds(13),
        true);
    attempt(
        owner,
        "dsa-stable-compaction",
        "SAMPLES",
        "ACCEPTED",
        "VERIFIED",
        "runner-test-v1",
        now.minusSeconds(14),
        true);
    attempt(
        owner,
        "dsa-rotation-break",
        "SUBMIT",
        "ACCEPTED",
        "VERIFIED",
        null,
        now.minusSeconds(15),
        true);
    attempt(
        owner,
        "the-slow-catalogue",
        "SELF_REPORT",
        "SELF_REPORTED",
        "SELF_REPORTED",
        null,
        now.minusSeconds(16),
        true);
    attempt(
        owner,
        "dsa-bracket-depth",
        "SUBMIT",
        "ACCEPTED",
        "UNVERIFIED",
        "runner-test-v1",
        now.minusSeconds(17),
        true);
    attempt(
        owner,
        "dsa-window-maximum",
        "SUBMIT",
        "ACCEPTED",
        "VERIFIED",
        "runner-test-v1",
        now.minusSeconds(18),
        false);
    attempt(
        owner,
        "dsa-next-warmer",
        "SUBMIT",
        "INFRASTRUCTURE_ERROR",
        "UNVERIFIED",
        null,
        now.minusSeconds(19),
        true);
    progress(owner, "lesson-collections", "READ", now.minusSeconds(20));
    progress(owner, "lesson-concurrency", "SELF_COMPLETED", now.minusSeconds(21));
    progress(owner, "lesson-transactions", "CHECK_PASSED", now.minusSeconds(22));
    progress(owner, "dsa-pair-gap", "VERIFIED", now.minusSeconds(23));
    var stats = map(mine(owner, 2026).get("stats"));
    assertEquals(Map.of("dsa", 1, "sql", 1, "labs", 1, "total", 3), map(stats.get("verified")));
    assertEquals(1, integer(stats.get("selfCompleted")));
    assertEquals(1, integer(stats.get("knowledgeChecks")));
    assertEquals(1, integer(stats.get("read")));
    assertEquals(1, integer(stats.get("sampleRuns")));
    assertEquals(1, integer(stats.get("selfReportedLabReports")));
    var dsa =
        list(stats.get("byKind")).stream()
            .filter(row -> row.get("kind").equals("DSA"))
            .findFirst()
            .orElseThrow();
    assertEquals(1, integer(dsa.get("verified")));
    var body = edit(0, handle());
    body.put("isPublic", true);
    body.put("showStats", true);
    body.put("showActivity", true);
    save(owner, body);
    var response =
        read(mvc.perform(get("/api/profiles/" + body.get("handle"))).andExpect(status().isOk()));
    String publicJson = db.stringify(response);
    assertFalse(publicJson.contains("PRIVATE_SOURCE_MARKER"));
    assertFalse(publicJson.contains("PRIVATE_REPORT_MARKER"));
    assertFalse(publicJson.contains("runner-test-v1"));
    assertTrue(list(response.get("recentActivity")).size() <= 12);
  }

  @Test
  void leapYearsAndDateBoundariesUseTheSelectedTimezoneWithoutInventingFutureActivity()
      throws Exception {
    setTime(Instant.parse("2024-03-01T00:30:00Z"));
    String owner = account();
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", Instant.parse("2024-02-29T23:30:00Z"));
    progress(owner, "lesson-collections", "CHECK_PASSED", now.plusSeconds(3600));
    var body = edit(0, handle());
    body.put("timezone", "Pacific/Pago_Pago");
    save(owner, body);
    var west = mine(owner, 2024);
    assertEquals(366, list(map(west.get("activity")).get("days")).size());
    assertEquals("2024-02-29", map(west.get("activity")).get("today"));
    assertEquals(1, countOn(west, "2024-02-29"));
    assertEquals(0, countOn(west, "2024-03-01"));
    body.put("expectedVersion", 1);
    body.put("timezone", "Pacific/Kiritimati");
    save(owner, body);
    var east = mine(owner, 2024);
    assertEquals("2024-03-01", map(east.get("activity")).get("today"));
    assertEquals(1, countOn(east, "2024-03-01"));
    assertEquals(0, countOn(east, "2024-02-29"));
    mvc.perform(as(get("/api/profile/me?year=1999"), owner)).andExpect(status().isBadRequest());
    mvc.perform(as(get("/api/profile/me?year=2026"), owner)).andExpect(status().isBadRequest());
    setTime(Instant.parse("2026-01-01T00:30:00Z"));
    body.put("expectedVersion", 2);
    body.put("timezone", "Pacific/Pago_Pago");
    var previousYear = save(owner, body);
    assertEquals(2025, integer(previousYear.get("selectedYear")));
  }

  @Test
  void activityStreaksExcludeReadsDraftsAndSubMinuteFocusButIncludeActualMeaningfulDates()
      throws Exception {
    String owner = account();
    progress(owner, "lesson-collections", "READ", now.minusSeconds(3 * 86400));
    db.update(
        "insert into code_drafts(account_id,content_id,content_version,code,updated_at)"
            + " values(?,'dsa-window-sum',1,'PRIVATE_DRAFT_MARKER',?)",
        owner,
        Db.now());
    db.update(
        "insert into product_events(id,account_id,event_type,content_id,created_at)"
            + " values(?,?,'INCIDENT_STARTED','the-last-seat',?)",
        Db.id(),
        owner,
        Db.now());
    focus(owner, 59, now.minusSeconds(2 * 86400));
    var zero = mine(owner, 2026);
    assertEquals(0, integer(map(zero.get("activity")).get("totalActivities")));
    assertEquals(59, integer(map(zero.get("stats")).get("focusSeconds")));
    progress(owner, "dsa-window-sum", "SELF_COMPLETED", now.minusSeconds(2 * 86400));
    focus(owner, 60, now.minusSeconds(86400));
    db.update(
        "insert into"
            + " aptitude_attempts(id,account_id,question_id,question_version,selected_option,correct,attempted_at)"
            + " values(?,?,'aptitude-profile-fixture',1,0,false,?)",
        Db.id(),
        owner,
        OffsetDateTime.ofInstant(now.minusSeconds(10), ZoneOffset.UTC));
    var active = mine(owner, 2026);
    var calendar = map(active.get("activity"));
    assertEquals(3, integer(calendar.get("currentStreak")));
    assertEquals(3, integer(calendar.get("longestStreak")));
    assertEquals(3, integer(calendar.get("totalActivities")));
    assertEquals(3, integer(calendar.get("activeDays")));
    setTime(now.plusSeconds(2 * 86400));
    assertEquals(0, integer(map(mine(owner, 2026).get("activity")).get("currentStreak")));
  }

  @Test
  void publicActivityOmitsPaidDraftAndSupersededMetadataWhileRetainingAggregateEvidence()
      throws Exception {
    String owner = account();
    var body = edit(0, handle());
    body.put("isPublic", true);
    body.put("showStats", true);
    body.put("showActivity", true);
    save(owner, body);
    var paid = new LinkedHashMap<>(content.raw("the-slow-catalogue"));
    String paidId = "profile-paid-" + UUID.randomUUID();
    paid.put("id", paidId);
    paid.put("version", 1);
    paid.put("title", "PRIVATE_PAID_METADATA");
    paid.put("topic", "PRIVATE_PAID_TOPIC");
    content.insert(paid, "PUBLISHED", 1000);
    attempt(
        owner,
        paidId,
        "SELF_REPORT",
        "SELF_REPORTED",
        "SELF_REPORTED",
        null,
        now.minusSeconds(60),
        true);
    var draft = new LinkedHashMap<>(content.raw("lesson-collections"));
    String draftId = "profile-draft-" + UUID.randomUUID();
    draft.put("id", draftId);
    draft.put("version", 1);
    draft.put("title", "PRIVATE_DRAFT_METADATA");
    draft.put("topic", "PRIVATE_DRAFT_TOPIC");
    content.insert(draft, "DRAFT", 1001);
    progress(owner, draftId, "SELF_COMPLETED", now.minusSeconds(30));
    var versioned = new LinkedHashMap<>(content.raw("dsa-window-sum"));
    String versionedId = "profile-versioned-" + UUID.randomUUID();
    versioned.put("id", versionedId);
    versioned.put("version", 1);
    content.insert(versioned, "PUBLISHED", 1002);
    attempt(
        owner,
        versionedId,
        "SUBMIT",
        "ACCEPTED",
        "VERIFIED",
        "runner-test",
        now.minusSeconds(10),
        true);
    versioned.put("version", 2);
    versioned.put("title", "A revised exercise without fresh verification");
    content.insert(versioned, "PUBLISHED", 1002);
    var response =
        read(mvc.perform(get("/api/profiles/" + body.get("handle"))).andExpect(status().isOk()));
    String serialized = db.stringify(response);
    for (String marker :
        List.of(
            "PRIVATE_PAID_METADATA",
            "PRIVATE_PAID_TOPIC",
            "PRIVATE_DRAFT_METADATA",
            "PRIVATE_DRAFT_TOPIC",
            "PRIVATE_SOURCE_MARKER",
            "PRIVATE_REPORT_MARKER",
            "A revised exercise without fresh verification"))
      assertFalse(serialized.contains(marker), marker);
    assertEquals(1, integer(map(map(response.get("stats")).get("verified")).get("dsa")));
    assertEquals(3, integer(map(response.get("activity")).get("totalActivities")));
    assertEquals(List.of(), response.get("recentActivity"));
  }

  @Test
  void retiredCaseStudiesNeverPublishLinksButOwnerExportPreservesRecords() throws Exception {
    String owner = account();
    var body = edit(0, handle());
    body.put("isPublic", true);
    save(owner, body);
    String token = Db.token(), active = Db.id();
    db.update(
        "insert into"
            + " portfolio(id,account_id,content_id,content_version,title,explanation,patch_summary,limitations,provenance,published,share_hash,share_token,created_at,updated_at)"
            + " values(?,?,'the-last-seat',?,'Published"
            + " reflection','PRIVATE_EXPLANATION_MARKER','PRIVATE_PATCH_MARKER','PRIVATE_LIMITATION_MARKER','SELF_REPORTED',true,?,?,?,?)",
        active,
        owner,
        content.raw("the-last-seat").get("version"),
        Db.hash(token),
        token,
        Db.now(),
        Db.now());
    db.update(
        "insert into"
            + " portfolio(id,account_id,content_id,content_version,title,explanation,patch_summary,limitations,provenance,published,created_at,updated_at)"
            + " values(?,?,'the-last-seat',?,'PRIVATE_PORTFOLIO_DRAFT','','','','UNVERIFIED',false,?,?)",
        Db.id(),
        owner,
        content.raw("the-last-seat").get("version"),
        Db.now(),
        Db.now());
    var response =
        read(mvc.perform(get("/api/profiles/" + body.get("handle"))).andExpect(status().isOk()));
    var cases = list(response.get("caseStudies"));
    assertEquals(List.of(), cases);
    assertEquals(true, response.get("caseStudiesRetired"));
    String serialized = db.stringify(response);
    assertFalse(serialized.contains("PRIVATE_EXPLANATION_MARKER"));
    assertFalse(serialized.contains("PRIVATE_PORTFOLIO_DRAFT"));
    assertFalse(serialized.contains(Db.hash(token)));
    assertFalse(serialized.contains(token));
    var ownerProjection = mine(owner, 2026);
    assertEquals(List.of(), ownerProjection.get("caseStudies"));
    assertEquals(true, ownerProjection.get("caseStudiesRetired"));
    var preview =
        read(mvc.perform(as(get("/api/profile/me/preview"), owner)).andExpect(status().isOk()));
    assertEquals(List.of(), preview.get("caseStudies"));
    var retained =
        db.one("select published,share_token,share_hash from portfolio where id=?", active);
    assertEquals(true, retained.get("published"));
    assertEquals(token, retained.get("shareToken"));
    assertEquals(Db.hash(token), retained.get("shareHash"));
    var exported = read(mvc.perform(as(get("/api/export"), owner)).andExpect(status().isOk()));
    assertEquals(2, list(exported.get("portfolio")).size());
    assertTrue(db.stringify(exported.get("portfolio")).contains("PRIVATE_EXPLANATION_MARKER"));
    db.update(
        "update portfolio set published=false,share_token=null,share_hash=null where id=?", active);
    var revoked =
        read(mvc.perform(get("/api/profiles/" + body.get("handle"))).andExpect(status().isOk()));
    assertEquals(List.of(), revoked.get("caseStudies"));
  }

  @Test
  void legacySettingsPreserveTheirResponseAndInvalidateStaleProfileEditsAndExportOnlyTheOwner()
      throws Exception {
    String a = account(), b = account();
    save(b, edit(0, handle()));
    var old = mine(a, 2026);
    mvc.perform(
            json(
                as(put("/api/profile"), a),
                Map.of("displayName", "Legacy name", "timezone", "Asia/Kolkata")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.id").value(a))
        .andExpect(jsonPath("$.email").value(a + "@example.test"))
        .andExpect(jsonPath("$.role").value("LEARNER"));
    var current = mine(a, 2026);
    assertEquals(1, integer(map(current.get("profile")).get("version")));
    assertEquals(false, map(current.get("profile")).get("isPublic"));
    assertEquals("", map(current.get("profile")).get("handle"));
    mvc.perform(
            json(
                as(put("/api/profile/me"), a),
                edit(map(old.get("profile")).get("version"), handle())))
        .andExpect(status().isConflict());
    var exported = read(mvc.perform(as(get("/api/export"), a)).andExpect(status().isOk()));
    var rows = list(exported.get("learnerProfiles"));
    assertEquals(1, rows.size());
    assertEquals(a, rows.getFirst().get("accountId"));
    assertFalse(db.stringify(rows).contains(b));
  }

  @Test
  void concurrentEditsWithOneVersionAndConcurrentHandleClaimsHaveOneWinner() throws Exception {
    String owner = account();
    var initial = edit(0, handle());
    save(owner, initial);
    var update =
        new ProfileRequests.Update(
            1,
            "Concurrent name",
            "UTC",
            initial.get("handle").toString(),
            "",
            "",
            "",
            "",
            "",
            "",
            "BLUE",
            false,
            false,
            false);
    assertEquals(
        List.of(200, 409),
        race(() -> profiles.save(owner, update), () -> profiles.save(owner, update)));
    String a = account(), b = account(), claimed = handle();
    var claim =
        new ProfileRequests.Update(
            0, "Claimant", "UTC", claimed, "", "", "", "", "", "", "BLUE", true, false, false);
    assertEquals(
        List.of(200, 409), race(() -> profiles.save(a, claim), () -> profiles.save(b, claim)));
    assertEquals(1, db.count("select count(*) from learner_profiles where handle=?", claimed));
  }

  List<Integer> race(Callable<?> first, Callable<?> second) throws Exception {
    var ready = new CountDownLatch(2);
    var go = new CountDownLatch(1);
    List<Integer> codes = new ArrayList<>();
    try (var pool = Executors.newFixedThreadPool(2)) {
      List<Future<Integer>> tasks = new ArrayList<>();
      for (var action : List.of(first, second))
        tasks.add(
            pool.submit(
                () -> {
                  ready.countDown();
                  go.await();
                  try {
                    action.call();
                    return 200;
                  } catch (ResponseStatusException failure) {
                    return failure.getStatusCode().value();
                  } catch (DataIntegrityViolationException conflict) {
                    return 409;
                  }
                }));
      assertTrue(ready.await(5, TimeUnit.SECONDS));
      go.countDown();
      for (var task : tasks) codes.add(task.get(15, TimeUnit.SECONDS));
    }
    Collections.sort(codes);
    return codes;
  }
}
