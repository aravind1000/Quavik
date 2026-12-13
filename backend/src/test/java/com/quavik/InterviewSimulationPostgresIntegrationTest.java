package com.quavik;

import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_PG_QA_URL}",
      "spring.datasource.username=${QUAVIK_PG_QA_USER}",
      "spring.datasource.password=${QUAVIK_PG_QA_PASSWORD}",
      "quavik.content-path=../content/catalogue.json",
      "GEMINI_INTERVIEW_USER_DAILY_REQUESTS=20",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_REQUESTS=200",
      "GEMINI_INTERVIEW_USER_DAILY_TOKEN_BUDGET=1000000",
      "GEMINI_INTERVIEW_GLOBAL_DAILY_TOKEN_BUDGET=10000000"
    })
@EnabledIfEnvironmentVariable(
    named = "QUAVIK_PG_QA_URL",
    matches = "jdbc:postgresql://127\\.0\\.0\\.1:55439/quavik_disposable_qa")
class InterviewSimulationPostgresIntegrationTest extends InterviewSimulationIntegrationTest {}
