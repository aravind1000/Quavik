package com.quavik;

import jakarta.validation.constraints.*;

public final class ProfileRequests {
  private ProfileRequests() {}

  public record Update(
      @NotNull Object expectedVersion,
      @NotBlank @Size(max = 80) String displayName,
      @NotBlank @Size(max = 80) String timezone,
      @NotNull @Size(max = 30) String handle,
      @NotNull @Size(max = 120) String headline,
      @NotNull @Size(max = 600) String bio,
      @NotNull @Size(max = 100) String location,
      @NotNull @Size(max = 2000) String githubUrl,
      @NotNull @Size(max = 2000) String linkedinUrl,
      @NotNull @Size(max = 2000) String websiteUrl,
      @NotNull @Pattern(regexp = "BLUE|VIOLET|TEAL|AMBER|CORAL|SLATE") String avatarColor,
      @NotNull Boolean isPublic,
      @NotNull Boolean showActivity,
      @NotNull Boolean showStats) {}
}
