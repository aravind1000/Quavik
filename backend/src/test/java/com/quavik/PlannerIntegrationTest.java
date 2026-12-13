package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.*;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.*;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:advanced-planner-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
@Import(PlannerIntegrationTest.TimeConfig.class)
class PlannerIntegrationTest {
  @TestConfiguration
  static class TimeConfig {
    @Bean
    @Primary
    MutableClock plannerClock() {
      return new MutableClock();
    }
  }

  static class MutableClock extends Clock {
    volatile Instant value = Instant.parse("2026-11-04T10:30:00Z");

    public ZoneId getZone() {
      return ZoneOffset.UTC;
    }

    public Clock withZone(ZoneId zone) {
      return Clock.fixed(value, zone);
    }

    public Instant instant() {
      return value;
    }
  }

  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired PlannerService planner;
  @Autowired ContentService content;
  @Autowired MutableClock clock;
  String owner, other, ip;
  List<String> fixtures = new ArrayList<>();

  @BeforeEach
  void setup() {
    clock.value = Instant.parse("2026-11-04T10:30:00Z");
    owner = account();
    other = account();
    ip = "planner-" + UUID.randomUUID();
    fixtures.clear();
  }

  @AfterEach
  void archive() {
    for (String id : fixtures)
      db.update("update content_items set publication='ARCHIVED' where id=?", id);
    db.update("delete from accounts where id in (?,?)", owner, other);
  }

  Authentication auth(String id) {
    return new UsernamePasswordAuthenticationToken(
        id, "", List.of(new SimpleGrantedAuthority("ROLE_LEARNER")));
  }

  Map<String, Object> configuration(String... goals) {
    return new LinkedHashMap<>(
        Map.of(
            "days",
            List.of(1, 2, 3, 4, 5, 6, 7),
            "minutesPerDay",
            60,
            "targetDate",
            "2026-11-06",
            "goals",
            List.of(goals),
            "aptitudeGoals",
            List.of()));
  }

  @Test
  void previewIsReadOnlyAndApplyUsesExactlyTheReviewedSourceDates() throws Exception {
    var cfg = configuration("dsa-window-sum");
    var preview =
        object(
            mvc.perform(json(post("/api/planner/preview"), owner, cfg)).andExpect(status().isOk()));
    assertEquals(0, db.count("select count(*) from planner_tasks where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from planner_preferences where account_id=?", owner));
    assertEquals(
        0, db.count("select count(*) from planner_content_goals where account_id=?", owner));
    assertEquals(1, maps(preview.get("proposedTasks")).size());
    assertEquals(0, num(preview, "replacedAutomaticCount"));
    assertTrue(preview.get("previewFingerprint").toString().matches("[0-9a-f]{64}"));
    cfg.put("previewFingerprint", preview.get("previewFingerprint"));
    var applied =
        object(
            mvc.perform(json(post("/api/planner/generate"), owner, cfg))
                .andExpect(status().isOk()));
    assertEquals(1, maps(applied.get("tasks")).size());
    assertEquals(
        maps(preview.get("proposedTasks")).getFirst().get("scheduledDate"),
        maps(applied.get("tasks")).getFirst().get("scheduledDate"));
    assertEquals(
        maps(preview.get("proposedTasks")).getFirst().get("contentVersion"),
        maps(applied.get("tasks")).getFirst().get("contentVersion"));
    assertEquals(
        maps(preview.get("proposedTasks")).getFirst().get("minutes"),
        maps(applied.get("tasks")).getFirst().get("minutes"));
    assertEquals(List.of("dsa-window-sum"), applied.get("goals"));
    assertEquals(1, num(applied, "preferencesVersion"));
    assertEquals(0, db.count("select count(*) from progress where account_id=?", owner));
  }

  @Test
  void taskAndPreferenceEditsInvalidatePreviewsAndStaleVersionsDoNotWrite() throws Exception {
    var cfg = configuration("dsa-window-sum");
    var preview = planner.preview(auth(owner), cfg);
    var custom =
        create(
            owner,
            Map.of("title", "Private custom task", "minutes", 15, "scheduledDate", "2026-11-04"));
    String id = taskWithTitle(custom, "Private custom task").get("id").toString();
    cfg.put("previewFingerprint", preview.get("previewFingerprint"));
    assertStatus(409, () -> planner.generate(auth(owner), cfg));
    var unchanged = planner.snapshot(auth(owner));
    assertEquals(0, num(unchanged, "preferencesVersion"));
    assertEquals(1, maps(unchanged.get("tasks")).size());
    planner.edit(auth(owner), id, Map.of("expectedVersion", 1, "notes", "Keep this note"));
    assertStatus(
        409,
        () ->
            planner.edit(
                auth(owner), id, Map.of("expectedVersion", 1, "notes", "Stale overwrite")));
    assertEquals(
        "Keep this note",
        taskWithTitle(planner.snapshot(auth(owner)), "Private custom task").get("notes"));
    cfg.remove("previewFingerprint");
    cfg.put("expectedPreferencesVersion", 0);
    planner.preferences(auth(owner), cfg);
    assertStatus(409, () -> planner.preferences(auth(owner), cfg));
    for (Object invalid : List.of(1.5, -1, "1")) {
      var bad = new LinkedHashMap<>(cfg);
      bad.put("expectedPreferencesVersion", invalid);
      assertStatus(400, () -> planner.preferences(auth(owner), bad));
    }
    String source = fixture(20, List.of());
    var request = configuration(source);
    var prior = planner.preview(auth(owner), request);
    var edition = new LinkedHashMap<>(content.raw(source));
    edition.put("version", 2);
    edition.put("minutes", 40);
    content.insert(edition, "PUBLISHED", 999);
    request.put("previewFingerprint", prior.get("previewFingerprint"));
    assertStatus(409, () -> planner.generate(auth(owner), request));
  }

  @Test
  void unequalWeekdaysAndDateOffRespectPerSessionCapacityAndPrerequisiteOrder() throws Exception {
    String parent = fixture(30, List.of()), child = fixture(20, List.of(parent));
    var cfg = configuration(child);
    cfg.put(
        "weeklyAvailability",
        List.of(
            Map.of("day", 3, "minutes", 0),
            Map.of("day", 4, "minutes", 40),
            Map.of("day", 5, "minutes", 15)));
    var preview = planner.preview(auth(owner), cfg);
    assertEquals(55, num(preview, "capacityMinutes"));
    assertEquals(20, num(preview, "shortfallMinutes"));
    assertEquals(parent, maps(preview.get("proposedTasks")).getFirst().get("contentId"));
    assertEquals("2026-11-05", maps(preview.get("proposedTasks")).getFirst().get("scheduledDate"));
    assertEquals(child, maps(preview.get("unscheduled")).getFirst().get("contentId"));
    planner.override(auth(owner), "2026-11-06", Map.of("minutes", 60));
    var revised = planner.preview(auth(owner), cfg);
    assertEquals(0, num(revised, "shortfallMinutes"));
    assertEquals(
        List.of("2026-11-05", "2026-11-06"),
        maps(revised.get("proposedTasks")).stream().map(t -> t.get("scheduledDate")).toList());
    planner.override(auth(owner), "2026-11-05", Map.of("minutes", 0));
    var off = planner.preview(auth(owner), cfg);
    assertEquals(
        List.of("2026-11-06", "2026-11-06"),
        maps(off.get("proposedTasks")).stream().map(t -> t.get("scheduledDate")).toList());
  }

  @Test
  void impossiblePrerequisiteBlocksItsDescendantAndStaleCompletionNeverSkipsCurrentWork()
      throws Exception {
    String parent = fixture(90, List.of()), child = fixture(10, List.of(parent));
    var cfg = configuration(child);
    cfg.put("minutesPerDay", 20);
    var preview = planner.preview(auth(owner), cfg);
    assertEquals(0, maps(preview.get("proposedTasks")).size());
    assertEquals(100, num(preview, "shortfallMinutes"));
    assertEquals(
        "PREREQUISITE_UNSCHEDULED", maps(preview.get("unscheduled")).getLast().get("reason"));
    String changed = fixture(25, List.of());
    db.update(
        "insert into progress(account_id,content_id,content_version,status,updated_at)"
            + " values(?,?,1,'SELF_COMPLETED',CURRENT_TIMESTAMP)",
        owner,
        changed);
    var next = new LinkedHashMap<>(content.raw(changed));
    next.put("version", 2);
    content.insert(next, "PUBLISHED", 999);
    assertEquals(
        1, maps(planner.preview(auth(owner), configuration(changed)).get("proposedTasks")).size());
    db.update(
        "update progress set status='VERIFIED',content_version=2 where account_id=? and"
            + " content_id=?",
        owner,
        changed);
    assertEquals(
        1, maps(planner.preview(auth(owner), configuration(changed)).get("proposedTasks")).size());
    db.update(
        "update progress set status='SELF_COMPLETED' where account_id=? and content_id=?",
        owner,
        changed);
    assertEquals(
        0, maps(planner.preview(auth(owner), configuration(changed)).get("proposedTasks")).size());
  }

  @Test
  void regenerationReviewsAutomaticReplacementsAndPreservesDoneManualNotesPriorityAndBacklog()
      throws Exception {
    String one = fixture(20, List.of()),
        two = fixture(20, List.of()),
        three = fixture(20, List.of()),
        four = fixture(20, List.of());
    var generated = planner.generate(auth(owner), configuration(one, two, three, four));
    var tasks = maps(generated.get("tasks"));
    String a = taskFor(tasks, one).get("id").toString(),
        b = taskFor(tasks, two).get("id").toString(),
        c = taskFor(tasks, three).get("id").toString();
    planner.edit(auth(owner), a, Map.of("status", "COMPLETED"));
    db.update("update planner_tasks set notes='Retain note' where id=?", b);
    db.update("update planner_tasks set priority='HIGH' where id=?", c);
    create(owner, new LinkedHashMap<>(Map.of("title", "Backlog goal", "minutes", 15)));
    var cfg = configuration(one, two, three);
    var preview = planner.preview(auth(owner), cfg);
    assertEquals(1, num(preview, "replacedAutomaticCount"));
    assertEquals(
        four,
        maps(generated.get("tasks")).stream()
            .filter(
                t -> t.get("id").equals(maps(preview.get("replacedTasks")).getFirst().get("id")))
            .findFirst()
            .orElseThrow()
            .get("contentId"));
    cfg.put("previewFingerprint", preview.get("previewFingerprint"));
    var result = planner.generate(auth(owner), cfg);
    assertEquals(4, maps(result.get("tasks")).size());
    assertEquals("COMPLETED", taskFor(maps(result.get("tasks")), one).get("status"));
    assertEquals("Retain note", taskFor(maps(result.get("tasks")), two).get("notes"));
    assertEquals("HIGH", taskFor(maps(result.get("tasks")), three).get("priority"));
    assertNull(taskWithTitle(result, "Backlog goal").get("scheduledDate"));
  }

  @Test
  void completedTasksDoNotConsumeFutureCapacityAndCompletionTimeIsNotScheduleDate()
      throws Exception {
    String source = fixture(60, List.of());
    var done = planner.generate(auth(owner), configuration(source));
    String id = taskFor(maps(done.get("tasks")), source).get("id").toString();
    var marked = planner.edit(auth(owner), id, Map.of("status", "COMPLETED"));
    assertEquals("2026-11-04T10:30:00Z", marked.get("completedAt"));
    var moved = planner.edit(auth(owner), id, Map.of("date", "2026-11-06", "minutes", 480));
    assertEquals(marked.get("completedAt"), moved.get("completedAt"));
    var cfg = configuration(fixture(60, List.of()));
    cfg.put("targetDate", "2026-11-04");
    var preview = planner.preview(auth(owner), cfg);
    assertEquals(60, num(preview, "capacityMinutes"));
    assertEquals(1, maps(preview.get("proposedTasks")).size());
    assertEquals(0, db.count("select count(*) from progress where account_id=?", owner));
    planner.edit(auth(owner), id, Map.of("status", "PENDING"));
    assertNull(
        taskFor(maps(planner.snapshot(auth(owner)).get("tasks")), source).get("completedAt"));
  }

  @Test
  void customAptitudeAndUnavailableTasksStayVisibleAndDashboardLinksAreSourceAware()
      throws Exception {
    String set =
        db.one(
                "select id from aptitude_practice_sets where publication='PUBLISHED' order by id"
                    + " limit 1")
            .get("id")
            .toString();
    var a =
        create(owner, Map.of("aptitudeSetId", set, "minutes", 10, "scheduledDate", "2026-11-04"));
    var ap = maps(a.get("tasks")).getFirst();
    assertEquals("APTITUDE", ap.get("kind"));
    assertTrue(ap.get("href").toString().endsWith("/sets/" + set));
    var b =
        create(
            owner, Map.of("title", "Private study", "minutes", 15, "scheduledDate", "2026-11-04"));
    String source = fixture(20, List.of());
    create(owner, Map.of("contentId", source, "minutes", 20, "scheduledDate", "2026-11-04"));
    db.update("update content_items set publication='ARCHIVED' where id=?", source);
    var dashboard =
        object(mvc.perform(as(get("/api/dashboard"), owner)).andExpect(status().isOk()));
    assertEquals(3, maps(dashboard.get("todayTasks")).size());
    assertTrue(
        maps(dashboard.get("todayTasks")).stream()
            .anyMatch(t -> "CUSTOM".equals(t.get("kind")) && t.get("href") == null));
    assertEquals(false, taskFor(maps(dashboard.get("todayTasks")), source).get("available"));
    String custom = taskWithTitle(b, "Private study").get("id").toString();
    var backlog = new HashMap<String, Object>();
    backlog.put("date", null);
    planner.edit(auth(owner), custom, backlog);
    assertEquals(3, maps(planner.snapshot(auth(owner)).get("tasks")).size());
    assertEquals(2, planner.todayTasks(auth(owner)).size());
  }

  @Test
  void ownerAndCsrfChecksAndBulkVersionValidationAreAtomic() throws Exception {
    mvc.perform(
            as(post("/api/planner/tasks"), owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"title\":\"Denied\",\"minutes\":10}"))
        .andExpect(status().isForbidden());
    var one = taskWithTitle(create(owner, Map.of("title", "One", "minutes", 10)), "One");
    var two = taskWithTitle(create(owner, Map.of("title", "Two", "minutes", 10)), "Two");
    var foreign =
        taskWithTitle(create(other, Map.of("title", "Other owner", "minutes", 10)), "Other owner");
    mvc.perform(json(patch("/api/planner/" + one.get("id")), other, Map.of("notes", "Forged")))
        .andExpect(status().isNotFound());
    var forged =
        Map.of(
            "taskIds",
            List.of(one.get("id"), foreign.get("id")),
            "expectedVersions",
            Map.of(one.get("id"), 1, foreign.get("id"), 1),
            "action",
            "COMPLETE");
    mvc.perform(json(post("/api/planner/bulk"), owner, forged)).andExpect(status().isNotFound());
    assertEquals(
        "PENDING",
        db.one("select status from planner_tasks where id=?", one.get("id")).get("status"));
    planner.edit(auth(owner), two.get("id").toString(), Map.of("notes", "Keep"));
    var stale =
        Map.of(
            "taskIds",
            List.of(one.get("id"), two.get("id")),
            "expectedVersions",
            Map.of(one.get("id"), 1, two.get("id"), 1),
            "action",
            "COMPLETE");
    assertStatus(409, () -> planner.bulk(auth(owner), stale));
    assertEquals(
        1,
        num(
            db.one("select edit_version from planner_tasks where id=?", one.get("id")),
            "editVersion"));
    var good = new LinkedHashMap<String, Object>(stale);
    good.put("expectedVersions", Map.of(one.get("id"), 1, two.get("id"), 2));
    planner.bulk(auth(owner), good);
    assertEquals(
        2,
        db.count(
            "select count(*) from planner_tasks where account_id=? and status='COMPLETED'", owner));
    assertEquals(1, maps(planner.snapshot(auth(other)).get("tasks")).size());
  }

  @Test
  void catchupPreviewsAndAppliesOnlyChosenFeasibleMovesAndRetainsNotesAndUnfittableTasks()
      throws Exception {
    planner.preferences(auth(owner), configuration());
    var one =
        taskWithTitle(
            create(
                owner,
                Map.of(
                    "title",
                    "Overdue fit",
                    "minutes",
                    20,
                    "scheduledDate",
                    "2026-11-03",
                    "notes",
                    "Private retained note",
                    "priority",
                    "HIGH")),
            "Overdue fit");
    var big =
        taskWithTitle(
            create(
                owner, Map.of("title", "Too long", "minutes", 480, "scheduledDate", "2026-11-03")),
            "Too long");
    var preview = planner.rebalancePreview(auth(owner), Map.of());
    assertEquals(1, maps(preview.get("moves")).size());
    assertEquals(1, maps(preview.get("unscheduled")).size());
    assertEquals(
        "2026-11-03",
        taskWithTitle(planner.snapshot(auth(owner)), "Overdue fit").get("scheduledDate"));
    var applied =
        planner.rebalance(
            auth(owner), Map.of("previewFingerprint", preview.get("previewFingerprint")));
    var fit = taskWithTitle(applied, "Overdue fit");
    assertEquals(one.get("id"), fit.get("id"));
    assertEquals("2026-11-04", fit.get("scheduledDate"));
    assertEquals("Private retained note", fit.get("notes"));
    assertEquals("HIGH", fit.get("priority"));
    assertEquals("2026-11-03", taskWithTitle(applied, "Too long").get("scheduledDate"));
    assertEquals(big.get("id"), maps(applied.get("unscheduled")).getFirst().get("taskId"));
    assertStatus(
        409,
        () ->
            planner.rebalance(
                auth(owner), Map.of("previewFingerprint", preview.get("previewFingerprint"))));
  }

  @Test
  void catchupDoesNotScheduleAChildBehindAnUnresolvedOverduePrerequisite() throws Exception {
    planner.preferences(auth(owner), configuration());
    String parent = fixture(480, List.of()), child = fixture(20, List.of(parent));
    create(owner, Map.of("contentId", parent, "minutes", 480, "scheduledDate", "2026-11-03"));
    create(owner, Map.of("contentId", child, "minutes", 20, "scheduledDate", "2026-11-03"));
    var preview = planner.rebalancePreview(auth(owner), Map.of());
    assertEquals(0, maps(preview.get("moves")).size());
    assertEquals(2, maps(preview.get("unscheduled")).size());
    assertTrue(
        maps(preview.get("unscheduled")).stream()
            .anyMatch(row -> "PREREQUISITE_UNSCHEDULED".equals(row.get("reason"))));
  }

  @Test
  void localDateCapacityDoesNotInventExtraTimeAcrossDstAndDateBoundaries() throws Exception {
    clock.value = Instant.parse("2026-11-01T05:30:00Z");
    db.update("update accounts set timezone='America/New_York' where id=?", owner);
    String source = fixture(20, List.of());
    var cfg = configuration(source);
    cfg.put("targetDate", "2026-11-01");
    cfg.put("weeklyAvailability", List.of(Map.of("day", 7, "minutes", 60)));
    assertEquals(60, num(planner.preview(auth(owner), cfg), "capacityMinutes"));
    clock.value = Instant.parse("2026-11-01T07:30:00Z");
    assertEquals(60, num(planner.preview(auth(owner), cfg), "capacityMinutes"));
    clock.value = Instant.parse("2026-11-04T10:30:00Z");
    db.update("update accounts set timezone='Pacific/Kiritimati' where id=?", owner);
    db.update("update accounts set timezone='Pacific/Pago_Pago' where id=?", other);
    assertEquals("2026-11-05", planner.snapshot(auth(owner)).get("today"));
    assertEquals("2026-11-03", planner.snapshot(auth(other)).get("today"));
  }

  @Test
  void calendarEscapesAndFoldsUtf8DatesAndExcludesNotesAndOtherOwners() throws Exception {
    String title = "Study, code; \\ topic\n" + "練習".repeat(40);
    create(
        owner,
        Map.of(
            "title",
            title,
            "minutes",
            20,
            "scheduledDate",
            "2026-11-05",
            "notes",
            "SECRET PRIVATE NOTE"));
    create(
        other, Map.of("title", "OTHER OWNER TITLE", "minutes", 20, "scheduledDate", "2026-11-05"));
    var response =
        mvc.perform(
                as(
                    get("/api/planner/calendar.ics")
                        .param("from", "2026-11-04")
                        .param("to", "2026-11-06"),
                    owner))
            .andExpect(status().isOk())
            .andExpect(header().string("Cache-Control", "no-store"))
            .andReturn()
            .getResponse();
    String ics = response.getContentAsString(StandardCharsets.UTF_8);
    assertTrue(ics.contains("DTSTART;VALUE=DATE:20261105\r\nDTEND;VALUE=DATE:20261106"));
    assertTrue(ics.contains("DTSTAMP:20261104T103000Z"));
    assertTrue(ics.contains("Study\\, code\\; \\\\ topic\\n"));
    assertFalse(ics.contains("SECRET PRIVATE NOTE"));
    assertFalse(ics.contains("OTHER OWNER TITLE"));
    for (String line : ics.split("\r\n"))
      assertTrue(line.getBytes(StandardCharsets.UTF_8).length <= 75);
    assertTrue(ics.replace("\r\n ", "").contains("練習".repeat(40)));
    mvc.perform(req(get("/api/planner/calendar.ics"))).andExpect(status().isUnauthorized());
  }

  @Test
  void currentSettingsGoalsOverridesAndPrivateTaskSourcesAreIncludedOnlyInOwnerExport()
      throws Exception {
    planner.preferences(auth(owner), configuration("dsa-window-sum"));
    planner.override(
        auth(owner), "2026-11-05", Map.of("minutes", 0, "expectedPreferencesVersion", 1));
    assertEquals(2, num(planner.snapshot(auth(owner)), "preferencesVersion"));
    assertStatus(409, () -> planner.removeOverride(auth(owner), "2026-11-05", 1));
    var export = object(mvc.perform(as(get("/api/export"), owner)).andExpect(status().isOk()));
    assertEquals(1, maps(export.get("plannerContentGoals")).size());
    assertEquals(7, maps(export.get("plannerWeeklyAvailability")).size());
    assertEquals(1, maps(export.get("plannerDayOverrides")).size());
    var foreign = object(mvc.perform(as(get("/api/export"), other)).andExpect(status().isOk()));
    assertEquals(0, maps(foreign.get("plannerContentGoals")).size());
    assertEquals(0, maps(foreign.get("plannerDayOverrides")).size());
  }

  @Test
  void concurrentApplyOfOnePreviewCommitsOnceAndReturnsOneStaleConflict() throws Exception {
    var cfg = configuration("dsa-window-sum");
    var preview = planner.preview(auth(owner), cfg);
    cfg.put("previewFingerprint", preview.get("previewFingerprint"));
    var executor = Executors.newFixedThreadPool(2);
    var gate = new CountDownLatch(1);
    try {
      Callable<Integer> job =
          () -> {
            gate.await();
            try {
              planner.generate(auth(owner), cfg);
              return 200;
            } catch (ResponseStatusException ex) {
              return ex.getStatusCode().value();
            }
          };
      var first = executor.submit(job);
      var second = executor.submit(job);
      gate.countDown();
      var statuses =
          new ArrayList<>(
              List.of(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS)));
      Collections.sort(statuses);
      assertEquals(List.of(200, 409), statuses);
      assertEquals(1, db.count("select count(*) from planner_tasks where account_id=?", owner));
    } finally {
      executor.shutdownNow();
      assertTrue(executor.awaitTermination(10, TimeUnit.SECONDS));
    }
  }

  @Test
  void fingerprintCanonicalizesNestedMapKeysButPreservesMeaningfulListOrder() {
    var first = new LinkedHashMap<String, Object>();
    first.put("z", Map.of("b", 2, "a", 1));
    first.put("a", List.of(Map.of("q", 4, "p", 3), "next"));
    var nested = new LinkedHashMap<String, Object>();
    nested.put("a", 1);
    nested.put("b", 2);
    var equivalent = new LinkedHashMap<String, Object>();
    equivalent.put("a", List.of(Map.of("p", 3, "q", 4), "next"));
    equivalent.put("z", nested);
    assertEquals(planner.fingerprintValue(first), planner.fingerprintValue(equivalent));
    equivalent.put("a", List.of("next", Map.of("p", 3, "q", 4)));
    assertNotEquals(planner.fingerprintValue(first), planner.fingerprintValue(equivalent));
  }

  @Test
  void earlierEditionCompletedTaskDoesNotSatisfyACurrentCatchupPrerequisite() {
    planner.preferences(auth(owner), configuration());
    String parent = fixture(20, List.of()), child = fixture(20, List.of(parent));
    var original =
        create(owner, Map.of("contentId", parent, "minutes", 20, "scheduledDate", "2026-11-04"));
    String id = taskFor(maps(original.get("tasks")), parent).get("id").toString();
    planner.edit(auth(owner), id, Map.of("status", "COMPLETED"));
    var updated = new LinkedHashMap<>(content.raw(parent));
    updated.put("version", 2);
    content.insert(updated, "PUBLISHED", 999);
    create(owner, Map.of("contentId", child, "minutes", 20, "scheduledDate", "2026-11-03"));
    var preview = planner.rebalancePreview(auth(owner), Map.of());
    assertEquals(0, maps(preview.get("moves")).size());
    assertEquals(
        "PREREQUISITE_UNSCHEDULED", maps(preview.get("unscheduled")).getFirst().get("reason"));
  }

  @Test
  void unavailableWorkIsRetainedWithoutBlockingOtherExplicitCatchupMoves() {
    planner.preferences(auth(owner), configuration());
    String id = fixture(20, List.of());
    create(
        owner,
        Map.of(
            "contentId",
            id,
            "minutes",
            20,
            "scheduledDate",
            "2026-11-03",
            "notes",
            "Retain historical note"));
    create(
        owner,
        Map.of("title", "Independent catchup", "minutes", 20, "scheduledDate", "2026-11-03"));
    db.update("update content_items set publication='ARCHIVED' where id=?", id);
    var preview = planner.rebalancePreview(auth(owner), Map.of());
    assertEquals(1, maps(preview.get("moves")).size());
    assertEquals("UNAVAILABLE_CONTENT", maps(preview.get("unscheduled")).getFirst().get("reason"));
    var result =
        planner.rebalance(
            auth(owner), Map.of("previewFingerprint", preview.get("previewFingerprint")));
    assertEquals(2, maps(result.get("tasks")).size());
    assertEquals("Retain historical note", taskFor(maps(result.get("tasks")), id).get("notes"));
    assertEquals("2026-11-03", taskFor(maps(result.get("tasks")), id).get("scheduledDate"));
  }

  @Test
  void invalidDatesDurationsDaysAndSourcesNeverChangePrivatePlannerState() {
    for (var patch :
        List.of(
            Map.<String, Object>of("minutesPerDay", 1.5),
            Map.<String, Object>of("days", List.of(1, 1)),
            Map.<String, Object>of("targetDate", "2026-02-30"),
            Map.<String, Object>of(
                "weeklyAvailability", List.of(Map.of("day", 1, "minutes", 481))))) {
      var body = configuration("dsa-window-sum");
      body.putAll(patch);
      assertStatus(400, () -> planner.preview(auth(owner), body));
    }
    assertStatus(400, () -> planner.preview(auth(owner), configuration()));
    assertStatus(
        400, () -> planner.create(auth(owner), Map.of("title", "Too long", "minutes", 481)));
    assertStatus(
        400, () -> planner.create(auth(owner), Map.of("title", "Zero time", "minutes", 0)));
    assertStatus(400, () -> planner.override(auth(owner), "2026-11-03", Map.of("minutes", 0)));
    assertStatus(400, () -> planner.calendar(auth(owner), "2026-11-06", "2026-11-04"));
    assertEquals(0, db.count("select count(*) from planner_tasks where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from planner_preferences where account_id=?", owner));
  }

  @Test
  void overBudgetGenerationRejectsBeforeDeletingExistingAutomaticWork() {
    String previous = fixture(20, List.of());
    var existing = planner.generate(auth(owner), configuration(previous));
    String automaticId = taskFor(maps(existing.get("tasks")), previous).get("id").toString();
    db.jdbc.batchUpdate(
        "insert into"
            + " planner_tasks(id,account_id,custom_title,scheduled_date,minutes,status,manual,created_at,updated_at)"
            + " values(?,?,?,null,1,'PENDING',true,?,?)",
        new org.springframework.jdbc.core.BatchPreparedStatementSetter() {
          public int getBatchSize() {
            return 1999;
          }

          public void setValues(java.sql.PreparedStatement statement, int index)
              throws java.sql.SQLException {
            statement.setString(1, UUID.randomUUID().toString());
            statement.setString(2, owner);
            statement.setString(3, "Retained private task " + index);
            var now = OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
            statement.setObject(4, now);
            statement.setObject(5, now);
          }
        });
    var requested = configuration(fixture(20, List.of()), fixture(20, List.of()));
    assertStatus(429, () -> planner.preview(auth(owner), requested));
    assertStatus(429, () -> planner.generate(auth(owner), requested));
    assertEquals(2000, db.count("select count(*) from planner_tasks where account_id=?", owner));
    assertEquals(
        1,
        db.count(
            "select count(*) from planner_tasks where account_id=? and id=? and manual=false",
            owner,
            automaticId));
    assertEquals(
        1,
        num(
            db.one("select edit_version from planner_preferences where account_id=?", owner),
            "editVersion"));
  }

  String fixture(int minutes, List<String> prerequisites) {
    String id = "planner-fixture-" + UUID.randomUUID();
    var raw = new LinkedHashMap<>(content.raw("dsa-window-sum"));
    raw.put("id", id);
    raw.put("version", 1);
    raw.put("title", "Original planner fixture " + minutes);
    raw.put("minutes", minutes);
    raw.put("prerequisites", prerequisites);
    content.insert(raw, "PUBLISHED", 999);
    fixtures.add(id);
    return id;
  }

  Map<String, Object> create(String who, Map<String, Object> body) {
    return planner.create(auth(who), body);
  }

  Map<String, Object> taskWithTitle(Map<String, Object> snapshot, String title) {
    return maps(snapshot.get("tasks")).stream()
        .filter(t -> t.get("title").equals(title))
        .findFirst()
        .orElseThrow();
  }

  Map<String, Object> taskFor(List<Map<String, Object>> tasks, String id) {
    return tasks.stream().filter(t -> id.equals(t.get("contentId"))).findFirst().orElseThrow();
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Planner QA','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)",
        id,
        id + "@example.test",
        "not-a-login-password");
    return id;
  }

  void assertStatus(int status, org.junit.jupiter.api.function.Executable work) {
    assertEquals(status, assertThrows(ResponseStatusException.class, work).getStatusCode().value());
  }

  MockHttpServletRequestBuilder req(MockHttpServletRequestBuilder b) {
    return b.with(
        r -> {
          r.setRemoteAddr(ip);
          return r;
        });
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder b, String who) {
    return req(b).with(user(who).roles("LEARNER"));
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder b, String who, Object body) {
    return as(b, who)
        .with(csrf())
        .contentType(MediaType.APPLICATION_JSON)
        .content(db.stringify(body));
  }

  Map<String, Object> object(ResultActions result) throws Exception {
    return db.parse(result.andReturn().getResponse().getContentAsString());
  }

  int num(Map<String, Object> value, String field) {
    return ((Number) value.get(field)).intValue();
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> maps(Object value) {
    return (List<Map<String, Object>>) value;
  }
}
