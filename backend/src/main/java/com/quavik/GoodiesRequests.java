package com.quavik;

import static com.quavik.Db.error;

import java.util.*;

final class GoodiesRequests {
  static final Set<String> CATEGORIES =
      Set.of("DIGITAL", "MERCHANDISE", "ACCESS", "COUPON", "EXPERIENCE");
  static final Set<String> ILLUSTRATIONS =
      Set.of(
          "CARDS",
          "SQL",
          "CANVAS",
          "MUG",
          "BOTTLE",
          "HOODIE",
          "CAP",
          "TSHIRT",
          "ACCESS",
          "COUPON",
          "EXPERIENCE");
  static final Set<String> FIELDS =
      Set.of(
          "title",
          "summary",
          "description",
          "category",
          "priceCoins",
          "fulfilment",
          "illustrationId",
          "featured",
          "requiresShipping",
          "artifactId",
          "manualReady",
          "fulfilmentSlaDays",
          "fulfilmentInstructions",
          "sortOrder");

  static void keys(Map<String, Object> body, Set<String> allowed) {
    if (!allowed.containsAll(body.keySet())) throw error(400, "Unknown request fields");
  }

  static int integer(Map<String, Object> body, String key, int min, int max) {
    Object value = body.get(key);
    if (!(value instanceof Integer || value instanceof Long))
      throw error(400, key + " must be an integer");
    long n = ((Number) value).longValue();
    if (n < min || n > max) throw error(400, key + " is outside its supported range");
    return (int) n;
  }

  static Integer optionalInteger(Map<String, Object> body, String key, int min, int max) {
    return body.get(key) == null ? null : integer(body, key, min, max);
  }

  static String text(Map<String, Object> body, String key, int min, int max, boolean multiline) {
    Object value = body.get(key);
    if (!(value instanceof String)) throw error(400, key + " must be text");
    String s = ((String) value).trim();
    if (s.length() < min
        || s.length() > max
        || s.codePoints()
            .anyMatch(
                c -> (Character.isISOControl(c) && !(multiline && (c == 9 || c == 10 || c == 13)))))
      throw error(400, "Check " + key + " length or characters");
    return s;
  }

  static String optionalText(Map<String, Object> body, String key, int max) {
    return body.get(key) == null ? "" : text(body, key, 0, max, false);
  }

  static boolean bool(Map<String, Object> body, String key) {
    if (!(body.get(key) instanceof Boolean)) throw error(400, key + " must be a boolean");
    return (Boolean) body.get(key);
  }

  static String choice(Map<String, Object> body, String key, Set<String> choices) {
    String v = text(body, key, 1, 40, false);
    if (!choices.contains(v)) throw error(400, "Unsupported " + key);
    return v;
  }

  static String slug(Object id) {
    if (!(id instanceof String s)
        || !s.matches("[a-z0-9][a-z0-9-]{2,79}")
        || Set.of("orders", "wallet").contains(s))
      throw error(400, "Use a 3–80 character lowercase product ID");
    return (String) id;
  }

  static String uuid(Map<String, Object> body) {
    String v = text(body, "clientRequestId", 36, 36, false);
    if (!v.matches("[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}"))
      throw error(400, "Use a UUID clientRequestId");
    return UUID.fromString(v).toString();
  }

  record Product(
      String title,
      String summary,
      String description,
      String category,
      Integer price,
      String fulfilment,
      String illustration,
      boolean featured,
      boolean shipping,
      String artifact,
      boolean ready,
      Integer sla,
      String instructions,
      int sort) {}

  static Product product(Map<String, Object> body) {
    String artifact =
        body.get("artifactId") == null ? null : text(body, "artifactId", 1, 80, false);
    return new Product(
        text(body, "title", 3, 160, false),
        text(body, "summary", 10, 300, false),
        text(body, "description", 20, 10000, true),
        choice(body, "category", CATEGORIES),
        optionalInteger(body, "priceCoins", 1, 1000000),
        choice(body, "fulfilment", Set.of("DIGITAL", "MANUAL")),
        choice(body, "illustrationId", ILLUSTRATIONS),
        bool(body, "featured"),
        bool(body, "requiresShipping"),
        artifact,
        bool(body, "manualReady"),
        optionalInteger(body, "fulfilmentSlaDays", 1, 90),
        text(body, "fulfilmentInstructions", 0, 4000, true),
        integer(body, "sortOrder", 0, 10000));
  }
}
