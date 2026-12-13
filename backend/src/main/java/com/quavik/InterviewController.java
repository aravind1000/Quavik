package com.quavik;

import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/interviews")
public class InterviewController {
  private final InterviewService service;
  private final InterviewWorkspaceService workspace;

  public InterviewController(InterviewService service, InterviewWorkspaceService workspace) {
    this.service = service;
    this.workspace = workspace;
  }

  @GetMapping("/config")
  Map<String, Object> config() {
    return service.config();
  }

  @GetMapping("/sessions")
  Map<String, Object> sessions(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return service.sessions(auth, page, size);
  }

  @PostMapping("/sessions")
  Map<String, Object> create(
      Authentication auth, @Valid @RequestBody InterviewRequests.Create body) {
    return service.create(auth, body);
  }

  @GetMapping("/sessions/{id}")
  Map<String, Object> detail(Authentication auth, @PathVariable String id) {
    return service.detail(auth, id);
  }

  @DeleteMapping("/sessions/{id}")
  Map<String, Object> delete(Authentication auth, @PathVariable String id) {
    return service.delete(auth, id);
  }

  @PutMapping("/sessions/{id}/draft")
  Map<String, Object> draft(
      Authentication auth,
      @PathVariable String id,
      @Valid @RequestBody InterviewRequests.Draft body) {
    return service.draft(auth, id, body);
  }

  @PostMapping("/sessions/{id}/pause")
  Map<String, Object> pause(Authentication auth, @PathVariable String id) {
    return service.lifecycle(auth, id, "pause");
  }

  @PostMapping("/sessions/{id}/resume")
  Map<String, Object> resume(Authentication auth, @PathVariable String id) {
    return service.lifecycle(auth, id, "resume");
  }

  @PostMapping("/sessions/{id}/complete")
  Map<String, Object> complete(Authentication auth, @PathVariable String id) {
    return service.lifecycle(auth, id, "complete");
  }

  @PostMapping("/sessions/{id}/answers")
  ResponseEntity<Map<String, Object>> answer(
      Authentication auth,
      @PathVariable String id,
      @Valid @RequestBody InterviewRequests.Answer body) {
    var result = service.answer(auth, id, body);
    return ResponseEntity.status(result.status()).body(result.body());
  }

  @PostMapping("/sessions/{id}/answers/{turnId}/self-review")
  Map<String, Object> selfReview(
      Authentication auth, @PathVariable String id, @PathVariable String turnId) {
    return service.selfReview(auth, id, turnId);
  }

  @PostMapping("/sessions/{id}/camera-summary")
  Map<String, Object> camera(
      Authentication auth,
      @PathVariable String id,
      @Valid @RequestBody InterviewRequests.CameraSummary body) {
    return service.camera(auth, id, body);
  }

  @DeleteMapping("/sessions/{id}/camera-summary")
  Map<String, Object> withdrawCamera(Authentication auth, @PathVariable String id) {
    return service.withdrawCamera(auth, id);
  }

  @GetMapping("/sessions/{id}/workspace")
  Map<String, Object> workspace(Authentication auth, @PathVariable String id) {
    return workspace.get(auth, id);
  }

  @PutMapping("/sessions/{id}/workspace")
  Map<String, Object> workspace(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return workspace.save(auth, id, body);
  }

  @PostMapping("/sessions/{id}/clarifications")
  ResponseEntity<Map<String, Object>> clarify(
      Authentication auth,
      @PathVariable String id,
      @Valid @RequestBody InterviewRequests.Clarification body) {
    var result = service.clarify(auth, id, body);
    return ResponseEntity.status(result.status()).body(result.body());
  }

  @PostMapping("/sessions/{id}/clarifications/{clarificationId}/guided")
  Map<String, Object> guidedClarification(
      Authentication auth, @PathVariable String id, @PathVariable String clarificationId) {
    return service.guidedClarification(auth, id, clarificationId);
  }
}
