package com.quavik;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.OffsetDateTime;
import java.util.List;

public final class AdminStudioRequests {
  private AdminStudioRequests() {}

  public record Campaign(
      @Min(1) Integer expectedVersion,
      @NotNull @Pattern(regexp = "ANNOUNCEMENT|EVENT|OFFER") String kind,
      @NotBlank @Size(max = 180) String title,
      @NotNull @Size(max = 500) String summary,
      @NotNull @Size(max = 20000) String body,
      @NotNull @Pattern(regexp = "ANNOUNCEMENT|BANNER|HOME|DASHBOARD|PRICING") String placement,
      @NotNull @Size(max = 80) String ctaLabel,
      @NotNull @Size(max = 2000) String ctaUrl,
      OffsetDateTime startsAt,
      OffsetDateTime endsAt,
      OffsetDateTime eventAt,
      @NotNull @Size(max = 80) String offerCode,
      @NotNull @Size(max = 180) String offerLabel,
      @Min(-1000) @Max(1000) int priority,
      @NotNull @Pattern(regexp = "DRAFT|PUBLISHED|ARCHIVED") String publication) {}

  public record Faq(
      @NotBlank @Size(max = 200) String question, @NotBlank @Size(max = 3000) String answer) {}

  public record Link(
      @NotBlank @Size(max = 80) String label, @NotBlank @Size(max = 2000) String url) {}

  public record Site(
      @NotNull @Min(0) Integer expectedVersion,
      @NotBlank @Size(max = 80) String brandName,
      @NotBlank @Size(max = 180) String tagline,
      @NotNull @Size(max = 120) String heroEyebrow,
      @NotNull @Size(max = 180) String heroHeadline,
      @NotNull @Size(max = 2000) String heroDescription,
      @NotNull @Size(max = 80) String heroCtaLabel,
      @NotNull @Size(max = 2000) String heroCtaUrl,
      @NotNull @Size(max = 80) String secondaryCtaLabel,
      @NotNull @Size(max = 2000) String secondaryCtaUrl,
      @NotNull @Email @Size(max = 254) String contactEmail,
      @NotNull @Size(max = 2000) String contactUrl,
      @NotNull @Size(max = 500) String footerText,
      @NotNull @Size(max = 20) List<@NotNull @Valid Faq> faqs,
      @NotNull @Size(max = 12) List<@NotNull @Valid Link> footerLinks) {}

  public record Section(
      @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{1,100}") String id,
      @NotBlank @Size(max = 180) String title,
      @NotNull @Size(max = 1000) String description,
      @NotNull @Size(max = 300) List<@NotBlank @Size(max = 100) String> contentIds) {}

  public record Roadmap(
      @NotNull @Min(1) Integer expectedVersion,
      @NotBlank @Size(max = 180) String title,
      @NotBlank @Size(max = 5000) String description,
      @NotNull @Size(min = 1, max = 30) List<@NotNull @Valid Section> sections) {}

  public record Pack(
      @NotNull @Min(1) Integer expectedVersion,
      @NotBlank @Size(max = 180) String title,
      @Min(100) @Max(10000000) int priceMinor,
      @NotNull @Pattern(regexp = "USD|INR|EUR|GBP") String currency) {}

  public record Daily(
      @Min(1) Integer expectedVersion, @NotBlank @Size(max = 100) String contentId) {}
}
