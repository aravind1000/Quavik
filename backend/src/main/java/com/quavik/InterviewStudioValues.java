package com.quavik;

import static com.quavik.Db.error;

import java.util.*;

final class InterviewStudioValues {
  private InterviewStudioValues() {}

  static String text(Map<String, ?> body, String key, int max, boolean required) {
    Object raw = body.get(key);
    if (raw != null && !(raw instanceof String)) throw error(400, key + " must be text");
    String value = raw == null ? "" : ((String) raw).trim();
    if (value.length() > max || (required && value.isEmpty()))
      throw error(400, key + " is required and must fit " + max + " characters");
    return value;
  }

  static int integer(Map<String, ?> body, String key, int min, int max) {
    Object value = body.get(key);
    if (!(value instanceof Integer || value instanceof Long)
        || ((Number) value).longValue() < min
        || ((Number) value).longValue() > max) throw error(400, "Invalid " + key);
    return ((Number) value).intValue();
  }

  static double number(Object value, double min, double max, String key) {
    if (!(value instanceof Number n)
        || !Double.isFinite(n.doubleValue())
        || n.doubleValue() < min
        || n.doubleValue() > max) throw error(400, "Invalid " + key);
    return ((Number) value).doubleValue();
  }

  static boolean bool(Map<String, ?> body, String key) {
    if (!(body.get(key) instanceof Boolean value)) throw error(400, key + " must be true or false");
    return value;
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> map(Object value) {
    if (!(value instanceof Map<?, ?> m)
        || m.keySet().stream().anyMatch(k -> !(k instanceof String)))
      throw error(400, "Expected object");
    return (Map<String, Object>) m;
  }

  static List<Map<String, Object>> objects(Object value, int max) {
    if (!(value instanceof List<?> rows) || rows.size() > max) throw error(400, "Too many entries");
    return rows.stream().map(InterviewStudioValues::map).toList();
  }

  static List<String> strings(Object value, int max, int length) {
    if (!(value instanceof List<?> rows) || rows.size() > max)
      throw error(400, "Invalid text list");
    var out = new ArrayList<String>();
    for (Object row : rows) {
      if (!(row instanceof String s) || s.isBlank() || s.length() > length)
        throw error(400, "Invalid list entry");
      out.add(s.trim());
    }
    return out;
  }

  static String choice(Map<String, ?> body, String key, String... allowed) {
    String value = text(body, key, 80, true);
    if (!Set.of(allowed).contains(value)) throw error(400, "Invalid " + key);
    return value;
  }

  static String slug(String value) {
    if (!value.matches("[a-z0-9][a-z0-9-]{2,79}"))
      throw error(400, "Use a stable lowercase identifier");
    return value;
  }

  static String uuid(String value) {
    try {
      if (!UUID.fromString(value).toString().equals(value)) throw new IllegalArgumentException();
      return value;
    } catch (RuntimeException e) {
      throw error(400, "Use a canonical UUID");
    }
  }

  static void keys(Map<String, ?> body, String... allowed) {
    if (!Set.of(allowed).containsAll(body.keySet())) throw error(400, "Unexpected fields");
  }
}
