package com.quavik;

import static com.quavik.Db.*;

import java.nio.file.*;
import java.time.*;
import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Server-graded knowledge checks, deliberately separate from coding verification. */
@Service
@Order(20)
public class AptitudePracticeService implements CommandLineRunner {
  static final String PROVENANCE = "SERVER_KNOWLEDGE_CHECK";
  private final Db db;
  private final AppProperties props;
  private final Clock clock;

  public AptitudePracticeService(Db db, AppProperties props, Clock clock) {
    this.db = db;
    this.props = props;
    this.clock = clock;
  }

  private OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  private int number(Object value) {
    return ((Number) value).intValue();
  }

  private static String identity(String value) {
    if (value == null || !value.matches("[a-z0-9][a-z0-9-]{1,99}"))
      throw error(400, "Invalid stable ID");
    return value;
  }

  private Map<String, Object> question(String id, int version) {
    var q =
        db.one(
            "select question_id as"
                + " id,version,title,section,topic,difficulty,minutes,prompt,answer_index as"
                + " answer,explanation from aptitude_question_versions where question_id=? and"
                + " version=?",
            id,
            version);
    q.put("questionId", id);
    q.put(
        "options",
        db
            .rows(
                "select option_text from aptitude_question_options where question_id=? and"
                    + " version=? order by position",
                id,
                version)
            .stream()
            .map(row -> row.get("optionText"))
            .toList());
    return q;
  }

  private Map<String, Object> safeQuestion(String id, int version) {
    var q = question(id, version);
    q.remove("answer");
    q.remove("explanation");
    return q;
  }

  @Override
  @Transactional
  @SuppressWarnings("unchecked")
  public void run(String... args) throws Exception {
    var path = Path.of(props.contentPath()).toAbsolutePath().resolveSibling("aptitude-tracks.json");
    var manifest = db.parse(Files.readString(path));
    strictInt(manifest.get("version"), 1, 100000);
    if (!(manifest.get("topics") instanceof List<?> topics)
        || topics.isEmpty()
        || topics.size() > 100) throw new IllegalStateException("Invalid aptitude track manifest");
    Set<String> seen = new HashSet<>();
    int order = 0;
    for (Object value : topics) {
      if (!(value instanceof Map<?, ?>)) throw new IllegalStateException("Invalid aptitude topic");
      var topic = (Map<String, Object>) value;
      String id = identity(required(topic, "id", 100)), section = required(topic, "section", 20);
      if (!seen.add(id) || !Set.of("QUANTITATIVE", "LOGICAL", "VERBAL").contains(section))
        throw new IllegalStateException("Invalid aptitude topic identity");
      saveTopic(
          id,
          section,
          required(topic, "title", 160),
          text(topic, "summary", 1000),
          text(topic, "resourceMarkdown", 20000),
          order++,
          "AUTHORED");
      int setOrder = 0;
      for (String key : List.of("practiceSets", "mockSets")) {
        if (!(topic.get(key) instanceof List<?> sets) || sets.size() > 50)
          throw new IllegalStateException("Invalid aptitude sets");
        for (Object raw : sets) {
          if (!(raw instanceof Map<?, ?>)) throw new IllegalStateException("Invalid aptitude set");
          var set = (Map<String, Object>) raw;
          String setId = identity(required(set, "id", 100));
          if (!seen.add(setId)) throw new IllegalStateException("Duplicate aptitude set");
          if (!(set.get("questionIds") instanceof List<?> refs)
              || refs.isEmpty()
              || refs.size() > 30) throw new IllegalStateException("Invalid aptitude references");
          var questions = new ArrayList<Map<String, Object>>();
          Set<String> unique = new HashSet<>();
          for (Object ref : refs) {
            if (!(ref instanceof String qid) || !unique.add(qid))
              throw new IllegalStateException("Duplicate aptitude question");
            var head =
                db.one("select live_version from aptitude_questions where id=?", identity(qid));
            var q = question(qid, number(head.get("liveVersion")));
            // Admin archives and section moves must survive restart. Keep the
            // authored historical reference; availability uses the live head.
            if (!section.equals(q.get("section"))) {
              var original =
                  db.one(
                      "select min(version) as version from aptitude_question_versions where"
                          + " question_id=? and section=?",
                      qid,
                      section);
              if (original.get("version") == null)
                throw new IllegalStateException("Aptitude section mismatch");
              q = question(qid, number(original.get("version")));
            }
            questions.add(q);
          }
          int duration = questions.stream().mapToInt(q -> number(q.get("minutes")) * 60).sum();
          if (set.get("durationMinutes") != null)
            duration = strictInt(set.get("durationMinutes"), 1, 240) * 60;
          saveSet(
              setId,
              id,
              required(set, "title", 160),
              text(set, "description", 1000),
              section,
              required(topic, "title", 160),
              key.equals("mockSets") ? "MOCK" : "PRACTICE",
              Math.min(14400, duration),
              key.equals("mockSets"),
              setOrder++,
              questions);
        }
      }
    }
    reconcilePublished();
  }

  private int strictInt(Object raw, int min, int max) {
    if (!(raw instanceof Integer || raw instanceof Long)
        || ((Number) raw).longValue() < min
        || ((Number) raw).longValue() > max) throw error(400, "Invalid whole-number setting");
    return ((Number) raw).intValue();
  }

  private void saveTopic(
      String id,
      String section,
      String title,
      String summary,
      String resource,
      int order,
      String source) {
    if (db.update(
            "update aptitude_practice_topics set"
                + " section=?,title=?,summary=?,resource_markdown=?,sort_order=? where id=?",
            section,
            title,
            summary,
            resource,
            order,
            id)
        == 0) {
      db.update(
          "insert into"
              + " aptitude_practice_topics(id,section,title,summary,resource_markdown,sort_order,source_kind)"
              + " values(?,?,?,?,?,?,?) on conflict do nothing",
          id,
          section,
          title,
          summary,
          resource,
          order,
          source);
      // A concurrent publisher may have inserted this shared topic after our
      // first UPDATE. ON CONFLICT preserves its transaction; apply the same
      // deterministic topic metadata after the winning insert commits.
      db.update(
          "update aptitude_practice_topics set"
              + " section=?,title=?,summary=?,resource_markdown=?,sort_order=? where id=?",
          section,
          title,
          summary,
          resource,
          order,
          id);
    }
  }

  private void saveSet(
      String id,
      String topic,
      String title,
      String description,
      String section,
      String topicTitle,
      String mode,
      int duration,
      boolean reused,
      int order,
      List<Map<String, Object>> questions) {
    var heads =
        db.rows("select current_version from aptitude_practice_sets where id=? for update", id);
    int previous = heads.isEmpty() ? 0 : number(heads.getFirst().get("currentVersion"));
    if (previous > 0) {
      var old = setVersion(id, previous);
      var refs = setQuestions(id, previous);
      boolean same =
          Objects.equals(old.get("title"), title)
              && Objects.equals(old.get("topicId"), topic)
              && Objects.equals(old.get("description"), description)
              && Objects.equals(old.get("section"), section)
              && Objects.equals(old.get("topicTitle"), topicTitle)
              && Objects.equals(old.get("mode"), mode)
              && number(old.get("durationSeconds")) == duration
              && Objects.equals(old.get("reusesQuestionPool"), reused)
              && refs.size() == questions.size();
      for (int i = 0; same && i < refs.size(); i++)
        same =
            Objects.equals(refs.get(i).get("questionId"), questions.get(i).get("id"))
                && number(refs.get(i).get("questionVersion"))
                    == number(questions.get(i).get("version"));
      db.update(
          "update aptitude_practice_sets set topic_id=?,sort_order=?,publication='PUBLISHED' where"
              + " id=?",
          topic,
          order,
          id);
      if (same) return;
    } else
      db.update(
          "insert into aptitude_practice_sets(id,topic_id,sort_order,publication)"
              + " values(?,?,?,'PUBLISHED')",
          id,
          topic,
          order);
    int version = previous + 1;
    db.update(
        "insert into"
            + " aptitude_practice_set_versions(set_id,version,title,description,section,topic_id,topic_title,mode,duration_seconds,reuses_question_pool,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?)",
        id,
        version,
        title,
        description,
        section,
        topic,
        topicTitle,
        mode,
        duration,
        reused,
        Db.now());
    int position = 0;
    for (var q : questions)
      db.update(
          "insert into"
              + " aptitude_practice_set_questions(set_id,set_version,position,question_id,question_version)"
              + " values(?,?,?,?,?)",
          id,
          version,
          position++,
          q.get("id"),
          q.get("version"));
    db.update("update aptitude_practice_sets set current_version=? where id=?", version, id);
  }

  /**
   * Called after question publication; new questions remain discoverable without invented
   * curricula.
   */
  @Transactional
  public void reconcilePublished() {
    for (var head :
        db.rows(
            "select id,live_version from aptitude_questions where publication='PUBLISHED' order by"
                + " sort_order,id")) {
      String qid = head.get("id").toString();
      var q = question(qid, number(head.get("liveVersion")));
      var memberships =
          db.rows(
              "select s.id,s.topic_id,s.sort_order,s.current_version from aptitude_practice_sets s"
                  + " join aptitude_practice_set_questions q on q.set_id=s.id and"
                  + " q.set_version=s.current_version join aptitude_practice_set_versions v on"
                  + " v.set_id=s.id and v.version=s.current_version where q.question_id=? and"
                  + " v.section=?",
              qid,
              q.get("section"));
      if (memberships.isEmpty()) {
        String topic =
            "additional-"
                + q.get("section").toString().toLowerCase(Locale.ROOT)
                + "-"
                + hash(q.get("topic").toString()).substring(0, 12);
        saveTopic(
            topic,
            q.get("section").toString(),
            q.get("topic").toString(),
            "Additional published questions maintained in the content studio.",
            "Practise these published questions and compare your reasoning with the authored"
                + " explanation after checking an answer.",
            1000,
            "ADDITIONAL");
        String set = "additional-" + hash(qid).substring(0, 28);
        saveSet(
            set,
            topic,
            q.get("title").toString(),
            "One published question. This is not a separately authored multi-question curriculum.",
            q.get("section").toString(),
            q.get("topic").toString(),
            "PRACTICE",
            number(q.get("minutes")) * 60,
            false,
            1000,
            List.of(q));
      } else
        for (var membership : memberships) {
          int current = number(membership.get("currentVersion"));
          String setId = membership.get("id").toString();
          var old = setVersion(setId, current);
          var refs = setQuestions(setId, current);
          var refreshed = new ArrayList<Map<String, Object>>();
          for (var ref : refs) {
            String id = ref.get("questionId").toString();
            var published =
                db.rows(
                    "select live_version from aptitude_questions where id=? and"
                        + " publication='PUBLISHED'",
                    id);
            var candidate =
                question(
                    id,
                    published.isEmpty()
                        ? number(ref.get("questionVersion"))
                        : number(published.getFirst().get("liveVersion")));
            refreshed.add(
                Objects.equals(candidate.get("section"), old.get("section"))
                    ? candidate
                    : question(id, number(ref.get("questionVersion"))));
          }
          saveSet(
              setId,
              membership.get("topicId").toString(),
              old.get("title").toString(),
              old.get("description").toString(),
              old.get("section").toString(),
              old.get("topicTitle").toString(),
              old.get("mode").toString(),
              number(old.get("durationSeconds")),
              Boolean.TRUE.equals(old.get("reusesQuestionPool")),
              number(membership.get("sortOrder")),
              refreshed);
        }
    }
  }

  private Map<String, Object> setVersion(String id, int version) {
    return db.one(
        "select * from aptitude_practice_set_versions where set_id=? and version=?", id, version);
  }

  private List<Map<String, Object>> setQuestions(String id, int version) {
    return db.rows(
        "select question_id,question_version,position from aptitude_practice_set_questions where"
            + " set_id=? and set_version=? order by position",
        id,
        version);
  }

  private boolean available(String id, int version) {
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

  private Map<String, Object> summary(String owner, Map<String, Object> head) {
    String id = head.get("id").toString();
    int version = number(head.get("currentVersion"));
    var raw = setVersion(id, version);
    var result = new LinkedHashMap<String, Object>();
    result.put("id", id);
    result.put("version", version);
    result.put("topicId", head.get("topicId"));
    for (String key :
        List.of(
            "title",
            "description",
            "section",
            "topicTitle",
            "mode",
            "durationSeconds",
            "reusesQuestionPool")) result.put(key, raw.get(key));
    var questions = setQuestions(id, version);
    result.put("questionCount", questions.size());
    result.put("questionIds", questions.stream().map(q -> q.get("questionId")).toList());
    result.put("progress", null);
    if (owner != null) {
      var sessions =
          db.rows(
              "select id,status,created_at from aptitude_practice_sessions where account_id=? and"
                  + " set_id=? order by created_at desc,id desc",
              owner,
              id);
      var progress = new LinkedHashMap<String, Object>();
      progress.put(
          "completedAttempts",
          sessions.stream().filter(s -> s.get("status").equals("COMPLETED")).count());
      progress.put(
          "bestCorrect",
          db.one(
                  "select max(n) as best from (select sum(case when i.correct=true then 1 else 0"
                      + " end) as n from aptitude_practice_session_items i join"
                      + " aptitude_practice_sessions s on s.id=i.session_id where s.account_id=?"
                      + " and s.set_id=? and s.status='COMPLETED' and s.set_version=? group by"
                      + " s.id) x",
                  owner,
                  id,
                  version)
              .get("best"));
      progress.put("latestSessionId", sessions.isEmpty() ? null : sessions.getFirst().get("id"));
      progress.put(
          "activeSessionId",
          sessions.stream()
              .filter(s -> !s.get("status").equals("COMPLETED"))
              .map(s -> s.get("id"))
              .findFirst()
              .orElse(null));
      result.put("progress", progress);
    }
    result.put("provenance", PROVENANCE);
    result.put("verifiedCoding", false);
    return result;
  }

  public Map<String, Object> catalogue(String owner, String section) {
    if (!section.isEmpty() && !Set.of("QUANTITATIVE", "LOGICAL", "VERBAL").contains(section))
      throw error(400, "Unknown aptitude section");
    var topics = new ArrayList<Map<String, Object>>();
    for (var topic : db.rows("select * from aptitude_practice_topics order by sort_order,id")) {
      if (!section.isEmpty() && !section.equals(topic.get("section"))) continue;
      var sets =
          db
              .rows(
                  "select * from aptitude_practice_sets where topic_id=? and"
                      + " publication='PUBLISHED' order by sort_order,id",
                  topic.get("id"))
              .stream()
              .filter(s -> available(s.get("id").toString(), number(s.get("currentVersion"))))
              .map(s -> summary(owner, s))
              .toList();
      if (sets.isEmpty()) continue;
      var item = new LinkedHashMap<String, Object>();
      for (String key : List.of("id", "section", "title", "summary", "resourceMarkdown"))
        item.put(key, topic.get(key));
      item.put("description", topic.get("summary"));
      item.put("sets", sets);
      item.put(
          "practiceSets", sets.stream().filter(s -> s.get("mode").equals("PRACTICE")).toList());
      item.put("mockSets", sets.stream().filter(s -> s.get("mode").equals("MOCK")).toList());
      var refs = topicQuestions(sets);
      putProgress(item, owner, refs);
      topics.add(item);
    }
    var tracks = new ArrayList<Map<String, Object>>();
    for (String name : List.of("QUANTITATIVE", "LOGICAL", "VERBAL")) {
      var members = topics.stream().filter(t -> t.get("section").equals(name)).toList();
      if (members.isEmpty()) continue;
      var track = new LinkedHashMap<String, Object>();
      track.put("id", name.toLowerCase(Locale.ROOT));
      track.put("section", name);
      track.put(
          "title",
          switch (name) {
            case "QUANTITATIVE" -> "Quantitative aptitude";
            case "LOGICAL" -> "Logical reasoning";
            default -> "Verbal reasoning";
          });
      track.put("description", "Original authored questions, practice sets and mock sessions.");
      track.put("topics", members);
      var refs = new LinkedHashMap<String, Integer>();
      for (var topic : members) {
        @SuppressWarnings("unchecked")
        var sets = (List<Map<String, Object>>) topic.get("sets");
        refs.putAll(topicQuestions(sets));
      }
      putProgress(track, owner, refs);
      tracks.add(track);
    }
    return Map.of(
        "tracks", tracks, "topics", topics, "provenance", PROVENANCE, "verifiedCoding", false);
  }

  private Map<String, Integer> topicQuestions(List<Map<String, Object>> sets) {
    var result = new LinkedHashMap<String, Integer>();
    for (var set : sets)
      for (var q : setQuestions(set.get("id").toString(), number(set.get("version"))))
        result.put(q.get("questionId").toString(), number(q.get("questionVersion")));
    return result;
  }

  private void putProgress(Map<String, Object> out, String owner, Map<String, Integer> refs) {
    out.put("questionCount", refs.size());
    out.put("completedCount", null);
    out.put("progress", null);
    if (owner == null) return;
    int correct = 0;
    for (var entry : refs.entrySet())
      if (db.count(
              "select count(*) from aptitude_attempts a join aptitude_questions q on"
                  + " q.id=a.question_id where a.account_id=? and a.question_id=? and"
                  + " a.question_version=q.live_version and q.publication='PUBLISHED' and"
                  + " a.correct=true",
              owner,
              entry.getKey())
          > 0) correct++;
    out.put("completedCount", correct);
    out.put("progress", Map.of("questionCount", refs.size(), "completedCount", correct));
  }

  public Map<String, Object> set(String owner, String id) {
    var head =
        db.one(
            "select * from aptitude_practice_sets where id=? and publication='PUBLISHED'",
            identity(id));
    int version = number(head.get("currentVersion"));
    if (!available(id, version)) throw error(404, "Set is unavailable");
    var result = summary(owner, head);
    result.put(
        "questions",
        setQuestions(id, version).stream()
            .map(
                q -> safeQuestion(q.get("questionId").toString(), number(q.get("questionVersion"))))
            .toList());
    return result;
  }

  private Map<String, Object> owned(String owner, String id, boolean lock) {
    // Lock only this owner's mutable session. Locking the joined immutable set
    // rows would invert the account/start lock order across concurrent sessions.
    if (lock)
      db.one(
          "select id from aptitude_practice_sessions where account_id=? and id=? for update",
          owner,
          id);
    return db.one(
        "select s.*,v.title,v.section,v.topic_title,v.mode,v.duration_seconds,v.topic_id from"
            + " aptitude_practice_sessions s join aptitude_practice_set_versions v on"
            + " v.set_id=s.set_id and v.version=s.set_version join aptitude_practice_sets p on"
            + " p.id=s.set_id where s.account_id=? and s.id=?",
        owner,
        id);
  }

  private long elapsed(Map<String, Object> s) {
    long millis = ((Number) s.get("elapsedMillis")).longValue();
    if (s.get("status").equals("ACTIVE"))
      millis +=
          Math.max(
              0,
              Duration.between(Instant.parse(s.get("activeSince").toString()), clock.instant())
                  .toMillis());
    return Math.min(number(s.get("durationSeconds")) * 1000L, millis);
  }

  private Map<String, Object> detail(Map<String, Object> s) {
    var out = new LinkedHashMap<String, Object>();
    for (String key :
        List.of(
            "id",
            "setId",
            "setVersion",
            "title",
            "section",
            "topicId",
            "topicTitle",
            "mode",
            "status",
            "durationSeconds",
            "createdAt",
            "updatedAt",
            "completedAt",
            "retakeOf")) out.put(key, s.get(key));
    long millis = elapsed(s), seconds = millis / 1000;
    out.put("elapsedSeconds", seconds);
    out.put("remainingSeconds", Math.max(0, number(s.get("durationSeconds")) - seconds));
    out.put("timedOut", millis >= number(s.get("durationSeconds")) * 1000L);
    out.put("provenance", PROVENANCE);
    out.put("verifiedCoding", false);
    var items =
        db.rows(
            "select * from aptitude_practice_session_items where session_id=? order by position",
            s.get("id"));
    var questions = new ArrayList<Map<String, Object>>();
    boolean complete = s.get("status").equals("COMPLETED");
    for (var entry : items) {
      String qid = entry.get("questionId").toString();
      var q = safeQuestion(qid, number(entry.get("questionVersion")));
      q.put("selected", entry.get("selectedOption"));
      q.put("checked", entry.get("checkedAt") != null);
      q.put("position", entry.get("position"));
      if (complete || (s.get("mode").equals("PRACTICE") && entry.get("checkedAt") != null)) {
        var raw = question(qid, number(entry.get("questionVersion")));
        q.put(
            "feedback",
            Map.of(
                "correct",
                Boolean.TRUE.equals(entry.get("correct")),
                "answer",
                raw.get("answer"),
                "explanation",
                raw.get("explanation")));
      }
      questions.add(q);
    }
    out.put("questions", questions);
    out.put("answeredCount", items.stream().filter(q -> q.get("selectedOption") != null).count());
    out.put("checkedCount", items.stream().filter(q -> q.get("checkedAt") != null).count());
    out.put("result", null);
    if (complete)
      out.put(
          "result",
          Map.of(
              "correct",
              items.stream().filter(q -> Boolean.TRUE.equals(q.get("correct"))).count(),
              "total",
              items.size(),
              "unanswered",
              items.stream().filter(q -> q.get("selectedOption") == null).count(),
              "provenance",
              PROVENANCE,
              "verifiedCoding",
              false));
    return out;
  }

  public Map<String, Object> session(String owner, String id) {
    return detail(owned(owner, id, false));
  }

  public Map<String, Object> sessions(String owner, String setId, int page) {
    if (page < 0 || page > 10000) throw error(400, "Invalid page");
    var args = new ArrayList<Object>();
    args.add(owner);
    String condition = "account_id=?";
    if (!setId.isEmpty()) {
      condition += " and set_id=?";
      args.add(identity(setId));
    }
    int total =
        db.count(
            "select count(*) from aptitude_practice_sessions where " + condition, args.toArray());
    args.add(20);
    args.add(page * 20);
    var list =
        db
            .rows(
                "select id from aptitude_practice_sessions where "
                    + condition
                    + " order by created_at desc,id desc limit ? offset ?",
                args.toArray())
            .stream()
            .map(
                row -> {
                  var s = owned(owner, row.get("id").toString(), false);
                  var result = new LinkedHashMap<String, Object>();
                  for (String key :
                      List.of(
                          "id",
                          "setId",
                          "setVersion",
                          "title",
                          "section",
                          "mode",
                          "status",
                          "createdAt",
                          "completedAt")) result.put(key, s.get(key));
                  result.put("elapsedSeconds", elapsed(s) / 1000);
                  return result;
                })
            .toList();
    return Map.of("items", list, "total", total, "page", page, "size", 20);
  }

  @Transactional
  public Map<String, Object> start(String owner, String setId, String request, String retake) {
    identity(setId);
    if (request == null || !request.matches("[A-Za-z0-9_-]{8,80}"))
      throw error(400, "Invalid clientRequestId");
    db.one("select id from accounts where id=? for update", owner);
    var previous =
        db.rows(
            "select id,set_id,retake_of from aptitude_practice_sessions where account_id=? and"
                + " client_request_id=?",
            owner,
            request);
    if (!previous.isEmpty()) {
      var old = previous.getFirst();
      if (!setId.equals(old.get("setId")) || !Objects.equals(retake, old.get("retakeOf")))
        throw error(409, "This request ID was already used for a different session");
      return session(owner, old.get("id").toString());
    }
    if (db.count(
            "select count(*) from aptitude_practice_sessions where account_id=? and created_at>=?",
            owner,
            time().minusDays(1))
        >= 30) throw error(429, "Daily session limit reached");
    if (db.count(
            "select count(*) from aptitude_practice_sessions where account_id=? and"
                + " status<>'COMPLETED'",
            owner)
        >= 5) throw error(429, "Finish existing sessions before starting another");
    var safe = set(owner, setId);
    int version = number(safe.get("version"));
    String sessionId = id();
    var now = time();
    db.update(
        "insert into"
            + " aptitude_practice_sessions(id,account_id,set_id,set_version,client_request_id,retake_of,status,elapsed_millis,active_since,created_at,updated_at)"
            + " values(?,?,?,?,?,?,'ACTIVE',0,?,?,?)",
        sessionId,
        owner,
        setId,
        version,
        request,
        retake,
        now,
        now,
        now);
    for (var q : setQuestions(setId, version))
      db.update(
          "insert into"
              + " aptitude_practice_session_items(session_id,position,question_id,question_version)"
              + " values(?,?,?,?)",
          sessionId,
          q.get("position"),
          q.get("questionId"),
          q.get("questionVersion"));
    return session(owner, sessionId);
  }

  @Transactional
  public Map<String, Object> retake(String owner, String id, String request) {
    var old = owned(owner, id, false);
    if (!old.get("status").equals("COMPLETED"))
      throw error(409, "Submit this session before retaking it");
    return start(owner, old.get("setId").toString(), request, id);
  }

  private void active(Map<String, Object> s) {
    if (!s.get("status").equals("ACTIVE"))
      throw error(409, "Resume an active session before changing answers");
    if (elapsed(s) >= number(s.get("durationSeconds")) * 1000L)
      throw error(409, "The time limit has ended. Submit the saved answers.");
  }

  @Transactional
  public Map<String, Object> answer(String owner, String id, String qid, Integer selected) {
    var s = owned(owner, id, true);
    active(s);
    var item =
        db.one(
            "select checked_at from aptitude_practice_session_items where session_id=? and"
                + " question_id=?",
            id,
            qid);
    if (item.get("checkedAt") != null)
      throw error(409, "A checked answer is immutable; retake to try again");
    db.update(
        "update aptitude_practice_session_items set selected_option=? where session_id=? and"
            + " question_id=?",
        selected,
        id,
        qid);
    db.update("update aptitude_practice_sessions set updated_at=? where id=?", time(), id);
    return session(owner, id);
  }

  @Transactional
  public Map<String, Object> check(String owner, String id, String qid) {
    var s = owned(owner, id, true);
    if (!s.get("mode").equals("PRACTICE"))
      throw error(409, "Mock feedback is available only after submission");
    var item =
        db.one(
            "select * from aptitude_practice_session_items where session_id=? and question_id=?",
            id,
            qid);
    if (item.get("checkedAt") != null) return detail(s);
    active(s);
    if (item.get("selectedOption") == null) throw error(400, "Choose an answer before checking it");
    grade(owner, id, item);
    return session(owner, id);
  }

  private void grade(String owner, String id, Map<String, Object> item) {
    if (item.get("checkedAt") != null) return;
    String attempt = null;
    boolean correct = false;
    var now = time();
    if (item.get("selectedOption") != null) {
      db.one("select id from accounts where id=? for update", owner);
      if (db.count(
              "select count(*) from aptitude_attempts where account_id=? and attempted_at>=?",
              owner,
              now.minusDays(1))
          >= 300) throw error(429, "Daily aptitude attempt limit reached");
      var q = question(item.get("questionId").toString(), number(item.get("questionVersion")));
      correct = number(q.get("answer")) == number(item.get("selectedOption"));
      attempt = id();
      db.update(
          "insert into"
              + " aptitude_attempts(id,account_id,question_id,question_version,selected_option,correct,attempted_at)"
              + " values(?,?,?,?,?,?,?)",
          attempt,
          owner,
          item.get("questionId"),
          item.get("questionVersion"),
          item.get("selectedOption"),
          correct,
          now);
    }
    db.update(
        "update aptitude_practice_session_items set checked_at=?,correct=?,attempt_id=? where"
            + " session_id=? and question_id=?",
        now,
        correct,
        attempt,
        id,
        item.get("questionId"));
  }

  @Transactional
  public Map<String, Object> action(String owner, String id, String action) {
    var s = owned(owner, id, true);
    if (s.get("status").equals("COMPLETED")) {
      if (action.equals("submit")) return detail(s);
      throw error(409, "This session is completed");
    }
    long elapsed = elapsed(s);
    if (action.equals("submit")) {
      for (var item :
          db.rows(
              "select * from aptitude_practice_session_items where session_id=? order by position",
              id)) grade(owner, id, item);
      db.update(
          "update aptitude_practice_sessions set"
              + " status='COMPLETED',elapsed_millis=?,active_since=null,updated_at=?,completed_at=?"
              + " where id=?",
          elapsed,
          time(),
          time(),
          id);
    } else if (action.equals("pause")) {
      if (s.get("status").equals("ACTIVE"))
        db.update(
            "update aptitude_practice_sessions set"
                + " status='PAUSED',elapsed_millis=?,active_since=null,updated_at=? where id=?",
            elapsed,
            time(),
            id);
    } else if (action.equals("resume")) {
      if (elapsed >= number(s.get("durationSeconds")) * 1000L)
        throw error(409, "The time limit has ended. Submit the saved answers.");
      if (s.get("status").equals("PAUSED"))
        db.update(
            "update aptitude_practice_sessions set status='ACTIVE',active_since=?,updated_at=?"
                + " where id=?",
            time(),
            time(),
            id);
    } else throw error(400, "Unsupported session action");
    return session(owner, id);
  }
}
