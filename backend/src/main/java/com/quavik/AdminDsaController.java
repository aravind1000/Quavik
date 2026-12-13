package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.required;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/dsa")
public class AdminDsaController {
  private final DsaService dsa;

  public AdminDsaController(DsaService dsa) {
    this.dsa = dsa;
  }

  @GetMapping("/problems")
  Map<String, Object> problems() {
    return Map.of("items", dsa.adminProblems());
  }

  @GetMapping("/problems/{id}")
  Map<String, Object> problem(@PathVariable String id) {
    return dsa.adminProblem(id);
  }

  @PostMapping("/problems")
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> body) {
    return dsa.saveProblem(user(auth), required(body, "id", 100), body, true);
  }

  @PutMapping("/problems/{id}")
  Map<String, Object> edit(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return dsa.saveProblem(user(auth), id, body, false);
  }

  @PostMapping("/problems/{id}/publish")
  Map<String, Object> publish(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return dsa.problemState(user(auth), id, body, true);
  }

  @PostMapping("/problems/{id}/archive")
  Map<String, Object> archive(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    return dsa.problemState(user(auth), id, body, false);
  }

  @PostMapping("/problems/import")
  Map<String, Object> importMetadata(Authentication auth, @RequestBody Map<String, Object> body) {
    return dsa.importMetadata(user(auth), body);
  }

  @GetMapping("/folders")
  Map<String, Object> folders() {
    return Map.of("items", dsa.adminFolders());
  }

  @GetMapping("/folders/{slug}")
  Map<String, Object> folder(@PathVariable String slug) {
    return dsa.adminFolder(slug);
  }

  @GetMapping("/folders/{slug}/preview")
  Map<String, Object> preview(Authentication auth, @PathVariable String slug) {
    return dsa.folder(slug, auth, true);
  }

  @PostMapping("/folders")
  Map<String, Object> createFolder(Authentication auth, @RequestBody Map<String, Object> body) {
    return dsa.saveFolder(user(auth), required(body, "slug", 100), body, true);
  }

  @PutMapping("/folders/{slug}")
  Map<String, Object> editFolder(
      Authentication auth, @PathVariable String slug, @RequestBody Map<String, Object> body) {
    return dsa.saveFolder(user(auth), slug, body, false);
  }

  @PostMapping("/folders/{slug}/publish")
  Map<String, Object> publishFolder(
      Authentication auth, @PathVariable String slug, @RequestBody Map<String, Object> body) {
    return dsa.folderState(user(auth), slug, body, true);
  }

  @PostMapping("/folders/{slug}/archive")
  Map<String, Object> archiveFolder(
      Authentication auth, @PathVariable String slug, @RequestBody Map<String, Object> body) {
    return dsa.folderState(user(auth), slug, body, false);
  }

  @GetMapping("/source")
  Map<String, Object> source() {
    return dsa.source();
  }

  @GetMapping("/product")
  Map<String, Object> product() {
    return dsa.product();
  }

  @PutMapping("/product")
  Map<String, Object> product(Authentication auth, @RequestBody Map<String, Object> body) {
    return dsa.saveProduct(user(auth), body);
  }
}
