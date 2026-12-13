package com.quavik;

import static com.quavik.AuthController.user;

import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/interview-studio")
public class InterviewStudioProfileController {
  private final InterviewStudioProfileService profiles;
  private final InterviewStudioResumeService resumes;
  private final InterviewStudioContentService content;

  public InterviewStudioProfileController(
      InterviewStudioProfileService profiles,
      InterviewStudioResumeService resumes,
      InterviewStudioContentService content) {
    this.profiles = profiles;
    this.resumes = resumes;
    this.content = content;
  }

  @GetMapping("/profiles")
  Map<String, Object> profiles(Authentication a) {
    return profiles.list(user(a));
  }

  @PostMapping("/profiles")
  Map<String, Object> create(Authentication a, @RequestBody Map<String, Object> b) {
    return profiles.create(user(a), b);
  }

  @GetMapping("/profiles/{id}")
  Map<String, Object> profile(Authentication a, @PathVariable String id) {
    return profiles.get(user(a), id);
  }

  @PutMapping("/profiles/{id}")
  Map<String, Object> save(
      Authentication a, @PathVariable String id, @RequestBody Map<String, Object> b) {
    return profiles.update(user(a), id, b);
  }

  @DeleteMapping("/profiles/{id}")
  Map<String, Object> delete(Authentication a, @PathVariable String id) {
    return profiles.delete(user(a), id);
  }

  @GetMapping("/resumes")
  Map<String, Object> resumes(Authentication a) {
    return resumes.list(user(a));
  }

  @PostMapping(value = "/resumes", consumes = "multipart/form-data")
  ResponseEntity<Map<String, Object>> upload(
      Authentication a, @RequestPart("file") MultipartFile file) {
    return ResponseEntity.accepted().body(resumes.upload(user(a), file));
  }

  @GetMapping("/resumes/{id}")
  Map<String, Object> resume(Authentication a, @PathVariable String id) {
    return resumes.get(user(a), id);
  }

  @PostMapping("/resumes/{id}/retry")
  Map<String, Object> retry(Authentication a, @PathVariable String id) {
    return resumes.retry(user(a), id);
  }

  @DeleteMapping("/resumes/{id}")
  Map<String, Object> remove(Authentication a, @PathVariable String id) {
    return resumes.delete(user(a), id);
  }

  @GetMapping("/blueprints/{id}")
  Map<String, Object> blueprint(@PathVariable String id) {
    return content.published(id);
  }
}
