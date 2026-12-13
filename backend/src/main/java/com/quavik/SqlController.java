package com.quavik;

import static com.quavik.AuthController.user;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/sql")
public class SqlController {
  private final SqlService sql;

  public SqlController(SqlService sql) {
    this.sql = sql;
  }

  @GetMapping("/overview")
  Map<String, Object> overview(Authentication auth) {
    return sql.overview(auth);
  }

  @GetMapping("/problems")
  Map<String, Object> problems(
      Authentication auth,
      @RequestParam(defaultValue = "") String folder,
      @RequestParam(defaultValue = "") String company,
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "") String topic,
      @RequestParam(defaultValue = "") String difficulty,
      @RequestParam(defaultValue = "") String status,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "25") int size) {
    return sql.problems(auth, folder, company, q, topic, difficulty, status, page, size);
  }

  @GetMapping("/problems/{id}")
  Map<String, Object> problem(Authentication auth, @PathVariable String id) {
    return sql.safeProblem(id, auth);
  }

  @GetMapping("/folders/{slug}")
  Map<String, Object> folder(Authentication auth, @PathVariable String slug) {
    return sql.folder(slug, auth, false);
  }

  @PostMapping("/problems/{id}/progress")
  Map<String, Object> progress(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return sql.progress(user(auth), id, body);
  }

  @PutMapping("/problems/{id}/bookmark")
  Map<String, Object> bookmark(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return sql.bookmark(user(auth), id, body);
  }
}
