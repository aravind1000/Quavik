package com.quavik;

import static com.quavik.AuthController.user;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/interview-studio/credits")
public class InterviewCreditAdminController {
  private final InterviewCreditService credits;

  public InterviewCreditAdminController(InterviewCreditService credits) {
    this.credits = credits;
  }

  @GetMapping("/policy")
  Map<String, Object> policy() {
    return credits.policy();
  }

  @PutMapping("/policy")
  Map<String, Object> policy(Authentication auth, @RequestBody Map<String, Object> b) {
    return credits.savePolicy(user(auth), b);
  }

  @GetMapping("/packs")
  Map<String, Object> packs() {
    return credits.packs(true);
  }

  @PostMapping("/packs")
  Map<String, Object> createPack(Authentication auth, @RequestBody Map<String, Object> b) {
    return credits.savePack(user(auth), null, b);
  }

  @PutMapping("/packs/{id}")
  Map<String, Object> savePack(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return credits.savePack(user(auth), id, b);
  }

  @GetMapping("/promos")
  List<Map<String, Object>> promos() {
    return credits.promos();
  }

  @PostMapping("/promos")
  Map<String, Object> createPromo(Authentication auth, @RequestBody Map<String, Object> b) {
    return credits.savePromo(user(auth), null, b);
  }

  @PutMapping("/promos/{id}")
  Map<String, Object> savePromo(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return credits.savePromo(user(auth), id, b);
  }
}
