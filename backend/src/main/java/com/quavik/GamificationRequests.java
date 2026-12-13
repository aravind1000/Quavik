package com.quavik;

import jakarta.validation.constraints.*;

public final class GamificationRequests {
  private GamificationRequests() {}

  public record Preferences(
      @NotNull Object expectedVersion,
      @NotNull @Size(max = 24) String alias,
      @NotNull Boolean optedIn,
      @Size(max = 32) String equippedTitle) {}

  public record Invite(@Min(1) @Max(7) Integer expiresInDays) {}

  public record Token(@NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{43}") String token) {}

  public record Challenge(
      @NotBlank @Pattern(regexp = "[a-f0-9-]{36}") String friendshipId,
      @NotBlank @Pattern(regexp = "DUEL|COOPERATIVE") String mode,
      @NotNull @Min(1) @Max(14) Integer durationDays,
      @NotNull @Min(1) @Max(14) Integer goalDays,
      @NotBlank @Pattern(regexp = "[a-fA-F0-9-]{36}") String clientRequestId,
      @Size(max = 100) String title) {}
}
