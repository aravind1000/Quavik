package com.quavik;

import static com.quavik.AuthController.user;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class PlanController {
  private final PlanService plans;

  public PlanController(PlanService plans) {
    this.plans = plans;
  }

  @GetMapping("/api/plans")
  Map<String, Object> catalogue() {
    return plans.catalogue();
  }

  @GetMapping("/api/plans/me")
  Map<String, Object> mine(Authentication auth) {
    return plans.mine(user(auth));
  }

  @GetMapping("/api/admin/plans")
  Map<String, Object> admin() {
    return plans.pricing();
  }

  @PutMapping("/api/admin/plans/pricing")
  Map<String, Object> pricing(Authentication auth, @RequestBody Map<String, Object> body) {
    return plans.pricing(user(auth), body);
  }
}
