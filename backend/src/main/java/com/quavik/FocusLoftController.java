package com.quavik;

import static com.quavik.AuthController.user;

import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/workspace")
public class FocusLoftController {
  private final FocusLoftService focus;

  public FocusLoftController(FocusLoftService focus) {
    this.focus = focus;
  }

  @GetMapping("/focus-preferences")
  Map<String, Object> preferences(Authentication auth) {
    return focus.preferences(user(auth));
  }

  @PutMapping("/focus-preferences")
  Map<String, Object> preferences(Authentication auth, @RequestBody Map<String, Object> body) {
    return focus.preferences(user(auth), body);
  }

  @GetMapping("/focus-summary")
  Map<String, Object> summary(Authentication auth, @RequestParam(defaultValue = "7") int days) {
    return focus.summary(user(auth), days);
  }

  @PutMapping("/focus-sessions/{id}/reflection")
  Map<String, Object> reflection(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return focus.reflection(user(auth), id, body);
  }

  @GetMapping("/focus-export.csv")
  ResponseEntity<String> csv(
      Authentication auth,
      @RequestParam(required = false) String from,
      @RequestParam(required = false) String to) {
    return ResponseEntity.ok()
        .contentType(MediaType.parseMediaType("text/csv;charset=UTF-8"))
        .header("Content-Disposition", "attachment; filename=quavik-focus.csv")
        .header("Cache-Control", "no-store")
        .body(focus.csv(user(auth), from, to));
  }

  @GetMapping("/focus-routines")
  Map<String, Object> routines(Authentication auth) {
    return focus.routines(user(auth));
  }

  @PostMapping("/focus-routines")
  Map<String, Object> routine(Authentication auth, @RequestBody Map<String, Object> body) {
    return focus.routine(user(auth), null, body);
  }

  @PutMapping("/focus-routines/{id}")
  Map<String, Object> routine(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return focus.routine(user(auth), id, body);
  }

  @DeleteMapping("/focus-routines/{id}")
  Map<String, Object> delete(
      Authentication auth, @PathVariable String id, @RequestParam int expectedVersion) {
    return focus.deleteRoutine(user(auth), id, expectedVersion);
  }
}
