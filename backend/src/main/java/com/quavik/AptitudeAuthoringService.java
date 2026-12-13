package com.quavik;

import static com.quavik.Db.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Versioned authored questions; answer keys are never included in learner catalogue responses. */
@Service
@Order(10)
public class AptitudeAuthoringService implements CommandLineRunner {
  @Autowired private ObjectProvider<AptitudePracticeService> practice;
  private final Db db;
  private final AppProperties props;
  private final ContentService content;

  public AptitudeAuthoringService(Db db, AppProperties props, ContentService content) {
    this.db = db;
    this.props = props;
    this.content = content;
  }

  @Override
  @Transactional
  @SuppressWarnings("unchecked")
  public void run(String... args) throws Exception {
    var path = Path.of(props.contentPath()).toAbsolutePath().resolveSibling("aptitude.json");
    var bank = db.parse(Files.readString(path));
    if (!(bank.get("items") instanceof List<?> items) || items.isEmpty())
      throw new IllegalStateException("Original aptitude bank is missing");
    Set<String> seen = new HashSet<>();
    int order = 0;
    for (Object entry : items) {
      if (!(entry instanceof Map<?, ?> raw))
        throw new IllegalStateException("Invalid aptitude item");
      var item = new LinkedHashMap<>((Map<String, Object>) raw);
      String id = required(item, "id", 100);
      if (!seen.add(id)) throw new IllegalStateException("Duplicate aptitude ID");
      var errors = validation(item, false);
      if (!errors.isEmpty())
        throw new IllegalStateException("Invalid aptitude seed: " + String.join("; ", errors));
      // Existing administrator versions, publications and archives always win over seed files.
      if (db.count("select count(*) from aptitude_questions where id=?", id) == 0) {
        int version = integer(item.get("version"), 1, 100000, "version");
        item.put("reviewed", true);
        db.update(
            "insert into aptitude_questions(id,publication,sort_order,created_at)"
                + " values(?,'DRAFT',?,?)",
            id,
            order,
            now());
        insertVersion(id, version, item);
        db.update(
            "update aptitude_questions set live_version=?,publication='PUBLISHED' where id=?",
            version,
            id);
      }
      order++;
    }
  }

  public List<Map<String, Object>> list() {
    return db.rows("select id from aptitude_questions order by sort_order,id").stream()
        .map(row -> raw(row.get("id").toString()))
        .toList();
  }

  public Map<String, Object> raw(String id) {
    var head =
        db.one(
            "select id,live_version,publication,sort_order from aptitude_questions where id=?", id);
    int version =
        ((Number)
                db.one(
                        "select max(version) as version from aptitude_question_versions where"
                            + " question_id=?",
                        id)
                    .get("version"))
            .intValue();
    var value = version(id, version);
    boolean pending =
        head.get("liveVersion") != null && ((Number) head.get("liveVersion")).intValue() != version;
    value.put(
        "publication",
        pending && head.get("publication").equals("PUBLISHED") ? "DRAFT" : head.get("publication"));
    value.put("liveVersion", head.get("liveVersion"));
    value.put("hasUnpublishedChanges", pending);
    value.put("sortOrder", head.get("sortOrder"));
    return value;
  }

  private Map<String, Object> version(String id, int version) {
    var value =
        new LinkedHashMap<>(
            db.one(
                "select question_id as"
                    + " id,version,title,section,topic,difficulty,minutes,prompt,answer_index as"
                    + " answer,explanation,reviewed from aptitude_question_versions where"
                    + " question_id=? and version=?",
                id,
                version));
    value.put(
        "options",
        db
            .rows(
                "select option_text from aptitude_question_options where question_id=? and"
                    + " version=? order by position",
                id,
                version)
            .stream()
            .map(row -> row.get("optionText"))
            .toList());
    return value;
  }

  public Map<String, Object> published(String id) {
    var head =
        db.one(
            "select live_version from aptitude_questions where id=? and publication='PUBLISHED' and"
                + " live_version is not null",
            id);
    return version(id, ((Number) head.get("liveVersion")).intValue());
  }

  public List<Map<String, Object>> published() {
    return db
        .rows(
            "select id from aptitude_questions where publication='PUBLISHED' order by"
                + " sort_order,id")
        .stream()
        .map(row -> published(row.get("id").toString()))
        .toList();
  }

  public Map<String, Object> safe(Map<String, Object> question) {
    var value = new LinkedHashMap<>(question);
    value.remove("answer");
    value.remove("explanation");
    value.remove("reviewed");
    return value;
  }

  @Transactional
  public Map<String, Object> create(String actor, Map<String, Object> body) {
    String id = required(body, "id", 100);
    if (db.count("select count(*) from aptitude_questions where id=?", id) != 0)
      throw error(409, "A question with this stable ID already exists");
    requireValid(body, false);
    int sort =
        body.containsKey("sortOrder")
            ? integer(body.get("sortOrder"), 0, 100000, "sortOrder")
            : 1000;
    db.update(
        "insert into aptitude_questions(id,publication,sort_order,created_at)"
            + " values(?,'DRAFT',?,?)",
        id,
        sort,
        now());
    insertVersion(id, 1, body);
    content.audit(actor, "APTITUDE_CREATE_DRAFT", id, "Created immutable version 1");
    return raw(id);
  }

  @Transactional
  public Map<String, Object> edit(String actor, String id, Map<String, Object> body) {
    lock(id);
    var old = raw(id);
    expectVersion(old, body.get("version"));
    var item = new LinkedHashMap<>(body);
    item.put("id", id);
    requireValid(item, false);
    int next = ((Number) old.get("version")).intValue() + 1;
    insertVersion(id, next, item);
    if (body.containsKey("sortOrder"))
      db.update(
          "update aptitude_questions set sort_order=? where id=?",
          integer(body.get("sortOrder"), 0, 100000, "sortOrder"),
          id);
    content.audit(actor, "APTITUDE_EDIT_DRAFT", id, "Created immutable version " + next);
    return raw(id);
  }

  public Map<String, Object> validate(String id) {
    var errors = validation(raw(id), true);
    return Map.of(
        "valid",
        errors.isEmpty(),
        "errors",
        errors,
        "scope",
        "Structure and explicit author review of the answer and explanation. No automatic claim of"
            + " semantic or coding verification.");
  }

  @Transactional
  public Map<String, Object> publish(String actor, String id, Object expectedVersion) {
    lock(id);
    var item = raw(id);
    expectVersion(item, expectedVersion);
    requireValid(item, true);
    db.update(
        "update aptitude_questions set live_version=?,publication='PUBLISHED' where id=?",
        item.get("version"),
        id);
    content.audit(actor, "APTITUDE_PUBLISH", id, "Published version " + item.get("version"));
    practice.getObject().reconcilePublished();
    return raw(id);
  }

  @Transactional
  public Map<String, Object> archive(String actor, String id, Object expectedVersion) {
    lock(id);
    var item = raw(id);
    expectVersion(item, expectedVersion);
    db.update("update aptitude_questions set publication='ARCHIVED' where id=?", id);
    content.audit(
        actor,
        "APTITUDE_ARCHIVE",
        id,
        "Archived; immutable questions and previous attempt grades retained");
    return raw(id);
  }

  @Transactional
  public Map<String, Object> deleteDraft(String actor, String id, Object expectedVersion) {
    lock(id);
    var item = raw(id);
    expectVersion(item, expectedVersion);
    if (item.get("liveVersion") != null
        || db.count("select count(*) from aptitude_attempts where question_id=?", id) != 0)
      throw error(
          409,
          "Published questions or questions with attempts must be archived to preserve history");
    db.update("delete from aptitude_questions where id=?", id);
    content.audit(
        actor, "APTITUDE_DELETE_DRAFT", id, "Deleted a never-published draft without attempts");
    return Map.of("deleted", true);
  }

  private void lock(String id) {
    db.one("select id from aptitude_questions where id=? for update", id);
  }

  private void expectVersion(Map<String, Object> item, Object expected) {
    int version = integer(expected, 1, 100000, "version");
    if (((Number) item.get("version")).intValue() != version)
      throw error(
          409, "This question changed. Reload the latest draft before saving or publishing.");
  }

  private void insertVersion(String id, int version, Map<String, Object> item) {
    db.update(
        "insert into"
            + " aptitude_question_versions(question_id,version,title,section,topic,difficulty,minutes,prompt,answer_index,explanation,reviewed,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        version,
        item.get("title"),
        item.get("section"),
        item.get("topic"),
        item.get("difficulty"),
        item.get("minutes"),
        item.get("prompt"),
        item.get("answer"),
        item.get("explanation"),
        Boolean.TRUE.equals(item.get("reviewed")),
        now());
    var options = (List<?>) item.get("options");
    for (int index = 0; index < options.size(); index++)
      db.update(
          "insert into aptitude_question_options(question_id,version,position,option_text)"
              + " values(?,?,?,?)",
          id,
          version,
          index,
          options.get(index));
  }

  private void requireValid(Map<String, Object> body, boolean publication) {
    var errors = validation(body, publication);
    if (!errors.isEmpty()) throw error(400, String.join("; ", errors));
  }

  static List<String> validation(Map<String, Object> item, boolean publication) {
    List<String> errors = new ArrayList<>();
    for (var field :
        Map.of("id", 100, "title", 160, "topic", 80, "prompt", 5000, "explanation", 5000)
            .entrySet()) {
      Object value = item.get(field.getKey());
      if (!(value instanceof String s)
          || s.isBlank()
          || s.length() > field.getValue()
          || s.chars().anyMatch(c -> c < 32 && c != 9 && c != 10 && c != 13))
        errors.add(
            field.getKey()
                + " is required and must be at most "
                + field.getValue()
                + " characters without control characters");
    }
    if (!Objects.toString(item.get("id"), "").matches("[a-z][a-z0-9-]{2,99}"))
      errors.add("id must be a stable lowercase slug");
    if (!Set.of("QUANTITATIVE", "LOGICAL", "VERBAL")
        .contains(Objects.toString(item.get("section"), "")))
      errors.add("section must be QUANTITATIVE, LOGICAL or VERBAL");
    if (!Set.of("Easy", "Medium", "Hard").contains(Objects.toString(item.get("difficulty"), "")))
      errors.add("difficulty must be Easy, Medium or Hard");
    try {
      integer(item.get("minutes"), 1, 60, "minutes");
    } catch (org.springframework.web.server.ResponseStatusException invalid) {
      errors.add("minutes must be an integer from 1 to 60");
    }
    try {
      integer(item.get("answer"), 0, 3, "answer");
    } catch (org.springframework.web.server.ResponseStatusException invalid) {
      errors.add("answer must identify option 0, 1, 2 or 3");
    }
    if (!(item.get("options") instanceof List<?> options) || options.size() != 4)
      errors.add("Exactly four options are required");
    else {
      Set<String> unique = new HashSet<>();
      for (Object option : options) {
        if (!(option instanceof String text)
            || text.isBlank()
            || text.length() > 300
            || text.chars().anyMatch(c -> c < 32 && c != 9 && c != 10 && c != 13))
          errors.add("Options must contain 1..300 characters without control characters");
        else if (!unique.add(text.trim().toLowerCase(Locale.ROOT)))
          errors.add("Options must be distinct");
      }
    }
    if (item.containsKey("reviewed") && !(item.get("reviewed") instanceof Boolean))
      errors.add("reviewed must be true or false");
    if (publication && !Boolean.TRUE.equals(item.get("reviewed")))
      errors.add("Review the correct answer and explanation before publication");
    if (publication
        && java.util.regex.Pattern.compile(
                "lorem ipsum|TODO: write|placeholder solution",
                java.util.regex.Pattern.CASE_INSENSITIVE)
            .matcher(
                Objects.toString(item.get("prompt"), "")
                    + " "
                    + Objects.toString(item.get("explanation"), ""))
            .find()) errors.add("Remove unfinished placeholder content before publication");
    return errors;
  }

  private static int integer(Object value, int min, int max, String field) {
    if (!(value instanceof Number number)
        || !Double.isFinite(number.doubleValue())
        || number.doubleValue() != number.intValue()
        || number.intValue() < min
        || number.intValue() > max)
      throw error(400, field + " must be an integer from " + min + " to " + max);
    return ((Number) value).intValue();
  }
}
