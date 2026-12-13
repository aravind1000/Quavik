package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.error;

import java.util.Map;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class RewardsController {
  private final RewardsService rewards;

  public RewardsController(RewardsService rewards) {
    this.rewards = rewards;
  }

  @GetMapping("/header/mine")
  Map<String, Object> header(Authentication auth) {
    return rewards.header(user(auth));
  }

  @GetMapping("/rewards")
  Map<String, Object> wallet(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return rewards.wallet(user(auth), page, size);
  }

  @PostMapping("/rewards/sync")
  Map<String, Object> sync(
      Authentication auth, @RequestBody(required = false) Map<String, Object> body) {
    if (body != null && !body.isEmpty())
      throw error(400, "Sync accepts no reward or balance input");
    return rewards.sync(user(auth));
  }
}
