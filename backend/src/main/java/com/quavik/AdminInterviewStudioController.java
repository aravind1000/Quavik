package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.InterviewStudioValues.text;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/interview-studio/blueprints")
public class AdminInterviewStudioController {
  private final InterviewStudioContentService content;

  public AdminInterviewStudioController(InterviewStudioContentService content) {
    this.content = content;
  }

  @GetMapping
  Map<String, Object> list() {
    return Map.of("items", content.adminList());
  }

  @GetMapping("/{id}")
  Map<String, Object> get(@PathVariable String id) {
    return content.admin(id);
  }

  @PostMapping
  Map<String, Object> create(Authentication a, @RequestBody Map<String, Object> b) {
    return content.save(text(b, "id", 80, true), b, user(a), true);
  }

  @PutMapping("/{id}")
  Map<String, Object> save(
      Authentication a, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return content.save(id, b, user(a), false);
  }

  @PostMapping("/{id}/publish")
  Map<String, Object> publish(
      Authentication a, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return content.publish(id, b, user(a), false);
  }

  @PostMapping("/{id}/archive")
  Map<String, Object> archive(
      Authentication a, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return content.publish(id, b, user(a), true);
  }

  @GetMapping("/{id}/preview")
  Map<String, Object> preview(@PathVariable String id) {
    return content.admin(id);
  }
}
