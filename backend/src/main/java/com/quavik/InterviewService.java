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
import tools.jackson.core.type.TypeReference;

@Service
public class InterviewService {
  private final Db db;
  private final InterviewQuestionBank bank;
  private final InterviewProvider provider;
  private final InterviewSettings limits;
  private final Clock clock;
  private final TransactionTemplate tx;
  private final InterviewWorkspaceService workspace;
  private final InterviewSimulationService simulations;
  private final InterviewAiQuota aiQuota;
  static final String NOTICE =
      "Private interview practice. Rubrics and AI suggestions are learning aids; no code is"
          + " executed, tests verified, hiring suitability scored or career outcome predicted.";

  public InterviewService(
      Db db,
      InterviewQuestionBank bank,
      InterviewProvider provider,
      InterviewSettings limits,
      Clock clock,
      PlatformTransactionManager manager,
      InterviewWorkspaceService workspace,
      InterviewSimulationService simulations,
      InterviewAiQuota aiQuota) {
    this.db = db;
    this.bank = bank;
    this.provider = provider;
    this.limits = limits;
    this.clock = clock;
    this.tx = new TransactionTemplate(manager);
    this.workspace = workspace;
    this.simulations = simulations;
    this.aiQuota = aiQuota;
  }

  Map<String, Object> config() {
    return Map.ofEntries(
        Map.entry("aiAvailable", provider.configured()),
        Map.entry("modes", provider.configured() ? List.of("GUIDED", "AI") : List.of("GUIDED")),
        Map.entry(
            "reason",
            provider.configured()
                ? "Provider configured. Availability is checked on each request."
                : "AI is unavailable until a Gemini API key is configured. Guided practice works"
                    + " without a key."),
        Map.entry("model", provider.model()),
        Map.entry("maxTurns", 8),
        Map.entry("formats", List.of("LEGACY", "SIMULATION")),
        Map.entry("simulationAvailable", true),
        Map.entry("simulationNotice", InterviewSimulationService.NOTICE),
        Map.entry(
            "workspaceLimits",
            Map.of(
                "files",
                8,
                "fileChars",
                12000,
                "sourceChars",
                36000,
                "objects",
                100,
                "whiteboardBytes",
                131072,
                "savedVersions",
                200)),
        Map.entry("clarificationsPerQuestion", 3),
        Map.entry("clarificationsPerSession", 16),
        Map.entry("answerMaxChars", 6000),
        Map.entry("codeMaxChars", 12000),
        Map.entry("tracks", List.of("JAVA", "BACKEND", "DESIGN", "BEHAVIORAL", "MIXED")),
        Map.entry("userDailyRequests", limits.userRequests),
        Map.entry("globalDailyRequests", limits.globalRequests),
        Map.entry("notice", NOTICE),
        Map.entry(
            "trackNotice",
            "Tracks emphasize the selected subject, then include adjacent backend practice."));
  }

  Map<String, Object> sessions(Authentication auth, int page, int size) {
    String owner = user(auth);
    if (page < 0 || page > 100 || size < 1 || size > 50) throw error(400, "Invalid pagination");
    return Map.of(
        "items",
        db.rows(
            "select"
                + " id,title,mode,track,status,max_turns,turn_count,ai_consent,camera_telemetry_consent,created_at,updated_at,completed_at"
                + " from interview_sessions where account_id=? order by updated_at desc,id limit ?"
                + " offset ?",
            owner,
            size,
            page * size),
        "total",
        db.count("select count(*) from interview_sessions where account_id=?", owner),
        "page",
        page,
        "size",
        size);
  }

  Map<String, Object> create(Authentication auth, InterviewRequests.Create body) {
    String owner = user(auth);
    boolean simulation = "SIMULATION".equals(body.format());
    if (simulation && body.maxTurns() != 6)
      throw error(400, "Three-round simulations contain exactly six tasks");
    if (body.mode().equals("AI") && !Boolean.TRUE.equals(body.aiConsent()))
      throw error(400, "Explicit AI consent is required for AI mode");
    if (body.mode().equals("AI") && !provider.configured())
      throw error(503, "AI is unavailable. Choose guided practice; no AI session was created.");
    String session =
        tx.execute(
            status -> {
              db.one("select id from accounts where id=? for update", owner);
              if (db.count("select count(*) from interview_sessions where account_id=?", owner)
                  >= 100)
                throw error(
                    409, "Keep at most 100 interview sessions; delete an older session first.");
              String id = id();
              OffsetDateTime now = time();
              String title =
                  body.title() == null || body.title().isBlank()
                      ? "Interview practice"
                      : body.title().trim();
              db.update(
                  "insert into"
                      + " interview_sessions(id,account_id,title,mode,track,status,max_turns,turn_count,ai_consent,camera_telemetry_consent,created_at,updated_at)"
                      + " values(?,?,?,?,?,'ACTIVE',?,0,?,?,?,?)",
                  id,
                  owner,
                  title,
                  body.mode(),
                  body.track(),
                  body.maxTurns(),
                  Boolean.TRUE.equals(body.aiConsent()),
                  Boolean.TRUE.equals(body.cameraTelemetryConsent()),
                  now,
                  now);
              int position = 0;
              if (simulation) simulations.initialize(id);
              else
                for (var question : bank.select(body.track(), body.maxTurns())) {
                  db.update(
                      "insert into"
                          + " interview_questions(session_id,position,question_id,topic,prompt,rubric,model_answer,origin)"
                          + " values(?,?,?,?,?,?,?,'AUTHORED')",
                      id,
                      position++,
                      question.id(),
                      question.topic(),
                      question.prompt(),
                      db.stringify(question.rubric()),
                      question.modelAnswer());
                }
              db.update(
                  "insert into interview_drafts(session_id,answer,code,updated_at)"
                      + " values(?,'','',?)",
                  id,
                  now);
              workspace.initialize(id);
              return id;
            });
    return detail(owner, session);
  }

  Map<String, Object> detail(Authentication auth, String session) {
    return detail(user(auth), session);
  }

  private Map<String, Object> detail(String owner, String session) {
    return tx.execute(
        status -> {
          Map<String, Object> state = owned(owner, session, true);
          recover(session);
          Map<String, Object> result = new LinkedHashMap<>(state);
          result.remove("accountId");
          var simulation = simulations.projection(session);
          result.put("format", simulation == null ? "LEGACY" : "SIMULATION");
          result.put("simulation", simulation);
          result.put(
              "draft",
              db.one(
                  "select answer,code,updated_at from interview_drafts where session_id=?",
                  session));
          int current = number(state, "turnCount");
          result.put(
              "currentQuestion",
              !state.get("status").equals("COMPLETED")
                      && current < number(state, "maxTurns")
                      && simulations.questionAvailable(session)
                  ? question(session, current, false)
                  : null);
          List<Map<String, Object>> turns = new ArrayList<>();
          for (var turn :
              db.rows(
                  "select"
                      + " id,position,client_request_id,answer,code,status,provenance,feedback,provider_model,failure_code,created_at,finished_at,workspace_version"
                      + " from interview_turns where session_id=? order by position",
                  session)) {
            Map<String, Object> exposed = new LinkedHashMap<>(turn);
            exposed.put("question", question(session, number(turn, "position"), true));
            exposed.put(
                "feedback",
                turn.get("feedback") == null ? null : db.parse(turn.get("feedback").toString()));
            exposed.put(
                "canSelfReview",
                Set.of("PROVIDER_ERROR", "REFUSED", "INTERRUPTED").contains(turn.get("status")));
            turns.add(exposed);
          }
          result.put("turns", turns);
          result.put("workspace", workspace.current(session));
          result.put("clarifications", clarifications(session));
          result.put("clarificationUsage", clarificationUsage(session, current));
          var camera =
              db.rows(
                  "select"
                      + " samples,face_present_samples,multiple_faces_samples,away_samples,movement_events,duration_seconds,updated_at"
                      + " from interview_camera_summaries where session_id=?",
                  session);
          result.put("cameraSummary", camera.isEmpty() ? null : camera.getFirst());
          result.put(
              "cameraNotice",
              "Optional client-reported framing/movement counts. No video, audio, images, landmarks"
                  + " or biometric identifiers are stored or sent to AI. These counts do not assess"
                  + " an answer or a person.");
          result.put("notice", NOTICE);
          return result;
        });
  }

  Map<String, Object> draft(Authentication auth, String session, InterviewRequests.Draft draft) {
    String owner = user(auth);
    tx.executeWithoutResult(
        status -> {
          Map<String, Object> state = owned(owner, session, true);
          recover(session);
          if (state.get("status").equals("COMPLETED"))
            throw error(409, "Completed interviews are read-only");
          simulations.requireActiveQuestion(session);
          if (db.count(
                  "select count(*) from interview_turns where session_id=? and status<>'REVIEWED'",
                  session)
              > 0)
            throw error(
                409,
                "The submitted answer is immutable. Continue with guided self-review before editing"
                    + " the next question.");
          Map<String, Object> question = question(session, number(state, "turnCount"), false);
          if (number(state, "turnCount") != draft.expectedQuestionPosition()
              || !question.get("id").equals(draft.expectedQuestionId()))
            throw error(
                409,
                "This interview has advanced to another question. Your draft was not overwritten."
                    + " Refresh the session before saving.");
          saveDraft(session, draft.answer(), draft.code());
        });
    return detail(owner, session);
  }

  Map<String, Object> lifecycle(Authentication auth, String session, String action) {
    String owner = user(auth);
    tx.executeWithoutResult(
        status -> {
          Map<String, Object> state = owned(owner, session, true);
          recover(session);
          if (pending(session))
            throw error(409, "An answer is being assessed; wait for its outcome");
          String current = state.get("status").toString();
          String desired =
              switch (action) {
                case "pause" -> "PAUSED";
                case "resume" -> "ACTIVE";
                case "complete" -> "COMPLETED";
                default -> throw error(400, "Unknown action");
              };
          if (current.equals(desired)) return;
          if (current.equals("COMPLETED")) throw error(409, "Completed interviews are read-only");
          if (desired.equals("COMPLETED")) {
            if (simulations.exists(session))
              throw error(
                  409,
                  "Complete the simulation through its three round reviews; this action cannot"
                      + " create a simulated offer");
            if (number(state, "turnCount") == 0)
              throw error(409, "Submit at least one answer before completing practice");
            if (db.count(
                    "select count(*) from interview_turns where session_id=? and"
                        + " status<>'REVIEWED'",
                    session)
                > 0) throw error(409, "Review the saved failed answer or continue guided first");
          }
          db.update(
              "update interview_sessions set status=?,updated_at=?,completed_at=? where id=?",
              desired,
              time(),
              desired.equals("COMPLETED") ? time() : null,
              session);
          simulations.changed(session);
        });
    return detail(owner, session);
  }

  Map<String, Object> delete(Authentication auth, String session) {
    String owner = user(auth);
    tx.executeWithoutResult(
        status -> {
          owned(owner, session, true);
          recover(session);
          if (pending(session))
            throw error(
                409, "Wait for the in-flight provider request before deleting this interview");
          db.update("delete from interview_sessions where id=?", session);
        });
    return Map.of("deleted", true);
  }

  public record AnswerResult(int status, Map<String, Object> body) {}

  private record Claim(
      String turn, String lease, InterviewProvider.Input input, int status, String message) {}

  AnswerResult answer(Authentication auth, String session, InterviewRequests.Answer body) {
    String owner = user(auth);
    Claim claim = tx.execute(status -> claim(owner, session, body));
    if (claim.lease() != null) {
      try {
        InterviewProvider.Assessment assessment = provider.assess(claim.input());
        tx.executeWithoutResult(status -> finish(session, claim, assessment, null));
      } catch (InterviewProvider.Failure failure) {
        tx.executeWithoutResult(status -> finish(session, claim, null, failure.code));
      } catch (RuntimeException failure) {
        tx.executeWithoutResult(status -> finish(session, claim, null, "UNAVAILABLE"));
      }
    }
    Map<String, Object> detail = detail(owner, session);
    if (claim.turn() == null) {
      detail.put("message", claim.message());
      return new AnswerResult(claim.status(), detail);
    }
    Map<String, Object> turn =
        db.one(
            "select status from interview_turns where id=? and session_id=?",
            claim.turn(),
            session);
    String state = turn.get("status").toString();
    if (state.equals("PENDING")) {
      detail.put(
          "message",
          "The saved answer is still being assessed. Refresh this interview; do not submit another"
              + " request.");
      return new AnswerResult(202, detail);
    }
    if (!state.equals("REVIEWED")) {
      detail.put(
          "message",
          "AI assessment was unavailable or declined. Your submitted answer and draft are saved."
              + " Continue with guided self-review; this answer will not be sent again.");
      return new AnswerResult(503, detail);
    }
    return new AnswerResult(200, detail);
  }

  private Claim claim(String owner, String session, InterviewRequests.Answer body) {
    db.one("select id from accounts where id=? for update", owner);
    Map<String, Object> state = owned(owner, session, true);
    recover(session);
    String requestId = UUID.fromString(body.clientRequestId()).toString();
    String fingerprint = hash(db.stringify(List.of(body.answer(), body.code())));
    var duplicate =
        db.rows(
            "select t.id,t.request_hash,t.position,q.question_id from interview_turns t join"
                + " interview_questions q on q.session_id=t.session_id and q.position=t.position"
                + " where t.session_id=? and t.client_request_id=?",
            session,
            requestId);
    if (!duplicate.isEmpty()) {
      var previous = duplicate.getFirst();
      if (!previous.get("requestHash").equals(fingerprint)
          || number(previous, "position") != body.expectedQuestionPosition()
          || !previous.get("questionId").equals(body.expectedQuestionId()))
        throw error(409, "A request ID cannot be reused for a different answer or question");
      return new Claim(duplicate.getFirst().get("id").toString(), null, null, 200, "");
    }
    if (!state.get("status").equals("ACTIVE"))
      throw error(409, "Resume the interview before submitting an answer");
    simulations.requireActiveQuestion(session);
    if (body.answer().isBlank() && body.code().isBlank())
      throw error(400, "Write an answer or a code discussion before submitting");
    if (db.count(
            "select count(*) from interview_turns where session_id=? and status<>'REVIEWED'",
            session)
        > 0) throw error(409, "Review the existing saved answer before starting another turn");
    if (pendingClarification(session))
      throw error(409, "Wait for the in-flight interviewer clarification before submitting");
    int position = number(state, "turnCount");
    if (position >= number(state, "maxTurns"))
      throw error(409, "This interview has reached its turn limit");
    Map<String, Object> question = question(session, position, false);
    if (position != body.expectedQuestionPosition()
        || !question.get("id").equals(body.expectedQuestionId()))
      throw error(
          409,
          "This interview has advanced to another question. Your answer was not submitted. Refresh"
              + " the session and review your saved draft.");
    saveDraft(session, body.answer(), body.code());
    boolean ai = state.get("mode").equals("AI");
    String turn = id(), lease = null;
    int reservation = 0;
    InterviewProvider.Input input =
        new InterviewProvider.Input(
            question.get("prompt").toString(),
            strings(question.get("rubric")),
            body.answer(),
            body.code(),
            workspace.providerContext(session, number(workspace.current(session), "version")),
            conversation(session));
    if (ai && !Boolean.TRUE.equals(state.get("aiConsent")))
      throw error(403, "AI consent is required");
    if (ai && provider.configured()) {
      reservation =
          12000
              + InterviewSettings.OUTPUT_TOKENS
              + 2 * db.stringify(input).getBytes(StandardCharsets.UTF_8).length;
      lease = reserve(owner, reservation);
      if (lease == null)
        return new Claim(
            null,
            null,
            null,
            429,
            "AI capacity or the daily quota is exhausted. Your draft is saved. Try later or start"
                + " guided practice.");
    }
    String turnState = ai ? (lease == null ? "PROVIDER_ERROR" : "PENDING") : "REVIEWED";
    String provenance = ai ? "AI_ADVISORY" : "GUIDED_SELF_REVIEW";
    db.update(
        "insert into"
            + " interview_turns(id,session_id,position,client_request_id,request_hash,answer,code,status,provenance,feedback,provider_model,failure_code,lease_token,lease_until,reserved_tokens,created_at,finished_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        turn,
        session,
        position,
        requestId,
        fingerprint,
        body.answer(),
        body.code(),
        turnState,
        provenance,
        ai ? null : db.stringify(guidance(question)),
        ai ? provider.model() : null,
        ai && lease == null ? "UNAVAILABLE" : null,
        lease,
        lease == null ? null : time().plusSeconds(90),
        reservation,
        time(),
        turnState.equals("PENDING") ? null : time());
    db.update(
        "update interview_turns set workspace_version=? where id=?",
        number(workspace.current(session), "version"),
        turn);
    if (!ai) advance(session, position, number(state, "maxTurns"));
    return new Claim(turn, lease, input, 200, "");
  }

  private String reserve(String owner, int tokens) {
    return aiQuota.reserve(owner, tokens);
  }

  private void finish(
      String session, Claim claim, InterviewProvider.Assessment assessment, String failure) {
    var state = db.rows("select * from interview_sessions where id=? for update", session);
    if (state.isEmpty()) {
      release(claim.lease());
      return;
    }
    Map<String, Object> turn =
        db.one(
            "select status,lease_token,lease_until,position from interview_turns where id=?",
            claim.turn());
    if (!turn.get("status").equals("PENDING") || !claim.lease().equals(turn.get("leaseToken"))) {
      release(claim.lease());
      return;
    }
    if (!Instant.parse(turn.get("leaseUntil").toString()).isAfter(clock.instant()))
      failure = "INTERRUPTED";
    if (failure != null) {
      String safe = InterviewProvider.Failure.safeCode(failure);
      db.update(
          "update interview_turns set"
              + " status=?,failure_code=?,lease_until=null,lease_token=null,finished_at=? where"
              + " id=?",
          safe.equals("REFUSED")
              ? "REFUSED"
              : safe.equals("INTERRUPTED") ? "INTERRUPTED" : "PROVIDER_ERROR",
          safe,
          time(),
          claim.turn());
    } else {
      db.update(
          "update interview_turns set"
              + " status='REVIEWED',feedback=?,lease_until=null,lease_token=null,finished_at=?"
              + " where id=?",
          db.stringify(assessment.feedback()),
          time(),
          claim.turn());
      int position = number(turn, "position"), max = number(state.getFirst(), "maxTurns");
      if (position + 1 < max && !simulations.exists(session))
        db.update(
            "update interview_questions set question_id=?,topic='Adaptive"
                + " follow-up',prompt=?,rubric=?,model_answer=?,origin='AI_ADVISORY' where"
                + " session_id=? and position=?",
            "ai-follow-up-" + claim.turn(),
            assessment.followUpQuestion(),
            db.stringify(assessment.followUpRubric()),
            assessment.followUpExample(),
            session,
            position + 1);
      advance(session, position, max);
    }
    release(claim.lease());
  }

  Map<String, Object> selfReview(Authentication auth, String session, String turnId) {
    String owner = user(auth);
    tx.executeWithoutResult(
        status -> {
          Map<String, Object> state = owned(owner, session, true);
          recover(session);
          Map<String, Object> turn =
              db.one("select * from interview_turns where id=? and session_id=?", turnId, session);
          if (turn.get("status").equals("REVIEWED")
              && turn.get("provenance").equals("GUIDED_FALLBACK")) return;
          if (!Set.of("PROVIDER_ERROR", "REFUSED", "INTERRUPTED").contains(turn.get("status")))
            throw error(
                409, "Only a failed or interrupted AI answer can continue with guided self-review");
          int position = number(turn, "position");
          if (position != number(state, "turnCount"))
            throw error(409, "This turn has already advanced");
          db.update(
              "update interview_turns set"
                  + " status='REVIEWED',provenance='GUIDED_FALLBACK',feedback=?,finished_at=? where"
                  + " id=?",
              db.stringify(guidance(question(session, position, true))),
              time(),
              turnId);
          db.update("update interview_sessions set mode='GUIDED' where id=?", session);
          advance(session, position, number(state, "maxTurns"));
        });
    return detail(owner, session);
  }

  Map<String, Object> camera(
      Authentication auth, String session, InterviewRequests.CameraSummary body) {
    String owner = user(auth);
    tx.executeWithoutResult(
        status -> {
          Map<String, Object> state = owned(owner, session, true);
          if (!Boolean.TRUE.equals(state.get("cameraTelemetryConsent")))
            throw error(403, "Aggregate camera telemetry requires separate consent");
          if (body.facePresentSamples() > body.samples()
              || body.multipleFacesSamples() > body.facePresentSamples()
              || body.awaySamples() > body.samples())
            throw error(400, "Camera counts are inconsistent");
          if (body.durationSeconds()
              > Math.max(
                      0,
                      Duration.between(
                              Instant.parse(state.get("createdAt").toString()), clock.instant())
                          .getSeconds())
                  + 5) throw error(400, "Camera duration exceeds session age");
          var previous =
              db.rows("select * from interview_camera_summaries where session_id=?", session);
          if (!previous.isEmpty()) {
            Map<String, Object> old = previous.getFirst();
            if (body.samples() < number(old, "samples")
                || body.facePresentSamples() < number(old, "facePresentSamples")
                || body.multipleFacesSamples() < number(old, "multipleFacesSamples")
                || body.awaySamples() < number(old, "awaySamples")
                || body.movementEvents() < number(old, "movementEvents")
                || body.durationSeconds() < number(old, "durationSeconds"))
              throw error(409, "Camera summary counters are cumulative and cannot decrease");
            db.update(
                "update interview_camera_summaries set"
                    + " samples=?,face_present_samples=?,multiple_faces_samples=?,away_samples=?,movement_events=?,duration_seconds=?,updated_at=?"
                    + " where session_id=?",
                body.samples(),
                body.facePresentSamples(),
                body.multipleFacesSamples(),
                body.awaySamples(),
                body.movementEvents(),
                body.durationSeconds(),
                time(),
                session);
          } else
            db.update(
                "insert into"
                    + " interview_camera_summaries(session_id,samples,face_present_samples,multiple_faces_samples,away_samples,movement_events,duration_seconds,updated_at)"
                    + " values(?,?,?,?,?,?,?,?)",
                session,
                body.samples(),
                body.facePresentSamples(),
                body.multipleFacesSamples(),
                body.awaySamples(),
                body.movementEvents(),
                body.durationSeconds(),
                time());
        });
    return detail(owner, session);
  }

  Map<String, Object> withdrawCamera(Authentication auth, String session) {
    String owner = user(auth);
    tx.executeWithoutResult(
        status -> {
          owned(owner, session, true);
          db.update("delete from interview_camera_summaries where session_id=?", session);
          db.update(
              "update interview_sessions set camera_telemetry_consent=false,updated_at=? where"
                  + " id=?",
              time(),
              session);
        });
    return detail(owner, session);
  }

  private record ClarificationClaim(
      String id,
      String lease,
      InterviewProvider.ClarificationInput input,
      int status,
      String message) {}

  AnswerResult clarify(Authentication auth, String session, InterviewRequests.Clarification body) {
    String owner = user(auth);
    ClarificationClaim claim = tx.execute(status -> claimClarification(owner, session, body));
    if (claim.lease() != null) {
      try {
        var response = provider.clarify(claim.input());
        if (response == null) throw new InterviewProvider.Failure("INVALID_RESPONSE");
        tx.executeWithoutResult(status -> finishClarification(session, claim, response, null));
      } catch (InterviewProvider.Failure failure) {
        tx.executeWithoutResult(status -> finishClarification(session, claim, null, failure.code));
      } catch (RuntimeException failure) {
        tx.executeWithoutResult(status -> finishClarification(session, claim, null, "UNAVAILABLE"));
      }
    }
    var detail = detail(owner, session);
    if (claim.id() == null) {
      detail.put("message", claim.message());
      return new AnswerResult(claim.status(), detail);
    }
    String state =
        db.one(
                "select status from interview_clarifications where id=? and session_id=?",
                claim.id(),
                session)
            .get("status")
            .toString();
    if (state.equals("PENDING")) {
      detail.put(
          "message",
          "The saved clarification is still pending. Refresh this session; do not create another"
              + " request.");
      return new AnswerResult(202, detail);
    }
    if (!state.equals("REVIEWED")) {
      detail.put(
          "message",
          "The AI interviewer was unavailable or declined. Your question and draft context are"
              + " saved. No AI response was fabricated; continue with the visible rubric or guided"
              + " practice.");
      return new AnswerResult(503, detail);
    }
    return new AnswerResult(200, detail);
  }

  private ClarificationClaim claimClarification(
      String owner, String session, InterviewRequests.Clarification body) {
    db.one("select id from accounts where id=? for update", owner);
    var state = owned(owner, session, true);
    recover(session);
    String requestId = UUID.fromString(body.clientRequestId()).toString();
    String kind = body.kind() == null ? "CLARIFY" : body.kind();
    // Hash the submitted fields, including omitted-vs-explicit draft context, so replay does not
    // depend on a later draft/workspace or question state.
    String fingerprint =
        hash(
            db.stringify(
                Arrays.asList(
                    body.expectedQuestionId(),
                    body.expectedQuestionPosition(),
                    kind,
                    body.message(),
                    body.answer(),
                    body.code())));
    var duplicate =
        db.rows(
            "select id,request_hash from interview_clarifications where session_id=? and"
                + " client_request_id=?",
            session,
            requestId);
    if (!duplicate.isEmpty()) {
      if (!fingerprint.equals(duplicate.getFirst().get("requestHash")))
        throw error(409, "A clarification request ID cannot be reused with different content");
      return new ClarificationClaim(duplicate.getFirst().get("id").toString(), null, null, 200, "");
    }
    if (!state.get("status").equals("ACTIVE"))
      throw error(409, "Resume this interview before asking for a clarification");
    simulations.requireActiveQuestion(session);
    if (pending(session)) throw error(409, "Wait for the in-flight interviewer request");
    int position = number(state, "turnCount");
    if (position >= number(state, "maxTurns"))
      throw error(409, "The interview has reached its turn limit");
    var question = question(session, position, false);
    if (position != body.expectedQuestionPosition()
        || !question.get("id").equals(body.expectedQuestionId()))
      throw error(
          409, "The question changed. Your clarification was not sent; refresh the session first.");
    if (db.count(
            "select count(*) from interview_turns where session_id=? and status<>'REVIEWED'",
            session)
        > 0)
      throw error(409, "Review the existing saved answer before requesting another clarification");
    var usage = clarificationUsage(session, position);
    requireReplyCapacity(usage);
    if (((Number) usage.get("attemptQuestionCount")).intValue() >= 6
        || ((Number) usage.get("attemptSessionCount")).intValue() >= 32)
      throw error(
          429,
          "Clarification attempt limit reached. Failed attempts remain saved; continue with the"
              + " visible rubric or guided recovery.");
    if (usage.get("cooldownUntil") != null)
      throw error(
          429,
          "Wait ten seconds after the failed provider request before making another attempt."
              + " Repeating a provider billing failure will not resolve it.");
    var draft = db.one("select answer,code from interview_drafts where session_id=?", session);
    String answer = body.answer() == null ? draft.get("answer").toString() : body.answer();
    String code = body.code() == null ? draft.get("code").toString() : body.code();
    int version = number(workspace.current(session), "version");
    var input =
        new InterviewProvider.ClarificationInput(
            question.get("prompt").toString(),
            strings(question.get("rubric")),
            kind,
            body.message(),
            answer,
            code,
            workspace.providerContext(session, version),
            conversation(session),
            priorClarifications(session, position));
    boolean ai = state.get("mode").equals("AI");
    String lease = null;
    int reservation = 0;
    if (ai && !Boolean.TRUE.equals(state.get("aiConsent")))
      throw error(403, "AI consent is required");
    if (ai && provider.configured()) {
      reservation =
          12000
              + InterviewSettings.OUTPUT_TOKENS
              + 2 * db.stringify(input).getBytes(StandardCharsets.UTF_8).length;
      lease = reserve(owner, reservation);
      if (lease == null)
        return new ClarificationClaim(
            null,
            null,
            null,
            429,
            "AI capacity or the daily quota is exhausted. Your current workspace and previously"
                + " saved draft are unchanged; no clarification request was sent.");
    }
    String id = id(), turnState = ai ? (lease == null ? "PROVIDER_ERROR" : "PENDING") : "REVIEWED";
    int probeIndex =
        db.count(
            "select count(*) from interview_clarifications where session_id=? and position=? and"
                + " status='REVIEWED'",
            session,
            position);
    Map<String, Object> guided = guidedClarification(session, question, kind, probeIndex);
    db.update(
        "insert into"
            + " interview_clarifications(id,session_id,position,client_request_id,request_hash,kind,message,answer_context,code_context,workspace_version,status,provenance,response,provider_model,failure_code,lease_token,lease_until,reserved_tokens,created_at,finished_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        session,
        position,
        requestId,
        fingerprint,
        kind,
        body.message(),
        answer,
        code,
        version,
        turnState,
        ai ? "AI_ADVISORY" : "GUIDED",
        ai ? null : db.stringify(guided),
        ai ? provider.model() : null,
        ai && lease == null ? "UNAVAILABLE" : null,
        lease,
        lease == null ? null : time().plusSeconds(90),
        reservation,
        time(),
        turnState.equals("PENDING") ? null : time());
    db.update("update interview_clarifications set probe_index=? where id=?", probeIndex, id);
    db.update("update interview_sessions set updated_at=? where id=?", time(), session);
    return new ClarificationClaim(id, lease, input, 200, "");
  }

  private void finishClarification(
      String session,
      ClarificationClaim claim,
      InterviewProvider.Interjection response,
      String failure) {
    var sessions = db.rows("select id from interview_sessions where id=? for update", session);
    if (sessions.isEmpty()) {
      release(claim.lease());
      return;
    }
    var row =
        db.one(
            "select status,lease_token,lease_until from interview_clarifications where id=?",
            claim.id());
    if (!row.get("status").equals("PENDING") || !claim.lease().equals(row.get("leaseToken"))) {
      release(claim.lease());
      return;
    }
    if (!Instant.parse(row.get("leaseUntil").toString()).isAfter(clock.instant()))
      failure = "INTERRUPTED";
    if (failure != null) {
      String safe = InterviewProvider.Failure.safeCode(failure);
      db.update(
          "update interview_clarifications set"
              + " status=?,failure_code=?,lease_token=null,lease_until=null,finished_at=? where"
              + " id=?",
          safe.equals("REFUSED")
              ? "REFUSED"
              : safe.equals("INTERRUPTED") ? "INTERRUPTED" : "PROVIDER_ERROR",
          safe,
          time(),
          claim.id());
    } else
      db.update(
          "update interview_clarifications set"
              + " status='REVIEWED',response=?,lease_token=null,lease_until=null,finished_at=?"
              + " where id=?",
          db.stringify(response.response()),
          time(),
          claim.id());
    release(claim.lease());
  }

  private List<Map<String, Object>> clarifications(String session) {
    var rows =
        db.rows(
            "select c.id,c.position,c.position as"
                + " question_position,q.question_id,c.client_request_id,c.kind,c.message,c.status,c.provenance,c.response,c.provider_model,c.failure_code,c.workspace_version,c.created_at,c.finished_at"
                + " from interview_clarifications c join interview_questions q on"
                + " q.session_id=c.session_id and q.position=c.position where c.session_id=? order"
                + " by c.created_at,c.id",
            session);
    rows.forEach(
        row -> {
          if (row.get("response") != null)
            row.put("response", db.parse(row.get("response").toString()));
        });
    return rows;
  }

  Map<String, Object> guidedClarification(
      Authentication auth, String session, String clarificationId) {
    String owner = user(auth);
    tx.executeWithoutResult(
        status -> {
          var state = owned(owner, session, true);
          recover(session);
          var row =
              db.one(
                  "select * from interview_clarifications where id=? and session_id=?",
                  clarificationId,
                  session);
          if (row.get("status").equals("REVIEWED") && row.get("provenance").equals("GUIDED"))
            return;
          if (!Set.of("PROVIDER_ERROR", "REFUSED", "INTERRUPTED").contains(row.get("status")))
            throw error(409, "Only a failed clarification can continue with a guided prompt");
          if (!state.get("status").equals("ACTIVE")
              || number(state, "turnCount") != number(row, "position"))
            throw error(409, "This clarification is no longer on the active question");
          requireReplyCapacity(clarificationUsage(session, number(row, "position")));
          int guidedProbeIndex =
              db.count(
                  "select count(*) from interview_clarifications where session_id=? and position=?"
                      + " and status='REVIEWED'",
                  session,
                  number(row, "position"));
          db.update(
              "update interview_clarifications set"
                  + " status='REVIEWED',provenance='GUIDED',response=?,probe_index=?,finished_at=?"
                  + " where id=?",
              db.stringify(
                  guidedClarification(
                      session,
                      question(session, number(row, "position"), false),
                      row.get("kind").toString(),
                      guidedProbeIndex)),
              guidedProbeIndex,
              time(),
              clarificationId);
          db.update(
              "update interview_sessions set mode='GUIDED',updated_at=? where id=?",
              time(),
              session);
        });
    return detail(owner, session);
  }

  private void requireReplyCapacity(Map<String, Object> usage) {
    if (((Number) usage.get("replyQuestionCount")).intValue() >= 3
        || ((Number) usage.get("replySessionCount")).intValue() >= 16)
      throw error(
          429,
          "Clarification reply limit reached; continue with your answer or the visible rubric");
  }

  private Map<String, Object> clarificationUsage(String session, int position) {
    int replies = 0, questionReplies = 0, attempts = 0, questionAttempts = 0;
    Instant cooldown = null;
    for (var row :
        db.rows(
            "select position,status,finished_at from interview_clarifications where session_id=?",
            session)) {
      attempts++;
      boolean same = number(row, "position") == position;
      if (same) questionAttempts++;
      String state = row.get("status").toString();
      if (Set.of("REVIEWED", "PENDING").contains(state)) {
        replies++;
        if (same) questionReplies++;
      } else if (Set.of("PROVIDER_ERROR", "REFUSED", "INTERRUPTED").contains(state)
          && row.get("finishedAt") != null) {
        Instant until = Instant.parse(row.get("finishedAt").toString()).plusSeconds(10);
        if (until.isAfter(clock.instant()) && (cooldown == null || until.isAfter(cooldown)))
          cooldown = until;
      }
    }
    var out = new LinkedHashMap<String, Object>();
    out.put("replyQuestionLimit", 3);
    out.put("replySessionLimit", 16);
    out.put("attemptQuestionLimit", 6);
    out.put("attemptSessionLimit", 32);
    out.put("replyQuestionCount", questionReplies);
    out.put("replySessionCount", replies);
    out.put("attemptQuestionCount", questionAttempts);
    out.put("attemptSessionCount", attempts);
    out.put("cooldownSeconds", 10);
    out.put("cooldownUntil", cooldown == null ? null : cooldown.toString());
    return out;
  }

  private Map<String, Object> guidedClarification(
      String session, Map<String, Object> question, String kind, int probeIndex) {
    var authored = simulations.guidedProbe(session, number(question, "position"), probeIndex);
    if (authored != null) return authored;
    return Map.of(
        "message",
        "Let's make the reasoning concrete before moving on.",
        "question",
        kind.equals("NUDGE")
            ? "What is the next assumption, example or tradeoff you would explain?"
            : "Which part of the requirement or rubric needs clarification? State your"
                + " interpretation and an example.",
        "focusPoints",
        question.get("rubric"),
        "label",
        "Guided rubric prompt; no automated assessment");
  }

  private List<Map<String, Object>> priorClarifications(String session, int position) {
    return db.rows(
        "select kind,message,response from interview_clarifications where session_id=? and"
            + " position=? and status='REVIEWED' order by created_at,id limit 2",
        session,
        position);
  }

  private List<Map<String, Object>> conversation(String session) {
    return db
        .rows(
            "select q.prompt,t.answer,t.feedback from interview_turns t join interview_questions q"
                + " on q.session_id=t.session_id and q.position=t.position where t.session_id=? and"
                + " t.status='REVIEWED' order by t.position desc limit 2",
            session)
        .stream()
        .map(
            row -> {
              var result = new LinkedHashMap<String, Object>();
              result.put("question", truncate(row.get("prompt"), 1200));
              result.put("answer", truncate(row.get("answer"), 2000));
              if (row.get("feedback") != null)
                result.put(
                    "feedbackSummary",
                    truncate(db.parse(row.get("feedback").toString()).get("summary"), 600));
              return (Map<String, Object>) result;
            })
        .toList()
        .reversed();
  }

  private String truncate(Object value, int length) {
    String text = Objects.toString(value, "");
    return text.length() <= length ? text : text.substring(0, length);
  }

  private boolean pendingClarification(String session) {
    return db.count(
            "select count(*) from interview_clarifications where session_id=? and status='PENDING'",
            session)
        > 0;
  }

  private Map<String, Object> owned(String owner, String session, boolean lock) {
    return db.one(
        "select * from interview_sessions where id=? and account_id=?"
            + (lock ? " for update" : ""),
        session,
        owner);
  }

  private void recover(String session) {
    simulations.recover(session);
    db.update(
        "update interview_turns set"
            + " status='INTERRUPTED',failure_code='INTERRUPTED',finished_at=?,lease_token=null,lease_until=null"
            + " where session_id=? and status='PENDING' and lease_until<=?",
        time(),
        session,
        time());
    db.update(
        "update interview_clarifications set"
            + " status='INTERRUPTED',failure_code='INTERRUPTED',finished_at=?,lease_token=null,lease_until=null"
            + " where session_id=? and status='PENDING' and lease_until<=?",
        time(),
        session,
        time());
  }

  private boolean pending(String session) {
    return db.count(
                "select count(*) from interview_turns where session_id=? and status='PENDING'",
                session)
            > 0
        || pendingClarification(session)
        || simulations.pending(session);
  }

  private void release(String lease) {
    aiQuota.release(lease);
  }

  private void saveDraft(String session, String answer, String code) {
    db.update(
        "update interview_drafts set answer=?,code=?,updated_at=? where session_id=?",
        answer,
        code,
        time(),
        session);
    db.update("update interview_sessions set updated_at=? where id=?", time(), session);
  }

  private void advance(String session, int position, int max) {
    if (simulations.advance(session, position)) {
      saveDraft(session, "", "");
      return;
    }
    db.update(
        "update interview_sessions set turn_count=?,status=?,completed_at=?,updated_at=? where"
            + " id=?",
        position + 1,
        position + 1 >= max ? "COMPLETED" : "ACTIVE",
        position + 1 >= max ? time() : null,
        time(),
        session);
    saveDraft(session, "", "");
  }

  private Map<String, Object> question(String session, int position, boolean reveal) {
    Map<String, Object> row =
        db.one(
            "select question_id,position,topic,prompt,rubric,model_answer,origin from"
                + " interview_questions where session_id=? and position=?",
            session,
            position);
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("id", row.get("questionId"));
    result.put("position", row.get("position"));
    result.put("topic", row.get("topic"));
    result.put("prompt", row.get("prompt"));
    result.put("rubric", strings(row.get("rubric")));
    result.put("origin", row.get("origin"));
    if (reveal) result.put("modelAnswer", row.get("modelAnswer"));
    var task = simulations.task(session, position, reveal);
    if (task != null) {
      result.put("taskKind", task.get("kind"));
      result.put("task", task);
    }
    return result;
  }

  private Map<String, Object> guidance(Map<String, Object> question) {
    return Map.of(
        "summary",
        "Use the question rubric and reference discussion to review your answer.",
        "strengths",
        List.of(),
        "improvements",
        List.of(),
        "nextSteps",
        question.get("rubric"),
        "label",
        "Guided self-review; no automated assessment");
  }

  @SuppressWarnings("unchecked")
  private List<String> strings(Object value) {
    if (value instanceof List<?> list) return list.stream().map(Object::toString).toList();
    return db.json.readValue(value.toString(), new TypeReference<List<String>>() {});
  }

  private int number(Map<String, Object> row, String key) {
    return ((Number) row.get(key)).intValue();
  }

  private OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }
}
