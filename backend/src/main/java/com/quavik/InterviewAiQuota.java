package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

/** All interview assessment, clarification and round-review calls share this reservation. */
@Service
public class InterviewAiQuota {
  private final Db db;
  private final Clock clock;
  private final InterviewSettings limits;

  public InterviewAiQuota(Db db, Clock clock, InterviewSettings limits) {
    this.db = db;
    this.clock = clock;
    this.limits = limits;
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public String reserve(String owner, int tokens) {
    db.one("select id from interview_ai_guard where id=1 for update");
    LocalDate day = LocalDate.ofInstant(clock.instant(), ZoneOffset.UTC);
    if (db.count("select count(*) from interview_ai_global_usage where usage_day=?", day) == 0)
      db.update(
          "insert into interview_ai_global_usage(usage_day,requests,reserved_tokens) values(?,0,0)",
          day);
    if (db.count(
            "select count(*) from interview_ai_daily_usage where account_id=? and usage_day=?",
            owner,
            day)
        == 0)
      db.update(
          "insert into interview_ai_daily_usage(account_id,usage_day,requests,reserved_tokens)"
              + " values(?,?,0,0)",
          owner,
          day);
    var global =
        db.one(
            "select requests,reserved_tokens from interview_ai_global_usage where usage_day=?",
            day);
    var account =
        db.one(
            "select requests,reserved_tokens from interview_ai_daily_usage where account_id=? and"
                + " usage_day=?",
            owner,
            day);
    if (number(global, "requests") >= limits.globalRequests
        || number(account, "requests") >= limits.userRequests
        || number(global, "reservedTokens") + tokens > limits.globalTokens
        || number(account, "reservedTokens") + tokens > limits.userTokens) return null;
    var free =
        db.rows(
            "select id from interview_ai_slots where lease_until is null or lease_until<=? order by"
                + " id limit 1 for update",
            time());
    if (free.isEmpty()) return null;
    String lease = id();
    db.update(
        "update interview_ai_slots set lease_token=?,lease_until=? where id=?",
        lease,
        time().plusSeconds(90),
        free.getFirst().get("id"));
    db.update(
        "update interview_ai_global_usage set requests=requests+1,reserved_tokens=reserved_tokens+?"
            + " where usage_day=?",
        tokens,
        day);
    db.update(
        "update interview_ai_daily_usage set requests=requests+1,reserved_tokens=reserved_tokens+?"
            + " where account_id=? and usage_day=?",
        tokens,
        owner,
        day);
    return lease;
  }

  @Transactional(propagation = Propagation.MANDATORY)
  public void release(String lease) {
    db.update(
        "update interview_ai_slots set lease_token=null,lease_until=null where lease_token=?",
        lease);
  }

  private int number(Map<String, Object> row, String key) {
    return ((Number) row.get(key)).intValue();
  }

  private OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }
}
