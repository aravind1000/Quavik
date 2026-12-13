package com.quavik;

import static com.quavik.Db.*;
import static com.quavik.GoodiesRequests.*;

import java.nio.*;
import java.nio.charset.*;
import java.time.*;
import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Order(30)
public class GoodiesService implements CommandLineRunner {
  static final Map<String, String> ARTIFACTS =
      Map.of(
          "pattern-review-cards-v1",
          "Pattern Review Cards",
          "sql-review-cards-v1",
          "SQL Review Cards",
          "incident-debrief-canvas-v1",
          "Incident Debrief Canvas");
  private final Db db;
  private final Clock clock;
  private final ContentService content;

  public GoodiesService(Db db, Clock clock, ContentService content) {
    this.db = db;
    this.clock = clock;
    this.content = content;
  }

  OffsetDateTime time() {
    return OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
  }

  void lockAccounts(String... owners) {
    for (String owner : new TreeSet<>(Arrays.asList(owners)))
      db.one("select id from accounts where id=? for update", owner);
  }

  void audit(String actor, String action, String id) {
    content.audit(actor, action, id, "Goodies administrative change");
  }

  List<String> rules() {
    return List.of(
        "Quavik Coins have no cash value. Available coins can redeem published Goodies; leaderboard"
            + " scores, trophies and lifetime earnings never decrease when coins are spent.",
        "Prices and fulfilment terms are frozen on each confirmed redemption. A coming-soon item"
            + " cannot be reserved or redeemed.",
        "Digital rewards are original downloadable Quavik learning resources. Manual rewards"
            + " require administrator processing; access, coupons and experiences do not"
            + " automatically change paid entitlements or contact an external provider.",
        "A placed manual order can be cancelled before processing. Administrator refunds restore"
            + " its coins and unfulfilled reserved stock once. Delivered or consumed stock is"
            + " not automatically restocked; real returns need a separate inventory adjustment."
            + " A refunded digital download is revoked, but previously downloaded copies cannot"
            + " be erased.");
  }

  @Override
  @Transactional(rollbackFor = Exception.class)
  public void run(String... args) throws Exception {
    for (var item : ARTIFACTS.entrySet()) {
      byte[] bytes;
      try (var input =
          new ClassPathResource("goodies/" + item.getKey() + ".html").getInputStream()) {
        bytes = input.readNBytes(262145);
      }
      if (bytes.length > 262144) throw new IllegalStateException("Goodie artifact exceeds256KiB");
      String html =
          StandardCharsets.UTF_8
              .newDecoder()
              .onMalformedInput(CodingErrorAction.REPORT)
              .decode(ByteBuffer.wrap(bytes))
              .toString();
      if (html.toLowerCase(Locale.ROOT)
          .matches("(?s).*(<script|<iframe|<object|<embed|javascript:).*"))
        throw new IllegalStateException(
            "Goodie artifact must be self-contained without scripts or external URLs");
      String digest = hash(html);
      var old = db.rows("select sha256 from goodie_artifacts where id=?", item.getKey());
      if (old.isEmpty())
        db.update(
            "insert into goodie_artifacts(id,title,filename,content_type,content,sha256,created_at)"
                + " values(?,?,?,'text/html; charset=UTF-8',?,?,?)",
            item.getKey(),
            item.getValue(),
            item.getKey() + ".html",
            html,
            digest,
            Db.now());
      else if (!old.getFirst().get("sha256").equals(digest))
        throw new IllegalStateException(
            "Immutable goodie artifact changed; publish a new artifact ID: " + item.getKey());
    }
    seed(
        "pattern-review-cards",
        "Pattern Review Cards",
        "A printable pack for turning an algorithm attempt into a structured review.",
        "Original printable pattern review cards with prompts for invariants, edge cases,"
            + " complexity and the next revision. This is a learning aid, not a verified solution"
            + " or interview certification.",
        "CARDS",
        5,
        "pattern-review-cards-v1",
        0);
    seed(
        "sql-review-cards",
        "SQL Review Cards",
        "Printable questions for checking query semantics and SQL reasoning.",
        "Original SQL review cards for joins, grouping, window functions and duplicate-row"
            + " semantics. Use them beside your own exercises; they do not contain protected"
            + " evaluator tests.",
        "SQL",
        10,
        "sql-review-cards-v1",
        1);
    seed(
        "incident-debrief-canvas",
        "Incident Debrief Canvas",
        "A printable investigation worksheet for your next fictional incident lab.",
        "An original debrief canvas for evidence, hypotheses, reproduction, fixes and follow-up"
            + " monitoring. It is a blank learning resource, not an incident solution or a claim of"
            + " verified completion.",
        "CANVAS",
        15,
        "incident-debrief-canvas-v1",
        2);
    coming("quavik-mug", "Quavik study mug", "MUG", 3, "MERCHANDISE", true);
    coming("quavik-bottle", "Quavik bottle", "BOTTLE", 4, "MERCHANDISE", true);
    coming("quavik-hoodie", "Quavik hoodie", "HOODIE", 5, "MERCHANDISE", true);
    coming("quavik-tshirt", "Quavik T-shirt", "TSHIRT", 6, "MERCHANDISE", true);
    coming(
        "guided-practice-session", "Guided practice session", "EXPERIENCE", 7, "EXPERIENCE", false);
  }

  private void seed(
      String id,
      String title,
      String summary,
      String description,
      String illustration,
      int price,
      String artifact,
      int sort) {
    if (db.count("select count(*) from goodie_products where id=?", id) > 0) return;
    Product p =
        new Product(
            title,
            summary,
            description,
            "DIGITAL",
            price,
            "DIGITAL",
            illustration,
            true,
            false,
            artifact,
            false,
            null,
            "Download your original printable HTML resource from the confirmed order. No external"
                + " service or subscription is required.",
            sort);
    insertHead(id, p);
    insertVersion(id, 1, p);
    db.update("update goodie_products set live_version=1,publication='PUBLISHED' where id=?", id);
  }

  private void coming(
      String id, String title, String illustration, int sort, String category, boolean shipping) {
    if (db.count("select count(*) from goodie_products where id=?", id) > 0) return;
    Product p =
        new Product(
            title,
            "A future Quavik reward; fulfilment is not currently configured.",
            "This reward is coming soon. Inventory, pricing and fulfilment must be configured"
                + " before it can be redeemed. No stock, discounts, bookings or delivery"
                + " availability are claimed.",
            category,
            null,
            "MANUAL",
            illustration,
            false,
            shipping,
            null,
            false,
            null,
            "Coming soon. Fulfilment is not configured. No redemption, reservation, session or"
                + " automatic paid access is available.",
            sort);
    insertHead(id, p);
    insertVersion(id, 1, p);
    db.update("update goodie_products set live_version=1,publication='COMING_SOON' where id=?", id);
  }

  private void insertHead(String id, Product p) {
    db.update(
        "insert into"
            + " goodie_products(id,latest_version,publication,sort_order,created_at,updated_at)"
            + " values(?,1,'DRAFT',?,?,?)",
        id,
        p.sort(),
        Db.now(),
        Db.now());
  }

  private void insertVersion(String id, int version, Product p) {
    db.update(
        "insert into"
            + " goodie_product_versions(product_id,version,title,summary,description,category,price_coins,fulfilment,illustration_id,sort_order,featured,requires_shipping,artifact_id,manual_ready,fulfilment_sla_days,fulfilment_instructions,created_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        version,
        p.title(),
        p.summary(),
        p.description(),
        p.category(),
        p.price(),
        p.fulfilment(),
        p.illustration(),
        p.sort(),
        p.featured(),
        p.shipping(),
        p.artifact(),
        p.ready(),
        p.sla(),
        p.instructions(),
        Db.now());
  }

  Map<String, Object> raw(String id, boolean latest) {
    return db.one(
        "select p.publication,p.latest_version,p.live_version,p.stock_remaining,p.stock_version,v.*"
            + " from goodie_products p join goodie_product_versions v on v.product_id=p.id and"
            + " v.version="
            + (latest ? "p.latest_version" : "p.live_version")
            + " where p.id=?",
        id);
  }

  List<String> errors(Map<String, Object> p) {
    List<String> errors = new ArrayList<>();
    if (p.get("priceCoins") == null) errors.add("Set a positive coin price");
    if (p.get("fulfilment").equals("DIGITAL")) {
      if (!p.get("category").equals("DIGITAL"))
        errors.add("Digital fulfilment requires the DIGITAL category");
      if (Boolean.TRUE.equals(p.get("requiresShipping")))
        errors.add("Digital downloads cannot collect shipping information");
      if (!ARTIFACTS.containsKey(Objects.toString(p.get("artifactId"), "")))
        errors.add("Choose an installed immutable digital artifact");
    } else {
      if (!Boolean.TRUE.equals(p.get("manualReady")))
        errors.add("Confirm that manual fulfilment is genuinely ready");
      if (((Number) p.get("stockRemaining")).intValue() < 1)
        errors.add("Configure real available inventory before publishing");
      if (p.get("fulfilmentSlaDays") == null) errors.add("Set a manual fulfilment SLA");
    }
    if (Objects.toString(p.get("fulfilmentInstructions"), "").length() < 20)
      errors.add("Provide meaningful fulfilment instructions");
    return errors;
  }

  Map<String, Object> dto(Map<String, Object> raw, boolean admin) {
    Map<String, Object> p = new LinkedHashMap<>();
    p.put("id", raw.get("productId"));
    for (String key :
        List.of(
            "version",
            "title",
            "summary",
            "description",
            "category",
            "priceCoins",
            "publication",
            "fulfilment",
            "illustrationId",
            "featured",
            "requiresShipping",
            "fulfilmentSlaDays",
            "fulfilmentInstructions",
            "sortOrder")) p.put(key, raw.get(key));
    boolean manual = raw.get("fulfilment").equals("MANUAL"),
        published = raw.get("publication").equals("PUBLISHED");
    int stock = ((Number) raw.get("stockRemaining")).intValue();
    List<String> invalid = errors(raw);
    boolean available = published && invalid.isEmpty() && (!manual || stock > 0);
    p.put("stockRemaining", admin || manual && published ? stock : null);
    p.put("available", available);
    p.put(
        "unavailableReason",
        available
            ? null
            : raw.get("publication").equals("COMING_SOON")
                ? "COMING_SOON"
                : manual && stock < 1 ? "OUT_OF_STOCK" : "UNAVAILABLE");
    if (admin) {
      for (String key :
          List.of("latestVersion", "liveVersion", "artifactId", "manualReady", "stockVersion"))
        p.put(key, raw.get(key));
      p.put(
          "hasUnpublishedChanges",
          !Objects.equals(raw.get("latestVersion"), raw.get("liveVersion")));
      p.put("validationErrors", invalid);
    }
    return p;
  }

  @Transactional(readOnly = true)
  public Map<String, Object> get(String id) {
    var p = raw(id, false);
    if (!Set.of("PUBLISHED", "COMING_SOON").contains(p.get("publication")))
      throw error(404, "Goodie not found");
    return dto(p, false);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> catalogue(String category, String query, int page, int size) {
    GamificationService.page(page, size, 50);
    if (!category.equals("ALL") && !CATEGORIES.contains(category))
      throw error(400, "Unknown category");
    String q = query.trim().toLowerCase(Locale.ROOT);
    if (q.length() > 100) throw error(400, "Search is too long");
    List<Map<String, Object>> all =
        db
            .rows(
                "select"
                    + " p.publication,p.latest_version,p.live_version,p.stock_remaining,p.stock_version,v.*"
                    + " from goodie_products p join goodie_product_versions v on v.product_id=p.id"
                    + " and v.version=p.live_version where p.publication in"
                    + " ('PUBLISHED','COMING_SOON') order by p.sort_order,p.id")
            .stream()
            .filter(
                p ->
                    q.isEmpty()
                        || (p.get("title") + " " + p.get("summary"))
                            .toLowerCase(Locale.ROOT)
                            .contains(q))
            .toList();
    var selected =
        all.stream()
            .filter(p -> category.equals("ALL") || p.get("category").equals(category))
            .toList();
    var facets =
        CATEGORIES.stream()
            .sorted()
            .map(
                c ->
                    Map.of(
                        "id",
                        c,
                        "label",
                        c.charAt(0) + c.substring(1).toLowerCase(Locale.ROOT),
                        "total",
                        all.stream().filter(p -> p.get("category").equals(c)).count()))
            .toList();
    return Map.of(
        "items",
        selected.stream().skip((long) page * size).limit(size).map(p -> dto(p, false)).toList(),
        "total",
        selected.size(),
        "page",
        page,
        "size",
        size,
        "hasNext",
        ((long) page + 1) * size < selected.size(),
        "categories",
        facets,
        "rules",
        rules());
  }

  @Transactional(readOnly = true)
  public Map<String, Object> adminGet(String id) {
    return dto(raw(id, true), true);
  }

  List<Map<String, Object>> artifacts() {
    return ARTIFACTS.keySet().stream()
        .sorted()
        .map(
            id ->
                Map.<String, Object>of(
                    "id",
                    id,
                    "title",
                    ARTIFACTS.get(id),
                    "filename",
                    id + ".html",
                    "downloadHref",
                    "/api/admin/goodies/artifacts/" + id + "/download"))
        .toList();
  }

  @Transactional(readOnly = true)
  public Map<String, Object> adminList(String query, int page, int size) {
    GamificationService.page(page, size, 50);
    if (query.length() > 100) throw error(400, "Search is too long");
    var ids = db.rows("select id from goodie_products order by sort_order,id");
    var all =
        ids.stream()
            .map(p -> raw(p.get("id").toString(), true))
            .filter(
                p ->
                    query.isBlank()
                        || p.get("title")
                            .toString()
                            .toLowerCase(Locale.ROOT)
                            .contains(query.toLowerCase(Locale.ROOT)))
            .toList();
    return Map.of(
        "items",
        all.stream().skip((long) page * size).limit(size).map(p -> dto(p, true)).toList(),
        "total",
        all.size(),
        "page",
        page,
        "size",
        size,
        "hasNext",
        ((long) page + 1) * size < all.size(),
        "artifacts",
        artifacts(),
        "illustrations",
        ILLUSTRATIONS.stream().sorted().toList());
  }

  @Transactional
  public Map<String, Object> save(
      String actor, String id, Map<String, Object> body, boolean create) {
    Set<String> allowed = new HashSet<>(FIELDS);
    allowed.add(create ? "id" : "expectedVersion");
    keys(body, allowed);
    id = slug(create ? body.get("id") : id);
    Product spec = product(body);
    if (spec.artifact() != null && !ARTIFACTS.containsKey(spec.artifact()))
      throw error(400, "Unsupported artifact ID");
    lockAccounts(actor);
    int next = 1;
    if (create) {
      if (db.count("select count(*) from goodie_products") >= 500)
        throw error(429, "Catalogue limit reached");
      insertHead(id, spec);
    } else {
      var head = db.one("select * from goodie_products where id=? for update", id);
      int expected = integer(body, "expectedVersion", 1, Integer.MAX_VALUE);
      if (((Number) head.get("latestVersion")).intValue() != expected)
        throw error(409, "Goodie changed; reload before saving");
      if (expected >= 200) throw error(429, "Version limit reached");
      next = expected + 1;
      db.update(
          "update goodie_products set latest_version=?,updated_at=? where id=?", next, time(), id);
    }
    insertVersion(id, next, spec);
    audit(actor, create ? "GOODIE_CREATE" : "GOODIE_DRAFT_SAVE", id);
    return adminGet(id);
  }

  @Transactional
  public Map<String, Object> publish(
      String actor, String id, Map<String, Object> body, boolean archive) {
    keys(body, archive ? Set.of("expectedVersion") : Set.of("expectedVersion", "publication"));
    int expected = integer(body, "expectedVersion", 1, Integer.MAX_VALUE);
    String status =
        archive ? "ARCHIVED" : choice(body, "publication", Set.of("PUBLISHED", "COMING_SOON"));
    lockAccounts(actor);
    var head = db.one("select * from goodie_products where id=? for update", id);
    if (((Number) head.get("latestVersion")).intValue() != expected)
      throw error(409, "Goodie changed; reload before publishing");
    var p = raw(id, true);
    if (status.equals("PUBLISHED") && !errors(p).isEmpty())
      throw error(400, String.join("; ", errors(p)));
    db.update(
        "update goodie_products set live_version=?,publication=?,sort_order=?,updated_at=? where"
            + " id=?",
        archive ? head.get("liveVersion") : expected,
        status,
        p.get("sortOrder"),
        time(),
        id);
    audit(actor, "GOODIE_" + status, id);
    return adminGet(id);
  }

  @Transactional
  public Map<String, Object> stock(String actor, String id, Map<String, Object> body) {
    keys(body, Set.of("expectedStockVersion", "stock"));
    int expected = integer(body, "expectedStockVersion", 0, Integer.MAX_VALUE),
        stock = integer(body, "stock", 0, 100000);
    lockAccounts(actor);
    var head = db.one("select * from goodie_products where id=? for update", id);
    if (((Number) head.get("stockVersion")).intValue() != expected)
      throw error(409, "Inventory changed; reload before setting stock");
    if (raw(id, true).get("fulfilment").equals("DIGITAL") && stock != 0)
      throw error(400, "Digital downloads do not have scarce inventory");
    db.update(
        "update goodie_products set stock_remaining=?,stock_version=stock_version+1,updated_at=?"
            + " where id=?",
        stock,
        time(),
        id);
    audit(actor, "GOODIE_INVENTORY_SET", id);
    return adminGet(id);
  }

  @Transactional(readOnly = true)
  public Map<String, Object> validation(String id, boolean preview) {
    var p = raw(id, true);
    var errors = errors(p);
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("version", p.get("version"));
    out.put("errors", errors);
    out.put("valid", errors.isEmpty());
    if (preview) out.put("product", dto(p, true));
    return out;
  }

  Map<String, Object> artifact(String id) {
    if (!ARTIFACTS.containsKey(id)) throw error(404, "Artifact not found");
    return db.one(
        "select filename,content_type,content,sha256 from goodie_artifacts where id=?", id);
  }
}
