package com.quavik;

import java.util.List;
import java.util.Map;

public interface InterviewProvider {
  boolean configured();

  String model();

  Assessment assess(Input input);

  default Interjection clarify(ClarificationInput input) {
    throw new Failure("UNAVAILABLE");
  }

  default RoundAssessment reviewRound(RoundInput input) {
    throw new Failure("UNAVAILABLE");
  }

  record RoundCriterion(String id, String title, String description, boolean required) {}

  record RoundInput(
      int roundNumber,
      String title,
      List<RoundCriterion> criteria,
      List<Map<String, Object>> answers,
      Map<String, Object> workspace) {}

  record CriterionEvidence(
      String criterionId, String rating, String evidence, List<Integer> questionPositions) {}

  record RoundAssessment(String summary, List<CriterionEvidence> criteria) {}

  record Input(
      String prompt,
      List<String> rubric,
      String answer,
      String code,
      Map<String, Object> workspace,
      List<Map<String, Object>> context) {
    public Input(String prompt, List<String> rubric, String answer, String code) {
      this(prompt, rubric, answer, code, Map.of(), List.of());
    }
  }

  record ClarificationInput(
      String prompt,
      List<String> rubric,
      String kind,
      String message,
      String answer,
      String code,
      Map<String, Object> workspace,
      List<Map<String, Object>> context,
      List<Map<String, Object>> clarifications) {}

  record Interjection(String message, String question, List<String> focusPoints) {
    Map<String, Object> response() {
      return Map.of(
          "message",
          message,
          "question",
          question,
          "focusPoints",
          focusPoints,
          "label",
          "AI interviewer suggestion; advisory, not test results");
    }
  }

  record Assessment(
      String summary,
      List<String> strengths,
      List<String> improvements,
      List<String> nextSteps,
      String followUpQuestion,
      List<String> followUpRubric,
      String followUpExample) {
    Map<String, Object> feedback() {
      return Map.of(
          "summary",
          summary,
          "strengths",
          strengths,
          "improvements",
          improvements,
          "nextSteps",
          nextSteps,
          "label",
          "AI suggestions: advisory, not test results");
    }
  }

  final class Failure extends RuntimeException {
    private static final java.util.Set<String> SAFE_CODES =
        java.util.Set.of(
            "UNAVAILABLE",
            "REFUSED",
            "INTERRUPTED",
            "INCOMPLETE",
            "INVALID_RESPONSE",
            "PROVIDER_AUTH",
            "PROVIDER_RATE_LIMIT",
            "PROVIDER_QUOTA",
            "PROVIDER_MODEL",
            "PROVIDER_CONFIGURATION",
            "PROVIDER_TIMEOUT",
            "PROVIDER_CONTEXT_LIMIT");
    final String code;

    public Failure(String code) {
      super("Interview provider unavailable");
      this.code = safeCode(code);
    }

    static String safeCode(String code) {
      return code != null && SAFE_CODES.contains(code) ? code : "UNAVAILABLE";
    }
  }
}
