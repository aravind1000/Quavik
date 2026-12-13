package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class RewardsService {
  static final String RULE = "STUDY_DAY_V1";
  static final int COINS_PER_DAY = 5;
  static final int MAX_DATES = 366;
  static final int COOLDOWN_SECONDS = 10;
  private final Db db;
  private final ProfileService profiles;
  private final Clock clock;
  private final CoinWalletService coins;
  private final PaymentAccessService paymentAccess;
  private final PlanService plans;

  public RewardsService(
      Db db,
      ProfileService profiles,
      Clock clock,
      CoinWalletService coins,
      PaymentAccessService paymentAccess,
      PlanService plans) {
    this.db = db;
    this.profiles = profiles;
    this.clock = clock;
    this.coins = coins;
    this.paymentAccess = paymentAccess;
    this.plans = plans;
  }

  public Map<String, Object> rules() {
    return Map.of(
        "ruleId",
        RULE,
        "coinsPerActiveDay",
        COINS_PER_DAY,
        "dateBasis",
        "UTC",
        "requiresSync",
        true,
        "description",
        "Earn 5 Quavik Coins once per UTC date with retained qualifying study activity.",
        "historicalBackfill",
        true,
        "maxDatesPerSync",
        MAX_DATES,
        "syncCooldownSeconds",
        COOLDOWN_SECONDS,
        "notes",
        List.of(
            "Quavik Coins have no cash value. Available coins can redeem published Quavik Goodies;"
                + " manual rewards do not automatically change paid access or payment"
                + " entitlements.",
            "Sync can award retained historical UTC activity dates. Each account can receive this"
                + " award only once per UTC date; changing timezone cannot award that date again.",
            "Eligibility uses the same retained activity rules as the profile. Page views, reads,"
                + " drafts, logins, purchases and infrastructure failures do not qualify.",
            "A sync processes at most 366 unawarded dates, oldest first. Use Sync again if more"
                + " remain. Calls within 10 seconds return an unchanged result without rescanning"
                + " activity.",
            "Previously awarded points remain if an underlying learning record is later removed or"
                + " changed. They are evidence of eligibility when synced, not verified coding"
                + " achievements.",
            "Streak dates use your current profile timezone; coin award dates always use UTC."));
  }

  private long balance(String owner) {
    return coins.available(owner);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> header(String owner) {
    var activity = profiles.retainedActivity(owner);
    List<Map<String, Object>> products = paymentAccess.products(owner);
    String label =
        products.isEmpty()
            ? "Free"
            : String.join(" + ", products.stream().map(p -> p.get("title").toString()).toList());
    if (!plans.effective(owner).equals("free"))
      label = plans.focus(owner).get("planName").toString();
    return Map.of(
        "coinBalance", balance(owner),
        "coinName", "Quavik Coins",
        "streak", profiles.activitySummary(activity),
        "plan",
            Map.of("label", label, "productIds", products.stream().map(p -> p.get("id")).toList()),
        "rewards", rules());
  }

  @Transactional(readOnly = true)
  public Map<String, Object> wallet(String owner, int page, int size) {
    if (page < 0 || page > 100000 || size < 1 || size > 100)
      throw error(400, "Use page 0..100000 and size 1..100");
    Map<String, Object> wallet = new LinkedHashMap<>(coins.snapshot(owner));
    wallet.put("balance", wallet.get("availableCoins"));
    wallet.put("coinName", "Quavik Coins");
    wallet.put(
        "items",
        db.rows(
            "select id,rule_id,reward_date,amount,source_activity_at,awarded_at from"
                + " reward_ledger where account_id=? order by reward_date desc,id limit ?"
                + " offset ?",
            owner,
            size,
            (long) page * size));
    wallet.put("total", db.count("select count(*) from reward_ledger where account_id=?", owner));
    wallet.put("page", page);
    wallet.put("size", size);
    wallet.put("rules", rules());
    return wallet;
  }

  @Transactional
  public Map<String, Object> sync(String owner) {
    // The account lock serializes all syncs for this owner, including first-time state creation.
    db.one("select id from accounts where id=? for update", owner);
    Instant now = clock.instant();
    var state =
        db.rows(
            "select last_synced_at,last_has_more from reward_sync_state where account_id=?", owner);
    if (!state.isEmpty()) {
      Instant previous = Instant.parse(state.getFirst().get("lastSyncedAt").toString());
      if (previous.plusSeconds(COOLDOWN_SECONDS).isAfter(now)) {
        long seconds =
            Math.min(
                COOLDOWN_SECONDS,
                Math.max(
                    1,
                    Duration.between(now, previous.plusSeconds(COOLDOWN_SECONDS)).toSeconds() + 1));
        return syncResult(
            owner, 0, Boolean.TRUE.equals(state.getFirst().get("lastHasMore")), true, seconds);
      }
    }
    TreeMap<LocalDate, Instant> eligible = new TreeMap<>();
    for (Instant at : profiles.retainedActivity(owner).timestamps())
      if (!at.isAfter(now))
        eligible.merge(
            LocalDate.ofInstant(at, ZoneOffset.UTC), at, (a, b) -> a.isBefore(b) ? a : b);
    for (var row :
        db.rows(
            "select reward_date from reward_ledger where account_id=? and rule_id=?", owner, RULE))
      eligible.remove(LocalDate.parse(row.get("rewardDate").toString()));
    boolean hasMore = eligible.size() > MAX_DATES;
    int awarded = 0;
    for (var entry : eligible.entrySet()) {
      if (awarded == MAX_DATES) break;
      db.update(
          "insert into"
              + " reward_ledger(id,account_id,rule_id,reward_date,amount,source_activity_at,awarded_at)"
              + " values(?,?,?,?,?,?,?)",
          id(),
          owner,
          RULE,
          entry.getKey(),
          COINS_PER_DAY,
          OffsetDateTime.ofInstant(entry.getValue(), ZoneOffset.UTC),
          OffsetDateTime.ofInstant(now, ZoneOffset.UTC));
      awarded++;
    }
    if (state.isEmpty())
      db.update(
          "insert into reward_sync_state(account_id,last_synced_at,last_has_more) values(?,?,?)",
          owner,
          OffsetDateTime.ofInstant(now, ZoneOffset.UTC),
          hasMore);
    else
      db.update(
          "update reward_sync_state set last_synced_at=?,last_has_more=? where account_id=?",
          OffsetDateTime.ofInstant(now, ZoneOffset.UTC),
          hasMore,
          owner);
    return syncResult(owner, awarded, hasMore, false, 0);
  }

  private Map<String, Object> syncResult(
      String owner, int days, boolean more, boolean throttled, long retry) {
    return Map.of(
        "awardedCoins",
        days * COINS_PER_DAY,
        "awardedDays",
        days,
        "balance",
        balance(owner),
        "hasMore",
        more,
        "throttled",
        throttled,
        "retryAfterSeconds",
        retry,
        "rules",
        rules());
  }
}
