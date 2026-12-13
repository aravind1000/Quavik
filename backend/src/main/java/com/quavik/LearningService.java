package com.quavik;

import static com.quavik.Db.*;

import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class LearningService {
  final Db db;

  public LearningService(Db db) {
    this.db = db;
  }

  @Transactional
  public void progress(String user, String id, String status, int version) {
    var existing =
        db.rows("select status from progress where account_id=? and content_id=?", user, id);
    if (!existing.isEmpty()) {
      String current = existing.getFirst().get("status").toString();
      List<String> rank = List.of("READ", "SELF_COMPLETED", "CHECK_PASSED", "VERIFIED");
      if (rank.indexOf(current) > rank.indexOf(status)) return;
      db.update(
          "update progress set status=?,content_version=?,updated_at=? where account_id=? and"
              + " content_id=?",
          status,
          version,
          now(),
          user,
          id);
    } else
      db.update(
          "insert into progress(account_id,content_id,content_version,status,updated_at)"
              + " values(?,?,?,?,?)",
          user,
          id,
          version,
          status,
          now());
  }

  @Transactional
  public void revision(String user, String content, String reason) {
    var existing =
        db.rows("select id from revision_items where account_id=? and content_id=?", user, content);
    if (existing.isEmpty())
      db.update(
          "insert into"
              + " revision_items(id,account_id,content_id,reason,interval_days,due_at,updated_at)"
              + " values(?,?,?,?,1,?,?)",
          id(),
          user,
          content,
          reason,
          now().plusDays(1),
          now());
    else
      db.update(
          "update revision_items set reason=?,interval_days=1,due_at=?,updated_at=? where id=?",
          reason,
          now().plusDays(1),
          now(),
          existing.getFirst().get("id"));
  }
}
