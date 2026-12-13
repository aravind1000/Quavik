package com.quavik;

import static com.quavik.Db.*;
import static com.quavik.InterviewStudioValues.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Durable report jobs aggregate frozen round evaluations; they never call or charge an AI provider.
 */
@Service
public class InterviewStudioReportService {
  private final Db db;
  private final Clock clock;
  private final TransactionTemplate tx;
  private final ContentService content;
  private final boolean enabled;

  @Value("${quavik.interview.scheduling-enabled:true}")
  private boolean schedulingEnabled = true;

  private final AtomicBoolean busy = new AtomicBoolean();

  public InterviewStudioReportService(
      Db db,
      Clock clock,
      PlatformTransactionManager manager,
      ContentService content,
      @Value("${quavik.interview-studio-jobs-enabled:true}") boolean enabled) {
    this.db = db;
    this.clock = clock;
    this.tx = new TransactionTemplate(manager);
    this.content = content;
    this.enabled = enabled;
  }

  private OffsetDateTime time() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  private Map<String, Object> ownedSession(String owner, String id, boolean lock) {
    return db.one(
        "select * from ai_interview_sessions where id=? and account_id=? and deleted_at is null"
            + (lock ? " for update" : ""),
        uuid(id),
        owner);
  }

  public Map<String, Object> request(String owner, String session, Map<String, Object> b) {
    keys(b, "clientRequestId");
    String request = uuid(text(b, "clientRequestId", 36, true));
    return tx.execute(
        s -> {
          var state = ownedSession(owner, session, true);
          var old =
              db.rows(
                  "select * from interview_studio_report_jobs where account_id=? and"
                      + " client_request_id=?",
                  owner,
                  request);
          if (!old.isEmpty()) {
            if (!old.getFirst().get("sessionId").equals(session))
              throw error(409, "Report request identifier belongs to another session");
            return job(owner, old.getFirst().get("id").toString());
          }
          var snapshot = snapshot(state);
          String encoded = db.stringify(snapshot);
          if (encoded.length() > 262144)
            throw error(413, "Report evidence exceeds the bounded snapshot limit");
          String hash = Db.hash(encoded);
          var same =
              db.rows(
                  "select id from interview_studio_report_jobs where session_id=? and"
                      + " snapshot_hash=?",
                  session,
                  hash);
          if (!same.isEmpty()) return job(owner, same.getFirst().get("id").toString());
          if (db.count(
                      "select count(*) from interview_studio_report_jobs where state in"
                          + " ('QUEUED','RUNNING') and account_id=?",
                      owner)
                  >= 5
              || db.count(
                      "select count(*) from interview_studio_report_jobs where state in"
                          + " ('QUEUED','RUNNING')")
                  >= 100)
            throw error(
                429, "Report queue is full; retry later without creating another interview");
          String id = Db.id();
          db.update(
              "insert into"
                  + " interview_studio_report_jobs(id,account_id,session_id,client_request_id,snapshot_hash,snapshot_json,state,progress,created_at,updated_at)"
                  + " values(?,?,?,?,?,?,'QUEUED',0,?,?)",
              id,
              owner,
              session,
              request,
              hash,
              encoded,
              time(),
              time());
          return job(owner, id);
        });
  }

  private Map<String, Object> snapshot(Map<String, Object> session) {
    String id = session.get("id").toString();
    var blueprint = db.parse(session.get("blueprintJson").toString());
    var out = new LinkedHashMap<String, Object>();
    out.put("sessionId", id);
    out.put("title", session.get("title"));
    out.put("sessionVersion", session.get("version"));
    out.put("sessionStatus", session.get("status"));
    out.put("blueprintId", blueprint.get("id"));
    out.put("blueprintVersion", blueprint.get("version"));
    var roundSnapshot =
        db
            .rows(
                "select id,position,title,status,task_json,rubric_json,evaluation_json from"
                    + " ai_interview_rounds where session_id=? order by position",
                id)
            .stream()
            .map(
                r -> {
                  r.put(
                      "evaluation",
                      r.get("evaluationJson") == null
                          ? Map.of()
                          : db.parse(r.get("evaluationJson").toString()));
                  r.remove("evaluationJson");
                  r.remove("rubricJson");
                  var task = db.parse(r.get("taskJson").toString());
                  r.put(
                      "blueprintPosition",
                      task.getOrDefault(
                          "blueprintPosition", ((Number) r.get("position")).intValue() + 1));
                  r.remove("taskJson");
                  return r;
                })
            .toList();
    if (roundSnapshot.size() > 30) throw error(413, "Report attempt limit exceeded");
    out.put("rounds", roundSnapshot);
    int plannedSlots = objects(blueprint.get("rounds"), 5).size();
    var setup = db.parse(session.get("setupJson").toString());
    boolean singleRound = "ROUND".equals(setup.get("journeyMode"));
    List<Integer> expectedPositions =
        singleRound
            ? List.of(integer(setup, "selectedRound", 0, plannedSlots - 1) + 1)
            : java.util.stream.IntStream.rangeClosed(1, plannedSlots).boxed().toList();
    out.put("expectedSlots", expectedPositions.size());
    out.put("expectedPositions", expectedPositions);
    out.put(
        "scopeLabel", singleRound ? "Selected-round practice" : "Full planned practice journey");
    var latest = new LinkedHashMap<Integer, String>();
    for (var attempt : roundSnapshot)
      if (expectedPositions.contains(((Number) attempt.get("blueprintPosition")).intValue())
          && Boolean.TRUE.equals(map(attempt.get("evaluation")).get("available")))
        latest.put(
            ((Number) attempt.get("blueprintPosition")).intValue(), attempt.get("id").toString());
    out.put("overallRoundIds", new ArrayList<>(latest.values()));
    out.put(
        "aggregationRule",
        (singleRound ? "Selected-round practice. " : "Full planned practice journey. ")
            + "Latest completed evaluation per planned original blueprint round; unfinished retries"
            + " and earlier attempts are shown but excluded from the aggregate.");
    out.put(
        "transcript",
        db
            .rows(
                "select id,round_id,sequence_no,role,text_content from ai_interview_events where"
                    + " session_id=? order by sequence_no limit 100",
                id)
            .stream()
            .map(
                r -> {
                  String value = r.get("textContent").toString();
                  r.put("textContent", value.substring(0, Math.min(value.length(), 1500)));
                  return r;
                })
            .toList());
    out.put(
        "transcriptTruncated",
        db.count("select count(*) from ai_interview_events where session_id=?", id) > 100);
    out.put(
        "artifacts",
        db
            .rows(
                "select id,round_id,kind,content,version from ai_interview_artifacts where"
                    + " session_id=? order by round_id,id",
                id)
            .stream()
            .map(
                r -> {
                  String value = r.get("content").toString();
                  r.put("content", value.substring(0, Math.min(value.length(), 16000)));
                  r.put("contentHash", Db.hash(value));
                  r.put("truncated", value.length() > 16000);
                  return r;
                })
            .toList());
    return out;
  }

  public Map<String, Object> latest(String owner, String session) {
    ownedSession(owner, session, false);
    var rows =
        db.rows(
            "select id from interview_studio_report_jobs where account_id=? and session_id=? order"
                + " by created_at desc,id desc limit 1",
            owner,
            session);
    if (!rows.isEmpty()) return job(owner, rows.getFirst().get("id").toString());
    var out = new LinkedHashMap<String, Object>();
    out.put("id", null);
    out.put("sessionId", session);
    out.put("status", "NOT_REQUESTED");
    out.put("progress", 0);
    out.put("result", null);
    return out;
  }

  public Map<String, Object> job(String owner, String id) {
    var row =
        db.one(
            "select j.* from interview_studio_report_jobs j join ai_interview_sessions s on"
                + " s.id=j.session_id where j.id=? and j.account_id=? and s.deleted_at is null",
            uuid(id),
            owner);
    var out = new LinkedHashMap<String, Object>();
    for (String key :
        List.of("id", "sessionId", "progress", "snapshotHash", "createdAt", "updatedAt"))
      out.put(key, row.get(key));
    out.put("status", row.get("state"));
    out.put("errorCode", row.get("errorCode"));
    var reports =
        db.rows(
            "select id from interview_studio_reports where job_id=? and account_id=?", id, owner);
    out.put("reportId", reports.isEmpty() ? null : reports.getFirst().get("id"));
    out.put(
        "result",
        reports.isEmpty() ? null : report(owner, reports.getFirst().get("id").toString()));
    return out;
  }

  public Map<String, Object> history(String owner, int page, int size) {
    if (page < 0 || page > 10000 || size < 1 || size > 50)
      throw error(400, "Invalid report pagination");
    return Map.of(
        "items",
        db
            .rows(
                "select r.id from interview_studio_reports r join ai_interview_sessions s on"
                    + " s.id=r.session_id where r.account_id=? and s.deleted_at is null order by"
                    + " r.created_at desc,r.id limit ? offset ?",
                owner,
                size,
                page * size)
            .stream()
            .map(r -> report(owner, r.get("id").toString()))
            .toList(),
        "total",
        db.count(
            "select count(*) from interview_studio_reports r join ai_interview_sessions s on"
                + " s.id=r.session_id where r.account_id=? and s.deleted_at is null",
            owner),
        "page",
        page,
        "size",
        size);
  }

  private Map<String, Object> report(String owner, String id) {
    var r =
        db.one(
            "select r.* from interview_studio_reports r join ai_interview_sessions s on"
                + " s.id=r.session_id where r.id=? and r.account_id=? and s.deleted_at is null",
            uuid(id),
            owner);
    var out = new LinkedHashMap<String, Object>();
    out.put("reportId", r.get("id"));
    out.put("jobId", r.get("jobId"));
    for (String key :
        List.of("sessionId", "createdAt", "provenance", "overallScore", "outcome", "summary"))
      out.put(key, r.get(key));
    out.put("limitations", db.parse(r.get("limitations").toString()).get("items"));
    var frozen =
        db.parse(
            db.one(
                    "select snapshot_json from interview_studio_report_jobs where id=?",
                    r.get("jobId"))
                .get("snapshotJson")
                .toString());
    var included =
        new HashSet<>(strings(frozen.getOrDefault("overallRoundIds", List.of()), 30, 36));
    out.put("aggregationRule", frozen.get("aggregationRule"));
    out.put("scopeLabel", frozen.getOrDefault("scopeLabel", "Saved practice scope"));
    out.put(
        "rounds",
        db
            .rows(
                "select * from interview_studio_report_rounds where report_id=? order by position",
                id)
            .stream()
            .map(
                round -> {
                  var value = new LinkedHashMap<String, Object>();
                  for (String key :
                      List.of(
                          "roundId",
                          "position",
                          "title",
                          "score",
                          "outcome",
                          "evidenceStatus",
                          "summary")) value.put(key, round.get(key));
                  value.put(
                      "includedInOverall", included.contains(round.get("roundId").toString()));
                  value.put(
                      "criteria",
                      db
                          .rows(
                              "select criterion_id as"
                                  + " id,title,score,evidence_status,evidence_ids,notes from"
                                  + " interview_studio_report_criteria where report_id=? and"
                                  + " round_id=? order by sort_order",
                              id,
                              round.get("roundId"))
                          .stream()
                          .map(
                              c -> {
                                c.put(
                                    "evidenceIds",
                                    db.parse(c.get("evidenceIds").toString()).get("items"));
                                return c;
                              })
                          .toList());
                  return value;
                })
            .toList());
    out.put("priorities", priorities(owner));
    return out;
  }

  private List<Map<String, Object>> priorities(String owner) {
    var out = new ArrayList<Map<String, Object>>();
    for (var r :
        db.rows(
            "select i.id,v.payload from content_items i join content_versions v on"
                + " v.content_id=i.id and v.version=i.current_version where"
                + " i.publication='PUBLISHED' order by i.sort_order,i.id limit 200")) {
      var item = db.parse(r.get("payload").toString());
      if (!Set.of("DSA", "SQL", "DESIGN", "INCIDENT").contains(item.get("kind"))) continue;
      String id = r.get("id").toString();
      boolean locked =
          "PACK".equals(item.get("access")) && !content.productAccess(owner, "incident-pack");
      out.add(
          Map.of(
              "title",
              item.get("title"),
              "contentId",
              id,
              "href",
              locked
                  ? "/pricing"
                  : item.get("kind").equals("INCIDENT") ? "/labs/" + id : "/content/" + id,
              "reason",
              "A real published practice option; compare its topic with your missing evidence"
                  + " before choosing."));
      if (out.size() == 3) break;
    }
    return out;
  }

  @Scheduled(fixedDelayString = "${quavik.interview-studio-job-delay-ms:1500}")
  public void tick() {
    if (schedulingEnabled && enabled && clock.instant() != null) runOne();
  }

  public void runOne() {
    if (!busy.compareAndSet(false, true)) return;
    Map<String, Object> claim = null;
    try {
      claim =
          tx.execute(
              s -> {
                db.update(
                    "update interview_studio_report_jobs set state=case when attempts<3 then"
                        + " 'QUEUED' else 'FAILED'"
                        + " end,error_code='REPORT_INTERRUPTED',lease_token=null,lease_until=null"
                        + " where state='RUNNING' and lease_until<?",
                    time());
                var rows =
                    db.rows(
                        "select * from interview_studio_report_jobs where state='QUEUED' order by"
                            + " created_at,id limit 1 for update skip locked");
                if (rows.isEmpty()) return null;
                var row = rows.getFirst();
                String lease = Db.id();
                db.update(
                    "update interview_studio_report_jobs set"
                        + " state='RUNNING',progress=30,attempts=attempts+1,lease_token=?,lease_until=?,updated_at=?"
                        + " where id=?",
                    lease,
                    time().plusSeconds(30),
                    time(),
                    row.get("id"));
                row.put("leaseToken", lease);
                return row;
              });
      if (claim == null) return;
      var c = claim;
      tx.executeWithoutResult(
          s -> {
            if (db.count(
                    "select count(*) from interview_studio_report_jobs where id=? and lease_token=?"
                        + " and state='RUNNING'",
                    c.get("id"),
                    c.get("leaseToken"))
                == 0) return;
            build(c);
            db.update(
                "update interview_studio_report_jobs set"
                    + " state='COMPLETED',progress=100,lease_until=null,lease_token=null,updated_at=?"
                    + " where id=?",
                time(),
                c.get("id"));
          });
    } catch (RuntimeException e) {
      if (claim != null)
        db.update(
            "update interview_studio_report_jobs set"
                + " state='FAILED',error_code='REPORT_INVALID_EVIDENCE',lease_until=null,lease_token=null,updated_at=?"
                + " where id=? and lease_token=?",
            time(),
            claim.get("id"),
            claim.get("leaseToken"));
    } finally {
      busy.set(false);
    }
  }

  private void build(Map<String, Object> job) {
    var snapshot = db.parse(job.get("snapshotJson").toString());
    var rounds = objects(snapshot.get("rounds"), 30);
    var included = new HashSet<>(strings(snapshot.get("overallRoundIds"), 30, 36));
    int expected = integer(snapshot, "expectedSlots", 1, 5);
    String report = Db.id();
    double total = 0;
    int assessed = 0;
    boolean missing = false, retry = false, advisory = false;
    for (var row : rounds) {
      if (!included.contains(row.get("id").toString())) continue;
      var e = map(row.get("evaluation"));
      Object score = e.get("score");
      if (Boolean.TRUE.equals(e.get("available")) && score != null) {
        total += number(score, 0, 10, "score");
        assessed++;
      } else missing = true;
      if ("INSUFFICIENT_EVIDENCE".equals(e.get("outcome"))) missing = true;
      if ("RETRY_RECOMMENDED".equals(e.get("outcome"))) retry = true;
      if ("GEMINI_ADVISORY".equals(e.get("provenance"))) advisory = true;
    }
    Double overall = assessed == 0 ? null : Math.round(total / assessed * 100.0) / 100.0;
    String outcome =
        missing || assessed != expected
            ? "INSUFFICIENT_EVIDENCE"
            : retry ? "RETRY_RECOMMENDED" : "ADVANCE";
    var limits =
        List.of(
            "Practice suggestions, not employer selection, certification or a hiring prediction.",
            "Only frozen saved evaluations are aggregated. Missing or unavailable evaluations stay"
                + " unassessed.",
            "No additional Gemini request or interview-credit debit occurs when generating or"
                + " retrying this report.",
            "Code review is not trusted execution; no TESTED outcome is claimed.",
            "Export includes a bounded transcript/artifact snapshot and explicitly marks truncated"
                + " artifacts.");
    db.update(
        "insert into"
            + " interview_studio_reports(id,job_id,account_id,session_id,summary,overall_score,outcome,provenance,limitations,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?)",
        report,
        job.get("id"),
        job.get("accountId"),
        job.get("sessionId"),
        Objects.toString(snapshot.get("scopeLabel"), "Saved practice scope")
            + ". Server aggregate of "
            + assessed
            + " assessed rounds out of "
            + expected
            + " planned blueprint rounds, using only each slot's latest completed evaluation."
            + " Earlier attempts remain visible.",
        overall,
        outcome,
        advisory ? "GEMINI_ADVISORY" : "DETERMINISTIC_EVIDENCE",
        db.stringify(Map.of("items", limits)),
        time());
    for (var row : rounds) {
      var e = map(row.get("evaluation"));
      Object score = Boolean.TRUE.equals(e.get("available")) ? e.get("score") : null;
      if (score != null) number(score, 0, 10, "score");
      db.update(
          "insert into"
              + " interview_studio_report_rounds(report_id,round_id,position,title,score,outcome,evidence_status,summary)"
              + " values(?,?,?,?,?,?,?,?)",
          report,
          row.get("id"),
          row.get("position"),
          row.get("title"),
          score,
          Objects.toString(e.get("outcome"), "INSUFFICIENT_EVIDENCE"),
          score == null ? "UNASSESSED" : "REVIEWED",
          Objects.toString(
              e.get("summary"), "No completed evaluation is available for this round."));
      int i = 0;
      for (var criterion : objects(e.getOrDefault("criteria", List.of()), 8)) {
        Object value = criterion.get("score");
        if (value != null) number(value, 0, 10, "score");
        db.update(
            "insert into"
                + " interview_studio_report_criteria(report_id,round_id,criterion_id,title,score,evidence_status,evidence_ids,notes,sort_order)"
                + " values(?,?,?,?,?,?,?,?,?)",
            report,
            row.get("id"),
            text(criterion, "id", 80, true),
            text(criterion, "title", 160, true),
            value,
            value == null ? "UNASSESSED" : "REVIEWED",
            db.stringify(
                Map.of("items", strings(criterion.getOrDefault("evidenceIds", List.of()), 8, 80))),
            text(criterion, "notes", 1600, false),
            i++);
      }
    }
  }

  public Map<String, Object> export(String owner, String job) {
    var value = job(owner, job);
    var row =
        db.one(
            "select snapshot_json from interview_studio_report_jobs where id=? and account_id=?",
            job,
            owner);
    return Map.of(
        "report",
        value,
        "evidenceSnapshot",
        db.parse(row.get("snapshotJson").toString()),
        "privateExport",
        true);
  }

  public Map<String, Object> compare(String owner, String left, String right) {
    var a = report(owner, left);
    var b = report(owner, right);
    var change = new LinkedHashMap<String, Object>();
    change.put("left", a.get("overallScore"));
    change.put("right", b.get("overallScore"));
    change.put(
        "delta",
        a.get("overallScore") == null || b.get("overallScore") == null
            ? null
            : ((Number) b.get("overallScore")).doubleValue()
                - ((Number) a.get("overallScore")).doubleValue());
    return Map.of(
        "left",
        a,
        "right",
        b,
        "overallScoreChange",
        change,
        "notice",
        "Different questions, evidence or rubric versions may not be directly comparable. This is"
            + " practice feedback.");
  }

  public Map<String, Object> delete(String owner, String job) {
    job(owner, job);
    db.update("delete from interview_studio_report_jobs where id=? and account_id=?", job, owner);
    return Map.of("deleted", true, "financialAuditChanged", false);
  }

  public void purgeSession(String owner, String session) {
    db.update(
        "delete from interview_studio_report_jobs where account_id=? and session_id=?",
        owner,
        session);
  }
}
