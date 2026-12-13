package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.nio.file.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin")
public class AdminController {
  private final Db db;
  private final ContentService content;
  private final Bootstrap bootstrap;
  private final ArtifactStorage artifacts;
  private final AppProperties props;

  public AdminController(
      Db db,
      ContentService content,
      Bootstrap bootstrap,
      ArtifactStorage artifacts,
      AppProperties props) {
    this.db = db;
    this.content = content;
    this.bootstrap = bootstrap;
    this.artifacts = artifacts;
    this.props = props;
  }

  @GetMapping("/content")
  List<Map<String, Object>> list() {
    return db.rows("select id from content_items order by sort_order,id").stream()
        .map(r -> authored(r.get("id").toString()))
        .toList();
  }

  @GetMapping("/content/{id}")
  Map<String, Object> preview(@PathVariable String id) {
    return authored(id);
  }

  private Map<String, Object> evaluator(String kind, String id, int version) {
    try {
      Path root =
          Path.of(props.contentPath())
              .toAbsolutePath()
              .normalize()
              .getParent()
              .resolve("evaluators")
              .resolve(kind)
              .normalize();
      Path file = root.resolve(id + ".json").normalize();
      if (!file.startsWith(root) || !Files.isRegularFile(file)) return Map.of();
      var manifest = db.parse(Files.readString(file));
      if (!id.equals(manifest.get("contentId"))
          || !(manifest.get("version") instanceof Number n)
          || n.intValue() != version) return Map.of();
      return manifest;
    } catch (java.io.IOException unavailable) {
      return Map.of();
    }
  }

  private Map<String, Object> authored(String id) {
    var item = new LinkedHashMap<>(content.raw(id));
    String kind = Objects.toString(item.get("kind"), "");
    if (kind.equals("DSA") && !item.containsKey("evaluationCases")) {
      var manifest = evaluator("dsa", id, ((Number) item.get("version")).intValue());
      if (manifest.get("cases") instanceof List<?> cases) item.put("evaluationCases", cases);
    }
    if (kind.equals("SQL") && !item.containsKey("sqlEvaluatorCases")) {
      var manifest = evaluator("sql", id, ((Number) item.get("version")).intValue());
      if (manifest.get("cases") instanceof List<?> cases) item.put("sqlEvaluatorCases", cases);
      if (manifest.get("columns") instanceof List<?> columns) item.put("resultColumns", columns);
    }
    return item;
  }

  @GetMapping("/content-export")
  Map<String, Object> export() {
    var items = list();
    for (var item : items)
      for (String key :
          List.of(
              "publication",
              "sortOrder",
              "liveVersion",
              "currentVersion",
              "createdAt",
              "baseVersion")) item.remove(key);
    Map<String, Object> dsa = new LinkedHashMap<>(), sql = new LinkedHashMap<>();
    for (var item : items) {
      String id = item.get("id").toString();
      int version = ((Number) item.get("version")).intValue();
      if (item.get("kind").equals("DSA") && item.get("evaluationCases") instanceof List<?> cases)
        dsa.put(id, Map.of("contentId", id, "version", version, "cases", cases));
      if (item.get("kind").equals("SQL")) {
        var manifest = new LinkedHashMap<>(evaluator("sql", id, version));
        manifest.put("contentId", id);
        manifest.put("version", version);
        if (item.get("sqlEvaluatorCases") instanceof List<?> cases) manifest.put("cases", cases);
        if (item.get("resultColumns") instanceof List<?> columns) manifest.put("columns", columns);
        sql.put(id, manifest);
      }
    }
    var track = db.one("select * from tracks order by id limit 1");
    var sections =
        db.rows(
            "select id,title,description from track_sections where track_id=? order by"
                + " sort_order,id",
            track.get("id"));
    for (var section : sections)
      section.put(
          "items",
          db
              .rows(
                  "select content_id from track_entries where section_id=? order by sort_order",
                  section.get("id"))
              .stream()
              .map(row -> row.get("contentId"))
              .toList());
    return Map.of(
        "catalogue",
        Map.of("version", 1, "items", items),
        "roadmap",
        Map.of(
            "id",
            track.get("id"),
            "title",
            track.get("title"),
            "summary",
            track.get("description"),
            "sections",
            sections),
        "evaluators",
        Map.of("dsa", dsa, "sql", sql));
  }

  @PostMapping("/content")
  @Transactional
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> body) {
    String id = required(body, "id", 100);
    if (db.count("select count(*) from content_items where id=?", id) > 0)
      throw error(409, "A content item with this ID exists");
    Map<String, Object> item = new LinkedHashMap<>(body);
    item.put("version", 1);
    content.insert(item, "DRAFT", 1000);
    content.audit(user(auth), "CREATE_DRAFT", id, "Created version 1");
    return content.raw(id);
  }

  @PutMapping("/content/{id}")
  @Transactional
  Map<String, Object> edit(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    db.one("select id from content_items where id=? for update", id);
    var old = content.raw(id);
    if (body.containsKey("baseVersion")
        && (!(body.get("baseVersion") instanceof Number base)
            || base.doubleValue() != base.intValue()
            || base.intValue() != ((Number) old.get("version")).intValue()))
      throw error(
          409, "This item changed in another editor. Reload its latest version before saving.");
    Map<String, Object> item = new LinkedHashMap<>(body);
    item.remove("baseVersion");
    item.put("id", id);
    int version = ((Number) old.get("version")).intValue() + 1;
    item.put("version", version);
    content.insert(
        item,
        "DRAFT",
        body.get("sortOrder") instanceof Number n
            ? n.intValue()
            : ((Number) old.get("sortOrder")).intValue());
    content.audit(user(auth), "EDIT_DRAFT", id, "Created immutable version " + version);
    return content.raw(id);
  }

  @GetMapping("/content/{id}/versions")
  List<Map<String, Object>> versions(@PathVariable String id) {
    content.raw(id);
    return db.rows(
        "select version,title,kind,access,created_at from content_versions where content_id=? order"
            + " by version desc",
        id);
  }

  @GetMapping("/content/{id}/versions/{version}")
  Map<String, Object> version(@PathVariable String id, @PathVariable int version) {
    return content.rawVersion(id, version);
  }

  @PostMapping("/content/{id}/duplicate")
  @Transactional
  Map<String, Object> duplicate(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    String nextId = required(body, "id", 100);
    if (db.count("select count(*) from content_items where id=?", nextId) > 0)
      throw error(409, "Choose a new unused content ID");
    Map<String, Object> item = new LinkedHashMap<>(authored(id));
    for (String key :
        List.of("publication", "sortOrder", "liveVersion", "currentVersion", "createdAt"))
      item.remove(key);
    item.put("id", nextId);
    item.put("version", 1);
    item.put("title", required(body, "title", 180));
    item.put("referenceValidated", false);
    content.insert(item, "DRAFT", 1000);
    content.audit(user(auth), "DUPLICATE_DRAFT", nextId, "Duplicated authored content from " + id);
    return content.raw(nextId);
  }

  @PostMapping("/content/{id}/validate")
  Map<String, Object> validate(@PathVariable String id) {
    var raw = content.raw(id);
    List<String> errors = publicationErrors(raw);
    return Map.of(
        "valid",
        errors.isEmpty(),
        "errors",
        errors,
        "scope",
        "Structural validation. Coding content must also pass the version-controlled reference"
            + " regression command before publication.");
  }

  private List<String> publicationErrors(Map<String, Object> raw) {
    List<String> errors = content.validate(raw);
    String kind = raw.get("kind").toString();
    if (Set.of("DSA", "SQL").contains(kind)) {
      if (Objects.toString(raw.get("referenceCode"), "").isBlank())
        errors.add("A compiled referenceCode is required");
      if (!(raw.get("examples") instanceof List<?> e) || e.isEmpty())
        errors.add("Representative examples are required");
      if (!Boolean.TRUE.equals(raw.get("referenceValidated")))
        errors.add(
            "Run the offline reference validator and set referenceValidated only after its checks"
                + " pass");
    }
    if (kind.equals("INCIDENT")) {
      if (!(raw.get("hints") instanceof List<?> hints) || hints.size() < 3)
        errors.add("Incident needs three progressive hints");
      if (!(raw.get("steps") instanceof List<?> steps) || steps.size() != 9)
        errors.add("Incident needs the nine authored investigation steps");
      for (String field : List.of("allowedFiles", "rubric", "questions", "evidence"))
        if (!(raw.get(field) instanceof List<?> values) || values.isEmpty())
          errors.add("Incident needs authored " + field);
      for (String field : List.of("followUp", "solution"))
        if (Objects.toString(raw.get(field), "").isBlank())
          errors.add("Incident needs a reviewed " + field);
      for (String variant : List.of("starter", "reference"))
        try {
          artifacts.labBundle(
              raw.get("id").toString(), variant, ((Number) raw.get("version")).intValue());
        } catch (org.springframework.web.server.ResponseStatusException unavailable) {
          errors.add(
              "Incident "
                  + variant
                  + " bundle must exist with a manifest matching content version "
                  + raw.get("version"));
        }
    }
    if (raw.get("prerequisites") instanceof List<?> pre)
      for (Object p : pre)
        if (db.count("select count(*) from content_items where id=?", p.toString()) == 0)
          errors.add("Unknown prerequisite " + p);
    return errors;
  }

  @PostMapping("/content/{id}/publish")
  @Transactional
  Map<String, Object> publish(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> body) {
    db.one("select id from content_items where id=? for update", id);
    var raw = content.raw(id);
    checkPublicationVersion(raw, body);
    var errors = publicationErrors(raw);
    if (!errors.isEmpty()) throw error(400, String.join("; ", errors));
    db.update(
        "update content_items set current_version=?,publication='PUBLISHED' where id=?",
        raw.get("version"),
        id);
    content.audit(user(auth), "PUBLISH", id, "Published version " + raw.get("version"));
    return content.raw(id);
  }

  @PostMapping("/content/{id}/archive")
  @Transactional
  Map<String, Object> archive(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> body) {
    db.one("select id from content_items where id=? for update", id);
    checkPublicationVersion(content.raw(id), body);
    db.update("update content_items set publication='ARCHIVED' where id=?", id);
    content.audit(user(auth), "ARCHIVE", id, "Removed from published catalogue");
    return content.raw(id);
  }

  private void checkPublicationVersion(Map<String, Object> current, Map<String, Object> request) {
    if (request != null
        && request.containsKey("baseVersion")
        && (!(request.get("baseVersion") instanceof Number n)
            || n.doubleValue() != n.intValue()
            || n.intValue() != ((Number) current.get("version")).intValue()))
      throw error(
          409, "The saved draft changed. Review the latest version before publication or archive.");
  }

  @PostMapping("/content/{id}/reorder")
  Map<String, Object> reorder(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    content.raw(id);
    if (!(body.get("sortOrder") instanceof Number n) || n.intValue() < 0 || n.intValue() > 100000)
      throw error(400, "Invalid sort order");
    db.update("update content_items set sort_order=? where id=?", n.intValue(), id);
    content.audit(user(auth), "REORDER", id, "Sort order " + n);
    return content.raw(id);
  }

  @PostMapping("/import")
  Map<String, Object> importContent(Authentication auth) throws Exception {
    var result = bootstrap.importContent();
    content.audit(
        user(auth),
        "IMPORT",
        null,
        "Idempotent import from configured version-controlled catalogue");
    return result;
  }

  @GetMapping("/audit")
  List<Map<String, Object>> audit() {
    return db.rows(
        "select id,actor_id,action,content_id,details,created_at from audit_events order by"
            + " created_at desc limit 200");
  }

  @GetMapping("/pack")
  Map<String, Object> pack() {
    return Map.of(
        "product",
        db.one("select id,title,price_minor,currency from products where id='incident-pack'"),
        "items",
        db.rows(
            "select i.id,i.current_version,i.publication,v.title,v.access from content_items i join"
                + " content_versions v on v.content_id=i.id and v.version=i.current_version where"
                + " v.kind='INCIDENT' order by i.sort_order"),
        "pricingConfiguration",
        "Edit the live product title, price and currency in the publishing studio. Existing orders"
            + " preserve their original checkout price and currency.");
  }

  @PutMapping("/pack")
  @Transactional
  Map<String, Object> managePack(Authentication auth, @RequestBody Map<String, Object> body) {
    if (!(body.get("contentIds") instanceof List<?> ids) || ids.size() > 100)
      throw error(400, "Provide the stable incident IDs to include");
    Set<String> selected = new HashSet<>();
    for (Object id : ids) {
      var raw = content.raw(id.toString());
      if (!raw.get("kind").equals("INCIDENT") || id.equals("the-last-seat"))
        throw error(
            400, "Only the remaining incident packs can be paid; the first incident stays free");
      selected.add(id.toString());
    }
    List<String> changed = new ArrayList<>();
    for (var row :
        db.rows(
            "select i.id from content_items i join content_versions v on v.content_id=i.id and"
                + " v.version=i.current_version where v.kind='INCIDENT'")) {
      String id = row.get("id").toString();
      var item = new LinkedHashMap<>(content.raw(id));
      String access = selected.contains(id) ? "PACK" : "FREE";
      if (!item.get("access").equals(access)) {
        item.put("access", access);
        item.put("version", ((Number) item.get("version")).intValue() + 1);
        content.insert(item, "DRAFT", ((Number) item.get("sortOrder")).intValue());
        changed.add(id);
      }
    }
    content.audit(
        user(auth),
        "UPDATE_PACK",
        null,
        "Created access-change drafts for " + changed.size() + " incidents");
    return Map.of(
        "draftContentIds",
        changed,
        "message",
        "Access changes created immutable drafts. Preview, validate and publish each changed"
            + " incident explicitly.");
  }

  @GetMapping("/analytics")
  Map<String, Object> analytics() {
    return Map.of(
        "learners",
        db.count(
            "select count(*) from accounts where role='LEARNER' and email not like"
                + " '%@quavik.local'"),
        "events",
        db.rows(
            "select e.event_type,count(*) as count from product_events e join accounts a on"
                + " a.id=e.account_id where a.email not like '%@quavik.local' group by"
                + " e.event_type"),
        "publishedContent",
        db.count("select count(*) from content_items where publication='PUBLISHED'"),
        "privacy",
        "Only coarse product events are collected. No raw code, personal notes, emails or test"
            + " output are included. Seed development accounts are excluded.");
  }
}
