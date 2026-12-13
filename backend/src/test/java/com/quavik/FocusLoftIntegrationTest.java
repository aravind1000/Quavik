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
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_FOCUS_TEST_URL:jdbc:h2:mem:quavik-focus-loft;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_FOCUS_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_FOCUS_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class FocusLoftIntegrationTest {
  @Autowired Db db;
  @Autowired FocusSessionService focus;
  @Autowired FocusLoftService loft;
  @Autowired PlanService plans;
  @Autowired PaymentAccessService access;
  @Autowired MockMvc mvc;
  @MockitoBean Clock clock;
  @MockitoBean PaymentProvider payments;
  @MockitoBean RazorpayProperties paymentSettings;
  Instant instant;
  String owner, other;

  @BeforeEach
  void setup() {
    instant = Instant.parse("2026-11-15T10:00:00Z");
    when(clock.instant()).thenAnswer(i -> instant);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(i -> Clock.fixed(instant, i.getArgument(0)));
    when(payments.mode()).thenReturn("TEST");
    when(paymentSettings.selectedMode()).thenReturn("TEST");
    when(payments.configured()).thenReturn(false);
    when(payments.unavailableReason()).thenReturn("Test credentials unavailable");
    owner = account();
    other = account();
  }

  String account() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Focus test','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "not-a-password",
        Db.now());
    return id;
  }

  void grant(String u, String product) {
    db.update(
        "insert into entitlements(account_id,product_id,active,updated_at) values(?,?,true,?)",
        u,
        product,
        Db.now());
  }

  UsernamePasswordAuthenticationToken auth(String u) {
    return new UsernamePasswordAuthenticationToken(
        u, null, List.of(new SimpleGrantedAuthority("ROLE_LEARNER")));
  }

  MockHttpServletRequestBuilder own(MockHttpServletRequestBuilder r, String u) {
    return r.with(user(u).roles("LEARNER"))
        .with(
            req -> {
              req.setRemoteAddr("focus-" + owner);
              return req;
            });
  }

  ResultActions body(MockHttpServletRequestBuilder r, String u, Object b) throws Exception {
    return mvc.perform(
        own(r, u).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(b)));
  }

  Map<String, Object> result(ResultActions a) throws Exception {
    return db.parse(a.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> start(String u, int minutes) {
    return focus.start(
        auth(u), new WorkspaceRequests.FocusStart("Focus fixture", minutes, null, Db.id(), null));
  }

  int n(Map<String, Object> m, String key) {
    return ((Number) m.get(key)).intValue();
  }

  @Test
  void publicPricesOwnerPlansAndLegacyCapabilitiesAreIndependent() throws Exception {
    mvc.perform(get("/api/plans"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.plans[0].priceMinor").value(0))
        .andExpect(jsonPath("$.plans[1].priceMinor").value(29900))
        .andExpect(jsonPath("$.plans[2].priceMinor").value(49900))
        .andExpect(jsonPath("$.plans[2].currency").value("INR"))
        .andExpect(jsonPath("$.paymentAvailable").value(false));
    mvc.perform(get("/api/plans/me")).andExpect(status().isUnauthorized());
    grant(owner, "incident-pack");
    grant(owner, "company-pass");
    assertEquals("free", plans.effective(owner));
    assertTrue(access.active(owner, "incident-pack"));
    assertTrue(access.active(owner, "company-pass"));
    assertEquals(3, n(plans.focus(owner), "maxStartsPerDay"));
    grant(other, "quavik-plus");
    assertEquals("quavik-plus", plans.effective(other));
    assertTrue(access.active(other, "incident-pack"));
    assertFalse(access.active(other, "company-pass"));
    assertNull(plans.mine(other).get("upgradeProductId"));
    grant(other, "quavik-max-upgrade");
    assertEquals("quavik-max", plans.effective(other));
    assertTrue(access.active(other, "company-pass"));
    db.update(
        "update entitlements set active=false where account_id=? and product_id='quavik-plus'",
        other);
    assertEquals("free", plans.effective(other));
    assertFalse(access.active(other, "company-pass"));
  }

  @Test
  void eachPlanEnforcesItsRealDurationAndStartLimitAndCancelledStartsCount() throws Exception {
    for (var fixture :
        List.of(
            new Object[] {owner, null, 3, 50},
            new Object[] {other, "quavik-plus", 12, 90},
            new Object[] {account(), "quavik-max", 24, 120})) {
      String u = (String) fixture[0];
      if (fixture[1] != null) grant(u, (String) fixture[1]);
      int count = (int) fixture[2], max = (int) fixture[3];
      if (max < 120)
        assertEquals(
            400,
            assertThrows(ResponseStatusException.class, () -> start(u, max + 1))
                .getStatusCode()
                .value());
      for (int i = 0; i < count; i++) {
        var s = start(u, max);
        assertEquals(max, n(s, "maxMinutesAtStart"));
        focus.action(auth(u), s.get("id").toString(), "cancel");
      }
      assertEquals(
          409,
          assertThrows(ResponseStatusException.class, () -> start(u, 5)).getStatusCode().value());
      assertEquals(count, loft.startsToday(u));
      assertEquals(0, focus.focusSecondsToday(u));
    }
  }

  @Test
  void startRetriesArePayloadBoundAndAccountLockSerializesCompetingTabs() throws Exception {
    String request = Db.id();
    var b = new WorkspaceRequests.FocusStart("Retry", 25, null, request, null);
    var first = focus.start(auth(owner), b);
    assertEquals(request, first.get("clientRequestId"));
    assertFalse(first.containsKey("requestHash"));
    assertFalse(first.containsKey("accountId"));
    assertEquals(first, focus.start(auth(owner), b));
    assertEquals(
        409,
        assertThrows(
                ResponseStatusException.class,
                () ->
                    focus.start(
                        auth(owner),
                        new WorkspaceRequests.FocusStart("Different", 25, null, request, null)))
            .getStatusCode()
            .value());
    focus.action(auth(owner), first.get("id").toString(), "cancel");
    assertEquals(first.get("id"), focus.start(auth(owner), b).get("id"));
    assertEquals(1, loft.startsToday(owner));
    var latch = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var jobs = new ArrayList<Future<Boolean>>();
      for (int i = 0; i < 2; i++)
        jobs.add(
            pool.submit(
                () -> {
                  latch.await();
                  try {
                    start(other, 5);
                    return true;
                  } catch (ResponseStatusException e) {
                    assertEquals(409, e.getStatusCode().value());
                    return false;
                  }
                }));
      latch.countDown();
      int count = 0;
      for (var job : jobs) if (job.get(10, TimeUnit.SECONDS)) count++;
      assertEquals(1, count);
    }
  }

  @Test
  void pauseAndDowngradePreserveCapturedDurationAndReflectionUsesCas() throws Exception {
    grant(owner, "quavik-max");
    var s = start(owner, 120);
    String id = s.get("id").toString();
    instant = instant.plusSeconds(90);
    focus.action(auth(owner), id, "pause");
    db.update("update entitlements set active=false where account_id=?", owner);
    instant = instant.plusSeconds(600);
    assertEquals(90, n(focus.get(auth(owner), id), "elapsedSeconds"));
    assertEquals(120, n(focus.get(auth(owner), id), "maxMinutesAtStart"));
    focus.action(auth(owner), id, "resume");
    instant = instant.plusSeconds(30);
    var done =
        focus.action(
            auth(owner),
            id,
            "complete",
            Map.of("outcome", "PARTIAL", "reflection", "Need another boundary check"));
    assertEquals(120, n(done, "creditedSeconds"));
    assertEquals("PARTIAL", done.get("outcome"));
    assertEquals(
        done,
        focus.action(
            auth(owner),
            id,
            "complete",
            Map.of("outcome", "PARTIAL", "reflection", "Need another boundary check")));
    int v = n(done, "editVersion");
    var updated =
        loft.reflection(
            owner,
            id,
            Map.of(
                "expectedVersion",
                v,
                "outcome",
                "ACHIEVED",
                "reflection",
                "Reviewed the boundary"));
    assertEquals(v + 1, n(updated, "editVersion"));
    assertEquals(
        409,
        assertThrows(
                ResponseStatusException.class,
                () ->
                    loft.reflection(owner, id, Map.of("expectedVersion", v, "outcome", "BLOCKED")))
            .getStatusCode()
            .value());
    mvc.perform(own(get("/api/workspace/focus-sessions/" + id), other))
        .andExpect(status().isNotFound());
    body(
            put("/api/workspace/focus-sessions/" + id + "/reflection"),
            other,
            Map.of("expectedVersion", v, "reflection", "forged"))
        .andExpect(status().isNotFound());
    assertEquals(0, db.count("select count(*) from progress where account_id=?", owner));
  }

  @Test
  void preferencesArePrivateVersionedStrictAndDoNotEraseDowngradedValues() throws Exception {
    grant(owner, "quavik-max");
    assertEquals(0, n(loft.preferences(owner), "version"));
    var input =
        Map.<String, Object>of(
            "expectedVersion",
            0,
            "dailyGoalMinutes",
            120,
            "defaultMinutes",
            110,
            "breakMinutes",
            10);
    var saved = loft.preferences(owner, input);
    assertEquals(1, n(saved, "version"));
    assertEquals(25, n(loft.preferences(other), "defaultMinutes"));
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> loft.preferences(owner, input))
            .getStatusCode()
            .value());
    db.update("update entitlements set active=false where account_id=?", owner);
    var free = loft.preferences(owner);
    assertEquals(50, n(free, "defaultMinutes"));
    assertEquals(110, n(free, "storedDefaultMinutes"));
    grant(owner, "quavik-plus");
    assertEquals(90, n(loft.preferences(owner), "defaultMinutes"));
    for (Object invalid : List.of(1.5, "1", 2147483648L, -1)) {
      var b = new LinkedHashMap<>(input);
      b.put("expectedVersion", invalid);
      body(put("/api/workspace/focus-preferences"), owner, b).andExpect(status().isBadRequest());
    }
    mvc.perform(
            own(put("/api/workspace/focus-preferences"), owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(input)))
        .andExpect(status().isForbidden());
    assertEquals(1, n(loft.preferences(owner), "version"));
  }

  @Test
  void historySummaryAndCsvKeepActualRecordedValuesAndPrivateOwnerBoundaries() throws Exception {
    grant(owner, "quavik-plus");
    var s =
        focus.start(
            auth(owner),
            new WorkspaceRequests.FocusStart("=private, \"label\"", 5, null, Db.id(), null));
    String id = s.get("id").toString();
    instant = instant.plusSeconds(120);
    focus.action(
        auth(owner), id, "complete", Map.of("outcome", "ACHIEVED", "reflection", "line1\nline2"));
    var active = start(owner, 5);
    var history = loft.history(owner, null, null, "COMPLETED", "private", 0, 1);
    assertEquals(1, n(history, "total"));
    assertEquals(active.get("id"), ((Map<?, ?>) history.get("active")).get("id"));
    assertEquals(1, ((List<?>) history.get("items")).size());
    assertEquals(0, n(loft.history(other, null, null, "ALL", "", 0, 20), "total"));
    var summary = loft.summary(owner, 7);
    assertEquals(120, n(summary, "totalCreditedSeconds"));
    assertEquals(1, n(summary, "completedSessions"));
    assertEquals(2, n(summary, "startedSessions"));
    assertEquals(7, ((List<?>) summary.get("byDay")).size());
    assertEquals(0, n(summary, "goalDays"));
    assertEquals(
        403,
        assertThrows(ResponseStatusException.class, () -> loft.summary(owner, 90))
            .getStatusCode()
            .value());
    String csv = loft.csv(owner, null, null);
    assertTrue(csv.contains("\"'=private, \"\"label\"\"\""));
    assertTrue(csv.contains("\"line1\nline2\""));
    assertFalse(csv.contains(other));
    assertEquals(
        403,
        assertThrows(ResponseStatusException.class, () -> loft.csv(other, null, null))
            .getStatusCode()
            .value());
    assertEquals(
        400,
        assertThrows(
                ResponseStatusException.class,
                () -> loft.history(owner, "2025-01-01", null, "ALL", "", 0, 20))
            .getStatusCode()
            .value());
    var exported = result(mvc.perform(own(get("/api/export"), owner)).andExpect(status().isOk()));
    assertEquals(2, ((List<?>) exported.get("focusSessions")).size());
    assertTrue(exported.containsKey("focusPreferences"));
    assertTrue(exported.containsKey("focusRoutines"));
  }

  @Test
  void maxRoutinesAreBoundedPrivateCasAndSnapshottedForRestoration() throws Exception {
    var spec =
        Map.<String, Object>of(
            "name",
            "Deep work",
            "plannedMinutes",
            100,
            "breakMinutes",
            10,
            "notes",
            "Local recovery reminder");
    assertEquals(
        403,
        assertThrows(ResponseStatusException.class, () -> loft.routine(owner, null, spec))
            .getStatusCode()
            .value());
    grant(owner, "quavik-max");
    var r = loft.routine(owner, null, spec);
    String id = r.get("id").toString();
    for (int i = 1; i < 6; i++) loft.routine(owner, null, spec);
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> loft.routine(owner, null, spec))
            .getStatusCode()
            .value());
    assertEquals(0, ((List<?>) loft.routines(other).get("items")).size());
    var edit = new LinkedHashMap<>(spec);
    edit.put("expectedVersion", 0);
    edit.put("name", "Updated routine");
    var saved = loft.routine(owner, id, edit);
    assertEquals(1, n(saved, "editVersion"));
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> loft.routine(owner, id, edit))
            .getStatusCode()
            .value());
    var s =
        focus.start(
            auth(owner), new WorkspaceRequests.FocusStart("Routine timer", 100, null, Db.id(), id));
    assertEquals(10, n(s, "breakMinutes"));
    assertEquals("Updated routine", s.get("routineName"));
    db.update("update entitlements set active=false where account_id=?", owner);
    assertEquals(6, ((List<?>) loft.routines(owner).get("items")).size());
    loft.deleteRoutine(owner, id, 1);
    var restored = focus.get(auth(owner), s.get("id").toString());
    assertNull(restored.get("routineId"));
    assertEquals("Updated routine", restored.get("routineName"));
    assertEquals(10, n(restored, "breakMinutes"));
  }

  @Test
  void localDayUsesRealTimezoneBoundariesAndFrozenHistorySurvivesTimezoneChanges()
      throws Exception {
    instant = Instant.parse("2026-11-01T05:30:00Z");
    db.update("update accounts set timezone='America/New_York' where id=?", owner);
    for (int i = 0; i < 3; i++) {
      var s = start(owner, 5);
      focus.action(auth(owner), s.get("id").toString(), "cancel");
    }
    instant = Instant.parse("2026-11-01T06:30:00Z");
    assertEquals(3, loft.startsToday(owner));
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> start(owner, 5)).getStatusCode().value());
    instant = Instant.parse("2026-11-02T05:01:00Z");
    assertEquals(0, loft.startsToday(owner));
    var s = start(owner, 5);
    db.update("update accounts set timezone='Pacific/Kiritimati' where id=?", owner);
    instant = instant.plusSeconds(20);
    var done = focus.action(auth(owner), s.get("id").toString(), "complete");
    assertEquals("America/New_York", done.get("timezone"));
    assertEquals("2026-11-02", done.get("studyDate"));
    assertEquals(20, n(done, "creditedSeconds"));
  }

  @Test
  void aggregateEightHourCeilingCannotBeBypassedByNewPlanOrReflections() throws Exception {
    grant(owner, "quavik-max");
    for (int i = 0; i < 4; i++)
      db.update(
          "insert into"
              + " focus_sessions(id,account_id,label,planned_minutes,status,measured_seconds,credited_seconds,timezone,study_date,started_at,finished_at,updated_at)"
              + " values(?,?,'Recorded fixture',120,'COMPLETED',7200,7200,'UTC',?,?,?,?)",
          Db.id(),
          owner,
          LocalDate.ofInstant(instant, ZoneOffset.UTC),
          instant.minusSeconds(7200).atOffset(ZoneOffset.UTC),
          instant.atOffset(ZoneOffset.UTC),
          instant.atOffset(ZoneOffset.UTC));
    assertEquals(28800, focus.focusSecondsToday(owner));
    assertEquals(
        409,
        assertThrows(ResponseStatusException.class, () -> start(owner, 5)).getStatusCode().value());
    assertEquals(28800, n(loft.summary(owner, 7), "totalCreditedSeconds"));
  }
}
