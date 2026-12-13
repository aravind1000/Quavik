package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;
import static com.quavik.WorkspaceRequests.*;

import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class WorkspaceService {
  private final Db db;
  private final ContentService content;
  private final Clock clock;

  public WorkspaceService(Db db, ContentService content, Clock clock) {
    this.db = db;
    this.content = content;
    this.clock = clock;
  }

  private OffsetDateTime instant() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  private String optional(String value) {
    return value == null ? "" : value;
  }

  private String link(String value, Authentication auth) {
    if (value == null || value.isBlank()) return null;
    String id = value.strip();
    if (!id.matches("[a-z0-9][a-z0-9-]{1,99}"))
      throw error(400, "Use a stable published content ID");
    requirePublished(id, auth);
    return id;
  }

  private String existingOrNewLink(
      String value, Map<String, Object> existing, Authentication auth) {
    String candidate = value == null || value.isBlank() ? null : value.strip();
    if (existing != null && Objects.equals(existing.get("contentId"), candidate)) return candidate;
    return link(value, auth);
  }

  private Map<String, Object> requirePublished(String id, Authentication auth) {
    var item = content.publishedRaw(id);
    if (!item.get("publication").equals("PUBLISHED"))
      throw error(404, "Published content not found");
    if (item.get("access").equals("PACK") && !content.pack(auth))
      throw error(403, "This content requires pack access");
    return item;
  }

  private void accountLock(String owner) {
    db.one("select id from accounts where id=? for update", owner);
  }

  private Map<String, Object> listOwner(String id, String owner, boolean lock) {
    return db.one(
        "select * from workspace_lists where id=? and account_id=?" + (lock ? " for update" : ""),
        id,
        owner);
  }

  private String search(String q) {
    if (q == null) return "%";
    if (q.length() > 100) throw error(400, "Search is limited to 100 characters");
    return "%"
        + q.toLowerCase(Locale.ROOT).replace("!", "!!").replace("%", "!%").replace("_", "!_")
        + "%";
  }

  public List<Map<String, Object>> lists(Authentication auth, String q) {
    String owner = user(auth), term = search(q);
    return db.rows(
        "select l.id,l.title,l.description,l.created_at,l.updated_at,(select count(*) from"
            + " workspace_list_items i where i.list_id=l.id) as item_count from workspace_lists l"
            + " where l.account_id=? and (lower(l.title) like ? escape '!' or lower(l.description)"
            + " like ? escape '!') order by l.updated_at desc,l.id",
        owner,
        term,
        term);
  }

  public Map<String, Object> list(Authentication auth, String id) {
    var result = listOwner(id, user(auth), false);
    result.remove("accountId");
    boolean pack = content.pack(auth);
    List<Map<String, Object>> items = new ArrayList<>();
    for (var row :
        db.rows(
            "select"
                + " e.content_id,e.position,i.publication,v.title,v.kind,v.topic,v.difficulty,v.minutes,v.access,v.version"
                + " from workspace_list_items e join content_items i on i.id=e.content_id join"
                + " content_versions v on v.content_id=i.id and v.version=i.current_version where"
                + " e.list_id=? order by e.position",
            id)) {
      Map<String, Object> item = new LinkedHashMap<>();
      item.put("contentId", row.get("contentId"));
      item.put("position", row.get("position"));
      boolean published = row.get("publication").equals("PUBLISHED"),
          available = published && (row.get("access").equals("FREE") || pack);
      item.put("available", available);
      if (available)
        for (String key :
            List.of("title", "kind", "topic", "difficulty", "minutes", "access", "version"))
          item.put(key, row.get(key));
      else item.put("reason", published ? "ACCESS_REQUIRED" : "UNPUBLISHED");
      items.add(item);
    }
    result.put("items", items);
    result.put("contentIds", items.stream().map(i -> i.get("contentId")).toList());
    result.put("itemCount", items.size());
    return result;
  }

  @Transactional
  public Map<String, Object> saveList(Authentication auth, String id, ListWrite body) {
    String owner = user(auth);
    if (id == null) {
      accountLock(owner);
      if (db.count("select count(*) from workspace_lists where account_id=?", owner) >= 50)
        throw error(409, "A workspace supports up to 50 study lists");
      id = id();
      db.update(
          "insert into workspace_lists(id,account_id,title,description,created_at,updated_at)"
              + " values(?,?,?,?,?,?)",
          id,
          owner,
          body.title().strip(),
          optional(body.description()),
          instant(),
          instant());
    } else {
      listOwner(id, owner, true);
      db.update(
          "update workspace_lists set title=?,description=?,updated_at=? where id=? and"
              + " account_id=?",
          body.title().strip(),
          optional(body.description()),
          instant(),
          id,
          owner);
    }
    if (body.contentIds() != null) replaceItems(auth, id, body.contentIds());
    return list(auth, id);
  }

  @Transactional
  public void deleteList(Authentication auth, String id) {
    if (db.update("delete from workspace_lists where id=? and account_id=?", id, user(auth)) == 0)
      throw error(404, "Not found");
  }

  @Transactional
  public Map<String, Object> replaceItems(Authentication auth, String id, List<String> ids) {
    listOwner(id, user(auth), true);
    if (ids.size() > 200 || new HashSet<>(ids).size() != ids.size())
      throw error(400, "Use at most 200 distinct content IDs");
    Set<String> existing =
        new HashSet<>(
            db.rows("select content_id from workspace_list_items where list_id=?", id).stream()
                .map(row -> row.get("contentId").toString())
                .toList());
    for (String contentId : ids)
      if (!existing.contains(contentId)) requirePublished(contentId, auth);
    db.update("delete from workspace_list_items where list_id=?", id);
    for (int i = 0; i < ids.size(); i++)
      db.update(
          "insert into workspace_list_items(list_id,content_id,position,created_at)"
              + " values(?,?,?,?)",
          id,
          ids.get(i),
          i,
          instant());
    db.update("update workspace_lists set updated_at=? where id=?", instant(), id);
    return list(auth, id);
  }

  @Transactional
  public Map<String, Object> addItem(Authentication auth, String id, AddItem body) {
    listOwner(id, user(auth), true);
    List<String> ids =
        new ArrayList<>(
            db
                .rows(
                    "select content_id from workspace_list_items where list_id=? order by position",
                    id)
                .stream()
                .map(r -> r.get("contentId").toString())
                .toList());
    if (ids.contains(body.contentId())) throw error(409, "This content is already in the list");
    int position = body.position() == null ? ids.size() : body.position();
    if (position > ids.size()) throw error(400, "Position exceeds the current list size");
    ids.add(position, body.contentId());
    return replaceItems(auth, id, ids);
  }

  @Transactional
  public Map<String, Object> deleteItem(Authentication auth, String id, String contentId) {
    listOwner(id, user(auth), true);
    List<String> ids =
        new ArrayList<>(
            db
                .rows(
                    "select content_id from workspace_list_items where list_id=? order by position",
                    id)
                .stream()
                .map(r -> r.get("contentId").toString())
                .toList());
    if (!ids.remove(contentId)) throw error(404, "List item not found");
    db.update("delete from workspace_list_items where list_id=?", id);
    for (int i = 0; i < ids.size(); i++)
      db.update(
          "insert into workspace_list_items(list_id,content_id,position,created_at)"
              + " values(?,?,?,?)",
          id,
          ids.get(i),
          i,
          instant());
    db.update("update workspace_lists set updated_at=? where id=?", instant(), id);
    return list(auth, id);
  }

  public List<Map<String, Object>> snippets(Authentication auth, String q, String language) {
    String owner = user(auth), term = search(q);
    if (language != null && !SnippetLanguages.IDS.contains(language))
      throw error(400, "Choose a supported editor language");
    List<Object> params = new ArrayList<>(List.of(owner, term, term, term));
    String sql =
        "select"
            + " s.id,s.title,s.language,s.description,s.content_id,s.content_version,s.created_at,s.updated_at"
            + " from workspace_snippets s where s.account_id=? and (lower(s.title) like ? escape"
            + " '!' or lower(s.description) like ? escape '!' or exists(select 1 from"
            + " workspace_snippet_tags t where t.snippet_id=s.id and t.search_key like ? escape"
            + " '!'))";
    if (language != null) {
      sql += " and s.language=?";
      params.add(language);
    }
    var rows = db.rows(sql + " order by s.updated_at desc,s.id", params.toArray());
    Map<String, List<String>> tags = new HashMap<>();
    for (var tag :
        db.rows(
            "select t.snippet_id,t.tag from workspace_snippet_tags t join workspace_snippets s on"
                + " s.id=t.snippet_id where s.account_id=? order by t.position",
            owner))
      tags.computeIfAbsent(tag.get("snippetId").toString(), k -> new ArrayList<>())
          .add(tag.get("tag").toString());
    for (var row : rows) row.put("tags", tags.getOrDefault(row.get("id").toString(), List.of()));
    return rows;
  }

  public Map<String, Object> snippet(Authentication auth, String id) {
    var row =
        db.one("select * from workspace_snippets where id=? and account_id=?", id, user(auth));
    row.remove("accountId");
    row.put(
        "tags",
        db
            .rows("select tag from workspace_snippet_tags where snippet_id=? order by position", id)
            .stream()
            .map(r -> r.get("tag"))
            .toList());
    return row;
  }

  @Transactional
  public Map<String, Object> saveSnippet(Authentication auth, String id, SnippetWrite body) {
    String owner = user(auth);
    if (!SnippetLanguages.IDS.contains(body.language()))
      throw error(400, "Choose a supported editor language");
    Map<String, Object> existing =
        id == null
            ? null
            : db.one(
                "select id,content_id,content_version from workspace_snippets where id=? and"
                    + " account_id=? for update",
                id,
                owner);
    String linked = existingOrNewLink(body.contentId(), existing, auth);
    Integer version =
        linked == null
            ? null
            : existing != null && Objects.equals(linked, existing.get("contentId"))
                ? ((Number) existing.get("contentVersion")).intValue()
                : ((Number) requirePublished(linked, auth).get("version")).intValue();
    List<String> tags = body.tags() == null ? List.of() : body.tags();
    Set<String> unique = new HashSet<>();
    for (String tag : tags)
      if (!unique.add(tag.strip().toLowerCase(Locale.ROOT)))
        throw error(400, "Snippet tags must be distinct, ignoring case");
    if (id == null) {
      accountLock(owner);
      if (db.count("select count(*) from workspace_snippets where account_id=?", owner) >= 200)
        throw error(409, "A workspace supports up to 200 snippets");
      id = id();
      db.update(
          "insert into"
              + " workspace_snippets(id,account_id,title,language,code,description,content_id,content_version,created_at,updated_at)"
              + " values(?,?,?,?,?,?,?,?,?,?)",
          id,
          owner,
          body.title().strip(),
          body.language(),
          body.code(),
          optional(body.description()),
          linked,
          version,
          instant(),
          instant());
    } else {
      db.update(
          "update workspace_snippets set"
              + " title=?,language=?,code=?,description=?,content_id=?,content_version=?,updated_at=?"
              + " where id=? and account_id=?",
          body.title().strip(),
          body.language(),
          body.code(),
          optional(body.description()),
          linked,
          version,
          instant(),
          id,
          owner);
    }
    db.update("delete from workspace_snippet_tags where snippet_id=?", id);
    for (int i = 0; i < tags.size(); i++)
      db.update(
          "insert into workspace_snippet_tags(snippet_id,tag,search_key,position) values(?,?,?,?)",
          id,
          tags.get(i).strip(),
          tags.get(i).strip().toLowerCase(Locale.ROOT),
          i);
    return snippet(auth, id);
  }

  @Transactional
  public void deleteSnippet(Authentication auth, String id) {
    if (db.update("delete from workspace_snippets where id=? and account_id=?", id, user(auth))
        == 0) throw error(404, "Not found");
  }

  public List<Map<String, Object>> bugs(Authentication auth, String q, String status) {
    String term = search(q);
    if (status != null && !Set.of("OPEN", "INVESTIGATING", "RESOLVED").contains(status))
      throw error(400, "Unsupported investigation status");
    String sql =
        "select * from workspace_bugs where account_id=? and (lower(title) like ? escape '!' or"
            + " lower(description) like ? escape '!')";
    List<Object> params = new ArrayList<>(List.of(user(auth), term, term));
    if (status != null) {
      sql += " and status=?";
      params.add(status);
    }
    var rows = db.rows(sql + " order by updated_at desc,id", params.toArray());
    for (var row : rows) {
      row.remove("accountId");
      row.put("provenance", "SELF_REPORTED");
    }
    return rows;
  }

  public Map<String, Object> bug(Authentication auth, String id) {
    var row = db.one("select * from workspace_bugs where id=? and account_id=?", id, user(auth));
    row.remove("accountId");
    row.put("provenance", "SELF_REPORTED");
    return row;
  }

  @Transactional
  public Map<String, Object> saveBug(Authentication auth, String id, BugWrite body) {
    String owner = user(auth);
    Map<String, Object> existing =
        id == null
            ? null
            : db.one(
                "select id,content_id from workspace_bugs where id=? and account_id=? for update",
                id,
                owner);
    String linked = existingOrNewLink(body.contentId(), existing, auth);
    if (id == null) {
      accountLock(owner);
      if (db.count("select count(*) from workspace_bugs where account_id=?", owner) >= 200)
        throw error(409, "A workspace supports up to 200 investigation records");
      id = id();
      db.update(
          "insert into"
              + " workspace_bugs(id,account_id,title,description,status,content_id,root_cause,resolution,created_at,updated_at)"
              + " values(?,?,?,?,?,?,?,?,?,?)",
          id,
          owner,
          body.title().strip(),
          optional(body.description()),
          body.status(),
          linked,
          optional(body.rootCause()),
          optional(body.resolution()),
          instant(),
          instant());
    } else {
      db.update(
          "update workspace_bugs set"
              + " title=?,description=?,status=?,content_id=?,root_cause=?,resolution=?,updated_at=?"
              + " where id=? and account_id=?",
          body.title().strip(),
          optional(body.description()),
          body.status(),
          linked,
          optional(body.rootCause()),
          optional(body.resolution()),
          instant(),
          id,
          owner);
    }
    return bug(auth, id);
  }

  @Transactional
  public void deleteBug(Authentication auth, String id) {
    if (db.update("delete from workspace_bugs where id=? and account_id=?", id, user(auth)) == 0)
      throw error(404, "Not found");
  }

  public Map<String, Object> pins(Authentication auth) {
    return Map.of("subjects", pinnedSubjects(user(auth)));
  }

  public List<String> pinnedSubjects(String owner) {
    return db
        .rows("select subject from workspace_pins where account_id=? order by position", owner)
        .stream()
        .map(r -> r.get("subject").toString())
        .toList();
  }

  @Transactional
  public Map<String, Object> savePins(Authentication auth, List<String> subjects) {
    String owner = user(auth);
    if (subjects.size() > 5 || new HashSet<>(subjects).size() != subjects.size())
      throw error(400, "Choose up to five distinct subjects");
    accountLock(owner);
    db.update("delete from workspace_pins where account_id=?", owner);
    for (int i = 0; i < subjects.size(); i++)
      db.update(
          "insert into workspace_pins(account_id,subject,position,updated_at) values(?,?,?,?)",
          owner,
          subjects.get(i),
          i,
          instant());
    return pins(auth);
  }
}
