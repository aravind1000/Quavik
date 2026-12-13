package com.quavik;

import static com.quavik.AuthController.user;

import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/interview-studio")
public class InterviewStudioReportController {
  private final InterviewStudioReportService reports;
  private final Db db;

  public InterviewStudioReportController(InterviewStudioReportService reports, Db db) {
    this.reports = reports;
    this.db = db;
  }

  @PostMapping({"/sessions/{id}/report", "/sessions/{id}/report/jobs"})
  ResponseEntity<Map<String, Object>> create(
      Authentication a, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return ResponseEntity.accepted().body(reports.request(user(a), id, b));
  }

  @GetMapping("/sessions/{id}/report")
  Map<String, Object> latest(Authentication a, @PathVariable String id) {
    return reports.latest(user(a), id);
  }

  @GetMapping("/reports/{id}")
  Map<String, Object> job(Authentication a, @PathVariable String id) {
    return reports.job(user(a), id);
  }

  @GetMapping({"/history", "/reports/history"})
  Map<String, Object> history(
      Authentication a,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return reports.history(user(a), page, size);
  }

  @GetMapping("/reports/compare")
  Map<String, Object> compare(
      Authentication a, @RequestParam String left, @RequestParam String right) {
    return reports.compare(user(a), left, right);
  }

  @GetMapping("/reports/{id}/export")
  ResponseEntity<byte[]> export(Authentication a, @PathVariable String id) {
    byte[] value = db.stringify(reports.export(user(a), id)).getBytes(StandardCharsets.UTF_8);
    return ResponseEntity.ok()
        .header(
            "Content-Disposition",
            "attachment; filename=\"quavik-interview-report-"
                + InterviewStudioValues.uuid(id)
                + ".json\"")
        .contentType(MediaType.APPLICATION_JSON)
        .cacheControl(CacheControl.noStore())
        .body(value);
  }

  @DeleteMapping("/reports/{id}")
  Map<String, Object> delete(Authentication a, @PathVariable String id) {
    return reports.delete(user(a), id);
  }
}
