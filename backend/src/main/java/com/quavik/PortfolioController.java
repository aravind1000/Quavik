package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class PortfolioController {
  private final Db db;
  private final ContentService content;

  public PortfolioController(Db db, ContentService content) {
    this.db = db;
    this.content = content;
  }

  @GetMapping("/portfolio")
  List<Map<String, Object>> list(Authentication auth) {
    return db.rows(
        "select p.*,v.title as incident_title from portfolio p join content_versions v on"
            + " v.content_id=p.content_id and v.version=p.content_version where p.account_id=?"
            + " order by p.updated_at desc",
        user(auth));
  }

  @PostMapping("/portfolio")
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> body) {
    String u = user(auth), c = required(body, "contentId", 100);
    var raw = content.allowed(c, auth);
    if (!raw.get("kind").equals("INCIDENT"))
      throw error(400, "Case studies must refer to an incident");
    String p = id();
    db.update(
        "insert into"
            + " portfolio(id,account_id,content_id,content_version,title,explanation,patch_summary,limitations,provenance,published,created_at,updated_at)"
            + " values(?,?,?,?,?,?,?,?,?,false,?,?)",
        p,
        u,
        c,
        raw.get("version"),
        required(body, "title", 180),
        text(body, "explanation", 20000),
        text(body, "patchSummary", 6000),
        text(body, "limitations", 6000),
        provenance(u, c, ((Number) raw.get("version")).intValue()),
        now(),
        now());
    return db.one("select * from portfolio where id=? and account_id=?", p, u);
  }

  @PutMapping("/portfolio/{id}")
  Map<String, Object> edit(
      Authentication auth, @PathVariable String id, @RequestBody Map<String, Object> body) {
    String u = user(auth);
    var p = db.one("select * from portfolio where id=? and account_id=?", id, u);
    content.allowed(p.get("contentId").toString(), auth);
    if (p.get("published").equals(true))
      throw error(409, "Unpublish the case study before editing its public content");
    db.update(
        "update portfolio set title=?,explanation=?,patch_summary=?,limitations=?,updated_at=?"
            + " where id=? and account_id=?",
        required(body, "title", 180),
        text(body, "explanation", 20000),
        text(body, "patchSummary", 6000),
        text(body, "limitations", 6000),
        now(),
        id,
        u);
    return db.one("select * from portfolio where id=? and account_id=?", id, u);
  }

  private String provenance(String u, String c, int version) {
    if (db.count(
            "select count(*) from attempts where account_id=? and content_id=? and"
                + " content_version=? and status='ACCEPTED' and mode='SUBMIT' and"
                + " provenance='VERIFIED'",
            u,
            c,
            version)
        > 0) return "VERIFIED";
    if (db.count(
            "select count(*) from attempts where account_id=? and content_id=? and"
                + " content_version=? and provenance='SELF_REPORTED'",
            u,
            c,
            version)
        > 0) return "SELF_REPORTED";
    return "UNVERIFIED";
  }

  @PostMapping("/portfolio/{id}/publish")
  @Transactional
  Map<String, Object> publish(Authentication auth, @PathVariable String id) {
    String u = user(auth);
    var p = db.one("select * from portfolio where id=? and account_id=?", id, u);
    content.allowed(p.get("contentId").toString(), auth);
    var raw =
        content.rawVersion(
            p.get("contentId").toString(), ((Number) p.get("contentVersion")).intValue());
    for (String key : List.of("explanation", "patchSummary", "limitations"))
      if (Objects.toString(p.get(key), "").isBlank())
        throw error(
            400,
            "Add an explanation, a sanitized patch summary, and limitations before publishing");
    String provenance =
        provenance(u, p.get("contentId").toString(), ((Number) p.get("contentVersion")).intValue());
    if (provenance.equals("UNVERIFIED"))
      throw error(
          400,
          "Save a local practice report before publishing. Self-reported evidence will be clearly"
              + " labeled.");
    String all =
        normalizeProtected(
            p.get("explanation") + " " + p.get("patchSummary") + " " + p.get("limitations"));
    for (String key : List.of("solution", "referenceCode")) {
      String protectedText = Objects.toString(raw.get(key), "");
      if (protectedText.length() > 80 && all.contains(normalizeProtected(protectedText)))
        throw error(400, "Remove protected solution content from your case study");
      for (String paragraph : protectedText.split("\\n\\s*\\n")) {
        String normalized = normalizeProtected(paragraph);
        if (normalized.length() > 200 && all.contains(normalized))
          throw error(400, "Remove protected solution passages from your case study");
      }
    }
    var evidence =
        db.one(
            "select id from attempts where account_id=? and content_id=? and content_version=? and"
                + " provenance=? order by created_at desc limit 1",
            u,
            p.get("contentId"),
            p.get("contentVersion"),
            provenance);
    int hints =
        db.count(
            "select count(*) from lab_hints where account_id=? and content_id=?",
            u,
            p.get("contentId"));
    String token = Objects.toString(p.get("shareToken"), "");
    if (token.isBlank()) token = token();
    db.update(
        "update portfolio set"
            + " published=true,provenance=?,share_hash=?,share_token=?,evidence_attempt_id=?,hints_used=?,updated_at=?"
            + " where id=? and account_id=?",
        provenance,
        hash(token),
        token,
        evidence.get("id"),
        hints,
        now(),
        id,
        u);
    return Map.of(
        "published",
        true,
        "token",
        token,
        "sharePath",
        "/share/" + token,
        "provenance",
        provenance);
  }

  private String normalizeProtected(String value) {
    return value.replaceAll("\\s+", "");
  }

  @PostMapping("/portfolio/{id}/unpublish")
  Map<String, Object> unpublish(Authentication auth, @PathVariable String id) {
    if (db.update(
            "update portfolio set published=false,updated_at=? where id=? and account_id=?",
            now(),
            id,
            user(auth))
        == 0) throw error(404, "Not found");
    return Map.of("published", false);
  }

  @PostMapping("/portfolio/{id}/revoke")
  Map<String, Object> revoke(Authentication auth, @PathVariable String id) {
    if (db.update(
            "update portfolio set published=false,share_hash=null,share_token=null,updated_at=?"
                + " where id=? and account_id=?",
            now(),
            id,
            user(auth))
        == 0) throw error(404, "Not found");
    return Map.of("published", false, "revoked", true);
  }

  @GetMapping("/shares/{token}")
  Map<String, Object> share(@PathVariable String token) {
    if (!token.matches("[A-Za-z0-9_-]{43}")) throw error(404, "Share not found");
    var p =
        db.one(
            "select"
                + " p.id,p.title,p.explanation,p.patch_summary,p.limitations,p.provenance,p.content_id,p.content_version,p.updated_at,p.hints_used,a.runner_version,a.created_at"
                + " as evidence_recorded_at from portfolio p left join attempts a on"
                + " a.id=p.evidence_attempt_id where p.share_hash=? and p.published=true",
            hash(token));
    String id = p.get("contentId").toString();
    var raw = content.rawVersion(id, ((Number) p.get("contentVersion")).intValue());
    p.put("incidentTitle", raw.get("title"));
    p.put("incidentSummary", raw.get("summary"));
    p.put(
        "testProvenance",
        p.get("provenance").equals("VERIFIED")
            ? "Trusted evaluator evidence"
            : "Learner supplied local report; no trusted execution was performed");
    p.put("notice", "This case study is learner-authored evidence, not employment certification.");
    return p;
  }
}
