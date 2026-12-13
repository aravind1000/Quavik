package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Resumable, single-lease catalogue synchronization. Published libraries are never changed by sync.
 */
@Service
public class AlfaCatalogueService {
  private static final Set<String> ACTIVE = Set.of("QUEUED", "RUNNING", "WAITING");
  private final Db db;
  private final AlfaLeetcodeClient client;
  private final DsaService dsa;
  private final SqlService sql;
  private final ContentService content;
  private final TransactionTemplate tx;
  private final AtomicBoolean working = new AtomicBoolean();

  public AlfaCatalogueService(
      Db db,
      AlfaLeetcodeClient client,
      DsaService dsa,
      SqlService sql,
      ContentService content,
      PlatformTransactionManager manager) {
    this.db = db;
    this.client = client;
    this.dsa = dsa;
    this.sql = sql;
    this.content = content;
    tx = new TransactionTemplate(manager);
  }

  private static OffsetDateTime time() {
    return OffsetDateTime.now(ZoneOffset.UTC);
  }

  private static boolean future(Object value) {
    return value != null && Instant.parse(value.toString()).isAfter(Instant.now());
  }

  private static void fields(Map<String, Object> body, Set<String> allowed) {
    if (body.keySet().stream().anyMatch(key -> !allowed.contains(key)))
      throw error(400, "Unsupported source request fields");
  }

  private Map<String, Object> state(boolean lock) {
    return db.one("select * from alfa_source_state where id='ALFA'" + (lock ? " for update" : ""));
  }

  private Map<String, Object> current(Map<String, Object> state) {
    return state.get("currentRunId") == null
        ? null
        : db.one("select * from alfa_sync_runs where id=?", state.get("currentRunId"));
  }

  private Map<String, Object> job(Map<String, Object> row) {
    if (row == null) return null;
    var out = new LinkedHashMap<String, Object>();
    for (String key :
        List.of(
            "id",
            "state",
            "fetched",
            "expectedTotal",
            "pageSize",
            "attempts",
            "message",
            "nextAttemptAt",
            "startedAt",
            "updatedAt",
            "completedAt")) out.put(key, row.get(key));
    out.put("cursor", row.get("cursorPosition"));
    return out;
  }

  public Map<String, Object> status() {
    var state = state(false);
    var current = current(state);
    var counts = new LinkedHashMap<String, Object>();
    counts.put(
        "total", db.count("select count(*) from alfa_catalogue_problems where available=true"));
    for (String subject : List.of("DSA", "SQL"))
      counts.put(
          subject,
          db.count(
              "select count(*) from alfa_catalogue_problems where available=true and subject=?",
              subject));
    counts.put(
        "premium",
        db.count(
            "select count(*) from alfa_catalogue_problems where available=true and"
                + " source_premium=true"));
    counts.put("updatedAt", state.get("lastCompletedAt"));
    var out = new LinkedHashMap<String, Object>();
    out.put("provider", "alfa-leetcode-api");
    out.put("baseUrl", client.baseUrl());
    out.put("sourceUrl", "https://github.com/alfaarghya/alfa-leetcode-api");
    out.put("catalogue", counts);
    out.put("run", job(current));
    out.put("nextSyncAt", state.get("nextSyncAt"));
    out.put(
        "canSync",
        (current == null || !ACTIVE.contains(current.get("state")))
            && !future(state.get("nextSyncAt")));
    return out;
  }

  public Map<String, Object> start(String actor, Map<String, Object> body) {
    fields(body, Set.of("restart"));
    if (body.containsKey("restart") && !(body.get("restart") instanceof Boolean))
      throw error(400, "restart must be boolean");
    return tx.execute(
        ignored -> {
          var state = state(true);
          var current = current(state);
          if (current != null && ACTIVE.contains(current.get("state"))) {
            if (Boolean.TRUE.equals(body.get("restart")))
              throw error(409, "A sync is already active; cancel or wait for it first");
            return job(current);
          }
          if (future(state.get("nextSyncAt")))
            throw error(
                429,
                "A full sync was started recently. Resume its saved cursor, or wait until the next"
                    + " full-sync window.");
          String id = id();
          var now = time();
          db.update(
              "insert into"
                  + " alfa_sync_runs(id,state,requested_by,page_size,message,started_at,updated_at)"
                  + " values(?,'QUEUED',?,100,?,?,?)",
              id,
              actor,
              "Waiting to retrieve the provider catalogue.",
              now,
              now);
          db.update(
              "update alfa_source_state set current_run_id=?,next_sync_at=? where id='ALFA'",
              id,
              now.plusHours(1));
          content.audit(actor, "ALFA_SYNC_STARTED", null, "Metadata run " + id);
          return job(db.one("select * from alfa_sync_runs where id=?", id));
        });
  }

  public Map<String, Object> resume(String actor, String id) {
    return tx.execute(
        ignored -> {
          var state = state(true);
          var row = current(state);
          if (row == null || !id.equals(row.get("id"))) throw error(404, "Sync not found");
          if (!Set.of("FAILED", "CANCELLED").contains(row.get("state")))
            throw error(409, "This sync is not paused or failed");
          if (future(row.get("nextAttemptAt")))
            throw error(409, "The provider retry window has not arrived yet");
          db.update(
              "update alfa_sync_runs set"
                  + " state='QUEUED',attempts=0,lease_token=null,lease_until=null,next_attempt_at=null,completed_at=null,message=?,updated_at=?"
                  + " where id=?",
              "Resuming from the saved catalogue cursor.",
              time(),
              id);
          content.audit(actor, "ALFA_SYNC_RESUMED", null, "Metadata run " + id);
          return job(db.one("select * from alfa_sync_runs where id=?", id));
        });
  }

  public Map<String, Object> cancel(String actor, String id) {
    return tx.execute(
        ignored -> {
          var state = state(true);
          var row = current(state);
          if (row == null || !id.equals(row.get("id"))) throw error(404, "Sync not found");
          if (!ACTIVE.contains(row.get("state"))) throw error(409, "This sync is not active");
          db.update(
              "update alfa_sync_runs set"
                  + " state='CANCELLED',lease_token=null,lease_until=null,message=?,updated_at=?,completed_at=?"
                  + " where id=?",
              "Cancelled. Previously fetched metadata is preserved; resume to continue.",
              time(),
              time(),
              id);
          content.audit(actor, "ALFA_SYNC_CANCELLED", null, "Metadata run " + id);
          return job(db.one("select * from alfa_sync_runs where id=?", id));
        });
  }

  private Map<String, Object> claim() {
    return tx.execute(
        ignored -> {
          var state = state(true);
          var row = current(state);
          if (row == null) return null;
          String status = row.get("state").toString();
          boolean due =
              Set.of("QUEUED", "WAITING").contains(status) && !future(row.get("nextAttemptAt"));
          boolean abandoned = status.equals("RUNNING") && !future(row.get("leaseUntil"));
          if (!due && !abandoned) return null;
          String token = id();
          db.update(
              "update alfa_sync_runs set"
                  + " state='RUNNING',lease_token=?,lease_until=?,message=?,updated_at=? where"
                  + " id=?",
              token,
              time().plusSeconds(100),
              "Retrieving the next bounded metadata page.",
              time(),
              row.get("id"));
          return db.one("select * from alfa_sync_runs where id=?", row.get("id"));
        });
  }

  public void runNext() {
    if (!working.compareAndSet(false, true)) return;
    Map<String, Object> claimed = null;
    try {
      claimed = claim();
      if (claimed == null) return;
      var page =
          client.fetch(
              ((Number) claimed.get("cursorPosition")).intValue(),
              ((Number) claimed.get("pageSize")).intValue());
      apply(claimed, page);
    } catch (AlfaLeetcodeClient.ProviderFailure failure) {
      if (claimed != null) failed(claimed, failure.getMessage(), failure.retrySeconds);
    } catch (RuntimeException failure) {
      if (claimed != null)
        failed(
            claimed,
            "The metadata page could not be stored. No partial page was applied; the cursor is"
                + " preserved.",
            30);
    } finally {
      working.set(false);
    }
  }

  private boolean owns(Map<String, Object> current, Map<String, Object> claim) {
    return current.get("state").equals("RUNNING")
        && Objects.equals(current.get("leaseToken"), claim.get("leaseToken"));
  }

  private void apply(Map<String, Object> claim, AlfaLeetcodeClient.Page page) {
    tx.executeWithoutResult(
        ignored -> {
          state(true);
          var row = db.one("select * from alfa_sync_runs where id=? for update", claim.get("id"));
          if (!owns(row, claim)) return;
          String run = row.get("id").toString();
          int cursor = ((Number) row.get("cursorPosition")).intValue();
          if (page.problems().isEmpty() && cursor < page.total())
            throw new AlfaLeetcodeClient.ProviderFailure(
                "Alfa returned an empty page before the advertised total. The saved cursor is"
                    + " preserved.",
                60);
          int fresh = 0;
          for (var problem : page.problems())
            if (db.count(
                    "select count(*) from alfa_catalogue_problems where slug=? and seen_run_id=?",
                    problem.slug(),
                    run)
                == 0) fresh++;
          if (cursor > 0 && !page.problems().isEmpty() && fresh == 0)
            throw new AlfaLeetcodeClient.ProviderFailure(
                "Alfa repeated an earlier page. Synchronization stopped without claiming a complete"
                    + " catalogue.",
                60);
          for (var problem : page.problems()) {
            if (db.update(
                    "update alfa_catalogue_problems set"
                        + " external_id=?,title=?,difficulty=?,subject=?,topic=?,source_premium=?,available=true,seen_run_id=?,synced_at=?"
                        + " where slug=?",
                    problem.externalId(),
                    problem.title(),
                    problem.difficulty(),
                    problem.subject(),
                    problem.topic(),
                    problem.externalPremium(),
                    run,
                    time(),
                    problem.slug())
                == 0)
              db.update(
                  "insert into"
                      + " alfa_catalogue_problems(slug,external_id,title,difficulty,subject,topic,source_premium,seen_run_id,synced_at)"
                      + " values(?,?,?,?,?,?,?,?,?)",
                  problem.slug(),
                  problem.externalId(),
                  problem.title(),
                  problem.difficulty(),
                  problem.subject(),
                  problem.topic(),
                  problem.externalPremium(),
                  run,
                  time());
            db.update("delete from alfa_catalogue_tags where problem_slug=?", problem.slug());
            for (var tag : problem.tags())
              db.update(
                  "insert into alfa_catalogue_tags(problem_slug,tag_slug,tag_name) values(?,?,?)",
                  problem.slug(),
                  tag.slug(),
                  tag.name());
          }
          int next = cursor + page.problems().size();
          if (next > page.total())
            throw new AlfaLeetcodeClient.ProviderFailure(
                "The provider total changed during pagination. The saved cursor is preserved;"
                    + " resume after the catalogue stabilizes.",
                60);
          boolean complete = next == page.total();
          int count =
              db.count("select count(*) from alfa_catalogue_problems where seen_run_id=?", run);
          if (complete && count != page.total())
            throw new AlfaLeetcodeClient.ProviderFailure(
                "The provider total does not match distinct retrieved problems. Resume after the"
                    + " provider catalogue stabilizes.",
                60);
          db.update(
              "update alfa_sync_runs set"
                  + " state=?,cursor_position=?,expected_total=?,fetched=?,attempts=0,lease_token=null,lease_until=null,next_attempt_at=?,message=?,updated_at=?,completed_at=?"
                  + " where id=?",
              complete ? "COMPLETE" : "WAITING",
              next,
              page.total(),
              count,
              complete ? null : time().plusSeconds(2),
              complete
                  ? "Catalogue synchronized. Select metadata to add drafts; nothing was published"
                      + " automatically."
                  : "Page saved. The next page will be fetched shortly.",
              time(),
              complete ? time() : null,
              run);
          if (complete) {
            db.update(
                "update alfa_catalogue_problems set available=false where seen_run_id<>?", run);
            db.update("update alfa_source_state set last_completed_at=? where id='ALFA'", time());
          }
        });
  }

  private void failed(Map<String, Object> claim, String message, int retrySeconds) {
    tx.executeWithoutResult(
        ignored -> {
          state(true);
          var row = db.one("select * from alfa_sync_runs where id=? for update", claim.get("id"));
          if (!owns(row, claim)) return;
          int attempts = ((Number) row.get("attempts")).intValue() + 1;
          int delay = Math.max(retrySeconds, Math.min(300, 15 * (1 << Math.min(attempts - 1, 4))));
          db.update(
              "update alfa_sync_runs set"
                  + " state=?,attempts=?,lease_token=null,lease_until=null,next_attempt_at=?,message=?,updated_at=?"
                  + " where id=?",
              attempts >= 5 ? "FAILED" : "WAITING",
              attempts,
              time().plusSeconds(delay),
              message.substring(0, Math.min(400, message.length())),
              time(),
              claim.get("id"));
        });
  }

  private static String subject(String value) {
    if (!Set.of("DSA", "SQL").contains(value)) throw error(400, "Choose DSA or SQL");
    return value;
  }

  private Map<String, String> libraryUrls(String subject) {
    String prefix = subject(subject).equals("SQL") ? "sql" : "dsa";
    var found = new HashMap<String, String>();
    for (var row :
        db.rows(
            "select v.url,p.id from "
                + prefix
                + "_problems p join "
                + prefix
                + "_problem_versions v on v.problem_id=p.id where v.source='LEETCODE' and"
                + " (v.version=p.live_version or v.version=(select max(x.version) from "
                + prefix
                + "_problem_versions x where x.problem_id=p.id))"))
      found.put(row.get("url").toString(), row.get("id").toString());
    return found;
  }

  public Map<String, Object> problems(
      String subject, String q, String difficulty, String premium, int page, int size) {
    subject(subject);
    if (q.length() > 100 || page < 0 || page > 30000 || size < 1 || size > 100)
      throw error(400, "Catalogue filter or pagination is out of range");
    if (!difficulty.isEmpty() && !Set.of("Easy", "Medium", "Hard").contains(difficulty))
      throw error(400, "Unsupported difficulty");
    if (!Set.of("all", "free", "premium").contains(premium))
      throw error(400, "Unsupported source access filter");
    String where = " where available=true and subject=?";
    var args = new ArrayList<Object>();
    args.add(subject);
    if (!q.isBlank()) {
      where += " and (lower(title) like ? escape '!' or lower(slug) like ? escape '!')";
      String term =
          "%"
              + q.toLowerCase(Locale.ROOT).replace("!", "!!").replace("%", "!%").replace("_", "!_")
              + "%";
      args.add(term);
      args.add(term);
    }
    if (!difficulty.isEmpty()) {
      where += " and difficulty=?";
      args.add(difficulty);
    }
    if (!premium.equals("all")) {
      where += " and source_premium=?";
      args.add(premium.equals("premium"));
    }
    int total = db.count("select count(*) from alfa_catalogue_problems" + where, args.toArray());
    args.add(size);
    args.add(page * size);
    var known = libraryUrls(subject);
    var items = new ArrayList<Map<String, Object>>();
    for (var row :
        db.rows(
            "select * from alfa_catalogue_problems"
                + where
                + " order by lower(title),slug limit ? offset ?",
            args.toArray())) items.add(safe(row, known));
    return Map.of("items", items, "total", total, "page", page, "size", size);
  }

  private Map<String, Object> safe(Map<String, Object> row, Map<String, String> known) {
    var out = new LinkedHashMap<String, Object>();
    for (String key :
        List.of("slug", "externalId", "title", "difficulty", "subject", "topic", "syncedAt"))
      out.put(key, row.get(key));
    String url = "https://leetcode.com/problems/" + row.get("slug") + "/";
    out.put("id", row.get("slug"));
    out.put("url", url);
    out.put("externalPremium", row.get("sourcePremium"));
    out.put(
        "tags",
        db.rows(
            "select tag_slug as slug,tag_name as name from alfa_catalogue_tags where problem_slug=?"
                + " order by tag_slug",
            row.get("slug")));
    out.put("selectedInLibrary", known.containsKey(url));
    out.put("libraryId", known.get(url));
    return out;
  }

  @SuppressWarnings("unchecked")
  public Map<String, Object> importSelection(String actor, Map<String, Object> body) {
    fields(body, Set.of("subject", "ids"));
    String subject = subject(required(body, "subject", 3));
    if (!(body.get("ids") instanceof List<?> values) || values.isEmpty() || values.size() > 100)
      throw error(400, "Select 1–100 catalogue entries");
    var ids = new LinkedHashSet<String>();
    for (Object value : values) {
      if (!(value instanceof String s)
          || s.length() > 240
          || !s.matches("[a-z0-9]+(?:-[a-z0-9]+)*")
          || !ids.add(s)) throw error(400, "Select unique catalogue IDs");
    }
    return tx.execute(
        ignored -> {
          db.one("select id from products where id='company-pass' for update");
          var known = libraryUrls(subject);
          var fresh = new ArrayList<Map<String, Object>>();
          var skipped = new ArrayList<Map<String, Object>>();
          for (String id : ids) {
            var row =
                db.one(
                    "select * from alfa_catalogue_problems where slug=? and available=true and"
                        + " subject=?",
                    id,
                    subject);
            String url = "https://leetcode.com/problems/" + id + "/";
            if (known.containsKey(url)) {
              skipped.add(
                  Map.of("id", known.get(url), "title", row.get("title"), "action", "UNCHANGED"));
              continue;
            }
            fresh.add(
                Map.of(
                    "url",
                    url,
                    "title",
                    row.get("title"),
                    "topic",
                    row.get("topic"),
                    "difficulty",
                    row.get("difficulty"),
                    "minutes",
                    row.get("difficulty").equals("Easy")
                        ? 20
                        : row.get("difficulty").equals("Hard") ? 50 : 35,
                    "externalPremium",
                    row.get("sourcePremium")));
          }
          Map<String, Object> result =
              fresh.isEmpty()
                  ? new LinkedHashMap<>(
                      Map.of(
                          "created",
                          0,
                          "updated",
                          0,
                          "unchanged",
                          0,
                          "dryRun",
                          false,
                          "items",
                          List.of()))
                  : new LinkedHashMap<>(
                      subject.equals("SQL")
                          ? sql.importMetadata(
                              actor, Map.of("format", "JSON", "items", fresh, "dryRun", false))
                          : dsa.importMetadata(
                              actor, Map.of("format", "JSON", "items", fresh, "dryRun", false)));
          var items = new ArrayList<Map<String, Object>>();
          if (result.get("items") instanceof List<?> existing)
            for (Object item : existing) items.add(new LinkedHashMap<>((Map<String, Object>) item));
          items.addAll(skipped);
          result.put("items", items);
          result.put("unchanged", ((Number) result.get("unchanged")).intValue() + skipped.size());
          content.audit(
              actor,
              "ALFA_METADATA_SELECTED",
              null,
              subject + " selected=" + ids.size() + " created=" + result.get("created"));
          return result;
        });
  }
}
