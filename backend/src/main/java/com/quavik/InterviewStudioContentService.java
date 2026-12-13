package com.quavik;

import static com.quavik.Db.*;
import static com.quavik.InterviewStudioValues.*;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Order(40)
public class InterviewStudioContentService implements ApplicationRunner {
  private final Db db;
  private final Clock clock;
  private final InterviewStudioEvaluationService evaluation;
  private final ThreadLocal<OffsetDateTime> seedTimestamp = new ThreadLocal<>();

  public InterviewStudioContentService(
      Db db, Clock clock, InterviewStudioEvaluationService evaluation) {
    this.db = db;
    this.clock = clock;
    this.evaluation = evaluation;
  }

  public Map<String, Object> evaluateRound(String owner, String sessionId, String roundId) {
    return evaluation.evaluate(owner, sessionId, roundId);
  }

  private OffsetDateTime time() {
    return seedTimestamp.get() != null
        ? seedTimestamp.get()
        : clock.instant().atOffset(ZoneOffset.UTC);
  }

  public Map<String, Object> catalogue() {
    return Map.of(
        "blueprints",
        db
            .rows(
                "select id from interview_studio_blueprints where publication='PUBLISHED' order by"
                    + " sort_order,id")
            .stream()
            .map(r -> published(r.get("id").toString()))
            .toList(),
        "resume",
        Map.of(
            "extensions",
            List.of("pdf", "docx"),
            "maxBytes",
            2097152,
            "maxPdfPages",
            20,
            "approvalRequired",
            true));
  }

  public Map<String, Object> blueprint(Map<String, Object> setup) {
    String id = setup.get("blueprintId") instanceof String s ? s : "backend-foundations";
    var value = published(id);
    if (setup.get("blueprintVersion") != null
        && number(setup.get("blueprintVersion"), 1, 100000, "blueprintVersion")
            != ((Number) value.get("version")).doubleValue())
      throw error(409, "Blueprint changed; review the published version");
    return value;
  }

  public Map<String, Object> approvedProfile(String owner, String id) {
    if (id == null || id.isBlank()) return Map.of();
    var profile = InterviewStudioProfileService.read(db, owner, uuid(id));
    if (!Boolean.TRUE.equals(profile.get("approved")))
      throw error(409, "Approve the profile before using it in an interview");
    var safe = new LinkedHashMap<String, Object>();
    for (String key :
        List.of(
            "version",
            "summary",
            "targetRole",
            "yearsExperience",
            "skills",
            "experience",
            "projects",
            "education")) safe.put(key, profile.get(key));
    return safe;
  }

  public Map<String, Object> published(String id) {
    var head =
        db.one(
            "select * from interview_studio_blueprints where id=? and publication='PUBLISHED'", id);
    return version(id, ((Number) head.get("liveVersion")).intValue());
  }

  public List<Map<String, Object>> adminList() {
    return db.rows("select id from interview_studio_blueprints order by sort_order,id").stream()
        .map(r -> admin(r.get("id").toString()))
        .toList();
  }

  public Map<String, Object> admin(String id) {
    var head = db.one("select * from interview_studio_blueprints where id=?", id);
    var value = new LinkedHashMap<>(version(id, ((Number) head.get("latestVersion")).intValue()));
    value.put("publication", head.get("publication"));
    value.put("liveVersion", head.get("liveVersion"));
    value.put(
        "hasUnpublishedChanges",
        !Objects.equals(head.get("liveVersion"), head.get("latestVersion")));
    return value;
  }

  public Map<String, Object> version(String id, int v) {
    var row =
        db.one(
            "select * from interview_studio_blueprint_versions where blueprint_id=? and version=?",
            id,
            v);
    var out = new LinkedHashMap<String, Object>();
    for (String key : List.of("title", "category", "level", "summary", "sourceLabel", "generic"))
      out.put(key, row.get(key));
    out.put("id", id);
    out.put("version", v);
    out.put("sourceUrl", row.get("sourceUrl"));
    out.put("sourceCheckedAt", row.get("sourceCheckedAt"));
    out.put(
        "rounds",
        db
            .rows(
                "select * from interview_studio_blueprint_rounds where blueprint_id=? and version=?"
                    + " order by position",
                id,
                v)
            .stream()
            .map(
                round -> {
                  var r = new LinkedHashMap<String, Object>();
                  for (String key :
                      List.of("position", "title", "taskKind", "minutes", "threshold", "prompt"))
                    r.put(key, round.get(key));
                  r.put(
                      "criteria",
                      db
                          .rows(
                              "select criterion_id as"
                                  + " id,title,description,weight,required,evidence_types from"
                                  + " interview_studio_rubric_criteria where blueprint_id=? and"
                                  + " version=? and round_position=? order by sort_order",
                              id,
                              v,
                              round.get("position"))
                          .stream()
                          .map(
                              c -> {
                                c.put(
                                    "evidenceTypes",
                                    Arrays.asList(c.get("evidenceTypes").toString().split(",")));
                                return c;
                              })
                          .toList());
                  return r;
                })
            .toList());
    return out;
  }

  @Transactional
  public Map<String, Object> save(
      String id, Map<String, Object> body, String actor, boolean create) {
    slug(id);
    validate(body);
    int version = 1;
    if (create) {
      if (db.count("select count(*) from interview_studio_blueprints where id=?", id) > 0)
        throw error(409, "Blueprint identifier already exists");
      db.update(
          "insert into"
              + " interview_studio_blueprints(id,latest_version,publication,sort_order,updated_at)"
              + " values(?,1,'DRAFT',0,?)",
          id,
          time());
    } else {
      var head = db.one("select * from interview_studio_blueprints where id=? for update", id);
      int expected = integer(body, "expectedVersion", 1, 100000);
      if (((Number) head.get("latestVersion")).intValue() != expected)
        throw error(409, "Blueprint changed; reload before saving");
      version = expected + 1;
      db.update(
          "update interview_studio_blueprints set latest_version=?,updated_at=? where id=?",
          version,
          time(),
          id);
    }
    insert(id, version, body);
    audit(actor, "STUDIO_BLUEPRINT_SAVED", id, version);
    return admin(id);
  }

  @Transactional
  public Map<String, Object> publish(
      String id, Map<String, Object> body, String actor, boolean archive) {
    keys(body, "expectedVersion");
    var head = db.one("select * from interview_studio_blueprints where id=? for update", id);
    int v = integer(body, "expectedVersion", 1, 100000);
    if (((Number) head.get("latestVersion")).intValue() != v)
      throw error(409, "Blueprint changed; reload before publication");
    if (!archive) validate(version(id, v));
    db.update(
        "update interview_studio_blueprints set publication=?,live_version=?,updated_at=? where"
            + " id=?",
        archive ? "ARCHIVED" : "PUBLISHED",
        archive ? head.get("liveVersion") : v,
        time(),
        id);
    audit(actor, archive ? "STUDIO_BLUEPRINT_ARCHIVED" : "STUDIO_BLUEPRINT_PUBLISHED", id, v);
    return admin(id);
  }

  private void audit(String owner, String action, String id, int version) {
    db.update(
        "insert into audit_events(id,actor_id,action,content_id,details,created_at)"
            + " values(?,?,?,?,?,?)",
        Db.id(),
        owner,
        action,
        id,
        "Blueprint version " + version,
        time());
  }

  private void insert(String id, int v, Map<String, Object> b) {
    db.update(
        "insert into"
            + " interview_studio_blueprint_versions(blueprint_id,version,title,category,level,summary,source_label,source_url,source_checked_at,generic,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?)",
        id,
        v,
        b.get("title"),
        b.get("category"),
        b.get("level"),
        b.get("summary"),
        b.get("sourceLabel"),
        blank(b.get("sourceUrl")),
        blank(b.get("sourceCheckedAt")),
        b.get("generic"),
        time());
    int p = 0;
    for (var r : objects(b.get("rounds"), 5)) {
      int position = ++p;
      db.update(
          "insert into"
              + " interview_studio_blueprint_rounds(blueprint_id,version,position,title,task_kind,minutes,threshold,prompt)"
              + " values(?,?,?,?,?,?,?,?)",
          id,
          v,
          position,
          r.get("title"),
          r.get("taskKind"),
          r.get("minutes"),
          r.get("threshold"),
          r.get("prompt"));
      int i = 0;
      for (var c : objects(r.get("criteria"), 8))
        db.update(
            "insert into"
                + " interview_studio_rubric_criteria(blueprint_id,version,round_position,criterion_id,title,description,weight,required,evidence_types,sort_order)"
                + " values(?,?,?,?,?,?,?,?,?,?)",
            id,
            v,
            position,
            c.get("id"),
            c.get("title"),
            c.get("description"),
            c.get("weight"),
            c.get("required"),
            String.join(",", strings(c.get("evidenceTypes"), 4, 30)),
            i++);
    }
  }

  static Object blank(Object value) {
    return value == null || value.toString().isBlank() ? null : value;
  }

  void validate(Map<String, Object> b) {
    text(b, "title", 160, true);
    choice(b, "category", "TECH", "MANAGEMENT", "GENERAL");
    choice(b, "level", "BEGINNER", "INTERMEDIATE", "ADVANCED");
    text(b, "summary", 3000, true);
    text(b, "sourceLabel", 300, true);
    boolean generic = bool(b, "generic");
    String source = text(b, "sourceUrl", 2000, false), date = text(b, "sourceCheckedAt", 10, false);
    if (!generic || !source.isBlank() || !date.isBlank()) {
      try {
        var uri = java.net.URI.create(source);
        if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null)
          throw new IllegalArgumentException();
        if (!generic || !date.isBlank()) java.time.LocalDate.parse(date);
      } catch (RuntimeException e) {
        throw error(400, "A factual blueprint needs an attributed HTTPS source and checked date");
      }
    }
    var rounds = objects(b.get("rounds"), 5);
    if (rounds.size() < 3) throw error(400, "Use three to five rounds");
    for (var r : rounds) {
      text(r, "title", 160, true);
      text(r, "prompt", 4000, true);
      choice(r, "taskKind", "CODE", "WHITEBOARD", "TEXT");
      integer(r, "minutes", 3, 120);
      number(r.get("threshold"), 0, 10, "threshold");
      var criteria = objects(r.get("criteria"), 8);
      if (criteria.size() < 3) throw error(400, "Each round needs three to eight rubric criteria");
      Set<String> ids = new HashSet<>();
      for (var c : criteria) {
        String cid = slug(text(c, "id", 80, true));
        if (!ids.add(cid)) throw error(400, "Duplicate criterion identifier");
        text(c, "title", 160, true);
        text(c, "description", 2000, true);
        integer(c, "weight", 1, 10);
        bool(c, "required");
        var types = strings(c.get("evidenceTypes"), 4, 30);
        if (types.isEmpty() || !Set.of("TRANSCRIPT", "CODE", "DIAGRAM", "TEXT").containsAll(types))
          throw error(400, "Unsupported evidence type");
      }
    }
  }

  @Override
  @Transactional
  public void run(ApplicationArguments args) {
    seedTimestamp.set(Db.now());
    try {
      int order = 0;
      for (String category : List.of("TECH", "MANAGEMENT", "GENERAL"))
        for (String level : List.of("BEGINNER", "INTERMEDIATE", "ADVANCED")) {
          String id =
              category.equals("TECH") && level.equals("BEGINNER")
                  ? "backend-foundations"
                  : category.toLowerCase(Locale.ROOT) + "-" + level.toLowerCase(Locale.ROOT);
          if (db.count("select count(*) from interview_studio_blueprints where id=?", id) > 0)
            continue;
          var seed = seed(category, level);
          validate(seed);
          db.update(
              "insert into"
                  + " interview_studio_blueprints(id,latest_version,live_version,publication,sort_order,updated_at)"
                  + " values(?,1,1,'PUBLISHED',?,?)",
              id,
              order++,
              time());
          insert(id, 1, seed);
        }
    } finally {
      seedTimestamp.remove();
    }
  }

  private Map<String, Object> seed(String category, String level) {
    String label =
        switch (category) {
          case "TECH" -> "Backend engineering";
          case "MANAGEMENT" -> "Engineering leadership";
          default -> "Structured problem discussion";
        };
    int count = level.equals("ADVANCED") ? 5 : level.equals("INTERMEDIATE") ? 4 : 3;
    var rounds = new ArrayList<Map<String, Object>>();
    for (int i = 0; i < count; i++) {
      boolean technical = category.equals("TECH");
      String kind = technical && i == 1 ? "CODE" : i == 2 ? "WHITEBOARD" : "TEXT";
      String title =
          switch (i) {
            case 0 -> "Frame the problem and clarify assumptions";
            case 1 ->
                technical
                    ? "Implement and explain an invariant"
                    : "Explain an owned decision with evidence";
            case 2 -> "Map dependencies and tradeoffs";
            case 3 -> "Respond to a changed constraint";
            default -> "Reflect on validation and monitoring";
          };
      var criteria = new ArrayList<Map<String, Object>>();
      String[][] anchors =
          category.equals("MANAGEMENT")
              ? new String[][] {
                {
                  "situation",
                  "Specific situation",
                  "Describe the constraint and your responsibility without naming real customers or"
                      + " employers."
                },
                {
                  "actions",
                  "Owned actions",
                  "Distinguish your decision from team actions and explain an alternative."
                },
                {
                  "evidence",
                  "Observable evidence",
                  "Describe a concrete result or explain clearly which outcome is unknown."
                },
                {
                  "reflection",
                  "Reflection and collaboration",
                  "Explain how you handled disagreement and what you would change; no personality"
                      + " or hiring inference."
                }
              }
              : new String[][] {
                {
                  "contract",
                  "Explicit contract",
                  "State inputs, outputs, assumptions and at least one boundary case."
                },
                {
                  "reasoning",
                  "Reasoned approach",
                  "Explain the mechanism or invariant and trace a concrete synthetic example."
                },
                {
                  "validation",
                  "Validation evidence",
                  "Distinguish proposed tests, observed output and verified execution; missing test"
                      + " evidence stays unassessed."
                },
                {
                  "tradeoffs",
                  "Tradeoffs and limits",
                  "Compare a valid alternative and describe a limitation or changed constraint."
                }
              };
      for (var a : anchors)
        criteria.add(
            Map.of(
                "id",
                a[0],
                "title",
                a[1],
                "description",
                a[2]
                    + " Scale: 0 no usable response, 2 assertion only, 5 partial reasoning, 8"
                    + " specific consistent evidence, 10 boundaries and tradeoffs addressed.",
                "weight",
                a[0].equals("reasoning") || a[0].equals("actions") ? 3 : 2,
                "required",
                true,
                "evidenceTypes",
                kind.equals("CODE")
                    ? List.of("TRANSCRIPT", "CODE")
                    : kind.equals("WHITEBOARD")
                        ? List.of("TRANSCRIPT", "DIAGRAM")
                        : List.of("TRANSCRIPT", "TEXT")));
      rounds.add(
          Map.of(
              "title",
              title,
              "taskKind",
              kind,
              "minutes",
              level.equals("BEGINNER") ? 12 : 18,
              "threshold",
              level.equals("BEGINNER") ? 5.5 : level.equals("INTERMEDIATE") ? 6.5 : 7.5,
              "prompt",
              title
                  + ". Use an original fictional example. "
                  + (technical
                      ? "Focus on Java/backend correctness, bounded resources and reproducible"
                          + " validation."
                      : "Focus on a concrete decision, explicit evidence and a thoughtful"
                          + " alternative.")
                  + " This is generic practice, not an employer's interview format.",
              "criteria",
              criteria));
    }
    return Map.of(
        "title",
        label + " · " + level.toLowerCase(Locale.ROOT),
        "category",
        category,
        "level",
        level,
        "summary",
        "An original provisional "
            + count
            + "-round practice blueprint. Progression thresholds are transparent practice"
            + " suggestions; they do not predict hiring outcomes.",
        "sourceLabel",
        "Original generic practice; no employer affiliation, frequency claim or verified company"
            + " process.",
        "sourceUrl",
        "",
        "sourceCheckedAt",
        "",
        "generic",
        true,
        "rounds",
        rounds);
  }
}
