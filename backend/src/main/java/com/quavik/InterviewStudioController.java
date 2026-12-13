package com.quavik;

import static com.quavik.AuthController.user;

import java.util.Map;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/interview-studio")
public class InterviewStudioController {
  private final InterviewStudioService service;
  private final InterviewExecutionRunner runner;

  public InterviewStudioController(
      InterviewStudioService service, InterviewExecutionRunner runner) {
    this.service = service;
    this.runner = runner;
  }

  @GetMapping("/catalogue")
  Map<String, Object> catalogue() {
    return service.catalogue();
  }

  @GetMapping("/sessions")
  Map<String, Object> sessions(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return service.sessions(user(auth), page, size);
  }

  @PostMapping("/sessions")
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> b) {
    return service.create(user(auth), b);
  }

  @GetMapping("/sessions/{id}")
  Map<String, Object> detail(Authentication auth, @PathVariable String id) {
    return service.detail(user(auth), id);
  }

  @DeleteMapping("/sessions/{id}")
  Map<String, Object> delete(Authentication auth, @PathVariable String id) {
    return service.delete(user(auth), id);
  }

  @GetMapping("/sessions/{id}/events")
  Map<String, Object> events(
      Authentication auth, @PathVariable String id, @RequestParam(defaultValue = "0") long after) {
    return service.eventPage(user(auth), id, after);
  }

  @PostMapping("/sessions/{id}/actions")
  Map<String, Object> action(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return service.action(user(auth), id, b);
  }

  @PutMapping("/sessions/{id}/artifacts/{kind}")
  Map<String, Object> artifact(
      Authentication auth,
      @PathVariable String id,
      @PathVariable String kind,
      @RequestBody Map<String, Object> b) {
    return service.saveArtifact(user(auth), id, kind, b);
  }

  @PostMapping("/sessions/{id}/live-ticket")
  Map<String, Object> ticket(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return service.ticket(user(auth), id, b);
  }

  @PostMapping("/sessions/{id}/executions")
  Map<String, Object> execution(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> source) {
    service.detail(user(auth), id);
    return runner.submit(user(auth), id, source == null ? Map.of() : source);
  }
}
