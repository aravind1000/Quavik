package com.quavik;

import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/planner")
public class PlannerController {
  private final PlannerService service;

  public PlannerController(PlannerService service) {
    this.service = service;
  }

  @GetMapping
  Map<String, Object> planner(Authentication auth) {
    return service.snapshot(auth);
  }

  @PostMapping("/preview")
  Map<String, Object> preview(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.preview(auth, body);
  }

  @PostMapping("/generate")
  Map<String, Object> generate(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.generate(auth, body);
  }

  @PutMapping("/preferences")
  Map<String, Object> preferences(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.preferences(auth, body);
  }

  @PutMapping("/overrides/{date}")
  Map<String, Object> override(
      Authentication auth, @PathVariable String date, @RequestBody Map<String, Object> body) {
    return service.override(auth, date, body);
  }

  @DeleteMapping("/overrides/{date}")
  Map<String, Object> deleteOverride(
      Authentication auth,
      @PathVariable String date,
      @RequestParam(required = false) String expectedPreferencesVersion) {
    Object expected = null;
    if (expectedPreferencesVersion != null) {
      if (!expectedPreferencesVersion.matches("0|[1-9][0-9]{0,9}"))
        throw Db.error(400, "Invalid expectedPreferencesVersion");
      try {
        expected = Long.valueOf(expectedPreferencesVersion);
      } catch (NumberFormatException e) {
        throw Db.error(400, "Invalid expectedPreferencesVersion");
      }
    }
    return service.removeOverride(auth, date, expected);
  }

  @PostMapping("/tasks")
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.create(auth, body);
  }

  @PatchMapping("/{id}")
  Map<String, Object> edit(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return service.edit(auth, id, body);
  }

  @PostMapping("/bulk")
  Map<String, Object> bulk(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.bulk(auth, body);
  }

  @PostMapping("/pause")
  Map<String, Object> pause(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.pause(auth, body);
  }

  @PostMapping("/rebalance/preview")
  Map<String, Object> rebalancePreview(
      Authentication auth, @RequestBody(required = false) Map<String, Object> body) {
    return service.rebalancePreview(auth, body == null ? Map.of() : body);
  }

  @PostMapping("/rebalance")
  Map<String, Object> rebalance(Authentication auth, @RequestBody Map<String, Object> body) {
    return service.rebalance(auth, body);
  }

  @GetMapping(value = "/calendar.ics", produces = "text/calendar;charset=UTF-8")
  ResponseEntity<String> calendar(
      Authentication auth,
      @RequestParam(defaultValue = "") String from,
      @RequestParam(defaultValue = "") String to) {
    return ResponseEntity.ok()
        .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"quavik-study-plan.ics\"")
        .header(HttpHeaders.CACHE_CONTROL, "no-store")
        .body(service.calendar(auth, from, to));
  }
}
