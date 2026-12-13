package com.quavik;

import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.*;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.type.classreading.*;

/** Explicit in-process Gemini gateway failure fixture, with no SDK/provider network calls. */
public final class InterviewClarificationBrowserQa {
  private InterviewClarificationBrowserQa() {}

  public static void main(String[] args) {
    if (args.length != 0
        || !"true".equals(System.getenv("QUAVIK_INTERVIEW_QA"))
        || !"http://127.0.0.1:8081".equals(System.getenv("QA_API_URL"))
        || !"http://127.0.0.1:4173".equals(System.getenv("UI_BASE_URL")))
      throw new IllegalStateException("Interview QA requires exact disposable origins");
    Path root = Path.of("").toAbsolutePath().normalize();
    if (!Files.isRegularFile(root.resolve("content/catalogue.json"))) root = root.getParent();
    if (root == null || !Files.isRegularFile(root.resolve("content/catalogue.json")))
      throw new IllegalStateException("Unknown QA workspace");
    var fixed = new LinkedHashMap<String, Object>();
    fixed.put("server.address", "127.0.0.1");
    fixed.put("server.port", "8081");
    fixed.put(
        "spring.datasource.url",
        "jdbc:h2:mem:interview_clarification_browser_qa;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1");
    fixed.put("spring.datasource.username", "sa");
    fixed.put("spring.datasource.password", "");
    fixed.put("quavik.development", true);
    fixed.put("quavik.content-path", root.resolve("content/catalogue.json").toString());
    fixed.put("quavik.labs-path", root.resolve("labs").toString());
    fixed.put("quavik.public-url", "http://127.0.0.1:4173");
    fixed.put("quavik.razorpay.mode", "TEST");
    fixed.put("quavik.razorpay.live-enabled", false);
    fixed.put("quavik.razorpay.key-id", "");
    fixed.put("quavik.razorpay.key-secret", "");
    fixed.put("quavik.razorpay.webhook-secret", "");
    fixed.put("GEMINI_API_KEY", "");
    fixed.put("GEMINI_INTERVIEW_ENABLED", false);
    fixed.put("management.health.mail.enabled", false);
    fixed.put("spring.mail.host", "");
    var app = new SpringApplication(QuavikApplication.class, QaConfiguration.class);
    app.setAdditionalProfiles("dev", "native-dev");
    app.addInitializers(
        c -> {
          c.getEnvironment()
              .getPropertySources()
              .addFirst(new MapPropertySource("fixed-interview-gateway-qa", fixed));
          c.getBeanFactory().registerSingleton("excludeOtherQaConfiguration", new QaFilter());
        });
    app.run();
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class QaConfiguration {
    @Bean(destroyMethod = "close")
    @Primary
    QuotaGateway quotaGateway() throws Exception {
      return new QuotaGateway();
    }
  }

  static final class QuotaGateway implements GeminiInterviewGateway, AutoCloseable {
    final AtomicInteger requests = new AtomicInteger();
    final HttpServer server;

    QuotaGateway() throws Exception {
      server = HttpServer.create(new InetSocketAddress("127.0.0.1", 5141), 8);
      server.createContext(
          "/qa/health",
          e -> {
            if (!e.getRequestMethod().equals("GET")
                || !e.getRequestURI().toString().equals("/qa/health")) {
              e.sendResponseHeaders(404, -1);
              e.close();
              return;
            }
            byte[] body =
                ("{\"qaOnly\":true,\"realProvider\":false,\"provider\":\"TEST_ONLY_GEMINI_GATEWAY\",\"requests\":"
                        + requests.get()
                        + "}")
                    .getBytes(StandardCharsets.UTF_8);
            e.getResponseHeaders().set("Content-Type", "application/json");
            e.getResponseHeaders().set("Cache-Control", "no-store");
            e.sendResponseHeaders(200, body.length);
            try (var out = e.getResponseBody()) {
              out.write(body);
            }
          });
      server.start();
    }

    public boolean configured() {
      return true;
    }

    public String model() {
      return "gemini-test-quota-gateway";
    }

    public Map<String, Object> structured(
        String instructions,
        Map<String, Object> input,
        Map<String, Object> schema,
        List<Image> images) {
      requests.incrementAndGet();
      throw new InterviewProvider.Failure("PROVIDER_QUOTA");
    }

    public void close() {
      server.stop(0);
    }
  }

  static final class QaFilter extends TypeExcludeFilter {
    public boolean match(MetadataReader r, MetadataReaderFactory f) {
      var m = r.getAnnotationMetadata();
      return m.hasAnnotation(TestConfiguration.class.getName())
          || m.hasMetaAnnotation("org.springframework.boot.test.context.TestComponent");
    }

    public boolean equals(Object other) {
      return other instanceof QaFilter;
    }

    public int hashCode() {
      return QaFilter.class.hashCode();
    }
  }
}
