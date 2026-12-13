package com.quavik;

import static com.quavik.AuthController.user;
import static com.quavik.Db.*;

import java.util.*;
import org.springframework.boot.availability.ApplicationAvailability;
import org.springframework.boot.availability.ReadinessState;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class ContentController {
  private final Db db;
  private final ContentService content;
  private final AppProperties props;
  private final LearningService learning;
  private final ApplicationAvailability availability;
  private final PaymentProvider payments;
  private final InterviewProvider interviews;
  private final AdminStudioService studio;
  private final PrepProgressService prepProgress;

  public ContentController(
      Db db,
      ContentService content,
      AppProperties props,
      LearningService learning,
      ApplicationAvailability availability,
      PaymentProvider payments,
      InterviewProvider interviews,
      AdminStudioService studio,
      PrepProgressService prepProgress) {
    this.db = db;
    this.content = content;
    this.props = props;
    this.learning = learning;
    this.availability = availability;
    this.payments = payments;
    this.interviews = interviews;
    this.studio = studio;
    this.prepProgress = prepProgress;
  }

  @GetMapping("/config")
  Map<String, Object> config() {
    var site = studio.site();
    var pack = studio.pack();
    var result = new LinkedHashMap<String, Object>();
    result.putAll(
        Map.of(
            "name",
            site.get("brandName"),
            "tagline",
            site.get("tagline"),
            "price",
            ((Number) pack.get("priceMinor")).doubleValue() / 100.0,
            "currency",
            pack.get("currency"),
            "development",
            props.development(),
            "executionAvailable",
            false,
            "paymentAvailable",
            billingConfigured(),
            "aiAvailable",
            interviews.configured(),
            "executionMessage",
            "Hosted Java, SQL and trusted lab execution are unavailable. Use the versioned local"
                + " lab projects; uploaded reports remain self-reported."));
    result.put("paymentProvider", "RAZORPAY");
    result.put("paymentMode", payments.mode());
    result.put("paymentUnavailableReason", payments.unavailableReason());
    return result;
  }

  boolean billingConfigured() {
    return payments.configured();
  }

  @GetMapping("/health/ready")
  Map<String, Object> ready() {
    if (availability.getReadinessState() != ReadinessState.ACCEPTING_TRAFFIC)
      throw error(503, "Application startup or content import is incomplete");
    db.count("select count(*) from products");
    return Map.of("status", "UP", "execution", "UNAVAILABLE");
  }

  @GetMapping("/catalogue")
  Map<String, Object> catalogue(Authentication auth, @RequestParam Map<String, String> filters) {
    int page = integer(filters.get("page"), 0, 0, 10000),
        size = integer(filters.get("size"), 20, 1, 100);
    StringBuilder sql =
        new StringBuilder(
            "select v.payload from content_items i join content_versions v on v.content_id=i.id and"
                + " v.version=i.current_version where i.publication='PUBLISHED' and"
                + " v.kind<>'LESSON'");
    List<Object> args = new ArrayList<>();
    for (String key : List.of("kind", "topic", "difficulty", "access")) {
      String val = filters.get(key);
      if (val != null && !val.isBlank() && !val.equalsIgnoreCase("all")) {
        sql.append(" and v.").append(key).append("=?");
        args.add(val);
      }
    }
    String q = filters.get("q");
    if (q != null && !q.isBlank()) {
      if (q.length() > 100) throw error(400, "Search is too long");
      sql.append(" and lower(v.title) like ? escape '!'");
      args.add(
          "%"
              + q.toLowerCase(Locale.ROOT).replace("!", "!!").replace("%", "!%").replace("_", "!_")
              + "%");
    }
    String status = filters.get("status");
    if (status != null && !status.equalsIgnoreCase("all") && !status.isBlank()) {
      String u = user(auth);
      if (status.equalsIgnoreCase("NOT_STARTED")) {
        sql.append(
            " and not exists(select 1 from progress p where p.account_id=? and p.content_id=i.id)");
        args.add(u);
      } else {
        sql.append(
            " and exists(select 1 from progress p where p.account_id=? and p.content_id=i.id and"
                + " p.status=?)");
        args.add(u);
        args.add(status);
      }
    }
    var rows = db.rows(sql + " order by i.sort_order,i.id", args.toArray());
    int from = Math.min(rows.size(), page * size), to = Math.min(rows.size(), from + size);
    var items =
        rows.subList(from, to).stream()
            .map(
                r -> {
                  var value = content.listing(db.parse(r.get("payload").toString()), auth);
                  if (auth != null && !auth.getName().equals("anonymousUser")) {
                    var p =
                        db.rows(
                            "select status from progress where account_id=? and content_id=?",
                            auth.getName(),
                            value.get("id"));
                    value.put("status", p.isEmpty() ? "NOT_STARTED" : p.getFirst().get("status"));
                  }
                  return value;
                })
            .toList();
    return Map.of("items", items, "total", rows.size(), "page", page, "size", size);
  }

  private int integer(String value, int fallback, int min, int max) {
    if (value == null) return fallback;
    try {
      int n = Integer.parseInt(value);
      if (n < min || n > max) throw error(400, "Pagination out of range");
      return n;
    } catch (NumberFormatException e) {
      throw error(400, "Invalid pagination");
    }
  }

  @GetMapping("/content/{id}")
  Map<String, Object> detail(@PathVariable String id, Authentication auth) {
    return content.detail(id, auth);
  }

  @GetMapping("/content/{id}/solution")
  Map<String, Object> solution(@PathVariable String id, Authentication auth) {
    var raw = content.allowed(id, auth);
    return Map.of(
        "contentId",
        id,
        "version",
        raw.get("version"),
        "solution",
        Objects.toString(raw.get("solution"), ""),
        "referenceCode",
        Objects.toString(raw.get("referenceCode"), ""),
        "notice",
        "This reviewed reference is one valid approach. Reading it is not verified completion.");
  }

  @GetMapping("/content/{id}/hints/{index}")
  Map<String, Object> hint(@PathVariable String id, @PathVariable int index, Authentication auth) {
    var raw = content.allowed(id, auth);
    if (!(raw.get("hints") instanceof List<?> hints) || index < 0 || index >= hints.size())
      throw error(404, "Hint not found");
    return Map.of("index", index, "hint", hints.get(index));
  }

  @PostMapping("/content/{id}/check")
  @SuppressWarnings("unchecked")
  @Transactional
  Map<String, Object> check(
      @PathVariable String id, Authentication auth, @RequestBody Map<String, Object> body) {
    String u = user(auth);
    var raw = content.allowed(id, auth);
    List<Map<String, Object>> checks = (List<Map<String, Object>>) raw.get("checks");
    if (checks == null || checks.isEmpty()) throw error(400, "This content has no knowledge check");
    if (!(body.get("answers") instanceof List<?> answers) || answers.size() != checks.size())
      throw error(400, "Answer each question");
    int correct = 0;
    List<String> explanations = new ArrayList<>();
    for (int i = 0; i < checks.size(); i++) {
      if (!(answers.get(i) instanceof Number n)) throw error(400, "Answers must be option indices");
      int answer = ((Number) checks.get(i).get("answer")).intValue();
      if (n.intValue() == answer) correct++;
      explanations.add(Objects.toString(checks.get(i).get("explanation"), ""));
    }
    boolean passed = correct == checks.size();
    if (passed) learning.progress(u, id, "CHECK_PASSED", ((Number) raw.get("version")).intValue());
    else learning.revision(u, id, "KNOWLEDGE_CHECK_FAILED");
    return Map.of(
        "passed",
        passed,
        "correct",
        correct,
        "total",
        checks.size(),
        "explanations",
        explanations,
        "provenance",
        "KNOWLEDGE_CHECK");
  }

  @PostMapping("/progress/{id}")
  Map<String, Object> progress(
      @PathVariable String id, Authentication auth, @RequestBody Map<String, Object> body) {
    String status = required(body, "status", 32);
    if (!Set.of("READ", "SELF_COMPLETED", "REVIEW_REQUESTED").contains(status))
      throw error(400, "Unsupported progress state");
    var raw = content.allowed(id, auth);
    String u = user(auth);
    if (status.equals("REVIEW_REQUESTED")) learning.revision(u, id, "REQUESTED_REVIEW");
    else learning.progress(u, id, status, ((Number) raw.get("version")).intValue());
    return Map.of("saved", true, "status", status);
  }

  @GetMapping("/roadmap")
  Map<String, Object> roadmap(Authentication auth) {
    var track = db.one("select * from tracks order by id limit 1");
    var progress = prepProgress.snapshot(auth);
    boolean packAccess = content.pack(auth);
    var authoredSections =
        db.rows(
            "select id,title,description from track_sections where track_id=? order by"
                + " sort_order,id",
            track.get("id"));
    Map<String, List<Map<String, Object>>> itemsBySection = new LinkedHashMap<>();
    List<Map<String, Object>> all = new ArrayList<>(), sections = new ArrayList<>();
    for (var row :
        db.rows(
            "select e.section_id,v.payload from track_entries e join track_sections s on"
                + " s.id=e.section_id join content_items i on i.id=e.content_id join"
                + " content_versions v on v.content_id=i.id and v.version=i.current_version where"
                + " s.track_id=? and i.publication='PUBLISHED' and v.kind<>'LESSON' order by"
                + " s.sort_order,s.id,e.sort_order,e.content_id",
            track.get("id"))) {
      var item = content.listing(db.parse(row.get("payload").toString()), packAccess);
      item.put(
          "progress",
          progress.progress(item.get("id").toString(), ((Number) item.get("version")).intValue()));
      itemsBySection
          .computeIfAbsent(row.get("sectionId").toString(), unused -> new ArrayList<>())
          .add(item);
      all.add(item);
    }
    for (var section : authoredSections) {
      var items = itemsBySection.getOrDefault(section.get("id").toString(), List.of());
      if (items.isEmpty()) continue;
      sections.add(
          Map.of(
              "id",
              section.get("id"),
              "title",
              section.get("title"),
              "description",
              Objects.toString(section.get("description"), "").isBlank()
                  ? "Prerequisites are recommended; free topics remain browsable."
                  : section.get("description"),
              "items",
              items));
    }
    track.put("sections", sections);
    track.put("items", all);
    return track;
  }
}
