package com.quavik;

import static com.quavik.AuthController.user;

import jakarta.validation.Valid;
import java.time.LocalDate;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class AdminStudioController {
  private final AdminStudioService studio;

  public AdminStudioController(AdminStudioService studio) {
    this.studio = studio;
  }

  @GetMapping("/admin/studio/overview")
  Map<String, Object> overview() {
    return studio.overview();
  }

  @GetMapping("/admin/studio/campaigns")
  List<Map<String, Object>> campaigns() {
    return studio.campaigns();
  }

  @GetMapping("/admin/studio/campaigns/{id}")
  Map<String, Object> campaign(@PathVariable String id) {
    return studio.campaign(id);
  }

  @PostMapping("/admin/studio/campaigns")
  Map<String, Object> createCampaign(
      Authentication auth, @Valid @RequestBody AdminStudioRequests.Campaign body) {
    return studio.saveCampaign(user(auth), null, body);
  }

  @PutMapping("/admin/studio/campaigns/{id}")
  Map<String, Object> editCampaign(
      Authentication auth,
      @PathVariable String id,
      @Valid @RequestBody AdminStudioRequests.Campaign body) {
    return studio.saveCampaign(user(auth), id, body);
  }

  @DeleteMapping("/admin/studio/campaigns/{id}")
  Map<String, Object> archiveCampaign(
      Authentication auth, @PathVariable String id, @RequestParam int expectedVersion) {
    return studio.archiveCampaign(user(auth), id, expectedVersion);
  }

  @GetMapping("/admin/studio/site")
  Map<String, Object> adminSite() {
    return studio.site();
  }

  @PutMapping("/admin/studio/site")
  Map<String, Object> site(Authentication auth, @Valid @RequestBody AdminStudioRequests.Site body) {
    return studio.saveSite(user(auth), body);
  }

  @GetMapping("/admin/studio/roadmap")
  Map<String, Object> roadmap() {
    return studio.roadmap();
  }

  @PutMapping("/admin/studio/roadmap")
  Map<String, Object> roadmap(
      Authentication auth, @Valid @RequestBody AdminStudioRequests.Roadmap body) {
    return studio.saveRoadmap(user(auth), body);
  }

  @GetMapping("/admin/studio/pack")
  Map<String, Object> pack() {
    return studio.pack();
  }

  @PutMapping("/admin/studio/pack")
  Map<String, Object> pack(Authentication auth, @Valid @RequestBody AdminStudioRequests.Pack body) {
    return studio.savePack(user(auth), body);
  }

  @GetMapping("/admin/studio/daily-challenges")
  List<Map<String, Object>> daily() {
    return studio.daily();
  }

  @PutMapping("/admin/studio/daily-challenges/{date}")
  Map<String, Object> daily(
      Authentication auth,
      @PathVariable LocalDate date,
      @Valid @RequestBody AdminStudioRequests.Daily body) {
    return studio.saveDaily(user(auth), date, body);
  }

  @DeleteMapping("/admin/studio/daily-challenges/{date}")
  Map<String, Object> deleteDaily(
      Authentication auth, @PathVariable LocalDate date, @RequestParam int expectedVersion) {
    studio.deleteDaily(user(auth), date, expectedVersion);
    return Map.of("removed", true);
  }

  @GetMapping("/site")
  Map<String, Object> publicSite() {
    return studio.site();
  }

  @GetMapping("/campaigns")
  List<Map<String, Object>> publicCampaigns(@RequestParam(required = false) String placement) {
    return studio.publicCampaigns(placement);
  }

  @GetMapping("/events")
  List<Map<String, Object>> events() {
    return studio.events();
  }

  @GetMapping("/events/{id}")
  Map<String, Object> event(@PathVariable String id) {
    return studio.event(id);
  }

  @GetMapping("/daily-challenge")
  Map<String, Object> dailyChallenge(
      Authentication auth, @RequestParam(required = false) LocalDate date) {
    return studio.dailyChallenge(date, auth);
  }

  @GetMapping("/daily-challenges/history")
  Map<String, Object> dailyHistory(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return studio.dailyHistory(page, size, auth);
  }
}
