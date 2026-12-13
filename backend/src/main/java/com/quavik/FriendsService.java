package com.quavik;

import static com.quavik.Db.*;

import java.time.*;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class FriendsService {
  private final Db db;
  private final GamificationService game;

  public FriendsService(Db db, GamificationService game) {
    this.db = db;
    this.game = game;
  }

  private Map<String, Object> invite(Map<String, Object> row) {
    Map<String, Object> out = new LinkedHashMap<>();
    for (String key : List.of("id", "createdAt", "expiresAt", "acceptedAt"))
      out.put(key, row.get(key));
    String status = row.get("status").toString();
    if (status.equals("PENDING")
        && !Instant.parse(row.get("expiresAt").toString()).isAfter(game.now())) status = "EXPIRED";
    out.put("status", status);
    return out;
  }

  Map<String, Object> friendship(String owner, Map<String, Object> row) {
    String peer =
        row.get("accountLow").equals(owner)
            ? row.get("accountHigh").toString()
            : row.get("accountLow").toString();
    return Map.of(
        "id", row.get("id"), "friend", game.identity(peer), "createdAt", row.get("createdAt"));
  }

  Map<String, Object> owned(String owner, String id) {
    return db.one(
        "select * from friendships where id=? and (account_low=? or account_high=?)",
        id,
        owner,
        owner);
  }

  String peer(String owner, Map<String, Object> row) {
    return row.get("accountLow").equals(owner)
        ? row.get("accountHigh").toString()
        : row.get("accountLow").toString();
  }

  boolean accepted(String a, String b) {
    String low = a.compareTo(b) < 0 ? a : b, high = a.compareTo(b) < 0 ? b : a;
    return db.count(
            "select count(*) from friendships where account_low=? and account_high=? and"
                + " status='ACCEPTED'",
            low,
            high)
        > 0;
  }

  @Transactional(readOnly = true)
  public Map<String, Object> list(String owner, int page, int size) {
    GamificationService.page(page, size, 50);
    var rows =
        db.rows(
            "select * from friendships where (account_low=? or account_high=?) and"
                + " status='ACCEPTED' order by created_at desc,id limit ? offset ?",
            owner,
            owner,
            size,
            (long) page * size);
    int total = game.friendCount(owner);
    return Map.of(
        "items",
        rows.stream().map(row -> friendship(owner, row)).toList(),
        "total",
        total,
        "page",
        page,
        "size",
        size,
        "hasNext",
        ((long) page + 1) * size < total);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> invites(String owner, int page, int size) {
    GamificationService.page(page, size, 50);
    int total = db.count("select count(*) from friend_invites where account_id=?", owner);
    return Map.of(
        "items",
        db
            .rows(
                "select * from friend_invites where account_id=? order by created_at desc,id limit"
                    + " ? offset ?",
                owner,
                size,
                (long) page * size)
            .stream()
            .map(this::invite)
            .toList(),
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
  public Map<String, Object> create(String owner, Integer expires) {
    db.one("select id from accounts where id=? for update", owner);
    game.requireAlias(owner);
    int days = expires == null ? 7 : expires;
    if (days < 1 || days > 7) throw error(400, "Choose 1..7 invitation days");
    if (game.friendCount(owner) >= 100) throw error(429, "The limit is 100 accepted friends");
    if (db.count(
                "select count(*) from friend_invites where account_id=? and status='PENDING' and"
                    + " expires_at>?",
                owner,
                game.time())
            >= 10
        || db.count(
                "select count(*) from friend_invites where account_id=? and created_at>=?",
                owner,
                game.time().minusDays(1))
            >= 20) throw error(429, "Invitation limit reached; revoke an unused link or try later");
    String id = id(), token = token();
    db.update(
        "insert into friend_invites(id,account_id,token_hash,status,created_at,expires_at)"
            + " values(?,?,?,'PENDING',?,?)",
        id,
        owner,
        hash(token),
        game.time(),
        game.time().plusDays(days));
    return Map.of(
        "invite",
        invite(db.one("select * from friend_invites where id=?", id)),
        "token",
        token,
        "href",
        "/friends/invite/" + token);
  }

  private Map<String, Object> valid(String token) {
    if (token == null || !token.matches("[A-Za-z0-9_-]{43}"))
      throw error(404, "Invitation not found or no longer available");
    var rows =
        db.rows(
            "select * from friend_invites where token_hash=? and status='PENDING' and expires_at>?",
            hash(token),
            game.time());
    if (rows.isEmpty()) throw error(404, "Invitation not found or no longer available");
    return rows.getFirst();
  }

  @Transactional(readOnly = true)
  public Map<String, Object> preview(String owner, String token) {
    var row = valid(token);
    String inviter = row.get("accountId").toString();
    boolean own = inviter.equals(owner), friends = !own && accepted(owner, inviter);
    boolean alias =
        db.count(
                "select count(*) from gamification_preferences where account_id=? and alias is not"
                    + " null",
                owner)
            > 0;
    String reason =
        own
            ? "OWN_INVITATION"
            : friends
                ? "ALREADY_FRIENDS"
                : !alias
                    ? "ALIAS_REQUIRED"
                    : game.friendCount(owner) >= 100 || game.friendCount(inviter) >= 100
                        ? "FRIEND_LIMIT"
                        : null;
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("inviter", game.identity(inviter));
    result.put("expiresAt", row.get("expiresAt"));
    result.put("isOwn", own);
    result.put("alreadyFriends", friends);
    result.put("canAccept", reason == null);
    result.put("reason", reason);
    return result;
  }

  @Transactional
  public Map<String, Object> accept(String owner, String token) {
    var lookup = valid(token);
    String inviter = lookup.get("accountId").toString();
    if (inviter.equals(owner)) throw error(409, "You cannot accept your own invitation");
    game.lockPair(owner, inviter);
    db.one("select id from friend_invites where id=? for update", lookup.get("id"));
    var current = valid(token);
    game.requireAlias(owner);
    game.requireAlias(inviter);
    if (accepted(owner, inviter)) throw error(409, "You are already friends");
    if (game.friendCount(owner) >= 100 || game.friendCount(inviter) >= 100)
      throw error(429, "A participant has reached the 100-friend limit");
    String low = owner.compareTo(inviter) < 0 ? owner : inviter,
        high = owner.compareTo(inviter) < 0 ? inviter : owner;
    var previous =
        db.rows("select * from friendships where account_low=? and account_high=?", low, high);
    String key = previous.isEmpty() ? id() : previous.getFirst().get("id").toString();
    if (previous.isEmpty())
      db.update(
          "insert into friendships(id,account_low,account_high,status,created_at,updated_at)"
              + " values(?,?,?,'ACCEPTED',?,?)",
          key,
          low,
          high,
          game.time(),
          game.time());
    else
      db.update(
          "update friendships set status='ACCEPTED',created_at=?,updated_at=? where id=?",
          game.time(),
          game.time(),
          key);
    db.update(
        "update friend_invites set status='ACCEPTED',accepted_at=?,accepted_by=? where id=?",
        game.time(),
        owner,
        current.get("id"));
    return friendship(owner, owned(owner, key));
  }

  @Transactional
  public Map<String, Object> revoke(String owner, String id) {
    db.one("select id from accounts where id=? for update", owner);
    var row =
        db.one("select * from friend_invites where id=? and account_id=? for update", id, owner);
    if (row.get("status").equals("ACCEPTED"))
      throw error(409, "An accepted invitation cannot be revoked; remove the friendship instead");
    db.update("update friend_invites set status='REVOKED' where id=?", id);
    return invite(db.one("select * from friend_invites where id=?", id));
  }

  @Transactional
  public Map<String, Object> remove(String owner, String id) {
    var lookup = owned(owner, id);
    game.lockPair(owner, peer(owner, lookup));
    db.update("update friendships set status='REMOVED',updated_at=? where id=?", game.time(), id);
    db.update(
        "update study_challenges set status='CANCELLED',reason='FRIEND_REMOVED',completed_at=?"
            + " where friendship_id=? and status='PENDING'",
        game.time(),
        id);
    return Map.of("removed", true);
  }
}
