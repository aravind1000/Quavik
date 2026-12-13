package com.quavik;

import static com.quavik.AuthController.user;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class ReferenceFeaturesController {
  private final ReferenceFeaturesService service;

  public ReferenceFeaturesController(ReferenceFeaturesService service) {
    this.service = service;
  }

  record Answer(
      @NotNull @Min(0) @Max(3) @Digits(integer = 1, fraction = 0) BigDecimal selected,
      @Min(1) @Digits(integer = 6, fraction = 0) BigDecimal version) {}

  record Post(
      @NotBlank @Size(min = 3, max = 160) String title,
      @NotBlank @Size(min = 10, max = 12000) String body,
      @NotBlank String category,
      @Size(max = 100) String company,
      @NotNull @AssertTrue Boolean publicationConsent) {}

  record Comment(@NotBlank @Size(max = 4000) String body) {}

  record Report(@NotBlank @Size(max = 1000) String reason) {}

  record Review(@NotBlank String type, @NotBlank String status, @Size(max = 500) String note) {}

  record Ticket(
      @NotBlank @Size(min = 3, max = 160) String subject,
      @NotBlank @Size(min = 10, max = 5000) String message) {}

  record Reply(@NotBlank String status, @Size(max = 5000) String reply) {}

  @GetMapping("/aptitude/questions")
  Map<String, Object> questions(
      @RequestParam(defaultValue = "") String section, @RequestParam(defaultValue = "") String q) {
    return service.questions(section, q);
  }

  @GetMapping("/aptitude/questions/{id}")
  Map<String, Object> question(@PathVariable String id) {
    return service.questionDetail(id);
  }

  @PostMapping("/aptitude/questions/{id}/attempts")
  Map<String, Object> answer(
      Authentication auth, @PathVariable String id, @Valid @RequestBody Answer body) {
    return service.answer(
        user(auth),
        id,
        body.selected().intValueExact(),
        body.version() == null ? null : body.version().intValueExact());
  }

  @GetMapping("/aptitude/attempts")
  List<Map<String, Object>> attempts(Authentication auth) {
    return service.aptitudeHistory(user(auth));
  }

  @GetMapping("/community/posts")
  Map<String, Object> posts(
      @RequestParam(defaultValue = "") String category,
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "0") int page) {
    return service.publicPosts(category, q, page);
  }

  @GetMapping("/community/posts/{id}")
  Map<String, Object> post(Authentication auth, @PathVariable String id) {
    return service.post(id, auth);
  }

  @GetMapping("/community/mine")
  List<Map<String, Object>> ownPosts(Authentication auth) {
    return service.ownPosts(user(auth));
  }

  @PostMapping("/community/posts")
  Map<String, Object> createPost(Authentication auth, @Valid @RequestBody Post body) {
    return service.savePost(
        user(auth),
        null,
        body.category(),
        body.title(),
        body.body(),
        Objects.requireNonNullElse(body.company(), ""));
  }

  @PutMapping("/community/posts/{id}")
  Map<String, Object> savePost(
      Authentication auth, @PathVariable String id, @Valid @RequestBody Post body) {
    return service.savePost(
        user(auth),
        id,
        body.category(),
        body.title(),
        body.body(),
        Objects.requireNonNullElse(body.company(), ""));
  }

  @DeleteMapping("/community/posts/{id}")
  Map<String, Object> deletePost(Authentication auth, @PathVariable String id) {
    service.deletePost(user(auth), id);
    return Map.of("deleted", true);
  }

  @PostMapping("/community/posts/{id}/comments")
  Map<String, Object> comment(
      Authentication auth, @PathVariable String id, @Valid @RequestBody Comment body) {
    return service.comment(user(auth), id, body.body());
  }

  @PostMapping("/community/posts/{id}/reports")
  Map<String, Object> report(
      Authentication auth, @PathVariable String id, @Valid @RequestBody Report body) {
    service.report(user(auth), id, body.reason());
    return Map.of("recorded", true);
  }

  @GetMapping("/admin/community")
  Map<String, Object> moderation(Authentication auth) {
    return service.moderationQueue(auth);
  }

  @PostMapping("/admin/community/{id}/review")
  Map<String, Object> review(
      Authentication auth, @PathVariable String id, @Valid @RequestBody Review body) {
    return service.moderate(
        auth, body.type(), id, body.status(), Objects.requireNonNullElse(body.note(), ""));
  }

  @GetMapping("/support/tickets")
  List<Map<String, Object>> tickets(Authentication auth) {
    return service.tickets(user(auth));
  }

  @PostMapping("/support/tickets")
  Map<String, Object> ticket(Authentication auth, @Valid @RequestBody Ticket body) {
    return service.createTicket(user(auth), body.subject(), body.message());
  }

  @GetMapping("/admin/support")
  List<Map<String, Object>> support(Authentication auth) {
    return service.supportInbox(auth);
  }

  @PatchMapping("/admin/support/{id}")
  Map<String, Object> reply(
      Authentication auth, @PathVariable String id, @Valid @RequestBody Reply body) {
    return service.reply(auth, id, body.status(), Objects.requireNonNullElse(body.reply(), ""));
  }

  @GetMapping("/milestones")
  Map<String, Object> milestones(Authentication auth) {
    return service.milestones(user(auth));
  }
}
