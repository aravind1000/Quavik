package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.util.*;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/labs")
public class LabController {
  private final Db db;
  private final ContentService content;
  private final ArtifactStorage storage;

  public LabController(Db db, ContentService content, ArtifactStorage storage) {
    this.db = db;
    this.content = content;
    this.storage = storage;
  }

  private Map<String, Object> lab(String id, Authentication auth) {
    var raw = content.allowed(id, auth);
    if (!raw.get("kind").equals("INCIDENT")) throw error(404, "Incident not found");
    return raw;
  }

  @GetMapping("/{id}/progress")
  Map<String, Object> progress(@PathVariable String id, Authentication auth) {
    String u = user(auth);
    var raw = lab(id, auth);
    var rows = db.rows("select * from lab_progress where account_id=? and content_id=?", u, id);
    Map<String, Object> result =
        rows.isEmpty()
            ? new LinkedHashMap<>(
                Map.of("contentId", id, "contentVersion", raw.get("version"), "step", 0))
            : rows.getFirst();
    if (result.containsKey("fixNotes")) result.put("fix", result.remove("fixNotes"));
    result.put("latestVersion", raw.get("version"));
    result.put(
        "versionChanged",
        !result.get("contentVersion").toString().equals(raw.get("version").toString()));
    result.put(
        "hintsUsed",
        db.rows(
            "select hint_index,opened_at from lab_hints where account_id=? and content_id=? order"
                + " by hint_index",
            u,
            id));
    result.put(
        "followUpUnlocked",
        !Objects.toString(result.get("rootCause"), "").isBlank()
            && !Objects.toString(result.get("chosenFix"), "").isBlank()
            && db.count(
                    "select count(*) from attempts where account_id=? and content_id=? and"
                        + " content_version=? and (provenance='SELF_REPORTED' or"
                        + " status='ACCEPTED')",
                    u,
                    id,
                    result.get("contentVersion"))
                > 0);
    result.put(
        "followUpPrerequisites",
        "Save a local report and explain the root cause and fix. Local reports remain"
            + " SELF_REPORTED; hosted verification is unavailable.");
    return result;
  }

  @PutMapping("/{id}/progress")
  @Transactional
  Map<String, Object> save(
      @PathVariable String id, Authentication auth, @RequestBody Map<String, Object> body) {
    String u = user(auth);
    var raw = lab(id, auth);
    int step = body.get("step") instanceof Number n ? n.intValue() : 0;
    if (step < 0 || step > 9) throw error(400, "Step must be 0..9");
    Map<String, String> fields = new LinkedHashMap<>();
    for (String key :
        List.of(
            "hypothesis",
            "rootCause",
            "chosenFix",
            "rejectedAlternative",
            "monitoring",
            "reflection",
            "followUp",
            "reproduction",
            "fix")) fields.put(key, text(body, key, 15000));
    if (db.count("select count(*) from lab_progress where account_id=? and content_id=?", u, id)
        == 0) {
      db.update(
          "insert into"
              + " lab_progress(account_id,content_id,content_version,step,hypothesis,root_cause,chosen_fix,rejected_alternative,monitoring,reflection,follow_up,updated_at)"
              + " values(?,?,?,?,?,?,?,?,?,?,?,?)",
          u,
          id,
          raw.get("version"),
          step,
          fields.get("hypothesis"),
          fields.get("rootCause"),
          fields.get("chosenFix"),
          fields.get("rejectedAlternative"),
          fields.get("monitoring"),
          fields.get("reflection"),
          fields.get("followUp"),
          now());
      content.event(u, "INCIDENT_STARTED", id);
    } else
      db.update(
          "update lab_progress set"
              + " step=?,hypothesis=?,root_cause=?,chosen_fix=?,rejected_alternative=?,monitoring=?,reflection=?,follow_up=?,updated_at=?"
              + " where account_id=? and content_id=?",
          step,
          fields.get("hypothesis"),
          fields.get("rootCause"),
          fields.get("chosenFix"),
          fields.get("rejectedAlternative"),
          fields.get("monitoring"),
          fields.get("reflection"),
          fields.get("followUp"),
          now(),
          u,
          id);
    db.update(
        "update lab_progress set reproduction=?,fix_notes=? where account_id=? and content_id=?",
        fields.get("reproduction"),
        fields.get("fix"),
        u,
        id);
    if (!fields.get("rootCause").isBlank()
        && !fields.get("chosenFix").isBlank()
        && db.count(
                "select count(*) from lab_explanations where account_id=? and content_id=? and"
                    + " phase='INITIAL'",
                u,
                id)
            == 0)
      db.update(
          "insert into"
              + " lab_explanations(id,account_id,content_id,content_version,phase,root_cause,chosen_fix,rejected_alternative,monitoring,created_at)"
              + " values(?,?,?,?,?,?,?,?,?,?)",
          id(),
          u,
          id,
          raw.get("version"),
          "INITIAL",
          fields.get("rootCause"),
          fields.get("chosenFix"),
          fields.get("rejectedAlternative"),
          fields.get("monitoring"),
          now());
    return progress(id, auth);
  }

  @PostMapping("/{id}/hints/{index}")
  Map<String, Object> hint(@PathVariable String id, @PathVariable int index, Authentication auth) {
    String u = user(auth);
    var raw = lab(id, auth);
    if (!(raw.get("hints") instanceof List<?> hints) || index < 0 || index >= hints.size())
      throw error(404, "Hint not found");
    db.update(
        "insert into lab_hints(account_id,content_id,hint_index,opened_at) select ?,?,?,? where not"
            + " exists(select 1 from lab_hints where account_id=? and content_id=? and"
            + " hint_index=?)",
        u,
        id,
        index,
        now(),
        u,
        id,
        index);
    content.event(u, "HINT_OPENED", id);
    return Map.of("index", index, "hint", hints.get(index));
  }

  @GetMapping("/{id}/download")
  ResponseEntity<FileSystemResource> download(
      @PathVariable String id,
      @RequestParam(defaultValue = "starter") String variant,
      Authentication auth) {
    var raw = lab(id, auth);
    int version = ((Number) raw.get("version")).intValue();
    if (!Set.of("starter", "reference").contains(variant))
      throw error(400, "Unsupported artifact variant");
    var path = storage.labBundle(id, variant, version);
    return ResponseEntity.ok()
        .contentType(MediaType.APPLICATION_OCTET_STREAM)
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            "attachment; filename=\"" + id + "-v" + version + "-" + variant + ".zip\"")
        .body(new FileSystemResource(path));
  }
}
