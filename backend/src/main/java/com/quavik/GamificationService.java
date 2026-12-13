package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GamificationService {
  static final List<String> TITLE_IDS =
      List.of("STEADY_STARTER", "PRACTICE_BUILDER", "CONSISTENT_LEARNER", "STUDY_ANCHOR");
  static final List<String> TITLE_LABELS =
      List.of("Steady starter", "Practice builder", "Consistent learner", "Study anchor");
  static final List<Integer> MILESTONES = List.of(5, 10, 20, 60);
  private static final Set<String> RESERVED =
      Set.of(
          "admin",
          "administrator",
          "quavik",
          "system",
          "support",
          "moderator",
          "root",
          "me",
          "anonymous",
          "null",
          "undefined",
          "friends",
          "leaderboard");
  private final Db db;
  private final Clock clock;
  private final CoinWalletService coins;

  public GamificationService(Db db, Clock clock, CoinWalletService coins) {
    this.db = db;
    this.clock = clock;
    this.coins = coins;
  }

  Instant now() {
    return clock.instant();
  }

  OffsetDateTime time() {
    return OffsetDateTime.ofInstant(now(), ZoneOffset.UTC);
  }

  static int integer(Object value) {
    if (!(value instanceof Integer || value instanceof Long)
        || ((Number) value).longValue() < 0
        || ((Number) value).longValue() > Integer.MAX_VALUE)
      throw error(400, "Use a nonnegative integer version");
    return ((Number) value).intValue();
  }

  static void page(int page, int size, int max) {
    if (page < 0 || page > 10000 || size < 1 || size > max)
      throw error(400, "Invalid page or size");
  }

  Map<String, Object> preferences(String owner) {
    var rows =
        db.rows(
            "select version,alias,opted_in,equipped_title from gamification_preferences where"
                + " account_id=?",
            owner);
    if (rows.isEmpty()) {
      Map<String, Object> r = new LinkedHashMap<>();
      r.put("version", 0);
      r.put("alias", "");
      r.put("optedIn", false);
      r.put("equippedTitle", null);
      return r;
    }
    return rows.getFirst();
  }

  String title(Object id) {
    if (id == null) return null;
    int index = TITLE_IDS.indexOf(id);
    return index < 0 ? null : TITLE_LABELS.get(index);
  }

  Map<String, Object> identity(String owner) {
    var row =
        db.one(
            "select public_id,alias,equipped_title from gamification_preferences where account_id=?"
                + " and alias is not null",
            owner);
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("publicId", row.get("publicId"));
    out.put("alias", row.get("alias"));
    out.put("title", title(row.get("equippedTitle")));
    return out;
  }

  void requireAlias(String owner) {
    if (db.count(
            "select count(*) from gamification_preferences where account_id=? and alias is not"
                + " null",
            owner)
        == 0)
      throw error(
          409,
          "Save a private alias before using friends or challenges; leaderboard opt-in is"
              + " optional");
  }

  void lockPair(String first, String second) {
    for (String account : new TreeSet<>(List.of(first, second)))
      db.one("select id from accounts where id=? for update", account);
  }

  int friendCount(String owner) {
    return db.count(
        "select count(*) from friendships where status='ACCEPTED' and (account_low=? or"
            + " account_high=?)",
        owner,
        owner);
  }

  List<String> rules() {
    return List.of(
        "Scores are synced Quavik Coins: at most 5 learning points per qualifying UTC study date."
            + " They are not coding verification, a skill ranking, cash or an employment"
            + " prediction.",
        "Monthly scores use the UTC study date, not the sync date. Synced retained historical"
            + " activity may change a past/current-period score; future study/award timestamps are"
            + " excluded.",
        "Only explicitly opted-in aliases appear on leaderboards. Opting out removes your entry"
            + " immediately. Friends scope includes you and accepted friends who also opted in.",
        "Equal scores share competition rank (1, 1, 3). Alias and a random public identifier"
            + " provide stable display ordering; no school rankings are claimed.",
        "Trophies and optional titles reflect rewarded UTC study-date milestones only. Friend"
            + " invitations and challenges never grant coins, paid access or verified"
            + " achievements.");
  }

  private String ledgerFilter() {
    return " r.rule_id='STUDY_DAY_V1' and r.reward_date<=? and r.source_activity_at<=? and"
        + " r.awarded_at<=? ";
  }

  private Map<String, Object> totals(String owner, boolean month) {
    LocalDate today = LocalDate.ofInstant(now(), ZoneOffset.UTC);
    List<Object> params = new ArrayList<>(List.of(owner, today, time(), time()));
    String sql =
        "select coalesce(sum(r.amount),0) as score,count(r.id) as study_days from reward_ledger r"
            + " where r.account_id=? and "
            + ledgerFilter();
    if (month) {
      sql += " and r.reward_date>=?";
      params.add(today.withDayOfMonth(1));
    }
    return db.one(sql, params.toArray());
  }

  @Transactional(readOnly = true)
  public Map<String, Object> me(String owner) {
    var total = totals(owner, false);
    var monthly = totals(owner, true);
    long days = ((Number) total.get("studyDays")).longValue();
    List<Map<String, Object>> trophies = new ArrayList<>(), titles = new ArrayList<>();
    var pref = preferences(owner);
    for (int i = 0; i < 4; i++) {
      boolean earned = days >= MILESTONES.get(i);
      trophies.add(
          Map.of(
              "id",
              "STUDY_DAYS_" + MILESTONES.get(i),
              "label",
              MILESTONES.get(i) + " study dates",
              "requiredDays",
              MILESTONES.get(i),
              "currentDays",
              Math.min(days, MILESTONES.get(i)),
              "earned",
              earned));
      titles.add(
          Map.of(
              "id",
              TITLE_IDS.get(i),
              "label",
              TITLE_LABELS.get(i),
              "requiredDays",
              MILESTONES.get(i),
              "earned",
              earned,
              "equipped",
              TITLE_IDS.get(i).equals(pref.get("equippedTitle"))));
    }
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("preferences", pref);
    out.put("totalCoins", total.get("score"));
    out.put("availableCoins", coins.available(owner));
    out.put("monthlyCoins", monthly.get("score"));
    out.put("studyDays", days);
    out.put("monthlyStudyDays", monthly.get("studyDays"));
    out.put("globalRank", ownRank(owner, "GLOBAL"));
    out.put("friendsRank", ownRank(owner, "FRIENDS"));
    out.put("rankPeriod", "MONTH");
    out.put("title", title(pref.get("equippedTitle")));
    out.put("trophies", trophies);
    out.put("titles", titles);
    out.put("friendCount", friendCount(owner));
    out.put(
        "pendingChallenges",
        db.count(
            "select count(*) from study_challenges where recipient_id=? and status='PENDING' and"
                + " invitation_expires_at>?",
            owner,
            time()));
    out.put("rules", rules());
    return out;
  }

  private Object ownRank(String owner, String scope) {
    var ranked = ranking(owner, "MONTH", scope);
    var own =
        db.rows(
            ranked.sql + " select position_rank from ranked where account_id=?",
            append(ranked.params, owner));
    return own.isEmpty() ? null : own.getFirst().get("positionRank");
  }

  @Transactional
  public Map<String, Object> save(String owner, GamificationRequests.Preferences input) {
    db.one("select id from accounts where id=? for update", owner);
    int version = integer(input.expectedVersion());
    var current = preferences(owner);
    if (((Number) current.get("version")).intValue() != version)
      throw error(409, "Leaderboard preferences changed; reload before saving");
    String alias = input.alias().trim().toLowerCase(Locale.ROOT);
    if (!alias.matches("[a-z0-9][a-z0-9_-]{2,23}") || RESERVED.contains(alias))
      throw error(
          400,
          "Choose a unique 3–24 character alias using lowercase letters, numbers, underscores or"
              + " hyphens");
    String equipped = input.equippedTitle();
    if (equipped != null) {
      int i = TITLE_IDS.indexOf(equipped);
      if (i < 0 || ((Number) totals(owner, false).get("studyDays")).longValue() < MILESTONES.get(i))
        throw error(400, "Only an earned title can be equipped");
    }
    if (db.count("select count(*) from gamification_preferences where account_id=?", owner) == 0)
      db.update(
          "insert into"
              + " gamification_preferences(account_id,public_id,alias,opted_in,equipped_title,version,created_at,updated_at)"
              + " values(?,?,?,?,?,1,?,?)",
          owner,
          id(),
          alias,
          input.optedIn(),
          equipped,
          time(),
          time());
    else
      db.update(
          "update gamification_preferences set"
              + " alias=?,opted_in=?,equipped_title=?,version=version+1,updated_at=? where"
              + " account_id=?",
          alias,
          input.optedIn(),
          equipped,
          time(),
          owner);
    return me(owner);
  }

  private record Ranking(String sql, List<Object> params) {}

  private Ranking ranking(String owner, String period, String scope) {
    if (!Set.of("MONTH", "ALL_TIME").contains(period)
        || !Set.of("GLOBAL", "FRIENDS").contains(scope))
      throw error(400, "Choose MONTH or ALL_TIME and GLOBAL or FRIENDS");
    LocalDate today = LocalDate.ofInstant(now(), ZoneOffset.UTC);
    List<Object> params = new ArrayList<>(List.of(today, time(), time()));
    String restriction = period.equals("MONTH") ? " and r.reward_date>=?" : "";
    if (period.equals("MONTH")) params.add(today.withDayOfMonth(1));
    String visible = "p.opted_in=true";
    if (scope.equals("FRIENDS")) {
      visible +=
          " and (p.account_id=? or exists(select 1 from friendships f where f.status='ACCEPTED' and"
              + " ((f.account_low=? and f.account_high=p.account_id) or (f.account_high=? and"
              + " f.account_low=p.account_id))))";
      params.addAll(List.of(owner, owner, owner));
    }
    return new Ranking(
        "with scores as (select"
            + " p.account_id,p.public_id,p.alias,p.equipped_title,coalesce(sum(r.amount),0) as"
            + " score,count(r.id) as study_days from gamification_preferences p left join"
            + " reward_ledger r on r.account_id=p.account_id and "
            + ledgerFilter()
            + restriction
            + " where "
            + visible
            + " group by p.account_id,p.public_id,p.alias,p.equipped_title),ranked as(select"
            + " scores.*,rank() over(order by score desc) as position_rank from scores where"
            + " score>0) ",
        params);
  }

  private Object[] append(List<Object> values, Object... extra) {
    List<Object> all = new ArrayList<>(values);
    all.addAll(Arrays.asList(extra));
    return all.toArray();
  }

  private List<Map<String, Object>> rows(Ranking ranking, String suffix, Object... args) {
    var data =
        db.rows(
            ranking.sql
                + " select public_id,alias,position_rank,score,study_days,equipped_title,case when"
                + " account_id=? then true else false end as is_me from ranked "
                + suffix,
            args);
    for (var row : data) {
      row.put("rank", row.remove("positionRank"));
      row.put("title", title(row.remove("equippedTitle")));
    }
    return data;
  }

  @Transactional(readOnly = true)
  public Map<String, Object> leaderboard(
      String owner, String period, String scope, int page, int size) {
    page(page, size, 50);
    Ranking r = ranking(owner, period, scope);
    String order = " order by score desc,alias,public_id";
    var entries =
        rows(r, order + " limit ? offset ?", append(r.params, owner, size, (long) page * size));
    var top = rows(r, order + " limit 5", append(r.params, owner));
    var own = rows(r, " where account_id=?", append(r.params, owner, owner));
    LocalDate today = LocalDate.ofInstant(now(), ZoneOffset.UTC);
    long total =
        ((Number)
                db.one(r.sql + " select count(*) as total from ranked", r.params.toArray())
                    .get("total"))
            .longValue();
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("period", period);
    out.put("scope", scope);
    out.put("periodStart", period.equals("MONTH") ? today.withDayOfMonth(1).toString() : null);
    out.put(
        "periodEnd",
        period.equals("MONTH")
            ? today.withDayOfMonth(1).plusMonths(1).toString()
            : today.plusDays(1).toString());
    out.put("today", today.toString());
    out.put("entries", entries);
    out.put("top", top);
    out.put("own", own.isEmpty() ? null : own.getFirst());
    out.put("total", total);
    out.put("page", page);
    out.put("size", size);
    out.put("hasNext", ((long) page + 1) * size < total);
    out.put("rules", rules());
    return out;
  }
}
