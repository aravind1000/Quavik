package com.quavik;

import static com.quavik.Db.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** The database, never the model or browser, owns progression, time, credits and task authority. */
@Service
public class InterviewStudioService {
  public record Changed(String session) {}

  private final Db db;
  private final Clock clock;
  private final TransactionTemplate tx;
  private final InterviewStudioContentService content;
  private final InterviewCreditService credits;
  private final GeminiInterviewSettings settings;
  private final InterviewWorkspaceService boards;
  private final ApplicationEventPublisher events;
  private final InterviewStudioEvaluationService evaluation;
  private final ThreadPoolExecutor jobs =
      new ThreadPoolExecutor(
          2,
          2,
          0,
          TimeUnit.SECONDS,
          new ArrayBlockingQueue<>(16),
          Thread.ofVirtual().factory(),
          new ThreadPoolExecutor.AbortPolicy());

  public InterviewStudioService(
      Db db,
      Clock clock,
      PlatformTransactionManager manager,
      InterviewStudioContentService content,
      InterviewCreditService credits,
      GeminiInterviewSettings settings,
      InterviewWorkspaceService boards,
      ApplicationEventPublisher events,
      InterviewStudioEvaluationService evaluation) {
    this.db = db;
    this.clock = clock;
    tx = new TransactionTemplate(manager);
    this.content = content;
    this.credits = credits;
    this.settings = settings;
    this.boards = boards;
    this.events = events;
    this.evaluation = evaluation;
  }

  OffsetDateTime time() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  static int integer(Object value, int min, int max) {
    if (!(value instanceof Number n)
        || n.doubleValue() != n.intValue()
        || n.intValue() < min
        || n.intValue() > max) throw error(400, "Invalid whole number");
    return n.intValue();
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> map(Object o) {
    if (!(o instanceof Map<?, ?>)) throw error(400, "Expected an object");
    return (Map<String, Object>) o;
  }

  static String str(Object o, int max) {
    if (!(o instanceof String s) || s.length() > max || s.indexOf('\0') >= 0)
      throw error(400, "Invalid text");
    return s;
  }

  static String choice(Object o, String... options) {
    String s = str(o, 100);
    if (!List.of(options).contains(s)) throw error(400, "Unsupported interview option");
    return s;
  }

  static String key(Map<String, Object> b) {
    String s = str(b.get("clientRequestId"), 100);
    if (!s.matches("[A-Za-z0-9_-]{8,100}")) throw error(400, "Use a stable request identifier");
    return s;
  }

  Map<String, Object> owned(String owner, String session, boolean lock) {
    return db.one(
        "select * from ai_interview_sessions where id=? and account_id=? and deleted_at is null"
            + (lock ? " for update" : ""),
        session,
        owner);
  }

  Map<String, Object> round(Map<String, Object> s) {
    return db.one(
        "select * from ai_interview_rounds where session_id=? and position=?",
        s.get("id"),
        s.get("currentRound"));
  }

  public Map<String, Object> catalogue() {
    var out = new LinkedHashMap<>(content.catalogue());
    out.put("categories", List.of("TECH", "MANAGEMENT", "GENERAL"));
    out.put("companies", List.of("Generic company-style practice", "Custom company"));
    out.put(
        "roles",
        Map.of(
            "TECH",
            List.of("Backend engineer", "Software engineer", "Data engineer"),
            "MANAGEMENT",
            List.of("Engineering manager", "Product manager", "Team lead"),
            "GENERAL",
            List.of("Graduate", "Operations associate", "Business analyst")));
    out.put(
        "capabilities",
        Map.of(
            "liveConfigured",
            settings.configured(),
            "reason",
            settings.reason(),
            "provider",
            "GEMINI",
            "liveModel",
            settings.liveModel(),
            "textModel",
            settings.textModel(),
            "language",
            List.of("en"),
            "audioInputRate",
            16000,
            "audioOutputRate",
            24000,
            "maxAudioBytes",
            6400,
            "runner",
            Map.of(
                "configured",
                false,
                "languages",
                List.of(),
                "reason",
                "Trusted execution not configured. Browser practice output is local and"
                    + " unverified.")));
    return out;
  }

  public Map<String, Object> create(String owner, Map<String, Object> body) {
    return tx.execute(
        status -> {
          db.one("select id from accounts where id=? for update", owner);
          String request = key(body), fingerprint = hash(db.stringify(body));
          var existing =
              db.rows(
                  "select id,create_hash,deleted_at from ai_interview_sessions where account_id=?"
                      + " and create_key=?",
                  owner,
                  request);
          if (!existing.isEmpty()) {
            if (!existing.getFirst().get("createHash").equals(fingerprint))
              throw error(409, "Request identifier was already used for different setup");
            return detail(owner, existing.getFirst().get("id").toString());
          }
          if (db.count(
                  "select count(*) from ai_interview_sessions where account_id=? and deleted_at is"
                      + " null and status not in ('COMPLETED','ABANDONED')",
                  owner)
              >= 20) throw error(429, "Finish or delete an existing interview first");
          Map<String, Object> setup = cleanSetup(map(body.get("setup")));
          Map<String, Object> blueprint = content.blueprint(setup);
          if (!Objects.equals(blueprint.get("category"), setup.get("category")))
            throw error(400, "Choose a blueprint for the selected category");
          if (!Objects.equals(blueprint.get("level"), setup.get("difficulty")))
            throw error(400, "Choose a blueprint matching the selected difficulty");
          String profile = setup.get("profileId") instanceof String p && !p.isBlank() ? p : null;
          setup.put("approvedProfileSnapshot", content.approvedProfile(owner, profile));
          setup.put("selectionSeed", id());
          setup.put(
              "templateNotice",
              "Illustrative, original company-style simulation. Real processes vary by role, team,"
                  + " location and date; no affiliation or official hiring decision.");
          String session = id();
          String title = setup.get("role") + " · " + setup.get("company");
          if (title.length() > 160) title = title.substring(0, 160);
          db.update(
              "insert into"
                  + " ai_interview_sessions(id,account_id,title,status,version,setup_json,blueprint_json,profile_id,current_round,next_sequence,ai_consent,created_at,updated_at,create_key,create_hash,media_policy)"
                  + " values(?,?,?,'READY',0,?,?,?,0,1,?,?,?,?,?,'CAMERA_MIC_REQUIRED')",
              session,
              owner,
              title,
              db.stringify(setup),
              db.stringify(blueprint),
              profile,
              Boolean.TRUE.equals(body.get("aiConsent")),
              time(),
              time(),
              request,
              fingerprint);
          @SuppressWarnings("unchecked")
          var rounds = (List<Map<String, Object>>) blueprint.get("rounds");
          int selected = integer(setup.getOrDefault("selectedRound", 0), 0, rounds.size() - 1);
          List<Map<String, Object>> chosen =
              setup.get("journeyMode").equals("ROUND") ? List.of(rounds.get(selected)) : rounds;
          int total = chosen.stream().mapToInt(r -> ((Number) r.get("minutes")).intValue()).sum();
          int budget = integer(setup.get("durationMinutes"), 5, 120) * 60;
          int left = budget;
          for (int i = 0; i < chosen.size(); i++) {
            var r = chosen.get(i);
            int seconds =
                i == chosen.size() - 1
                    ? left
                    : 60
                        + (int)
                            Math.floor(
                                (double) ((Number) r.get("minutes")).intValue()
                                    / total
                                    * (budget - chosen.size() * 60));
            left -= seconds;
            insertRound(session, i, r, seconds, false);
          }
          event(
              session,
              null,
              "SESSION_CREATED",
              "SYSTEM",
              "Private practice room created. Camera and microphone readiness are required; camera"
                  + " stays local and is never scored.",
              Map.of(
                  "blueprintId", blueprint.get("id"), "blueprintVersion", blueprint.get("version")),
              null);
          return detail(owner, session);
        });
  }

  private Map<String, Object> cleanSetup(Map<String, Object> b) {
    var out = new LinkedHashMap<String, Object>();
    out.put(
        "category", choice(b.getOrDefault("category", "TECH"), "TECH", "MANAGEMENT", "GENERAL"));
    for (String k : List.of("company", "role", "experience"))
      out.put(
          k,
          str(
                  b.getOrDefault(
                      k,
                      k.equals("company")
                          ? "Generic company-style practice"
                          : k.equals("role") ? "Backend engineer" : "1–4 years"),
                  120)
              .trim());
    out.put(
        "difficulty",
        choice(b.getOrDefault("difficulty", "BEGINNER"), "BEGINNER", "INTERMEDIATE", "ADVANCED"));
    out.put(
        "codingLanguage",
        choice(
            b.getOrDefault("codingLanguage", "java"),
            "java",
            "python",
            "javascript",
            "typescript",
            "sql"));
    out.put("language", choice(b.getOrDefault("language", "en"), "en"));
    out.put("mode", choice(b.getOrDefault("mode", "SIMULATION"), "SIMULATION", "COACHING"));
    out.put("journeyMode", choice(b.getOrDefault("journeyMode", "FULL"), "FULL", "ROUND"));
    out.put("durationMinutes", integer(b.getOrDefault("durationMinutes", 30), 5, 120));
    out.put("selectedRound", integer(b.getOrDefault("selectedRound", 0), 0, 8));
    out.put("jobDescription", str(b.getOrDefault("jobDescription", ""), 10000));
    out.put("profileId", str(b.get("profileId") == null ? "" : b.get("profileId"), 36));
    if (b.containsKey("blueprintId")) out.put("blueprintId", str(b.get("blueprintId"), 100));
    else
      out.put(
          "blueprintId",
          out.get("category").equals("TECH") && out.get("difficulty").equals("BEGINNER")
              ? "backend-foundations"
              : out.get("category").toString().toLowerCase(Locale.ROOT)
                  + "-"
                  + out.get("difficulty").toString().toLowerCase(Locale.ROOT));
    if (b.containsKey("blueprintVersion"))
      out.put("blueprintVersion", integer(b.get("blueprintVersion"), 1, 100000));
    if (!(b.getOrDefault("targetSkills", List.of()) instanceof List<?> skills)
        || skills.size() > 12) throw error(400, "Choose up to twelve skills");
    out.put("targetSkills", skills.stream().map(v -> str(v, 80)).toList());
    if (Boolean.TRUE.equals(b.get("typingAccommodation")))
      throw error(
          400,
          "New interviews require camera and microphone readiness; typing-only joining is"
              + " unavailable");
    out.put("typingAccommodation", false);
    return out;
  }

  private void insertRound(
      String session, int position, Map<String, Object> r, int seconds, boolean override) {
    var task = new LinkedHashMap<String, Object>();
    task.put("kind", r.get("taskKind"));
    task.put("prompt", r.get("prompt"));
    task.put("blueprintPosition", r.get("position"));
    task.put("threshold", r.get("threshold"));
    task.putAll(
        task(
            r.get("taskKind").toString(),
            db.parse(
                    db.one("select setup_json from ai_interview_sessions where id=?", session)
                        .get("setupJson")
                        .toString())
                .getOrDefault("codingLanguage", "java")
                .toString()));
    db.update(
        "insert into"
            + " ai_interview_rounds(id,session_id,position,title,status,active_seconds,max_seconds,task_kind,current_question,rubric_json,task_json,practice_override)"
            + " values(?,?,?,?,'READY',0,?,'INTRO',?,?,?,?)",
        id(),
        session,
        position,
        r.get("title"),
        seconds,
        r.get("prompt"),
        db.stringify(r.get("criteria")),
        db.stringify(task),
        override);
  }

  public Map<String, Object> sessions(String owner, int page, int size) {
    if (page < 0 || page > 1000 || size < 1 || size > 50) throw error(400, "Invalid pagination");
    return Map.of(
        "items",
        db.rows(
            "select id,title,status,version,current_round,created_at,updated_at from"
                + " ai_interview_sessions where account_id=? and deleted_at is null order by"
                + " created_at desc limit ? offset ?",
            owner,
            size,
            page * size),
        "total",
        db.count(
            "select count(*) from ai_interview_sessions where account_id=? and deleted_at is null",
            owner));
  }

  public Map<String, Object> detail(String owner, String session) {
    var s = owned(owner, session, false);
    var out = new LinkedHashMap<String, Object>();
    for (String k :
        List.of("id", "title", "status", "version", "createdAt", "updatedAt", "failureCode"))
      out.put(k, s.get(k));
    out.put("setup", db.parse(s.get("setupJson").toString()));
    var media = new LinkedHashMap<String, Object>();
    media.put("policy", s.get("mediaPolicy"));
    media.put("required", mediaRequired(s));
    media.put("cameraRequired", mediaRequired(s));
    media.put("microphoneRequired", mediaRequired(s));
    media.put("lastConfirmedAt", round(s).get("mediaConfirmedAt"));
    media.put(
        "notice",
        "Readiness is reported by your browser, not physically verified by the server. Camera stays"
            + " local and is never scored.");
    out.put("mediaRequirements", media);
    out.put("blueprint", db.parse(s.get("blueprintJson").toString()));
    out.put("currentRoundIndex", s.get("currentRound"));
    var rows =
        db
            .rows("select * from ai_interview_rounds where session_id=? order by position", session)
            .stream()
            .map(this::roundView)
            .toList();
    out.put("rounds", rows);
    out.put(
        "currentRound",
        rows.stream()
            .filter(r -> r.get("position").equals(s.get("currentRound")))
            .findFirst()
            .orElse(rows.getFirst()));
    out.put(
        "artifacts",
        db
            .rows(
                "select id,round_id,kind,content,version,updated_at from ai_interview_artifacts"
                    + " where session_id=? order by created_at",
                session)
            .stream()
            .map(
                r -> {
                  r.put("content", db.parse(r.get("content").toString()));
                  return r;
                })
            .toList());
    out.put(
        "events",
        eventRows(session, Math.max(0, ((Number) s.get("nextSequence")).longValue() - 201), 200));
    out.put("provider", Map.of("configured", settings.configured(), "reason", settings.reason()));
    out.put(
        "creditQuote",
        credits.quoteForRound(
            owner,
            round(s).get("id").toString(),
            ((Number) round(s).get("maxSeconds")).intValue()));
    return out;
  }

  private Map<String, Object> roundView(Map<String, Object> r) {
    var out = new LinkedHashMap<String, Object>();
    for (String k :
        List.of(
            "id",
            "position",
            "title",
            "status",
            "activeSeconds",
            "maxSeconds",
            "taskKind",
            "currentQuestion",
            "outcome",
            "practiceOverride")) out.put(k, r.get(k));
    out.put("task", db.parse(r.get("taskJson").toString()));
    out.put("rubric", db.json.readValue(r.get("rubricJson").toString(), List.class));
    out.put(
        "evaluation",
        r.get("evaluationJson") == null ? null : db.parse(r.get("evaluationJson").toString()));
    return out;
  }

  public Map<String, Object> eventPage(String owner, String session, long after) {
    owned(owner, session, false);
    if (after < 0) throw error(400, "Invalid event cursor");
    var rows = eventRows(session, after, 200);
    return Map.of(
        "items", rows, "lastSequence", rows.isEmpty() ? after : rows.getLast().get("sequence"));
  }

  private List<Map<String, Object>> eventRows(String session, long after, int limit) {
    return db
        .rows(
            "select id,sequence_no as sequence,kind,role,text_content as text,payload,created_at"
                + " from ai_interview_events where session_id=? and sequence_no>? order by"
                + " sequence_no limit ?",
            session,
            after,
            limit)
        .stream()
        .map(
            r -> {
              r.put("payload", db.parse(r.get("payload").toString()));
              return r;
            })
        .toList();
  }

  void event(
      String session,
      String round,
      String kind,
      String role,
      String text,
      Map<String, Object> payload,
      String providerKey) {
    if (providerKey != null
        && db.count(
                "select count(*) from ai_interview_events where session_id=? and"
                    + " provider_event_id=?",
                session,
                providerKey)
            > 0) return;
    var s =
        db.one("select next_sequence from ai_interview_sessions where id=? for update", session);
    long sequence = ((Number) s.get("nextSequence")).longValue();
    if (sequence > 4000)
      throw error(429, "Interview event limit reached; end this interview and start a new attempt");
    db.update(
        "insert into"
            + " ai_interview_events(id,session_id,round_id,sequence_no,kind,role,text_content,payload,provider_event_id,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?)",
        id(),
        session,
        round,
        sequence,
        kind,
        role,
        text,
        db.stringify(payload),
        providerKey,
        time());
    db.update("update ai_interview_sessions set next_sequence=next_sequence+1 where id=?", session);
  }

  static boolean mediaRequired(Map<String, Object> session) {
    return "CAMERA_MIC_REQUIRED".equals(session.get("mediaPolicy"));
  }

  private Map<String, Object> deviceCheck(Map<String, Object> data, boolean ready) {
    var check = map(data.get("deviceCheck"));
    if (!check.keySet().equals(Set.of("version", "cameraReady", "microphoneReady"))
        || !(check.get("version") instanceof Integer || check.get("version") instanceof Long)
        || ((Number) check.get("version")).longValue() != 1
        || !(check.get("cameraReady") instanceof Boolean)
        || !(check.get("microphoneReady") instanceof Boolean))
      throw error(400, "Use deviceCheck version 1 with cameraReady and microphoneReady booleans");
    if (ready
        && (!Boolean.TRUE.equals(check.get("cameraReady"))
            || !Boolean.TRUE.equals(check.get("microphoneReady"))))
      throw error(400, "Camera and microphone must both be ready");
    return check;
  }

  private void confirmMedia(
      Map<String, Object> s, Map<String, Object> r, Map<String, Object> data) {
    var check = deviceCheck(data, true);
    if (!mediaRequired(s)) {
      db.update(
          "update ai_interview_sessions set media_policy='CAMERA_MIC_REQUIRED' where id=?",
          s.get("id"));
      // Provider handles carry the old instruction/tool context. Rebuild from our saved checkpoint.
      db.update("update ai_interview_rounds set provider_handle=null where id=?", r.get("id"));
      s.put("mediaPolicy", "CAMERA_MIC_REQUIRED");
      event(
          s.get("id").toString(),
          r.get("id").toString(),
          "MEDIA_POLICY_UPGRADED",
          "SYSTEM",
          "This saved room now requires browser-reported camera and microphone readiness for"
              + " joining. Prior evidence is unchanged.",
          Map.of("policy", "CAMERA_MIC_REQUIRED"),
          null);
    }
    db.update(
        "update ai_interview_rounds set media_confirmed_at=? where id=?", time(), r.get("id"));
    event(
        s.get("id").toString(),
        r.get("id").toString(),
        "MEDIA_CONFIRMED",
        "SYSTEM",
        "The browser reported camera and microphone readiness. No camera frames are sent or"
            + " scored.",
        check,
        null);
  }

  public Map<String, Object> action(String owner, String session, Map<String, Object> b) {
    boolean[] evaluate = {false};
    String[] evaluationRound = {null}, evaluationLease = {null};
    var result =
        tx.execute(
            status -> {
              db.one("select id from accounts where id=? for update", owner);
              var s = owned(owner, session, true);
              String request = key(b), fingerprint = hash(db.stringify(b));
              var old =
                  db.rows(
                      "select request_hash from ai_interview_actions where session_id=? and"
                          + " request_id=?",
                      session,
                      request);
              if (!old.isEmpty()) {
                if (!old.getFirst().get("requestHash").equals(fingerprint))
                  throw error(409, "Request identifier already used");
                return detail(owner, session);
              }
              String action = str(b.get("action"), 40);
              if (integer(b.get("version"), 0, Integer.MAX_VALUE)
                  != ((Number) s.get("version")).intValue())
                // A safety stop may race a heartbeat; it never authorizes resuming or spending.
                if (!action.equals("media_lost"))
                  throw error(
                      409,
                      "Interview changed. Refresh before applying this action; your local work is"
                          + " kept.");
              var r = round(s);
              var data = b.get("data") == null ? Map.<String, Object>of() : map(b.get("data"));
              String state = s.get("status").toString();
              if (Set.of("COMPLETED", "ABANDONED").contains(state) && !action.equals("retry_round"))
                throw error(409, "This interview has ended");
              switch (action) {
                case "ready" -> {
                  if (!state.equals("READY") && !state.equals("DRAFT"))
                    throw error(409, "This room is not in setup");
                  confirmMedia(s, r, data);
                  if (Boolean.TRUE.equals(data.get("typingAccommodation"))) {
                    if (mediaRequired(s))
                      throw error(400, "Typing-only joining is unavailable for this interview");
                    var setup = db.parse(s.get("setupJson").toString());
                    setup.put("typingAccommodation", true);
                    db.update(
                        "update ai_interview_sessions set setup_json=? where id=?",
                        db.stringify(setup),
                        session);
                  }
                  setState(session, r, "READY");
                }
                case "attach_profile" -> {
                  if (!Set.of("READY", "IN_PROGRESS", "PAUSED", "RECONNECTING").contains(state))
                    throw error(
                        409,
                        "A profile cannot be attached during a review or after the interview ends");
                  var setup = db.parse(s.get("setupJson").toString());
                  if (!map(setup.getOrDefault("approvedProfileSnapshot", Map.of())).isEmpty())
                    throw error(
                        409,
                        "This interview already has a frozen profile. Profile replacements apply to"
                            + " a new interview.");
                  String profileId = str(data.get("profileId"), 36);
                  var approved = content.approvedProfile(owner, profileId);
                  setup.put("profileId", profileId);
                  setup.put("approvedProfileSnapshot", approved);
                  db.update(
                      "update ai_interview_sessions set setup_json=?,profile_id=? where id=?",
                      db.stringify(setup),
                      profileId,
                      session);
                  event(
                      session,
                      r.get("id").toString(),
                      "PROFILE_ATTACHED",
                      "SYSTEM",
                      "The learner explicitly approved a profile for this interview.",
                      Map.of("profileId", profileId, "snapshot", approved),
                      null);
                  event(
                      session,
                      r.get("id").toString(),
                      "COMMAND",
                      "SYSTEM",
                      "profile_attached",
                      Map.of("profile", approved),
                      null);
                }
                case "join", "resume" -> {
                  if (!Set.of("READY", "PAUSED", "RECONNECTING").contains(state))
                    throw error(409, "Pause or reconnect the existing room before joining again");
                  if (!Boolean.TRUE.equals(s.get("aiConsent")))
                    throw error(403, "Consent to Gemini processing is required");
                  confirmMedia(s, r, data);
                  if (integer(data.get("authorizedMaxSeconds"), 60, 7200)
                      != ((Number) r.get("maxSeconds")).intValue())
                    throw error(
                        409,
                        "Review and authorize the maximum quoted round duration before joining");
                  if (!settings.configured()) throw error(503, settings.reason());
                  if (db.count(
                          "select count(*) from ai_interview_sessions where account_id=? and id<>?"
                              + " and deleted_at is null and status in ('JOINING','IN_PROGRESS')",
                          owner,
                          session)
                      > 0) throw error(409, "Another interview is active. Pause or end it first.");
                  credits.reserve(
                      owner,
                      r.get("id").toString(),
                      ((Number) r.get("maxSeconds")).intValue(),
                      "round-" + r.get("id"));
                  setState(session, r, "JOINING");
                  db.update(
                      "update ai_interview_rounds set"
                          + " last_heartbeat=?,lease_token=null,lease_until=? where id=?",
                      time(),
                      time().plusSeconds(30),
                      r.get("id"));
                }
                case "pause" -> {
                  if (!Set.of("IN_PROGRESS", "JOINING", "RECONNECTING").contains(state))
                    throw error(409, "This room cannot be paused now");
                  checkpoint(r, false);
                  setState(session, r, "PAUSED");
                  db.update(
                      "update ai_interview_rounds set"
                          + " lease_token=null,lease_until=?,meter_started_at=null where id=?",
                      time().plusSeconds(300),
                      r.get("id"));
                }
                case "end" -> {
                  confirmed(data);
                  checkpoint(r, false);
                  credits.settle(
                      owner,
                      r.get("id").toString(),
                      ((Number)
                              db.one(
                                      "select active_seconds from ai_interview_rounds where id=?",
                                      r.get("id"))
                                  .get("activeSeconds"))
                          .intValue());
                  setState(session, r, "ABANDONED");
                  db.update(
                      "update ai_interview_rounds set"
                          + " lease_token=null,meter_started_at=null,ended_at=? where id=?",
                      time(),
                      r.get("id"));
                  db.update(
                      "update ai_interview_sessions set ended_at=? where id=?", time(), session);
                }
                case "complete_round" -> {
                  confirmed(data);
                  if (db.count(
                          "select count(*) from ai_interview_events where round_id=? and"
                              + " kind='ROUND_EVALUATED' and created_at>=?",
                          r.get("id"),
                          clock
                              .instant()
                              .atOffset(ZoneOffset.UTC)
                              .toLocalDate()
                              .atStartOfDay()
                              .atOffset(ZoneOffset.UTC))
                      >= 3)
                    throw error(
                        429,
                        "This round has reached its three evaluation attempts today. Saved evidence"
                            + " can still be exported; retry tomorrow without paying for the"
                            + " completed round again.");
                  if (!Set.of("IN_PROGRESS", "PAUSED", "RECOVERABLE_ERROR").contains(state))
                    throw error(409, "This round cannot be evaluated now");
                  checkpoint(r, false);
                  int active =
                      ((Number)
                              db.one(
                                      "select active_seconds from ai_interview_rounds where id=?",
                                      r.get("id"))
                                  .get("activeSeconds"))
                          .intValue();
                  credits.settle(owner, r.get("id").toString(), active);
                  String lease = id();
                  setState(session, r, "EVALUATING");
                  db.update(
                      "update ai_interview_rounds set"
                          + " lease_token=?,lease_until=?,meter_started_at=null,evaluation_key=?,ended_at=?"
                          + " where id=?",
                      lease,
                      time().plusSeconds(120),
                      request,
                      time(),
                      r.get("id"));
                  evaluate[0] = true;
                  evaluationRound[0] = r.get("id").toString();
                  evaluationLease[0] = lease;
                }
                case "next_round", "practice_anyway" -> {
                  if (!state.equals("ROUND_COMPLETE"))
                    throw error(409, "Complete the current round review first");
                  boolean override = action.equals("practice_anyway");
                  if (!override && !"ADVANCE".equals(r.get("outcome")))
                    throw error(
                        409,
                        "The practice benchmark recommends retrying. Choose Practice anyway"
                            + " explicitly to explore the next round.");
                  int next = ((Number) s.get("currentRound")).intValue() + 1;
                  var nextRows =
                      db.rows(
                          "select * from ai_interview_rounds where session_id=? and status='READY'"
                              + " order by position limit 1",
                          session);
                  if (nextRows.isEmpty()) {
                    db.update(
                        "update ai_interview_sessions set status='COMPLETED',ended_at=? where id=?",
                        time(),
                        session);
                  } else {
                    var nr = nextRows.getFirst();
                    db.update(
                        "update ai_interview_sessions set current_round=?,status='READY' where"
                            + " id=?",
                        nr.get("position"),
                        session);
                    if (override)
                      db.update(
                          "update ai_interview_rounds set practice_override=true where id=?",
                          nr.get("id"));
                  }
                }
                case "retry_round" -> {
                  if (!Set.of("ROUND_COMPLETE", "RECOVERABLE_ERROR", "COMPLETED", "ABANDONED")
                      .contains(state))
                    throw error(409, "Finish the current attempt before retrying");
                  checkpoint(r, false);
                  credits.settle(
                      owner,
                      r.get("id").toString(),
                      ((Number)
                              db.one(
                                      "select active_seconds from ai_interview_rounds where id=?",
                                      r.get("id"))
                                  .get("activeSeconds"))
                          .intValue());
                  int position =
                      db.count(
                          "select count(*) from ai_interview_rounds where session_id=?", session);
                  if (position >= 15) throw error(429, "This journey has reached its retry limit");
                  var t = db.parse(r.get("taskJson").toString());
                  var seed = new LinkedHashMap<String, Object>();
                  seed.put("title", r.get("title") + " · retry");
                  seed.put("taskKind", t.getOrDefault("kind", "TEXT"));
                  seed.put("position", t.get("blueprintPosition"));
                  seed.put("prompt", r.get("currentQuestion"));
                  seed.put(
                      "criteria", db.json.readValue(r.get("rubricJson").toString(), List.class));
                  seed.put("threshold", t.getOrDefault("threshold", 6.5));
                  insertRound(
                      session,
                      position,
                      seed,
                      ((Number) r.get("maxSeconds")).intValue(),
                      Boolean.TRUE.equals(r.get("practiceOverride")));
                  db.update(
                      "update ai_interview_sessions set"
                          + " status='READY',current_round=?,ended_at=null where id=?",
                      position,
                      session);
                }
                case "media_lost" -> {
                  var check = deviceCheck(data, false);
                  if (!Objects.equals(check.get("cameraReady"), false)
                      && !Objects.equals(check.get("microphoneReady"), false))
                    throw error(400, "Report the device that is no longer ready");
                  if (!Set.of("JOINING", "IN_PROGRESS", "RECONNECTING", "PAUSED").contains(state))
                    throw error(409, "This interview is not connected");
                  if (!state.equals("PAUSED")) checkpoint(r, false);
                  db.update(
                      "update ai_interview_rounds set"
                          + " media_confirmed_at=null,meter_started_at=null,last_meter_at=null,lease_token=null,lease_until=?"
                          + " where id=?",
                      time().plusSeconds(300),
                      r.get("id"));
                  setState(session, r, "PAUSED");
                  event(
                      session,
                      r.get("id").toString(),
                      "MEDIA_LOST",
                      "SYSTEM",
                      "Interview paused because a required device was lost.",
                      check,
                      null);
                }
                case "text_answer" -> {
                  if (mediaRequired(s))
                    throw error(403, "This interview requires spoken participation");
                  if (!state.equals("IN_PROGRESS")) throw error(409, "Join the interview first");
                  var setup = db.parse(s.get("setupJson").toString());
                  if (!Boolean.TRUE.equals(setup.get("typingAccommodation")))
                    throw error(403, "Enable the optional typing accommodation in setup");
                  String text = str(data.get("text"), 6000);
                  event(
                      session,
                      r.get("id").toString(),
                      "TRANSCRIPT_FINAL",
                      "LEARNER",
                      text,
                      Map.of("source", "TYPED_ACCOMMODATION"),
                      "typed-" + request);
                  event(
                      session,
                      r.get("id").toString(),
                      "COMMAND",
                      "SYSTEM",
                      "typed_answer",
                      Map.of("text", text),
                      null);
                }
                case "repeat", "thinking_time", "clarify", "discuss_artifact" -> {
                  if (!state.equals("IN_PROGRESS"))
                    throw error(409, "Join or resume the interview first");
                  event(
                      session, r.get("id").toString(), "COMMAND", "SYSTEM", action, Map.of(), null);
                }
                case "confirm_command" -> {
                  confirmed(data);
                  String cmd =
                      choice(
                          data.get("command"),
                          "submit",
                          "continue_without_resume",
                          "open_whiteboard");
                  if (!state.equals("IN_PROGRESS")) throw error(409, "Resume the interview first");
                  event(
                      session,
                      r.get("id").toString(),
                      "COMMAND",
                      "SYSTEM",
                      cmd,
                      Map.of("confirmed", true),
                      null);
                }
                case "heartbeat" -> {
                  if (!state.equals("IN_PROGRESS")) throw error(409, "The room is not active");
                  heartbeatLocked(owner, s, r, null);
                }
                default -> throw error(400, "Unsupported interview action");
              }
              db.update(
                  "update ai_interview_sessions set version=version+1,updated_at=? where id=?",
                  time(),
                  session);
              db.update(
                  "insert into"
                      + " ai_interview_actions(session_id,request_id,request_hash,result_version,created_at)"
                      + " values(?,?,?,?,?)",
                  session,
                  request,
                  fingerprint,
                  ((Number) s.get("version")).intValue() + 1,
                  time());
              return detail(owner, session);
            });
    events.publishEvent(new Changed(session));
    if (evaluate[0]) evaluate(owner, session, evaluationRound[0], evaluationLease[0]);
    return result;
  }

  static void confirmed(Map<String, Object> data) {
    if (!Boolean.TRUE.equals(data.get("confirmed")))
      throw error(400, "Explicit confirmation is required");
  }

  private void evaluate(String owner, String session, String round, String lease) {
    try {
      jobs.execute(
          () -> {
            Map<String, Object> result;
            try {
              result = evaluation.evaluateRound(owner, session, round);
            } catch (RuntimeException failure) {
              result =
                  Map.of(
                      "available",
                      false,
                      "errorCode",
                      failure instanceof InterviewProvider.Failure f
                          ? f.code
                          : "EVALUATION_UNAVAILABLE",
                      "reason",
                      "Round evaluation could not finish. Retry evaluation without paying for the"
                          + " round again.");
            }
            var report = result;
            tx.executeWithoutResult(
                status -> {
                  var s = owned(owner, session, true);
                  var r =
                      db.one(
                          "select status,lease_token from ai_interview_rounds where id=?", round);
                  if (!"EVALUATING".equals(r.get("status")) || !lease.equals(r.get("leaseToken")))
                    return;
                  boolean ok = Boolean.TRUE.equals(report.get("available"));
                  String state =
                      ok
                          ? (db.count(
                                      "select count(*) from ai_interview_rounds where session_id=?"
                                          + " and status='READY'",
                                      session)
                                  == 0
                              ? "COMPLETED"
                              : "ROUND_COMPLETE")
                          : "RECOVERABLE_ERROR";
                  db.update(
                      "update ai_interview_rounds set"
                          + " status=?,evaluation_json=?,outcome=?,lease_token=null,lease_until=null"
                          + " where id=?",
                      ok ? "ROUND_COMPLETE" : "RECOVERABLE_ERROR",
                      db.stringify(report),
                      report.get("outcome"),
                      round);
                  db.update(
                      "update ai_interview_sessions set"
                          + " status=?,version=version+1,updated_at=?,failure_code=? where id=?",
                      state,
                      time(),
                      ok ? null : report.getOrDefault("errorCode", "EVALUATION_UNAVAILABLE"),
                      session);
                  if (state.equals("COMPLETED"))
                    db.update(
                        "update ai_interview_sessions set ended_at=? where id=?", time(), session);
                  event(
                      session,
                      round,
                      "ROUND_EVALUATED",
                      "SYSTEM",
                      ok
                          ? "Practice evidence review is ready."
                          : "Evaluation needs recovery; the completed round will not be billed"
                              + " again.",
                      Map.of("available", ok),
                      null);
                });
            events.publishEvent(new Changed(session));
          });
    } catch (RejectedExecutionException busy) {
      tx.executeWithoutResult(
          st -> {
            db.update(
                "update ai_interview_rounds set status='RECOVERABLE_ERROR',lease_token=null where"
                    + " id=? and lease_token=?",
                round,
                lease);
            db.update(
                "update ai_interview_sessions set"
                    + " status='RECOVERABLE_ERROR',failure_code='EVALUATION_BUSY',version=version+1"
                    + " where id=?",
                session);
          });
    }
  }

  private void setState(String session, Map<String, Object> r, String state) {
    db.update("update ai_interview_sessions set status=? where id=?", state, session);
    db.update("update ai_interview_rounds set status=? where id=?", state, r.get("id"));
  }

  void checkpoint(Map<String, Object> r, boolean stale) {
    if (!"IN_PROGRESS".equals(r.get("status")) || r.get("lastMeterAt") == null) return;
    Instant last = Instant.parse(r.get("lastMeterAt").toString()), end = clock.instant();
    int active = ((Number) r.get("activeSeconds")).intValue();
    if (stale && r.get("lastHeartbeat") != null)
      end = Instant.parse(r.get("lastHeartbeat").toString());
    if (r.get("meterStartedAt") != null) {
      Instant started = Instant.parse(r.get("meterStartedAt").toString());
      if (end.isBefore(started)) end = started;
    }
    long delta = Duration.between(last, end).getSeconds();
    int next =
        Math.max(
            0,
            Math.min(
                ((Number) r.get("maxSeconds")).intValue(),
                active + (int) Math.max(-15, Math.min(15, delta))));
    db.update(
        "update ai_interview_rounds set active_seconds=?,last_meter_at=? where id=?",
        next,
        (delta >= 0 ? last.plusSeconds(Math.min(15, delta)) : end).atOffset(ZoneOffset.UTC),
        r.get("id"));
  }

  public Map<String, Object> saveArtifact(
      String owner, String session, String kind, Map<String, Object> b) {
    return tx.execute(
        st -> {
          var s = owned(owner, session, true);
          if (Set.of("EVALUATING", "ROUND_COMPLETE", "COMPLETED", "ABANDONED")
              .contains(s.get("status"))) throw error(409, "This round is read-only");
          choice(kind, "CODE", "WHITEBOARD");
          var r = round(s);
          var data = new LinkedHashMap<>(map(b.get("content")));
          if (db.stringify(data).getBytes(StandardCharsets.UTF_8).length > 400000)
            throw error(400, "Artifact exceeds 400KB");
          if (kind.equals("CODE")) {
            String language =
                choice(data.get("language"), "java", "python", "javascript", "typescript", "sql");
            String code = str(data.get("code"), 36000);
            data.clear();
            data.put("language", language);
            data.put("code", code);
            if (map(b.get("content")).containsKey("execution"))
              data.put(
                  "execution",
                  Map.of(
                      "provenance",
                      "SELF_REPORTED",
                      "summary",
                      str(map(b.get("content")).get("execution").toString(), 6000),
                      "verified",
                      false));
          } else {
            data.put("board", boards.board(data.get("board")));
            data.put("explanation", str(data.getOrDefault("explanation", ""), 4000));
            Object snapshot =
                data.containsKey("pngDataUrl")
                    ? data.get("pngDataUrl")
                    : data.get("snapshotBase64");
            data.remove("snapshotBase64");
            if (snapshot != null) {
              byte[] image = validateImage(str(snapshot, 350000));
              data.put(
                  "pngDataUrl",
                  "data:image/png;base64," + Base64.getEncoder().encodeToString(image));
            }
          }
          var old =
              db.rows(
                  "select id,version from ai_interview_artifacts where round_id=? and kind=?",
                  r.get("id"),
                  kind);
          int expected = integer(b.getOrDefault("expectedVersion", 0), 0, 1000);
          if (old.isEmpty()) {
            if (expected != 0) throw error(409, "Artifact changed; reload before saving");
            db.update(
                "insert into"
                    + " ai_interview_artifacts(id,session_id,round_id,kind,content,version,created_at,updated_at)"
                    + " values(?,?,?,?,?,1,?,?)",
                id(),
                session,
                r.get("id"),
                kind,
                db.stringify(data),
                time(),
                time());
          } else {
            if (((Number) old.getFirst().get("version")).intValue() != expected)
              throw error(
                  409, "Artifact changed in another tab; local changes were not overwritten");
            db.update(
                "update ai_interview_artifacts set content=?,version=version+1,updated_at=? where"
                    + " id=?",
                db.stringify(data),
                time(),
                old.getFirst().get("id"));
          }
          db.update(
              "update ai_interview_sessions set version=version+1,updated_at=? where id=?",
              time(),
              session);
          return detail(owner, session);
        });
  }

  static byte[] validateImage(String value) {
    try {
      byte[] bytes = Base64.getDecoder().decode(value.replaceFirst("^data:image/png;base64,", ""));
      if (bytes.length > 262144 || bytes.length < 8 || bytes[0] != (byte) 137 || bytes[1] != 80)
        throw new IllegalArgumentException();
      try (var input =
          javax.imageio.ImageIO.createImageInputStream(new java.io.ByteArrayInputStream(bytes))) {
        var readers = javax.imageio.ImageIO.getImageReaders(input);
        if (!readers.hasNext()) throw new IllegalArgumentException();
        var reader = readers.next();
        try {
          reader.setInput(input);
          if (reader.getWidth(0) < 1
              || reader.getHeight(0) < 1
              || reader.getWidth(0) > 1600
              || reader.getHeight(0) > 1200) throw new IllegalArgumentException();
          reader.read(0);
        } finally {
          reader.dispose();
        }
      }
      return bytes;
    } catch (Exception invalid) {
      throw error(400, "Use a PNG diagram up to256KB and1600×1200 pixels");
    }
  }

  public Map<String, Object> delete(String owner, String session) {
    Map<String, Object> result =
        tx.execute(
            st -> {
              db.one("select id from accounts where id=? for update", owner);
              var s = owned(owner, session, true);
              var r = round(s);
              checkpoint(r, false);
              credits.release(owner, r.get("id").toString());
              db.update("delete from interview_studio_report_jobs where session_id=?", session);
              db.update("delete from ai_interview_live_tickets where session_id=?", session);
              db.update("delete from ai_interview_events where session_id=?", session);
              db.update(
                  "delete from ai_interview_questions where round_id in (select id from"
                      + " ai_interview_rounds where session_id=?)",
                  session);
              db.update(
                  "delete from ai_interview_usage where round_id in (select id from"
                      + " ai_interview_rounds where session_id=?)",
                  session);
              db.update("delete from ai_interview_actions where session_id=?", session);
              db.update("delete from ai_interview_artifacts where session_id=?", session);
              db.update(
                  "update ai_interview_rounds set"
                      + " current_question='',rubric_json='[]',task_json='{}',evaluation_json=null,provider_handle=null,status='ABANDONED',lease_token=null,meter_started_at=null"
                      + " where session_id=?",
                  session);
              db.update(
                  "update ai_interview_sessions set status='ABANDONED',title='Deleted"
                      + " interview',setup_json='{}',blueprint_json='{}',profile_id=null,deleted_at=?,updated_at=?,version=version+1"
                      + " where id=?",
                  time(),
                  time(),
                  session);
              return Map.of(
                  "deleted",
                  true,
                  "notice",
                  "Private interview content removed; financial audit references retained.");
            });
    events.publishEvent(new Changed(session));
    return result;
  }

  public Map<String, Object> ticket(String owner, String session, Map<String, Object> b) {
    return tx.execute(
        st -> {
          var s = owned(owner, session, true);
          if (integer(b.get("version"), 0, Integer.MAX_VALUE)
              != ((Number) s.get("version")).intValue())
            throw error(409, "Refresh before reconnecting");
          if (!Set.of("JOINING", "RECONNECTING").contains(s.get("status")))
            throw error(409, "Join or resume this room first");
          var r = round(s);
          if (mediaRequired(s)
              && (r.get("mediaConfirmedAt") == null
                  || Instant.parse(r.get("mediaConfirmedAt").toString())
                      .isBefore(clock.instant().minusSeconds(60))))
            throw error(409, "Confirm camera and microphone readiness before connecting");
          if (db.count(
                  "select count(*) from ai_interview_live_tickets where account_id=? and"
                      + " expires_at>? and consumed_at is null",
                  owner,
                  time())
              >= 3) throw error(429, "Too many pending connection tickets");
          String token = token();
          db.update(
              "insert into"
                  + " ai_interview_live_tickets(token_hash,account_id,session_id,round_id,expires_at)"
                  + " values(?,?,?,?,?)",
              hash(token),
              owner,
              session,
              r.get("id"),
              time().plusSeconds(30));
          return Map.of(
              "ticket",
              token,
              "expiresAt",
              time().plusSeconds(30).toString(),
              "url",
              "/api/interview-studio/live?ticket=" + token,
              "inputSampleRate",
              16000,
              "outputSampleRate",
              24000);
        });
  }

  public record Lease(
      String owner,
      String session,
      String round,
      String token,
      Map<String, Object> context,
      String handle) {}

  Lease consume(String owner, String ticket) {
    return tx.execute(
        st -> {
          db.one("select id from accounts where id=? for update", owner);
          var t =
              db.one(
                  "select * from ai_interview_live_tickets where token_hash=? and account_id=? for"
                      + " update",
                  hash(ticket),
                  owner);
          if (t.get("consumedAt") != null
              || !Instant.parse(t.get("expiresAt").toString()).isAfter(clock.instant()))
            throw error(403, "Connection ticket expired or already used");
          var s = owned(owner, t.get("sessionId").toString(), true);
          var r = round(s);
          if (!Set.of("JOINING", "RECONNECTING").contains(s.get("status"))
              || !r.get("id").equals(t.get("roundId"))) throw error(409, "Room state changed");
          if (r.get("leaseToken") != null
              && r.get("leaseUntil") != null
              && Instant.parse(r.get("leaseUntil").toString()).isAfter(clock.instant()))
            throw error(409, "This room already has an active connection");
          String lease = id();
          db.update(
              "update ai_interview_live_tickets set consumed_at=? where token_hash=?",
              time(),
              hash(ticket));
          db.update(
              "update ai_interview_rounds set lease_token=?,lease_until=? where id=?",
              lease,
              time().plusSeconds(30),
              r.get("id"));
          return new Lease(
              owner,
              s.get("id").toString(),
              r.get("id").toString(),
              lease,
              providerContext(s, r),
              r.get("providerHandle") == null ? null : r.get("providerHandle").toString());
        });
  }

  Map<String, Object> providerContext(Map<String, Object> s, Map<String, Object> r) {
    var out = new LinkedHashMap<String, Object>();
    out.put(
        "continuingRound",
        ((Number) r.get("questionCount")).intValue() > 0
            || db.count(
                    "select count(*) from ai_interview_events where round_id=? and"
                        + " kind='TRANSCRIPT_FINAL' and role='INTERVIEWER'",
                    r.get("id"))
                > 0);
    out.put("setup", boundedContextValue(db.parse(s.get("setupJson").toString()), 0));
    out.put("round", roundView(r));
    out.put("questionFlow", new InterviewQuestionFlow(db, clock).state(r.get("id").toString()));
    out.put("mediaPolicy", s.get("mediaPolicy"));
    out.put(
        "tasks",
        List.of(
            task(
                "CODE",
                db.parse(s.get("setupJson").toString())
                    .getOrDefault("codingLanguage", "java")
                    .toString()),
            task("WHITEBOARD", "java")));
    out.put(
        "recentEvents",
        db
            .rows(
                "select * from (select round_id,sequence_no,role,text_content,created_at from"
                    + " ai_interview_events where session_id=? and kind='TRANSCRIPT_FINAL' order by"
                    + " sequence_no desc limit 20) recent order by sequence_no",
                s.get("id"))
            .stream()
            .map(
                e -> {
                  var text = e.get("textContent").toString();
                  e.put("textContent", text.substring(0, Math.min(1500, text.length())));
                  return e;
                })
            .toList());
    out.put(
        "artifacts",
        db
            .rows(
                "select id,kind,content,version from ai_interview_artifacts where round_id=?",
                r.get("id"))
            .stream()
            .map(
                a -> {
                  var c = db.parse(a.get("content").toString());
                  c.remove("snapshotBase64");
                  c.remove("pngDataUrl");
                  return Map.of(
                      "id",
                      a.get("id"),
                      "kind",
                      a.get("kind"),
                      "content",
                      c,
                      "version",
                      a.get("version"));
                })
            .toList());
    if (db.stringify(out).getBytes(StandardCharsets.UTF_8).length > 100000) {
      out.put("recentEvents", List.of());
      out.put("artifacts", boundedContextValue(out.get("artifacts"), 0));
      out.put(
          "contextNotice",
          "The AI receives a bounded context snapshot. Full source, diagrams and transcripts remain"
              + " privately saved.");
    }
    return out;
  }

  static Object boundedContextValue(Object value, int depth) {
    if (depth > 6) return null;
    if (value instanceof String text) return text.substring(0, Math.min(1500, text.length()));
    if (value instanceof List<?> list)
      return list.stream().limit(6).map(v -> boundedContextValue(v, depth + 1)).toList();
    if (value instanceof Map<?, ?> map) {
      var out = new LinkedHashMap<String, Object>();
      int count = 0;
      for (var entry : map.entrySet()) {
        if (count++ >= 20) break;
        if (entry.getKey().equals("snapshotBase64") || entry.getKey().equals("pngDataUrl"))
          continue;
        out.put(entry.getKey().toString(), boundedContextValue(entry.getValue(), depth + 1));
      }
      return out;
    }
    return value;
  }

  void connected(Lease l) {
    tx.executeWithoutResult(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          requireLease(r, l);
          if (!credits.fundingValid(l.owner, l.round))
            throw error(402, "Reserved credits are no longer funded");
          setState(l.session, r, "IN_PROGRESS");
          db.update(
              "update ai_interview_rounds set"
                  + " last_heartbeat=?,last_meter_at=null,meter_started_at=null,lease_until=?,started_at=coalesce(started_at,?)"
                  + " where id=?",
              time(),
              time().plusSeconds(20),
              time(),
              l.round);
          db.update(
              "update ai_interview_sessions set version=version+1,updated_at=?,failure_code=null"
                  + " where id=?",
              time(),
              l.session);
        });
  }

  /** Starts billing only after the relay accepts usable interviewer output for this connection. */
  void firstOutput(Lease l) {
    tx.executeWithoutResult(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          requireLease(r, l);
          if (!"IN_PROGRESS".equals(s.get("status")) || !"IN_PROGRESS".equals(r.get("status")))
            throw error(409, "Interviewer output is suspended outside an active round");
          if (!credits.fundingValid(l.owner, l.round))
            throw error(402, "Reserved credits are no longer funded");
          if (r.get("lastMeterAt") == null)
            db.update(
                "update ai_interview_rounds set last_meter_at=?,meter_started_at=? where id=?",
                time(),
                time(),
                l.round);
        });
  }

  void heartbeat(Lease l) {
    tx.executeWithoutResult(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          requireLease(r, l);
          heartbeatLocked(l.owner, s, r, l);
        });
  }

  /** Authenticated join keepalive; provider setup time never starts the active meter. */
  void joiningHeartbeat(Lease l) {
    tx.executeWithoutResult(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          requireLease(r, l);
          if ("IN_PROGRESS".equals(s.get("status"))) {
            heartbeatLocked(l.owner, s, r, l);
            return;
          }
          if (!"JOINING".equals(s.get("status"))
              || r.get("leaseUntil") == null
              || !Instant.parse(r.get("leaseUntil").toString()).isAfter(clock.instant()))
            throw error(409, "This connection is no longer joining");
          if (!credits.fundingValid(l.owner, l.round))
            throw error(402, "Reserved credits are no longer funded");
          db.update("update ai_interview_rounds set last_heartbeat=? where id=?", time(), l.round);
        });
  }

  /** Validates a pending provider without inventing client heartbeats or extending its deadline. */
  void validateProviderSetup(Lease l) {
    tx.executeWithoutResult(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          if (!r.get("id").equals(l.round)) throw error(409, "The active round changed");
          requireLease(r, l);
          if (!Set.of("JOINING", "IN_PROGRESS").contains(s.get("status")))
            throw error(409, "Provider setup is no longer active");
          if (r.get("leaseUntil") == null
              || !Instant.parse(r.get("leaseUntil").toString()).isAfter(clock.instant()))
            throw new InterviewProvider.Failure("PROVIDER_TIMEOUT");
          if (!credits.fundingValid(l.owner, l.round))
            throw error(402, "Reserved credits are no longer funded");
        });
  }

  private void heartbeatLocked(
      String owner, Map<String, Object> s, Map<String, Object> r, Lease l) {
    if (!"IN_PROGRESS".equals(s.get("status"))) throw error(409, "Interview is not active");
    if (!credits.fundingValid(owner, r.get("id").toString()))
      throw error(402, "Reserved credits were revoked; interview paused");
    checkpoint(r, false);
    db.update(
        "update ai_interview_rounds set last_heartbeat=?,lease_until=? where id=?",
        time(),
        time().plusSeconds(20),
        r.get("id"));
    db.update("update ai_interview_sessions set last_heartbeat=? where id=?", time(), s.get("id"));
  }

  void requireLease(Map<String, Object> r, Lease l) {
    if (!l.token.equals(r.get("leaseToken")))
      throw error(409, "This connection was replaced or closed");
  }

  void disconnected(Lease l, String failure) {
    tx.executeWithoutResult(
        st -> {
          var rows =
              db.rows(
                  "select * from ai_interview_sessions where id=? and deleted_at is null for"
                      + " update",
                  l.session);
          if (rows.isEmpty()) return;
          var s = rows.getFirst();
          var r = round(s);
          if (!l.token.equals(r.get("leaseToken"))) return;
          checkpoint(r, false);
          if (Set.of("IN_PROGRESS", "JOINING").contains(s.get("status"))) {
            setState(l.session, r, "RECONNECTING");
            db.update(
                "update ai_interview_sessions set failure_code=?,version=version+1,updated_at=?"
                    + " where id=?",
                InterviewProvider.Failure.safeCode(failure),
                time(),
                l.session);
          }
          db.update(
              "update ai_interview_rounds set lease_token=null,meter_started_at=null,lease_until=?"
                  + " where id=?",
              time().plusSeconds(120),
              l.round);
        });
    events.publishEvent(new Changed(l.session));
  }

  void providerHandle(Lease l, String handle) {
    if (handle.length() > 8000) return;
    tx.executeWithoutResult(
        st -> {
          db.update(
              "update ai_interview_rounds set provider_handle=? where id=? and lease_token=?",
              handle,
              l.round,
              l.token);
        });
  }

  /** Provider-reported snapshots, never a cash bill or a substitute for active-time metering. */
  boolean providerUsage(Lease l, int sample, Map<String, Object> usage) {
    return tx.execute(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          requireLease(r, l);
          long prompt = usageCount(usage.get("promptTokenCount")),
              output = usageCount(usage.get("responseTokenCount")),
              total = usageCount(usage.get("totalTokenCount"));
          if (db.count("select count(*) from ai_interview_usage where round_id=?", l.round) >= 240)
            return false;
          db.update(
              "insert into"
                  + " ai_interview_usage(id,round_id,connection_key,sample_no,prompt_tokens,output_tokens,total_tokens,created_at)"
                  + " values(?,?,?,?,?,?,?,?)",
              id(),
              l.round,
              hash(l.token),
              sample,
              prompt,
              output,
              total,
              time());
          // Compression is requested at 16k/8k. Stop rather than silently allow an oversized
          // context.
          return prompt <= 32768 && total <= 65536;
        });
  }

  private static long usageCount(Object value) {
    if (value == null) return 0;
    if (!(value instanceof Number n)
        || n.longValue() < 0
        || n.longValue() > 100000000
        || n.doubleValue() != n.longValue()) throw error(400, "Invalid provider usage metadata");
    return n.longValue();
  }

  void transcript(Lease l, String role, String text) {
    if (text.isBlank()) return;
    if (text.length() > 6000) text = text.substring(0, 6000);
    String value = text;
    tx.executeWithoutResult(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          requireLease(r, l);
          event(
              l.session,
              l.round,
              "TRANSCRIPT_FINAL",
              role,
              value,
              Map.of("source", "GEMINI_LIVE", "roundId", l.round),
              hash(l.round + role + r.get("questionCount") + value));
        });
  }

  Map<String, Object> tool(Lease l, String tool, Map<String, Object> args) {
    return tool(l, tool, args, null);
  }

  Map<String, Object> tool(Lease l, String tool, Map<String, Object> args, String providerId) {
    return tx.execute(
        st -> {
          var s = owned(l.owner, l.session, true);
          var r = round(s);
          requireLease(r, l);
          String replayKey = providerId == null ? null : hash(l.round + tool + providerId);
          if (replayKey != null) {
            var prior =
                db.rows(
                    "select payload from ai_interview_events where session_id=? and"
                        + " provider_event_id=?",
                    l.session,
                    replayKey);
            if (!prior.isEmpty()) return db.parse(prior.getFirst().get("payload").toString());
          }
          if (!"IN_PROGRESS".equals(s.get("status")))
            throw error(409, "Tools are suspended while paused");
          if (db.count(
                  "select count(*) from ai_interview_events where round_id=? and"
                      + " kind='TOOL_ACCEPTED'",
                  l.round)
              >= 40) throw error(429, "Round tool limit reached");
          var result = new LinkedHashMap<String, Object>();
          result.put("accepted", true);
          switch (tool) {
            case "askQuestion" -> {
              if (mediaRequired(s)) {
                result.putAll(new InterviewQuestionFlow(db, clock).accept(s, r, args));
                break;
              }
              String question = str(args.get("question"), 1600);
              if (question.isBlank()) throw error(400, "Question must not be empty");
              if (((Number) r.get("questionCount")).intValue() >= 4)
                throw error(409, "Question coverage limit reached; propose round completion");
              db.update(
                  "update ai_interview_rounds set current_question=?,followup_count=case when"
                      + " question_count>0 then followup_count+1 else 0"
                      + " end,question_count=question_count+1,task_kind=case when task_kind in"
                      + " ('CODING','WHITEBOARD') then task_kind else 'VOICE_QUESTION' end where"
                      + " id=?",
                  question,
                  l.round);
              result.put("question", question);
            }
            case "openCodingTask", "openWhiteboardTask" -> {
              var setup = db.parse(s.get("setupJson").toString());
              if (!setup.get("category").equals("TECH") && tool.equals("openCodingTask"))
                throw error(409, "Coding is not part of this role blueprint");
              String kind = tool.equals("openCodingTask") ? "CODE" : "WHITEBOARD";
              var t = task(kind, setup.get("codingLanguage").toString());
              if (args.get("taskId") != null && !t.get("id").equals(args.get("taskId")))
                throw error(400, "Choose an authored task from the server context");
              db.update(
                  "update ai_interview_rounds set task_kind=?,task_json=? where id=?",
                  kind.equals("CODE") ? "CODING" : "WHITEBOARD",
                  db.stringify(merge(db.parse(r.get("taskJson").toString()), t)),
                  l.round);
              result.put("task", t);
            }
            case "requestResume" -> result.put("panel", "RESUME");
            case "recordArtifactReference" -> {
              String id = str(args.get("artifactId"), 36);
              db.one(
                  "select id from ai_interview_artifacts where id=? and session_id=? and"
                      + " round_id=?",
                  id,
                  l.session,
                  l.round);
              result.put("artifactId", id);
            }
            case "proposeRoundCompletion", "produceEvaluation" -> {
              result.put("requiresConfirmation", true);
              result.put("command", "complete_round");
              result.put(
                  "notice",
                  "Only the server's stored rubric evaluation can determine a simulated outcome.");
            }
            case "interviewCommand" -> {
              String command =
                  choice(
                      args.get("command"),
                      "repeat",
                      "thinking_time",
                      "clarify",
                      "pause",
                      "end",
                      "submit",
                      "open_whiteboard",
                      "continue_without_resume");
              if (Set.of("pause", "end", "submit").contains(command)) {
                result.put("requiresConfirmation", true);
                result.put("command", command.equals("end") ? "end" : command);
              } else {
                event(
                    l.session,
                    l.round,
                    "COMMAND",
                    "SYSTEM",
                    command,
                    Map.of("source", "MODEL_TOOL"),
                    null);
                result.put("command", command);
              }
            }
            default -> throw error(400, "Unsupported model tool proposal");
          }
          event(l.session, l.round, "TOOL_ACCEPTED", "SYSTEM", tool, result, replayKey);
          db.update(
              "update ai_interview_sessions set version=version+1,updated_at=? where id=?",
              time(),
              l.session);
          return db.parse(db.stringify(result));
        });
  }

  static Map<String, Object> merge(Map<String, Object> a, Map<String, Object> b) {
    var out = new LinkedHashMap<>(a);
    out.putAll(b);
    return out;
  }

  static Map<String, Object> task(String kind, String language) {
    if (kind.equals("TEXT"))
      return Map.of("id", "role-discussion-v1", "kind", "TEXT", "title", "Role discussion");
    if (kind.equals("WHITEBOARD"))
      return Map.of(
          "id",
          "resilient-order-flow-v1",
          "kind",
          "WHITEBOARD",
          "title",
          "Design a recoverable order flow",
          "prompt",
          "Sketch an API, order store, inventory boundary and notification worker. Show what"
              + " happens if inventory succeeds but a notification fails. Explain retry ownership,"
              + " idempotency and one monitoring signal.");
    String starter =
        switch (language) {
          case "python" ->
              "def longest_window(costs, budget):\n"
                  + "    # Return the earliest longest contiguous window whose sum is within"
                  + " budget.\n"
                  + "    pass\n";
          case "javascript", "typescript" ->
              "function longestWindow(costs, budget) {\n"
                  + "  // Return [start, endExclusive], or [-1, -1] if no item fits.\n"
                  + "}\n";
          case "sql" ->
              "-- Synthetic orders(customer_id, total)\n"
                  + "-- Return each customer and SUM(total), ordered by customer_id.\n"
                  + "SELECT customer_id FROM orders; -- Complete the required aggregation.\n";
          default ->
              "class Solution {\n"
                  + "    static int[] longestWindow(int[] costs, int budget) {\n"
                  + "        // Return [start, endExclusive]; prefer earliest start on ties.\n"
                  + "        throw new UnsupportedOperationException(\"Implement the window"
                  + " invariant\");\n"
                  + "    }\n"
                  + "}\n";
        };
    return Map.of(
        "id",
        language.equals("sql") ? "customer-totals-v1" : "budget-window-v1",
        "kind",
        "CODE",
        "title",
        language.equals("sql") ? "Customer order totals" : "A budgeted processing window",
        "prompt",
        language.equals("sql")
            ? "Use synthetic orders(customer_id integer,total integer): (1,20),(1,5),(2,12). Return"
                + " customer_id,total, one row per customer ordered ascending. Duplicates"
                + " contribute to totals."
            : "Given non-negative costs and budget, return the earliest longest contiguous window"
                + " with sum <= budget, as [start,endExclusive]. Return [-1,-1] if no item fits."
                + " Costs length 1..100000; values and budget 0..1000000. Discuss zeros and"
                + " integer overflow.",
        "language",
        language,
        "starterCode",
        starter,
        "schema",
        language.equals("sql")
            ? "CREATE TABLE orders(customer_id INTEGER NOT NULL,total INTEGER NOT NULL); INSERT"
                + " INTO orders(customer_id,total) VALUES(1,20),(1,5),(2,12);"
            : "",
        "sampleCases",
        language.equals("sql")
            ? List.of(Map.of("input", "(1,20),(1,5),(2,12)", "output", "1|25\n2|12"))
            : List.of(
                Map.of("input", "costs=[2,1,3,1], budget=4", "output", "[0,2]"),
                Map.of("input", "costs=[0,0,2], budget=0", "output", "[0,2]")),
        "execution",
        Map.of(
            "configured",
            false,
            "verified",
            false,
            "reason",
            "Trusted execution not configured; code discussion and local unverified practice remain"
                + " available."));
  }

  public void sweep() {
    if (clock.instant() == null) return;
    for (var head :
        db.rows(
            "select id,account_id from ai_interview_sessions where deleted_at is null and status in"
                + " ('IN_PROGRESS','JOINING','RECONNECTING','PAUSED','EVALUATING') order by"
                + " updated_at limit 100"))
      try {
        tx.executeWithoutResult(
            st -> {
              db.one("select id from accounts where id=? for update", head.get("accountId"));
              var s = owned(head.get("accountId").toString(), head.get("id").toString(), true);
              var r = round(s);
              String state = s.get("status").toString();
              Instant now = clock.instant();
              if (state.equals("IN_PROGRESS")) {
                boolean stale =
                    r.get("lastHeartbeat") == null
                        || Instant.parse(r.get("lastHeartbeat").toString())
                            .isBefore(now.minusSeconds(12));
                checkpoint(r, stale);
                int active =
                    ((Number)
                            db.one(
                                    "select active_seconds from ai_interview_rounds where id=?",
                                    r.get("id"))
                                .get("activeSeconds"))
                        .intValue();
                if (active >= ((Number) r.get("maxSeconds")).intValue()) {
                  credits.settle(s.get("accountId").toString(), r.get("id").toString(), active);
                  setState(s.get("id").toString(), r, "PAUSED");
                  db.update(
                      "update ai_interview_rounds set"
                          + " lease_token=null,meter_started_at=null,lease_until=? where id=?",
                      time().plusSeconds(120),
                      r.get("id"));
                  db.update(
                      "update ai_interview_sessions set"
                          + " failure_code='AUTHORIZED_TIME_EXHAUSTED',version=version+1 where"
                          + " id=?",
                      s.get("id"));
                } else if (stale) {
                  setState(s.get("id").toString(), r, "RECONNECTING");
                  db.update(
                      "update ai_interview_rounds set"
                          + " lease_token=null,meter_started_at=null,lease_until=? where id=?",
                      time().plusSeconds(120),
                      r.get("id"));
                  db.update(
                      "update ai_interview_sessions set"
                          + " failure_code='CONNECTION_LOST',version=version+1 where id=?",
                      s.get("id"));
                }
              } else if (r.get("leaseUntil") != null
                  && Instant.parse(r.get("leaseUntil").toString()).isBefore(now)) {
                credits.release(s.get("accountId").toString(), r.get("id").toString());
                setState(s.get("id").toString(), r, "RECOVERABLE_ERROR");
                db.update(
                    "update ai_interview_rounds set"
                        + " lease_token=null,lease_until=null,meter_started_at=null where id=?",
                    r.get("id"));
                db.update(
                    "update ai_interview_sessions set"
                        + " failure_code='RECOVERY_REQUIRED',version=version+1 where id=?",
                    s.get("id"));
              }
            });
      } catch (RuntimeException ignored) {
        /* Next bounded sweep retries; private content is never logged. */
      }
    tx.executeWithoutResult(
        st ->
            db.update(
                "delete from ai_interview_live_tickets where expires_at<?",
                time().minusMinutes(5)));
  }

  public void cleanupRetention() {
    if (clock.instant() == null) return;
    for (var row :
        db.rows(
            "select id,account_id from ai_interview_sessions where deleted_at is null and status in"
                + " ('COMPLETED','ABANDONED','RECOVERABLE_ERROR') and updated_at<? order by"
                + " updated_at limit 10",
            time().minusDays(90))) {
      try {
        delete(row.get("accountId").toString(), row.get("id").toString());
      } catch (RuntimeException ignored) {
        /* Bounded retry on the next maintenance pass; no private payload logging. */
      }
    }
  }

  @jakarta.annotation.PreDestroy
  void close() {
    jobs.shutdownNow();
  }
}
