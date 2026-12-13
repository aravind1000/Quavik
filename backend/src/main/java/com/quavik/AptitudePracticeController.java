package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.error;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/aptitude")
public class AptitudePracticeController {
  private final AptitudePracticeService service;

  public AptitudePracticeController(AptitudePracticeService service) {
    this.service = service;
  }

  private String optional(Authentication auth) {
    return auth == null || "anonymousUser".equals(auth.getName()) ? null : user(auth);
  }

  @GetMapping("/catalogue")
  Map<String, Object> catalogue(
      Authentication auth, @RequestParam(defaultValue = "") String section) {
    return service.catalogue(optional(auth), section);
  }

  @GetMapping("/sets/{id}")
  Map<String, Object> set(Authentication auth, @PathVariable String id) {
    return service.set(optional(auth), id);
  }

  @GetMapping("/sessions")
  Map<String, Object> sessions(
      Authentication auth,
      @RequestParam(defaultValue = "") String setId,
      @RequestParam(defaultValue = "0") int page) {
    return service.sessions(user(auth), setId, page);
  }

  @PostMapping("/sessions")
  Map<String, Object> start(Authentication auth, @RequestBody Map<String, Object> body) {
    fields(body, Set.of("setId", "clientRequestId"));
    return service.start(user(auth), string(body, "setId"), string(body, "clientRequestId"), null);
  }

  @PostMapping("/sessions/{id}/retake")
  Map<String, Object> retake(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    fields(body, Set.of("clientRequestId"));
    return service.retake(user(auth), id, string(body, "clientRequestId"));
  }

  @GetMapping("/sessions/{id}")
  Map<String, Object> session(Authentication auth, @PathVariable String id) {
    return service.session(user(auth), id);
  }

  @PutMapping("/sessions/{id}/answers/{questionId}")
  Map<String, Object> answer(
      Authentication auth,
      @PathVariable String id,
      @PathVariable String questionId,
      @RequestBody Map<String, Object> body) {
    fields(body, Set.of("selected"));
    if (!body.containsKey("selected"))
      throw error(400, "selected is required; use null to clear an answer");
    Object raw = body.get("selected");
    if (raw != null && (!(raw instanceof Integer) || ((Integer) raw) < 0 || ((Integer) raw) > 3))
      throw error(400, "Choose an integer option from 0 to 3");
    return service.answer(user(auth), id, questionId, (Integer) raw);
  }

  @PostMapping("/sessions/{id}/check")
  Map<String, Object> check(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    fields(body, Set.of("questionId"));
    return service.check(user(auth), id, string(body, "questionId"));
  }

  @PostMapping("/sessions/{id}/{action:pause|resume|submit}")
  Map<String, Object> action(
      Authentication auth,
      @PathVariable String id,
      @PathVariable String action,
      @RequestBody(required = false) Map<String, Object> body) {
    if (body != null) fields(body, Set.of());
    return service.action(user(auth), id, action);
  }

  private static void fields(Map<String, Object> body, Set<String> allowed) {
    if (!allowed.containsAll(body.keySet())) throw error(400, "Unsupported request field");
  }

  private static String string(Map<String, Object> body, String key) {
    Object value = body.get(key);
    if (!(value instanceof String text) || text.isBlank() || text.length() > 100)
      throw error(400, key + " is required");
    return text;
  }
}
