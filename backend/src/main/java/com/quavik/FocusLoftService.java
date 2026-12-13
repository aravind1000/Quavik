package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FocusLoftService {
  private final Db db;
  private final PlanService plans;
  private final Clock clock;

  public FocusLoftService(Db db, PlanService plans, Clock clock) {
    this.db = db;
    this.plans = plans;
    this.clock = clock;
  }

  OffsetDateTime now() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  ZoneId zone(String owner) {
    return ZoneId.of(
        db.one("select timezone from accounts where id=?", owner).get("timezone").toString());
  }

  LocalDate today(String owner) {
    return LocalDate.now(clock.withZone(zone(owner)));
  }

  int cap(Map<String, Object> caps, String key) {
    return ((Number) caps.get(key)).intValue();
  }

  void lock(String owner) {
    db.one("select id from accounts where id=? for update", owner);
  }

  public int elapsed(Map<String, Object> r) {
    long value = ((Number) r.get("measuredSeconds")).longValue();
    if ("RUNNING".equals(r.get("status")))
      value +=
          Math.max(
              0,
              Duration.between(Instant.parse(r.get("runningSince").toString()), clock.instant())
                  .getSeconds());
    return (int) Math.min(21600, value);
  }

  public Map<String, Object> view(Map<String, Object> r) {
    var out = new LinkedHashMap<>(r);
    out.remove("accountId");
    out.remove("activeAccountId");
    out.remove("requestHash");
    out.put("contentHref", null);
    out.put("contentKind", null);
    if (r.get("contentId") != null) {
      var linked =
          db.rows(
              "select v.kind,v.access from content_items i join content_versions v on"
                  + " v.content_id=i.id and v.version=i.current_version where i.id=? and"
                  + " i.publication='PUBLISHED' and v.kind<>'LESSON'",
              r.get("contentId"));
      if (!linked.isEmpty()
          && (!"PACK".equals(linked.getFirst().get("access"))
              || plans.incidentAccess(r.get("accountId").toString()))) {
        String kind = linked.getFirst().get("kind").toString();
        out.put("contentKind", kind);
        out.put(
            "contentHref", ("INCIDENT".equals(kind) ? "/labs/" : "/content/") + r.get("contentId"));
      }
    }
    out.put("elapsedSeconds", elapsed(r));
    out.put(
        "expired",
        Set.of("RUNNING", "PAUSED").contains(r.get("status"))
            && Duration.between(Instant.parse(r.get("startedAt").toString()), clock.instant())
                    .compareTo(Duration.ofHours(24))
                > 0);
    out.put("provenance", "RECORDED_TIMER");
    out.put(
        "notice",
        "Server-recorded elapsed time; completion and reflections do not verify attention, mastery"
            + " or passed tests.");
    return out;
  }

  public Map<String, Object> preferences(String owner) {
    var rows =
        db.rows(
            "select version,daily_goal_minutes,default_minutes,break_minutes,updated_at from"
                + " focus_preferences where account_id=?",
            owner);
    var out = new LinkedHashMap<String, Object>();
    if (rows.isEmpty()) {
      out.put("version", 0);
      out.put("dailyGoalMinutes", 60);
      out.put("defaultMinutes", 25);
      out.put("breakMinutes", 5);
      out.put("updatedAt", null);
    } else out.putAll(rows.getFirst());
    int saved = ((Number) out.get("defaultMinutes")).intValue();
    out.put("storedDefaultMinutes", saved);
    out.put("defaultMinutes", Math.min(saved, cap(plans.focus(owner), "maxMinutes")));
    return out;
  }

  @Transactional
  public Map<String, Object> preferences(String owner, Map<String, Object> b) {
    InterviewCreditService.only(
        b, Set.of("expectedVersion", "dailyGoalMinutes", "defaultMinutes", "breakMinutes"));
    lock(owner);
    var rows = db.rows("select * from focus_preferences where account_id=? for update", owner);
    int version = rows.isEmpty() ? 0 : ((Number) rows.getFirst().get("version")).intValue();
    if (InterviewCreditService.number(b, "expectedVersion", 0, Integer.MAX_VALUE) != version)
      throw error(409, "Focus preferences changed; reload before saving");
    int goal = InterviewCreditService.number(b, "dailyGoalMinutes", 5, 480),
        duration =
            InterviewCreditService.number(
                b, "defaultMinutes", 5, cap(plans.focus(owner), "maxMinutes")),
        rest = InterviewCreditService.number(b, "breakMinutes", 1, 30);
    if (rows.isEmpty())
      db.update(
          "insert into"
              + " focus_preferences(account_id,version,daily_goal_minutes,default_minutes,break_minutes,updated_at)"
              + " values(?,1,?,?,?,?)",
          owner,
          goal,
          duration,
          rest,
          now());
    else
      db.update(
          "update focus_preferences set"
              + " version=version+1,daily_goal_minutes=?,default_minutes=?,break_minutes=?,updated_at=?"
              + " where account_id=?",
          goal,
          duration,
          rest,
          now(),
          owner);
    return preferences(owner);
  }

  private LocalDate[] range(String owner, String from, String to) {
    LocalDate end = today(owner), start = end.minusDays(cap(plans.focus(owner), "historyDays") - 1);
    try {
      LocalDate f = from == null || from.isBlank() ? start : LocalDate.parse(from),
          t = to == null || to.isBlank() ? end : LocalDate.parse(to);
      if (f.isBefore(start) || t.isAfter(end) || f.isAfter(t))
        throw error(400, "Choose dates inside your plan's available history window");
      return new LocalDate[] {f, t};
    } catch (java.time.format.DateTimeParseException e) {
      throw error(400, "Use YYYY-MM-DD dates");
    }
  }

  public int startsToday(String owner) {
    var date = today(owner);
    var z = zone(owner);
    return db.count(
        "select count(*) from focus_sessions where account_id=? and started_at>=? and started_at<?",
        owner,
        date.atStartOfDay(z).toOffsetDateTime(),
        date.plusDays(1).atStartOfDay(z).toOffsetDateTime());
  }

  public int credited(String owner, LocalDate date, ZoneId z) {
    return ((Number)
            db.one(
                    "select coalesce(sum(credited_seconds),0) as seconds from focus_sessions where"
                        + " account_id=? and started_at>=? and started_at<? and status='COMPLETED'",
                    owner,
                    date.atStartOfDay(z).toOffsetDateTime(),
                    date.plusDays(1).atStartOfDay(z).toOffsetDateTime())
                .get("seconds"))
        .intValue();
  }

  public Map<String, Object> history(
      String owner, String from, String to, String status, String q, int page, int size) {
    if (page < 0 || page > 10000 || size < 1 || size > 50)
      throw error(400, "Invalid focus history pagination");
    if (status == null) status = "ALL";
    if (!Set.of("ALL", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED").contains(status))
      throw error(400, "Invalid focus status");
    if (q == null) q = "";
    if (q.length() > 100) throw error(400, "Search is too long");
    var dates = range(owner, from, to);
    String where = " account_id=? and study_date>=? and study_date<=?";
    var args = new ArrayList<Object>(List.of(owner, dates[0], dates[1]));
    if (!status.equals("ALL")) {
      where += " and status=?";
      args.add(status);
    }
    if (!q.isBlank()) {
      where += " and lower(label) like ? escape '!'";
      args.add(
          "%"
              + q.toLowerCase(Locale.ROOT).replace("!", "!!").replace("%", "!%").replace("_", "!_")
              + "%");
    }
    var count = db.count("select count(*) from focus_sessions where" + where, args.toArray());
    var query = new ArrayList<>(args);
    query.add(size);
    query.add(page * size);
    var items =
        db
            .rows(
                "select * from focus_sessions where"
                    + where
                    + " order by started_at desc,id limit ? offset ?",
                query.toArray())
            .stream()
            .map(this::view)
            .toList();
    var active =
        db.rows(
            "select * from focus_sessions where account_id=? and active_account_id=?",
            owner,
            owner);
    var caps = plans.focus(owner);
    int starts = startsToday(owner);
    var out = new LinkedHashMap<String, Object>();
    out.put("items", items);
    out.put("total", count);
    out.put("page", page);
    out.put("size", size);
    out.put("from", dates[0].toString());
    out.put("to", dates[1].toString());
    out.put("active", active.isEmpty() ? null : view(active.getFirst()));
    out.put("todaySeconds", credited(owner, today(owner), zone(owner)));
    out.put("dayLimitSeconds", 28800);
    out.put("timezone", zone(owner).toString());
    out.put("localDate", today(owner).toString());
    out.put("capabilities", caps);
    out.put(
        "usage",
        Map.of(
            "startsToday",
            starts,
            "remainingStarts",
            Math.max(0, cap(caps, "maxStartsPerDay") - starts)));
    out.put("preferences", preferences(owner));
    return out;
  }

  public Map<String, Object> summary(String owner, int days) {
    if (!Set.of(7, 30, 90).contains(days)) throw error(400, "Choose 7, 30 or 90 days");
    if (days > cap(plans.focus(owner), "historyDays"))
      throw error(403, "This history range requires a different plan");
    LocalDate end = today(owner), start = end.minusDays(days - 1);
    var rows =
        db.rows(
            "select study_date,count(*) as starts,sum(case when status='COMPLETED' then 1 else 0"
                + " end) as completed,coalesce(sum(credited_seconds),0) as seconds from"
                + " focus_sessions where account_id=? and study_date>=? and study_date<=? group by"
                + " study_date",
            owner,
            start,
            end);
    var indexed = new HashMap<String, Map<String, Object>>();
    rows.forEach(r -> indexed.put(r.get("studyDate").toString(), r));
    var byDay = new ArrayList<Map<String, Object>>();
    int seconds = 0,
        completed = 0,
        starts = 0,
        goals = 0,
        goal = ((Number) preferences(owner).get("dailyGoalMinutes")).intValue();
    for (LocalDate d = start; !d.isAfter(end); d = d.plusDays(1)) {
      var row = indexed.get(d.toString());
      int s = row == null ? 0 : ((Number) row.get("seconds")).intValue(),
          c = row == null ? 0 : ((Number) row.get("completed")).intValue(),
          n = row == null ? 0 : ((Number) row.get("starts")).intValue();
      seconds += s;
      completed += c;
      starts += n;
      if (s >= goal * 60) goals++;
      byDay.add(
          Map.of("date", d.toString(), "creditedSeconds", s, "completedSessions", c, "starts", n));
    }
    var out = new LinkedHashMap<String, Object>();
    out.put("days", days);
    out.put("from", start.toString());
    out.put("to", end.toString());
    out.put("timezone", zone(owner).toString());
    out.put("localDate", end.toString());
    out.put("totalCreditedSeconds", seconds);
    out.put("completedSessions", completed);
    out.put("startedSessions", starts);
    out.put("goalDays", goals);
    out.put("dailyGoalMinutes", goal);
    out.put("byDay", byDay);
    out.put("provenance", "RECORDED_TIMER");
    out.put(
        "notice",
        "History uses each session's study date fixed at start. Current goal is applied to this"
            + " summary; no mastery is inferred.");
    return out;
  }

  @Transactional
  public Map<String, Object> reflection(String owner, String id, Map<String, Object> b) {
    InterviewCreditService.only(b, Set.of("expectedVersion", "outcome", "reflection"));
    lock(owner);
    var r =
        db.one("select * from focus_sessions where id=? and account_id=? for update", id, owner);
    if (Set.of("RUNNING", "PAUSED").contains(r.get("status")))
      throw error(409, "Finish or cancel this session before reflecting");
    if (InterviewCreditService.number(b, "expectedVersion", 0, Integer.MAX_VALUE)
        != ((Number) r.get("editVersion")).intValue())
      throw error(409, "This reflection changed; reload before saving");
    String outcome = outcome(b.get("outcome")), text = text(b.get("reflection"), 2000);
    db.update(
        "update focus_sessions set outcome=?,reflection=?,edit_version=edit_version+1,updated_at=?"
            + " where id=? and account_id=?",
        outcome,
        text,
        now(),
        id,
        owner);
    return view(db.one("select * from focus_sessions where id=? and account_id=?", id, owner));
  }

  static String outcome(Object value) {
    String out = value == null ? "NOT_RECORDED" : value.toString();
    if (!Set.of("ACHIEVED", "PARTIAL", "BLOCKED", "NOT_RECORDED").contains(out))
      throw error(400, "Invalid focus outcome");
    return out;
  }

  static String text(Object value, int max) {
    if (value == null) return "";
    if (!(value instanceof String s)
        || s.length() > max
        || s.chars().anyMatch(c -> (c < 32 && c != '\n' && c != '\t' && c != '\r') || c == 127))
      throw error(400, "Invalid focus text");
    return s.strip();
  }

  public Map<String, Object> routines(String owner) {
    return Map.of(
        "items",
        db.rows(
            "select id,name,planned_minutes,break_minutes,notes,edit_version,created_at,updated_at"
                + " from focus_routines where account_id=? order by created_at,id",
            owner),
        "maxRoutines",
        6);
  }

  Map<String, Object> routineForStart(String owner, String id) {
    if (!Boolean.TRUE.equals(plans.focus(owner).get("routinesAllowed")))
      throw error(403, "Custom routines require Quavik Max");
    return db.one("select * from focus_routines where id=? and account_id=?", id, owner);
  }

  @Transactional
  public Map<String, Object> routine(String owner, String id, Map<String, Object> b) {
    InterviewCreditService.only(
        b,
        id == null
            ? Set.of("name", "plannedMinutes", "breakMinutes", "notes")
            : Set.of("name", "plannedMinutes", "breakMinutes", "notes", "expectedVersion"));
    lock(owner);
    if (!Boolean.TRUE.equals(plans.focus(owner).get("routinesAllowed")))
      throw error(403, "Custom routines require Quavik Max");
    String name = text(b.get("name"), 80), notes = text(b.get("notes"), 1000);
    if (name.isBlank()) throw error(400, "A routine name is required");
    int duration = InterviewCreditService.number(b, "plannedMinutes", 5, 120),
        rest = InterviewCreditService.number(b, "breakMinutes", 1, 30);
    if (id == null) {
      if (db.count("select count(*) from focus_routines where account_id=?", owner) >= 6)
        throw error(409, "A maximum of six routines can be saved");
      id = Db.id();
      db.update(
          "insert into"
              + " focus_routines(id,account_id,name,planned_minutes,break_minutes,notes,created_at,updated_at)"
              + " values(?,?,?,?,?,?,?,?)",
          id,
          owner,
          name,
          duration,
          rest,
          notes,
          now(),
          now());
    } else {
      var row =
          db.one("select * from focus_routines where id=? and account_id=? for update", id, owner);
      if (InterviewCreditService.number(b, "expectedVersion", 0, Integer.MAX_VALUE)
          != ((Number) row.get("editVersion")).intValue())
        throw error(409, "Routine changed; reload before saving");
      db.update(
          "update focus_routines set"
              + " name=?,planned_minutes=?,break_minutes=?,notes=?,edit_version=edit_version+1,updated_at=?"
              + " where id=? and account_id=?",
          name,
          duration,
          rest,
          notes,
          now(),
          id,
          owner);
    }
    return db.one(
        "select id,name,planned_minutes,break_minutes,notes,edit_version,created_at,updated_at from"
            + " focus_routines where id=? and account_id=?",
        id,
        owner);
  }

  @Transactional
  public Map<String, Object> deleteRoutine(String owner, String id, int version) {
    lock(owner);
    var row =
        db.one(
            "select edit_version from focus_routines where id=? and account_id=? for update",
            id,
            owner);
    if (version < 0 || version != ((Number) row.get("editVersion")).intValue())
      throw error(409, "Routine changed; reload before deleting");
    db.update("delete from focus_routines where id=? and account_id=?", id, owner);
    return Map.of("deleted", true);
  }

  public String csv(String owner, String from, String to) {
    if (!Boolean.TRUE.equals(plans.focus(owner).get("exportAllowed")))
      throw error(403, "CSV focus export requires Quavik Plus or Max");
    var dates = range(owner, from, to);
    var rows =
        db.rows(
            "select"
                + " study_date,label,status,planned_minutes,credited_seconds,outcome,reflection,timezone,started_at,finished_at"
                + " from focus_sessions where account_id=? and study_date>=? and study_date<=?"
                + " order by started_at,id limit 10001",
            owner,
            dates[0],
            dates[1]);
    if (rows.size() > 10000) throw error(413, "Choose a smaller export range");
    var keys =
        List.of(
            "studyDate",
            "label",
            "status",
            "plannedMinutes",
            "creditedSeconds",
            "outcome",
            "reflection",
            "timezone",
            "startedAt",
            "finishedAt");
    var out = new StringBuilder(String.join(",", keys)).append("\r\n");
    for (var r : rows) {
      for (int i = 0; i < keys.size(); i++) {
        if (i > 0) out.append(',');
        String value = Objects.toString(r.get(keys.get(i)), "");
        if (!value.isEmpty() && "=+-@\t\r".indexOf(value.charAt(0)) >= 0) value = "'" + value;
        out.append('"').append(value.replace("\"", "\"\"")).append('"');
      }
      out.append("\r\n");
    }
    return out.toString();
  }
}
