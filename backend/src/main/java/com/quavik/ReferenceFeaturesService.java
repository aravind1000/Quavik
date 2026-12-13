package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Original question bank and moderated, deliberately non-synthetic community workflows. */
@Service
public class ReferenceFeaturesService {
  private final Db db;
  private final Clock clock;
  private final AptitudeAuthoringService aptitude;

  public ReferenceFeaturesService(Db db, Clock clock, AptitudeAuthoringService aptitude) {
    this.db = db;
    this.clock = clock;
    this.aptitude = aptitude;
  }

  private OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  private static boolean admin(Authentication auth) {
    return auth != null
        && auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
  }

  private static String identity(Authentication auth) {
    return auth == null || auth.getName().equals("anonymousUser") ? "" : auth.getName();
  }

  private void administrator(Authentication auth) {
    if (!admin(auth)) throw error(403, "Administrator access required");
  }

  private Map<String, Object> question(String id) {
    return aptitude.published(id);
  }

  private Map<String, Object> safeQuestion(Map<String, Object> q) {
    return aptitude.safe(q);
  }

  private String like(String value) {
    return "%"
        + value.toLowerCase(Locale.ROOT).replace("!", "!!").replace("%", "!%").replace("_", "!_")
        + "%";
  }

  private void budget(String table, String account, int daily) {
    // Serialize per-account quotas with concurrent requests; never use a supplied identifier as
    // SQL.
    db.one("select id from accounts where id=? for update", account);
    if (db.count(
            "select count(*) from " + table + " where account_id=? and created_at>=?",
            account,
            time().minusDays(1))
        >= daily) throw error(429, "Daily contribution limit reached. Please return later.");
  }

  public Map<String, Object> questions(String section, String query) {
    String term = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
    if (term.length() > 100) throw error(400, "Search is too long");
    if (!section.isEmpty() && !Set.of("QUANTITATIVE", "LOGICAL", "VERBAL").contains(section))
      throw error(400, "Unknown aptitude section");
    var items =
        aptitude.published().stream()
            .filter(q -> section.isEmpty() || section.equals(q.get("section")))
            .filter(
                q ->
                    (q.get("title") + " " + q.get("topic") + " " + q.get("prompt"))
                        .toLowerCase(Locale.ROOT)
                        .contains(term))
            .map(this::safeQuestion)
            .toList();
    return Map.of("items", items, "total", items.size(), "grading", "SERVER_KNOWLEDGE_CHECK");
  }

  public Map<String, Object> questionDetail(String id) {
    return safeQuestion(question(id));
  }

  @Transactional
  public Map<String, Object> answer(
      String account, String id, int selected, Integer expectedVersion) {
    if (selected < 0 || selected > 3) throw error(400, "Choose one option");
    db.one("select id from accounts where id=? for update", account);
    if (db.count(
            "select count(*) from aptitude_attempts where account_id=? and attempted_at>=?",
            account,
            time().minusDays(1))
        >= 300) throw error(429, "Daily aptitude attempt limit reached");
    var q = question(id);
    if (expectedVersion != null && ((Number) q.get("version")).intValue() != expectedVersion)
      throw error(409, "This question was updated. Reload it before choosing an answer.");
    boolean correct = ((Number) q.get("answer")).intValue() == selected;
    String attempt = id();
    db.update(
        "insert into"
            + " aptitude_attempts(id,account_id,question_id,question_version,selected_option,correct,attempted_at)"
            + " values(?,?,?,?,?,?,?)",
        attempt,
        account,
        id,
        q.get("version"),
        selected,
        correct,
        time());
    return Map.of(
        "id",
        attempt,
        "questionId",
        id,
        "version",
        q.get("version"),
        "correct",
        correct,
        "answer",
        q.get("answer"),
        "explanation",
        q.get("explanation"),
        "provenance",
        "SERVER_KNOWLEDGE_CHECK",
        "verifiedCoding",
        false);
  }

  public List<Map<String, Object>> aptitudeHistory(String account) {
    return db.rows(
        "select id,question_id,question_version,selected_option,correct,attempted_at from"
            + " aptitude_attempts where account_id=? order by attempted_at desc,id limit 100",
        account);
  }

  public Map<String, Object> publicPosts(String category, String query, int page) {
    if (page < 0 || page > 10000 || query.length() > 100)
      throw error(400, "Invalid search or page");
    if (!category.isEmpty() && !Set.of("DISCUSSION", "QUESTION", "EXPERIENCE").contains(category))
      throw error(400, "Invalid category");
    var args = new ArrayList<Object>();
    var where = new StringBuilder(" where p.status='PUBLISHED'");
    if (!category.isEmpty()) {
      where.append(" and p.category=?");
      args.add(category);
    }
    if (!query.isBlank()) {
      where.append(" and (lower(p.title) like ? escape '!' or lower(p.company) like ? escape '!')");
      args.add(like(query));
      args.add(like(query));
    }
    int total = db.count("select count(*) from community_posts p" + where, args.toArray());
    args.add(20);
    args.add(page * 20);
    var items =
        db.rows(
            "select p.id,p.category,p.title,p.company,p.created_at,a.display_name as author,(select"
                + " count(*) from community_comments c where c.post_id=p.id and"
                + " c.status='PUBLISHED') as comment_count from community_posts p join accounts a"
                + " on a.id=p.account_id"
                + where
                + " order by p.created_at desc,p.id limit ? offset ?",
            args.toArray());
    return Map.of("items", items, "total", total, "page", page, "size", 20);
  }

  public Map<String, Object> post(String id, Authentication auth) {
    var row =
        db.one(
            "select p.*,a.display_name as author from community_posts p join accounts a on"
                + " a.id=p.account_id where p.id=?",
            id);
    boolean owner = identity(auth).equals(row.get("accountId"));
    if (!"PUBLISHED".equals(row.get("status")) && !owner && !admin(auth))
      throw error(404, "Post not found");
    var result = new LinkedHashMap<String, Object>();
    for (String key :
        List.of(
            "id",
            "category",
            "title",
            "body",
            "company",
            "status",
            "createdAt",
            "updatedAt",
            "author")) result.put(key, row.get(key));
    result.put("owned", owner);
    if (owner || admin(auth)) result.put("moderationNote", row.get("moderationNote"));
    result.put(
        "comments",
        db.rows(
            "select c.id,c.body,c.status,c.created_at,a.display_name as author from"
                + " community_comments c join accounts a on a.id=c.account_id where c.post_id=? and"
                + " (c.status='PUBLISHED' or c.account_id=?) order by c.created_at,c.id limit 100",
            id,
            identity(auth)));
    return result;
  }

  public List<Map<String, Object>> ownPosts(String account) {
    return db.rows(
        "select id,category,title,body,company,status,moderation_note,created_at,updated_at from"
            + " community_posts where account_id=? order by updated_at desc limit 100",
        account);
  }

  @Transactional
  public Map<String, Object> savePost(
      String account, String id, String category, String title, String body, String company) {
    if (!Set.of("DISCUSSION", "QUESTION", "EXPERIENCE").contains(category))
      throw error(400, "Invalid category");
    if (title.strip().length() < 3 || body.strip().length() < 10)
      throw error(
          400,
          "Provide a title of at least three characters and a body of at least ten characters");
    if (id == null) {
      budget("community_posts", account, 10);
      id = id();
      db.update(
          "insert into"
              + " community_posts(id,account_id,category,title,body,company,status,created_at,updated_at)"
              + " values(?,?,?,?,?,?,'PENDING',?,?)",
          id,
          account,
          category,
          title.strip(),
          body.strip(),
          company.strip(),
          time(),
          time());
    } else {
      db.one("select id from community_posts where id=? and account_id=? for update", id, account);
      db.update(
          "update community_posts set"
              + " category=?,title=?,body=?,company=?,status='PENDING',moderation_note='',updated_at=?"
              + " where id=? and account_id=?",
          category,
          title.strip(),
          body.strip(),
          company.strip(),
          time(),
          id,
          account);
    }
    return Map.of(
        "id",
        id,
        "status",
        "PENDING",
        "message",
        "Saved for moderation. Editing a published post removes it from public view until"
            + " reviewed.");
  }

  @Transactional
  public void deletePost(String account, String id) {
    db.one("select id from community_posts where id=? and account_id=? for update", id, account);
    db.update("delete from community_posts where id=? and account_id=?", id, account);
  }

  @Transactional
  public Map<String, Object> comment(String account, String postId, String body) {
    budget("community_comments", account, 30);
    var p = db.one("select status from community_posts where id=? for update", postId);
    if (!"PUBLISHED".equals(p.get("status"))) throw error(404, "Published post not found");
    String id = id();
    db.update(
        "insert into community_comments(id,post_id,account_id,body,status,created_at)"
            + " values(?,?,?,?,'PENDING',?)",
        id,
        postId,
        account,
        body.strip(),
        time());
    return Map.of("id", id, "status", "PENDING");
  }

  @Transactional
  public void report(String account, String postId, String reason) {
    budget("community_reports", account, 20);
    if (db.count("select count(*) from community_posts where id=? and status='PUBLISHED'", postId)
        == 0) throw error(404, "Published post not found");
    if (db.count(
            "select count(*) from community_reports where post_id=? and account_id=?",
            postId,
            account)
        == 0)
      db.update(
          "insert into community_reports(id,post_id,account_id,reason,created_at)"
              + " values(?,?,?,?,?)",
          id(),
          postId,
          account,
          reason.strip(),
          time());
  }

  public Map<String, Object> moderationQueue(Authentication auth) {
    administrator(auth);
    return Map.of(
        "posts",
        db.rows(
            "select p.id,p.title,p.body,p.category,p.company,p.status,p.created_at,a.display_name"
                + " as author from community_posts p join accounts a on a.id=p.account_id where"
                + " p.status='PENDING' order by p.created_at limit 100"),
        "comments",
        db.rows(
            "select c.id,c.post_id,c.body,c.created_at,a.display_name as author from"
                + " community_comments c join accounts a on a.id=c.account_id where"
                + " c.status='PENDING' order by c.created_at limit 100"),
        "reports",
        db.rows(
            "select r.id,r.post_id,r.reason,r.created_at,p.title from community_reports r join"
                + " community_posts p on p.id=r.post_id order by r.created_at desc limit 100"));
  }

  @Transactional
  public Map<String, Object> moderate(
      Authentication auth, String type, String id, String status, String note) {
    administrator(auth);
    boolean isPost = type.equals("POST");
    if (!isPost && !type.equals("COMMENT")) throw error(400, "Invalid moderation target");
    if (!(isPost ? Set.of("PUBLISHED", "REJECTED", "ARCHIVED") : Set.of("PUBLISHED", "REJECTED"))
        .contains(status)) throw error(400, "Invalid moderation status");
    String table = isPost ? "community_posts" : "community_comments";
    var row = db.one("select * from " + table + " where id=? for update", id);
    if (status.equals("PUBLISHED"))
      rejectProtectedMaterial(
          Objects.toString(row.get("title"), "") + " " + Objects.toString(row.get("body"), ""));
    if (!isPost
        && status.equals("PUBLISHED")
        && db.count(
                "select count(*) from community_posts where id=? and status='PUBLISHED'",
                row.get("postId"))
            == 0) throw error(409, "Publish the parent post first");
    if (isPost)
      db.update(
          "update community_posts set status=?,moderation_note=?,updated_at=? where id=?",
          status,
          note,
          time(),
          id);
    else db.update("update community_comments set status=? where id=?", status, id);
    audit(auth, "COMMUNITY_" + type + "_" + status, id);
    return Map.of("id", id, "status", status);
  }

  private void audit(Authentication auth, String action, String target) {
    db.update(
        "insert into audit_events(id,actor_id,action,content_id,details,created_at)"
            + " values(?,?,?,?,?,?)",
        id(),
        AuthController.user(auth),
        action,
        null,
        "Target " + target,
        time());
  }

  private void rejectProtectedMaterial(String text) {
    String normalized = text.replaceAll("\\s+", "");
    for (var version : db.rows("select payload from content_versions where access='PACK'")) {
      var source = db.parse(version.get("payload").toString());
      for (String key : List.of("solution", "referenceCode")) {
        String material = Objects.toString(source.get(key), "");
        String full = material.replaceAll("\\s+", "");
        if (full.length() > 80 && normalized.contains(full))
          throw error(400, "Remove protected solution material before publishing");
        for (String paragraph : material.split("\\n\\s*\\n")) {
          String passage = paragraph.replaceAll("\\s+", "");
          if (passage.length() > 200 && normalized.contains(passage))
            throw error(400, "Remove protected solution passages before publishing");
        }
      }
    }
  }

  public List<Map<String, Object>> tickets(String account) {
    return db.rows(
        "select id,subject,message,status,reply,created_at,updated_at from support_tickets where"
            + " account_id=? order by updated_at desc limit 100",
        account);
  }

  @Transactional
  public Map<String, Object> createTicket(String account, String subject, String message) {
    budget("support_tickets", account, 5);
    String id = id();
    db.update(
        "insert into support_tickets(id,account_id,subject,message,status,created_at,updated_at)"
            + " values(?,?,?,?,'OPEN',?,?)",
        id,
        account,
        subject.strip(),
        message.strip(),
        time(),
        time());
    return Map.of(
        "id",
        id,
        "status",
        "OPEN",
        "message",
        "Saved in the application support inbox. No external email was sent.");
  }

  public List<Map<String, Object>> supportInbox(Authentication auth) {
    administrator(auth);
    return db.rows(
        "select t.id,t.subject,t.message,t.status,t.reply,t.created_at,t.updated_at,a.display_name"
            + " as author from support_tickets t join accounts a on a.id=t.account_id order by"
            + " t.updated_at desc limit 100");
  }

  @Transactional
  public Map<String, Object> reply(Authentication auth, String id, String status, String reply) {
    administrator(auth);
    if (!Set.of("OPEN", "IN_PROGRESS", "RESOLVED").contains(status))
      throw error(400, "Invalid ticket status");
    db.one("select id from support_tickets where id=? for update", id);
    db.update(
        "update support_tickets set status=?,reply=?,updated_at=? where id=?",
        status,
        reply,
        time(),
        id);
    audit(auth, "SUPPORT_" + status, id);
    return Map.of("id", id, "status", status);
  }

  public Map<String, Object> milestones(String account) {
    int notes = db.count("select count(*) from notes where account_id=?", account),
        checks =
            db.count(
                "select count(distinct question_id) from aptitude_attempts where account_id=? and"
                    + " correct=true",
                account),
        labs =
            db.count(
                "select count(*) from attempts where account_id=? and mode='SELF_REPORT'", account),
        plans =
            db.count(
                "select count(*) from planner_tasks where account_id=? and status='COMPLETED'",
                account);
    return Map.of(
        "items",
        List.of(
            milestone("first-note", "Keep the insight", notes, 1, "Save one private note."),
            milestone(
                "five-checks",
                "Think it through",
                checks,
                5,
                "Answer five different aptitude questions correctly. This records practice"
                    + " participation, not mastery."),
            milestone(
                "first-lab",
                "Follow the evidence",
                labs,
                1,
                "Save one self-reported local lab report; it is not verified acceptance."),
            milestone(
                "three-tasks",
                "Make room for progress",
                plans,
                3,
                "Complete three planned tasks, self-marked.")),
        "rules",
        "Participation milestones derive from retained activity. They are not certifications,"
            + " rankings or verified coding achievements.");
  }

  private Map<String, Object> milestone(
      String id, String title, int actual, int required, String rule) {
    return Map.of(
        "id",
        id,
        "title",
        title,
        "actual",
        actual,
        "required",
        required,
        "earned",
        actual >= required,
        "rule",
        rule);
  }
}
