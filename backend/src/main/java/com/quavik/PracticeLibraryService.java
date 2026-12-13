package com.quavik;

import static com.quavik.Db.*;

import java.net.URI;
import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;

/**
 * Curated metadata and learner self-reports. This service never fetches or executes third-party
 * code.
 */
public class PracticeLibraryService {
  private final LibraryDb db;
  private final LibrarySubject subject;
  private final ContentService content;
  private final PrepProgressService evidence;
  private final PaymentProvider payments;
  private final SubscriptionProvider subscriptionPayments;
  private final Clock clock;
  private final LearningService learning;
  private static final Set<String> PROBLEM_FIELDS =
      Set.of(
          "id",
          "source",
          "contentId",
          "url",
          "title",
          "topic",
          "difficulty",
          "minutes",
          "externalPremium",
          "expectedVersion");
  private static final Set<String> FOLDER_FIELDS =
      Set.of(
          "slug",
          "title",
          "summary",
          "company",
          "access",
          "illustrative",
          "sections",
          "expectedVersion");

  public PracticeLibraryService(
      LibrarySubject subject,
      Db db,
      ContentService content,
      PrepProgressService evidence,
      PaymentProvider payments,
      SubscriptionProvider subscriptionPayments,
      Clock clock,
      LearningService learning) {
    this.subject = java.util.Objects.requireNonNull(subject);
    this.db = new LibraryDb(db, subject);
    this.content = content;
    this.evidence = evidence;
    this.payments = payments;
    this.subscriptionPayments = subscriptionPayments;
    this.clock = clock;
    this.learning = learning;
  }

  private OffsetDateTime timestamp() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  static String slug(String value) {
    if (value == null || !value.matches("[a-z0-9][a-z0-9-]{0,99}"))
      throw error(400, "Use a lowercase stable ID of at most 100 letters, digits or hyphens");
    return value;
  }

  static int integer(Map<String, ?> body, String key, int min, int max) {
    Object value = body.get(key);
    if (!(value instanceof Number) || !value.toString().matches("[0-9]+"))
      throw error(400, key + " must be a whole integer");
    try {
      int n = Integer.parseInt(value.toString());
      if (n < min || n > max) throw error(400, key + " is out of range");
      return n;
    } catch (NumberFormatException invalid) {
      throw error(400, key + " is out of range");
    }
  }

  private static void fields(Map<String, ?> body, Set<String> allowed) {
    if (!allowed.containsAll(body.keySet()))
      throw error(
          400,
          "Unsupported fields. Import metadata only; no statements, solutions or company tags.");
  }

  private static String plain(Map<String, ?> body, String key, int max, boolean mandatory) {
    Object input = body.get(key);
    if (input != null && !(input instanceof String)) throw error(400, key + " must be text");
    String value = (mandatory ? required(body, key, max) : text(body, key, max)).trim();
    if (value.chars().anyMatch(c -> Character.isISOControl(c)))
      throw error(400, key + " contains control characters");
    return value;
  }

  static String leetcodeUrl(String value) {
    try {
      URI u = URI.create(value);
      if (!"https".equals(u.getScheme())
          || !"leetcode.com".equals(u.getHost())
          || u.getRawUserInfo() != null
          || u.getPort() != -1
          || u.getRawQuery() != null
          || u.getRawFragment() != null
          || !u.getRawPath().matches("/problems/[a-z0-9]+(?:-[a-z0-9]+)*/"))
        throw new IllegalArgumentException();
      if (u.toASCIIString().length() > 300) throw new IllegalArgumentException();
      return u.toASCIIString();
    } catch (RuntimeException invalid) {
      throw error(
          400,
          "Use an exact HTTPS LeetCode problem URL: https://leetcode.com/problems/slug/ (no query,"
              + " credentials or redirects)");
    }
  }

  public boolean companyAccess(Authentication auth) {
    return auth != null
        && !"anonymousUser".equals(auth.getName())
        && (auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"))
            || content.productAccess(auth.getName(), "company-pass"));
  }

  public Map<String, Object> source() {
    return Map.of(
        "status",
        "ALFA_AVAILABLE",
        "provider",
        "alfa-leetcode-api",
        "manualImportAvailable",
        true,
        "message",
        "The metadata provider browser is configured; check its source status for current network"
            + " availability. Manual metadata import remains available. Statements, solutions, SQL"
            + " datasets and reported company tags are not imported.");
  }

  public Map<String, Object> product() {
    var product =
        db.one(
            "select id,title,price_minor,currency,edit_version from products where"
                + " id='company-pass'");
    product.put("paymentAvailable", payments.configured());
    product.put("subjects", List.of("DSA", "SQL"));
    return product;
  }

  @Transactional
  public Map<String, Object> saveProduct(String actor, Map<String, Object> body) {
    fields(body, Set.of("id", "title", "priceMinor", "currency", "expectedVersion"));
    if (body.containsKey("id") && !"company-pass".equals(body.get("id")))
      throw error(400, "This endpoint manages company-pass only");
    var row = db.one("select * from products where id='company-pass' for update");
    if (integer(body, "expectedVersion", 1, Integer.MAX_VALUE)
        != ((Number) row.get("editVersion")).intValue())
      throw error(409, "The product changed; reload before saving");
    String currency = plain(body, "currency", 3, true);
    if (!Set.of("USD", "INR", "EUR", "GBP").contains(currency))
      throw error(400, "Use USD, INR, EUR or GBP");
    db.update(
        "update products set title=?,price_minor=?,currency=?,edit_version=edit_version+1 where"
            + " id='company-pass'",
        plain(body, "title", 180, true),
        integer(body, "priceMinor", 100, 1000000),
        currency);
    content.audit(
        actor,
        subject.name() + "_PRODUCT_EDIT",
        "company-pass",
        "Updated one-time company pass price; existing order snapshots unchanged");
    return product();
  }

  private Map<String, Object> problemInput(Map<String, Object> body) {
    fields(body, PROBLEM_FIELDS);
    var value = new LinkedHashMap<String, Object>();
    for (String key : List.of("title", "source", "topic", "difficulty"))
      value.put(
          key, plain(body, key, key.equals("title") ? 180 : key.equals("topic") ? 80 : 20, true));
    String source = value.get("source").toString();
    if (!Set.of("ORIGINAL", "LEETCODE").contains(source))
      throw error(400, "Choose ORIGINAL or LEETCODE metadata");
    if (!Set.of("Easy", "Medium", "Hard").contains(value.get("difficulty")))
      throw error(400, "Choose Easy, Medium or Hard");
    value.put("minutes", integer(body, "minutes", 1, 240));
    if (body.containsKey("externalPremium") && !(body.get("externalPremium") instanceof Boolean))
      throw error(400, "externalPremium must be boolean");
    boolean premium = Boolean.TRUE.equals(body.get("externalPremium"));
    if (source.equals("ORIGINAL") && premium)
      throw error(400, "Project exercises cannot be labeled as third-party premium content");
    value.put("externalPremium", premium);
    if (source.equals("ORIGINAL")) {
      String id = slug(plain(body, "contentId", 100, true));
      var original = content.publishedRaw(id);
      if (!subject.name().equals(original.get("kind"))
          || !"PUBLISHED".equals(original.get("publication")))
        throw error(400, "Original records require a published " + subject.name() + " exercise");
      if (!plain(body, "url", 300, false).isEmpty())
        throw error(400, "Original records link to project content only");
      value.put("contentId", id);
      value.put("url", null);
    } else {
      if (!plain(body, "contentId", 100, false).isEmpty())
        throw error(400, "External metadata cannot attach project statements or evaluators");
      value.put("url", leetcodeUrl(plain(body, "url", 300, true)));
      value.put("contentId", null);
    }
    return value;
  }

  public List<Map<String, Object>> adminProblems() {
    return db.rows("select id from library_problems order by id").stream()
        .map(r -> adminProblem(r.get("id").toString()))
        .toList();
  }

  public Map<String, Object> adminProblem(String id) {
    var row =
        db.one(
            "select v.*,h.live_version,h.publication from library_problems h join"
                + " library_problem_versions v on v.problem_id=h.id and v.version=(select"
                + " max(x.version) from library_problem_versions x where x.problem_id=h.id) where"
                + " h.id=?",
            id);
    row.put("id", row.remove("problemId"));
    row.put("externalPremium", Boolean.TRUE.equals(row.remove("sourcePremium")));
    authorState(row);
    return row;
  }

  private static void authorState(Map<String, Object> row) {
    boolean pending =
        "PUBLISHED".equals(row.get("publication"))
            && !Objects.equals(row.get("liveVersion"), row.get("version"));
    row.put("hasUnpublishedChanges", pending);
    if (pending) row.put("publication", "DRAFT");
  }

  private void insertProblem(String id, int version, Map<String, Object> value) {
    insertProblem(id, version, value, timestamp());
  }

  private void insertProblem(
      String id, int version, Map<String, Object> value, OffsetDateTime created) {
    db.update(
        "insert into"
            + " library_problem_versions(problem_id,version,title,source,content_id,url,topic,difficulty,minutes,source_premium,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?)",
        id,
        version,
        value.get("title"),
        value.get("source"),
        value.get("contentId"),
        value.get("url"),
        value.get("topic"),
        value.get("difficulty"),
        value.get("minutes"),
        Boolean.TRUE.equals(value.get("externalPremium")),
        created);
  }

  @Transactional
  public Map<String, Object> saveProblem(
      String actor, String id, Map<String, Object> body, boolean create) {
    slug(id);
    var value = problemInput(body);
    db.one("select id from products where id='company-pass' for update");
    String existingCanonical = canonicalProblem(value);
    if (existingCanonical != null && !existingCanonical.equals(id))
      throw error(
          409,
          "This source already has a library record: "
              + existingCanonical
              + ". Reuse it in collection memberships instead of duplicating metadata.");
    if (body.containsKey("id") && !id.equals(body.get("id")))
      throw error(400, "Stable ID cannot change");
    int version = 1;
    if (create) {
      if (db.count("select count(*) from library_problems where id=?", id) > 0)
        throw error(409, "Problem ID already exists");
      db.update(
          "insert into library_problems(id,publication,created_at) values(?,'DRAFT',?)",
          id,
          timestamp());
    } else {
      db.one("select id from library_problems where id=? for update", id);
      var old = adminProblem(id);
      version = ((Number) old.get("version")).intValue() + 1;
      if (integer(body, "expectedVersion", 1, Integer.MAX_VALUE) != version - 1)
        throw error(409, "Problem changed; reload its latest draft");
      db.update(
          "update library_problems set publication='DRAFT' where id=? and publication<>'PUBLISHED'",
          id);
    }
    insertProblem(id, version, value);
    content.audit(
        actor, subject.name() + "_PROBLEM_DRAFT", id, "Saved metadata version " + version);
    return adminProblem(id);
  }

  private String canonicalProblem(Map<String, Object> value) {
    var found =
        db.rows(
            "select distinct h.id from library_problems h join library_problem_versions v on"
                + " v.problem_id=h.id where (v.version=h.live_version or v.version=(select"
                + " max(latest.version) from library_problem_versions latest where"
                + " latest.problem_id=h.id)) and v.source=? and (v.url=? or v.content_id=?)",
            value.get("source"),
            value.get("url"),
            value.get("contentId"));
    if (found.size() > 1)
      throw error(
          409, "Conflicting canonical records require administrator reconciliation before import");
    return found.isEmpty() ? null : found.getFirst().get("id").toString();
  }

  @Transactional
  public Map<String, Object> problemState(
      String actor, String id, Map<String, Object> body, boolean publish) {
    fields(body, Set.of("expectedVersion"));
    db.one("select id from library_problems where id=? for update", id);
    var latest = adminProblem(id);
    int version = ((Number) latest.get("version")).intValue();
    if (integer(body, "expectedVersion", 1, Integer.MAX_VALUE) != version)
      throw error(409, "Problem changed; reload before publishing or archiving");
    if (publish) problemInput(latestInput(latest));
    db.update(
        "update library_problems set publication=?,live_version=? where id=?",
        publish ? "PUBLISHED" : "ARCHIVED",
        version,
        id);
    content.audit(
        actor,
        publish ? subject.name() + "_PROBLEM_PUBLISH" : subject.name() + "_PROBLEM_ARCHIVE",
        id,
        "Version " + version);
    return adminProblem(id);
  }

  private Map<String, Object> latestInput(Map<String, Object> row) {
    var value = new LinkedHashMap<String, Object>();
    for (String field : PROBLEM_FIELDS)
      if (row.containsKey(field)) value.put(field, row.get(field));
    return value;
  }

  public List<Map<String, Object>> adminFolders() {
    return db.rows("select slug from library_folders order by slug").stream()
        .map(r -> adminFolder(r.get("slug").toString()))
        .toList();
  }

  private List<Map<String, Object>> sections(String slug, int version) {
    var sections =
        db.rows(
            "select id,title from library_folder_sections where folder_slug=? and folder_version=?"
                + " order by position",
            slug,
            version);
    for (var section : sections)
      section.put(
          "problemIds",
          db
              .rows(
                  "select problem_id from library_folder_entries where folder_slug=? and"
                      + " folder_version=? and section_id=? order by position",
                  slug,
                  version,
                  section.get("id"))
              .stream()
              .map(r -> r.get("problemId"))
              .toList());
    return sections;
  }

  public Map<String, Object> adminFolder(String slug) {
    var row =
        db.one(
            "select v.*,h.live_version,h.publication from library_folders h join"
                + " library_folder_versions v on v.folder_slug=h.slug and v.version=(select"
                + " max(x.version) from library_folder_versions x where x.folder_slug=h.slug) where"
                + " h.slug=?",
            slug);
    row.put("slug", row.remove("folderSlug"));
    row.put("id", slug);
    authorState(row);
    row.put("sections", sections(slug, ((Number) row.get("version")).intValue()));
    return row;
  }

  @SuppressWarnings("unchecked")
  private Map<String, Object> folderInput(Map<String, Object> body) {
    fields(body, FOLDER_FIELDS);
    var value = new LinkedHashMap<String, Object>();
    value.put("title", plain(body, "title", 180, true));
    value.put("summary", plain(body, "summary", 1000, true));
    String company = plain(body, "company", 120, false), access = plain(body, "access", 20, true);
    if (!Set.of("FREE", "COMPANY_PASS").contains(access))
      throw error(400, "Choose FREE or COMPANY_PASS");
    if (!(body.get("illustrative") instanceof Boolean illustrative))
      throw error(400, "Specify illustrative explicitly");
    if (!company.isBlank() && (!access.equals("COMPANY_PASS") || !illustrative))
      throw error(
          400,
          "Company curricula require COMPANY_PASS and the illustrative disclosure; do not claim"
              + " reported hiring questions");
    if (access.equals("COMPANY_PASS") && company.isBlank())
      throw error(400, "Company pass collections require an illustrative company label");
    value.put("company", company.isBlank() ? null : company);
    value.put("access", access);
    value.put("illustrative", illustrative);
    if (!(body.get("sections") instanceof List<?> raw) || raw.isEmpty() || raw.size() > 30)
      throw error(400, "Use 1 to 30 ordered sections");
    var result = new ArrayList<Map<String, Object>>();
    Set<String> sectionIds = new HashSet<>(), problemIds = new HashSet<>();
    for (Object input : raw) {
      if (!(input instanceof Map<?, ?>)) throw error(400, "Invalid section");
      var section = (Map<String, Object>) input;
      fields(section, Set.of("id", "title", "problemIds"));
      String id = slug(plain(section, "id", 100, true));
      if (!sectionIds.add(id)) throw error(400, "Duplicate section ID");
      if (!(section.get("problemIds") instanceof List<?> ids) || ids.size() > 500)
        throw error(400, "Provide bounded ordered problem IDs");
      var resolved = new ArrayList<String>();
      for (Object item : ids) {
        if (!(item instanceof String p)) throw error(400, "Problem IDs must be text");
        slug(p);
        if (!problemIds.add(p) || problemIds.size() > 500)
          throw error(400, "Use at most 500 unique problems per collection");
        db.one("select id from library_problems where id=?", p);
        resolved.add(p);
      }
      result.add(
          Map.of("id", id, "title", plain(section, "title", 180, true), "problemIds", resolved));
    }
    value.put("sections", result);
    return value;
  }

  @SuppressWarnings("unchecked")
  private void insertFolder(String slug, int version, Map<String, Object> value) {
    insertFolder(slug, version, value, timestamp());
  }

  @SuppressWarnings("unchecked")
  private void insertFolder(
      String slug, int version, Map<String, Object> value, OffsetDateTime created) {
    db.update(
        "insert into"
            + " library_folder_versions(folder_slug,version,title,summary,company,access,illustrative,created_at)"
            + " values(?,?,?,?,?,?,?,?)",
        slug,
        version,
        value.get("title"),
        value.get("summary"),
        value.get("company"),
        value.get("access"),
        value.get("illustrative"),
        created);
    int position = 0;
    for (var section : (List<Map<String, Object>>) value.get("sections")) {
      db.update(
          "insert into library_folder_sections(folder_slug,folder_version,id,title,position)"
              + " values(?,?,?,?,?)",
          slug,
          version,
          section.get("id"),
          section.get("title"),
          position++);
      int order = 0;
      for (Object problem : (List<?>) section.get("problemIds"))
        db.update(
            "insert into"
                + " library_folder_entries(folder_slug,folder_version,section_id,problem_id,position)"
                + " values(?,?,?,?,?)",
            slug,
            version,
            section.get("id"),
            problem,
            order++);
    }
  }

  @Transactional
  public Map<String, Object> saveFolder(
      String actor, String slug, Map<String, Object> body, boolean create) {
    slug(slug);
    var value = folderInput(body);
    if (body.containsKey("slug") && !slug.equals(body.get("slug")))
      throw error(400, "Stable slug cannot change");
    int version = 1;
    if (create) {
      if (db.count("select count(*) from library_folders where slug=?", slug) > 0)
        throw error(409, "Collection slug already exists");
      db.update(
          "insert into library_folders(slug,publication,created_at) values(?,'DRAFT',?)",
          slug,
          timestamp());
    } else {
      db.one("select slug from library_folders where slug=? for update", slug);
      version = ((Number) adminFolder(slug).get("version")).intValue() + 1;
      if (integer(body, "expectedVersion", 1, Integer.MAX_VALUE) != version - 1)
        throw error(409, "Collection changed; reload before saving");
      db.update(
          "update library_folders set publication='DRAFT' where slug=? and"
              + " publication<>'PUBLISHED'",
          slug);
    }
    insertFolder(slug, version, value);
    content.audit(
        actor,
        subject.name() + "_FOLDER_DRAFT",
        slug,
        "Saved ordered collection version " + version);
    return adminFolder(slug);
  }

  @Transactional
  public Map<String, Object> folderState(
      String actor, String slug, Map<String, Object> body, boolean publish) {
    fields(body, Set.of("expectedVersion"));
    db.one("select slug from library_folders where slug=? for update", slug);
    var latest = adminFolder(slug);
    int version = ((Number) latest.get("version")).intValue();
    if (integer(body, "expectedVersion", 1, Integer.MAX_VALUE) != version)
      throw error(409, "Collection changed; reload before publishing or archiving");
    if (publish) {
      var ids = entryIds(slug, version);
      if (ids.isEmpty()) throw error(400, "Publish at least one problem in this collection");
      Set<String> available = new HashSet<>();
      for (var problem : publishedProblems()) available.add(problem.get("id").toString());
      if (!available.containsAll(ids))
        throw error(
            400,
            "All collection problems must be published and their original content available before"
                + " publishing");
    }
    db.update(
        "update library_folders set publication=?,live_version=? where slug=?",
        publish ? "PUBLISHED" : "ARCHIVED",
        version,
        slug);
    content.audit(
        actor,
        publish ? subject.name() + "_FOLDER_PUBLISH" : subject.name() + "_FOLDER_ARCHIVE",
        slug,
        "Version " + version);
    return adminFolder(slug);
  }

  private Set<String> entryIds(String slug, int version) {
    return new LinkedHashSet<>(
        db
            .rows(
                "select problem_id from library_folder_entries where folder_slug=? and"
                    + " folder_version=? order by section_id,position",
                slug,
                version)
            .stream()
            .map(r -> r.get("problemId").toString())
            .toList());
  }

  private List<Map<String, Object>> publishedProblems() {
    return db.rows(
        "select v.*,h.id,c.current_version as current_content_version from library_problems h join"
            + " library_problem_versions v on v.problem_id=h.id and v.version=h.live_version left"
            + " join content_items c on c.id=v.content_id where h.publication='PUBLISHED' and"
            + " (v.source='LEETCODE' or (c.publication='PUBLISHED' and exists(select 1 from"
            + " content_versions cv where cv.content_id=c.id and cv.version=c.current_version and"
            + " cv.kind=?))) order by lower(v.title),h.id",
        subject.name());
  }

  private List<Map<String, Object>> publishedFolders() {
    return db.rows(
        "select v.* from library_folders h join library_folder_versions v on v.folder_slug=h.slug"
            + " and v.version=h.live_version where h.publication='PUBLISHED' order by"
            + " lower(v.title),h.slug");
  }

  private List<Map<String, Object>> safeProblems(Authentication auth) {
    Map<String, Map<String, Object>> progress = new HashMap<>();
    Set<String> bookmarks = new HashSet<>();
    Set<String> originalBookmarks = new HashSet<>();
    var proof = evidence.snapshot(auth);
    if (auth != null && !auth.getName().equals("anonymousUser")) {
      for (var row :
          db.rows(
              "select problem_id,problem_version,original_content_version,status from"
                  + " library_problem_progress where account_id=?",
              auth.getName())) progress.put(row.get("problemId").toString(), row);
      for (var row :
          db.rows(
              "select problem_id from library_problem_bookmarks where account_id=?",
              auth.getName())) bookmarks.add(row.get("problemId").toString());
      for (var row : db.rows("select content_id from bookmarks where account_id=?", auth.getName()))
        originalBookmarks.add(row.get("contentId").toString());
    }
    var result = new ArrayList<Map<String, Object>>();
    for (var row : publishedProblems()) {
      var item = new LinkedHashMap<String, Object>();
      for (String key :
          List.of(
              "id",
              "version",
              "title",
              "source",
              "contentId",
              "url",
              "topic",
              "difficulty",
              "minutes")) item.put(key, row.get(key));
      var own = progress.get(row.get("id"));
      String status = own == null ? "NOT_STARTED" : own.get("status").toString();
      Object pv = own == null ? null : own.get("problemVersion");
      boolean changed = own != null && !Objects.equals(pv, row.get("version"));
      boolean verified = false;
      if (row.get("contentId") != null) {
        if (own != null
            && !Objects.equals(own.get("originalContentVersion"), row.get("currentContentVersion")))
          changed = true;
        var original =
            proof.progress(
                row.get("contentId").toString(),
                ((Number) row.get("currentContentVersion")).intValue());
        verified = Boolean.TRUE.equals(original.get("verified"));
        if (own == null && "SELF_COMPLETED".equals(original.get("status"))) {
          status = "SELF_COMPLETED";
          changed = Boolean.TRUE.equals(original.get("versionChanged"));
          pv = original.get("contentVersion");
        }
      }
      item.put("status", status);
      item.put("externalPremium", Boolean.TRUE.equals(row.get("sourcePremium")));
      item.put("progressVersion", pv);
      item.put("versionChanged", changed);
      item.put("verified", verified);
      item.put(
          "bookmarked",
          bookmarks.contains(row.get("id")) || originalBookmarks.contains(row.get("contentId")));
      result.add(item);
    }
    return result;
  }

  private boolean completed(Map<String, Object> p) {
    return Boolean.TRUE.equals(p.get("verified"))
        || (!Boolean.TRUE.equals(p.get("versionChanged"))
            && "SELF_COMPLETED".equals(p.get("status")));
  }

  private Map<String, Object> summary(
      Map<String, Object> folder, List<Map<String, Object>> problems, boolean access) {
    var result = new LinkedHashMap<String, Object>();
    for (String field : List.of("title", "summary", "company", "access", "illustrative", "version"))
      result.put(field, folder.get(field));
    String slug = folder.get("folderSlug").toString();
    result.put("id", slug);
    result.put("slug", slug);
    boolean locked = "COMPANY_PASS".equals(folder.get("access")) && !access;
    result.put("locked", locked);
    Set<String> ids = entryIds(slug, ((Number) folder.get("version")).intValue());
    var members = problems.stream().filter(p -> ids.contains(p.get("id"))).toList();
    result.put("problemCount", members.size());
    result.put("completedCount", locked ? null : members.stream().filter(this::completed).count());
    return result;
  }

  public Map<String, Object> overview(Authentication auth) {
    var problems = safeProblems(auth);
    var counts = new LinkedHashMap<String, Object>();
    counts.put("total", problems.size());
    for (String kind : List.of("ORIGINAL", "LEETCODE"))
      counts.put(
          kind.equals("ORIGINAL") ? "original" : "external",
          problems.stream().filter(p -> kind.equals(p.get("source"))).count());
    for (String difficulty : List.of("Easy", "Medium", "Hard"))
      counts.put(
          difficulty.toLowerCase(Locale.ROOT),
          problems.stream().filter(p -> difficulty.equals(p.get("difficulty"))).count());
    counts.put("completed", problems.stream().filter(this::completed).count());
    counts.put(
        "selfCompleted",
        problems.stream()
            .filter(
                p ->
                    !Boolean.TRUE.equals(p.get("versionChanged"))
                        && "SELF_COMPLETED".equals(p.get("status")))
            .count());
    counts.put("review", problems.stream().filter(p -> "REVIEW".equals(p.get("status"))).count());
    counts.put(
        "verified", problems.stream().filter(p -> Boolean.TRUE.equals(p.get("verified"))).count());
    boolean access = companyAccess(auth);
    return Map.of(
        "folders",
        publishedFolders().stream().map(f -> summary(f, problems, access)).toList(),
        "counts",
        counts,
        "source",
        source(),
        "product",
        advertisedProduct(),
        "companyAccess",
        access,
        "filterOptions",
        Map.of(
            "topics",
            problems.stream().map(p -> p.get("topic").toString()).distinct().sorted().toList(),
            "difficulties",
            List.of("Easy", "Medium", "Hard")));
  }

  private Map<String, Object> advertisedProduct() {
    var product =
        db.one(
            "select t.id,t.name as title,v.price_minor,v.currency,v.version as"
                + " edit_version,o.term_months,o.id as offer_id from subscription_offers o join"
                + " subscription_offer_versions v on v.offer_id=o.id and"
                + " v.version=o.current_version join plan_tiers t on t.id=o.plan_id where"
                + " o.id='max-1m'");
    product.put("paymentAvailable", subscriptionPayments.configured());
    product.put("billingType", "SUBSCRIPTION");
    product.put("subjects", List.of("DSA", "SQL"));
    return product;
  }

  public Map<String, Object> problems(
      Authentication auth,
      String folder,
      String company,
      String q,
      String topic,
      String difficulty,
      String status,
      int page,
      int size) {
    if (page < 0
        || page > 10000
        || size < 1
        || size > 100
        || q.length() > 180
        || topic.length() > 80
        || company.length() > 120) throw error(400, "Invalid filters or pagination");
    Set<String> ids = null;
    if (!folder.isBlank()) {
      var selected = liveFolder(folder);
      requireFolderAccess(selected, auth);
      ids = entryIds(folder, ((Number) selected.get("version")).intValue());
    }
    if (!company.isBlank()) {
      if (!companyAccess(auth))
        throw error(403, "Company-specific collections require the company practice pass");
      Set<String> companyIds = new HashSet<>();
      for (var f : publishedFolders())
        if (company.equalsIgnoreCase(Objects.toString(f.get("company"), ""))
            || company.equals(f.get("folderSlug")))
          companyIds.addAll(
              entryIds(f.get("folderSlug").toString(), ((Number) f.get("version")).intValue()));
      if (ids == null) ids = companyIds;
      else ids.retainAll(companyIds);
    }
    final Set<String> included = ids;
    var filtered =
        safeProblems(auth).stream()
            .filter(p -> included == null || included.contains(p.get("id")))
            .filter(
                p ->
                    q.isBlank()
                        || p.get("title")
                            .toString()
                            .toLowerCase(Locale.ROOT)
                            .contains(q.toLowerCase(Locale.ROOT)))
            .filter(p -> topic.isBlank() || topic.equals(p.get("topic")))
            .filter(p -> difficulty.isBlank() || difficulty.equals(p.get("difficulty")))
            .filter(
                p ->
                    status.isBlank()
                        || (status.equals("VERIFIED")
                            ? Boolean.TRUE.equals(p.get("verified"))
                            : status.equals("NOT_STARTED")
                                ? (!completed(p)
                                    && ("NOT_STARTED".equals(p.get("status"))
                                        || Boolean.TRUE.equals(p.get("versionChanged"))))
                                : status.equals(p.get("status"))
                                    && !Boolean.TRUE.equals(p.get("versionChanged"))))
            .toList();
    int from = Math.min(filtered.size(), page * size);
    return Map.of(
        "items",
        filtered.subList(from, Math.min(filtered.size(), from + size)),
        "total",
        filtered.size(),
        "page",
        page,
        "size",
        size);
  }

  private Map<String, Object> liveFolder(String slug) {
    return db.one(
        "select v.* from library_folders h join library_folder_versions v on v.folder_slug=h.slug"
            + " and v.version=h.live_version where h.slug=? and h.publication='PUBLISHED'",
        slug);
  }

  private void requireFolderAccess(Map<String, Object> folder, Authentication auth) {
    if ("COMPANY_PASS".equals(folder.get("access")) && !companyAccess(auth))
      throw error(403, "This collection requires the separate company practice pass");
  }

  public Map<String, Object> folder(String slug, Authentication auth, boolean preview) {
    Map<String, Object> selected = preview ? adminFolder(slug) : liveFolder(slug);
    if (!preview) requireFolderAccess(selected, auth);
    int version = ((Number) selected.get("version")).intValue();
    var problems = safeProblems(auth);
    var result =
        preview
            ? new LinkedHashMap<>(selected)
            : new LinkedHashMap<>(summary(selected, problems, true));
    var sections = sections(slug, version);
    Map<String, Map<String, Object>> indexed = new HashMap<>();
    for (var problem : problems) indexed.put(problem.get("id").toString(), problem);
    for (var section : sections) {
      var resolved = new ArrayList<Map<String, Object>>();
      for (Object id : (List<?>) section.remove("problemIds")) {
        var item = indexed.get(id.toString());
        if (item != null) resolved.add(item);
        else if (preview) {
          var draft = adminProblem(id.toString());
          var safe = new LinkedHashMap<String, Object>();
          for (String k :
              List.of(
                  "id",
                  "version",
                  "title",
                  "source",
                  "contentId",
                  "url",
                  "topic",
                  "difficulty",
                  "minutes",
                  "externalPremium")) safe.put(k, draft.get(k));
          safe.put("status", "NOT_STARTED");
          safe.put("verified", false);
          safe.put("bookmarked", false);
          resolved.add(safe);
        }
      }
      section.put("problems", resolved);
    }
    result.put("sections", sections);
    return result;
  }

  @Transactional
  public Map<String, Object> progress(String owner, String id, Map<String, Object> body) {
    fields(body, Set.of("status"));
    String status = plain(body, "status", 20, true);
    if (!Set.of("NOT_STARTED", "SELF_COMPLETED", "REVIEW").contains(status))
      throw error(400, "Progress is a self-report: choose NOT_STARTED, SELF_COMPLETED or REVIEW");
    var problem =
        safeProblems(authFor(owner)).stream()
            .filter(p -> id.equals(p.get("id")))
            .findFirst()
            .orElseThrow(() -> error(404, "Not found"));
    db.one("select id from accounts where id=? for update", owner);
    Integer originalVersion = null;
    if (problem.get("contentId") != null) {
      String contentId = problem.get("contentId").toString();
      var original = content.allowed(contentId, authFor(owner));
      int contentVersion = ((Number) original.get("version")).intValue();
      originalVersion = contentVersion;
      if (status.equals("SELF_COMPLETED"))
        learning.progress(owner, contentId, "SELF_COMPLETED", contentVersion);
      else if (status.equals("REVIEW")) learning.revision(owner, contentId, "REQUESTED_REVIEW");
      else
        db.update(
            "delete from progress where account_id=? and content_id=? and content_version=? and"
                + " status='SELF_COMPLETED'",
            owner,
            contentId,
            contentVersion);
    }
    if (db.update(
            "update library_problem_progress set"
                + " problem_version=?,original_content_version=?,status=?,updated_at=? where"
                + " account_id=? and problem_id=?",
            problem.get("version"),
            originalVersion,
            status,
            timestamp(),
            owner,
            id)
        == 0)
      db.update(
          "insert into"
              + " library_problem_progress(account_id,problem_id,problem_version,original_content_version,status,updated_at)"
              + " values(?,?,?,?,?,?)",
          owner,
          id,
          problem.get("version"),
          originalVersion,
          status,
          timestamp());
    return safeProblem(id, authFor(owner));
  }

  @Transactional
  public Map<String, Object> bookmark(String owner, String id, Map<String, Object> body) {
    fields(body, Set.of("bookmarked"));
    if (!(body.get("bookmarked") instanceof Boolean marked))
      throw error(400, "bookmarked must be boolean");
    var problem = safeProblem(id, authFor(owner));
    db.one("select id from accounts where id=? for update", owner);
    db.update(
        "delete from library_problem_bookmarks where account_id=? and problem_id=?", owner, id);
    if (problem.get("contentId") != null) {
      String contentId = problem.get("contentId").toString();
      content.allowed(contentId, authFor(owner));
      db.update("delete from bookmarks where account_id=? and content_id=?", owner, contentId);
      if (marked)
        db.update(
            "insert into bookmarks(account_id,content_id,created_at) values(?,?,?)",
            owner,
            contentId,
            timestamp());
    } else if (marked)
      db.update(
          "insert into library_problem_bookmarks(account_id,problem_id,created_at) values(?,?,?)",
          owner,
          id,
          timestamp());
    return safeProblem(id, authFor(owner));
  }

  private Authentication authFor(String owner) {
    return new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(
        owner, "", List.of());
  }

  public Map<String, Object> safeProblem(String id, Authentication auth) {
    return safeProblems(auth).stream()
        .filter(p -> id.equals(p.get("id")))
        .findFirst()
        .orElseThrow(() -> error(404, "Not found"));
  }

  @SuppressWarnings("unchecked")
  @Transactional
  public Map<String, Object> importMetadata(String actor, Map<String, Object> body) {
    fields(body, Set.of("format", "items", "csv", "dryRun"));
    if (!(body.get("dryRun") instanceof Boolean dryRun))
      throw error(400, "Specify dryRun explicitly");
    String format = plain(body, "format", 10, true);
    List<Map<String, Object>> entries = new ArrayList<>();
    if (format.equals("JSON")) {
      if (!(body.get("items") instanceof List<?> rows)) throw error(400, "Provide metadata items");
      for (Object row : rows) {
        if (!(row instanceof Map<?, ?>)) throw error(400, "Invalid metadata item");
        entries.add((Map<String, Object>) row);
      }
    } else if (format.equals("CSV")) {
      String csv = text(body, "csv", 400000);
      var rows = csv(csv);
      boolean premiumColumn =
          !rows.isEmpty()
              && rows.getFirst()
                  .equals(
                      List.of("title", "url", "topic", "difficulty", "minutes", "externalPremium"));
      if (rows.isEmpty()
          || !(premiumColumn
              || rows.getFirst().equals(List.of("title", "url", "topic", "difficulty", "minutes"))))
        throw error(
            400,
            "CSV header must be title,url,topic,difficulty,minutes with optional externalPremium");
      for (var row : rows.subList(1, rows.size())) {
        if (row.size() != (premiumColumn ? 6 : 5))
          throw error(400, "Every CSV row must match the declared header");
        try {
          var imported =
              new LinkedHashMap<String, Object>(
                  Map.of(
                      "title",
                      row.get(0),
                      "url",
                      row.get(1),
                      "topic",
                      row.get(2),
                      "difficulty",
                      row.get(3),
                      "minutes",
                      Integer.parseInt(row.get(4))));
          if (premiumColumn) {
            if (!Set.of("true", "false").contains(row.get(5)))
              throw error(400, "CSV externalPremium must be true or false");
            imported.put("externalPremium", Boolean.parseBoolean(row.get(5)));
          }
          entries.add(imported);
        } catch (NumberFormatException invalid) {
          throw error(400, "CSV minutes must be an integer");
        }
      }
    } else throw error(400, "Choose JSON or CSV");
    if (entries.isEmpty() || entries.size() > 500)
      throw error(400, "Import 1 to 500 metadata records");
    var validated = new LinkedHashMap<String, Map<String, Object>>();
    for (var entry : entries) {
      fields(entry, Set.of("title", "url", "topic", "difficulty", "minutes", "externalPremium"));
      var input = new LinkedHashMap<>(entry);
      input.put("source", "LEETCODE");
      var value = problemInput(input);
      String path = URI.create(value.get("url").toString()).getPath();
      String externalSlug = path.substring(10, path.length() - 1);
      String id = "leetcode-" + externalSlug;
      if (id.length() > 100)
        id =
            "leetcode-"
                + externalSlug.substring(0, 70)
                + "-"
                + Db.hash(externalSlug).substring(0, 20);
      slug(id);
      if (validated.containsKey(id) && !validated.get(id).equals(value))
        throw error(400, "Conflicting duplicate URL in the same import");
      validated.put(id, value);
    }
    int created = 0, updated = 0, unchanged = 0;
    var outcomes = new ArrayList<Map<String, Object>>();
    db.one("select id from products where id='company-pass' for update");
    for (var entry : validated.entrySet()) {
      String canonical = canonicalProblem(entry.getValue());
      String id = canonical == null ? entry.getKey() : canonical;
      var rows = db.rows("select id from library_problems where id=? for update", id);
      String action;
      int version = 1;
      if (rows.isEmpty()) {
        action = "CREATED";
        created++;
        if (!dryRun)
          db.update(
              "insert into library_problems(id,publication,created_at) values(?,'DRAFT',?)",
              id,
              timestamp());
      } else {
        var old = adminProblem(id);
        if (canonical == null)
          throw error(
              409,
              "Generated metadata ID already belongs to another source URL; use the existing"
                  + " record's explicit editor instead of replacing its identity");
        if (!"LEETCODE".equals(old.get("source")))
          throw error(409, "Imported ID conflicts with original content");
        version = ((Number) old.get("version")).intValue() + 1;
        boolean same =
            entry.getValue().entrySet().stream()
                .allMatch(v -> Objects.equals(old.get(v.getKey()), v.getValue()));
        action = same ? "UNCHANGED" : "UPDATED";
        if (same) unchanged++;
        else updated++;
      }
      if (!dryRun && !action.equals("UNCHANGED")) {
        insertProblem(id, version, entry.getValue());
        db.update(
            "update library_problems set publication='DRAFT' where id=? and"
                + " publication<>'PUBLISHED'",
            id);
      }
      outcomes.add(Map.of("id", id, "title", entry.getValue().get("title"), "action", action));
    }
    if (!dryRun)
      content.audit(
          actor,
          subject.name() + "_METADATA_IMPORT",
          subject.name().toLowerCase(java.util.Locale.ROOT) + "-library",
          "Imported "
              + created
              + " new, "
              + updated
              + " updated and "
              + unchanged
              + " unchanged metadata records; no network fetch");
    return Map.of(
        "dryRun",
        dryRun,
        "created",
        created,
        "updated",
        updated,
        "unchanged",
        unchanged,
        "items",
        outcomes);
  }

  static List<List<String>> csv(String text) {
    var rows = new ArrayList<List<String>>();
    var row = new ArrayList<String>();
    var cell = new StringBuilder();
    boolean quoted = false, closed = false;
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if (quoted) {
        if (c == '"') {
          if (i + 1 < text.length() && text.charAt(i + 1) == '"') {
            cell.append('"');
            i++;
          } else {
            quoted = false;
            closed = true;
          }
        } else cell.append(c);
      } else if (c == '"' && cell.isEmpty() && !closed) quoted = true;
      else if (c == ',' || c == '\n' || c == '\r') {
        row.add(cell.toString());
        cell.setLength(0);
        closed = false;
        if (c != ',') {
          if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
          if (!row.equals(List.of(""))) rows.add(List.copyOf(row));
          row.clear();
        }
      } else {
        if (closed || c == '"') throw error(400, "Malformed quoted CSV field");
        cell.append(c);
      }
      if (rows.size() > 501 || cell.length() > 2000)
        throw error(400, "CSV exceeds metadata bounds");
    }
    if (quoted) throw error(400, "Unclosed CSV quote");
    if (!cell.isEmpty() || !row.isEmpty()) {
      row.add(cell.toString());
      rows.add(List.copyOf(row));
    }
    return rows;
  }

  @Transactional
  public void seed() {
    var originals =
        db.rows(
            "select v.content_id,v.title,v.topic,v.difficulty,v.minutes from content_items i join"
                + " content_versions v on v.content_id=i.id and v.version=i.current_version where"
                + " i.publication='PUBLISHED' and v.kind=? order by i.sort_order,i.id",
            subject.name());
    for (var row : originals) {
      String id = row.get("contentId").toString();
      if (db.count("select count(*) from library_problems where id=?", id) > 0) continue;
      db.update(
          "insert into library_problems(id,publication,created_at) values(?,'DRAFT',?)",
          id,
          Db.now());
      var value = new LinkedHashMap<>(row);
      value.put("source", "ORIGINAL");
      value.put("url", null);
      insertProblem(id, 1, value, Db.now());
      db.update(
          "update library_problems set live_version=1,publication='PUBLISHED' where id=?", id);
    }
    var ids = originals.stream().map(r -> r.get("contentId").toString()).toList();
    if (ids.isEmpty()) return;
    seedFolder(
        subject.topSlug(),
        subject.topTitle(),
        "An original project curriculum. Counts reflect the published exercises; this is not a"
            + " copied interview sheet.",
        null,
        "FREE",
        false,
        ids);
    seedFolder(
        subject.foundationSlug(),
        subject.foundationTitle(),
        subject.foundationSummary(),
        null,
        "FREE",
        false,
        ids.subList(0, Math.min(subject.foundationCount(), ids.size())));
    seedFolder(
        subject.companySlug(),
        subject.companyTitle(),
        "Illustrative curriculum for a fictional company, not reported hiring questions or an"
            + " employer endorsement.",
        "Northstar Engineering",
        "COMPANY_PASS",
        true,
        ids.subList(0, Math.min(3, ids.size())));
  }

  private void seedFolder(
      String slug,
      String title,
      String summary,
      String company,
      String access,
      boolean illustrative,
      List<String> ids) {
    if (db.count("select count(*) from library_folders where slug=?", slug) > 0) return;
    db.update(
        "insert into library_folders(slug,publication,created_at) values(?,'DRAFT',?)",
        slug,
        Db.now());
    Map<String, Object> value = new LinkedHashMap<>();
    value.put("title", title);
    value.put("summary", summary);
    value.put("company", company);
    value.put("access", access);
    value.put("illustrative", illustrative);
    value.put(
        "sections",
        List.of(Map.of("id", "practice", "title", "Practice sequence", "problemIds", ids)));
    insertFolder(slug, 1, value, Db.now());
    db.update(
        "update library_folders set live_version=1,publication='PUBLISHED' where slug=?", slug);
  }

  /**
   * Only the compile-time subject enum chooses SQL identifiers; every learner value stays bound.
   */
  private static final class LibraryDb {
    private final Db db;
    private final LibrarySubject subject;

    LibraryDb(Db db, LibrarySubject subject) {
      this.db = db;
      this.subject = subject;
    }

    private String sql(String template) {
      return template.replace("library_", subject.tablePrefix());
    }

    List<Map<String, Object>> rows(String sql, Object... args) {
      return db.rows(sql(sql), args);
    }

    Map<String, Object> one(String sql, Object... args) {
      return db.one(sql(sql), args);
    }

    int count(String sql, Object... args) {
      return db.count(sql(sql), args);
    }

    int update(String sql, Object... args) {
      return db.update(sql(sql), args);
    }
  }
}
