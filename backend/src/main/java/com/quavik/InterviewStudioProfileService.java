package com.quavik;

import static com.quavik.Db.*;
import static com.quavik.InterviewStudioValues.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class InterviewStudioProfileService {
  private final Db db;
  private final Clock clock;

  public InterviewStudioProfileService(Db db, Clock clock) {
    this.db = db;
    this.clock = clock;
  }

  private OffsetDateTime time() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  public Map<String, Object> list(String owner) {
    return Map.of(
        "items",
        db
            .rows(
                "select id from interview_studio_profiles where account_id=? order by updated_at"
                    + " desc,id limit 100",
                owner)
            .stream()
            .map(r -> read(db, owner, r.get("id").toString()))
            .toList());
  }

  static Map<String, Object> read(Db db, String owner, String id) {
    var row =
        db.one("select * from interview_studio_profiles where id=? and account_id=?", id, owner);
    var result = new LinkedHashMap<String, Object>();
    for (String key :
        List.of("id", "version", "approved", "summary", "targetRole", "createdAt", "updatedAt"))
      result.put(key, row.get(key));
    result.put("yearsExperience", row.get("yearsExperience"));
    result.put("sourceResumeId", row.get("sourceResumeId"));
    var entries =
        db.rows(
            "select * from interview_studio_profile_entries where profile_id=? order by"
                + " kind,position",
            id);
    result.put(
        "skills",
        entries.stream()
            .filter(r -> r.get("kind").equals("SKILL"))
            .map(r -> r.get("label"))
            .toList());
    result.put(
        "experience",
        entries.stream()
            .filter(r -> r.get("kind").equals("EXPERIENCE"))
            .map(
                r ->
                    Map.of(
                        "role",
                        r.get("label"),
                        "organization",
                        r.get("organization"),
                        "description",
                        r.get("description")))
            .toList());
    result.put(
        "projects",
        entries.stream()
            .filter(r -> r.get("kind").equals("PROJECT"))
            .map(
                r ->
                    Map.of(
                        "name",
                        r.get("label"),
                        "description",
                        r.get("description"),
                        "technologies",
                        db.parse(r.get("technologies").toString()).get("items")))
            .toList());
    result.put(
        "education",
        entries.stream()
            .filter(r -> r.get("kind").equals("EDUCATION"))
            .map(r -> Map.of("qualification", r.get("label"), "institution", r.get("organization")))
            .toList());
    return result;
  }

  @Transactional
  public Map<String, Object> create(String owner, Map<String, Object> body) {
    if (db.count("select count(*) from interview_studio_profiles where account_id=?", owner) >= 30)
      throw error(429, "Keep at most thirty private profiles");
    return insert(owner, body, null);
  }

  Map<String, Object> insert(String owner, Map<String, Object> body, String resume) {
    validate(body);
    String id = Db.id();
    db.update(
        "insert into"
            + " interview_studio_profiles(id,account_id,version,approved,summary,target_role,years_experience,source_resume_id,created_at,updated_at)"
            + " values(?,?,0,?,?,?,?,?,?,?)",
        id,
        owner,
        body.get("approved"),
        text(body, "summary", 3000, false),
        text(body, "targetRole", 120, false),
        body.get("yearsExperience"),
        resume,
        time(),
        time());
    entries(id, body);
    return read(db, owner, id);
  }

  public Map<String, Object> get(String owner, String id) {
    return read(db, owner, uuid(id));
  }

  @Transactional
  public Map<String, Object> update(String owner, String id, Map<String, Object> body) {
    validate(body);
    var current =
        db.one(
            "select * from interview_studio_profiles where id=? and account_id=? for update",
            uuid(id),
            owner);
    int v = integer(body, "expectedVersion", 0, 100000);
    if (((Number) current.get("version")).intValue() != v)
      throw error(409, "Profile changed; reload before saving. Your edits were not overwritten.");
    db.update(
        "update interview_studio_profiles set"
            + " version=version+1,approved=?,summary=?,target_role=?,years_experience=?,updated_at=?"
            + " where id=?",
        body.get("approved"),
        text(body, "summary", 3000, false),
        text(body, "targetRole", 120, false),
        body.get("yearsExperience"),
        time(),
        id);
    db.update("delete from interview_studio_profile_entries where profile_id=?", id);
    entries(id, body);
    return read(db, owner, id);
  }

  @Transactional
  public Map<String, Object> delete(String owner, String id) {
    db.one(
        "select id from interview_studio_profiles where id=? and account_id=? for update",
        uuid(id),
        owner);
    db.update(
        "update ai_interview_sessions set profile_id=null where profile_id=? and account_id=?",
        id,
        owner);
    db.update("delete from interview_studio_profiles where id=? and account_id=?", id, owner);
    return Map.of(
        "deleted",
        true,
        "notice",
        "The editable profile was deleted. Existing private interview snapshots remain until you"
            + " delete those sessions.");
  }

  static Map<String, Object> empty() {
    var b = new LinkedHashMap<String, Object>();
    b.put("approved", false);
    b.put("summary", "");
    b.put("targetRole", "");
    b.put("yearsExperience", null);
    for (String k : List.of("skills", "experience", "projects", "education")) b.put(k, List.of());
    return b;
  }

  private void validate(Map<String, Object> b) {
    keys(
        b,
        "expectedVersion",
        "summary",
        "targetRole",
        "yearsExperience",
        "skills",
        "experience",
        "projects",
        "education",
        "approved");
    String summary = text(b, "summary", 3000, false), role = text(b, "targetRole", 120, false);
    if (b.get("yearsExperience") != null)
      number(b.get("yearsExperience"), 0, 80, "yearsExperience");
    boolean approved = bool(b, "approved");
    var skills = strings(b.get("skills"), 40, 80);
    var experience = objects(b.get("experience"), 12);
    for (var e : experience) {
      keys(e, "role", "organization", "description");
      text(e, "role", 200, true);
      text(e, "organization", 200, false);
      text(e, "description", 2000, false);
    }
    var projects = objects(b.get("projects"), 12);
    for (var p : projects) {
      keys(p, "name", "description", "technologies");
      text(p, "name", 200, true);
      text(p, "description", 2000, false);
      strings(p.get("technologies"), 20, 80);
    }
    var education = objects(b.get("education"), 12);
    for (var e : education) {
      keys(e, "qualification", "institution");
      text(e, "qualification", 200, true);
      text(e, "institution", 200, false);
    }
    if (approved
        && summary.isBlank()
        && role.isBlank()
        && skills.isEmpty()
        && experience.isEmpty()
        && projects.isEmpty()
        && education.isEmpty())
      throw error(400, "Review and add profile facts before approving, or skip the profile");
  }

  private void entry(
      String id,
      String kind,
      int position,
      String label,
      String org,
      String description,
      List<String> tech) {
    db.update(
        "insert into"
            + " interview_studio_profile_entries(profile_id,kind,position,label,organization,description,technologies)"
            + " values(?,?,?,?,?,?,?)",
        id,
        kind,
        position,
        label,
        org,
        description,
        db.stringify(Map.of("items", tech)));
  }

  private void entries(String id, Map<String, Object> b) {
    int p = 0;
    for (String skill : strings(b.get("skills"), 40, 80))
      entry(id, "SKILL", p++, skill, "", "", List.of());
    p = 0;
    for (var e : objects(b.get("experience"), 12))
      entry(
          id,
          "EXPERIENCE",
          p++,
          text(e, "role", 200, true),
          text(e, "organization", 200, false),
          text(e, "description", 2000, false),
          List.of());
    p = 0;
    for (var e : objects(b.get("projects"), 12))
      entry(
          id,
          "PROJECT",
          p++,
          text(e, "name", 200, true),
          "",
          text(e, "description", 2000, false),
          strings(e.get("technologies"), 20, 80));
    p = 0;
    for (var e : objects(b.get("education"), 12))
      entry(
          id,
          "EDUCATION",
          p++,
          text(e, "qualification", 200, true),
          text(e, "institution", 200, false),
          "",
          List.of());
  }
}
