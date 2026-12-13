package com.quavik;

import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Component
public class Db {
  final JdbcTemplate jdbc;
  final JsonMapper json;
  private static final SecureRandom RANDOM = new SecureRandom();

  public Db(JdbcTemplate jdbc, JsonMapper json) {
    this.jdbc = jdbc;
    this.json = json;
  }

  public List<Map<String, Object>> rows(String sql, Object... args) {
    return jdbc.queryForList(sql, args).stream()
        .map(
            row -> {
              Map<String, Object> m = new LinkedHashMap<>();
              row.forEach((k, v) -> m.put(camel(k.toLowerCase(Locale.ROOT)), normalize(v)));
              return m;
            })
        .toList();
  }

  private Object normalize(Object value) {
    if (value instanceof java.sql.Timestamp ts) return ts.toInstant().toString();
    if (value instanceof java.sql.Date date) return date.toLocalDate().toString();
    if (value instanceof OffsetDateTime time) return time.toInstant().toString();
    return value;
  }

  static String camel(String value) {
    StringBuilder b = new StringBuilder();
    boolean upper = false;
    for (char c : value.toCharArray()) {
      if (c == '_') {
        upper = true;
        continue;
      }
      b.append(upper ? Character.toUpperCase(c) : c);
      upper = false;
    }
    return b.toString();
  }

  public Map<String, Object> one(String sql, Object... args) {
    var r = rows(sql, args);
    if (r.isEmpty()) throw error(404, "Not found");
    return r.getFirst();
  }

  public int update(String sql, Object... args) {
    return jdbc.update(sql, args);
  }

  public int count(String sql, Object... args) {
    return Objects.requireNonNull(jdbc.queryForObject(sql, Integer.class, args));
  }

  public Map<String, Object> parse(String value) {
    try {
      return json.readValue(value, new TypeReference<>() {});
    } catch (Exception e) {
      throw new IllegalStateException("Invalid stored content", e);
    }
  }

  public String stringify(Object value) {
    try {
      return json.writeValueAsString(value);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  public static OffsetDateTime now() {
    return OffsetDateTime.now(ZoneOffset.UTC);
  }

  public static String id() {
    return UUID.randomUUID().toString();
  }

  public static String token() {
    byte[] bytes = new byte[32];
    RANDOM.nextBytes(bytes);
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
  }

  public static String hash(String value) {
    try {
      return HexFormat.of()
          .formatHex(
              MessageDigest.getInstance("SHA-256")
                  .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  public static ResponseStatusException error(int status, String message) {
    return new ResponseStatusException(HttpStatus.valueOf(status), message);
  }

  public static String text(Map<String, ?> body, String key, int max) {
    Object value = body.get(key);
    String s = value == null ? "" : value.toString();
    if (s.length() > max) throw error(400, key + " exceeds " + max + " characters");
    return s;
  }

  public static String required(Map<String, ?> body, String key, int max) {
    String v = text(body, key, max).trim();
    if (v.isEmpty()) throw error(400, key + " is required");
    return v;
  }
}
