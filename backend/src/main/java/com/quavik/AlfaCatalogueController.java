package com.quavik;

import static com.quavik.AuthController.user;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/problem-sources/alfa")
public class AlfaCatalogueController {
  private final AlfaCatalogueService catalogue;

  public AlfaCatalogueController(AlfaCatalogueService catalogue) {
    this.catalogue = catalogue;
  }

  @GetMapping("/status")
  Map<String, Object> status() {
    return catalogue.status();
  }

  @PostMapping("/sync")
  Map<String, Object> sync(Authentication auth, @RequestBody Map<String, Object> body) {
    return catalogue.start(user(auth), body);
  }

  @PostMapping("/sync/{id}/resume")
  Map<String, Object> resume(Authentication auth, @PathVariable String id) {
    return catalogue.resume(user(auth), id);
  }

  @PostMapping("/sync/{id}/cancel")
  Map<String, Object> cancel(Authentication auth, @PathVariable String id) {
    return catalogue.cancel(user(auth), id);
  }

  @GetMapping("/problems")
  Map<String, Object> problems(
      @RequestParam String subject,
      @RequestParam(defaultValue = "") String q,
      @RequestParam(defaultValue = "") String difficulty,
      @RequestParam(defaultValue = "all") String premium,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "25") int size) {
    return catalogue.problems(subject, q, difficulty, premium, page, size);
  }

  @PostMapping("/import")
  Map<String, Object> importMetadata(Authentication auth, @RequestBody Map<String, Object> body) {
    return catalogue.importSelection(user(auth), body);
  }
}
