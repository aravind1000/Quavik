package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Private, inert text/vector snapshots. No source is compiled, loaded or executed here. */
@Service
public class InterviewWorkspaceService {
  private final Db db;
  private final Clock clock;

  public InterviewWorkspaceService(Db db, Clock clock) {
    this.db = db;
    this.clock = clock;
  }

  void initialize(String session) {
    db.update(
        "insert into interview_workspace_versions(session_id,version,notes,created_at)"
            + " values(?,0,'',?)",
        session,
        time());
  }

  @Transactional
  public Map<String, Object> get(Authentication auth, String session) {
    owned(auth, session);
    return current(session);
  }

  @Transactional
  public Map<String, Object> save(Authentication auth, String session, Map<String, Object> body) {
    if (body == null) throw error(400, "Workspace body is required");
    var state = owned(auth, session);
    if (db.count(
            "select count(*) from interview_round_reviews where session_id=? and status='PENDING'",
            session)
        > 0) throw error(409, "Wait for the in-flight round review before changing the workspace");
    if ("COMPLETED".equals(state.get("status")))
      throw error(409, "Completed interview workspaces are read-only");
    keys(body, Set.of("expectedVersion", "whiteboard", "files"));
    int expected = integer(body.get("expectedVersion"), 0, 200);
    var current = current(session);
    if (expected != ((Number) current.get("version")).intValue())
      throw error(409, "Workspace changed; reload before saving. Your edits were not overwritten.");
    if (expected >= 200)
      throw error(
          409,
          "This workspace has reached its 200 saved-version limit. Export your work or start"
              + " another session.");
    Map<String, Object> board = board(body.get("whiteboard"));
    List<Map<String, Object>> files = files(body.get("files"));
    int version = expected + 1;
    db.update(
        "insert into interview_workspace_versions(session_id,version,notes,created_at)"
            + " values(?,?,?,?)",
        session,
        version,
        board.get("notes"),
        time());
    int position = 0;
    for (var object : maps(board.get("objects"))) {
      String type = object.get("type").toString();
      db.update(
          "insert into"
              + " interview_workspace_objects(session_id,workspace_version,object_id,position,object_type,color,x,y,width,height,x2,y2,stroke_width,font_size,object_text,points)"
              + " values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          session,
          version,
          object.get("id"),
          position++,
          type,
          object.get("color"),
          object.get(type.equals("arrow") ? "x1" : "x"),
          object.get(type.equals("arrow") ? "y1" : "y"),
          object.get("width") instanceof Number && !type.equals("stroke")
              ? object.get("width")
              : null,
          object.get("height"),
          object.get("x2"),
          object.get("y2"),
          object.get(type.equals("stroke") ? "width" : "strokeWidth"),
          object.get("fontSize"),
          object.get("text"),
          type.equals("stroke") ? db.stringify(object.get("points")) : null);
    }
    position = 0;
    for (var file : files)
      db.update(
          "insert into"
              + " interview_workspace_files(session_id,workspace_version,file_id,position,path,language,source_text)"
              + " values(?,?,?,?,?,?,?)",
          session,
          version,
          file.get("id"),
          position++,
          file.get("path"),
          file.get("language"),
          file.get("content"));
    db.update("update interview_sessions set updated_at=? where id=?", time(), session);
    return snapshot(session, version);
  }

  Map<String, Object> current(String session) {
    int version =
        ((Number)
                db.one(
                        "select max(version) as version from interview_workspace_versions where"
                            + " session_id=?",
                        session)
                    .get("version"))
            .intValue();
    return snapshot(session, version);
  }

  Map<String, Object> snapshot(String session, int version) {
    var row =
        db.one(
            "select version,notes,created_at from interview_workspace_versions where session_id=?"
                + " and version=?",
            session,
            version);
    List<Map<String, Object>> objects = new ArrayList<>();
    for (var stored :
        db.rows(
            "select * from interview_workspace_objects where session_id=? and workspace_version=?"
                + " order by position",
            session,
            version)) {
      String type = stored.get("objectType").toString();
      var value = new LinkedHashMap<String, Object>();
      value.put("id", stored.get("objectId"));
      value.put("type", type);
      value.put("color", stored.get("color"));
      if (type.equals("stroke")) {
        value.put("width", stored.get("strokeWidth"));
        value.put("points", db.json.readValue(stored.get("points").toString(), List.class));
      } else if (type.equals("arrow")) {
        value.put("x1", stored.get("x"));
        value.put("y1", stored.get("y"));
        value.put("x2", stored.get("x2"));
        value.put("y2", stored.get("y2"));
        value.put("strokeWidth", stored.get("strokeWidth"));
      } else {
        value.put("x", stored.get("x"));
        value.put("y", stored.get("y"));
        if (type.equals("rect")) {
          value.put("width", stored.get("width"));
          value.put("height", stored.get("height"));
          value.put("strokeWidth", stored.get("strokeWidth"));
        } else {
          value.put("text", stored.get("objectText"));
          value.put("fontSize", stored.get("fontSize"));
        }
      }
      objects.add(value);
    }
    return Map.of(
        "version",
        version,
        "whiteboard",
        Map.of("version", 1, "objects", objects, "notes", row.get("notes")),
        "files",
        db.rows(
            "select file_id as id,path,language,source_text as content from"
                + " interview_workspace_files where session_id=? and workspace_version=? order by"
                + " position",
            session,
            version),
        "updatedAt",
        row.get("createdAt"));
  }

  /**
   * Minimized text and partial vector layout; raw stroke points and camera information stay out.
   */
  Map<String, Object> providerContext(String session, int version) {
    var snapshot = snapshot(session, version);
    var board = (Map<?, ?>) snapshot.get("whiteboard");
    var labels =
        maps(board.get("objects")).stream()
            .filter(o -> o.get("type").equals("text"))
            .map(o -> o.get("text").toString())
            .toList();
    return Map.of(
        "notes",
        board.get("notes"),
        "diagramLabels",
        labels,
        "files",
        snapshot.get("files"),
        "diagramStructure",
        diagramStructure(maps(board.get("objects"))));
  }

  Map<String, Object> diagramStructure(List<Map<String, Object>> objects) {
    List<Map<String, Object>> layout = new ArrayList<>();
    int eligible = 0, strokes = 0;
    for (var object : objects) {
      String type = object.get("type").toString();
      if (type.equals("stroke")) {
        strokes++;
        continue;
      }
      eligible++;
      if (layout.size() >= 40) continue;
      var row = new LinkedHashMap<String, Object>();
      row.put("id", object.get("id"));
      row.put("type", type);
      if (type.equals("arrow")) {
        row.put("from", List.of(diagramNumber(object, "x1"), diagramNumber(object, "y1")));
        row.put("to", List.of(diagramNumber(object, "x2"), diagramNumber(object, "y2")));
      } else if (type.equals("rect"))
        row.put(
            "bounds",
            List.of(
                diagramNumber(object, "x"),
                diagramNumber(object, "y"),
                diagramNumber(object, "width"),
                diagramNumber(object, "height")));
      else if (type.equals("text")) {
        row.put("at", List.of(diagramNumber(object, "x"), diagramNumber(object, "y")));
        String text = object.get("text").toString();
        row.put(
            "text",
            text.substring(
                0,
                text.offsetByCodePoints(0, Math.min(80, text.codePointCount(0, text.length())))));
      }
      layout.add(row);
    }
    var result = new LinkedHashMap<String, Object>();
    result.put("canvas", List.of(1200, 800));
    result.put("objects", layout);
    result.put("omittedCount", eligible - layout.size());
    result.put("strokeCount", strokes);
    result.put(
        "notice",
        "Partial authored vector layout, not image analysis. Arrow from/to coordinates preserve"
            + " direction; do not assume unstated connections. Raw strokes are omitted.");
    while (db.stringify(result).getBytes(StandardCharsets.UTF_8).length > 2000
        && !layout.isEmpty()) {
      layout.removeLast();
      result.put("omittedCount", eligible - layout.size());
    }
    return result;
  }

  private double diagramNumber(Map<String, Object> object, String key) {
    return Math.rint(((Number) object.get(key)).doubleValue() * 100) / 100;
  }

  private Map<String, Object> owned(Authentication auth, String session) {
    return db.one(
        "select status from interview_sessions where id=? and account_id=? for update",
        session,
        user(auth));
  }

  private OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  static int integer(Object value, int min, int max) {
    if (!(value instanceof Integer || value instanceof Long)
        || ((Number) value).longValue() < min
        || ((Number) value).longValue() > max)
      throw error(400, "Use a whole number between " + min + " and " + max);
    return ((Number) value).intValue();
  }

  private static void keys(Map<String, Object> map, Set<String> allowed) {
    if (!allowed.containsAll(map.keySet())) throw error(400, "Unknown workspace field");
  }

  private static Map<String, Object> map(Object value) {
    if (!(value instanceof Map<?, ?>)) throw error(400, "Expected a workspace object");
    @SuppressWarnings("unchecked")
    var map = (Map<String, Object>) value;
    return map;
  }

  private static List<Map<String, Object>> maps(Object value) {
    if (!(value instanceof List<?> list)) throw error(400, "Expected an array");
    return list.stream().map(InterviewWorkspaceService::map).toList();
  }

  private static String text(Object value, int max) {
    if (!(value instanceof String s)
        || s.length() > max
        || s.matches("(?s).*[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F].*"))
      throw error(400, "Invalid workspace text");
    return s;
  }

  private static String identifier(Object value) {
    String id = text(value, 64);
    if (!id.matches("[A-Za-z0-9_-]{1,64}")) throw error(400, "Invalid object or file ID");
    return id;
  }

  private static double coordinate(Object value, double max) {
    if (!(value instanceof Number n)
        || !Double.isFinite(n.doubleValue())
        || n.doubleValue() < 0
        || n.doubleValue() > max) throw error(400, "Coordinates must fit the 1200 by 800 canvas");
    return n.doubleValue();
  }

  private static int choice(Object value, Set<Integer> allowed) {
    int n = integer(value, 0, 32);
    if (!allowed.contains(n)) throw error(400, "Unsupported drawing size");
    return n;
  }

  Map<String, Object> board(Object raw) {
    var board = map(raw);
    keys(board, Set.of("version", "objects", "notes"));
    if (integer(board.get("version"), 1, 1) != 1) throw error(400, "Unknown whiteboard schema");
    text(board.get("notes"), 2000);
    var objects = maps(board.get("objects"));
    if (objects.size() > 100) throw error(400, "Use at most 100 whiteboard objects");
    var ids = new HashSet<String>();
    int points = 0;
    for (var o : objects) {
      if (!ids.add(identifier(o.get("id")))) throw error(400, "Duplicate whiteboard ID");
      String type = text(o.get("type"), 10);
      if (!Set.of("ink", "accent", "blue", "green").contains(text(o.get("color"), 8)))
        throw error(400, "Unsupported drawing colour");
      switch (type) {
        case "stroke" -> {
          keys(o, Set.of("id", "type", "points", "color", "width"));
          choice(o.get("width"), Set.of(2, 4, 8));
          if (!(o.get("points") instanceof List<?> p) || p.size() < 2 || p.size() > 256)
            throw error(400, "Use 2 to 256 points per stroke");
          points += p.size();
          for (Object point : p) {
            if (!(point instanceof List<?> xy) || xy.size() != 2)
              throw error(400, "Invalid stroke point");
            coordinate(xy.get(0), 1200);
            coordinate(xy.get(1), 800);
          }
        }
        case "rect" -> {
          keys(o, Set.of("id", "type", "x", "y", "width", "height", "color", "strokeWidth"));
          double x = coordinate(o.get("x"), 1200),
              y = coordinate(o.get("y"), 800),
              w = coordinate(o.get("width"), 1200),
              h = coordinate(o.get("height"), 800);
          if (w < 1 || h < 1 || x + w > 1200 || y + h > 800)
            throw error(400, "Rectangle must fit the canvas");
          choice(o.get("strokeWidth"), Set.of(2, 4, 8));
        }
        case "arrow" -> {
          keys(o, Set.of("id", "type", "x1", "y1", "x2", "y2", "color", "strokeWidth"));
          double x = coordinate(o.get("x1"), 1200),
              y = coordinate(o.get("y1"), 800),
              x2 = coordinate(o.get("x2"), 1200),
              y2 = coordinate(o.get("y2"), 800);
          if (Math.hypot(x - x2, y - y2) < 1) throw error(400, "Arrow needs distinct endpoints");
          choice(o.get("strokeWidth"), Set.of(2, 4, 8));
        }
        case "text" -> {
          keys(o, Set.of("id", "type", "x", "y", "text", "fontSize", "color"));
          coordinate(o.get("x"), 1200);
          coordinate(o.get("y"), 800);
          String s = text(o.get("text"), 280);
          if (s.isBlank() || s.split("\\R", -1).length > 10)
            throw error(400, "Use nonempty text of at most ten lines");
          choice(o.get("fontSize"), Set.of(16, 24, 32));
        }
        default -> throw error(400, "Unsupported whiteboard object");
      }
    }
    if (points > 4000 || db.stringify(board).getBytes(StandardCharsets.UTF_8).length > 131072)
      throw error(400, "Whiteboard exceeds its point or byte limit");
    return board;
  }

  private List<Map<String, Object>> files(Object raw) {
    var files = maps(raw);
    if (files.size() > 8) throw error(400, "Use at most eight files");
    var ids = new HashSet<String>();
    var paths = new HashSet<String>();
    int chars = 0;
    for (var file : files) {
      keys(file, Set.of("id", "path", "language", "content"));
      if (!ids.add(identifier(file.get("id")))) throw error(400, "Duplicate file ID");
      String path = text(file.get("path"), 160);
      if (!path.matches("[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*(?:\\.[A-Za-z0-9]{1,12})?")
          || !paths.add(path.toLowerCase(Locale.ROOT)))
        throw error(400, "Use unique safe relative file paths");
      if (!Set.of("JAVA", "SQL", "JAVASCRIPT", "TYPESCRIPT", "PYTHON", "CPP", "PLAINTEXT")
          .contains(text(file.get("language"), 16)))
        throw error(400, "Unsupported workspace language");
      chars += text(file.get("content"), 12000).length();
    }
    if (chars > 36000) throw error(400, "Combined workspace source exceeds 36000 characters");
    return files;
  }
}
