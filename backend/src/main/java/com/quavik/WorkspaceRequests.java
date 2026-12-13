package com.quavik;

import jakarta.validation.constraints.*;
import java.util.List;

public final class WorkspaceRequests {
  private WorkspaceRequests() {}

  public record ListWrite(
      @NotBlank @Size(max = 100) String title,
      @Size(max = 2000) String description,
      @Size(max = 200)
          List<@NotBlank @Pattern(regexp = "[a-z0-9][a-z0-9-]{1,99}") String> contentIds) {}

  public record ListItems(
      @NotNull @Size(max = 200)
          List<@NotBlank @Pattern(regexp = "[a-z0-9][a-z0-9-]{1,99}") String> contentIds) {}

  public record AddItem(
      @NotBlank @Pattern(regexp = "[a-z0-9][a-z0-9-]{1,99}") String contentId,
      @Min(0) @Max(199) Integer position) {}

  public record SnippetWrite(
      @NotBlank @Size(max = 100) String title,
      @NotBlank @Size(max = 64) @SnippetLanguages.Supported String language,
      @NotNull @Size(max = 100000) String code,
      @Size(max = 2000) String description,
      @Size(max = 100) String contentId,
      @Size(max = 8) List<@NotBlank @Size(max = 24) String> tags) {}

  public record BugWrite(
      @NotBlank @Size(max = 120) String title,
      @Size(max = 16000) String description,
      @NotBlank @Pattern(regexp = "OPEN|INVESTIGATING|RESOLVED") String status,
      @Size(max = 100) String contentId,
      @Size(max = 16000) String rootCause,
      @Size(max = 16000) String resolution) {}

  public record Pins(
      @NotNull @Size(max = 5)
          List<@NotNull @Pattern(regexp = "DSA|SQL|LESSON|DESIGN|INCIDENT") String> subjects) {}

  public record FocusStart(
      @Size(max = 120) String label,
      @NotNull @Min(5) @Max(120) Integer plannedMinutes,
      @Size(max = 100) String contentId,
      @Size(max = 36) String clientRequestId,
      @Size(max = 36) String routineId) {
    public FocusStart(String label, Integer plannedMinutes, String contentId) {
      this(label, plannedMinutes, contentId, null, null);
    }
  }
}
