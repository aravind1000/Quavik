package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class StudyChallengeService {
  private static final Set<String> TERMINAL =
      Set.of("DECLINED", "CANCELLED", "COMPLETED", "DRAW", "EXPIRED");
  private final Db db;
  private final GamificationService game;
  private final FriendsService friends;
  private final ProfileService profiles;

  public StudyChallengeService(
      Db db, GamificationService game, FriendsService friends, ProfileService profiles) {
    this.db = db;
    this.game = game;
    this.friends = friends;
    this.profiles = profiles;
  }

  private Map<String, Object> owned(String owner, String id) {
    return db.one(
        "select * from study_challenges where id=? and (creator_id=? or recipient_id=?)",
        id,
        owner,
        owner);
  }

  private Instant instant(Object value) {
    return value == null ? null : Instant.parse(value.toString());
  }

  private boolean before(Object value) {
    return instant(value).isAfter(game.now());
  }

  private int n(Map<String, Object> row, String key) {
    return ((Number) row.get(key)).intValue();
  }

  private Map<String, Object> rules() {
    return Map.of(
        "id",
        "CHALLENGE_STUDY_DAYS_V1",
        "dateBasis",
        "UTC",
        "description",
        "A friendly study-day challenge, never a coding judge or employment assessment.",
        "notes",
        List.of(
            "Only qualifying retained study timestamps at or after acceptance and strictly before"
                + " the deadline count. Earlier activity on the same UTC date cannot be replayed.",
            "Each participant counts a UTC date once, capped at the duration in days. A duration is"
                + " elapsed 24-hour days from acceptance, so a midday start can touch an extra UTC"
                + " date.",
            "Duel: after the deadline, the higher study-day count wins only if it meets the goal;"
                + " equal qualifying counts draw. Neither meeting the goal expires without a"
                + " winner.",
            "Cooperative: the participants' study-day counts are added; meeting the shared goal"
                + " completes together, otherwise the challenge expires. The same UTC date may"
                + " contribute once per participant.",
            "Refresh captures server-held study-day evidence. Captured evidence remains if its"
                + " original record changes; refresh after the deadline freezes the result. GET"
                + " requests never write results.",
            "No early winner, client-provided score, coins, paid access, or verified coding"
                + " achievement is awarded. Removing a friend cancels pending invitations, not an"
                + " already active challenge."));
  }

  private TreeMap<LocalDate, Instant> days(
      Map<String, Object> row, String account, Map<String, List<Instant>> cache) {
    TreeMap<LocalDate, Instant> result = new TreeMap<>();
    Instant start = instant(row.get("startedAt")), end = instant(row.get("deadlineAt"));
    if (start == null) return result;
    for (var recorded :
        db.rows(
            "select study_date,source_activity_at from challenge_study_days where challenge_id=?"
                + " and account_id=?",
            row.get("id"),
            account))
      result.put(
          LocalDate.parse(recorded.get("studyDate").toString()),
          instant(recorded.get("sourceActivityAt")));
    if (!TERMINAL.contains(row.get("status"))) {
      for (Instant at :
          cache.computeIfAbsent(account, a -> profiles.retainedActivity(a).timestamps()))
        if (!at.isBefore(start) && at.isBefore(end) && !at.isAfter(game.now()))
          result.merge(
              LocalDate.ofInstant(at, ZoneOffset.UTC), at, (a, b) -> a.isBefore(b) ? a : b);
    }
    while (result.size() > n(row, "durationDays")) result.pollLastEntry();
    return result;
  }

  private record Outcome(String status, String winner, String reason) {}

  private Outcome outcome(Map<String, Object> row, int a, int b) {
    String stored = row.get("status").toString();
    if (TERMINAL.contains(stored))
      return new Outcome(
          stored,
          Objects.toString(row.get("winnerId"), null),
          Objects.toString(row.get("reason"), null));
    if (stored.equals("PENDING"))
      return before(row.get("invitationExpiresAt"))
          ? new Outcome("PENDING", null, null)
          : new Outcome("EXPIRED", null, "INVITATION_EXPIRED");
    if (before(row.get("deadlineAt"))) return new Outcome("ACTIVE", null, null);
    int goal = n(row, "goalDays");
    if (row.get("mode").equals("COOPERATIVE"))
      return a + b >= goal
          ? new Outcome("COMPLETED", null, "SHARED_GOAL_REACHED")
          : new Outcome("EXPIRED", null, "GOAL_NOT_MET");
    if (Math.max(a, b) < goal) return new Outcome("EXPIRED", null, "GOAL_NOT_MET");
    if (a == b) return new Outcome("DRAW", null, "EQUAL_STUDY_DAYS");
    return new Outcome(
        "COMPLETED",
        row.get(a > b ? "creatorId" : "recipientId").toString(),
        "STUDY_DAY_GOAL_REACHED");
  }

  private Map<String, Object> detail(
      String owner, Map<String, Object> row, Map<String, List<Instant>> cache) {
    String a = row.get("creatorId").toString(), b = row.get("recipientId").toString();
    int ac = days(row, a, cache).size(), bc = days(row, b, cache).size();
    Outcome outcome = outcome(row, ac, bc);
    boolean pending = outcome.status.equals("PENDING"),
        active = outcome.status.equals("ACTIVE"),
        storedTerminal = TERMINAL.contains(row.get("status"));
    List<Map<String, Object>> participants = new ArrayList<>();
    for (String participant : List.of(a, b)) {
      Map<String, Object> person = new LinkedHashMap<>(game.identity(participant));
      int count = participant.equals(a) ? ac : bc;
      person.put("role", participant.equals(a) ? "CHALLENGER" : "FRIEND");
      person.put("isMe", participant.equals(owner));
      person.put("studyDays", count);
      person.put(
          "goalReached",
          row.get("mode").equals("COOPERATIVE")
              ? ac + bc >= n(row, "goalDays")
              : count >= n(row, "goalDays"));
      participants.add(person);
    }
    Map<String, Object> result = new LinkedHashMap<>();
    for (String key :
        List.of(
            "id",
            "title",
            "mode",
            "durationDays",
            "goalDays",
            "createdAt",
            "invitationExpiresAt",
            "startedAt",
            "deadlineAt",
            "completedAt",
            "progressUpdatedAt")) result.put(key, row.get(key));
    result.put("status", outcome.status);
    result.put("settled", storedTerminal);
    result.put(
        "winnerPublicId",
        outcome.winner == null ? null : game.identity(outcome.winner).get("publicId"));
    result.put("reason", outcome.reason);
    if (!storedTerminal && TERMINAL.contains(outcome.status))
      result.put(
          "completedAt",
          row.get("startedAt") == null ? row.get("invitationExpiresAt") : row.get("deadlineAt"));
    result.put("participants", participants);
    result.put("canAccept", pending && b.equals(owner));
    result.put("canDecline", pending && b.equals(owner));
    result.put("canCancel", (pending && a.equals(owner)) || active);
    result.put("canRefresh", !storedTerminal && !pending);
    result.put("rules", rules());
    return result;
  }

  @Transactional(readOnly = true)
  public Map<String, Object> get(String owner, String id) {
    return detail(owner, owned(owner, id), new HashMap<>());
  }

  @Transactional(readOnly = true)
  public Map<String, Object> list(String owner, String filter, int page, int size) {
    GamificationService.page(page, size, 20);
    String condition =
        switch (filter) {
          case "ALL" -> "";
          case "INCOMING" -> " and recipient_id=? and status='PENDING' and invitation_expires_at>?";
          case "ACTIVE" -> " and status='ACTIVE' and deadline_at>?";
          case "HISTORY" ->
              " and (status in ('DECLINED','CANCELLED','COMPLETED','DRAW','EXPIRED') or"
                  + " (status='ACTIVE' and deadline_at<=?) or (status='PENDING' and"
                  + " invitation_expires_at<=?))";
          default -> throw error(400, "Unknown challenge filter");
        };
    List<Object> args = new ArrayList<>(List.of(owner, owner));
    if (filter.equals("INCOMING")) args.addAll(List.of(owner, game.time()));
    else if (filter.equals("ACTIVE")) args.add(game.time());
    else if (filter.equals("HISTORY")) args.addAll(List.of(game.time(), game.time()));
    String where = " where (creator_id=? or recipient_id=?)" + condition;
    int total =
        ((Number)
                db.one("select count(*) as total from study_challenges" + where, args.toArray())
                    .get("total"))
            .intValue();
    args.add(size);
    args.add((long) page * size);
    Map<String, List<Instant>> cache = new HashMap<>();
    var items =
        db
            .rows(
                "select * from study_challenges"
                    + where
                    + " order by created_at desc,id limit ? offset ?",
                args.toArray())
            .stream()
            .map(row -> detail(owner, row, cache))
            .toList();
    return Map.of(
        "items",
        items,
        "total",
        total,
        "page",
        page,
        "size",
        size,
        "hasNext",
        ((long) page + 1) * size < total);
  }

  @Transactional
  public Map<String, Object> create(String owner, GamificationRequests.Challenge input) {
    if (input.goalDays() > input.durationDays()) throw error(400, "Goal must be 1..durationDays");
    String request;
    try {
      request = UUID.fromString(input.clientRequestId()).toString();
    } catch (IllegalArgumentException e) {
      throw error(400, "Use a UUID clientRequestId");
    }
    var relationship = friends.owned(owner, input.friendshipId());
    String peer = friends.peer(owner, relationship);
    game.lockPair(owner, peer);
    String title =
        input.title() == null || input.title().isBlank()
            ? (input.mode().equals("DUEL") ? "Study-day duel" : "Study together")
            : input.title().trim();
    if (title.codePoints().anyMatch(c -> Character.isISOControl(c)))
      throw error(400, "Use a plain text title");
    String digest =
        hash(
            db.stringify(
                List.of(
                    input.friendshipId(),
                    input.mode(),
                    input.durationDays(),
                    input.goalDays(),
                    title)));
    var prior =
        db.rows(
            "select * from study_challenges where creator_id=? and client_request_id=?",
            owner,
            request);
    if (!prior.isEmpty()) {
      if (!prior.getFirst().get("requestHash").equals(digest))
        throw error(409, "This request ID was already used for another challenge");
      return detail(owner, prior.getFirst(), new HashMap<>());
    }
    if (!friends.accepted(owner, peer)) throw error(409, "An accepted friendship is required");
    game.requireAlias(owner);
    game.requireAlias(peer);
    for (String participant : List.of(owner, peer))
      if (db.count(
              "select count(*) from study_challenges where (creator_id=? or recipient_id=?) and"
                  + " ((status='PENDING' and invitation_expires_at>?) or (status='ACTIVE' and"
                  + " deadline_at>?))",
              participant,
              participant,
              game.time(),
              game.time())
          >= 20) throw error(429, "A participant has 20 open challenges");
    if (db.count(
            "select count(*) from study_challenges where creator_id=? and created_at>=?",
            owner,
            game.time().minusDays(1))
        >= 10) throw error(429, "At most 10 challenges can be created per 24 hours");
    String id = id();
    db.update(
        "insert into"
            + " study_challenges(id,friendship_id,creator_id,recipient_id,client_request_id,request_hash,title,mode,duration_days,goal_days,rule_id,status,created_at,invitation_expires_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,'CHALLENGE_STUDY_DAYS_V1','PENDING',?,?)",
        id,
        input.friendshipId(),
        owner,
        peer,
        request,
        digest,
        title,
        input.mode(),
        input.durationDays(),
        input.goalDays(),
        game.time(),
        game.time().plusDays(7));
    return get(owner, id);
  }

  @Transactional
  public Map<String, Object> act(String owner, String id, String action) {
    var lookup = owned(owner, id);
    game.lockPair(lookup.get("creatorId").toString(), lookup.get("recipientId").toString());
    var row = db.one("select * from study_challenges where id=? for update", id);
    if (action.equals("refresh")) {
      if (!TERMINAL.contains(row.get("status"))) {
        Map<String, List<Instant>> cache = new HashMap<>();
        for (String participant :
            List.of(row.get("creatorId").toString(), row.get("recipientId").toString()))
          for (var day : days(row, participant, cache).entrySet())
            if (db.count(
                    "select count(*) from challenge_study_days where challenge_id=? and"
                        + " account_id=? and study_date=?",
                    id,
                    participant,
                    day.getKey())
                == 0)
              db.update(
                  "insert into"
                      + " challenge_study_days(challenge_id,account_id,study_date,source_activity_at,captured_at)"
                      + " values(?,?,?,?,?)",
                  id,
                  participant,
                  day.getKey(),
                  OffsetDateTime.ofInstant(day.getValue(), ZoneOffset.UTC),
                  game.time());
        int a = days(row, row.get("creatorId").toString(), cache).size(),
            b = days(row, row.get("recipientId").toString(), cache).size();
        Outcome outcome = outcome(row, a, b);
        db.update(
            "update study_challenges set"
                + " status=?,winner_id=?,reason=?,progress_updated_at=?,completed_at=? where id=?",
            outcome.status,
            outcome.winner,
            outcome.reason,
            game.time(),
            TERMINAL.contains(outcome.status)
                ? OffsetDateTime.ofInstant(
                    instant(
                        row.get("startedAt") == null
                            ? row.get("invitationExpiresAt")
                            : row.get("deadlineAt")),
                    ZoneOffset.UTC)
                : null,
            id);
      }
      return get(owner, id);
    }
    Outcome outcome = outcome(row, 0, 0);
    boolean pending = outcome.status.equals("PENDING"),
        active = outcome.status.equals("ACTIVE"),
        recipient = row.get("recipientId").equals(owner);
    switch (action) {
      case "accept" -> {
        if (!pending || !recipient)
          throw error(409, "Only the invited friend can accept a pending challenge");
        if (!friends.accepted(owner, row.get("creatorId").toString()))
          throw error(409, "The friendship is no longer active");
        db.update(
            "update study_challenges set status='ACTIVE',started_at=?,deadline_at=? where id=?",
            game.time(),
            game.time().plusDays(n(row, "durationDays")),
            id);
      }
      case "decline" -> {
        if (!pending || !recipient)
          throw error(409, "Only the invited friend can decline a pending challenge");
        db.update(
            "update study_challenges set status='DECLINED',completed_at=?,reason='DECLINED' where"
                + " id=?",
            game.time(),
            id);
      }
      case "cancel" -> {
        if (!(active || (pending && !recipient)))
          throw error(409, "This challenge can no longer be cancelled");
        db.update(
            "update study_challenges set"
                + " status='CANCELLED',completed_at=?,reason='CANCELLED_BY_PARTICIPANT' where id=?",
            game.time(),
            id);
      }
      default -> throw error(400, "Unknown challenge action");
    }
    return get(owner, id);
  }
}
