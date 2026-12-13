package com.quavik;

import jakarta.validation.constraints.*;

public final class InterviewRequests {
  private InterviewRequests() {}

  public record Create(
      @Size(max = 100) String title,
      @NotNull @Pattern(regexp = "GUIDED|AI") String mode,
      @NotNull @Pattern(regexp = "JAVA|BACKEND|DESIGN|BEHAVIORAL|MIXED") String track,
      @NotNull @Min(1) @Max(8) Integer maxTurns,
      Boolean aiConsent,
      Boolean cameraTelemetryConsent,
      @Pattern(regexp = "LEGACY|SIMULATION") String format) {
    public Create(
        String title,
        String mode,
        String track,
        Integer maxTurns,
        Boolean aiConsent,
        Boolean cameraTelemetryConsent) {
      this(title, mode, track, maxTurns, aiConsent, cameraTelemetryConsent, null);
    }
  }

  public record Draft(
      @NotBlank @Size(max = 100) String expectedQuestionId,
      @NotNull @Min(0) @Max(7) Integer expectedQuestionPosition,
      @NotNull @Size(max = 6000) String answer,
      @NotNull @Size(max = 12000) String code) {}

  public record Answer(
      @NotNull
          @Pattern(
              regexp =
                  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
          String clientRequestId,
      @NotBlank @Size(max = 100) String expectedQuestionId,
      @NotNull @Min(0) @Max(7) Integer expectedQuestionPosition,
      @NotNull @Size(max = 6000) String answer,
      @NotNull @Size(max = 12000) String code) {}

  public record CameraSummary(
      @NotNull @Min(0) @Max(10000) Integer samples,
      @NotNull @Min(0) @Max(10000) Integer facePresentSamples,
      @NotNull @Min(0) @Max(10000) Integer multipleFacesSamples,
      @NotNull @Min(0) @Max(10000) Integer awaySamples,
      @NotNull @Min(0) @Max(10000) Integer movementEvents,
      @NotNull @Min(0) @Max(14400) Integer durationSeconds) {}

  public record Clarification(
      @NotNull
          @Pattern(
              regexp =
                  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")
          String clientRequestId,
      @NotBlank @Size(max = 100) String expectedQuestionId,
      @NotNull @Min(0) @Max(7) Integer expectedQuestionPosition,
      @Pattern(regexp = "NUDGE|CLARIFY") String kind,
      @NotBlank @Size(max = 2000) String message,
      @Size(max = 12000) String answer,
      @Size(max = 12000) String code) {}
}
