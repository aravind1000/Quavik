package com.quavik;

import java.time.*;
import java.util.Map;
import org.springframework.stereotype.Service;

/** Spending never changes the earned study ledger used for ranks and trophies. */
@Service
public class CoinWalletService {
  private final Db db;
  private final Clock clock;

  public CoinWalletService(Db db, Clock clock) {
    this.db = db;
    this.clock = clock;
  }

  public Map<String, Object> snapshot(String owner) {
    Instant now = clock.instant();
    OffsetDateTime at = OffsetDateTime.ofInstant(now, ZoneOffset.UTC);
    // One statement provides one database snapshot. Every ledger uses the same time horizon,
    // so a later debit cannot appear without the later award that funded it.
    var snapshot =
        db.one(
            "select e.earned,s.spent,s.refunded from (select coalesce(sum(amount),0) as earned"
                + " from reward_ledger where account_id=? and rule_id='STUDY_DAY_V1' and"
                + " reward_date<=? and source_activity_at<=? and awarded_at<=?) e cross join"
                + " (select coalesce(sum(case when entry_type='DEBIT' then amount else 0 end),0)"
                + " as spent,coalesce(sum(case when entry_type='REFUND' then amount else 0 end),0)"
                + " as refunded from coin_spending_ledger where account_id=? and created_at<=?) s",
            owner,
            LocalDate.ofInstant(now, ZoneOffset.UTC),
            at,
            at,
            owner,
            at);
    long earned = ((Number) snapshot.get("earned")).longValue(),
        debits = ((Number) snapshot.get("spent")).longValue(),
        refunds = ((Number) snapshot.get("refunded")).longValue();
    return Map.of(
        "earnedCoins",
        earned,
        "spentCoins",
        debits,
        "refundedCoins",
        refunds,
        "availableCoins",
        earned - debits + refunds);
  }

  public long available(String owner) {
    return ((Number) snapshot(owner).get("availableCoins")).longValue();
  }
}
