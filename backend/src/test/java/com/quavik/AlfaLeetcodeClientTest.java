package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

class AlfaLeetcodeClientTest {
  final Db db = new Db(mock(JdbcTemplate.class), JsonMapper.builder().build());

  Map<String, Object> question(String slug, boolean sql, boolean paid) {
    return Map.of(
        "titleSlug",
        slug,
        "title",
        "Original metadata fixture",
        "questionFrontendId",
        "1",
        "difficulty",
        "Easy",
        "isPaidOnly",
        paid,
        "topicTags",
        List.of(Map.of("slug", sql ? "database" : "array", "name", sql ? "Database" : "Array")));
  }

  AlfaLeetcodeClient client(String base, boolean dev) {
    var props = mock(AppProperties.class);
    when(props.development()).thenReturn(dev);
    return new AlfaLeetcodeClient(db, props, base);
  }

  @Test
  void acceptsActualAndDocumentedListShapesAndRetainsPremiumAndSubject() {
    var c = client("https://alfa-leetcode-api.onrender.com", false);
    var q = question("database-reference", true, true);
    for (var body :
        List.of(
            Map.of("totalQuestions", 1, "count", 1, "problemsetQuestionList", List.of(q)),
            Map.of("problemsetQuestionList", Map.of("total", 1, "questions", List.of(q))))) {
      var page = c.parse(db.stringify(body), 100);
      assertEquals(1, page.total());
      assertEquals("SQL", page.problems().getFirst().subject());
      assertTrue(page.problems().getFirst().externalPremium());
      assertEquals("Database", page.problems().getFirst().topic());
    }
  }

  @Test
  void rejectsMalformedRowsAndDuplicateSlugsWithoutSilentlyDroppingProblems() {
    var c = client("https://alfa-leetcode-api.onrender.com", false);
    var q = question("array-reference", false, false);
    var invalid = new LinkedHashMap<>(q);
    invalid.put("isPaidOnly", "false");
    for (String raw :
        List.of(
            "not-json",
            db.stringify(Map.of("problemsetQuestionList", List.of(q))),
            db.stringify(Map.of("totalQuestions", 0, "problemsetQuestionList", List.of(q))),
            db.stringify(Map.of("totalQuestions", 2, "problemsetQuestionList", List.of(q, q))),
            db.stringify(Map.of("totalQuestions", 1, "problemsetQuestionList", List.of(invalid))),
            db.stringify(Map.of("totalQuestions", 30001, "problemsetQuestionList", List.of(q)))))
      assertThrows(AlfaLeetcodeClient.ProviderFailure.class, () -> c.parse(raw, 100));
  }

  @Test
  void originCannotBecomeAnArbitraryFetchOrRedirectTarget() {
    for (String base :
        List.of(
            "http://alfa-leetcode-api.onrender.com",
            "https://evil.test",
            "https://alfa-leetcode-api.onrender.com/path",
            "https://user:pass@alfa-leetcode-api.onrender.com",
            "http://127.0.0.1:8080"))
      assertThrows(IllegalArgumentException.class, () -> client(base, false));
    assertNotNull(client("http://127.0.0.1:12345", true));
  }

  @Test
  void realHttpAdapterUsesBoundedPaginationAndNeverFollowsRedirects() throws Exception {
    var calls = new AtomicInteger();
    var query = new AtomicReference<String>();
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/problems",
        exchange -> {
          query.set(exchange.getRequestURI().getQuery());
          exchange.getResponseHeaders().set("Location", "/private");
          exchange.sendResponseHeaders(302, -1);
          exchange.close();
        });
    server.createContext(
        "/private",
        exchange -> {
          calls.incrementAndGet();
          exchange.sendResponseHeaders(200, -1);
          exchange.close();
        });
    server.start();
    try {
      var c = client("http://127.0.0.1:" + server.getAddress().getPort(), true);
      assertThrows(AlfaLeetcodeClient.ProviderFailure.class, () -> c.fetch(5, 1));
      assertEquals(0, calls.get());
      assertEquals("limit=1&skip=5", query.get());
    } finally {
      server.stop(0);
    }
  }

  @Test
  void realHttpAdapterHonorsRetryAfterAndBoundsTheResponse() throws Exception {
    var mode = new AtomicInteger();
    var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/problems",
        exchange -> {
          if (mode.get() == 0) {
            exchange.getResponseHeaders().set("Retry-After", "123");
            exchange.sendResponseHeaders(429, -1);
            exchange.close();
            return;
          }
          byte[] bytes =
              (mode.get() == 1
                      ? db.stringify(
                          Map.of(
                              "totalQuestions",
                              1,
                              "problemsetQuestionList",
                              List.of(question("real-fixture", false, false))))
                      : "x".repeat(AlfaLeetcodeClient.MAX_BYTES + 1))
                  .getBytes(StandardCharsets.UTF_8);
          exchange.getResponseHeaders().set("Content-Type", "application/json");
          exchange.sendResponseHeaders(200, bytes.length);
          try {
            exchange.getResponseBody().write(bytes);
          } catch (java.io.IOException cancelled) {
          } finally {
            exchange.close();
          }
        });
    server.start();
    try {
      var c = client("http://127.0.0.1:" + server.getAddress().getPort(), true);
      var failure = assertThrows(AlfaLeetcodeClient.ProviderFailure.class, () -> c.fetch(0, 1));
      assertEquals(123, failure.retrySeconds);
      mode.set(1);
      assertEquals("real-fixture", c.fetch(0, 1).problems().getFirst().slug());
      mode.set(2);
      assertThrows(AlfaLeetcodeClient.ProviderFailure.class, () -> c.fetch(0, 1));
    } finally {
      server.stop(0);
    }
  }
}
