package com.quavik;

import static com.quavik.Db.*;

import java.math.BigInteger;
import java.net.URI;
import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProfileService {
  private static final List<String> KINDS = List.of("DSA", "SQL", "LESSON", "DESIGN", "INCIDENT");
  private static final Set<String> RESERVED =
      Set.of(
          "me",
          "admin",
          "administrator",
          "settings",
          "edit",
          "profile",
          "profiles",
          "api",
          "login",
          "logout",
          "register",
          "support",
          "help",
          "privacy",
          "terms",
          "assets",
          "static",
          "about",
          "pricing",
          "dev",
          "root",
          "null",
          "undefined",
          "new",
          "home",
          "dashboard",
          "system",
          "quavik",
          "moderator");
  private static final Set<String> TERMINAL =
      Set.of(
          "ACCEPTED",
          "WRONG_ANSWER",
          "COMPILE_ERROR",
          "RUNTIME_ERROR",
          "TIMEOUT",
          "SAMPLES_PASSED");
  private static final List<String> RULES =
      List.of(
          "This profile contains learning records, not a skill score, hiring certification or"
              + " ranking.",
          "Verified work requires an accepted SUBMIT attempt marked VERIFIED with a recorded runner"
              + " version and finish time. Samples, self-reported reports and self-marked"
              + " completion never count as verified.",
          "Reading and browser-local code runs do not prove mastery. Browser-local runs are not"
              + " persisted and are not included.",
          "Public recent activity shows only currently published free content titles. Private"
              + " notes, code, reports, attempt identifiers and unpublished case studies are never"
              + " included.");
  private static final List<String> ACTIVITY_RULES =
      List.of(
          "One activity is a retained self-marked completion or passed knowledge check, a finished"
              + " learner coding attempt/sample run, a self-reported lab report, revision feedback,"
              + " an aptitude attempt, a completed interview with an answer, or a completed focus"
              + " session with at least 60 credited seconds.",
          "Reads, page opens, saved drafts, hints, purchases, queued/running work and"
              + " infrastructure failures do not count. Progress contributes its latest retained"
              + " timestamp, not a reconstructed history.",
          "Days use the profile's current timezone. Changing that timezone rebuckets retained UTC"
              + " timestamps. Future timestamps are excluded.",
          "A current streak is consecutive active dates ending today or yesterday. Longest streak"
              + " uses all retained active dates; year totals use only the selected year. Neither"
              + " measures mastery.");
  private final Db db;
  private final Clock clock;

  public ProfileService(Db db, Clock clock) {
    this.db = db;
    this.clock = clock;
  }

  private OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  static String normalizedHandle(String value) {
    String handle = value.trim().toLowerCase(Locale.ROOT);
    if (handle.isEmpty()) return null;
    if (!handle.matches("[a-z0-9][a-z0-9_-]{2,29}") || RESERVED.contains(handle))
      throw error(
          400,
          "Choose an available handle of 3–30 lowercase letters, digits, underscores or hyphens,"
              + " starting with a letter or digit. Reserved names cannot be used.");
    return handle;
  }

  static String externalUrl(String value) {
    if (value.isEmpty()) return value;
    if (!value.equals(value.trim())
        || value.chars().anyMatch(c -> c <= 32 || c >= 127)
        || value.contains("\\"))
      throw error(400, "Profile links must be plain HTTPS URLs without control characters");
    URI uri;
    try {
      uri = URI.create(value);
    } catch (IllegalArgumentException invalid) {
      throw error(400, "Invalid profile URL");
    }
    String host = uri.getHost();
    if (!"https".equals(uri.getScheme())
        || host == null
        || uri.getRawUserInfo() != null
        || uri.getPort() == 0
        || uri.getPort() > 65535
        || host.contains(":")
        || !host.contains(".")
        || host.matches("[0-9.]+")
        || host.endsWith(".")
        || host.toLowerCase(Locale.ROOT).matches(".*\\.(localhost|local|internal)$")
        || Arrays.stream(host.split("\\."))
            .anyMatch(label -> !label.matches("[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?")))
      throw error(400, "Use a public HTTPS hostname without credentials or local/IP addresses");
    String decoded =
        Objects.toString(uri.getPath(), "")
            + Objects.toString(uri.getQuery(), "")
            + Objects.toString(uri.getFragment(), "");
    if (decoded.chars().anyMatch(c -> c < 32 || c == 127) || decoded.contains("\\"))
      throw error(400, "Profile links cannot contain encoded control characters");
    return uri.toASCIIString();
  }

  private int expectedVersion(Object value) {
    if (!(value instanceof Integer || value instanceof Long || value instanceof BigInteger))
      throw error(400, "expectedVersion must be a nonnegative integer");
    BigInteger version = new BigInteger(value.toString());
    if (version.signum() < 0 || version.compareTo(BigInteger.valueOf(Integer.MAX_VALUE - 1L)) > 0)
      throw error(400, "expectedVersion is outside its supported range");
    return version.intValue();
  }

  private Map<String, Object> stored(String owner) {
    var rows =
        db.rows(
            "select"
                + " version,handle,headline,bio,location,github_url,linkedin_url,website_url,avatar_color,is_public,show_activity,show_stats"
                + " from learner_profiles where account_id=?",
            owner);
    if (!rows.isEmpty()) return rows.getFirst();
    return emptyProfile();
  }

  private Map<String, Object> emptyProfile() {
    Map<String, Object> value = new LinkedHashMap<>();
    value.put("version", 0);
    value.put("handle", null);
    for (String field :
        List.of("headline", "bio", "location", "githubUrl", "linkedinUrl", "websiteUrl"))
      value.put(field, "");
    value.put("avatarColor", "BLUE");
    value.put("isPublic", false);
    value.put("showActivity", false);
    value.put("showStats", false);
    return value;
  }

  public Map<String, Object> mine(String owner, Integer year) {
    return projection(owner, year, true, false);
  }

  public Map<String, Object> preview(String owner, Integer year) {
    return projection(owner, year, false, true);
  }

  public Map<String, Object> published(String handle, Integer year) {
    String key;
    try {
      key = normalizedHandle(handle);
    } catch (RuntimeException invalid) {
      throw error(404, "Profile not found");
    }
    if (key == null) throw error(404, "Profile not found");
    var rows =
        db.rows("select account_id from learner_profiles where handle=? and is_public=true", key);
    if (rows.isEmpty()) throw error(404, "Profile not found");
    var result = projection(rows.getFirst().get("accountId").toString(), year, false, false);
    @SuppressWarnings("unchecked")
    var profile = (Map<String, Object>) result.get("profile");
    if (!key.equals(profile.get("handle"))) throw error(404, "Profile not found");
    return result;
  }

  @Transactional
  public Map<String, Object> save(String owner, ProfileRequests.Update input) {
    int expected = expectedVersion(input.expectedVersion());
    String handle = normalizedHandle(input.handle());
    if (input.isPublic() && handle == null)
      throw error(400, "Choose a handle before publishing your profile");
    ZoneId zone;
    try {
      zone = ZoneId.of(input.timezone());
    } catch (DateTimeException invalid) {
      throw error(400, "Choose a valid timezone");
    }
    String github = externalUrl(input.githubUrl()),
        linkedin = externalUrl(input.linkedinUrl()),
        website = externalUrl(input.websiteUrl());
    db.one("select id from accounts where id=? for update", owner);
    var current = stored(owner);
    if (((Number) current.get("version")).intValue() != expected)
      throw error(409, "This profile changed. Reload it before saving your edits.");
    db.update(
        "update accounts set display_name=?,timezone=? where id=?",
        input.displayName().trim(),
        zone.getId(),
        owner);
    if (db.count("select count(*) from learner_profiles where account_id=?", owner) == 0)
      db.update("insert into learner_profiles(account_id,updated_at) values(?,?)", owner, time());
    db.update(
        "update learner_profiles set"
            + " version=version+1,handle=?,headline=?,bio=?,location=?,github_url=?,linkedin_url=?,website_url=?,avatar_color=?,is_public=?,show_activity=?,show_stats=?,updated_at=?"
            + " where account_id=?",
        handle,
        input.headline(),
        input.bio(),
        input.location(),
        github,
        linkedin,
        website,
        input.avatarColor(),
        input.isPublic(),
        input.showActivity(),
        input.showStats(),
        time(),
        owner);
    return mine(owner, null);
  }

  @Transactional
  public void updateLegacyPrivate(String owner, String displayName, String timezone) {
    db.one("select id from accounts where id=? for update", owner);
    db.update(
        "update accounts set display_name=?,timezone=? where id=?", displayName, timezone, owner);
    if (db.count("select count(*) from learner_profiles where account_id=?", owner) == 0)
      db.update(
          "insert into learner_profiles(account_id,version,updated_at) values(?,1,?)",
          owner,
          time());
    else
      db.update(
          "update learner_profiles set version=version+1,updated_at=? where account_id=?",
          time(),
          owner);
  }

  private int selectedYear(Integer requested, ZoneId zone) {
    int year = requested == null ? LocalDate.now(clock.withZone(zone)).getYear() : requested;
    if (year < 2000 || year > LocalDate.now(clock.withZone(ZoneOffset.UTC)).getYear() + 1)
      throw error(400, "Choose a year from 2000 through next year");
    return year;
  }

  private Map<String, Object> projection(
      String owner, Integer requested, boolean own, boolean preview) {
    // Read identity and publication flags together, so an account edit cannot mix private
    // display fields from one version with public flags from another concurrent commit.
    var account =
        db.one(
            "select"
                + " a.display_name,a.timezone,a.created_at,p.version,p.handle,p.headline,p.bio,p.location,p.github_url,p.linkedin_url,p.website_url,p.avatar_color,p.is_public,p.show_activity,p.show_stats"
                + " from accounts a left join learner_profiles p on p.account_id=a.id where a.id=?",
            owner);
    var stored = account.get("version") == null ? emptyProfile() : account;
    if (!own && !preview && !Boolean.TRUE.equals(stored.get("isPublic")))
      throw error(404, "Profile not found");
    boolean showActivity = own || Boolean.TRUE.equals(stored.get("showActivity")),
        showStats = own || Boolean.TRUE.equals(stored.get("showStats"));
    ZoneId zone = showActivity ? ZoneId.of(account.get("timezone").toString()) : ZoneOffset.UTC;
    int year = selectedYear(requested, zone);
    Map<String, Object> profile = new LinkedHashMap<>();
    for (String key :
        List.of(
            "headline",
            "bio",
            "location",
            "githubUrl",
            "linkedinUrl",
            "websiteUrl",
            "avatarColor",
            "isPublic",
            "showActivity",
            "showStats")) profile.put(key, stored.get(key));
    profile.put("handle", Objects.toString(stored.get("handle"), ""));
    profile.put("displayName", account.get("displayName"));
    profile.put("joinedAt", account.get("createdAt"));
    if (own) {
      profile.put("timezone", account.get("timezone"));
      profile.put("version", stored.get("version"));
    }
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("isOwner", own);
    if (preview) out.put("preview", true);
    out.put("profile", profile);
    out.put("selectedYear", year);
    if (showActivity || showStats) {
      var evidence = load(owner);
      if (showStats) out.put("stats", statistics(evidence));
      if (showActivity) {
        var events = events(evidence);
        out.put("activity", calendar(events, zone, year));
        out.put("availableYears", availableYears(events, zone, year));
        out.put("recentActivity", recent(events, zone, year));
      }
    }
    out.put("caseStudies", List.of());
    out.put("caseStudiesRetired", true);
    out.put("rules", RULES);
    return out;
  }

  private record Evidence(
      List<Map<String, Object>> progress,
      List<Map<String, Object>> attempts,
      List<Map<String, Object>> focus,
      List<Map<String, Object>> revision,
      List<Map<String, Object>> aptitude,
      List<Map<String, Object>> interviews,
      List<Map<String, Object>> catalogue) {}

  private Evidence load(String owner) {
    return new Evidence(
        db.rows(
            "select p.content_id,p.content_version,p.status,p.updated_at,v.kind from progress p"
                + " join content_versions v on v.content_id=p.content_id and"
                + " v.version=p.content_version where p.account_id=?",
            owner),
        db.rows(
            "select"
                + " a.content_id,a.content_version,a.mode,a.status,a.provenance,a.runner_version,a.created_at,a.finished_at,v.kind"
                + " from attempts a join content_versions v on v.content_id=a.content_id and"
                + " v.version=a.content_version where a.account_id=?",
            owner),
        db.rows(
            "select content_id,credited_seconds,finished_at from focus_sessions where account_id=?"
                + " and status='COMPLETED' and credited_seconds>0",
            owner),
        db.rows(
            "select r.content_id,f.created_at from revision_feedback f join revision_items r on"
                + " r.id=f.revision_id where r.account_id=?",
            owner),
        db.rows("select attempted_at from aptitude_attempts where account_id=?", owner),
        db.rows(
            "select completed_at from interview_sessions where account_id=? and status='COMPLETED'"
                + " and turn_count>0 and completed_at is not null",
            owner),
        db.rows(
            "select i.id,i.current_version,v.kind,v.title,v.topic,v.difficulty from content_items i"
                + " join content_versions v on v.content_id=i.id and v.version=i.current_version"
                + " where i.publication='PUBLISHED' and v.access='FREE'"));
  }

  private Instant instant(Object value) {
    return value == null ? null : Instant.parse(value.toString());
  }

  private boolean recorded(Object value) {
    return value != null && !instant(value).isAfter(clock.instant());
  }

  private String key(Map<String, Object> row) {
    return row.get("contentId") + "@" + row.get("contentVersion");
  }

  private boolean verified(Map<String, Object> row) {
    return row.get("mode").equals("SUBMIT")
        && row.get("status").equals("ACCEPTED")
        && row.get("provenance").equals("VERIFIED")
        && !Objects.toString(row.get("runnerVersion"), "").isBlank()
        && recorded(row.get("finishedAt"))
        && Set.of("DSA", "SQL", "INCIDENT").contains(row.get("kind"));
  }

  private boolean attempt(Map<String, Object> row) {
    return Set.of("SUBMIT", "SAMPLES").contains(row.get("mode"))
        && TERMINAL.contains(row.get("status"))
        && recorded(row.get("finishedAt"));
  }

  private boolean report(Map<String, Object> row) {
    return row.get("kind").equals("INCIDENT")
        && row.get("mode").equals("SELF_REPORT")
        && row.get("provenance").equals("SELF_REPORTED")
        && recorded(row.get("createdAt"));
  }

  private Map<String, Object> statistics(Evidence e) {
    Set<String> verifiedKeys = new HashSet<>(),
        self = new HashSet<>(),
        checks = new HashSet<>(),
        attempted = new HashSet<>();
    Map<String, Set<String>> verifiedKinds = new LinkedHashMap<>();
    for (String kind : List.of("DSA", "SQL", "INCIDENT")) verifiedKinds.put(kind, new HashSet<>());
    int reads = 0, submissions = 0, samples = 0, reports = 0;
    for (var row : e.progress())
      if (recorded(row.get("updatedAt")))
        switch (row.get("status").toString()) {
          case "SELF_COMPLETED" -> self.add(key(row));
          case "CHECK_PASSED" -> checks.add(key(row));
          case "READ" -> reads++;
          default -> {}
        }
    for (var row : e.attempts()) {
      if (verified(row)) {
        verifiedKeys.add(key(row));
        verifiedKinds.get(row.get("kind").toString()).add(row.get("contentId").toString());
      }
      if (attempt(row)) {
        attempted.add(key(row));
        if (row.get("mode").equals("SUBMIT")) submissions++;
        else samples++;
      }
      if (report(row)) {
        reports++;
        attempted.add(key(row));
      }
    }
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("scope", "LIFETIME");
    int dsa = verifiedKinds.get("DSA").size(),
        sql = verifiedKinds.get("SQL").size(),
        labs = verifiedKinds.get("INCIDENT").size();
    out.put("verified", Map.of("dsa", dsa, "sql", sql, "labs", labs, "total", dsa + sql + labs));
    out.put("selfCompleted", self.size());
    out.put("knowledgeChecks", checks.size());
    out.put("read", reads);
    out.put("submittedAttempts", submissions);
    out.put("sampleRuns", samples);
    out.put("selfReportedLabReports", reports);
    out.put(
        "focusSeconds",
        e.focus().stream()
            .filter(row -> recorded(row.get("finishedAt")))
            .mapToLong(row -> ((Number) row.get("creditedSeconds")).longValue())
            .sum());
    out.put("breakdownScope", "PUBLISHED_FREE_CURRENT_VERSIONS");
    out.put(
        "byKind", breakdown(e.catalogue(), "kind", KINDS, verifiedKeys, self, checks, attempted));
    out.put(
        "byDifficulty",
        breakdown(
            e.catalogue(),
            "difficulty",
            List.of("Easy", "Medium", "Hard"),
            verifiedKeys,
            self,
            checks,
            attempted));
    out.put(
        "byTopic",
        breakdown(
            e.catalogue(),
            "topic",
            e.catalogue().stream()
                .map(row -> row.get("topic").toString())
                .distinct()
                .sorted()
                .toList(),
            verifiedKeys,
            self,
            checks,
            attempted));
    out.put(
        "rules",
        List.of(
            "Lifetime totals use retained evidence. Verified totals count distinct content IDs"
                + " within DSA, SQL and incident categories; repeat accepted versions in one"
                + " category do not add a new item.",
            "Self-marked completion, knowledge checks and reads describe the latest retained"
                + " progress state; they are separate from verified execution.",
            "Breakdown denominators and recorded completions cover only currently published free"
                + " catalogue versions. Historical or paid evidence remains in lifetime totals"
                + " without exposing protected content metadata."));
    return out;
  }

  private List<Map<String, Object>> breakdown(
      List<Map<String, Object>> catalogue,
      String field,
      List<String> labels,
      Set<String> verified,
      Set<String> self,
      Set<String> checks,
      Set<String> attempted) {
    List<Map<String, Object>> result = new ArrayList<>();
    for (String label : labels) {
      int total = 0, v = 0, s = 0, c = 0, a = 0, completed = 0;
      for (var row : catalogue)
        if (row.get(field).equals(label)) {
          total++;
          String key = row.get("id") + "@" + row.get("currentVersion");
          boolean hasV = verified.contains(key),
              hasS = self.contains(key),
              hasC = checks.contains(key);
          if (hasV) v++;
          if (hasS) s++;
          if (hasC) c++;
          if (attempted.contains(key)) a++;
          if (hasV || hasS || hasC) completed++;
        }
      result.add(
          Map.of(
              field,
              label,
              "total",
              total,
              "completed",
              completed,
              "verified",
              v,
              "selfCompleted",
              s,
              "knowledgeChecks",
              c,
              "attempted",
              a));
    }
    return result;
  }

  private record Event(
      Instant at,
      String type,
      String label,
      String contentId,
      String provenance,
      Integer contentVersion) {
    Event(Instant at, String type, String label, String contentId, String provenance) {
      this(at, type, label, contentId, provenance, null);
    }
  }

  private List<Event> events(Evidence e) {
    List<Event> events = new ArrayList<>();
    for (var row : e.progress())
      if (recorded(row.get("updatedAt"))) {
        String status = row.get("status").toString();
        if (status.equals("SELF_COMPLETED") || status.equals("CHECK_PASSED"))
          events.add(
              new Event(
                  instant(row.get("updatedAt")),
                  status.equals("SELF_COMPLETED") ? "SELF_COMPLETION" : "KNOWLEDGE_CHECK",
                  status.equals("SELF_COMPLETED")
                      ? "Self-marked completion"
                      : "Knowledge check passed",
                  row.get("contentId").toString(),
                  status.equals("SELF_COMPLETED") ? "SELF_MARKED" : "KNOWLEDGE_CHECK",
                  ((Number) row.get("contentVersion")).intValue()));
      }
    for (var row : e.attempts()) {
      if (report(row))
        events.add(
            new Event(
                instant(row.get("createdAt")),
                "LOCAL_REPORT",
                "Local lab report saved",
                row.get("contentId").toString(),
                "SELF_REPORTED",
                ((Number) row.get("contentVersion")).intValue()));
      else if (attempt(row)) {
        boolean trusted = verified(row), sample = row.get("mode").equals("SAMPLES");
        events.add(
            new Event(
                instant(row.get("finishedAt")),
                trusted ? "VERIFIED_SUBMISSION" : sample ? "SAMPLE_RUN" : "CODING_ATTEMPT",
                trusted
                    ? "Trusted submission accepted"
                    : sample ? "Sample practice recorded" : "Coding practice recorded",
                row.get("contentId").toString(),
                trusted ? "VERIFIED" : sample ? "SAMPLES_ONLY" : "UNVERIFIED",
                ((Number) row.get("contentVersion")).intValue()));
      }
    }
    for (var row : e.focus())
      if (recorded(row.get("finishedAt")) && ((Number) row.get("creditedSeconds")).intValue() >= 60)
        events.add(
            new Event(
                instant(row.get("finishedAt")),
                "FOCUS_SESSION",
                "Focused study session completed",
                null,
                "MEASURED_STUDY_TIME"));
    for (var row : e.revision())
      if (recorded(row.get("createdAt")))
        events.add(
            new Event(
                instant(row.get("createdAt")),
                "REVISION_REVIEW",
                "Revision feedback recorded",
                row.get("contentId").toString(),
                "LEARNER_FEEDBACK"));
    for (var row : e.aptitude())
      if (recorded(row.get("attemptedAt")))
        events.add(
            new Event(
                instant(row.get("attemptedAt")),
                "APTITUDE_PRACTICE",
                "Aptitude practice recorded",
                null,
                "KNOWLEDGE_CHECK"));
    for (var row : e.interviews())
      if (recorded(row.get("completedAt")))
        events.add(
            new Event(
                instant(row.get("completedAt")),
                "INTERVIEW_PRACTICE",
                "Interview practice completed",
                null,
                "PRACTICE"));
    return events;
  }

  private TreeSet<LocalDate> dates(List<Event> events, ZoneId zone) {
    var dates = new TreeSet<LocalDate>();
    for (var event : events) dates.add(LocalDate.ofInstant(event.at(), zone));
    return dates;
  }

  /** Internal retained activity projection shared by the private header and reward ledger. */
  public record RetainedActivity(String timezone, List<Instant> timestamps) {
    public RetainedActivity {
      timestamps = List.copyOf(timestamps);
    }
  }

  public RetainedActivity retainedActivity(String owner) {
    String timezone =
        db.one("select timezone from accounts where id=?", owner).get("timezone").toString();
    return new RetainedActivity(timezone, events(load(owner)).stream().map(Event::at).toList());
  }

  public Map<String, Object> activitySummary(RetainedActivity activity) {
    ZoneId zone = ZoneId.of(activity.timezone());
    TreeSet<LocalDate> all = new TreeSet<>();
    for (Instant at : activity.timestamps())
      if (!at.isAfter(clock.instant())) all.add(LocalDate.ofInstant(at, zone));
    LocalDate today = LocalDate.now(clock.withZone(zone));
    int current = 0, longest = 0, run = 0;
    LocalDate anchor = all.contains(today) ? today : today.minusDays(1);
    while (all.contains(anchor)) {
      current++;
      anchor = anchor.minusDays(1);
    }
    LocalDate previous = null;
    for (LocalDate date : all) {
      run = previous != null && date.equals(previous.plusDays(1)) ? run + 1 : 1;
      longest = Math.max(longest, run);
      previous = date;
    }
    return Map.of(
        "timezone",
        zone.getId(),
        "today",
        today.toString(),
        "activeToday",
        all.contains(today),
        "currentStreak",
        current,
        "longestStreak",
        longest,
        "rules",
        ACTIVITY_RULES);
  }

  private Map<String, Object> calendar(List<Event> events, ZoneId zone, int year) {
    Map<LocalDate, Integer> counts = new HashMap<>();
    for (var event : events) counts.merge(LocalDate.ofInstant(event.at(), zone), 1, Integer::sum);
    List<Map<String, Object>> days = new ArrayList<>();
    int active = 0, total = 0;
    for (LocalDate date = LocalDate.of(year, 1, 1);
        date.getYear() == year;
        date = date.plusDays(1)) {
      int count = counts.getOrDefault(date, 0);
      days.add(Map.of("date", date.toString(), "count", count));
      if (count > 0) active++;
      total += count;
    }
    Map<String, Object> result =
        new LinkedHashMap<>(
            activitySummary(
                new RetainedActivity(zone.getId(), events.stream().map(Event::at).toList())));
    result.put("year", year);
    result.put("days", days);
    result.put("activeDays", active);
    result.put("totalActivities", total);
    return result;
  }

  private List<Integer> availableYears(List<Event> events, ZoneId zone, int selected) {
    TreeSet<Integer> years = new TreeSet<>(Comparator.reverseOrder());
    years.add(LocalDate.now(clock.withZone(zone)).getYear());
    years.add(selected);
    for (LocalDate date : dates(events, zone))
      if (date.getYear() >= 2000) years.add(date.getYear());
    return new ArrayList<>(years);
  }

  private List<Map<String, Object>> recent(List<Event> events, ZoneId zone, int year) {
    Map<String, Map<String, Object>> available = new HashMap<>();
    for (var row :
        db.rows(
            "select i.id,i.current_version,v.title,v.kind from content_items i join"
                + " content_versions v on v.content_id=i.id and v.version=i.current_version where"
                + " i.publication='PUBLISHED' and v.access='FREE'"))
      available.put(row.get("id").toString(), row);
    return events.stream()
        .filter(event -> LocalDate.ofInstant(event.at(), zone).getYear() == year)
        .filter(event -> event.contentId() == null || available.containsKey(event.contentId()))
        .filter(
            event ->
                event.contentVersion() == null
                    || event.contentVersion().intValue()
                        == ((Number) available.get(event.contentId()).get("currentVersion"))
                            .intValue())
        .sorted(Comparator.comparing(Event::at).reversed().thenComparing(Event::type))
        .limit(12)
        .map(
            event -> {
              Map<String, Object> value = new LinkedHashMap<>();
              value.put("date", LocalDate.ofInstant(event.at(), zone).toString());
              value.put("occurredAt", event.at().toString());
              value.put("type", event.type());
              value.put("label", event.label());
              value.put("provenance", event.provenance());
              if (event.contentId() != null) {
                var item = available.get(event.contentId());
                value.put("contentId", event.contentId());
                value.put("title", item.get("title"));
                value.put("kind", item.get("kind"));
                value.put("contentVersion", item.get("currentVersion"));
              }
              return value;
            })
        .toList();
  }
}
