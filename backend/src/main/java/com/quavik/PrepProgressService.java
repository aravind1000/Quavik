package com.quavik;

import java.time.*;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;

/** Owner-only roadmap evidence loaded once per evidence source rather than once per item. */
@Service
public class PrepProgressService {
  private static final Set<String> STATES =
      Set.of("NOT_STARTED", "READ", "SELF_COMPLETED", "CHECK_PASSED", "VERIFIED");
  private final Db db;
  private final Clock clock;

  public PrepProgressService(Db db, Clock clock) {
    this.db = db;
    this.clock = clock;
  }

  public Snapshot snapshot(Authentication auth) {
    if (auth == null || !auth.isAuthenticated() || auth.getName().equals("anonymousUser"))
      return new Snapshot(Map.of(), Set.of());
    String owner = auth.getName();
    Map<String, Map<String, Object>> progress = new HashMap<>();
    for (var row :
        db.rows(
            "select content_id,content_version,status,updated_at from progress where account_id=?",
            owner)) progress.put(row.get("contentId").toString(), row);
    Set<String> verified = new HashSet<>();
    for (var row :
        db.rows(
            "select distinct a.content_id,a.content_version,a.runner_version from attempts a join"
                + " content_items i on i.id=a.content_id and i.current_version=a.content_version"
                + " join content_versions v on v.content_id=i.id and v.version=i.current_version"
                + " where a.account_id=? and i.publication='PUBLISHED' and a.mode='SUBMIT' and"
                + " a.status='ACCEPTED' and v.kind in ('DSA','SQL','INCIDENT') and"
                + " a.provenance='VERIFIED' and a.runner_version is not null and"
                + " length(trim(a.runner_version))>0 and a.finished_at is not null and"
                + " a.finished_at<=?",
            owner,
            OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC)))
      if (!Objects.toString(row.get("runnerVersion"), "").isBlank())
        verified.add(
            key(row.get("contentId").toString(), ((Number) row.get("contentVersion")).intValue()));
    return new Snapshot(progress, verified);
  }

  private static String key(String id, int version) {
    return id + "@" + version;
  }

  public record Snapshot(Map<String, Map<String, Object>> rows, Set<String> verifiedKeys) {
    public Map<String, Object> progress(String contentId, int currentVersion) {
      var row = rows.get(contentId);
      Map<String, Object> value = new LinkedHashMap<>();
      String status =
          row == null ? "NOT_STARTED" : Objects.toString(row.get("status"), "NOT_STARTED");
      value.put("status", STATES.contains(status) ? status : "NOT_STARTED");
      value.put("contentVersion", row == null ? null : row.get("contentVersion"));
      value.put("updatedAt", row == null ? null : row.get("updatedAt"));
      value.put(
          "versionChanged",
          row != null && ((Number) row.get("contentVersion")).intValue() != currentVersion);
      value.put("verified", verifiedKeys.contains(key(contentId, currentVersion)));
      return value;
    }
  }
}
