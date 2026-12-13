package com.quavik;

import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.type.classreading.MetadataReader;
import org.springframework.core.type.classreading.MetadataReaderFactory;

/** Disposable browser QA bootstrap: deliberately excluded from the packaged application. */
public final class RazorpayBrowserQa {
  private RazorpayBrowserQa() {}

  public static void main(String[] args) {
    if (args.length != 0
        || !"true".equals(System.getenv("QUAVIK_PAYMENTS_QA"))
        || !"http://127.0.0.1:8081".equals(System.getenv("QA_API_URL"))
        || !"http://127.0.0.1:4173".equals(System.getenv("UI_BASE_URL")))
      throw new IllegalStateException("Payment browser QA requires explicit disposable origins");
    Path root = Path.of("").toAbsolutePath().normalize();
    if (!Files.isRegularFile(root.resolve("content/catalogue.json"))) root = root.getParent();
    if (root == null || !Files.isRegularFile(root.resolve("content/catalogue.json")))
      throw new IllegalStateException("Start payment browser QA from the repository or backend");
    Map<String, Object> fixed = new LinkedHashMap<>();
    fixed.put("server.address", "127.0.0.1");
    fixed.put("server.port", "8081");
    fixed.put("server.servlet.session.cookie.secure", "false");
    fixed.put(
        "spring.datasource.url",
        "jdbc:h2:mem:razorpay_browser_qa;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;"
            + "DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1");
    fixed.put("spring.datasource.username", "sa");
    fixed.put("spring.datasource.password", "");
    fixed.put("quavik.development", "true");
    fixed.put("quavik.content-path", root.resolve("content/catalogue.json").toString());
    fixed.put("quavik.labs-path", root.resolve("labs").toString());
    fixed.put("quavik.public-url", "http://127.0.0.1:4173");
    fixed.put("quavik.razorpay.mode", "TEST");
    fixed.put("quavik.razorpay.live-enabled", "false");
    fixed.put("management.health.mail.enabled", "false");
    SpringApplication app =
        new SpringApplication(QuavikApplication.class, LocalPaymentConfiguration.class);
    app.setAdditionalProfiles("dev", "native-dev");
    app.addInitializers(
        context -> {
          context
              .getEnvironment()
              .getPropertySources()
              .addFirst(new MapPropertySource("fixed-disposable-payment-browser-qa", fixed));
          context
              .getBeanFactory()
              .registerSingleton(
                  "browserQaExcludeOtherTestComponents", new QaTestComponentFilter());
        });
    app.run();
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class LocalPaymentConfiguration {
    @Bean
    @Primary
    PaymentProvider browserQaPaymentProvider(AppProperties app, Db db, Clock clock) {
      RazorpayProperties keys =
          new RazorpayProperties(
              "TEST",
              "rzp_test_QuavikBrowserQa",
              "quavik-browser-qa-api-secret-not-a-real-key",
              "quavik-browser-qa-webhook-secret-not-a-real-key",
              false);
      return new RazorpayPaymentProvider(
          keys, app, db, clock, URI.create("http://127.0.0.1:5140/v1/"));
    }
  }

  // SpringApplication does not install SpringBootTest's component-scan filter.
  // Exclude unrelated test clocks/configurations while explicitly loading ours above.
  static final class QaTestComponentFilter extends TypeExcludeFilter {
    @Override
    public boolean match(MetadataReader reader, MetadataReaderFactory factory) {
      var annotations = reader.getAnnotationMetadata();
      return annotations.hasAnnotation(TestConfiguration.class.getName())
          || annotations.hasMetaAnnotation("org.springframework.boot.test.context.TestComponent");
    }

    @Override
    public boolean equals(Object other) {
      return other instanceof QaTestComponentFilter;
    }

    @Override
    public int hashCode() {
      return QaTestComponentFilter.class.hashCode();
    }
  }
}
