package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class LearningController {
  private final Db db;
  private final ContentService content;
  private final LearningService learning;
  private final Clock clock;
  private final WorkspaceService workspace;
  private final FocusSessionService focus;
  private final PlannerService planner;

  public LearningController(
      Db db,
      ContentService content,
      LearningService learning,
      Clock clock,
      WorkspaceService workspace,
      FocusSessionService focus,
      PlannerService planner) {
    this.db = db;
    this.content = content;
    this.learning = learning;
    this.clock = clock;
    this.workspace = workspace;
    this.focus = focus;
    this.planner = planner;
  }

  @GetMapping("/dashboard")
  Map<String, Object> dashboard(Authentication auth) {
    String u = user(auth);
    ZoneId zone =
        ZoneId.of(db.one("select timezone from accounts where id=?", u).get("timezone").toString());
    LocalDate today = LocalDate.now(clock.withZone(zone));
    Map<String, Object> out = new LinkedHashMap<>();
    out.put(
        "completed",
        db.count(
            "select count(*) from progress where account_id=? and status in"
                + " ('SELF_COMPLETED','CHECK_PASSED','VERIFIED')",
            u));
    out.put(
        "read", db.count("select count(*) from progress where account_id=? and status='READ'", u));
    out.put(
        "verified",
        db.count("select count(*) from progress where account_id=? and status='VERIFIED'", u));
    out.put("notesCount", db.count("select count(*) from notes where account_id=?", u));
    out.put(
        "dueRevision",
        db.rows(
            "select r.*,v.title from revision_items r join content_items i on i.id=r.content_id"
                + " join content_versions v on v.content_id=i.id and v.version=i.current_version"
                + " where r.account_id=? and r.due_at<=? order by r.due_at limit 20",
            u,
            now()));
    out.put("todayTasks", planner.todayTasks(auth));
    out.put(
        "recentAttempts",
        db.rows(
            "select"
                + " a.id,a.content_id,a.content_version,a.mode,a.status,a.provenance,a.created_at,v.title"
                + " from attempts a join content_versions v on v.content_id=a.content_id and"
                + " v.version=a.content_version where a.account_id=? order by a.created_at desc"
                + " limit 8",
            u));
    out.put(
        "topics",
        db.rows(
            "select v.topic,count(*) as total,sum(case when p.status in"
                + " ('SELF_COMPLETED','CHECK_PASSED','VERIFIED') then 1 else 0 end) as completed"
                + " from content_items i join content_versions v on v.content_id=i.id and"
                + " v.version=i.current_version left join progress p on p.content_id=i.id and"
                + " p.account_id=? where i.publication='PUBLISHED' and v.kind<>'LESSON' group by"
                + " v.topic order by v.topic",
            u));
    var next =
        db.rows(
            "select i.id from track_entries e join track_sections s on s.id=e.section_id join"
                + " content_items i on i.id=e.content_id join content_versions v on"
                + " v.content_id=i.id and v.version=i.current_version left join progress p on"
                + " p.content_id=i.id and p.account_id=? where i.publication='PUBLISHED' and"
                + " v.access='FREE' and v.kind<>'LESSON' and (p.status is null or p.status='READ')"
                + " order by s.sort_order,e.sort_order limit 1",
            u);
    out.put(
        "nextContent",
        next.isEmpty()
            ? null
            : content.listing(content.publishedRaw(next.getFirst().get("id").toString()), auth));
    out.put("today", today.toString());
    out.put("timezone", zone.toString());
    out.put("pinnedSubjects", workspace.pinnedSubjects(u));
    out.put("focusSecondsToday", focus.focusSecondsToday(u));
    out.put(
        "metricsExplanation",
        "Completion counts self-marked, knowledge-check and verified work separately. Opening a"
            + " page does not establish mastery. Only a trusted evaluator can award verified"
            + " completion.");
    return out;
  }

  @GetMapping("/drafts/{id}")
  Map<String, Object> draft(@PathVariable String id, Authentication auth) {
    var raw = content.allowed(id, auth);
    var found =
        db.rows(
            "select content_id,content_version,code,updated_at from code_drafts where account_id=?"
                + " and content_id=?",
            user(auth),
            id);
    Map<String, Object> result =
        found.isEmpty()
            ? new LinkedHashMap<>(
                Map.of(
                    "contentId",
                    id,
                    "contentVersion",
                    raw.get("version"),
                    "code",
                    Objects.toString(raw.get("starterCode"), "")))
            : found.getFirst();
    result.put("latestVersion", raw.get("version"));
    result.put(
        "versionChanged",
        !result.get("contentVersion").toString().equals(raw.get("version").toString()));
    return result;
  }

  @PutMapping("/drafts/{id}")
  @Transactional
  Map<String, Object> draftSave(
      @PathVariable String id, Authentication auth, @RequestBody Map<String, Object> body) {
    String u = user(auth);
    var raw = content.allowed(id, auth);
    String code = text(body, "code", 100000);
    int version = ((Number) raw.get("version")).intValue();
    if (db.update(
            "update code_drafts set code=?,content_version=?,updated_at=? where account_id=? and"
                + " content_id=?",
            code,
            version,
            now(),
            u,
            id)
        == 0)
      db.update(
          "insert into code_drafts(account_id,content_id,content_version,code,updated_at)"
              + " values(?,?,?,?,?)",
          u,
          id,
          version,
          code,
          now());
    return draft(id, auth);
  }

  @GetMapping("/notes")
  List<Map<String, Object>> notes(Authentication auth, @RequestParam(defaultValue = "") String q) {
    if (q.length() > 100) throw error(400, "Search is too long");
    return db.rows(
        "select n.*,v.title from notes n join content_items i on i.id=n.content_id join"
            + " content_versions v on v.content_id=i.id and v.version=i.current_version where"
            + " n.account_id=? and lower(n.text) like ? order by n.updated_at desc limit 200",
        user(auth),
        "%" + q.toLowerCase(Locale.ROOT) + "%");
  }

  @PostMapping("/notes")
  Map<String, Object> addNote(Authentication auth, @RequestBody Map<String, Object> body) {
    String c = required(body, "contentId", 100);
    content.allowed(c, auth);
    String note = id();
    db.update(
        "insert into notes(id,account_id,content_id,text,updated_at) values(?,?,?,?,?)",
        note,
        user(auth),
        c,
        required(body, "text", 30000),
        now());
    return db.one("select * from notes where id=?", note);
  }

  @PutMapping("/notes/{id}")
  Map<String, Object> editNote(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    String u = user(auth);
    db.one("select id from notes where id=? and account_id=?", id, u);
    String c = required(body, "contentId", 100);
    content.allowed(c, auth);
    db.update(
        "update notes set content_id=?,text=?,updated_at=? where id=? and account_id=?",
        c,
        required(body, "text", 30000),
        now(),
        id,
        u);
    return db.one("select * from notes where id=? and account_id=?", id, u);
  }

  @DeleteMapping("/notes/{id}")
  Map<String, Object> deleteNote(Authentication auth, @PathVariable String id) {
    if (db.update("delete from notes where id=? and account_id=?", id, user(auth)) == 0)
      throw error(404, "Not found");
    return Map.of("deleted", true);
  }

  @GetMapping("/bookmarks")
  List<Map<String, Object>> bookmarks(
      Authentication auth, @RequestParam(defaultValue = "") String q) {
    if (q.length() > 100) throw error(400, "Search is too long");
    return db.rows(
        "select b.content_id,b.created_at,v.title,v.kind,v.topic from bookmarks b join"
            + " content_items i on i.id=b.content_id join content_versions v on v.content_id=i.id"
            + " and v.version=i.current_version where b.account_id=? and lower(v.title) like ?"
            + " order by b.created_at desc limit 200",
        user(auth),
        "%" + q.toLowerCase(Locale.ROOT) + "%");
  }

  @PostMapping("/bookmarks")
  Map<String, Object> bookmark(Authentication auth, @RequestBody Map<String, Object> body) {
    String u = user(auth), c = required(body, "contentId", 100);
    content.allowed(c, auth);
    db.update(
        "insert into bookmarks(account_id,content_id,created_at) select ?,?,? where not"
            + " exists(select 1 from bookmarks where account_id=? and content_id=?)",
        u,
        c,
        now(),
        u,
        c);
    return Map.of("saved", true);
  }

  @DeleteMapping("/bookmarks/{id}")
  Map<String, Object> unbookmark(Authentication auth, @PathVariable String id) {
    db.update("delete from bookmarks where account_id=? and content_id=?", user(auth), id);
    return Map.of("deleted", true);
  }

  @GetMapping("/attempts")
  List<Map<String, Object>> attempts(
      Authentication auth, @RequestParam(required = false) String contentId) {
    String u = user(auth);
    if (contentId != null) content.allowed(contentId, auth);
    return contentId == null
        ? db.rows(
            "select id,content_id,content_version,mode,status,provenance,created_at,finished_at"
                + " from attempts where account_id=? order by created_at desc limit 100",
            u)
        : db.rows(
            "select id,content_id,content_version,mode,status,provenance,created_at,finished_at"
                + " from attempts where account_id=? and content_id=? order by created_at desc"
                + " limit 100",
            u,
            contentId);
  }

  @GetMapping("/attempts/{id}")
  Map<String, Object> attempt(Authentication auth, @PathVariable String id) {
    var a = db.one("select * from attempts where id=? and account_id=?", id, user(auth));
    content.allowed(a.get("contentId").toString(), auth);
    a.put("code", a.remove("source"));
    return a;
  }

  @PostMapping("/attempts")
  ResponseEntity<?> submit(Authentication auth, @RequestBody Map<String, Object> body) {
    String u = user(auth), c = required(body, "contentId", 100), mode = required(body, "mode", 20);
    var raw = content.allowed(c, auth);
    if (!Set.of("SAMPLES", "SUBMIT", "SELF_REPORT").contains(mode))
      throw error(400, "Unsupported execution mode");
    String code = text(body, "code", 100000), report = text(body, "report", 30000);
    if (raw.get("kind").equals("SQL") && !mode.equals("SELF_REPORT")) validateSql(code);
    boolean self = mode.equals("SELF_REPORT");
    if (self && !raw.get("kind").equals("INCIDENT"))
      throw error(400, "Local reports are supported for incident labs only");
    if (!self)
      return ResponseEntity.status(503)
          .body(
              Map.of(
                  "code",
                  "EXECUTION_UNAVAILABLE",
                  "status",
                  "EXECUTION_UNAVAILABLE",
                  "executionAvailable",
                  false,
                  "provenance",
                  "NOT_EXECUTED",
                  "verified",
                  false,
                  "message",
                  "Hosted execution is unavailable. No evaluator ran and no acceptance was"
                      + " awarded."));
    String a = id();
    String status = "SELF_REPORTED";
    db.update(
        "insert into"
            + " attempts(id,account_id,content_id,content_version,mode,status,provenance,source,report,created_at,finished_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?)",
        a,
        u,
        c,
        raw.get("version"),
        mode,
        status,
        "SELF_REPORTED",
        code,
        report,
        now(),
        now());
    return ResponseEntity.status(201)
        .body(
            Map.of(
                "id",
                a,
                "status",
                status,
                "provenance",
                "SELF_REPORTED",
                "message",
                "Local report saved. It cannot create a verified achievement.",
                "verified",
                false));
  }

  private void validateSql(String query) {
    String sql = query.strip();
    if (sql.isEmpty()) throw error(400, "Enter a SELECT query");
    String noTrailing = sql.endsWith(";") ? sql.substring(0, sql.length() - 1) : sql;
    String upper = noTrailing.toUpperCase(Locale.ROOT);
    if (!upper.matches("(?s)^SELECT\\b.*")
        || noTrailing.contains(";")
        || upper.contains("--")
        || upper.contains("/*")
        || upper.matches(
            "(?s).*\\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|COPY|GRANT|REVOKE|CALL|DO|TRUNCATE|MERGE|INTO|PG_[A-Z0-9_]*|INFORMATION_SCHEMA|DBLINK|LO_IMPORT|LOAD|SET|EXTENSION)\\b.*"))
      throw error(
          400,
          "Only a single supported read-only SELECT is accepted. Writes, comments, system"
              + " namespaces and file/network functions are rejected. The query was not executed.");
  }

  @GetMapping("/revision")
  List<Map<String, Object>> revision(Authentication auth) {
    return db.rows(
        "select r.*,v.title,v.kind from revision_items r join content_items i on i.id=r.content_id"
            + " join content_versions v on v.content_id=i.id and v.version=i.current_version where"
            + " r.account_id=? order by r.due_at limit 200",
        user(auth));
  }

  @PostMapping("/revision/{id}/feedback")
  @Transactional
  Map<String, Object> feedback(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    String u = user(auth), rating = required(body, "rating", 20);
    if (!Set.of("AGAIN", "HARD", "COMFORTABLE").contains(rating))
      throw error(400, "Choose AGAIN, HARD or COMFORTABLE");
    var r = db.one("select * from revision_items where id=? and account_id=?", id, u);
    int previous = ((Number) r.get("intervalDays")).intValue();
    int next =
        rating.equals("AGAIN")
            ? 1
            : rating.equals("HARD")
                ? Math.min(30, Math.max(2, previous + 1))
                : Math.min(90, Math.max(3, previous * 2));
    db.update(
        "insert into"
            + " revision_feedback(id,revision_id,rating,previous_interval,next_interval,created_at)"
            + " values(?,?,?,?,?,?)",
        id(),
        id,
        rating,
        previous,
        next,
        now());
    db.update(
        "update revision_items set interval_days=?,due_at=?,last_rating=?,updated_at=? where id=?"
            + " and account_id=?",
        next,
        now().plusDays(next),
        rating,
        now(),
        id,
        u);
    return db.one("select * from revision_items where id=? and account_id=?", id, u);
  }

  @GetMapping("/export")
  Map<String, Object> export(Authentication auth) {
    String u = user(auth);
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("exportedAt", now());
    out.put(
        "profile",
        db.one("select id,email,display_name,timezone,created_at from accounts where id=?", u));
    for (String table :
        List.of(
            "progress",
            "reward_ledger",
            "reward_sync_state",
            "gamification_preferences",
            "goodie_orders",
            "coin_spending_ledger",
            "learner_profiles",
            "dsa_problem_progress",
            "dsa_problem_bookmarks",
            "sql_problem_progress",
            "sql_problem_bookmarks",
            "notes",
            "bookmarks",
            "code_drafts",
            "planner_tasks",
            "planner_preferences",
            "planner_content_goals",
            "planner_aptitude_goals",
            "planner_weekly_availability",
            "planner_day_overrides",
            "revision_items",
            "lab_progress",
            "lab_explanations",
            "lab_hints",
            "portfolio",
            "workspace_lists",
            "workspace_snippets",
            "workspace_bugs",
            "workspace_pins",
            "focus_sessions",
            "focus_preferences",
            "focus_routines",
            "interview_credit_lots",
            "interview_credit_holds",
            "interview_credit_ledger",
            "interview_credit_promo_claims",
            "aptitude_attempts",
            "aptitude_practice_sessions",
            "community_posts",
            "community_comments",
            "community_reports",
            "support_tickets"))
      out.put(camel(table), db.rows("select * from " + table + " where account_id=?", u));
    out.put(
        "revisionFeedback",
        db.rows(
            "select f.* from revision_feedback f join revision_items r on r.id=f.revision_id where"
                + " r.account_id=?",
            u));
    out.put("attempts", db.rows("select * from attempts where account_id=?", u));
    out.put(
        "planSubscriptions",
        db.rows(
            "select"
                + " id,offer_id,offer_version,plan_id,plan_name,term_months,price_minor,currency,provider_mode,provider_subscription_id,client_request_id,state,provider_status,cancel_at_end,cancel_requested,total_cycles,billed_cycles,created_at,updated_at"
                + " from plan_subscriptions where account_id=?",
            u));
    out.put(
        "subscriptionInvoices",
        db.rows(
            "select i.* from subscription_invoices i join plan_subscriptions s on"
                + " s.id=i.subscription_id where s.account_id=?",
            u));
    out.put(
        "subscriptionPayments",
        db.rows(
            "select p.* from subscription_payments p join subscription_invoices i on"
                + " i.provider_invoice_id=p.provider_invoice_id join plan_subscriptions s on"
                + " s.id=i.subscription_id where s.account_id=?",
            u));
    out.put(
        "subscriptionAdjustments",
        db.rows(
            "select a.* from subscription_adjustments a join subscription_payments p on"
                + " p.provider_payment_id=a.provider_payment_id join subscription_invoices i on"
                + " i.provider_invoice_id=p.provider_invoice_id join plan_subscriptions s on"
                + " s.id=i.subscription_id where s.account_id=?",
            u));
    out.put(
        "subscriptionEvents",
        db.rows(
            "select e.id,e.event_type,e.subscription_id,e.created_at from subscription_events e"
                + " join plan_subscriptions s on s.id=e.subscription_id where s.account_id=?",
            u));
    out.put(
        "interviewCreditAllocations",
        db.rows(
            "select a.* from interview_credit_allocations a join interview_credit_holds h on"
                + " h.id=a.hold_id where h.account_id=?",
            u));
    out.put(
        "interviewCreditPurchases",
        db.rows(
            "select p.* from interview_credit_order_packs p join payment_orders o on"
                + " o.id=p.order_id where o.account_id=?",
            u));
    out.put(
        "studioSessions",
        db.rows(
            "select"
                + " id,title,status,version,setup_json,blueprint_json,profile_id,current_round,ai_consent,retention_days,failure_code,created_at,updated_at,ended_at,deleted_at,media_policy"
                + " from ai_interview_sessions where account_id=?",
            u));
    out.put(
        "studioRounds",
        db.rows(
            "select"
                + " r.id,r.session_id,r.position,r.title,r.status,r.active_seconds,r.max_seconds,r.task_kind,r.current_question,r.rubric_json,r.task_json,r.followup_count,r.question_count,r.practice_override,r.outcome,r.evaluation_json,r.started_at,r.ended_at"
                + " from ai_interview_rounds r join ai_interview_sessions s on s.id=r.session_id"
                + " where s.account_id=?",
            u));
    out.put(
        "studioEvents",
        db.rows(
            "select"
                + " e.id,e.session_id,e.round_id,e.sequence_no,e.kind,e.role,e.text_content,e.payload,e.created_at"
                + " from ai_interview_events e join ai_interview_sessions s on s.id=e.session_id"
                + " where s.account_id=?",
            u));
    out.put(
        "studioQuestions",
        db.rows(
            "select q.* from ai_interview_questions q join ai_interview_rounds r on r.id=q.round_id"
                + " join ai_interview_sessions s on s.id=r.session_id where s.account_id=?",
            u));
    out.put(
        "studioProviderUsage",
        db.rows(
            "select"
                + " q.id,q.round_id,q.sample_no,q.prompt_tokens,q.output_tokens,q.total_tokens,q.created_at"
                + " from ai_interview_usage q join ai_interview_rounds r on r.id=q.round_id join"
                + " ai_interview_sessions s on s.id=r.session_id where s.account_id=?",
            u));
    out.put(
        "studioArtifacts",
        db.rows(
            "select"
                + " a.id,a.session_id,a.round_id,a.kind,a.content,a.version,a.created_at,a.updated_at"
                + " from ai_interview_artifacts a join ai_interview_sessions s on s.id=a.session_id"
                + " where s.account_id=?",
            u));
    out.put(
        "paymentOrders",
        db.rows(
            "select"
                + " id,product_id,product_title,price_minor,currency,provider,provider_mode,state,client_request_id,created_at,updated_at,reconciled_at"
                + " from payment_orders where account_id=? order by created_at,id",
            u));
    out.put(
        "paymentEntitlements",
        db.rows(
            "select product_id,source_order,active,updated_at from entitlements where account_id=?",
            u));
    out.put(
        "goodieShipping",
        db.rows(
            "select s.* from goodie_shipping s join goodie_orders o on o.id=s.order_id where"
                + " o.account_id=?",
            u));
    out.put(
        "goodieOrderEvents",
        db.rows(
            "select"
                + " e.id,e.order_id,e.actor_role,e.from_status,e.to_status,e.note,e.reason,e.created_at"
                + " from goodie_order_events e join goodie_orders o on o.id=e.order_id where"
                + " o.account_id=?",
            u));
    out.put(
        "friendInvites",
        db.rows(
            "select id,status,created_at,expires_at,accepted_at from friend_invites where"
                + " account_id=?",
            u));
    out.put(
        "friendships",
        db.rows(
            "select f.id,f.status,f.created_at,f.updated_at,p.public_id,p.alias from friendships f"
                + " join gamification_preferences p on p.account_id=case when f.account_low=? then"
                + " f.account_high else f.account_low end where f.account_low=? or"
                + " f.account_high=?",
            u,
            u,
            u));
    out.put(
        "studyChallenges",
        db.rows(
            "select"
                + " c.id,c.title,c.mode,c.duration_days,c.goal_days,c.rule_id,c.status,c.created_at,c.invitation_expires_at,c.started_at,c.deadline_at,c.completed_at,c.progress_updated_at,c.reason,p.public_id"
                + " as winner_public_id,case when c.creator_id=? then 'CHALLENGER' else 'FRIEND'"
                + " end as my_role from study_challenges c left join gamification_preferences p on"
                + " p.account_id=c.winner_id where c.creator_id=? or c.recipient_id=?",
            u,
            u,
            u));
    out.put(
        "challengeStudyDays",
        db.rows(
            "select d.challenge_id,d.study_date,d.source_activity_at,d.captured_at from"
                + " challenge_study_days d join study_challenges c on c.id=d.challenge_id where"
                + " d.account_id=? and (c.creator_id=? or c.recipient_id=?)",
            u,
            u,
            u));
    out.put(
        "aptitudePracticeSessionItems",
        db.rows(
            "select i.* from aptitude_practice_session_items i join aptitude_practice_sessions s"
                + " on s.id=i.session_id where s.account_id=? order by i.session_id,i.position",
            u));
    out.put(
        "workspaceListItems",
        db.rows(
            "select i.* from workspace_list_items i join workspace_lists l on l.id=i.list_id where"
                + " l.account_id=? order by i.list_id,i.position",
            u));
    out.put(
        "workspaceSnippetTags",
        db.rows(
            "select t.* from workspace_snippet_tags t join workspace_snippets s on"
                + " s.id=t.snippet_id where s.account_id=? order by t.snippet_id,t.position",
            u));
    out.put("interviewSessions", db.rows("select * from interview_sessions where account_id=?", u));
    out.put(
        "interviewDrafts",
        db.rows(
            "select d.* from interview_drafts d join interview_sessions s on s.id=d.session_id"
                + " where s.account_id=?",
            u));
    out.put(
        "interviewTurns",
        db.rows(
            "select"
                + " t.id,t.session_id,t.position,t.client_request_id,t.answer,t.code,t.status,t.provenance,t.feedback,t.provider_model,t.failure_code,t.workspace_version,t.created_at,t.finished_at"
                + " from interview_turns t join interview_sessions s on s.id=t.session_id where"
                + " s.account_id=?",
            u));
    out.put(
        "interviewQuestions",
        db.rows(
            "select q.session_id,q.position,q.question_id,q.topic,q.prompt,q.rubric,q.origin,case"
                + " when exists(select 1 from interview_turns t where t.session_id=q.session_id and"
                + " t.position=q.position) then q.model_answer else null end as model_answer from"
                + " interview_questions q join interview_sessions s on s.id=q.session_id where"
                + " s.account_id=?",
            u));
    out.put(
        "interviewCameraSummaries",
        db.rows(
            "select c.* from interview_camera_summaries c join interview_sessions s on"
                + " s.id=c.session_id where s.account_id=?",
            u));
    for (String table :
        List.of(
            "interview_workspace_versions",
            "interview_workspace_objects",
            "interview_workspace_files"))
      out.put(
          camel(table),
          db.rows(
              "select w.* from "
                  + table
                  + " w join interview_sessions s on s.id=w.session_id where s.account_id=?",
              u));
    out.put(
        "interviewClarifications",
        db.rows(
            "select"
                + " c.id,c.session_id,c.position,c.client_request_id,c.kind,c.message,c.answer_context,c.code_context,c.workspace_version,c.status,c.provenance,c.response,c.provider_model,c.failure_code,c.created_at,c.finished_at"
                + " from interview_clarifications c join interview_sessions s on s.id=c.session_id"
                + " where s.account_id=?",
            u));
    for (String table :
        List.of(
            "interview_simulations",
            "interview_rounds",
            "interview_round_criteria",
            "interview_round_evidence",
            "interview_round_evidence_positions"))
      out.put(
          camel(table),
          db.rows(
              "select r.* from "
                  + table
                  + " r join interview_sessions s on s.id=r.session_id where s.account_id=?",
              u));
    out.put(
        "interviewRoundReviews",
        db.rows(
            "select"
                + " r.id,r.session_id,r.round_number,r.attempt_number,r.client_request_id,r.status,r.provenance,r.summary,r.decision,r.failure_code,r.provider_model,r.workspace_version,r.created_at,r.finished_at"
                + " from interview_round_reviews r join interview_sessions s on s.id=r.session_id"
                + " where s.account_id=?",
            u));
    out.put(
        "interviewQuestionTasks",
        db.rows(
            "select"
                + " q.session_id,q.position,q.round_number,q.task_kind,q.title,q.starter_code,q.examples_json,q.response_expectations,case"
                + " when exists(select 1 from interview_turns t where t.session_id=q.session_id and"
                + " t.position=q.position) then q.reference_explanation else null end as"
                + " reference_explanation,case when exists(select 1 from interview_turns t where"
                + " t.session_id=q.session_id and t.position=q.position) then q.reference_code else"
                + " null end as reference_code from interview_question_tasks q join"
                + " interview_sessions s on s.id=q.session_id where s.account_id=?",
            u));
    out.put("privacy", "This export contains your private learning data. Keep it private.");
    return out;
  }
}
