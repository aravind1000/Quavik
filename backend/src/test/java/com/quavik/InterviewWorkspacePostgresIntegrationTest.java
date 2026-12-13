package com.quavik;

import java.time.LocalDate;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.context.SpringBootTest;

/** Same HTTP/security/concurrency assertions against the explicitly disposable local PostgreSQL. */
@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_PG_QA_URL}",
      "spring.datasource.username=${QUAVIK_PG_QA_USER}",
      "spring.datasource.password=${QUAVIK_PG_QA_PASSWORD}",
      "quavik.content-path=../content/catalogue.json",
      "GEMINI_INTERVIEW_USER_DAILY_REQUESTS=3",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_REQUESTS=10",
      "GEMINI_INTERVIEW_USER_DAILY_TOKEN_BUDGET=1000000",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_TOKEN_BUDGET=10000000"
    })
@EnabledIfEnvironmentVariable(
    named = "QUAVIK_PG_QA_URL",
    matches = "jdbc:postgresql://127\\.0\\.0\\.1:55439/quavik_disposable_qa")
class InterviewWorkspacePostgresIntegrationTest extends InterviewWorkspaceIntegrationTest {
  @BeforeEach
  void useAnUnspentSyntheticQuotaDate() {
    // This opt-in database survives test JVMs. Preserve prior quota evidence rather than
    // resetting its real limits or spending a date left by an earlier disposable QA run.
    Object latest =
        db.one("select max(usage_day) as latest from interview_ai_global_usage").get("latest");
    if (latest != null) {
      LocalDate used = LocalDate.parse(latest.toString());
      if (!now.atOffset(ZoneOffset.UTC).toLocalDate().isAfter(used))
        now = used.plusDays(1).atTime(12, 0).toInstant(ZoneOffset.UTC);
    }
  }
}
