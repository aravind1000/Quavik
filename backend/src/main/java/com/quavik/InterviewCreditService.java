package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Interview-time credits, separate from study coins and paid-content entitlements. */
@Service
public class InterviewCreditService implements CommandLineRunner {
  static final class PackChanged extends RuntimeException {
    PackChanged() {
      super("Credit pack changed before order creation");
    }
  }

  private final Db db;
  private final Clock clock;
  private final PaymentProvider payments;
  private final PaymentAccessService access;
  private final ContentService content;
  private final TransactionTemplate tx;

  public InterviewCreditService(
      Db db,
      Clock clock,
      PaymentProvider payments,
      PaymentAccessService access,
      ContentService content,
      PlatformTransactionManager manager) {
    this.db = db;
    this.clock = clock;
    this.payments = payments;
    this.access = access;
    this.content = content;
    this.tx = new TransactionTemplate(manager);
  }

  private OffsetDateTime time() {
    return clock.instant().atOffset(ZoneOffset.UTC);
  }

  private void lock(String owner) {
    db.one("select id from accounts where id=? for update", owner);
  }

  private String mode() {
    return Objects.toString(payments.mode(), "TEST");
  }

  private boolean verified(String owner) {
    return Boolean.TRUE.equals(
        db.one("select email_verified from accounts where id=?", owner).get("emailVerified"));
  }

  @Override
  public void run(String... args) {
    // Configuration import does not mint credits and must not depend on a learner's clock.
    OffsetDateTime seededAt = Db.now();
    for (var pack :
        List.of(
            new Object[] {"practice-30-test", "30 interview credits - TEST", 1800, 17900, true},
            new Object[] {"practice-90-test", "90 interview credits - TEST", 5400, 44900, true},
            new Object[] {"practice-240-test", "240 interview credits - TEST", 14400, 99900, true},
            new Object[] {
              "practice-15-test", "15 interview credits - TEST (retired)", 900, 9900, false
            },
            new Object[] {
              "practice-45-test", "45 interview credits - TEST (retired)", 2700, 24900, false
            },
            new Object[] {
              "practice-120-test", "120 interview credits - TEST (retired)", 7200, 59900, false
            })) {
      String id = pack[0].toString(), product = "ai-credit-" + id;
      if (db.count("select count(*) from interview_credit_packs where id=?", id) > 0) continue;
      tx.executeWithoutResult(
          s -> {
            if (db.count("select count(*) from products where id=?", product) == 0)
              db.update(
                  "insert into products(id,title,price_minor,currency) values(?,?,?,'INR')",
                  product,
                  pack[1],
                  pack[3]);
            db.update(
                "insert into"
                    + " interview_credit_packs(id,product_id,description,credit_seconds,provider_mode,enabled,edit_version,created_at,updated_at)"
                    + " values(?,?,?,?,'TEST',?,0,?,?)",
                id,
                product,
                "Test-mode hosted payment for interview active-time credits. No cash value or"
                    + " study-content entitlement.",
                pack[2],
                pack[4],
                seededAt,
                seededAt);
          });
    }
  }

  public Map<String, Object> policy() {
    return db.one(
        "select"
            + " version,welcome_credits,welcome_expiry_days,monthly_plan_credits,reward_credits,reward_min_active_seconds,reward_expiry_days,updated_at"
            + " from interview_credit_policy where id=1");
  }

  private List<Map<String, Object>> balances(String owner) {
    return db.rows(
        "select l.*,coalesce((select sum(e.amount_seconds) from interview_credit_ledger e where"
            + " e.lot_id=l.id),0) as balance_seconds,coalesce((select sum(a.reserved_seconds) from"
            + " interview_credit_allocations a join interview_credit_holds h on h.id=a.hold_id"
            + " where a.lot_id=l.id and h.state='HELD'),0) as held_seconds from"
            + " interview_credit_lots l where l.account_id=? and (l.provider_mode='NONE' or"
            + " l.provider_mode=?) order by case when l.expires_at is null then 1 else 0"
            + " end,l.expires_at,l.created_at,l.id",
        owner,
        mode());
  }

  private long available(List<Map<String, Object>> lots) {
    long total = 0;
    for (var l : lots) {
      long balance = ((Number) l.get("balanceSeconds")).longValue(),
          held = ((Number) l.get("heldSeconds")).longValue();
      if (l.get("expiresAt") == null
          || Instant.parse(l.get("expiresAt").toString()).isAfter(clock.instant())
          || balance < 0) total += balance - held;
    }
    return total;
  }

  public Map<String, Object> wallet(String owner) {
    var lots = balances(owner);
    long available = available(lots),
        held = lots.stream().mapToLong(l -> ((Number) l.get("heldSeconds")).longValue()).sum();
    var p = policy();
    boolean verified = verified(owner);
    var totals =
        db.one(
            "select coalesce(sum(case when kind='GRANT' then amount_seconds else 0 end),0) as"
                + " granted,coalesce(sum(case when kind='SPEND' then -amount_seconds else 0 end),0)"
                + " as spent from interview_credit_ledger e join interview_credit_lots l on"
                + " l.id=e.lot_id where e.account_id=? and (l.provider_mode='NONE' or"
                + " l.provider_mode=?)",
            owner,
            mode());
    var result = new LinkedHashMap<String, Object>();
    result.put("availableSeconds", available);
    result.put("heldSeconds", held);
    result.put("availableCredits", available / 60.0);
    result.put("heldCredits", held / 60.0);
    result.put("totalGrantedSeconds", totals.get("granted"));
    result.put("totalSpentSeconds", totals.get("spent"));
    result.put("secondsPerCredit", 60);
    result.put("emailVerified", verified);
    result.put(
        "canClaimWelcome",
        verified && integer(p, "welcomeCredits") > 0 && !has(owner, "WELCOME", "verified-once"));
    result.put(
        "canClaimReward",
        verified
            && integer(p, "rewardCredits") > 0
            && !has(owner, "REWARD", "first-completed")
            && eligibleReward(owner, p) != null);
    result.put("policy", p);
    result.put(
        "lots",
        lots.stream()
            .limit(200)
            .map(
                l -> {
                  var m = new LinkedHashMap<String, Object>();
                  for (String key :
                      List.of(
                          "id",
                          "grantedSeconds",
                          "balanceSeconds",
                          "heldSeconds",
                          "expiresAt",
                          "revokedAt",
                          "createdAt")) m.put(key, l.get(key));
                  m.put("source", l.get("sourceKind"));
                  m.put("mode", l.get("providerMode"));
                  return m;
                })
            .toList());
    result.put(
        "notice",
        "One interview credit equals 60 server-metered active seconds. Study coins and paid-content"
            + " access are separate. Free allowances may expire; paid credits do not expire."
            + " Refunds and provider-verified lost disputes reverse the original grant and may"
            + " leave a negative balance if time was already used. TEST purchases are usable only"
            + " in the TEST payment environment.");
    return result;
  }

  public Map<String, Object> quote(String owner, int maxSeconds) {
    seconds(maxSeconds);
    long available = available(balances(owner));
    return Map.of(
        "requiredSeconds",
        maxSeconds,
        "availableSeconds",
        available,
        "shortfallSeconds",
        Math.max(0, maxSeconds - available),
        "canReserve",
        verified(owner) && available >= maxSeconds,
        "secondsPerCredit",
        60);
  }

  /** Read-only round-aware join capability; free wallet balance remains separate from its hold. */
  public Map<String, Object> quoteForRound(String owner, String roundId, int maxSeconds) {
    var result = new LinkedHashMap<>(quote(owner, maxSeconds));
    var r = round(owner, roundId);
    var holds =
        db.rows(
            "select state,reserved_seconds from interview_credit_holds where account_id=? and"
                + " round_id=?",
            owner,
            roundId);
    boolean held = !holds.isEmpty() && "HELD".equals(holds.getFirst().get("state"));
    boolean funded =
        held
            && integer(holds.getFirst(), "reservedSeconds") == maxSeconds
            && fundingValid(owner, roundId);
    boolean finalized = !holds.isEmpty() && !held;
    boolean joinable =
        Set.of("READY", "PAUSED", "RECONNECTING", "JOINING").contains(r.get("sessionStatus"))
            && Set.of("READY", "PAUSED", "RECONNECTING", "JOINING").contains(r.get("status"));
    result.put("heldForRoundSeconds", held ? integer(holds.getFirst(), "reservedSeconds") : 0);
    result.put(
        "canJoin",
        joinable
            && !finalized
            && (funded || (holds.isEmpty() && Boolean.TRUE.equals(result.get("canReserve")))));
    if (funded) result.put("shortfallSeconds", 0);
    return result;
  }

  private Map<String, Object> round(String owner, String round) {
    return db.one(
        "select r.*,s.account_id,s.status as session_status from ai_interview_rounds r join"
            + " ai_interview_sessions s on s.id=r.session_id where r.id=? and s.account_id=? and"
            + " s.deleted_at is null",
        round,
        owner);
  }

  public Map<String, Object> reserve(String owner, String roundId, int maxSeconds, String request) {
    seconds(maxSeconds);
    if (request == null || !request.matches("[A-Za-z0-9_-]{1,100}"))
      throw error(400, "A bounded reservation request ID is required");
    return tx.execute(
        s -> {
          lock(owner);
          var round = round(owner, roundId);
          if (integer(round, "maxSeconds") != maxSeconds)
            throw error(409, "Reservation duration must match the server round");
          String fingerprint = hash(roundId + ":" + maxSeconds);
          var previous =
              db.rows(
                  "select * from interview_credit_holds where account_id=? and (client_request_id=?"
                      + " or round_id=?)",
                  owner,
                  request,
                  roundId);
          if (!previous.isEmpty()) {
            if (previous.size() != 1 || !fingerprint.equals(previous.getFirst().get("requestHash")))
              throw error(409, "Credit reservation conflicts with an earlier request");
            return holdResult(owner, previous.getFirst());
          }
          if (!verified(owner))
            throw error(403, "Verify your email before reserving interview credits");
          var lots = balances(owner);
          if (available(lots) < maxSeconds)
            throw error(409, "Insufficient interview credits for this round");
          String id = id();
          db.update(
              "insert into"
                  + " interview_credit_holds(id,account_id,round_id,client_request_id,request_hash,reserved_seconds,state,created_at,updated_at)"
                  + " values(?,?,?,?,?,?,'HELD',?,?)",
              id,
              owner,
              roundId,
              request,
              fingerprint,
              maxSeconds,
              time(),
              time());
          long left = maxSeconds;
          for (var lot : lots) {
            if (left == 0) break;
            if (lot.get("revokedAt") != null
                || (lot.get("expiresAt") != null
                    && !Instant.parse(lot.get("expiresAt").toString()).isAfter(clock.instant())))
              continue;
            long free =
                ((Number) lot.get("balanceSeconds")).longValue()
                    - ((Number) lot.get("heldSeconds")).longValue();
            if (free <= 0) continue;
            long amount = Math.min(free, left);
            db.update(
                "insert into interview_credit_allocations(hold_id,lot_id,reserved_seconds)"
                    + " values(?,?,?)",
                id,
                lot.get("id"),
                amount);
            left -= amount;
          }
          if (left != 0)
            throw error(409, "Available interview credits changed; refresh the wallet");
          return holdResult(owner, db.one("select * from interview_credit_holds where id=?", id));
        });
  }

  public Map<String, Object> settle(String owner, String roundId, int activeSeconds) {
    if (activeSeconds < 0 || activeSeconds > 7200) throw error(400, "Invalid metered seconds");
    return tx.execute(
        s -> {
          lock(owner);
          var round = round(owner, roundId);
          if (activeSeconds
              != Math.min(integer(round, "activeSeconds"), integer(round, "maxSeconds")))
            throw error(409, "Credit spending must match retained server activity");
          return finalizeHold(owner, roundId, activeSeconds, false);
        });
  }

  public Map<String, Object> release(String owner, String roundId) {
    return tx.execute(
        s -> {
          lock(owner);
          var r = round(owner, roundId);
          return finalizeHold(
              owner,
              roundId,
              Math.min(integer(r, "activeSeconds"), integer(r, "maxSeconds")),
              true);
        });
  }

  private Map<String, Object> finalizeHold(
      String owner, String roundId, int active, boolean release) {
    var matches =
        db.rows(
            "select * from interview_credit_holds where account_id=? and round_id=? for update",
            owner,
            roundId);
    if (matches.isEmpty()) {
      if (active != 0)
        throw error(
            409,
            "Retained active time has no credit reservation; support must reconcile this round");
      var result = new LinkedHashMap<String, Object>();
      result.put("hold", null);
      result.put("wallet", wallet(owner));
      return result;
    }
    var hold = matches.getFirst();
    if (!"HELD".equals(hold.get("state"))) {
      if (!release && integer(hold, "consumedSeconds") != active)
        throw error(409, "This round's credit settlement is already final");
      return holdResult(owner, hold);
    }
    if (active > integer(hold, "reservedSeconds"))
      throw error(409, "Metered time exceeds the reserved round maximum");
    int left = active;
    for (var allocation :
        db.rows(
            "select a.* from interview_credit_allocations a join interview_credit_lots l on"
                + " l.id=a.lot_id where a.hold_id=? order by case when l.expires_at is null then 1"
                + " else 0 end,l.expires_at,l.created_at,l.id",
            hold.get("id"))) {
      int consumed = Math.min(left, integer(allocation, "reservedSeconds"));
      if (consumed > 0) {
        entry(owner, allocation.get("lotId").toString(), "SPEND", -consumed, "ROUND", roundId);
        db.update(
            "update interview_credit_allocations set consumed_seconds=? where hold_id=? and"
                + " lot_id=?",
            consumed,
            hold.get("id"),
            allocation.get("lotId"));
        left -= consumed;
      }
    }
    if (left != 0) throw error(409, "Credit allocation could not settle the retained round time");
    db.update(
        "update interview_credit_holds set consumed_seconds=?,state=?,finalized_at=?,updated_at=?"
            + " where id=?",
        active,
        active == 0 && release ? "RELEASED" : "SETTLED",
        time(),
        time(),
        hold.get("id"));
    return holdResult(
        owner, db.one("select * from interview_credit_holds where id=?", hold.get("id")));
  }

  private Map<String, Object> holdResult(String owner, Map<String, Object> hold) {
    return Map.of("hold", hold, "wallet", wallet(owner));
  }

  public boolean fundingValid(String owner, String roundId) {
    return db.count(
                "select count(*) from interview_credit_holds where account_id=? and round_id=? and"
                    + " state='HELD'",
                owner,
                roundId)
            == 1
        && db.count(
                "select count(*) from interview_credit_holds h join interview_credit_allocations a"
                    + " on a.hold_id=h.id join interview_credit_lots l on l.id=a.lot_id where"
                    + " h.account_id=? and h.round_id=? and h.state='HELD' and (l.revoked_at is not"
                    + " null or(l.provider_mode<>'NONE' and l.provider_mode<>?))",
                owner,
                roundId,
                mode())
            == 0;
  }

  private boolean has(String owner, String source, String key) {
    return db.count(
            "select count(*) from interview_credit_lots where account_id=? and source_kind=? and"
                + " source_key=?",
            owner,
            source,
            key)
        > 0;
  }

  private String grant(
      String owner, String source, String key, int seconds, OffsetDateTime expiry, String mode) {
    if (has(owner, source, key))
      return db.one(
              "select id from interview_credit_lots where account_id=? and source_kind=? and"
                  + " source_key=?",
              owner,
              source,
              key)
          .get("id")
          .toString();
    String lot = id();
    db.update(
        "insert into"
            + " interview_credit_lots(id,account_id,source_kind,source_key,granted_seconds,provider_mode,expires_at,created_at)"
            + " values(?,?,?,?,?,?,?,?)",
        lot,
        owner,
        source,
        key,
        seconds,
        mode,
        expiry,
        time());
    entry(owner, lot, "GRANT", seconds, source, key);
    return lot;
  }

  private void entry(
      String owner, String lot, String kind, int amount, String reference, String key) {
    db.update(
        "insert into"
            + " interview_credit_ledger(id,account_id,lot_id,kind,amount_seconds,reference_kind,reference_id,created_at)"
            + " values(?,?,?,?,?,?,?,?)",
        id(),
        owner,
        lot,
        kind,
        amount,
        reference,
        key,
        time());
  }

  public Map<String, Object> sync(String owner) {
    return tx.execute(
        s -> {
          lock(owner);
          if (!verified(owner))
            throw error(403, "Verify your email before claiming interview allowances");
          var p = policy();
          if (integer(p, "welcomeCredits") > 0)
            grant(
                owner,
                "WELCOME",
                "verified-once",
                integer(p, "welcomeCredits") * 60,
                time().plusDays(integer(p, "welcomeExpiryDays")),
                "NONE");
          boolean legacyAllowance =
              access.products(owner).stream()
                  .anyMatch(
                      product ->
                          Set.of("incident-pack", "company-pass").contains(product.get("id")));
          if (integer(p, "monthlyPlanCredits") > 0 && legacyAllowance) {
            var month = YearMonth.from(clock.instant().atOffset(ZoneOffset.UTC));
            grant(
                owner,
                "MONTHLY",
                month.toString(),
                integer(p, "monthlyPlanCredits") * 60,
                month.plusMonths(1).atDay(1).atStartOfDay().atOffset(ZoneOffset.UTC),
                mode());
          }
          return wallet(owner);
        });
  }

  private String eligibleReward(String owner, Map<String, Object> p) {
    var rows =
        db.rows(
            "select s.id from ai_interview_sessions s join ai_interview_rounds r on"
                + " r.session_id=s.id where s.account_id=? and s.status='COMPLETED' and"
                + " s.deleted_at is null and exists(select 1 from ai_interview_events e where"
                + " e.session_id=s.id and e.role='LEARNER' and e.kind='TRANSCRIPT_FINAL' and"
                + " length(trim(e.text_content))>0) group by s.id,s.ended_at having"
                + " sum(r.active_seconds)>=? order by s.ended_at,s.id limit 1",
            owner,
            integer(p, "rewardMinActiveSeconds"));
    return rows.isEmpty() ? null : rows.getFirst().get("id").toString();
  }

  public Map<String, Object> claimReward(String owner) {
    return tx.execute(
        s -> {
          lock(owner);
          if (!verified(owner)) throw error(403, "Verify your email first");
          var p = policy();
          if (has(owner, "REWARD", "first-completed")) return wallet(owner);
          if (integer(p, "rewardCredits") == 0 || eligibleReward(owner, p) == null)
            throw error(
                409,
                "Complete an eligible interview with retained learner participation and sufficient"
                    + " active time first");
          grant(
              owner,
              "REWARD",
              "first-completed",
              integer(p, "rewardCredits") * 60,
              time().plusDays(integer(p, "rewardExpiryDays")),
              "NONE");
          return wallet(owner);
        });
  }

  public Map<String, Object> history(String owner, int page, int size) {
    page(page, size);
    return Map.of(
        "items",
        db.rows(
            "select id,lot_id,kind,amount_seconds,reference_kind,reference_id,created_at from"
                + " interview_credit_ledger where account_id=? order by created_at desc,id limit ?"
                + " offset ?",
            owner,
            size,
            page * size),
        "total",
        db.count("select count(*) from interview_credit_ledger where account_id=?", owner),
        "page",
        page,
        "size",
        size);
  }

  public boolean isCreditProduct(String product) {
    return product != null
        && db.count("select count(*) from interview_credit_packs where product_id=?", product) > 0;
  }

  public Map<String, Object> packs(boolean admin) {
    return Map.of(
        "items",
        db
            .rows(
                "select"
                    + " c.id,p.title,c.description,c.credit_seconds,p.price_minor,p.currency,c.provider_mode"
                    + " as mode,c.enabled,c.edit_version,c.created_at,c.updated_at from"
                    + " interview_credit_packs c join products p on p.id=c.product_id"
                    + (admin ? "" : " where c.enabled=true")
                    + " order by c.credit_seconds,c.id")
            .stream()
            .map(
                p -> {
                  var out = new LinkedHashMap<>(p);
                  out.put("credits", integer(p, "creditSeconds") / 60.0);
                  out.put(
                      "paymentAvailable",
                      payments.configured()
                          && mode().equals(p.get("mode"))
                          && Boolean.TRUE.equals(p.get("enabled")));
                  return out;
                })
            .toList(),
        "provider",
        "RAZORPAY",
        "paymentMode",
        mode(),
        "paymentAvailable",
        payments.configured(),
        "unavailableReason",
        Objects.toString(payments.unavailableReason(), ""));
  }

  public String checkoutProduct(String owner, String pack) {
    if (!verified(owner)) throw error(403, "Verify your email before buying interview credits");
    var row = db.one("select product_id from interview_credit_packs where id=?", pack);
    return row.get("productId").toString();
  }

  /** Called within the existing billing account transaction before it snapshots price. */
  public void lockCheckoutProduct(String product, Integer expectedVersion) {
    var pack =
        db.one("select * from interview_credit_packs where product_id=? for update", product);
    if (expectedVersion != null && expectedVersion != integer(pack, "editVersion"))
      throw new PackChanged();
    if (!Boolean.TRUE.equals(pack.get("enabled")) || !mode().equals(pack.get("providerMode")))
      throw error(409, "This credit pack is not available in the current payment environment");
  }

  public void snapshotOrder(String order, String product) {
    var pack = db.one("select * from interview_credit_packs where product_id=?", product);
    db.update(
        "insert into"
            + " interview_credit_order_packs(order_id,pack_id,pack_version,credit_seconds,created_at)"
            + " values(?,?,?,?,?)",
        order,
        pack.get("id"),
        pack.get("editVersion"),
        pack.get("creditSeconds"),
        time());
  }

  /** Must run under the billing account lock, after provider facts were verified. */
  public void paymentState(Map<String, Object> order, String state) {
    tx.executeWithoutResult(
        status -> {
          lock(order.get("accountId").toString());
          paymentStateLocked(order, state);
        });
  }

  private void paymentStateLocked(Map<String, Object> order, String state) {
    var rows =
        db.rows(
            "select * from interview_credit_order_packs where order_id=? for update",
            order.get("id"));
    if (rows.isEmpty())
      throw error(503, "Credit purchase snapshot is not ready; retry verification");
    var snapshot = rows.getFirst();
    String owner = order.get("accountId").toString(), id = order.get("id").toString();
    if (Set.of("REFUNDED", "DISPUTED").contains(state)) {
      if (snapshot.get("revokedAt") == null) {
        if (snapshot.get("grantedLotId") != null) {
          String lot = snapshot.get("grantedLotId").toString();
          entry(
              owner,
              lot,
              "REVERSE",
              -integer(snapshot, "creditSeconds"),
              state.equals("DISPUTED") ? "DISPUTE" : "REFUND",
              id);
          db.update("update interview_credit_lots set revoked_at=? where id=?", time(), lot);
        }
        db.update(
            "update interview_credit_order_packs set revoked_at=? where order_id=?", time(), id);
      }
    } else if (state.equals("PAID")
        && snapshot.get("revokedAt") == null
        && snapshot.get("grantedLotId") == null) {
      String lot =
          grant(
              owner,
              "PURCHASE",
              id,
              integer(snapshot, "creditSeconds"),
              null,
              order.get("providerMode").toString());
      db.update(
          "update interview_credit_order_packs set granted_lot_id=? where order_id=?", lot, id);
    }
  }

  public void enrichOrder(Map<String, Object> order) {
    var rows =
        db.rows("select * from interview_credit_order_packs where order_id=?", order.get("id"));
    if (rows.isEmpty()) {
      order.put("purchaseKind", "ACCESS");
      return;
    }
    var row = rows.getFirst();
    order.put("purchaseKind", "INTERVIEW_CREDITS");
    order.put("creditPackId", row.get("packId"));
    order.put("creditPackVersion", row.get("packVersion"));
    order.put("creditQuantitySeconds", row.get("creditSeconds"));
    order.put("creditsGranted", row.get("grantedLotId") != null);
    order.put("creditsRevoked", row.get("revokedAt") != null);
  }

  public Map<String, Object> creditOrders(
      String owner, int page, int size, BillingService billing) {
    page(page, size);
    return Map.of(
        "items",
        db
            .rows(
                "select o.id from payment_orders o join interview_credit_order_packs p on"
                    + " p.order_id=o.id where o.account_id=? order by o.created_at desc,o.id limit"
                    + " ? offset ?",
                owner,
                size,
                page * size)
            .stream()
            .map(o -> billing.order(owner, o.get("id").toString()))
            .toList(),
        "total",
        db.count(
            "select count(*) from payment_orders o join interview_credit_order_packs p on"
                + " p.order_id=o.id where o.account_id=?",
            owner),
        "page",
        page,
        "size",
        size);
  }

  public void requireCreditOrder(String owner, String id) {
    db.one(
        "select o.id from payment_orders o join interview_credit_order_packs p on p.order_id=o.id"
            + " where o.id=? and o.account_id=?",
        id,
        owner);
  }

  public Map<String, Object> promo(String owner, String raw) {
    String code = raw.trim().toUpperCase(Locale.ROOT);
    if (!code.matches("[A-Z0-9][A-Z0-9_-]{7,63}"))
      throw error(400, "Promo codes contain 8 to 64 letters, digits, underscores or hyphens");
    String codeHash = hash(code);
    boolean previous =
        tx.execute(
            s -> {
              lock(owner);
              if (!verified(owner)) throw error(403, "Verify your email before claiming a promo");
              if (db.count(
                      "select count(*) from interview_credit_promo_claims c join"
                          + " interview_credit_promos p on p.id=c.promo_id where c.account_id=? and"
                          + " p.code_hash=?",
                      owner,
                      codeHash)
                  > 0) return true;
              var window =
                  db.rows(
                      "select * from interview_credit_promo_attempts where account_id=?", owner);
              if (window.isEmpty())
                db.update(
                    "insert into"
                        + " interview_credit_promo_attempts(account_id,window_started_at,attempts)"
                        + " values(?,?,1)",
                    owner,
                    time());
              else if (!Instant.parse(window.getFirst().get("windowStartedAt").toString())
                  .isAfter(clock.instant().minusSeconds(60)))
                db.update(
                    "update interview_credit_promo_attempts set window_started_at=?,attempts=1"
                        + " where account_id=?",
                    time(),
                    owner);
              else {
                if (integer(window.getFirst(), "attempts") >= 10)
                  throw error(429, "Promo attempt limit reached; wait one minute");
                db.update(
                    "update interview_credit_promo_attempts set attempts=attempts+1 where"
                        + " account_id=?",
                    owner);
              }
              return false;
            });
    if (previous) return wallet(owner);
    return tx.execute(
        s -> {
          lock(owner);
          var found =
              db.rows(
                  "select * from interview_credit_promos where code_hash=? for update", codeHash);
          if (found.isEmpty()) throw error(400, "Promo code is unavailable");
          var p = found.getFirst();
          if (db.count(
                  "select count(*) from interview_credit_promo_claims where account_id=? and"
                      + " promo_id=?",
                  owner,
                  p.get("id"))
              > 0) return wallet(owner);
          if (!Boolean.TRUE.equals(p.get("enabled"))
              || integer(p, "redemptions") >= integer(p, "maxRedemptions")
              || (p.get("expiresAt") != null
                  && !Instant.parse(p.get("expiresAt").toString()).isAfter(clock.instant())))
            throw error(400, "Promo code is unavailable");
          OffsetDateTime expiry =
              p.get("expiresAt") == null
                  ? null
                  : Instant.parse(p.get("expiresAt").toString()).atOffset(ZoneOffset.UTC);
          String lot =
              grant(
                  owner,
                  "PROMO",
                  p.get("id").toString(),
                  integer(p, "creditSeconds"),
                  expiry,
                  "NONE");
          db.update(
              "insert into interview_credit_promo_claims(promo_id,account_id,lot_id,created_at)"
                  + " values(?,?,?,?)",
              p.get("id"),
              owner,
              lot,
              time());
          db.update(
              "update interview_credit_promos set redemptions=redemptions+1 where id=?",
              p.get("id"));
          return wallet(owner);
        });
  }

  public Map<String, Object> savePolicy(String actor, Map<String, Object> body) {
    only(
        body,
        Set.of(
            "expectedVersion",
            "welcomeCredits",
            "welcomeExpiryDays",
            "monthlyPlanCredits",
            "rewardCredits",
            "rewardMinActiveSeconds",
            "rewardExpiryDays"));
    return tx.execute(
        s -> {
          lock(actor);
          var row = db.one("select * from interview_credit_policy where id=1 for update");
          version(row, body, "version");
          int welcome = number(body, "welcomeCredits", 0, 240),
              welcomeExpiry = number(body, "welcomeExpiryDays", 1, 365),
              monthly = number(body, "monthlyPlanCredits", 0, 240),
              reward = number(body, "rewardCredits", 0, 240),
              minimum = number(body, "rewardMinActiveSeconds", 60, 7200),
              rewardExpiry = number(body, "rewardExpiryDays", 1, 365);
          db.update(
              "update interview_credit_policy set"
                  + " version=version+1,welcome_credits=?,welcome_expiry_days=?,monthly_plan_credits=?,reward_credits=?,reward_min_active_seconds=?,reward_expiry_days=?,updated_at=?"
                  + " where id=1",
              welcome,
              welcomeExpiry,
              monthly,
              reward,
              minimum,
              rewardExpiry,
              time());
          content.audit(
              actor,
              "INTERVIEW_CREDIT_POLICY",
              null,
              "Future grants updated; existing lots and ledger retained");
          return policy();
        });
  }

  public Map<String, Object> savePack(String actor, String id, Map<String, Object> body) {
    only(
        body,
        Set.of(
            "id",
            "title",
            "description",
            "credits",
            "priceMinor",
            "currency",
            "mode",
            "enabled",
            "expectedVersion"));
    String pack = id == null ? string(body, "id", 45) : id;
    if (!pack.matches("[a-z0-9][a-z0-9-]{0,44}")) throw error(400, "Invalid pack ID");
    String title = string(body, "title", 160),
        description = string(body, "description", 1000),
        currency = string(body, "currency", 3),
        mode = string(body, "mode", 10);
    int seconds = number(body, "credits", 1, 10000) * 60,
        price = number(body, "priceMinor", 100, 100000000);
    boolean enabled = bool(body, "enabled");
    if (!Set.of("TEST", "LIVE").contains(mode)
        || !Set.of("USD", "INR", "EUR", "GBP").contains(currency))
      throw error(400, "Unsupported credit pack payment mode or two-decimal currency");
    return tx.execute(
        s -> {
          lock(actor);
          String product = "ai-credit-" + pack;
          if (id == null) {
            if (db.count("select count(*) from interview_credit_packs where id=?", pack) > 0)
              throw error(409, "Pack already exists");
            db.update(
                "insert into products(id,title,price_minor,currency) values(?,?,?,?)",
                product,
                title,
                price,
                currency);
            db.update(
                "insert into"
                    + " interview_credit_packs(id,product_id,description,credit_seconds,provider_mode,enabled,created_at,updated_at)"
                    + " values(?,?,?,?,?,?,?,?)",
                pack,
                product,
                description,
                seconds,
                mode,
                enabled,
                time(),
                time());
          } else {
            var row = db.one("select * from interview_credit_packs where id=? for update", pack);
            version(row, body, "editVersion");
            if (!mode.equals(row.get("providerMode")))
              throw error(409, "Create another pack to change payment environment");
            db.update(
                "update products set title=?,price_minor=?,currency=?,edit_version=edit_version+1"
                    + " where id=?",
                title,
                price,
                currency,
                product);
            db.update(
                "update interview_credit_packs set"
                    + " description=?,credit_seconds=?,enabled=?,edit_version=edit_version+1,updated_at=?"
                    + " where id=?",
                description,
                seconds,
                enabled,
                time(),
                pack);
          }
          content.audit(actor, "INTERVIEW_CREDIT_PACK", null, "pack=" + pack + ", mode=" + mode);
          return db.one(
              "select"
                  + " c.id,p.title,c.description,c.credit_seconds,p.price_minor,p.currency,c.provider_mode"
                  + " as mode,c.enabled,c.edit_version from interview_credit_packs c join products"
                  + " p on p.id=c.product_id where c.id=?",
              pack);
        });
  }

  public List<Map<String, Object>> promos() {
    return db.rows(
        "select"
            + " id,label,credit_seconds,expires_at,max_redemptions,redemptions,enabled,edit_version,created_at,updated_at"
            + " from interview_credit_promos order by created_at desc,id limit 100");
  }

  public Map<String, Object> savePromo(String actor, String id, Map<String, Object> body) {
    only(
        body,
        id == null
            ? Set.of("label", "code", "credits", "expiresAt", "maxRedemptions", "enabled")
            : Set.of(
                "label", "credits", "expiresAt", "maxRedemptions", "enabled", "expectedVersion"));
    String label = string(body, "label", 120),
        code = id == null ? string(body, "code", 64).toUpperCase(Locale.ROOT) : null;
    if (code != null && !code.matches("[A-Z0-9][A-Z0-9_-]{7,63}"))
      throw error(400, "Promo code must contain 8 to 64 safe characters");
    int seconds = number(body, "credits", 1, 10000) * 60,
        max = number(body, "maxRedemptions", 1, 10000);
    boolean enabled = bool(body, "enabled");
    OffsetDateTime expiry = null;
    if (body.get("expiresAt") != null) {
      try {
        expiry = Instant.parse(string(body, "expiresAt", 40)).atOffset(ZoneOffset.UTC);
      } catch (RuntimeException e) {
        throw error(400, "Invalid UTC promo expiry");
      }
      if (!expiry.isAfter(time()) || expiry.isAfter(time().plusDays(365)))
        throw error(400, "Promo expiry must be in the next 365 days");
    }
    OffsetDateTime expires = expiry;
    return tx.execute(
        s -> {
          lock(actor);
          String promo = id == null ? id() : id;
          if (id == null)
            db.update(
                "insert into"
                    + " interview_credit_promos(id,code_hash,label,credit_seconds,expires_at,max_redemptions,enabled,created_at,updated_at)"
                    + " values(?,?,?,?,?,?,?,?,?)",
                promo,
                hash(code),
                label,
                seconds,
                expires,
                max,
                enabled,
                time(),
                time());
          else {
            var row = db.one("select * from interview_credit_promos where id=? for update", id);
            version(row, body, "editVersion");
            if (max < integer(row, "redemptions"))
              throw error(409, "Maximum redemptions cannot be below existing claims");
            db.update(
                "update interview_credit_promos set"
                    + " label=?,credit_seconds=?,expires_at=?,max_redemptions=?,enabled=?,edit_version=edit_version+1,updated_at=?"
                    + " where id=?",
                label,
                seconds,
                expires,
                max,
                enabled,
                time(),
                id);
          }
          content.audit(actor, "INTERVIEW_CREDIT_PROMO", null, "promo=" + promo);
          var result =
              new LinkedHashMap<>(
                  db.one(
                      "select"
                          + " id,label,credit_seconds,expires_at,max_redemptions,redemptions,enabled,edit_version"
                          + " from interview_credit_promos where id=?",
                      promo));
          if (code != null) result.put("code", code);
          return result;
        });
  }

  static void only(Map<String, Object> body, Set<String> keys) {
    if (body == null || !keys.containsAll(body.keySet()))
      throw error(400, "Unexpected credit request fields");
  }

  static String string(Map<String, Object> body, String key, int max) {
    if (!(body.get(key) instanceof String value)
        || value.isBlank()
        || value.length() > max
        || value.chars().anyMatch(c -> c < 32 && c != '\n' && c != '\t'))
      throw error(400, "Invalid " + key);
    return value.trim();
  }

  static boolean bool(Map<String, Object> body, String key) {
    if (!(body.get(key) instanceof Boolean value)) throw error(400, "Invalid " + key);
    return value;
  }

  static int number(Map<String, Object> body, String key, int min, int max) {
    Object raw = body.get(key);
    if (!(raw instanceof Integer || raw instanceof Long))
      throw error(400, "A whole number is required for " + key);
    long value = ((Number) raw).longValue();
    if (value < min || value > max) throw error(400, "Invalid " + key);
    return (int) value;
  }

  static void version(Map<String, Object> row, Map<String, Object> body, String column) {
    if (number(body, "expectedVersion", 0, Integer.MAX_VALUE) != integer(row, column))
      throw error(409, "Credit settings changed; reload before saving");
  }

  static int integer(Map<String, ?> map, String key) {
    return ((Number) map.get(key)).intValue();
  }

  static void seconds(int seconds) {
    if (seconds < 1 || seconds > 7200) throw error(400, "Round duration must be 1 to 7200 seconds");
  }

  static void page(int page, int size) {
    if (page < 0 || page > 10000 || size < 1 || size > 100) throw error(400, "Invalid pagination");
  }
}
