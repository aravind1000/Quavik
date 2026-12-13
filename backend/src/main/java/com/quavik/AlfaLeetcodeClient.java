package com.quavik;

import static com.quavik.Db.error;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.Flow;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Metadata-list adapter. It never calls selected-question or editorial endpoints. */
@Component
public class AlfaLeetcodeClient {
  public record Tag(String slug, String name) {}

  public record Problem(
      String slug,
      String externalId,
      String title,
      String difficulty,
      String subject,
      String topic,
      boolean externalPremium,
      List<Tag> tags) {}

  public record Page(int total, List<Problem> problems) {}

  public static final class ProviderFailure extends RuntimeException {
    final int retrySeconds;

    ProviderFailure(String message, int retrySeconds) {
      super(message);
      this.retrySeconds = retrySeconds;
    }
  }

  private final Db db;
  private final URI base;
  private final HttpClient http =
      HttpClient.newBuilder()
          .connectTimeout(Duration.ofSeconds(8))
          .followRedirects(HttpClient.Redirect.NEVER)
          .build();
  static final int MAX_BYTES = 2_000_000;

  public AlfaLeetcodeClient(
      Db db,
      AppProperties props,
      @Value("${quavik.alfa.base-url:https://alfa-leetcode-api.onrender.com}") String origin) {
    this.db = db;
    try {
      base = URI.create(origin.replaceAll("/+$", ""));
      boolean official =
          base.getScheme().equals("https")
              && base.getHost().equals("alfa-leetcode-api.onrender.com")
              && base.getPort() == -1;
      boolean local =
          props.development()
              && base.getScheme().equals("http")
              && Set.of("127.0.0.1", "localhost").contains(base.getHost())
              && base.getPort() > 0;
      if ((!official && !local)
          || base.getUserInfo() != null
          || base.getQuery() != null
          || base.getFragment() != null
          || !Objects.toString(base.getPath(), "").isEmpty()) throw new IllegalArgumentException();
    } catch (RuntimeException e) {
      throw new IllegalArgumentException(
          "Alfa provider must use the official HTTPS origin, or an explicit development loopback"
              + " service.");
    }
  }

  public String baseUrl() {
    return base.toString();
  }

  public Page fetch(int skip, int limit) {
    if (skip < 0 || skip > 30000 || limit < 1 || limit > 100)
      throw error(400, "Provider page is out of range");
    var request =
        HttpRequest.newBuilder(URI.create(base + "/problems?limit=" + limit + "&skip=" + skip))
            .timeout(Duration.ofSeconds(45))
            .header("Accept", "application/json")
            .header("User-Agent", "Quavik-Catalogue/1.0")
            .GET()
            .build();
    CompletableFuture<HttpResponse<byte[]>> pending =
        http.sendAsync(request, ignored -> new LimitedBody());
    try {
      var response = pending.orTimeout(50, TimeUnit.SECONDS).join();
      if (response.statusCode() != 200) {
        int retry =
            response.statusCode() == 429
                ? retryAfter(response.headers().firstValue("Retry-After").orElse("60"))
                : 15;
        throw new ProviderFailure(
            "Alfa returned HTTP " + response.statusCode() + ". Cached problems are preserved.",
            retry);
      }
      String type =
          response.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT);
      if (!type.contains("json"))
        throw new ProviderFailure(
            "Alfa returned an unexpected response format. Cached problems are preserved.", 30);
      return parse(new String(response.body(), StandardCharsets.UTF_8), limit);
    } catch (ProviderFailure e) {
      throw e;
    } catch (RuntimeException e) {
      pending.cancel(true);
      throw new ProviderFailure(
          "The Alfa metadata service did not complete the request. Cached problems are preserved.",
          30);
    }
  }

  private static int retryAfter(String value) {
    try {
      return Math.max(1, Math.min(86400, Integer.parseInt(value)));
    } catch (NumberFormatException e) {
      try {
        return (int)
            Math.max(
                1,
                Math.min(
                    86400,
                    Duration.between(
                            Instant.now(),
                            ZonedDateTime.parse(value, DateTimeFormatter.RFC_1123_DATE_TIME)
                                .toInstant())
                        .getSeconds()));
      } catch (RuntimeException invalid) {
        return 60;
      }
    }
  }

  Page parse(String raw, int limit) {
    try {
      var root = db.parse(raw);
      Object list = root.get("problemsetQuestionList");
      Object total = root.get("totalQuestions");
      if (list instanceof Map<?, ?> nested) {
        total = nested.get("total");
        list = nested.get("questions");
      }
      if (!(total instanceof Number n)
          || n.doubleValue() != n.intValue()
          || n.intValue() < 0
          || n.intValue() > 30000
          || !(list instanceof List<?> rows)
          || rows.size() > limit
          || rows.size() > n.intValue()) throw new IllegalArgumentException();
      var problems = new ArrayList<Problem>();
      var unique = new HashSet<String>();
      for (Object item : rows) {
        if (!(item instanceof Map<?, ?> row)) throw new IllegalArgumentException();
        String slug = text(row.get("titleSlug"), 240), title = text(row.get("title"), 300);
        if (!slug.matches("[a-z0-9]+(?:-[a-z0-9]+)*") || !unique.add(slug))
          throw new IllegalArgumentException();
        String externalId = text(row.get("questionFrontendId"), 60),
            difficulty = text(row.get("difficulty"), 10);
        if (!Set.of("Easy", "Medium", "Hard").contains(difficulty)
            || !(row.get("isPaidOnly") instanceof Boolean premium))
          throw new IllegalArgumentException();
        if (!(row.get("topicTags") instanceof List<?> tags) || tags.size() > 40)
          throw new IllegalArgumentException();
        var normalized = new ArrayList<Tag>();
        var seen = new HashSet<String>();
        for (Object entry : tags) {
          if (!(entry instanceof Map<?, ?> tag)) throw new IllegalArgumentException();
          String key = text(tag.get("slug"), 100), name = text(tag.get("name"), 100);
          if (!key.matches("[a-z0-9]+(?:-[a-z0-9]+)*")) throw new IllegalArgumentException();
          if (seen.add(key)) normalized.add(new Tag(key, name));
        }
        boolean sql = normalized.stream().anyMatch(tag -> tag.slug().equals("database"));
        String topic =
            sql ? "Database" : normalized.isEmpty() ? "General" : normalized.getFirst().name();
        problems.add(
            new Problem(
                slug,
                externalId,
                title,
                difficulty,
                sql ? "SQL" : "DSA",
                topic,
                premium,
                List.copyOf(normalized)));
      }
      return new Page(n.intValue(), List.copyOf(problems));
    } catch (RuntimeException invalid) {
      throw new ProviderFailure(
          "Alfa returned invalid catalogue metadata. No rows from this page were applied.", 60);
    }
  }

  private static String text(Object value, int max) {
    if (!(value instanceof String s)
        || s.isBlank()
        || s.length() > max
        || s.chars().anyMatch(c -> c < 32 || c == 127)) throw new IllegalArgumentException();
    return s;
  }

  private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
    final CompletableFuture<byte[]> result = new CompletableFuture<>();
    final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    Flow.Subscription subscription;

    public CompletionStage<byte[]> getBody() {
      return result;
    }

    public void onSubscribe(Flow.Subscription value) {
      subscription = value;
      value.request(1);
    }

    public void onNext(List<ByteBuffer> chunks) {
      for (var chunk : chunks) {
        if (bytes.size() + chunk.remaining() > MAX_BYTES) {
          subscription.cancel();
          result.completeExceptionally(
              new IllegalStateException("Provider response exceeds metadata bounds"));
          return;
        }
        byte[] buffer = new byte[chunk.remaining()];
        chunk.get(buffer);
        bytes.writeBytes(buffer);
      }
      subscription.request(1);
    }

    public void onError(Throwable error) {
      result.completeExceptionally(error);
    }

    public void onComplete() {
      result.complete(bytes.toByteArray());
    }
  }
}
