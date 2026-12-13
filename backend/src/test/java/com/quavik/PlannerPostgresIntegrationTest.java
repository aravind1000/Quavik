package com.quavik;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** The same HTTP/domain invariants run on the explicitly owned disposable PostgreSQL cluster. */
@SpringBootTest(properties = "quavik.content-path=../content/catalogue.json")
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
@Import(PlannerIntegrationTest.TimeConfig.class)
@EnabledIfEnvironmentVariable(
    named = "QUAVIK_PG_QA_URL",
    matches = "jdbc:postgresql://127\\.0\\.0\\.1:55439/quavik_disposable_qa")
class PlannerPostgresIntegrationTest extends PlannerIntegrationTest {
  @Test
  void plannerUsesTheRealOwnedPostgresqlDatabase() {
    var metadata = db.one("select version() as version,current_database() as database");
    org.junit.jupiter.api.Assertions.assertTrue(
        metadata.get("version").toString().startsWith("PostgreSQL"));
    assertEquals("quavik_disposable_qa", metadata.get("database"));
  }

  @DynamicPropertySource
  static void postgres(DynamicPropertyRegistry registry) {
    assertEquals(
        "jdbc:postgresql://127.0.0.1:55439/quavik_disposable_qa",
        System.getenv("QUAVIK_PG_QA_URL"));
    assertEquals("quavik_qa", System.getenv("QUAVIK_PG_QA_USER"));
    registry.add("spring.datasource.url", () -> System.getenv("QUAVIK_PG_QA_URL"));
    registry.add("spring.datasource.username", () -> System.getenv("QUAVIK_PG_QA_USER"));
    registry.add("spring.datasource.password", () -> System.getenv("QUAVIK_PG_QA_PASSWORD"));
    registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
  }
}
