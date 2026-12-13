package com.quavik;

import static com.quavik.Db.*;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ContentService {
  private static final List<String> SCENARIO_FIELDS =
      List.of("ticket", "overview", "symptom", "baselineFailure", "referenceGuarantee");
  final Db db;
  private final PaymentAccessService paymentAccess;

  public ContentService(Db db, PaymentAccessService paymentAccess) {
    this.db = db;
    this.paymentAccess = paymentAccess;
  }

  public boolean pack(Authentication auth) {
    if (auth == null || auth.getName().equals("anonymousUser")) return false;
    if (auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN")))
      return true;
    return paymentAccess.active(auth.getName(), "incident-pack");
  }

  public boolean productAccess(String owner, String product) {
    return paymentAccess.active(owner, product);
  }

  public Map<String, Object> raw(String id) {
    Map<String, Object> row =
        db.one(
            "select v.*,i.publication,i.sort_order,i.current_version from content_items i join"
                + " content_versions v on v.content_id=i.id and v.version=(select"
                + " max(latest.version) from content_versions latest where latest.content_id=i.id)"
                + " where i.id=?",
            id);
    Map<String, Object> value = db.parse(row.get("payload").toString());
    boolean published = "PUBLISHED".equals(row.get("publication"));
    boolean pending =
        published
            && ((Number) row.get("version")).intValue()
                != ((Number) row.get("currentVersion")).intValue();
    value.put("publication", pending ? "DRAFT" : row.get("publication"));
    value.put("sortOrder", row.get("sortOrder"));
    value.put("liveVersion", published ? row.get("currentVersion") : null);
    value.put("hasUnpublishedChanges", pending);
    return value;
  }

  public Map<String, Object> publishedRaw(String id) {
    var row =
        db.one(
            "select v.payload,i.publication,i.sort_order from content_items i join content_versions"
                + " v on v.content_id=i.id and v.version=i.current_version where i.id=?",
            id);
    var value = db.parse(row.get("payload").toString());
    value.put("publication", row.get("publication"));
    value.put("sortOrder", row.get("sortOrder"));
    return value;
  }

  public Map<String, Object> rawVersion(String id, int version) {
    return db.parse(
        db.one("select payload from content_versions where content_id=? and version=?", id, version)
            .get("payload")
            .toString());
  }

  public Map<String, Object> allowed(String id, Authentication auth) {
    boolean admin =
        auth != null
            && auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
    Map<String, Object> value = admin ? raw(id) : publishedRaw(id);
    if (!value.get("publication").equals("PUBLISHED") && !admin) throw error(404, "Not found");
    if (value.get("access").equals("PACK") && !pack(auth))
      throw error(403, "This content requires the one-time pack entitlement.");
    return value;
  }

  @SuppressWarnings("unchecked")
  public Map<String, Object> detail(String id, Authentication auth) {
    Map<String, Object> raw = allowed(id, auth);
    Map<String, Object> result = new LinkedHashMap<>();
    for (String key :
        List.of(
            "id",
            "version",
            "kind",
            "title",
            "topic",
            "difficulty",
            "minutes",
            "access",
            "summary",
            "body",
            "prerequisites",
            "starterCode",
            "examples",
            "schema",
            "rubric",
            "questions",
            "followUp",
            "evidence",
            "allowedFiles",
            "steps",
            "repositoryInstructions",
            "setupRequirements",
            "learningObjectives",
            "acceptanceCriteria",
            "downloadAvailable",
            "permittedFiles",
            "resources",
            "constraints",
            "methodSignature",
            "ordering",
            "duplicateSemantics",
            "schemaDescription",
            "seedRows")) if (raw.containsKey(key)) result.put(key, raw.get(key));
    if ("INCIDENT".equals(raw.get("kind")))
      for (String field : SCENARIO_FIELDS)
        if (raw.get(field) instanceof String text) result.put(field, text);
    if (raw.get("checks") instanceof List<?> list) {
      result.put(
          "checks",
          list.stream()
              .map(
                  check -> {
                    Map<String, Object> safe = new LinkedHashMap<>((Map<String, Object>) check);
                    safe.remove("answer");
                    safe.remove("explanation");
                    return safe;
                  })
              .toList());
    }
    result.put("hintCount", raw.get("hints") instanceof List<?> l ? l.size() : 0);
    if (auth != null && !auth.getName().equals("anonymousUser")) {
      var p =
          db.rows(
              "select status,content_version,updated_at from progress where account_id=? and"
                  + " content_id=?",
              auth.getName(),
              id);
      result.put("progress", p.isEmpty() ? null : p.getFirst());
    }
    return result;
  }

  public Map<String, Object> listing(Map<String, Object> raw, Authentication auth) {
    return listing(raw, !raw.get("access").equals("PACK") || pack(auth));
  }

  public Map<String, Object> listing(Map<String, Object> raw, boolean packAccess) {
    Map<String, Object> safe = new LinkedHashMap<>();
    for (String k :
        List.of(
            "id",
            "version",
            "kind",
            "title",
            "topic",
            "difficulty",
            "minutes",
            "access",
            "summary",
            "prerequisites")) safe.put(k, raw.get(k));
    safe.put("locked", raw.get("access").equals("PACK") && !packAccess);
    return safe;
  }

  public List<String> validate(Map<String, Object> item) {
    List<String> errors = new ArrayList<>();
    for (String field :
        List.of("id", "kind", "title", "topic", "difficulty", "summary", "body", "access"))
      if (item.get(field) == null || item.get(field).toString().isBlank())
        errors.add(field + " is required");
    if (!Objects.toString(item.get("id"), "").matches("[a-z0-9][a-z0-9-]{1,99}"))
      errors.add("id must be a stable lowercase slug");
    if (!Set.of("DSA", "SQL", "LESSON", "DESIGN", "INCIDENT")
        .contains(Objects.toString(item.get("kind"), ""))) errors.add("invalid kind");
    if (!Set.of("FREE", "PACK").contains(Objects.toString(item.get("access"), "")))
      errors.add("invalid access");
    if (!Set.of("Easy", "Medium", "Hard").contains(Objects.toString(item.get("difficulty"), "")))
      errors.add("difficulty must be Easy, Medium or Hard");
    for (var limit :
        Map.of("title", 180, "topic", 80, "summary", 5000, "body", 100000).entrySet()) {
      if (!(item.get(limit.getKey()) instanceof String text) || text.length() > limit.getValue())
        errors.add(
            limit.getKey() + " must be text with at most " + limit.getValue() + " characters");
    }
    if (!(item.get("minutes") instanceof Number n)
        || n.doubleValue() != n.intValue()
        || n.intValue() < 1
        || n.intValue() > 1440) errors.add("minutes must be 1..1440");
    if (!(item.get("version") instanceof Number n)
        || n.doubleValue() != n.intValue()
        || n.intValue() < 1) errors.add("version must be positive");
    if (item.containsKey("prerequisites")) {
      if (!(item.get("prerequisites") instanceof List<?> list) || list.size() > 100)
        errors.add("prerequisites must contain at most 100 stable IDs");
      else {
        Set<String> seen = new HashSet<>();
        for (Object value : list)
          if (!(value instanceof String id)
              || !id.matches("[a-z0-9][a-z0-9-]{1,99}")
              || !seen.add(id)
              || id.equals(item.get("id")))
            errors.add("prerequisites must be unique stable IDs and cannot include this item");
      }
    }
    if (item.containsKey("checks")) {
      if (!(item.get("checks") instanceof List<?> checks) || checks.size() > 30)
        errors.add("checks must be an array of at most 30 questions");
      else
        for (Object value : checks) {
          if (!(value instanceof Map<?, ?> check)
              || !(check.get("question") instanceof String question)
              || question.isBlank()
              || !(check.get("options") instanceof List<?> options)
              || options.size() < 2
              || options.size() > 8
              || options.stream()
                  .anyMatch(
                      option ->
                          !(option instanceof String text)
                              || text.isBlank()
                              || text.length() > 2000)
              || !(check.get("answer") instanceof Number answer)
              || answer.doubleValue() != answer.intValue()
              || answer.intValue() < 0
              || answer.intValue() >= options.size()
              || !(check.get("explanation") instanceof String explanation)
              || explanation.isBlank())
            errors.add(
                "Each knowledge check needs a question, 2..8 text options, a valid answer index and"
                    + " an explanation");
        }
    }
    for (String field : List.of("starterCode", "referenceCode", "solution", "followUp", "schema"))
      if (item.containsKey(field)
          && (!(item.get(field) instanceof String text) || text.length() > 100000))
        errors.add(field + " must be text with at most 100000 characters");
    for (String field : SCENARIO_FIELDS)
      if (item.containsKey(field)
          && (!(item.get(field) instanceof String text) || text.length() > 20000))
        errors.add(field + " must be text with at most 20000 characters");
    if (Set.of("DSA", "SQL").contains(item.get("kind"))
        && (Objects.toString(item.get("solution"), "").isBlank()
            || Objects.toString(item.get("starterCode"), "").isBlank()))
      errors.add("coding content needs starterCode and reviewed solution");
    return errors;
  }

  @Transactional
  public void insert(Map<String, Object> item, String publication, int sort) {
    var errors = validate(item);
    if (!errors.isEmpty()) throw error(400, String.join("; ", errors));
    String id = item.get("id").toString();
    int v = ((Number) item.get("version")).intValue();
    if (db.count("select count(*) from content_items where id=?", id) == 0)
      db.update(
          "insert into content_items(id,current_version,publication,sort_order,created_at)"
              + " values(?,?,?,?,?)",
          id,
          v,
          publication,
          sort,
          now());
    if (db.count("select count(*) from content_versions where content_id=? and version=?", id, v)
        > 0) return;
    db.update(
        "insert into"
            + " content_versions(content_id,version,kind,title,topic,difficulty,minutes,access,summary,body,payload,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        v,
        item.get("kind"),
        item.get("title"),
        item.get("topic"),
        item.get("difficulty"),
        item.get("minutes"),
        item.get("access"),
        item.get("summary"),
        item.get("body"),
        db.stringify(item),
        now());
    boolean preserveLiveDraft =
        publication.equals("DRAFT")
            && db.one("select publication from content_items where id=?", id)
                .get("publication")
                .equals("PUBLISHED");
    if (!preserveLiveDraft)
      db.update(
          "update content_items set current_version=?,publication=?,sort_order=? where id=?",
          v,
          publication,
          sort,
          id);
  }

  public void event(String user, String type, String content) {
    db.update(
        "insert into product_events(id,account_id,event_type,content_id,created_at)"
            + " values(?,?,?,?,?)",
        id(),
        user,
        type,
        content,
        now());
  }

  public void audit(String user, String action, String content, String details) {
    db.update(
        "insert into audit_events(id,actor_id,action,content_id,details,created_at)"
            + " values(?,?,?,?,?,?)",
        id(),
        user,
        action,
        content,
        details,
        now());
  }
}
