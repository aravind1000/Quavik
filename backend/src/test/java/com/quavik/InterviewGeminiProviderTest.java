package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.*;
import org.junit.jupiter.api.*;
import tools.jackson.databind.json.JsonMapper;

/**
 * Adapter tests use a declared gateway double; the SDK boundary has independent transport tests.
 */
class InterviewGeminiProviderTest {
  Db db = new Db(null, JsonMapper.builder().build());
  GeminiInterviewGateway gateway;
  InterviewGeminiProvider provider;

  @BeforeEach
  void setup() {
    gateway = mock(GeminiInterviewGateway.class);
    when(gateway.configured()).thenReturn(true);
    when(gateway.model()).thenReturn("gemini-test-model");
    provider = new InterviewGeminiProvider(gateway, db);
  }

  InterviewProvider.Input input() {
    return new InterviewProvider.Input(
        "Explain a controlled interleaving",
        List.of("State the invariant"),
        "Use a latch and inspect the final state.",
        "class Service {}",
        Map.of("notes", "Shared state"),
        List.of(Map.of("question", "Prior question", "answer", "Prior learner answer")));
  }

  Map<String, Object> assessment() {
    return Map.of(
        "summary",
        "State what the evidence establishes.",
        "strengths",
        List.of("Concrete sequence"),
        "improvements",
        List.of("State invariant"),
        "nextSteps",
        List.of("Test another process"),
        "followUpQuestion",
        "What changes across processes?",
        "followUpRubric",
        List.of("Shared boundary"),
        "followUpExample",
        "A database constraint can express a shared invariant; failure recovery remains explicit.");
  }

  InterviewProvider.ClarificationInput clarification() {
    return new InterviewProvider.ClarificationInput(
        "Booking invariant",
        List.of("Shared database enforcement"),
        "NUDGE",
        "Probe my approach",
        "A database unique key",
        "class Service {}",
        Map.of("diagramLabels", List.of("Database")),
        List.of(),
        List.of());
  }

  InterviewProvider.RoundInput round() {
    return new InterviewProvider.RoundInput(
        1,
        "Technical practice",
        List.of(
            new InterviewProvider.RoundCriterion(
                "invariant", "State invariant", "Shared boundary", true)),
        List.of(Map.of("position", 0, "answer", "Shared invariant", "code", "class Main {}")),
        Map.of("notes", "Private diagram"));
  }

  void output(Map<String, Object> output) {
    when(gateway.structured(anyString(), anyMap(), anyMap(), anyList())).thenReturn(output);
  }

  @Test
  void sharedGeminiGatewayIsTheOnlyGenerationBoundary() {
    assertTrue(provider.configured());
    assertEquals("gemini-test-model", provider.model());
    var request = provider.payload(input());
    assertEquals(Set.of("instruction", "input", "schema"), request.keySet());
    String text = db.stringify(request);
    for (String forbidden :
        List.of(
            "api.openai.com",
            "/responses",
            "reasoning",
            "previous_response_id",
            "camera",
            "API_KEY")) assertFalse(text.contains(forbidden));
    output(assessment());
    assertEquals("What changes across processes?", provider.assess(input()).followUpQuestion());
    verify(gateway)
        .structured(
            eq(request.get("instruction").toString()),
            eq((Map<String, Object>) request.get("input")),
            eq((Map<String, Object>) request.get("schema")),
            eq(List.of()));
  }

  @Test
  void typedContextIsMinimizedAndNoCameraOrCredentialsAreInvented() {
    var request = provider.payload(input());
    @SuppressWarnings("unchecked")
    var supplied = (Map<String, Object>) request.get("input");
    assertEquals(
        Set.of("question", "rubric", "answer", "code", "workspace", "recentConversation"),
        supplied.keySet());
    assertEquals(input().answer(), supplied.get("answer"));
    assertEquals(input().code(), supplied.get("code"));
    assertFalse(db.stringify(supplied).contains("camera"));
    assertEquals(false, ((Map<?, ?>) request.get("schema")).get("additionalProperties"));
  }

  @Test
  void assessmentRejectsExtraScoresEmptyRubricAndOversizedFields() {
    var extra = new LinkedHashMap<>(assessment());
    extra.put("hiringScore", 99);
    output(extra);
    assertEquals(
        "INVALID_RESPONSE",
        assertThrows(InterviewProvider.Failure.class, () -> provider.assess(input())).code);
    var missing = new LinkedHashMap<>(assessment());
    missing.put("followUpRubric", List.of());
    output(missing);
    assertThrows(InterviewProvider.Failure.class, () -> provider.assess(input()));
    var large = new LinkedHashMap<>(assessment());
    large.put("summary", "x".repeat(1401));
    output(large);
    assertThrows(InterviewProvider.Failure.class, () -> provider.assess(input()));
  }

  @Test
  void unavailableGatewayCannotCallAnAlternativeProvider() {
    when(gateway.configured()).thenReturn(false);
    assertFalse(provider.configured());
    assertEquals(
        "UNAVAILABLE",
        assertThrows(InterviewProvider.Failure.class, () -> provider.assess(input())).code);
    verify(gateway, never()).structured(anyString(), anyMap(), anyMap(), anyList());
  }

  @Test
  void safeFailuresRemainSpecificAndPrivateProviderMessagesStayHidden() {
    for (String code :
        List.of(
            "PROVIDER_QUOTA",
            "PROVIDER_AUTH",
            "PROVIDER_RATE_LIMIT",
            "PROVIDER_TIMEOUT",
            "PROVIDER_CONFIGURATION",
            "REFUSED",
            "INTERRUPTED",
            "INCOMPLETE")) {
      doThrow(new InterviewProvider.Failure(code))
          .when(gateway)
          .structured(anyString(), anyMap(), anyMap(), anyList());
      var failure =
          assertThrows(InterviewProvider.Failure.class, () -> provider.clarify(clarification()));
      assertEquals(code, failure.code);
      assertEquals("Interview provider unavailable", failure.getMessage());
      assertNull(failure.getCause());
    }
    doThrow(new RuntimeException("Private provider details"))
        .when(gateway)
        .structured(anyString(), anyMap(), anyMap(), anyList());
    assertEquals(
        "UNAVAILABLE",
        assertThrows(InterviewProvider.Failure.class, () -> provider.clarify(clarification()))
            .code);
  }

  @Test
  void clarificationUsesCurrentDraftAndOnlyBoundedAdvisoryOutput() {
    var request = provider.clarificationPayload(clarification());
    @SuppressWarnings("unchecked")
    var supplied = (Map<String, Object>) request.get("input");
    assertEquals("NUDGE", supplied.get("requestKind"));
    assertEquals(clarification().answer(), supplied.get("answerDraft"));
    assertFalse(db.stringify(supplied).contains("modelAnswer"));
    output(
        Map.of(
            "message",
            "Explain one sequence.",
            "question",
            "Where is the invariant enforced?",
            "focusPoints",
            List.of("Shared state")));
    assertEquals("Where is the invariant enforced?", provider.clarify(clarification()).question());
  }

  @Test
  void malformedClarificationDoesNotBecomeSuccessfulFeedback() {
    output(
        Map.of(
            "message",
            "Example",
            "question",
            "Probe",
            "focusPoints",
            List.of(),
            "emotion",
            "calm"));
    assertEquals(
        "INVALID_RESPONSE",
        assertThrows(InterviewProvider.Failure.class, () -> provider.clarify(clarification()))
            .code);
    output(Map.of("message", "", "question", "Probe", "focusPoints", List.of()));
    assertThrows(InterviewProvider.Failure.class, () -> provider.clarify(clarification()));
    output(
        Map.of("message", "Example", "question", "Probe", "focusPoints", List.of("x".repeat(401))));
    assertThrows(InterviewProvider.Failure.class, () -> provider.clarify(clarification()));
  }

  @Test
  void roundSchemaRequestsSkillEvidenceWithoutEmploymentDecisions() {
    var request = provider.roundPayload(round());
    String input = db.stringify(request.get("input"));
    assertTrue(input.contains("Private diagram"));
    assertFalse(input.contains("camera"));
    assertFalse(input.contains("SIMULATED_OFFER"));
    var schema = (Map<?, ?>) request.get("schema");
    assertEquals(false, schema.get("additionalProperties"));
    assertEquals(Set.of("summary", "criteria"), ((Map<?, ?>) schema.get("properties")).keySet());
  }

  @Test
  void roundCitationsAreTypedAndExtraDecisionsRejected() {
    var evidence =
        Map.of(
            "criterionId",
            "invariant",
            "rating",
            "DEMONSTRATED",
            "evidence",
            "An explicit shared constraint was discussed.",
            "questionPositions",
            List.of(0));
    output(Map.of("summary", "Practice evidence only.", "criteria", List.of(evidence)));
    assertEquals("DEMONSTRATED", provider.reviewRound(round()).criteria().getFirst().rating());
    var extra =
        new LinkedHashMap<String, Object>(
            Map.of("summary", "Practice evidence only.", "criteria", List.of(evidence)));
    extra.put("employmentDecision", "HIRED");
    output(extra);
    assertThrows(InterviewProvider.Failure.class, () -> provider.reviewRound(round()));
    var fractional = new LinkedHashMap<>(evidence);
    fractional.put("questionPositions", List.of(0.5));
    output(Map.of("summary", "Invalid citation", "criteria", List.of(fractional)));
    assertThrows(InterviewProvider.Failure.class, () -> provider.reviewRound(round()));
  }

  @Test
  void nullOrOversizedGatewayOutputAndInvalidQuotaConfigurationAreRejected() {
    when(gateway.structured(anyString(), anyMap(), anyMap(), anyList())).thenReturn(null);
    assertThrows(InterviewProvider.Failure.class, () -> provider.assess(input()));
    output(Map.of("summary", "x".repeat(65537)));
    assertThrows(InterviewProvider.Failure.class, () -> provider.assess(input()));
    assertThrows(
        IllegalArgumentException.class,
        () -> new InterviewSettings("", "invalid model", 20, 200, 100000, 1000000));
    assertThrows(
        IllegalArgumentException.class,
        () -> new InterviewSettings("", "gemini-test-model", 0, 200, 100000, 1000000));
    assertEquals(8192, InterviewSettings.OUTPUT_TOKENS);
  }
}
