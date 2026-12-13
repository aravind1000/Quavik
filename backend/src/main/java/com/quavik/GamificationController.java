package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.error;

import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validator;
import java.util.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class GamificationController {
  private final GamificationService game;
  private final FriendsService friends;
  private final StudyChallengeService challenges;
  private final Db db;
  private final Validator validator;

  public GamificationController(
      GamificationService game,
      FriendsService friends,
      StudyChallengeService challenges,
      Db db,
      Validator validator) {
    this.game = game;
    this.friends = friends;
    this.challenges = challenges;
    this.db = db;
    this.validator = validator;
  }

  private <T> T body(Map<String, Object> input, Set<String> keys, Class<T> type) {
    Map<String, Object> value = input == null ? Map.of() : input;
    if (!keys.containsAll(value.keySet()))
      throw error(400, "Unknown request fields; scores, winners and rewards cannot be submitted");
    for (String key : List.of("expiresInDays", "durationDays", "goalDays")) {
      Object number = value.get(key);
      if (number == null) continue;
      if (!(number instanceof Integer || number instanceof Long))
        throw error(400, "Use integer durations and goals");
      long integer = ((Number) number).longValue();
      if (integer < 1 || integer > (key.equals("expiresInDays") ? 7 : 14))
        throw error(400, "Duration or goal is outside its supported range");
    }
    for (String key :
        List.of(
            "alias", "equippedTitle", "friendshipId", "mode", "clientRequestId", "title", "token"))
      if (value.get(key) != null && !(value.get(key) instanceof String))
        throw error(400, "Use text values for aliases, identifiers and titles");
    if (value.get("optedIn") != null && !(value.get("optedIn") instanceof Boolean))
      throw error(400, "optedIn must be a boolean");
    T result;
    try {
      result = db.json.convertValue(value, type);
    } catch (RuntimeException invalid) {
      throw error(400, "Invalid request field values");
    }
    var errors = validator.validate(result);
    if (!errors.isEmpty()) throw new ConstraintViolationException(errors);
    return result;
  }

  private void empty(Map<String, Object> input) {
    if (input != null && !input.isEmpty())
      throw error(400, "This action accepts no scores or other fields");
  }

  @GetMapping("/gamification/me")
  Map<String, Object> me(Authentication auth) {
    return game.me(user(auth));
  }

  @PutMapping("/gamification/preferences")
  Map<String, Object> preferences(Authentication auth, @RequestBody Map<String, Object> input) {
    return game.save(
        user(auth),
        body(
            input,
            Set.of("expectedVersion", "alias", "optedIn", "equippedTitle"),
            GamificationRequests.Preferences.class));
  }

  @GetMapping("/gamification/leaderboard")
  Map<String, Object> leaderboard(
      Authentication auth,
      @RequestParam(defaultValue = "MONTH") String period,
      @RequestParam(defaultValue = "GLOBAL") String scope,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return game.leaderboard(user(auth), period, scope, page, size);
  }

  @GetMapping("/friends")
  Map<String, Object> friends(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return friends.list(user(auth), page, size);
  }

  @DeleteMapping("/friends/{id}")
  Map<String, Object> remove(Authentication auth, @PathVariable String id) {
    return friends.remove(user(auth), id);
  }

  @GetMapping("/friends/invites")
  Map<String, Object> invites(
      Authentication auth,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "20") int size) {
    return friends.invites(user(auth), page, size);
  }

  @PostMapping("/friends/invites")
  Map<String, Object> invite(
      Authentication auth, @RequestBody(required = false) Map<String, Object> input) {
    return friends.create(
        user(auth),
        body(input, Set.of("expiresInDays"), GamificationRequests.Invite.class).expiresInDays());
  }

  @PostMapping("/friends/invites/preview")
  Map<String, Object> preview(Authentication auth, @RequestBody Map<String, Object> input) {
    return friends.preview(
        user(auth), body(input, Set.of("token"), GamificationRequests.Token.class).token());
  }

  @PostMapping("/friends/invites/accept")
  Map<String, Object> accept(Authentication auth, @RequestBody Map<String, Object> input) {
    return friends.accept(
        user(auth), body(input, Set.of("token"), GamificationRequests.Token.class).token());
  }

  @PostMapping("/friends/invites/{id}/revoke")
  Map<String, Object> revoke(
      Authentication auth,
      @PathVariable String id,
      @RequestBody(required = false) Map<String, Object> input) {
    empty(input);
    return friends.revoke(user(auth), id);
  }

  @GetMapping("/challenges")
  Map<String, Object> challenges(
      Authentication auth,
      @RequestParam(defaultValue = "ALL") String filter,
      @RequestParam(defaultValue = "0") int page,
      @RequestParam(defaultValue = "10") int size) {
    return challenges.list(user(auth), filter, page, size);
  }

  @PostMapping("/challenges")
  Map<String, Object> create(Authentication auth, @RequestBody Map<String, Object> input) {
    return challenges.create(
        user(auth),
        body(
            input,
            Set.of("friendshipId", "mode", "durationDays", "goalDays", "clientRequestId", "title"),
            GamificationRequests.Challenge.class));
  }

  @GetMapping("/challenges/{id}")
  Map<String, Object> challenge(Authentication auth, @PathVariable String id) {
    return challenges.get(user(auth), id);
  }

  @PostMapping("/challenges/{id}/{action}")
  Map<String, Object> act(
      Authentication auth,
      @PathVariable String id,
      @PathVariable String action,
      @RequestBody(required = false) Map<String, Object> input) {
    empty(input);
    return challenges.act(user(auth), id, action);
  }
}
