package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Scheduling records are learner choices, never evaluator acceptance. */
@Service
public class PlannerService {
  private final Db db;
  private final ContentService content;
  private final PrepProgressService evidence;
  private final AptitudePracticeService aptitude;
  private final Clock clock;

  public PlannerService(
      Db db,
      ContentService content,
      PrepProgressService evidence,
      AptitudePracticeService aptitude,
      Clock clock) {
    this.db = db;
    this.content = content;
    this.evidence = evidence;
    this.aptitude = aptitude;
    this.clock = clock;
  }

  private OffsetDateTime nowUtc() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  private Map<String, Object> account(String owner, boolean lock) {
    return db.one(
        "select id,timezone,planner_paused from accounts where id=?" + (lock ? " for update" : ""),
        owner);
  }

  private LocalDate today(String owner) {
    return LocalDate.now(
        clock.withZone(ZoneId.of(account(owner, false).get("timezone").toString())));
  }

  private int integer(Object value, int min, int max, String label) {
    if (!(value instanceof Integer || value instanceof Long)
        || ((Number) value).longValue() < min
        || ((Number) value).longValue() > max)
      throw error(400, label + " must be a whole number between " + min + " and " + max);
    return ((Number) value).intValue();
  }

  private int number(Object value) {
    return ((Number) value).intValue();
  }

  private String string(Object raw, int max, boolean required, String name) {
    if (raw == null && !required) return "";
    if (!(raw instanceof String value)
        || value.length() > max
        || (required && value.isBlank())
        || value.indexOf('\0') >= 0) throw error(400, "Invalid " + name);
    return required ? value.trim() : value;
  }

  private void fields(Map<String, Object> body, Set<String> allowed) {
    if (!allowed.containsAll(body.keySet())) throw error(400, "Unsupported planner field");
  }

  private LocalDate date(Object raw, String label) {
    try {
      if (!(raw instanceof String value) || !value.matches("\\d{4}-\\d{2}-\\d{2}"))
        throw new IllegalArgumentException();
      return LocalDate.parse(value);
    } catch (RuntimeException e) {
      throw error(400, label + " must be a valid YYYY-MM-DD date");
    }
  }

  private LocalDate taskDate(Object raw, String owner) {
    if (raw == null) return null;
    LocalDate value = date(raw, "date"), base = today(owner);
    if (value.isBefore(base.minusDays(730)) || value.isAfter(base.plusDays(730)))
      throw error(400, "Task date must be within two years of today");
    return value;
  }

  private List<String> ids(Object raw, String label, int max) {
    if (!(raw instanceof List<?> list) || list.size() > max) throw error(400, "Invalid " + label);
    var result = new ArrayList<String>();
    var seen = new HashSet<String>();
    for (Object value : list) {
      String id = string(value, 100, true, label);
      if (!id.matches("[a-zA-Z0-9_-]{1,100}") || !seen.add(id))
        throw error(400, "Invalid or duplicate " + label);
      result.add(id);
    }
    return result;
  }

  private long preferenceVersion(String owner) {
    var rows = db.rows("select edit_version from planner_preferences where account_id=?", owner);
    return rows.isEmpty() ? 0 : ((Number) rows.getFirst().get("editVersion")).longValue();
  }

  private void expectedPreferences(String owner, Map<String, Object> body) {
    Object first = body.get("expectedPreferencesVersion"), second = body.get("expectedVersion");
    if (first != null && second != null && !first.equals(second))
      throw error(400, "Conflicting preferences versions");
    Object value = first == null ? second : first;
    if (value != null
        && integer(value, 0, Integer.MAX_VALUE, "expectedPreferencesVersion")
            != preferenceVersion(owner))
      throw error(409, "Planner settings changed in another tab. Reload and preview again.");
  }

  private record Config(
      List<String> goals,
      List<String> aptitudeGoals,
      int[] weekly,
      int minutes,
      LocalDate target) {}

  private Config config(String owner, Map<String, Object> body, boolean requireGoals) {
    fields(
        body,
        Set.of(
            "days",
            "minutesPerDay",
            "targetDate",
            "goals",
            "aptitudeGoals",
            "weeklyAvailability",
            "expectedPreferencesVersion",
            "expectedVersion",
            "previewFingerprint",
            "fingerprint"));
    int minutes = integer(body.get("minutesPerDay"), 10, 480, "minutesPerDay");
    LocalDate target = date(body.get("targetDate"), "targetDate"), base = today(owner);
    if (target.isBefore(base) || target.isAfter(base.plusDays(730)))
      throw error(400, "Target date must be within the next two years");
    var goals = ids(body.getOrDefault("goals", List.of()), "goals", 100);
    var apt = ids(body.getOrDefault("aptitudeGoals", List.of()), "aptitudeGoals", 100);
    if (goals.size() + apt.size() > 100 || (requireGoals && goals.isEmpty() && apt.isEmpty()))
      throw error(400, "Choose one to 100 goals");
    int[] weekly = new int[7];
    if (body.containsKey("weeklyAvailability")) {
      if (!(body.get("weeklyAvailability") instanceof List<?> values) || values.size() > 7)
        throw error(400, "Invalid weeklyAvailability");
      var seen = new HashSet<Integer>();
      for (Object value : values) {
        if (!(value instanceof Map<?, ?> row)
            || !Set.of("day", "minutes").containsAll(row.keySet()))
          throw error(400, "Invalid weekday");
        int day = integer(row.get("day"), 1, 7, "day");
        if (!seen.add(day)) throw error(400, "Duplicate weekday");
        weekly[day - 1] = integer(row.get("minutes"), 0, 480, "minutes");
      }
    } else {
      if (!(body.get("days") instanceof List<?> values) || values.isEmpty() || values.size() > 7)
        throw error(400, "Select available days");
      var seen = new HashSet<Integer>();
      for (Object value : values) {
        int day = integer(value, 1, 7, "day");
        if (!seen.add(day)) throw error(400, "Duplicate weekday");
        weekly[day - 1] = minutes;
      }
    }
    return new Config(goals, apt, weekly, minutes, target);
  }

  private Config savedConfig(String owner) {
    var rows = db.rows("select * from planner_preferences where account_id=?", owner);
    int[] weekly = new int[7];
    for (var row :
        db.rows(
            "select weekday,minutes from planner_weekly_availability where account_id=?", owner))
      weekly[number(row.get("weekday")) - 1] = number(row.get("minutes"));
    return new Config(
        db
            .rows(
                "select content_id from planner_content_goals where account_id=? order by position",
                owner)
            .stream()
            .map(row -> row.get("contentId").toString())
            .toList(),
        db
            .rows(
                "select set_id from planner_aptitude_goals where account_id=? order by position",
                owner)
            .stream()
            .map(row -> row.get("setId").toString())
            .toList(),
        weekly,
        rows.isEmpty() ? 30 : number(rows.getFirst().get("minutesPerDay")),
        rows.isEmpty()
            ? today(owner).plusDays(30)
            : LocalDate.parse(rows.getFirst().get("targetDate").toString()));
  }

  private List<Map<String, Object>> weekly(Config config) {
    var rows = new ArrayList<Map<String, Object>>();
    for (int day = 1; day <= 7; day++)
      rows.add(Map.of("day", day, "minutes", config.weekly()[day - 1]));
    return rows;
  }

  private List<Map<String, Object>> overrides(String owner) {
    return db.rows(
        "select study_date as date,minutes from planner_day_overrides where account_id=? order by"
            + " study_date",
        owner);
  }

  private Map<LocalDate, Integer> overrideMap(String owner) {
    var out = new HashMap<LocalDate, Integer>();
    for (var row : overrides(owner))
      out.put(LocalDate.parse(row.get("date").toString()), number(row.get("minutes")));
    return out;
  }

  private int dayCapacity(Config cfg, Map<LocalDate, Integer> overrides, LocalDate day) {
    return overrides.getOrDefault(day, cfg.weekly()[day.getDayOfWeek().getValue() - 1]);
  }

  private String key(String contentId, String setId) {
    return contentId != null ? "C:" + contentId : setId != null ? "A:" + setId : null;
  }

  private String taskKey(Map<String, Object> task) {
    return key((String) task.get("contentId"), (String) task.get("aptitudeSetId"));
  }

  private Map<String, Object> taskRow(String owner, String id) {
    return db.one("select * from planner_tasks where account_id=? and id=?", owner, id);
  }

  private boolean aptAvailable(String id, int version) {
    return db.count(
            "select count(*) from aptitude_practice_set_questions q join aptitude_questions h on"
                + " h.id=q.question_id join aptitude_practice_set_versions s on s.set_id=q.set_id"
                + " and s.version=q.set_version left join aptitude_question_versions v on"
                + " v.question_id=h.id and v.version=h.live_version where q.set_id=? and"
                + " q.set_version=? and (h.publication<>'PUBLISHED' or v.version is null or"
                + " v.section<>s.section or q.question_version<>h.live_version)",
            id,
            version)
        == 0;
  }

  private List<Map<String, Object>> taskRows(String owner) {
    return db.rows(
        "select t.*,v.title as content_title,v.kind as content_kind,v.topic as"
            + " content_topic,i.publication as content_publication,v.access as"
            + " content_access,i.current_version as latest_content_version,a.current_version as"
            + " latest_aptitude_version,a.publication as aptitude_publication,av.title as"
            + " aptitude_title,av.section as aptitude_section,av.topic_title as aptitude_topic from"
            + " planner_tasks t left join content_items i on i.id=t.content_id left join"
            + " content_versions v on v.content_id=i.id and v.version=i.current_version left join"
            + " aptitude_practice_sets a on a.id=t.aptitude_set_id left join"
            + " aptitude_practice_set_versions av on av.set_id=a.id and"
            + " av.version=a.current_version where t.account_id=? order by case when"
            + " t.scheduled_date is null then 1 else 0 end,t.scheduled_date,t.created_at,t.id",
        owner);
  }

  public List<Map<String, Object>> tasks(Authentication auth) {
    String owner = user(auth);
    boolean pack = content.pack(auth);
    return taskRows(owner).stream().map(row -> taskDto(row, pack)).toList();
  }

  private Map<String, Object> taskDto(Map<String, Object> row, boolean pack) {
    var out = new LinkedHashMap<String, Object>();
    for (String field :
        List.of(
            "id",
            "contentId",
            "aptitudeSetId",
            "contentVersion",
            "aptitudeSetVersion",
            "scheduledDate",
            "minutes",
            "status",
            "manual",
            "priority",
            "notes",
            "editVersion",
            "completedAt",
            "createdAt",
            "updatedAt")) out.put(field, row.get(field));
    String kind = "CUSTOM",
        title = Objects.toString(row.get("customTitle"), ""),
        topic = "Personal study",
        href = null;
    boolean available = true, changed = false;
    String section = null;
    if (row.get("contentId") != null) {
      title =
          Objects.toString(
              row.get("contentTitle"), title.isBlank() ? "Unavailable learning item" : title);
      kind = Objects.toString(row.get("contentKind"), "UNAVAILABLE");
      topic = Objects.toString(row.get("contentTopic"), "");
      available =
          "PUBLISHED".equals(row.get("contentPublication"))
              && !"LESSON".equals(kind)
              && (!"PACK".equals(row.get("contentAccess")) || pack);
      changed = !Objects.equals(row.get("contentVersion"), row.get("latestContentVersion"));
      if (available)
        href = (kind.equals("INCIDENT") ? "/labs/" : "/content/") + row.get("contentId");
    } else if (row.get("aptitudeSetId") != null) {
      kind = "APTITUDE";
      title =
          Objects.toString(
              row.get("aptitudeTitle"), title.isBlank() ? "Unavailable aptitude set" : title);
      topic = Objects.toString(row.get("aptitudeTopic"), "");
      section = (String) row.get("aptitudeSection");
      available =
          "PUBLISHED".equals(row.get("aptitudePublication"))
              && row.get("latestAptitudeVersion") != null
              && aptAvailable(
                  row.get("aptitudeSetId").toString(), number(row.get("latestAptitudeVersion")));
      changed = !Objects.equals(row.get("aptitudeSetVersion"), row.get("latestAptitudeVersion"));
      if (available)
        href =
            "/aptitude/" + section.toLowerCase(Locale.ROOT) + "/sets/" + row.get("aptitudeSetId");
    }
    out.put("title", title);
    out.put("kind", kind);
    out.put("topic", topic);
    out.put("available", available);
    out.put("href", href);
    out.put("versionChanged", changed);
    out.put("aptitudeSection", section);
    out.put("completionProvenance", "SELF_REPORTED");
    return out;
  }

  public Map<String, Object> snapshot(Authentication auth) {
    String owner = user(auth);
    var cfg = savedConfig(owner);
    var prefs = db.rows("select * from planner_preferences where account_id=?", owner);
    var result = new LinkedHashMap<String, Object>();
    var account = account(owner, false);
    var tasks = tasks(auth);
    result.put("tasks", tasks);
    result.put("today", today(owner).toString());
    result.put("timezone", account.get("timezone"));
    result.put("paused", account.get("plannerPaused"));
    result.put("days", dayString(cfg));
    result.put("minutesPerDay", cfg.minutes());
    result.put("targetDate", cfg.target().toString());
    result.put("goals", cfg.goals());
    result.put("aptitudeGoals", cfg.aptitudeGoals());
    result.put("weeklyAvailability", weekly(cfg));
    result.put("overrides", overrides(owner));
    result.put("preferencesVersion", preferenceVersion(owner));
    result.put("preferenceVersion", preferenceVersion(owner));
    for (String field : List.of("capacityMinutes", "requiredMinutes", "shortfallMinutes"))
      result.put(field, prefs.isEmpty() ? 0 : prefs.getFirst().get(field));
    result.put(
        "readiness",
        Map.of("configured", !prefs.isEmpty(), "paused", account.get("plannerPaused")));
    var warnings = new ArrayList<String>();
    if (tasks.stream().anyMatch(t -> !Boolean.TRUE.equals(t.get("available"))))
      warnings.add(
          "Some retained tasks are unavailable; their history and notes remain in your plan.");
    if (tasks.stream().anyMatch(t -> Boolean.TRUE.equals(t.get("versionChanged"))))
      warnings.add(
          "Some tasks refer to an earlier or unknown edition. Reopen explicitly to plan the latest"
              + " edition.");
    result.put("warnings", warnings);
    result.put(
        "completionExplanation",
        "Completing a planner task records your own study activity; it does not grant verified"
            + " coding acceptance.");
    return result;
  }

  public List<Map<String, Object>> todayTasks(Authentication auth) {
    String today = today(user(auth)).toString();
    return tasks(auth).stream()
        .filter(
            row -> "PENDING".equals(row.get("status")) && today.equals(row.get("scheduledDate")))
        .toList();
  }

  private String dayString(Config cfg) {
    var days = new ArrayList<String>();
    for (int i = 0; i < 7; i++) if (cfg.weekly()[i] > 0) days.add(Integer.toString(i + 1));
    return String.join(",", days);
  }

  private record Node(
      String contentId,
      String aptitudeSetId,
      String title,
      String kind,
      String topic,
      int minutes,
      int version,
      String href,
      List<String> prerequisites) {
    String key() {
      return contentId != null ? "C:" + contentId : "A:" + aptitudeSetId;
    }

    Map<String, Object> dto() {
      var out = new LinkedHashMap<String, Object>();
      out.put("contentId", contentId);
      out.put("aptitudeSetId", aptitudeSetId);
      out.put("contentVersion", contentId == null ? null : version);
      out.put("aptitudeSetVersion", aptitudeSetId == null ? null : version);
      out.put("title", title);
      out.put("kind", kind);
      out.put("topic", topic);
      out.put("minutes", minutes);
      out.put("href", href);
      return out;
    }
  }

  private Node contentNode(String id, Authentication auth) {
    var raw = content.publishedRaw(id);
    if (!"PUBLISHED".equals(raw.get("publication"))) throw error(404, "Not found");
    if ("PACK".equals(raw.get("access")) && !content.pack(auth))
      throw error(403, "This content requires pack access");
    var pre = new ArrayList<String>();
    if (raw.get("prerequisites") instanceof List<?> values)
      for (Object value : values) {
        var dependency = content.publishedRaw(value.toString());
        if (!"LESSON".equals(dependency.get("kind"))) pre.add("C:" + value);
      }
    String kind = raw.get("kind").toString();
    return new Node(
        id,
        null,
        raw.get("title").toString(),
        kind,
        raw.get("topic").toString(),
        number(raw.get("minutes")),
        number(raw.get("version")),
        (kind.equals("INCIDENT") ? "/labs/" : "/content/") + id,
        pre);
  }

  private Node aptitudeNode(String id, Authentication auth) {
    var raw = aptitude.set(user(auth), id);
    return new Node(
        null,
        id,
        raw.get("title").toString(),
        "APTITUDE",
        raw.get("topicTitle").toString(),
        (number(raw.get("durationSeconds")) + 59) / 60,
        number(raw.get("version")),
        "/aptitude/" + raw.get("section").toString().toLowerCase(Locale.ROOT) + "/sets/" + id,
        List.of());
  }

  private void expand(
      String id,
      Authentication auth,
      LinkedHashMap<String, Node> ordered,
      Set<String> visiting,
      boolean root) {
    String key = "C:" + id;
    if (ordered.containsKey(key)) return;
    if (!visiting.add(key)) throw error(400, "Content prerequisites contain a cycle");
    Node node = contentNode(id, auth);
    if (node.kind().equals("LESSON")) {
      visiting.remove(key);
      if (root)
        throw error(400, "The Java/backend track is retired. Choose an active practice goal.");
      return;
    }
    for (String prerequisite : node.prerequisites())
      expand(prerequisite.substring(2), auth, ordered, visiting, false);
    visiting.remove(key);
    ordered.put(key, node);
  }

  private LinkedHashMap<String, Node> nodes(Authentication auth, Config cfg) {
    var result = new LinkedHashMap<String, Node>();
    for (String id : cfg.goals()) expand(id, auth, result, new HashSet<>(), true);
    for (String id : cfg.aptitudeGoals()) {
      Node node = aptitudeNode(id, auth);
      result.put(node.key(), node);
    }
    return result;
  }

  private boolean currentComplete(Node node, PrepProgressService.Snapshot proof, String owner) {
    if (node.contentId() != null) {
      var p = proof.progress(node.contentId(), node.version());
      return Boolean.TRUE.equals(p.get("verified"))
          || (!Boolean.TRUE.equals(p.get("versionChanged"))
              && Set.of("SELF_COMPLETED", "CHECK_PASSED").contains(p.get("status")));
    }
    return db.count(
            "select count(*) from aptitude_practice_set_questions q where q.set_id=? and"
                + " q.set_version=? and not exists(select 1 from aptitude_attempts a where"
                + " a.account_id=? and a.question_id=q.question_id and"
                + " a.question_version=q.question_version and a.correct=true)",
            node.aptitudeSetId(),
            node.version(),
            owner)
        == 0;
  }

  private boolean protectedTask(Map<String, Object> row) {
    return !"PENDING".equals(row.get("status"))
        || Boolean.TRUE.equals(row.get("manual"))
        || !Objects.toString(row.get("notes"), "").isBlank()
        || !"NORMAL".equals(row.get("priority"))
        || taskKey(row) == null;
  }

  private Map<String, Object> preserved(List<Map<String, Object>> rows) {
    return Map.of(
        "total",
        rows.size(),
        "completed",
        rows.stream().filter(r -> r.get("status").equals("COMPLETED")).count(),
        "skipped",
        rows.stream().filter(r -> r.get("status").equals("SKIPPED")).count(),
        "manual",
        rows.stream().filter(r -> Boolean.TRUE.equals(r.get("manual"))).count());
  }

  private Map<LocalDate, Integer> used(
      List<Map<String, Object>> rows, LocalDate today, LocalDate target) {
    var result = new HashMap<LocalDate, Integer>();
    for (var row : rows)
      if ("PENDING".equals(row.get("status")) && row.get("scheduledDate") != null) {
        LocalDate day = LocalDate.parse(row.get("scheduledDate").toString());
        if (!day.isBefore(today) && !day.isAfter(target))
          result.merge(day, number(row.get("minutes")), Integer::sum);
      }
    return result;
  }

  private int capacity(
      Config cfg,
      Map<LocalDate, Integer> overrides,
      Map<LocalDate, Integer> used,
      LocalDate today) {
    int total = 0;
    for (LocalDate day = today; !day.isAfter(cfg.target()); day = day.plusDays(1))
      total += Math.max(0, dayCapacity(cfg, overrides, day) - used.getOrDefault(day, 0));
    return total;
  }

  private LocalDate fit(
      Config cfg,
      Map<LocalDate, Integer> overrides,
      Map<LocalDate, Integer> used,
      LocalDate earliest,
      int minutes) {
    for (LocalDate day = earliest; !day.isAfter(cfg.target()); day = day.plusDays(1))
      if (dayCapacity(cfg, overrides, day) - used.getOrDefault(day, 0) >= minutes) return day;
    return null;
  }

  private String fingerprint(Authentication auth, Config cfg, Object result) {
    String owner = user(auth);
    var state = new LinkedHashMap<String, Object>();
    state.put("owner", owner);
    state.put("today", today(owner).toString());
    state.put("account", account(owner, false));
    state.put(
        "preferences", db.rows("select * from planner_preferences where account_id=?", owner));
    state.put(
        "weekly",
        db.rows(
            "select * from planner_weekly_availability where account_id=? order by weekday",
            owner));
    state.put("overrides", overrides(owner));
    state.put(
        "goals",
        db.rows("select * from planner_content_goals where account_id=? order by position", owner));
    state.put(
        "aptitudeGoals",
        db.rows(
            "select * from planner_aptitude_goals where account_id=? order by position", owner));
    state.put(
        "tasks", db.rows("select * from planner_tasks where account_id=? order by id", owner));
    state.put(
        "desired",
        Map.of(
            "goals",
            cfg.goals(),
            "aptitudeGoals",
            cfg.aptitudeGoals(),
            "weekly",
            weekly(cfg),
            "minutes",
            cfg.minutes(),
            "target",
            cfg.target().toString()));
    state.put(
        "progress",
        db.rows("select * from progress where account_id=? order by content_id", owner));
    state.put(
        "aptitudeProgress",
        db.rows(
            "select question_id,question_version,correct,attempted_at from aptitude_attempts where"
                + " account_id=? order by question_id,question_version,attempted_at,id",
            owner));
    state.put(
        "published",
        db.rows("select id,current_version,publication from content_items order by id"));
    state.put(
        "aptitudePublished",
        db.rows("select id,current_version,publication from aptitude_practice_sets order by id"));
    state.put(
        "aptitudeQuestions",
        db.rows("select id,live_version,publication from aptitude_questions order by id"));
    state.put("result", result);
    return fingerprintValue(state);
  }

  String fingerprintValue(Object value) {
    return hash(db.stringify(canonical(value)));
  }

  private Object canonical(Object value) {
    if (value instanceof Map<?, ?> map) {
      var result = new TreeMap<String, Object>();
      for (var entry : map.entrySet()) {
        if (!(entry.getKey() instanceof String key))
          throw new IllegalArgumentException("Planner fingerprint keys must be strings");
        result.put(key, canonical(entry.getValue()));
      }
      return result;
    }
    if (value instanceof List<?> list) return list.stream().map(this::canonical).toList();
    return value;
  }

  private void checkFingerprint(
      Map<String, Object> body, Map<String, Object> preview, boolean required) {
    Object first = body.get("previewFingerprint"), alias = body.get("fingerprint");
    if (first != null && alias != null && !first.equals(alias))
      throw error(400, "Conflicting preview fingerprints");
    Object value = first == null ? alias : first;
    if (value == null && !required) return;
    if (!(value instanceof String supplied)
        || !supplied.matches("[0-9a-f]{64}")
        || !supplied.equals(preview.get("previewFingerprint")))
      throw error(409, "This preview is stale. Preview the latest plan before applying changes.");
  }

  @Transactional(readOnly = true)
  public Map<String, Object> preview(Authentication auth, Map<String, Object> body) {
    String owner = user(auth);
    expectedPreferences(owner, body);
    return generationPreview(auth, config(owner, body, true));
  }

  private Map<String, Object> generationPreview(Authentication auth, Config cfg) {
    String owner = user(auth);
    LocalDate today = today(owner);
    var ordered = nodes(auth, cfg);
    var all = taskRows(owner);
    var kept = all.stream().filter(this::protectedTask).toList();
    var preservedBySource = new HashMap<String, Map<String, Object>>();
    for (var row : kept) if (taskKey(row) != null) preservedBySource.put(taskKey(row), row);
    var used = used(kept, today, cfg.target());
    var overrides = overrideMap(owner);
    var proof = evidence.snapshot(auth);
    var complete = new HashSet<String>();
    for (var node : ordered.values())
      if (currentComplete(node, proof, owner)) complete.add(node.key());
    var scheduled = new HashMap<String, LocalDate>();
    var blocked = new HashSet<String>();
    var warnings = new ArrayList<String>();
    for (var row : kept) {
      String key = taskKey(row);
      if (key == null) continue;
      if (row.get("status").equals("COMPLETED")) {
        Node node = ordered.get(key);
        Object version =
            row.get(
                node != null && node.contentId() == null ? "aptitudeSetVersion" : "contentVersion");
        if (node != null && Objects.equals(version, node.version())) complete.add(key);
        else if (!complete.contains(key)) blocked.add(key);
      } else if (row.get("status").equals("SKIPPED")
          || row.get("scheduledDate") == null
          || LocalDate.parse(row.get("scheduledDate").toString()).isBefore(today)) blocked.add(key);
      else scheduled.put(key, LocalDate.parse(row.get("scheduledDate").toString()));
    }
    for (var entry : used.entrySet())
      if (entry.getValue() > dayCapacity(cfg, overrides, entry.getKey()))
        warnings.add(
            "Preserved pending work on "
                + entry.getKey()
                + " exceeds availability; it was not moved.");
    int capacity = capacity(cfg, overrides, used, today), required = 0, shortfall = 0;
    var proposals = new ArrayList<Map<String, Object>>();
    var unscheduled = new ArrayList<Map<String, Object>>();
    for (var node : ordered.values()) {
      if (complete.contains(node.key())) continue;
      var preserved = preservedBySource.get(node.key());
      if (preserved != null
          && "PENDING".equals(preserved.get("status"))
          && !blocked.contains(node.key())) continue;
      required += node.minutes();
      String reason = null;
      LocalDate earliest = today;
      if (preserved != null) reason = "PRESERVED_TASK_REQUIRES_EXPLICIT_REOPEN_OR_RESCHEDULE";
      for (String pre : node.prerequisites())
        if (!complete.contains(pre)) {
          if (blocked.contains(pre) || !scheduled.containsKey(pre))
            reason = "PREREQUISITE_UNSCHEDULED";
          else if (scheduled.get(pre).isAfter(earliest)) earliest = scheduled.get(pre);
        }
      LocalDate chosen =
          reason == null ? fit(cfg, overrides, used, earliest, node.minutes()) : null;
      if (chosen == null) {
        var item = node.dto();
        item.put("reason", reason == null ? "INSUFFICIENT_DAILY_CAPACITY" : reason);
        unscheduled.add(item);
        shortfall += node.minutes();
        blocked.add(node.key());
        continue;
      }
      var task = node.dto();
      task.put("scheduledDate", chosen.toString());
      proposals.add(task);
      used.merge(chosen, node.minutes(), Integer::sum);
      scheduled.put(node.key(), chosen);
    }
    if (shortfall > 0)
      warnings.add(
          "Tasks use one study session each. A task and its prerequisites must fit the selected"
              + " daily limits; reduce scope, add time or choose a later target.");
    var result = new LinkedHashMap<String, Object>();
    result.put("proposedTasks", proposals);
    var replaced =
        all.stream()
            .filter(row -> !protectedTask(row))
            .map(
                row -> {
                  var item = new LinkedHashMap<String, Object>();
                  item.put("id", row.get("id"));
                  item.put("title", displayTitle(row));
                  item.put("scheduledDate", row.get("scheduledDate"));
                  item.put("minutes", row.get("minutes"));
                  return item;
                })
            .toList();
    result.put("replacedTasks", replaced);
    result.put("replacedAutomaticCount", replaced.size());
    if (!replaced.isEmpty())
      warnings.add(
          "Applying replaces "
              + replaced.size()
              + " pending automatic task(s), including any deselected goals. Review the replacement"
              + " list before applying.");
    result.put("unscheduled", unscheduled);
    result.put(
        "unscheduledContentIds",
        unscheduled.stream()
            .filter(row -> row.get("contentId") != null)
            .map(row -> row.get("contentId"))
            .toList());
    result.put("preserved", preserved(kept));
    result.put("capacityMinutes", capacity);
    result.put("requiredMinutes", required);
    result.put("shortfallMinutes", shortfall);
    result.put("warnings", warnings);
    result.put("today", today.toString());
    result.put("timezone", account(owner, false).get("timezone"));
    if (kept.size() + proposals.size() > 2000)
      throw error(
          429, "Planner task limit reached. Reduce the retained task count or requested scope.");
    result.put("previewFingerprint", fingerprint(auth, cfg, result));
    return result;
  }

  private void saveConfig(String owner, Config cfg, int capacity, int required, int shortfall) {
    long version = preferenceVersion(owner) + 1;
    db.update("delete from planner_preferences where account_id=?", owner);
    db.update(
        "insert into"
            + " planner_preferences(account_id,days,minutes_per_day,target_date,capacity_minutes,required_minutes,shortfall_minutes,edit_version,updated_at)"
            + " values(?,?,?,?,?,?,?,?,?)",
        owner,
        dayString(cfg),
        cfg.minutes(),
        cfg.target(),
        capacity,
        required,
        shortfall,
        version,
        nowUtc());
    db.update("delete from planner_content_goals where account_id=?", owner);
    db.update("delete from planner_aptitude_goals where account_id=?", owner);
    db.update("delete from planner_weekly_availability where account_id=?", owner);
    for (int i = 0; i < cfg.goals().size(); i++)
      db.update(
          "insert into planner_content_goals(account_id,content_id,position) values(?,?,?)",
          owner,
          cfg.goals().get(i),
          i);
    for (int i = 0; i < cfg.aptitudeGoals().size(); i++)
      db.update(
          "insert into planner_aptitude_goals(account_id,set_id,position) values(?,?,?)",
          owner,
          cfg.aptitudeGoals().get(i),
          i);
    for (int i = 0; i < 7; i++)
      db.update(
          "insert into planner_weekly_availability(account_id,weekday,minutes) values(?,?,?)",
          owner,
          i + 1,
          cfg.weekly()[i]);
  }

  @Transactional
  public Map<String, Object> preferences(Authentication auth, Map<String, Object> body) {
    String owner = user(auth);
    account(owner, true);
    expectedPreferences(owner, body);
    Config cfg = config(owner, body, false);
    nodes(auth, cfg);
    saveConfig(owner, cfg, 0, 0, 0);
    return snapshot(auth);
  }

  @Transactional
  public Map<String, Object> generate(Authentication auth, Map<String, Object> body) {
    String owner = user(auth);
    account(owner, true);
    expectedPreferences(owner, body);
    Config cfg = config(owner, body, true);
    var preview = generationPreview(auth, cfg);
    checkFingerprint(body, preview, false);
    for (var row : taskRows(owner))
      if (!protectedTask(row))
        db.update("delete from planner_tasks where account_id=? and id=?", owner, row.get("id"));
    @SuppressWarnings("unchecked")
    var proposals = (List<Map<String, Object>>) preview.get("proposedTasks");
    for (var row : proposals) {
      String c = (String) row.get("contentId"), a = (String) row.get("aptitudeSetId");
      insertTask(
          owner,
          c,
          a,
          row.get("title").toString(),
          number(row.get("minutes")),
          LocalDate.parse(row.get("scheduledDate").toString()),
          false,
          "NORMAL",
          "",
          number(row.get(c != null ? "contentVersion" : "aptitudeSetVersion")));
    }
    saveConfig(
        owner,
        cfg,
        number(preview.get("capacityMinutes")),
        number(preview.get("requiredMinutes")),
        number(preview.get("shortfallMinutes")));
    var result = snapshot(auth);
    for (String field : List.of("unscheduled", "unscheduledContentIds", "warnings"))
      result.put(field, preview.get(field));
    result.put(
        "message",
        number(preview.get("shortfallMinutes")) > 0
            ? "Some tasks or prerequisites do not fit. Completed and manually edited tasks were"
                + " preserved."
            : "Plan generated. Completed and manually edited tasks were preserved.");
    return result;
  }

  private void bumpPreferences(String owner) {
    if (preferenceVersion(owner) == 0) saveConfig(owner, savedConfig(owner), 0, 0, 0);
    else
      db.update(
          "update planner_preferences set edit_version=edit_version+1,updated_at=? where"
              + " account_id=?",
          nowUtc(),
          owner);
  }

  @Transactional
  public Map<String, Object> override(Authentication auth, String date, Map<String, Object> body) {
    fields(body, Set.of("minutes", "expectedPreferencesVersion", "expectedVersion"));
    String owner = user(auth);
    account(owner, true);
    expectedPreferences(owner, body);
    LocalDate day = date(date, "date");
    if (day.isBefore(today(owner)) || day.isAfter(today(owner).plusDays(730)))
      throw error(400, "Override date must be today through two years ahead");
    int minutes = integer(body.get("minutes"), 0, 480, "minutes");
    if (db.update(
            "update planner_day_overrides set minutes=?,updated_at=? where account_id=? and"
                + " study_date=?",
            minutes,
            nowUtc(),
            owner,
            day)
        == 0)
      db.update(
          "insert into planner_day_overrides(account_id,study_date,minutes,updated_at)"
              + " values(?,?,?,?)",
          owner,
          day,
          minutes,
          nowUtc());
    bumpPreferences(owner);
    return snapshot(auth);
  }

  @Transactional
  public Map<String, Object> removeOverride(
      Authentication auth, String date, Object expectedVersion) {
    String owner = user(auth);
    account(owner, true);
    if (expectedVersion != null)
      expectedPreferences(owner, Map.of("expectedPreferencesVersion", expectedVersion));
    LocalDate day = date(date, "date");
    if (day.isBefore(today(owner)) || day.isAfter(today(owner).plusDays(730)))
      throw error(400, "Override date must be today through two years ahead");
    if (db.update(
            "delete from planner_day_overrides where account_id=? and study_date=?", owner, day)
        > 0) bumpPreferences(owner);
    return snapshot(auth);
  }

  private String priority(Object value) {
    String result = string(value, 10, true, "priority");
    if (!Set.of("LOW", "NORMAL", "HIGH").contains(result)) throw error(400, "Invalid priority");
    return result;
  }

  private void insertTask(
      String owner,
      String contentId,
      String setId,
      String title,
      int minutes,
      LocalDate date,
      boolean manual,
      String priority,
      String notes,
      Integer version) {
    var now = nowUtc();
    db.update(
        "insert into"
            + " planner_tasks(id,account_id,content_id,aptitude_set_id,content_version,aptitude_set_version,custom_title,scheduled_date,minutes,status,manual,priority,notes,edit_version,created_at,updated_at)"
            + " values(?,?,?,?,?,?,?,?,?,'PENDING',?,?,?,1,?,?)",
        id(),
        owner,
        contentId,
        setId,
        contentId == null ? null : version,
        setId == null ? null : version,
        title,
        date,
        minutes,
        manual,
        priority,
        notes,
        now,
        now);
  }

  @Transactional
  public Map<String, Object> create(Authentication auth, Map<String, Object> body) {
    fields(
        body,
        Set.of(
            "title",
            "contentId",
            "aptitudeSetId",
            "minutes",
            "scheduledDate",
            "date",
            "priority",
            "notes"));
    String owner = user(auth);
    account(owner, true);
    if (db.count("select count(*) from planner_tasks where account_id=?", owner) >= 2000)
      throw error(429, "Planner task limit reached");
    String
        c =
            body.get("contentId") == null
                ? null
                : string(body.get("contentId"), 100, true, "contentId"),
        a =
            body.get("aptitudeSetId") == null
                ? null
                : string(body.get("aptitudeSetId"), 100, true, "aptitudeSetId");
    if (c != null && a != null) throw error(400, "Choose only one task source");
    Node node = c != null ? contentNode(c, auth) : a != null ? aptitudeNode(a, auth) : null;
    if (node != null && node.kind().equals("LESSON"))
      throw error(400, "Choose an active practice source");
    String title = node == null ? string(body.get("title"), 180, true, "title") : node.title();
    Object rawDate =
        body.containsKey("scheduledDate") ? body.get("scheduledDate") : body.get("date");
    insertTask(
        owner,
        c,
        a,
        title,
        integer(body.get("minutes"), 1, 480, "minutes"),
        taskDate(rawDate, owner),
        true,
        body.containsKey("priority") ? priority(body.get("priority")) : "NORMAL",
        string(body.get("notes"), 4000, false, "notes"),
        node == null ? null : node.version());
    return snapshot(auth);
  }

  private void expectedTask(Map<String, Object> task, Object version) {
    if (version != null
        && integer(version, 1, Integer.MAX_VALUE, "expectedVersion")
            != number(task.get("editVersion")))
      throw error(409, "This task changed in another tab. Reload before editing.");
  }

  private LocalDate editDate(String owner, Map<String, Object> task, Map<String, Object> body) {
    if (body.containsKey("date")
        && body.containsKey("scheduledDate")
        && !Objects.equals(body.get("date"), body.get("scheduledDate")))
      throw error(400, "Conflicting dates");
    if (body.containsKey("date")) return taskDate(body.get("date"), owner);
    if (body.containsKey("scheduledDate")) return taskDate(body.get("scheduledDate"), owner);
    return task.get("scheduledDate") == null
        ? null
        : LocalDate.parse(task.get("scheduledDate").toString());
  }

  private void updateTask(Authentication auth, Map<String, Object> task, Map<String, Object> body) {
    String owner = user(auth),
        status =
            body.containsKey("status")
                ? string(body.get("status"), 16, true, "status")
                : task.get("status").toString();
    if (!Set.of("PENDING", "COMPLETED", "SKIPPED").contains(status))
      throw error(400, "Unsupported task status");
    String title =
        body.containsKey("title")
            ? string(body.get("title"), 180, true, "title")
            : task.get("customTitle").toString();
    if (body.containsKey("title") && taskKey(task) != null)
      throw error(400, "Only custom task titles can be edited");
    Object cver = task.get("contentVersion"), aver = task.get("aptitudeSetVersion");
    if (body.containsKey("status") && !Objects.equals(status, task.get("status"))) {
      try {
        if (task.get("contentId") != null)
          cver = contentNode(task.get("contentId").toString(), auth).version();
        else if (task.get("aptitudeSetId") != null)
          aver = aptitudeNode(task.get("aptitudeSetId").toString(), auth).version();
      } catch (org.springframework.web.server.ResponseStatusException ignored) {
        /* Historical unavailable tasks remain editable without granting access. */
      }
    }
    Object completed =
        status.equals("COMPLETED")
            ? (task.get("status").equals("COMPLETED")
                ? (task.get("completedAt") == null
                    ? null
                    : OffsetDateTime.parse(task.get("completedAt").toString()))
                : nowUtc())
            : null;
    db.update(
        "update planner_tasks set"
            + " status=?,scheduled_date=?,minutes=?,custom_title=?,priority=?,notes=?,manual=true,edit_version=edit_version+1,completed_at=?,updated_at=?,content_version=?,aptitude_set_version=?"
            + " where account_id=? and id=?",
        status,
        editDate(owner, task, body),
        body.containsKey("minutes")
            ? integer(body.get("minutes"), 1, 480, "minutes")
            : task.get("minutes"),
        title,
        body.containsKey("priority") ? priority(body.get("priority")) : task.get("priority"),
        body.containsKey("notes")
            ? string(body.get("notes"), 4000, false, "notes")
            : task.get("notes"),
        completed,
        nowUtc(),
        cver,
        aver,
        owner,
        task.get("id"));
  }

  @Transactional
  public Map<String, Object> edit(Authentication auth, String id, Map<String, Object> body) {
    fields(
        body,
        Set.of(
            "status",
            "date",
            "scheduledDate",
            "minutes",
            "title",
            "priority",
            "notes",
            "expectedVersion"));
    String owner = user(auth);
    account(owner, true);
    var task = taskRow(owner, id);
    expectedTask(task, body.get("expectedVersion"));
    updateTask(auth, task, body);
    return tasks(auth).stream().filter(row -> row.get("id").equals(id)).findFirst().orElseThrow();
  }

  @Transactional
  public Map<String, Object> bulk(Authentication auth, Map<String, Object> body) {
    fields(body, Set.of("taskIds", "expectedVersions", "action", "date"));
    String owner = user(auth);
    account(owner, true);
    var ids = ids(body.get("taskIds"), "taskIds", 100);
    if (ids.isEmpty()
        || !(body.get("expectedVersions") instanceof Map<?, ?> versions)
        || versions.size() != ids.size())
      throw error(400, "Supply expected versions for every selected task");
    String action = string(body.get("action"), 20, true, "action");
    if (!Set.of("COMPLETE", "SKIP", "REOPEN", "RESCHEDULE", "BACKLOG").contains(action))
      throw error(400, "Unsupported bulk action");
    var rows = new ArrayList<Map<String, Object>>();
    for (String id : ids) {
      var task = taskRow(owner, id);
      if (!versions.containsKey(id)) throw error(400, "Missing expected task version");
      integer(versions.get(id), 1, Integer.MAX_VALUE, "expectedVersion");
      expectedTask(task, versions.get(id));
      rows.add(task);
    }
    var change = new LinkedHashMap<String, Object>();
    switch (action) {
      case "COMPLETE" -> change.put("status", "COMPLETED");
      case "SKIP" -> change.put("status", "SKIPPED");
      case "REOPEN" -> change.put("status", "PENDING");
      case "BACKLOG" -> change.put("date", null);
      case "RESCHEDULE" -> {
        if (body.get("date") == null) throw error(400, "Choose a date");
        change.put("date", taskDate(body.get("date"), owner).toString());
      }
    }
    for (var row : rows) updateTask(auth, row, change);
    return snapshot(auth);
  }

  @Transactional
  public Map<String, Object> pause(Authentication auth, Map<String, Object> body) {
    fields(body, Set.of("paused"));
    if (!(body.get("paused") instanceof Boolean)) throw error(400, "paused must be true or false");
    String owner = user(auth);
    account(owner, true);
    db.update("update accounts set planner_paused=? where id=?", body.get("paused"), owner);
    return snapshot(auth);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> rebalancePreview(Authentication auth, Map<String, Object> body) {
    return catchup(auth, body);
  }

  private Map<String, Object> catchup(Authentication auth, Map<String, Object> body) {
    fields(body, Set.of("taskIds", "previewFingerprint", "fingerprint"));
    String owner = user(auth);
    Config cfg = savedConfig(owner);
    if (preferenceVersion(owner) == 0 || cfg.target().isBefore(today(owner)))
      throw error(400, "Save a current target date and availability before catching up");
    var all = taskRows(owner);
    List<Map<String, Object>> selected;
    if (body.containsKey("taskIds")) {
      var requested = ids(body.get("taskIds"), "taskIds", 100);
      if (requested.isEmpty()) throw error(400, "Select a task");
      selected = new ArrayList<>();
      for (String id : requested) {
        var row =
            all.stream()
                .filter(r -> r.get("id").equals(id))
                .findFirst()
                .orElseThrow(() -> error(404, "Not found"));
        if (!row.get("status").equals("PENDING"))
          throw error(400, "Catch-up only moves pending tasks");
        selected.add(row);
      }
    } else
      selected =
          all.stream()
              .filter(
                  r ->
                      r.get("status").equals("PENDING")
                          && r.get("scheduledDate") != null
                          && LocalDate.parse(r.get("scheduledDate").toString())
                              .isBefore(today(owner)))
              .toList();
    var selectedIds = new HashSet<Object>();
    selected.forEach(r -> selectedIds.add(r.get("id")));
    var kept = all.stream().filter(r -> !selectedIds.contains(r.get("id"))).toList();
    var used = used(kept, today(owner), cfg.target());
    var overrides = overrideMap(owner);
    var pending = new LinkedHashMap<String, Map<String, Object>>();
    selected.stream()
        .sorted(
            Comparator.comparingInt(
                r ->
                    switch (r.get("priority").toString()) {
                      case "HIGH" -> 0;
                      case "LOW" -> 2;
                      default -> 1;
                    }))
        .forEach(r -> pending.put(taskKey(r) == null ? "T:" + r.get("id") : taskKey(r), r));
    var order = new LinkedHashMap<String, Map<String, Object>>();
    for (String key : pending.keySet()) orderCatchup(key, pending, order, new HashSet<>(), auth);
    var proof = evidence.snapshot(auth);
    var scheduled = new HashMap<String, LocalDate>();
    var satisfied = new HashSet<String>();
    for (var row : kept) {
      String key = taskKey(row);
      if (key == null) continue;
      if (row.get("status").equals("COMPLETED")) {
        try {
          Node node =
              row.get("contentId") != null
                  ? contentNode(row.get("contentId").toString(), auth)
                  : aptitudeNode(row.get("aptitudeSetId").toString(), auth);
          Object version =
              row.get(row.get("contentId") != null ? "contentVersion" : "aptitudeSetVersion");
          if (Objects.equals(version, node.version()) || currentComplete(node, proof, owner))
            satisfied.add(key);
        } catch (org.springframework.web.server.ResponseStatusException ignored) {
          /* Retained unavailable work cannot satisfy new prerequisites. */
        }
      } else if (row.get("status").equals("PENDING")
          && row.get("scheduledDate") != null
          && !LocalDate.parse(row.get("scheduledDate").toString()).isBefore(today(owner)))
        scheduled.put(key, LocalDate.parse(row.get("scheduledDate").toString()));
    }
    int capacity = capacity(cfg, overrides, used, today(owner)), required = 0, shortfall = 0;
    var moves = new ArrayList<Map<String, Object>>();
    var unscheduled = new ArrayList<Map<String, Object>>();
    var warnings = new ArrayList<String>();
    var blocked = new HashSet<String>();
    for (var entry : order.entrySet()) {
      var row = entry.getValue();
      required += number(row.get("minutes"));
      Node node = null;
      String reason = null;
      try {
        node =
            row.get("contentId") != null
                ? contentNode(row.get("contentId").toString(), auth)
                : row.get("aptitudeSetId") != null
                    ? aptitudeNode(row.get("aptitudeSetId").toString(), auth)
                    : null;
      } catch (org.springframework.web.server.ResponseStatusException ex) {
        reason = "UNAVAILABLE_CONTENT";
      }
      if (node != null && "LESSON".equals(node.kind())) reason = "RETIRED_CONTENT";
      LocalDate earliest = today(owner);
      if (node != null)
        for (String pre : node.prerequisites())
          if (!satisfied.contains(pre)) {
            Node parent;
            try {
              parent = contentNode(pre.substring(2), auth);
            } catch (org.springframework.web.server.ResponseStatusException ex) {
              reason = "PREREQUISITE_UNAVAILABLE";
              continue;
            }
            if (currentComplete(parent, proof, owner)) continue;
            if (blocked.contains(pre) || !scheduled.containsKey(pre))
              reason = "PREREQUISITE_UNSCHEDULED";
            else if (scheduled.get(pre).isAfter(earliest)) earliest = scheduled.get(pre);
          }
      LocalDate chosen =
          reason == null ? fit(cfg, overrides, used, earliest, number(row.get("minutes"))) : null;
      if (chosen == null) {
        var out = new LinkedHashMap<String, Object>();
        out.put("taskId", row.get("id"));
        out.put("contentId", row.get("contentId"));
        out.put("aptitudeSetId", row.get("aptitudeSetId"));
        out.put("title", displayTitle(row));
        out.put("minutes", row.get("minutes"));
        out.put("reason", reason == null ? "INSUFFICIENT_DAILY_CAPACITY" : reason);
        unscheduled.add(out);
        shortfall += number(row.get("minutes"));
        blocked.add(entry.getKey());
      } else {
        var move = new LinkedHashMap<String, Object>();
        move.put("taskId", row.get("id"));
        move.put("editVersion", row.get("editVersion"));
        move.put("fromDate", row.get("scheduledDate"));
        move.put("toDate", chosen.toString());
        move.put("minutes", row.get("minutes"));
        move.put("title", displayTitle(row));
        moves.add(move);
        scheduled.put(entry.getKey(), chosen);
        used.merge(chosen, number(row.get("minutes")), Integer::sum);
      }
    }
    if (shortfall > 0)
      warnings.add(
          "Unfittable tasks keep their existing overdue or backlog dates. No task or note will be"
              + " discarded.");
    var out = new LinkedHashMap<String, Object>();
    out.put("moves", moves);
    out.put("proposedTasks", List.of());
    out.put("replacedTasks", List.of());
    out.put("replacedAutomaticCount", 0);
    out.put("unscheduled", unscheduled);
    out.put("preserved", preserved(kept));
    out.put("capacityMinutes", capacity);
    out.put("requiredMinutes", required);
    out.put("shortfallMinutes", shortfall);
    out.put("warnings", warnings);
    out.put("today", today(owner).toString());
    out.put("timezone", account(owner, false).get("timezone"));
    out.put("previewFingerprint", fingerprint(auth, cfg, out));
    return out;
  }

  private String displayTitle(Map<String, Object> row) {
    return Objects.toString(
        row.get("contentTitle"),
        Objects.toString(
            row.get("aptitudeTitle"), Objects.toString(row.get("customTitle"), "Study task")));
  }

  private void orderCatchup(
      String key,
      Map<String, Map<String, Object>> pending,
      LinkedHashMap<String, Map<String, Object>> ordered,
      Set<String> visiting,
      Authentication auth) {
    if (ordered.containsKey(key)) return;
    if (!visiting.add(key)) throw error(400, "Content prerequisites contain a cycle");
    var row = pending.get(key);
    if (row.get("contentId") != null) {
      try {
        for (String pre : contentNode(row.get("contentId").toString(), auth).prerequisites())
          if (pending.containsKey(pre)) orderCatchup(pre, pending, ordered, visiting, auth);
      } catch (org.springframework.web.server.ResponseStatusException ex) {
        if (ex.getStatusCode().value() != 404 && ex.getStatusCode().value() != 403) throw ex;
      }
    }
    visiting.remove(key);
    ordered.put(key, row);
  }

  @Transactional
  public Map<String, Object> rebalance(Authentication auth, Map<String, Object> body) {
    String owner = user(auth);
    account(owner, true);
    var preview = catchup(auth, body);
    checkFingerprint(body, preview, true);
    @SuppressWarnings("unchecked")
    var moves = (List<Map<String, Object>>) preview.get("moves");
    for (var move : moves)
      db.update(
          "update planner_tasks set"
              + " scheduled_date=?,manual=true,edit_version=edit_version+1,updated_at=? where"
              + " account_id=? and id=?",
          LocalDate.parse(move.get("toDate").toString()),
          nowUtc(),
          owner,
          move.get("taskId"));
    var result = snapshot(auth);
    result.put("unscheduled", preview.get("unscheduled"));
    result.put("warnings", preview.get("warnings"));
    return result;
  }

  public String calendar(Authentication auth, String from, String to) {
    String owner = user(auth);
    LocalDate begin = from.isEmpty() ? today(owner) : date(from, "from"),
        end = to.isEmpty() ? savedConfig(owner).target() : date(to, "to");
    if (end.isBefore(begin)
        || Duration.between(begin.atStartOfDay(), end.atStartOfDay()).toDays() > 730)
      throw error(400, "Calendar range must be ordered and at most two years");
    return PlannerCalendar.render(
        tasks(auth).stream()
            .filter(
                t ->
                    t.get("scheduledDate") != null
                        && !LocalDate.parse(t.get("scheduledDate").toString()).isBefore(begin)
                        && !LocalDate.parse(t.get("scheduledDate").toString()).isAfter(end))
            .toList(),
        clock.instant());
  }
}
