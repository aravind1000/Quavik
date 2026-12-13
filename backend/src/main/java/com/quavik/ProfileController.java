package com.quavik;

import static com.quavik.AuthController.user;

import jakarta.validation.Valid;
import java.util.Map;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class ProfileController {
  private final ProfileService profiles;

  public ProfileController(ProfileService profiles) {
    this.profiles = profiles;
  }

  private ResponseEntity<Map<String, Object>> response(Map<String, Object> value) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(value);
  }

  @GetMapping("/profile/me")
  ResponseEntity<Map<String, Object>> mine(
      Authentication auth, @RequestParam(required = false) Integer year) {
    return response(profiles.mine(user(auth), year));
  }

  @PutMapping("/profile/me")
  ResponseEntity<Map<String, Object>> save(
      Authentication auth, @Valid @RequestBody ProfileRequests.Update body) {
    return response(profiles.save(user(auth), body));
  }

  @GetMapping("/profile/me/preview")
  ResponseEntity<Map<String, Object>> preview(
      Authentication auth, @RequestParam(required = false) Integer year) {
    return response(profiles.preview(user(auth), year));
  }

  @GetMapping("/profiles/{handle}")
  ResponseEntity<Map<String, Object>> published(
      @PathVariable String handle, @RequestParam(required = false) Integer year) {
    return response(profiles.published(handle, year));
  }
}
