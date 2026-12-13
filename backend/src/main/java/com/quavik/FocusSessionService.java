package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FocusSessionService {
  public static final int DAY_LIMIT_SECONDS = 8 * 60 * 60;
  private static final int MAX_MEASURED_SECONDS = 6 * 60 * 60;
  private final Db db;
  private final ContentService content;
  private final Clock clock;
  private final PlanService plans;
  private final FocusLoftService loft;

  public FocusSessionService(
      Db db, ContentService content, Clock clock, PlanService plans, FocusLoftService loft) {
    this.db = db;
    this.content = content;
    this.clock = clock;
    this.plans = plans;
    this.loft = loft;
  }

  private OffsetDateTime instant() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  private ZoneId zone(String owner) {
    return ZoneId.of(
        db.one("select timezone from accounts where id=?", owner).get("timezone").toString());
  }

  private void lockOwner(String owner) {
    db.one("select id from accounts where id=? for update", owner);
  }

  private Map<String, Object> owned(String owner, String id, boolean lock) {
    return db.one(
        "select * from focus_sessions where id=? and account_id=?" + (lock ? " for update" : ""),
        id,
        owner);
  }

  private int credited(String owner, LocalDate date) {
    return loft.credited(owner, date, zone(owner));
  }

  public int focusSecondsToday(String owner) {
    return credited(owner, LocalDate.now(clock.withZone(zone(owner))));
  }

  private boolean active(Map<String, Object> row) {
    return Set.of("RUNNING", "PAUSED").contains(row.get("status"));
  }

  private boolean expired(Map<String, Object> row) {
    return active(row)
        && Duration.between(Instant.parse(row.get("startedAt").toString()), clock.instant())
                .compareTo(Duration.ofHours(24))
            > 0;
  }

  private int elapsed(Map<String, Object> row) {
    return loft.elapsed(row);
  }

  private Map<String, Object> view(Map<String, Object> row) {
    return loft.view(row);
  }

  public Map<String, Object> get(Authentication auth, String id) {
    return view(owned(user(auth), id, false));
  }

  public Map<String, Object> sessions(Authentication auth) {
    return sessions(auth, null, null, "ALL", "", 0, 20);
  }

  public Map<String, Object> sessions(
      Authentication auth, String from, String to, String status, String q, int page, int size) {
    return loft.history(user(auth), from, to, status, q, page, size);
  }

  @Transactional
  public Map<String, Object> start(Authentication auth, WorkspaceRequests.FocusStart body) {
    String owner = user(auth);
    lockOwner(owner);
    String linked =
        body.contentId() == null || body.contentId().isBlank() ? null : body.contentId().strip();
    String label =
        body.label() == null || body.label().isBlank()
            ? "Focus practice"
            : FocusLoftService.text(body.label(), 120);
    String request = body.clientRequestId();
    if (request != null) BillingController.uuid(request);
    String routineId = body.routineId();
    if (routineId != null) BillingController.uuid(routineId);
    String hash =
        Db.hash(
            db.stringify(
                List.of(
                    label,
                    body.plannedMinutes(),
                    Objects.toString(linked, ""),
                    Objects.toString(routineId, ""))));
    if (request != null) {
      var prior =
          db.rows(
              "select * from focus_sessions where account_id=? and client_request_id=?",
              owner,
              request);
      if (!prior.isEmpty()) {
        if (!hash.equals(prior.getFirst().get("requestHash")))
          throw error(409, "This request ID belongs to a different focus session request");
        return view(prior.getFirst());
      }
    }
    var caps = plans.focus(owner);
    int maximum = ((Number) caps.get("maxMinutes")).intValue(),
        starts = ((Number) caps.get("maxStartsPerDay")).intValue();
    if (body.plannedMinutes() == null
        || body.plannedMinutes() < 5
        || body.plannedMinutes() > maximum)
      throw error(400, "The selected plan allows focus sessions from 5 to " + maximum + " minutes");
    if (db.count("select count(*) from focus_sessions where active_account_id=?", owner) > 0)
      throw error(409, "Pause, complete or cancel the existing focus session first");
    ZoneId zone = zone(owner);
    LocalDate date = LocalDate.now(clock.withZone(zone));
    if (loft.startsToday(owner) >= starts)
      throw error(409, "Your plan's daily focus start limit has been reached");
    int remaining = DAY_LIMIT_SECONDS - credited(owner, date);
    if (body.plannedMinutes() * 60 > remaining)
      throw error(409, "The planned session exceeds the remaining daily focus allowance");
    if (linked != null) {
      var item = content.publishedRaw(linked);
      if (!item.get("publication").equals("PUBLISHED"))
        throw error(404, "Published content not found");
      if (item.get("access").equals("PACK") && !content.pack(auth))
        throw error(403, "This content requires pack access");
    }
    String id = id(), routineName = "";
    int breakMinutes = ((Number) loft.preferences(owner).get("breakMinutes")).intValue();
    if (routineId != null) {
      var routine = loft.routineForStart(owner, routineId);
      if (body.plannedMinutes() != ((Number) routine.get("plannedMinutes")).intValue())
        throw error(409, "The routine duration changed; review it before starting");
      routineName = routine.get("name").toString();
      breakMinutes = ((Number) routine.get("breakMinutes")).intValue();
    }
    db.update(
        "insert into"
            + " focus_sessions(id,account_id,active_account_id,label,content_id,planned_minutes,status,measured_seconds,credited_seconds,timezone,study_date,started_at,running_since,updated_at,limit_plan_id,max_minutes_at_start,starts_per_day_at_start,client_request_id,request_hash,break_minutes,routine_id,routine_name)"
            + " values(?,?,?,?,?,?,'RUNNING',0,0,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        owner,
        owner,
        label,
        linked,
        body.plannedMinutes(),
        zone.toString(),
        date,
        instant(),
        instant(),
        instant(),
        caps.get("planId"),
        maximum,
        starts,
        request,
        hash,
        breakMinutes,
        routineId,
        routineName);
    return get(auth, id);
  }

  @Transactional
  public Map<String, Object> action(Authentication auth, String id, String action) {
    return action(auth, id, action, null);
  }

  @Transactional
  public Map<String, Object> action(
      Authentication auth, String id, String action, Map<String, Object> body) {
    if (body != null) InterviewCreditService.only(body, Set.of("outcome", "reflection"));
    String outcome = FocusLoftService.outcome(body == null ? null : body.get("outcome")),
        reflection = FocusLoftService.text(body == null ? null : body.get("reflection"), 2000);
    String owner = user(auth);
    lockOwner(owner);
    var row = owned(owner, id, true);
    String status = row.get("status").toString();
    String target =
        switch (action) {
          case "pause" -> "PAUSED";
          case "resume" -> "RUNNING";
          case "complete" -> "COMPLETED";
          case "cancel" -> "CANCELLED";
          default -> throw error(400, "Unsupported focus action");
        };
    if (status.equals(target)) {
      if (action.equals("complete")
          && body != null
          && (!outcome.equals(row.get("outcome")) || !reflection.equals(row.get("reflection"))))
        throw error(409, "Session already completed; update its reflection explicitly");
      return view(row);
    }
    if (!active(row)) throw error(409, "This focus session is already finished");
    if (expired(row) && !action.equals("cancel"))
      throw error(409, "This focus session expired after 24 hours. Cancel it and start another.");
    int measured = elapsed(row);
    if (action.equals("pause")) {
      db.update(
          "update focus_sessions set"
              + " status='PAUSED',measured_seconds=?,running_since=null,paused_at=?,updated_at=?,edit_version=edit_version+1"
              + " where id=? and account_id=?",
          measured,
          instant(),
          instant(),
          id,
          owner);
    } else if (action.equals("resume")) {
      db.update(
          "update focus_sessions set"
              + " status='RUNNING',running_since=?,paused_at=null,updated_at=?,edit_version=edit_version+1"
              + " where id=? and account_id=?",
          instant(),
          instant(),
          id,
          owner);
    } else {
      int credited = 0;
      if (action.equals("complete")) {
        if (measured < 1)
          throw error(
              400,
              "At least one second of active time must elapse before completing a focus session");
        int remaining =
            Math.max(
                0,
                DAY_LIMIT_SECONDS
                    - loft.credited(
                        owner,
                        LocalDate.parse(row.get("studyDate").toString()),
                        ZoneId.of(row.get("timezone").toString())));
        credited =
            Math.min(
                measured,
                Math.min(((Number) row.get("plannedMinutes")).intValue() * 60, remaining));
        if (credited == 0) throw error(409, "The daily focus allowance has already been reached");
      }
      db.update(
          "update focus_sessions set"
              + " status=?,active_account_id=null,measured_seconds=?,credited_seconds=?,running_since=null,finished_at=?,updated_at=?,outcome=?,reflection=?,edit_version=edit_version+1"
              + " where id=? and account_id=?",
          target,
          measured,
          credited,
          instant(),
          instant(),
          outcome,
          reflection,
          id,
          owner);
    }
    return get(auth, id);
  }
}
