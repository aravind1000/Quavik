package com.quavik;

import static com.quavik.AuthController.user;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/aptitude/questions")
public class AptitudeAuthoringController {
  private final AptitudeAuthoringService service;

  public AptitudeAuthoringController(AptitudeAuthoringService service) {
    this.service = service;
  }

  @GetMapping
  List<Map<String, Object>> list() {
    return service.list();
  }

  @GetMapping("/{id}")
  Map<String, Object> get(@PathVariable String id) {
    return service.raw(id);
  }

  @PostMapping
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.create(user(auth), body);
  }

  @PutMapping("/{id}")
  Map<String, Object> edit(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return service.edit(user(auth), id, body);
  }

  @PostMapping("/{id}/validate")
  Map<String, Object> validate(@PathVariable String id) {
    return service.validate(id);
  }

  @PostMapping("/{id}/publish")
  Map<String, Object> publish(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return service.publish(user(auth), id, body.get("version"));
  }

  @PostMapping("/{id}/archive")
  Map<String, Object> archive(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return service.archive(user(auth), id, body.get("version"));
  }

  @DeleteMapping("/{id}")
  Map<String, Object> delete(
      Authentication auth, @PathVariable String id, @RequestParam int version) {
    return service.deleteDraft(user(auth), id, version);
  }
}
