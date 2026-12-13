package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;

/** Pure TEST-fixture checks; this class never starts Spring, a server, a device or a provider. */
class GeminiStudioBrowserQaTest {
  @Test
  void questionContinuationRequiresItsMatchingAcceptedToolAndRunsOnlyOnce() {
    var queue = new GeminiStudioBrowserQa.FixtureToolQueue();
    var spoken = new java.util.concurrent.atomic.AtomicInteger();
    queue.await("rejected", spoken::incrementAndGet);
    queue.complete("rejected", Map.of("accepted", false));
    queue.complete("rejected", Map.of("accepted", true));
    assertEquals(0, spoken.get());
    queue.await("accepted", spoken::incrementAndGet);
    queue.complete("unrelated", Map.of("accepted", true));
    assertEquals(0, spoken.get());
    queue.complete("accepted", Map.of("accepted", true));
    queue.complete("accepted", Map.of("accepted", true));
    assertEquals(1, spoken.get());
    queue.await("closed", spoken::incrementAndGet);
    queue.clear();
    queue.complete("closed", Map.of("accepted", true));
    assertEquals(1, spoken.get());
  }

  @Test
  void questionTracksFrozenCompanyRoleAndTheActualScriptedAnswer() {
    var first =
        new GeminiStudioBrowserQa.FixtureDialogue(
            Map.of(
                "setup",
                Map.of("company", "Copper Finch", "role", "Backend engineer", "category", "TECH")));
    var second =
        new GeminiStudioBrowserQa.FixtureDialogue(
            Map.of(
                "setup",
                Map.of(
                    "company",
                    "Willow Harbor",
                    "role",
                    "Engineering manager",
                    "category",
                    "MANAGEMENT")));
    assertTrue(first.warmup().contains("Copper Finch"));
    assertTrue(first.warmup().contains("Backend engineer"));
    assertTrue(second.warmup().contains("Willow Harbor"));
    assertNotEquals(first.warmup(), second.warmup());
    String answer =
        "I chose an idempotency key and a unique database constraint to guard the retry boundary.";
    assertTrue(first.next(answer, 2).contains(first.quote(answer)));
    assertTrue(first.next(answer, 2).contains("Copper Finch"));
    assertTrue(first.next(answer, 2).contains("Backend engineer"));
    assertNotEquals(
        first.next(answer, 2),
        first.next(
            "I bounded the queue and measured rejected requests during an overload test.", 2));
    assertTrue(second.next(answer, 2).contains("decision, evidence and tradeoff"));
    assertEquals(140, first.quote("a".repeat(500)).length());
    assertFalse(first.quote("line1\nline2\u0000line3").contains("\n"));
  }

  @Test
  void missingOrUnrelatedEvidenceNeverGetsACriterionReference() {
    var rubric =
        List.of(
            Map.of("id", "code-boundary", "evidenceTypes", List.of("CODE")),
            Map.of("id", "diagram-boundary", "evidenceTypes", List.of("DIAGRAM")));
    var transcript =
        Map.of(
            "id",
            "transcript-one",
            "kind",
            "TRANSCRIPT",
            "text",
            "A spoken claim without any saved source code or diagram.");
    var result = GeminiStudioBrowserQa.fixtureReview(rubric, List.of(transcript));
    for (var raw : (List<?>) result.get("criteria")) {
      var criterion = InterviewStudioService.map(raw);
      assertEquals(List.of(), criterion.get("evidenceIds"));
      assertEquals(0, criterion.get("score"));
    }
    assertFalse(
        GeminiStudioBrowserQa.usableFixtureEvidence(
            Map.of("kind", "CODE", "text", "{\"language\":\"java\",\"code\":\"\"}")));
    assertFalse(
        GeminiStudioBrowserQa.usableFixtureEvidence(
            Map.of(
                "kind",
                "WHITEBOARD",
                "text",
                "{\"board\":{\"objects\":[]},\"explanation\":\"\"}")));
  }

  @Test
  void matchingSavedArtifactsAreReferencedWithoutClaimingExecutionOrRealScoring() {
    var result =
        GeminiStudioBrowserQa.fixtureReview(
            List.of(
                Map.of("id", "code-boundary", "evidenceTypes", List.of("CODE")),
                Map.of("id", "diagram-boundary", "evidenceTypes", List.of("DIAGRAM"))),
            List.of(
                Map.of(
                    "id",
                    "code-one",
                    "kind",
                    "CODE",
                    "text",
                    "{\"language\":\"javascript\",\"code\":\"console.log(42)\"}"),
                Map.of(
                    "id",
                    "board-one",
                    "kind",
                    "WHITEBOARD",
                    "text",
                    "{\"board\":{\"objects\":[{\"type\":\"text\",\"text\":\"Queue\"}]}}")));
    var rows = (List<?>) result.get("criteria");
    assertEquals(List.of("code-one"), InterviewStudioService.map(rows.get(0)).get("evidenceIds"));
    assertEquals(List.of("board-one"), InterviewStudioService.map(rows.get(1)).get("evidenceIds"));
    assertTrue(result.get("summary").toString().contains("TEST ONLY"));
    assertTrue(
        InterviewStudioService.map(rows.get(0))
            .get("rationale")
            .toString()
            .contains("not quality"));
  }
}
