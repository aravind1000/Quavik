package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Versioned practice rubric decisions. No employment decision or execution result is produced. */
@Service
public class InterviewSimulationService {
  static final String NOTICE =
      "Simulation only. ADVANCE and SIMULATED_OFFER describe this practice rubric, not an employer"
          + " decision, actual offer, hiring suitability, personality assessment or verified coding"
          + " result. Guided evidence is self-reported; AI evidence is advisory.";
  private final Db db;
  private final Clock clock;
  private final InterviewProvider provider;
  private final InterviewWorkspaceService workspace;
  private final InterviewAiQuota quota;
  private final TransactionTemplate tx;

  public InterviewSimulationService(
      Db db,
      Clock clock,
      InterviewProvider provider,
      InterviewWorkspaceService workspace,
      InterviewAiQuota quota,
      PlatformTransactionManager manager) {
    this.db = db;
    this.clock = clock;
    this.provider = provider;
    this.workspace = workspace;
    this.quota = quota;
    this.tx = new TransactionTemplate(manager);
  }

  void initialize(String session) {
    db.update(
        "insert into"
            + " interview_simulations(session_id,content_version,edit_version,current_round,phase,created_at,updated_at)"
            + " values(?,?,0,1,'INTRO',?,?)",
        session,
        InterviewSimulationContent.CONTENT_VERSION,
        time(),
        time());
    int roundNumber = 0, position = 0;
    for (var round : InterviewSimulationContent.rounds()) {
      int n = ++roundNumber;
      db.update(
          "insert into"
              + " interview_rounds(session_id,round_number,round_id,persona_id,interviewer_name,interviewer_role,title,introduction,warmup_question,status,first_question_position,question_count)"
              + " values(?,?,?,?,?,?,?,?,?,?,?,2)",
          session,
          n,
          round.id(),
          round.id(),
          round.interviewerName(),
          round.interviewerRole(),
          round.title(),
          round.introduction(),
          round.warmupQuestion(),
          n == 1 ? "INTRO" : "LOCKED",
          position);
      int criterionPosition = 0;
      for (var c : round.criteria())
        db.update(
            "insert into"
                + " interview_round_criteria(session_id,round_number,criterion_id,position,title,description,required)"
                + " values(?,?,?,?,?,?,?)",
            session,
            n,
            c.id(),
            criterionPosition++,
            c.title(),
            c.description(),
            c.required());
      for (var task : round.tasks()) {
        db.update(
            "insert into"
                + " interview_questions(session_id,position,question_id,topic,prompt,rubric,model_answer,origin)"
                + " values(?,?,?,?,?,?,?,'AUTHORED')",
            session,
            position,
            task.id(),
            clip(task.title(), 100),
            task.prompt(),
            db.stringify(task.rubric()),
            task.referenceExplanation());
        db.update(
            "insert into"
                + " interview_question_tasks(session_id,position,round_number,task_kind,title,starter_code,examples_json,response_expectations,reference_explanation,reference_code,checks_json,probing_questions)"
                + " values(?,?,?,?,?,?,?,?,?,?,?,?)",
            session,
            position++,
            n,
            task.kind(),
            task.title(),
            task.starterCode(),
            db.stringify(task.examples()),
            db.stringify(task.responseExpectations()),
            task.referenceExplanation(),
            task.referenceCode(),
            db.stringify(task.checks()),
            db.stringify(task.probingQuestions()));
      }
    }
  }

  boolean exists(String session) {
    return db.count("select count(*) from interview_simulations where session_id=?", session) > 0;
  }

  Map<String, Object> guidedProbe(String session, int position, int index) {
    var found =
        db.rows(
            "select probing_questions from interview_question_tasks where session_id=? and"
                + " position=?",
            session,
            position);
    if (found.isEmpty()) return null;
    var probes = jsonList(found.getFirst().get("probingQuestions"));
    return Map.of(
        "message",
        "This is an authored task-specific practice prompt, not an interpretation or automated"
            + " assessment of your answer.",
        "question",
        probes.get(Math.min(Math.max(index, 0), probes.size() - 1)),
        "focusPoints",
        List.of("Explain a concrete example and the invariant behind your current approach."),
        "label",
        "Authored progressive practice probe; no automated assessment");
  }

  boolean questionAvailable(String session) {
    return !exists(session)
        || "ACTIVE"
            .equals(
                db.one("select phase from interview_simulations where session_id=?", session)
                    .get("phase"));
  }

  void requireActiveQuestion(String session) {
    if (!questionAvailable(session))
      throw error(
          409, "Acknowledge the round introduction or complete its review before answering");
  }

  boolean pending(String session) {
    return db.count(
            "select count(*) from interview_round_reviews where session_id=? and status='PENDING'",
            session)
        > 0;
  }

  void recover(String session) {
    db.update(
        "update interview_round_reviews set"
            + " status='INTERRUPTED',failure_code='INTERRUPTED',finished_at=?,lease_token=null,lease_until=null"
            + " where session_id=? and status='PENDING' and lease_until<=?",
        time(),
        session,
        time());
  }

  void changed(String session) {
    db.update(
        "update interview_simulations set edit_version=edit_version+1,updated_at=? where"
            + " session_id=?",
        time(),
        session);
  }

  boolean advance(String session, int position) {
    if (!exists(session)) return false;
    var task =
        db.one(
            "select round_number from interview_question_tasks where session_id=? and position=?",
            session,
            position);
    var round =
        db.one(
            "select * from interview_rounds where session_id=? and round_number=?",
            session,
            task.get("roundNumber"));
    boolean last =
        position + 1 == num(round, "firstQuestionPosition") + num(round, "questionCount");
    db.update(
        "update interview_sessions set turn_count=?,status='ACTIVE',updated_at=? where id=?",
        position + 1,
        time(),
        session);
    if (last) {
      db.update(
          "update interview_simulations set phase='ROUND_REVIEW' where session_id=?", session);
      db.update(
          "update interview_rounds set status='REVIEW_PENDING' where session_id=? and"
              + " round_number=?",
          session,
          task.get("roundNumber"));
    }
    changed(session);
    return true;
  }

  Map<String, Object> task(String session, int position, boolean reveal) {
    var found =
        db.rows(
            "select * from interview_question_tasks where session_id=? and position=?",
            session,
            position);
    if (found.isEmpty()) return null;
    var row = found.getFirst();
    var result = new LinkedHashMap<String, Object>();
    result.put("kind", row.get("taskKind"));
    result.put("title", row.get("title"));
    result.put("starterCode", row.get("starterCode"));
    result.put("examples", jsonList(row.get("examplesJson")));
    result.put("responseExpectations", jsonList(row.get("responseExpectations")));
    result.put("roundNumber", row.get("roundNumber"));
    if (reveal) {
      result.put("referenceExplanation", row.get("referenceExplanation"));
      result.put("referenceCode", row.get("referenceCode"));
    }
    return result;
  }

  Map<String, Object> projection(String session) {
    var found = db.rows("select * from interview_simulations where session_id=?", session);
    if (found.isEmpty()) return null;
    var result = new LinkedHashMap<>(found.getFirst());
    result.remove("sessionId");
    result.put("version", result.remove("contentVersion"));
    result.put("notice", NOTICE);
    List<Map<String, Object>> rounds = new ArrayList<>();
    for (var row :
        db.rows(
            "select round_number as number,round_id as id,persona_id,interviewer_name as"
                + " name,interviewer_role as"
                + " role,title,introduction,warmup_question,warmup_answer,status,first_question_position,question_count,started_at,finished_at"
                + " from interview_rounds where session_id=? order by round_number",
            session)) {
      int n = num(row, "number");
      row.put("criteria", criteria(session, n));
      row.put(
          "answeredCount",
          db.count(
              "select count(*) from interview_turns t join interview_question_tasks q on"
                  + " q.session_id=t.session_id and q.position=t.position where t.session_id=? and"
                  + " q.round_number=? and t.status='REVIEWED'",
              session,
              n));
      var reviews = reviews(session, n);
      row.put("reviews", reviews);
      row.put("review", reviews.isEmpty() ? null : reviews.getLast());
      rounds.add(row);
    }
    result.put("rounds", rounds);
    return result;
  }

  void start(Authentication auth, String session, int n, Map<String, Object> body) {
    tx.executeWithoutResult(
        status -> {
          var state = owned(auth, session);
          var sim = simulation(session);
          recover(session);
          fields(
              body, Set.of("expectedVersion", "clientRequestId", "acknowledged", "warmupAnswer"));
          String request = uuid(body.get("clientRequestId"));
          String answer = text(body.get("warmupAnswer"), 2000);
          if (answer.isBlank() || !Boolean.TRUE.equals(body.get("acknowledged")))
            throw error(
                400, "Answer the warm-up and explicitly acknowledge this round introduction");
          String fingerprint = hash(db.stringify(List.of(n, answer)));
          var duplicate =
              db.rows(
                  "select round_number,start_hash from interview_rounds where session_id=? and"
                      + " start_request_id=?",
                  session,
                  request);
          if (!duplicate.isEmpty()) {
            if (num(duplicate.getFirst(), "roundNumber") != n
                || !fingerprint.equals(duplicate.getFirst().get("startHash")))
              throw error(409, "Start request ID was already used for different content");
            return;
          }
          version(sim, body);
          if (!state.get("status").equals("ACTIVE")
              || num(sim, "currentRound") != n
              || !sim.get("phase").equals("INTRO"))
            throw error(409, "This round cannot be started yet");
          db.update(
              "update interview_rounds set"
                  + " status='ACTIVE',warmup_answer=?,start_request_id=?,start_hash=?,started_at=?"
                  + " where session_id=? and round_number=? and status='INTRO'",
              answer,
              request,
              fingerprint,
              time(),
              session,
              n);
          db.update("update interview_simulations set phase='ACTIVE' where session_id=?", session);
          changed(session);
          db.update("update interview_sessions set updated_at=? where id=?", time(), session);
        });
  }

  public record Result(int status, String message) {}

  private record Claim(
      String id, String lease, InterviewProvider.RoundInput input, int status, String message) {}

  Result review(Authentication auth, String session, int n, Map<String, Object> body) {
    Claim claim = tx.execute(status -> claim(auth, session, n, body));
    if (claim.lease() != null) {
      try {
        var assessment = provider.reviewRound(claim.input());
        if (assessment == null) throw new InterviewProvider.Failure("INVALID_RESPONSE");
        tx.executeWithoutResult(status -> finish(session, n, claim, assessment, null));
      } catch (InterviewProvider.Failure failure) {
        tx.executeWithoutResult(status -> finish(session, n, claim, null, failure.code));
      } catch (RuntimeException failure) {
        tx.executeWithoutResult(status -> finish(session, n, claim, null, "UNAVAILABLE"));
      }
    }
    if (claim.id() == null) return new Result(claim.status(), claim.message());
    String status =
        db.one("select status from interview_round_reviews where id=?", claim.id())
            .get("status")
            .toString();
    return new Result(
        status.equals("REVIEWED") ? 200 : status.equals("PENDING") ? 202 : 503,
        status.equals("REVIEWED")
            ? "Practice rubric review saved."
            : status.equals("PENDING")
                ? "Round review is pending. Check its status before retrying."
                : "AI round review was unavailable. No simulated decision was invented. Your"
                    + " answers and workspace remain saved; explicitly continue with self-review"
                    + " if desired.");
  }

  private Claim claim(Authentication auth, String session, int n, Map<String, Object> body) {
    var state = owned(auth, session);
    var sim = simulation(session);
    recover(session);
    fields(body, Set.of("expectedVersion", "clientRequestId", "selfReview"));
    String request = uuid(body.get("clientRequestId"));
    String fingerprint = hash(canonical(Arrays.asList(n, body.get("selfReview"))));
    var duplicate =
        db.rows(
            "select id,round_number,request_hash from interview_round_reviews where session_id=?"
                + " and client_request_id=?",
            session,
            request);
    if (!duplicate.isEmpty()) {
      var old = duplicate.getFirst();
      if (num(old, "roundNumber") != n || !fingerprint.equals(old.get("requestHash")))
        throw error(409, "Review request ID was already used with different content");
      return new Claim(old.get("id").toString(), null, null, 200, "");
    }
    version(sim, body);
    if (!state.get("status").equals("ACTIVE")
        || num(sim, "currentRound") != n
        || !sim.get("phase").equals("ROUND_REVIEW"))
      throw error(409, "Answer both tasks in the current round before review");
    if (anyPending(session)) throw error(409, "Wait for the in-flight interviewer request");
    if (db.count(
            "select count(*) from interview_round_reviews where session_id=? and round_number=?",
            session,
            n)
        >= 3)
      throw error(
          429,
          "This round has reached its three review-request limit; recover an existing failed review"
              + " with explicit self-review");
    var criteria = criteria(session, n);
    boolean ai = state.get("mode").equals("AI");
    if (ai && body.get("selfReview") != null)
      throw error(400, "AI review cannot accept learner-provided assessment results");
    var self = ai ? null : selfAssessment(body.get("selfReview"), criteria, positions(session, n));
    if (ai && !Boolean.TRUE.equals(state.get("aiConsent")))
      throw error(403, "Explicit AI consent is required");
    int workspaceVersion = num(workspace.current(session), "version");
    var input = roundInput(session, n, criteria, workspaceVersion);
    String lease = null;
    int tokens = 0;
    if (ai && provider.configured()) {
      tokens =
          18000
              + InterviewSettings.OUTPUT_TOKENS
              + 2 * db.stringify(input).getBytes(StandardCharsets.UTF_8).length;
      lease = quota.reserve(user(auth), tokens);
      if (lease == null)
        return new Claim(
            null,
            null,
            null,
            429,
            "The shared interview AI quota or capacity is exhausted. No review request was sent;"
                + " your evidence is saved.");
    }
    String id = id(), status = ai ? (lease == null ? "PROVIDER_ERROR" : "PENDING") : "REVIEWED";
    db.update(
        "insert into"
            + " interview_round_reviews(id,session_id,round_number,client_request_id,request_hash,attempt_number,status,provenance,provider_model,workspace_version,lease_token,lease_until,reserved_tokens,failure_code,created_at,finished_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        session,
        n,
        request,
        fingerprint,
        db.count(
                "select count(*) from interview_round_reviews where session_id=? and"
                    + " round_number=?",
                session,
                n)
            + 1,
        status,
        ai ? "AI_ADVISORY" : "SELF_REPORTED",
        ai ? provider.model() : null,
        workspaceVersion,
        lease,
        lease == null ? null : time().plusSeconds(90),
        tokens,
        ai && lease == null ? "UNAVAILABLE" : null,
        time(),
        status.equals("PENDING") ? null : time());
    changed(session);
    if (!ai) completeReview(session, n, id, self, "SELF_REPORTED", workspaceVersion);
    return new Claim(id, lease, input, 200, "");
  }

  private void finish(
      String session,
      int n,
      Claim claim,
      InterviewProvider.RoundAssessment assessment,
      String failure) {
    var sessionRow = db.rows("select id from interview_sessions where id=? for update", session);
    if (sessionRow.isEmpty()) {
      quota.release(claim.lease());
      return;
    }
    var row =
        db.one(
            "select * from interview_round_reviews where id=? and session_id=?",
            claim.id(),
            session);
    if (!row.get("status").equals("PENDING") || !claim.lease().equals(row.get("leaseToken"))) {
      quota.release(claim.lease());
      return;
    }
    if (!Instant.parse(row.get("leaseUntil").toString()).isAfter(clock.instant()))
      failure = "INTERRUPTED";
    if (failure == null) {
      try {
        validate(assessment, criteria(session, n), positions(session, n));
      } catch (RuntimeException invalid) {
        failure = "INVALID_RESPONSE";
      }
    }
    if (failure != null) {
      String safe = InterviewProvider.Failure.safeCode(failure);
      db.update(
          "update interview_round_reviews set"
              + " status=?,failure_code=?,lease_token=null,lease_until=null,finished_at=? where"
              + " id=?",
          safe.equals("REFUSED")
              ? "REFUSED"
              : safe.equals("INTERRUPTED") ? "INTERRUPTED" : "PROVIDER_ERROR",
          safe,
          time(),
          claim.id());
      changed(session);
    } else
      completeReview(
          session, n, claim.id(), assessment, "AI_ADVISORY", num(row, "workspaceVersion"));
    quota.release(claim.lease());
  }

  void fallback(
      Authentication auth, String session, int n, String reviewId, Map<String, Object> body) {
    tx.executeWithoutResult(
        status -> {
          var state = owned(auth, session);
          var sim = simulation(session);
          recover(session);
          fields(body, Set.of("expectedVersion", "selfReview"));
          var row =
              db.one(
                  "select * from interview_round_reviews where id=? and session_id=? and"
                      + " round_number=?",
                  reviewId,
                  session,
                  n);
          var assessment =
              selfAssessment(body.get("selfReview"), criteria(session, n), positions(session, n));
          String fingerprint = hash(canonical(body.get("selfReview")));
          if (row.get("status").equals("REVIEWED")
              && row.get("provenance").equals("SELF_REPORTED")) {
            if (!fingerprint.equals(row.get("fallbackHash")))
              throw error(409, "This immutable self-review already has different evidence");
            return;
          }
          version(sim, body);
          if (!state.get("status").equals("ACTIVE")
              || num(sim, "currentRound") != n
              || !sim.get("phase").equals("ROUND_REVIEW")
              || !Set.of("PROVIDER_ERROR", "REFUSED", "INTERRUPTED").contains(row.get("status")))
            throw error(409, "Only the current failed round review can continue with self-review");
          if (anyPending(session)) throw error(409, "Wait for the pending interviewer request");
          db.update(
              "update interview_round_reviews set fallback_hash=? where id=?",
              fingerprint,
              reviewId);
          db.update("update interview_sessions set mode='GUIDED' where id=?", session);
          completeReview(
              session, n, reviewId, assessment, "SELF_REPORTED", num(row, "workspaceVersion"));
        });
  }

  private void completeReview(
      String session,
      int n,
      String review,
      InterviewProvider.RoundAssessment assessment,
      String provenance,
      int workspaceVersion) {
    var criteria = criteria(session, n);
    validate(assessment, criteria, positions(session, n));
    for (var evidence : assessment.criteria()) {
      db.update(
          "insert into"
              + " interview_round_evidence(review_id,session_id,round_number,criterion_id,rating,evidence)"
              + " values(?,?,?,?,?,?)",
          review,
          session,
          n,
          evidence.criterionId(),
          evidence.rating(),
          evidence.evidence());
      for (int position : evidence.questionPositions())
        db.update(
            "insert into"
                + " interview_round_evidence_positions(review_id,criterion_id,session_id,round_number,question_position)"
                + " values(?,?,?,?,?)",
            review,
            evidence.criterionId(),
            session,
            n,
            position);
    }
    var reasons = reasons(session, n, assessment, workspaceVersion);
    String decision = reasons.isEmpty() ? "ADVANCE" : "NOT_YET_READY";
    db.update(
        "update interview_round_reviews set"
            + " status='REVIEWED',provenance=?,summary=?,decision=?,lease_token=null,lease_until=null,finished_at=?"
            + " where id=?",
        provenance,
        assessment.summary(),
        decision,
        time(),
        review);
    db.update(
        "update interview_rounds set status='REVIEWED',finished_at=? where session_id=? and"
            + " round_number=?",
        time(),
        session,
        n);
    if (decision.equals("ADVANCE") && n < 3) {
      db.update(
          "update interview_simulations set current_round=?,phase='INTRO' where session_id=?",
          n + 1,
          session);
      db.update(
          "update interview_rounds set status='INTRO' where session_id=? and round_number=?",
          session,
          n + 1);
    } else {
      var distinct =
          db.rows(
              "select distinct provenance from interview_round_reviews where session_id=? and"
                  + " status='REVIEWED'",
              session);
      String finalProvenance = distinct.size() > 1 ? "MIXED" : provenance;
      db.update(
          "update interview_simulations set"
              + " phase='COMPLETED',final_outcome=?,final_provenance=?,finished_at=? where"
              + " session_id=?",
          decision.equals("ADVANCE") ? "SIMULATED_OFFER" : "NOT_YET_READY",
          finalProvenance,
          time(),
          session);
      db.update(
          "update interview_sessions set status='COMPLETED',completed_at=? where id=?",
          time(),
          session);
    }
    changed(session);
    db.update("update interview_sessions set updated_at=? where id=?", time(), session);
  }

  private List<String> reasons(
      String session, int n, InterviewProvider.RoundAssessment assessment, int version) {
    List<String> reasons = new ArrayList<>();
    for (var c : criteria(session, n))
      if (Boolean.TRUE.equals(c.get("required"))
          && assessment.criteria().stream()
              .noneMatch(
                  e -> e.criterionId().equals(c.get("id")) && e.rating().equals("DEMONSTRATED")))
        reasons.add("More practice evidence is needed for: " + c.get("title"));
    for (var task :
        db.rows(
            "select q.position,q.task_kind,t.answer,t.code,t.workspace_version from"
                + " interview_question_tasks q join interview_turns t on t.session_id=q.session_id"
                + " and t.position=q.position where q.session_id=? and q.round_number=? and"
                + " t.status='REVIEWED'",
            session,
            n)) {
      int saved = task.get("workspaceVersion") == null ? version : num(task, "workspaceVersion");
      String kind = task.get("taskKind").toString();
      if (kind.equals("CODE")
          && task.get("code").toString().isBlank()
          && db.count(
                  "select count(*) from interview_workspace_files where session_id=? and"
                      + " workspace_version=? and language<>'PLAINTEXT' and trim(source_text)<>''",
                  session,
                  saved)
              == 0)
        reasons.add(
            "Task "
                + (num(task, "position") + 1)
                + " requires submitted code or a nonempty saved source file. No code correctness"
                + " was inferred.");
      if (kind.equals("WHITEBOARD")) {
        int objects =
            db.count(
                "select count(*) from interview_workspace_objects where session_id=? and"
                    + " workspace_version=?",
                session,
                saved);
        String notes =
            db.one(
                    "select notes from interview_workspace_versions where session_id=? and"
                        + " version=?",
                    session,
                    saved)
                .get("notes")
                .toString();
        if (objects == 0 || (task.get("answer").toString().isBlank() && notes.isBlank()))
          reasons.add(
              "Task "
                  + (num(task, "position") + 1)
                  + " requires a saved diagram and an explanation or diagram notes.");
      }
    }
    return reasons;
  }

  private List<Map<String, Object>> reviews(String session, int n) {
    var rows =
        db.rows(
            "select"
                + " id,round_number,attempt_number,status,provenance,summary,decision,failure_code,provider_model,workspace_version,created_at,finished_at"
                + " from interview_round_reviews where session_id=? and round_number=? order by"
                + " attempt_number",
            session,
            n);
    for (var row : rows) {
      var evidence = new ArrayList<Map<String, Object>>();
      for (var c : criteria(session, n)) {
        var item = new LinkedHashMap<>(c);
        item.put("criterionId", item.remove("id"));
        var saved =
            db.rows(
                "select rating,evidence from interview_round_evidence where review_id=? and"
                    + " criterion_id=?",
                row.get("id"),
                item.get("criterionId"));
        if (!saved.isEmpty()) item.putAll(saved.getFirst());
        else {
          item.put("rating", null);
          item.put("evidence", null);
        }
        item.put(
            "questionPositions",
            db
                .rows(
                    "select question_position from interview_round_evidence_positions where"
                        + " review_id=? and criterion_id=? order by question_position",
                    row.get("id"),
                    item.get("criterionId"))
                .stream()
                .map(r -> r.get("questionPosition"))
                .toList());
        evidence.add(item);
      }
      row.put("criteria", evidence);
      row.put(
          "label",
          row.get("provenance").equals("SELF_REPORTED")
              ? "Self-reported practice rubric; no automated assessment"
              : "AI advisory practice rubric; not test verification or an employment decision");
      if (row.get("status").equals("REVIEWED")) {
        var a =
            new InterviewProvider.RoundAssessment(
                row.get("summary").toString(),
                evidence.stream()
                    .map(
                        e ->
                            new InterviewProvider.CriterionEvidence(
                                e.get("criterionId").toString(),
                                e.get("rating").toString(),
                                e.get("evidence").toString(),
                                ints(e.get("questionPositions"))))
                    .toList());
        var reasons = reasons(session, n, a, num(row, "workspaceVersion"));
        row.put(
            "reasons",
            reasons.isEmpty()
                ? List.of(
                    "All required practice rubric criteria have supporting evidence and required"
                        + " artifacts were supplied. This does not establish code correctness.")
                : reasons);
      } else row.put("reasons", List.of());
    }
    return rows;
  }

  private InterviewProvider.RoundInput roundInput(
      String session, int n, List<Map<String, Object>> criteria, int version) {
    var answers = new ArrayList<Map<String, Object>>();
    for (var t :
        db.rows(
            "select q.position,q.task_kind,q.title,iq.prompt,t.answer,t.code,t.feedback from"
                + " interview_question_tasks q join interview_questions iq on"
                + " iq.session_id=q.session_id and iq.position=q.position join interview_turns t on"
                + " t.session_id=q.session_id and t.position=q.position where q.session_id=? and"
                + " q.round_number=? and t.status='REVIEWED' order by q.position",
            session,
            n)) {
      var item = new LinkedHashMap<String, Object>();
      item.put("position", t.get("position"));
      item.put("taskKind", t.get("taskKind"));
      item.put("prompt", clip(t.get("prompt"), 3000));
      item.put("answer", clip(t.get("answer"), 6000));
      item.put("code", clip(t.get("code"), 12000));
      if (t.get("feedback") != null)
        item.put(
            "feedbackSummary", clip(db.parse(t.get("feedback").toString()).get("summary"), 600));
      answers.add(item);
    }
    return new InterviewProvider.RoundInput(
        n,
        db.one(
                "select title from interview_rounds where session_id=? and round_number=?",
                session,
                n)
            .get("title")
            .toString(),
        criteria.stream()
            .map(
                c ->
                    new InterviewProvider.RoundCriterion(
                        c.get("id").toString(),
                        c.get("title").toString(),
                        c.get("description").toString(),
                        Boolean.TRUE.equals(c.get("required"))))
            .toList(),
        answers,
        workspace.providerContext(session, version));
  }

  private InterviewProvider.RoundAssessment selfAssessment(
      Object value, List<Map<String, Object>> criteria, List<Integer> positions) {
    if (!(value instanceof List<?> list))
      throw error(400, "Explicit self-review for every round criterion is required");
    var evidence = new ArrayList<InterviewProvider.CriterionEvidence>();
    for (Object raw : list) {
      if (!(raw instanceof Map<?, ?> map)) throw error(400, "Invalid self-review criterion");
      @SuppressWarnings("unchecked")
      var row = (Map<String, Object>) map;
      fields(row, Set.of("criterionId", "rating", "evidence", "questionPositions"));
      evidence.add(
          new InterviewProvider.CriterionEvidence(
              text(row.get("criterionId"), 40),
              text(row.get("rating"), 16),
              text(row.get("evidence"), 1500),
              ints(row.get("questionPositions"))));
    }
    var result =
        new InterviewProvider.RoundAssessment(
            "The learner explicitly self-reviewed this round against the displayed rubric. These"
                + " statements are self-reported and do not establish tested correctness.",
            evidence);
    validate(result, criteria, positions);
    return result;
  }

  private void validate(
      InterviewProvider.RoundAssessment assessment,
      List<Map<String, Object>> criteria,
      List<Integer> positions) {
    if (assessment == null
        || assessment.summary() == null
        || assessment.summary().isBlank()
        || assessment.summary().length() > 1800
        || assessment.criteria() == null
        || assessment.criteria().size() != criteria.size())
      throw error(400, "Review must cover every criterion exactly once");
    var ids = new HashSet<String>();
    for (var e : assessment.criteria()) {
      if (e == null
          || !ids.add(e.criterionId())
          || criteria.stream().noneMatch(c -> c.get("id").equals(e.criterionId()))
          || !Set.of("DEMONSTRATED", "NEEDS_WORK", "NOT_OBSERVED").contains(e.rating())
          || e.evidence() == null
          || e.evidence().isBlank()
          || e.evidence().length() > 1500
          || e.questionPositions() == null
          || e.questionPositions().size() > 2
          || new HashSet<>(e.questionPositions()).size() != e.questionPositions().size()
          || !positions.containsAll(e.questionPositions())
          || (e.rating().equals("DEMONSTRATED") && e.questionPositions().isEmpty()))
        throw error(
            400,
            "Use valid evidence and this round's submitted question positions for every criterion");
    }
  }

  private List<Map<String, Object>> criteria(String session, int n) {
    return db.rows(
        "select criterion_id as id,title,description,required from interview_round_criteria where"
            + " session_id=? and round_number=? order by position",
        session,
        n);
  }

  private List<Integer> positions(String session, int n) {
    return db
        .rows(
            "select position from interview_question_tasks where session_id=? and round_number=?"
                + " order by position",
            session,
            n)
        .stream()
        .map(r -> num(r, "position"))
        .toList();
  }

  private boolean anyPending(String session) {
    return pending(session)
        || db.count(
                "select count(*) from interview_turns where session_id=? and status<>'REVIEWED'",
                session)
            > 0
        || db.count(
                "select count(*) from interview_clarifications where session_id=? and"
                    + " status='PENDING'",
                session)
            > 0;
  }

  private Map<String, Object> owned(Authentication auth, String session) {
    String owner = user(auth);
    db.one("select id from accounts where id=? for update", owner);
    return db.one(
        "select * from interview_sessions where id=? and account_id=? for update", session, owner);
  }

  private Map<String, Object> simulation(String session) {
    return db.one("select * from interview_simulations where session_id=?", session);
  }

  private void version(Map<String, Object> sim, Map<String, Object> body) {
    if (InterviewWorkspaceService.integer(body.get("expectedVersion"), 0, Integer.MAX_VALUE)
        != num(sim, "editVersion"))
      throw error(409, "The simulation changed. Reload before applying this round action.");
  }

  private void fields(Map<String, Object> body, Set<String> allowed) {
    if (body == null || !allowed.containsAll(body.keySet()))
      throw error(400, "Unknown simulation field");
  }

  private String uuid(Object value) {
    if (!(value instanceof String s)
        || !s.matches(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))
      throw error(400, "A UUID clientRequestId is required");
    return UUID.fromString(s).toString();
  }

  private String text(Object value, int max) {
    if (!(value instanceof String s)
        || s.length() > max
        || s.matches("(?s).*[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F].*"))
      throw error(400, "Invalid practice text");
    return s;
  }

  private List<Integer> ints(Object raw) {
    if (!(raw instanceof List<?> values)) throw error(400, "Use an array of question positions");
    return values.stream().map(v -> InterviewWorkspaceService.integer(v, 0, 7)).toList();
  }

  private List<?> jsonList(Object value) {
    return db.json.readValue(value.toString(), List.class);
  }

  private String canonical(Object value) {
    return db.stringify(sorted(value));
  }

  private Object sorted(Object value) {
    if (value instanceof Map<?, ?> map) {
      var sorted = new TreeMap<String, Object>();
      map.forEach((k, v) -> sorted.put(k.toString(), sorted(v)));
      return sorted;
    }
    if (value instanceof List<?> list) return list.stream().map(this::sorted).toList();
    return value;
  }

  private int num(Map<String, Object> row, String key) {
    return ((Number) row.get(key)).intValue();
  }

  private String clip(Object value, int max) {
    String s = Objects.toString(value, "");
    return s.length() > max ? s.substring(0, max) : s;
  }

  private OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }
}
