package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest(
    properties = {
      "spring.datasource.url=${QUAVIK_GOODIES_TEST_URL:jdbc:h2:mem:quavik-goodies-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
      "spring.datasource.username=${QUAVIK_GOODIES_TEST_USER:sa}",
      "spring.datasource.password=${QUAVIK_GOODIES_TEST_PASSWORD:}",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class GoodiesIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired GoodiesService goods;
  @Autowired GoodieOrdersService orders;
  @Autowired CoinWalletService coins;
  @MockitoBean Clock clock;
  List<String> owners = new ArrayList<>(), products = new ArrayList<>();
  Instant now;
  String ip;

  @BeforeEach
  void setup() {
    now = Instant.parse("2026-11-14T12:00:00Z");
    when(clock.instant()).thenReturn(now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    doAnswer(call -> Clock.fixed(clock.instant(), call.getArgument(0))).when(clock).withZone(any());
    ip = "goodies-" + UUID.randomUUID();
  }

  @AfterEach
  void cleanup() {
    for (String owner : owners) {
      db.update("delete from audit_events where actor_id=?", owner);
      db.update("delete from accounts where id=?", owner);
    }
    for (String product : products) {
      db.update("update goodie_products set live_version=null where id=?", product);
      db.update("delete from goodie_product_versions where product_id=?", product);
      db.update("delete from goodie_products where id=?", product);
    }
  }

  String owner(boolean admin) {
    String id = Db.id();
    owners.add(id);
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'PRIVATE_OWNER','UTC',?,true,false,?)",
        id,
        id + "@example.test",
        "PRESERVED_HASH",
        admin ? "ADMIN" : "LEARNER",
        OffsetDateTime.ofInstant(now.minusSeconds(86400L * 100), ZoneOffset.UTC));
    return id;
  }

  boolean admin(String id) {
    return db.one("select role from accounts where id=?", id).get("role").equals("ADMIN");
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder r, String owner) {
    return r.with(user(owner).roles(admin(owner) ? "ADMIN" : "LEARNER"))
        .with(
            req -> {
              req.setRemoteAddr(ip);
              return req;
            });
  }

  ResultActions req(String owner, String method, String path, Object body) throws Exception {
    var request =
        switch (method) {
          case "POST" -> post(path);
          case "PUT" -> put(path);
          default -> get(path);
        };
    request = as(request, owner);
    if (!method.equals("GET"))
      request =
          request
              .with(csrf())
              .contentType(MediaType.APPLICATION_JSON)
              .content(db.stringify(body == null ? Map.of() : body));
    return mvc.perform(request);
  }

  Map<String, Object> read(ResultActions result) throws Exception {
    return db.parse(result.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> ok(String owner, String method, String path, Object body) throws Exception {
    return read(req(owner, method, path, body).andExpect(status().isOk()));
  }

  @SuppressWarnings("unchecked")
  Map<String, Object> map(Object o) {
    return (Map<String, Object>) o;
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> list(Object o) {
    return (List<Map<String, Object>>) o;
  }

  long n(Object o) {
    return ((Number) o).longValue();
  }

  String id(Map<String, Object> p) {
    return p.get("id").toString();
  }

  void earn(String owner, int days) {
    for (int i = 0; i < days; i++) {
      LocalDate day = LocalDate.ofInstant(now, ZoneOffset.UTC).minusDays(i);
      db.update(
          "insert into"
              + " reward_ledger(id,account_id,rule_id,reward_date,amount,source_activity_at,awarded_at)"
              + " values(?,?,'STUDY_DAY_V1',?,5,?,?)",
          Db.id(),
          owner,
          day,
          day.atStartOfDay().atOffset(ZoneOffset.UTC),
          OffsetDateTime.ofInstant(now, ZoneOffset.UTC));
    }
  }

  Map<String, Object> redeemBody(String product, int version) {
    Map<String, Object> b = new LinkedHashMap<>();
    b.put("productId", product);
    b.put("expectedVersion", version);
    b.put("clientRequestId", Db.id());
    b.put("shipping", null);
    return b;
  }

  Map<String, Object> redeem(String owner, String product) throws Exception {
    return ok(owner, "POST", "/api/goodies/orders", redeemBody(product, 1));
  }

  Map<String, Object> spec(String id, boolean digital, boolean shipping) {
    Map<String, Object> b = new LinkedHashMap<>();
    b.put("id", id);
    b.put("title", "Original learning reward");
    b.put("summary", "An original reward configured for a controlled test.");
    b.put(
        "description",
        "A real authored test resource with transparent fulfilment requirements and no automatic"
            + " entitlement grants.");
    b.put("category", digital ? "DIGITAL" : "MERCHANDISE");
    b.put("priceCoins", 5);
    b.put("fulfilment", digital ? "DIGITAL" : "MANUAL");
    b.put("illustrationId", digital ? "CARDS" : "MUG");
    b.put("featured", false);
    b.put("requiresShipping", shipping);
    b.put("artifactId", digital ? "pattern-review-cards-v1" : null);
    b.put("manualReady", !digital);
    b.put("fulfilmentSlaDays", digital ? null : 7);
    b.put(
        "fulfilmentInstructions",
        "A configured administrator processes this original reward within the stated SLA; no"
            + " external integration is claimed.");
    b.put("sortOrder", 90);
    return b;
  }

  String product(String actor, boolean digital, boolean shipping) throws Exception {
    String id = "qa-goodie-" + UUID.randomUUID().toString().substring(0, 16);
    products.add(id);
    ok(actor, "POST", "/api/admin/goodies/products", spec(id, digital, shipping));
    return id;
  }

  void stock(String actor, String product, int amount) throws Exception {
    var p = ok(actor, "GET", "/api/admin/goodies/products/" + product, null);
    ok(
        actor,
        "PUT",
        "/api/admin/goodies/products/" + product + "/stock",
        Map.of("expectedStockVersion", p.get("stockVersion"), "stock", amount));
  }

  void publish(String actor, String id, int version, String status) throws Exception {
    ok(
        actor,
        "POST",
        "/api/admin/goodies/products/" + id + "/publish",
        Map.of("expectedVersion", version, "publication", status));
  }

  Map<String, Object> transition(String actor, Map<String, Object> order, String status)
      throws Exception {
    return ok(
        actor,
        "POST",
        "/api/admin/goodies/orders/" + id(order) + "/transition",
        Map.of(
            "expectedVersion",
            order.get("version"),
            "status",
            status,
            "note",
            "Administrator confirmed manual fulfilment.",
            "reason",
            "Administrator approved point refund"));
  }

  Map<String, Object> shipping() {
    return new LinkedHashMap<>(
        Map.of(
            "recipientName",
            "PRIVATE_SHIP_NAME",
            "addressLine1",
            "PRIVATE_SHIP_STREET",
            "addressLine2",
            "",
            "city",
            "Synthetic City",
            "region",
            "QA",
            "postalCode",
            "12345",
            "countryCode",
            "US",
            "contactEmail",
            "private-shipping@example.test",
            "phone",
            ""));
  }

  @Test
  void publicCatalogueIsRealAndPrivateOrderWalletAdminRoutesAreProtected() throws Exception {
    var publicList = read(mvc.perform(get("/api/goodies")).andExpect(status().isOk()));
    assertEquals(8, n(publicList.get("total")));
    assertEquals(
        3,
        list(publicList.get("items")).stream()
            .filter(p -> p.get("publication").equals("PUBLISHED"))
            .count());
    for (var p : list(publicList.get("items")))
      if (p.get("publication").equals("COMING_SOON")) {
        assertFalse((Boolean) p.get("available"));
        assertNull(p.get("stockRemaining"));
        assertNull(p.get("priceCoins"));
      }
    assertFalse(db.stringify(publicList).contains("<html"));
    assertFalse(db.stringify(publicList).contains("artifactId"));
    mvc.perform(get("/api/goodies/wallet")).andExpect(status().isUnauthorized());
    mvc.perform(get("/api/goodies/orders")).andExpect(status().isUnauthorized());
    mvc.perform(get("/api/goodies/orders/unknown/download")).andExpect(status().isUnauthorized());
    String a = owner(false);
    req(a, "GET", "/api/admin/goodies/products", null).andExpect(status().isForbidden());
    mvc.perform(
            as(post("/api/goodies/orders"), a)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(redeemBody("pattern-review-cards", 1))))
        .andExpect(status().isForbidden());
  }

  @Test
  void digitalRedemptionDebitsAvailableButKeepsEarnedRanksAndTrophies() throws Exception {
    String a = owner(false);
    earn(a, 2);
    ok(
        a,
        "PUT",
        "/api/gamification/preferences",
        Map.of("expectedVersion", 0, "alias", "buyer-" + a.substring(0, 8), "optedIn", true));
    var before = ok(a, "GET", "/api/gamification/me", null);
    var order = redeem(a, "pattern-review-cards");
    assertEquals("FULFILLED", order.get("status"));
    assertEquals(5, n(order.get("priceCoins")));
    assertEquals(true, order.get("downloadAvailable"));
    var wallet = ok(a, "GET", "/api/goodies/wallet", null);
    assertEquals(10, n(wallet.get("earnedCoins")));
    assertEquals(5, n(wallet.get("spentCoins")));
    assertEquals(5, n(wallet.get("availableCoins")));
    assertEquals(5, n(ok(a, "GET", "/api/header/mine", null).get("coinBalance")));
    var after = ok(a, "GET", "/api/gamification/me", null);
    for (String key : List.of("totalCoins", "monthlyCoins", "globalRank", "trophies"))
      assertEquals(before.get(key), after.get(key));
    assertEquals(5, n(after.get("availableCoins")));
    assertEquals(2, db.count("select count(*) from reward_ledger where account_id=?", a));
    assertEquals(1, db.count("select count(*) from coin_spending_ledger where account_id=?", a));
    assertEquals(5, n(ok(a, "GET", "/api/rewards", null).get("balance")));
  }

  @Test
  void insufficientCoinsStalePricesAndForgedInputsCreateNoOrders() throws Exception {
    String a = owner(false);
    req(a, "POST", "/api/goodies/orders", redeemBody("pattern-review-cards", 1))
        .andExpect(status().isConflict());
    earn(a, 1);
    req(a, "POST", "/api/goodies/orders", redeemBody("pattern-review-cards", 2))
        .andExpect(status().isConflict());
    var body = redeemBody("pattern-review-cards", 1);
    body.put("priceCoins", 0);
    req(a, "POST", "/api/goodies/orders", body).andExpect(status().isBadRequest());
    req(a, "POST", "/api/goodies/orders", redeemBody("quavik-mug", 1))
        .andExpect(status().isConflict());
    assertEquals(0, db.count("select count(*) from goodie_orders where account_id=?", a));
    assertEquals(5, coins.available(a));
  }

  @Test
  void idempotentRetryKeepsFrozenOrderAndRejectsDifferentPayload() throws Exception {
    String a = owner(false), actor = owner(true);
    earn(a, 3);
    var body = redeemBody("pattern-review-cards", 1);
    var first = ok(a, "POST", "/api/goodies/orders", body);
    var same = ok(a, "POST", "/api/goodies/orders", body);
    assertEquals(id(first), id(same));
    assertEquals(10, coins.available(a));
    var wrong = new LinkedHashMap<>(body);
    wrong.put("productId", "sql-review-cards");
    req(a, "POST", "/api/goodies/orders", wrong).andExpect(status().isConflict());
    var p = ok(actor, "GET", "/api/admin/goodies/products/pattern-review-cards", null);
    req(a, "POST", "/api/goodies/orders", redeemBody("pattern-review-cards", 1))
        .andExpect(status().isConflict());
    assertEquals(1, db.count("select count(*) from goodie_orders where account_id=?", a));
    assertEquals(5, n(first.get("priceCoins")));
    assertEquals(1, n(first.get("productVersion")));
    assertNotNull(p.get("artifactId"));
  }

  @Test
  void concurrentDifferentRequestsCannotDoubleBuyDigitalArtifact() throws Exception {
    String a = owner(false);
    earn(a, 2);
    CountDownLatch go = new CountDownLatch(1);
    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      List<Future<Boolean>> work = new ArrayList<>();
      for (int i = 0; i < 2; i++)
        work.add(
            pool.submit(
                () -> {
                  go.await();
                  try {
                    orders.redeem(a, redeemBody("pattern-review-cards", 1));
                    return true;
                  } catch (ResponseStatusException e) {
                    assertEquals(409, e.getStatusCode().value());
                    return false;
                  }
                }));
      go.countDown();
      int wins = 0;
      for (var result : work) if (result.get(20, TimeUnit.SECONDS)) wins++;
      assertEquals(1, wins);
    }
    assertEquals(5, coins.available(a));
    assertEquals(
        1,
        db.count(
            "select count(*) from coin_spending_ledger where account_id=? and entry_type='DEBIT'",
            a));
  }

  @Test
  void differentProductsSharingArtifactCannotChargeAgainAndRefundPermitsRepurchase()
      throws Exception {
    String a = owner(false), actor = owner(true);
    earn(a, 3);
    String clone = product(actor, true, false);
    publish(actor, clone, 1, "PUBLISHED");
    var first = redeem(a, "pattern-review-cards");
    req(a, "POST", "/api/goodies/orders", redeemBody(clone, 1)).andExpect(status().isConflict());
    assertEquals(10, coins.available(a));
    transition(actor, first, "REFUNDED");
    assertEquals(15, coins.available(a));
    var again = redeem(a, clone);
    assertEquals("FULFILLED", again.get("status"));
    assertEquals(10, coins.available(a));
    assertEquals(
        2,
        db.count(
            "select count(*) from coin_spending_ledger where account_id=? and entry_type='DEBIT'",
            a));
  }

  @Test
  void lastStockUnitCanOnlyBeRedeemedOnceAcrossTwoAccounts() throws Exception {
    String a = owner(false), b = owner(false), actor = owner(true);
    earn(a, 1);
    earn(b, 1);
    String product = product(actor, false, false);
    stock(actor, product, 1);
    publish(actor, product, 1, "PUBLISHED");
    CountDownLatch go = new CountDownLatch(1);
    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      List<Future<Boolean>> work = new ArrayList<>();
      for (String owner : List.of(a, b))
        work.add(
            pool.submit(
                () -> {
                  go.await();
                  try {
                    orders.redeem(owner, redeemBody(product, 1));
                    return true;
                  } catch (ResponseStatusException e) {
                    assertEquals(409, e.getStatusCode().value());
                    return false;
                  }
                }));
      go.countDown();
      int wins = 0;
      for (var task : work) if (task.get(20, TimeUnit.SECONDS)) wins++;
      assertEquals(1, wins);
    }
    assertEquals(
        0,
        n(
            db.one("select stock_remaining from goodie_products where id=?", product)
                .get("stockRemaining")));
    assertEquals(1, db.count("select count(*) from goodie_orders where product_id=?", product));
    assertEquals(5, coins.available(a) + coins.available(b));
  }

  @Test
  void adminDraftPreviewReadinessCasAndStockDoNotSilentlyReplaceLiveEditions() throws Exception {
    String actor = owner(true), a = owner(false);
    earn(a, 2);
    String product = product(actor, false, false);
    var check = ok(actor, "GET", "/api/admin/goodies/products/" + product + "/validate", null);
    assertEquals(false, check.get("valid"));
    req(
            actor,
            "POST",
            "/api/admin/goodies/products/" + product + "/publish",
            Map.of("expectedVersion", 1, "publication", "PUBLISHED"))
        .andExpect(status().isBadRequest());
    publish(actor, product, 1, "COMING_SOON");
    stock(actor, product, 2);
    publish(actor, product, 1, "PUBLISHED");
    var original = ok(a, "GET", "/api/goodies/" + product, null);
    var edit = spec(product, false, false);
    edit.remove("id");
    edit.put("expectedVersion", 1);
    edit.put("title", "An unpublished replacement title");
    edit.put("priceCoins", 10);
    ok(actor, "PUT", "/api/admin/goodies/products/" + product, edit);
    assertEquals(original.get("title"), ok(a, "GET", "/api/goodies/" + product, null).get("title"));
    var preview = ok(actor, "GET", "/api/admin/goodies/products/" + product + "/preview", null);
    assertEquals("An unpublished replacement title", map(preview.get("product")).get("title"));
    req(actor, "PUT", "/api/admin/goodies/products/" + product, edit)
        .andExpect(status().isConflict());
    publish(actor, product, 2, "PUBLISHED");
    req(a, "POST", "/api/goodies/orders", redeemBody(product, 1)).andExpect(status().isConflict());
    assertEquals(10, n(ok(a, "GET", "/api/goodies/" + product, null).get("priceCoins")));
    assertTrue(
        db.count(
                "select count(*) from audit_events where actor_id=? and content_id=?",
                actor,
                product)
            >= 5);
  }

  @Test
  void learnerCancelRefundsAndRestocksExactlyOnceAndOtherAccountsCannotReadIt() throws Exception {
    String a = owner(false), b = owner(false), actor = owner(true);
    earn(a, 2);
    String product = product(actor, false, false);
    stock(actor, product, 1);
    publish(actor, product, 1, "PUBLISHED");
    var order = redeem(a, product);
    req(b, "GET", "/api/goodies/orders/" + id(order), null).andExpect(status().isNotFound());
    req(b, "POST", "/api/goodies/orders/" + id(order) + "/cancel", Map.of("expectedVersion", 1))
        .andExpect(status().isNotFound());
    var cancelled =
        ok(a, "POST", "/api/goodies/orders/" + id(order) + "/cancel", Map.of("expectedVersion", 1));
    assertEquals("CANCELLED", cancelled.get("status"));
    ok(a, "POST", "/api/goodies/orders/" + id(order) + "/cancel", Map.of("expectedVersion", 1));
    assertEquals(10, coins.available(a));
    assertEquals(
        1,
        db.count(
            "select count(*) from coin_spending_ledger where order_id=? and entry_type='REFUND'",
            id(order)));
    assertEquals(
        1,
        n(
            db.one("select stock_remaining from goodie_products where id=?", product)
                .get("stockRemaining")));
    assertTrue(list(ok(b, "GET", "/api/goodies/orders", null).get("items")).isEmpty());
  }

  @Test
  void manualLifecycleRequiresProcessingAndConcurrentAdminRefundIsExactlyOnce() throws Exception {
    String a = owner(false), actor = owner(true);
    earn(a, 2);
    String product = product(actor, false, false);
    stock(actor, product, 1);
    publish(actor, product, 1, "PUBLISHED");
    var placed = redeem(a, product);
    req(
            a,
            "POST",
            "/api/admin/goodies/orders/" + id(placed) + "/transition",
            Map.of("expectedVersion", 1, "status", "REFUNDED", "reason", "Unapproved"))
        .andExpect(status().isForbidden());
    req(
            actor,
            "POST",
            "/api/admin/goodies/orders/" + id(placed) + "/transition",
            Map.of("expectedVersion", 1, "status", "FULFILLED", "note", "Cannot skip processing"))
        .andExpect(status().isConflict());
    var processing = transition(actor, placed, "PROCESSING");
    req(a, "POST", "/api/goodies/orders/" + id(placed) + "/cancel", Map.of("expectedVersion", 1))
        .andExpect(status().isConflict());
    var fulfilled = transition(actor, processing, "FULFILLED");
    assertEquals("ADMIN_REPORTED_MANUAL_FULFILMENT", fulfilled.get("provenance"));
    assertEquals(
        false,
        db.one("select stock_reserved from goodie_orders where id=?", id(fulfilled))
            .get("stockReserved"));
    Map<String, Object> refund =
        Map.of(
            "expectedVersion",
            fulfilled.get("version"),
            "status",
            "REFUNDED",
            "reason",
            "Administrator confirmed refund");
    CountDownLatch go = new CountDownLatch(1);
    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      var one =
          pool.submit(
              () -> {
                go.await();
                return orders.transition(actor, id(fulfilled), refund);
              });
      var two =
          pool.submit(
              () -> {
                go.await();
                return orders.transition(actor, id(fulfilled), refund);
              });
      go.countDown();
      assertEquals("REFUNDED", one.get(20, TimeUnit.SECONDS).get("status"));
      assertEquals("REFUNDED", two.get(20, TimeUnit.SECONDS).get("status"));
    }
    assertEquals(10, coins.available(a));
    assertEquals(
        1,
        db.count(
            "select count(*) from coin_spending_ledger where order_id=? and entry_type='REFUND'",
            id(placed)));
    assertEquals(
        0,
        n(
            db.one("select stock_remaining from goodie_products where id=?", product)
                .get("stockRemaining")));
  }

  @Test
  void unfulfilledAdminRefundReleasesReservationOnce() throws Exception {
    String a = owner(false), actor = owner(true);
    earn(a, 1);
    String product = product(actor, false, false);
    stock(actor, product, 1);
    publish(actor, product, 1, "PUBLISHED");
    var placed = redeem(a, product);
    var processing = transition(actor, placed, "PROCESSING");
    var refunded = transition(actor, processing, "REFUNDED");
    transition(actor, refunded, "REFUNDED");
    assertEquals(5, coins.available(a));
    assertEquals(
        1,
        n(
            db.one("select stock_remaining from goodie_products where id=?", product)
                .get("stockRemaining")));
    assertEquals(
        false,
        db.one("select stock_reserved from goodie_orders where id=?", id(placed))
            .get("stockReserved"));
    assertEquals(
        1,
        db.count(
            "select count(*) from coin_spending_ledger where order_id=? and entry_type='REFUND'",
            id(placed)));
  }

  @Test
  void concurrentDifferentArtifactsCannotOverspendAvailableBalance() throws Exception {
    String a = owner(false);
    earn(a, 2);
    CountDownLatch go = new CountDownLatch(1);
    try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
      List<Future<Boolean>> work = new ArrayList<>();
      for (String product : List.of("pattern-review-cards", "sql-review-cards"))
        work.add(
            pool.submit(
                () -> {
                  go.await();
                  try {
                    orders.redeem(a, redeemBody(product, 1));
                    return true;
                  } catch (ResponseStatusException e) {
                    assertEquals(409, e.getStatusCode().value());
                    return false;
                  }
                }));
      go.countDown();
      int wins = 0;
      for (var result : work) if (result.get(20, TimeUnit.SECONDS)) wins++;
      assertEquals(1, wins);
    }
    assertTrue(coins.available(a) >= 0);
    assertEquals(1, db.count("select count(*) from goodie_orders where account_id=?", a));
    var wallet = coins.snapshot(a);
    assertEquals(10, n(wallet.get("earnedCoins")));
    assertEquals(10, n(wallet.get("spentCoins")) + n(wallet.get("availableCoins")));
  }

  @Test
  void digitalDownloadUsesFrozenArtifactIsOwnerOnlyAndRevokedOnRefund() throws Exception {
    String a = owner(false), b = owner(false), actor = owner(true);
    earn(a, 1);
    var order = redeem(a, "pattern-review-cards");
    req(b, "GET", "/api/goodies/orders/" + id(order) + "/download", null)
        .andExpect(status().isNotFound());
    var download =
        req(a, "GET", "/api/goodies/orders/" + id(order) + "/download", null)
            .andExpect(status().isOk())
            .andExpect(
                header()
                    .string(
                        "Content-Disposition", org.hamcrest.Matchers.containsString("attachment")))
            .andReturn()
            .getResponse();
    assertTrue(download.getContentAsString().contains("Pattern"));
    assertEquals(
        db.one("select content from goodie_artifacts where id='pattern-review-cards-v1'")
            .get("content"),
        download.getContentAsString());
    order = ok(a, "GET", "/api/goodies/orders/" + id(order), null);
    assertNotNull(order.get("downloadedAt"));
    transition(actor, order, "REFUNDED");
    assertEquals(5, coins.available(a));
    req(a, "GET", "/api/goodies/orders/" + id(order) + "/download", null)
        .andExpect(status().isForbidden());
    assertEquals(
        false, ok(a, "GET", "/api/goodies/orders/" + id(order), null).get("downloadAvailable"));
  }

  @Test
  void shippingIsMinimalValidatedPrivateAndExportedOnlyToItsOwner() throws Exception {
    String a = owner(false), b = owner(false), actor = owner(true);
    earn(a, 3);
    String product = product(actor, false, true);
    stock(actor, product, 1);
    publish(actor, product, 1, "PUBLISHED");
    req(a, "POST", "/api/goodies/orders", redeemBody(product, 1))
        .andExpect(status().isBadRequest());
    var unnecessary = redeemBody("pattern-review-cards", 1);
    unnecessary.put("shipping", shipping());
    req(a, "POST", "/api/goodies/orders", unnecessary).andExpect(status().isBadRequest());
    var address = shipping();
    address.put("contactEmail", "");
    var invalid = redeemBody(product, 1);
    invalid.put("shipping", address);
    req(a, "POST", "/api/goodies/orders", invalid).andExpect(status().isBadRequest());
    var valid = redeemBody(product, 1);
    valid.put("shipping", shipping());
    var order = ok(a, "POST", "/api/goodies/orders", valid);
    assertEquals("PRIVATE_SHIP_NAME", map(order.get("shipping")).get("recipientName"));
    String catalogue =
        mvc.perform(get("/api/goodies")).andReturn().getResponse().getContentAsString();
    assertFalse(catalogue.contains("PRIVATE_SHIP"));
    assertTrue(
        db.stringify(ok(actor, "GET", "/api/admin/goodies/orders/" + id(order), null))
            .contains("PRIVATE_SHIP_STREET"));
    req(b, "GET", "/api/admin/goodies/orders/" + id(order), null).andExpect(status().isForbidden());
    assertEquals(1, list(ok(a, "GET", "/api/export", null).get("goodieShipping")).size());
    assertTrue(list(ok(b, "GET", "/api/export", null).get("goodieShipping")).isEmpty());
    assertEquals(1, list(ok(a, "GET", "/api/export", null).get("coinSpendingLedger")).size());
  }

  @Test
  void manualAccessRewardNeverCreatesPaidEntitlements() throws Exception {
    String actor = owner(true), a = owner(false);
    earn(a, 1);
    String id = "qa-access-" + UUID.randomUUID().toString().substring(0, 12);
    products.add(id);
    var body = spec(id, false, false);
    body.put("category", "ACCESS");
    body.put("illustrationId", "ACCESS");
    ok(actor, "POST", "/api/admin/goodies/products", body);
    stock(actor, id, 1);
    publish(actor, id, 1, "PUBLISHED");
    var order = redeem(a, id);
    order = transition(actor, order, "PROCESSING");
    transition(actor, order, "FULFILLED");
    assertEquals(0, db.count("select count(*) from entitlements where account_id=?", a));
    req(a, "GET", "/api/content/the-slow-catalogue/solution", null)
        .andExpect(status().isForbidden());
    assertEquals(5, n(ok(a, "GET", "/api/gamification/me", null).get("totalCoins")));
    assertEquals(0, coins.available(a));
  }

  @Test
  void archivedProductsKeepExistingDownloadsAndFrozenOrderEdition() throws Exception {
    String a = owner(false), actor = owner(true);
    earn(a, 2);
    String product = product(actor, true, false);
    publish(actor, product, 1, "PUBLISHED");
    var order = redeem(a, product);
    var draft = spec(product, true, false);
    draft.remove("id");
    draft.put("expectedVersion", 1);
    draft.put("title", "Future draft resource name");
    draft.put("priceCoins", 10);
    ok(actor, "PUT", "/api/admin/goodies/products/" + product, draft);
    assertEquals(
        "Original learning reward", ok(a, "GET", "/api/goodies/" + product, null).get("title"));
    publish(actor, product, 2, "PUBLISHED");
    ok(
        actor,
        "POST",
        "/api/admin/goodies/products/" + product + "/archive",
        Map.of("expectedVersion", 2));
    req(a, "GET", "/api/goodies/" + product, null).andExpect(status().isNotFound());
    req(a, "GET", "/api/goodies/orders/" + id(order) + "/download", null)
        .andExpect(status().isOk());
    var saved = ok(a, "GET", "/api/goodies/orders/" + id(order), null);
    assertEquals("Original learning reward", saved.get("title"));
    assertEquals(5, n(saved.get("priceCoins")));
    assertEquals(1, n(saved.get("productVersion")));
  }

  @Test
  void integerOverflowUnknownFieldsAndArtifactPathsAreRejectedWithoutWrites() throws Exception {
    String a = owner(false), actor = owner(true);
    earn(a, 1);
    for (Object bad : List.of(2147483648L, Long.MAX_VALUE, 1.5, "1", -1)) {
      var body = redeemBody("pattern-review-cards", 1);
      body.put("expectedVersion", bad);
      req(a, "POST", "/api/goodies/orders", body).andExpect(status().isBadRequest());
    }
    String product = product(actor, false, false);
    for (Object bad : List.of(2147483648L, Long.MAX_VALUE, 1.5, "1", -1))
      req(
              actor,
              "PUT",
              "/api/admin/goodies/products/" + product + "/stock",
              Map.of("expectedStockVersion", 0, "stock", bad))
          .andExpect(status().isBadRequest());
    var bad = spec("qa-invalid-artifact", true, false);
    bad.put("artifactId", "../../application.yml");
    req(actor, "POST", "/api/admin/goodies/products", bad).andExpect(status().isBadRequest());
    bad.put("artifactId", "pattern-review-cards-v1");
    bad.put("priceCoins", 2147483648L);
    req(actor, "POST", "/api/admin/goodies/products", bad).andExpect(status().isBadRequest());
    req(a, "GET", "/api/admin/goodies/artifacts/pattern-review-cards-v1/download", null)
        .andExpect(status().isForbidden());
    assertEquals(0, db.count("select count(*) from goodie_orders where account_id=?", a));
  }

  @Test
  void migrationFromV22PreservesEarnedCoinsAndAddsNoFakePurchases() throws Exception {
    String url =
        "jdbc:h2:mem:goodies-upgrade-"
            + Db.id()
            + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1";
    Flyway.configure().dataSource(url, "sa", "").target("22").load().migrate();
    try (var c = java.sql.DriverManager.getConnection(url, "sa", "");
        var s = c.createStatement()) {
      String owner = Db.id();
      s.executeUpdate(
          "insert into"
              + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
              + " values('"
              + owner
              + "','goodies-migration@example.test','PRESERVED_HASH','Preserved','UTC','LEARNER',true,false,CURRENT_TIMESTAMP)");
      s.executeUpdate(
          "insert into"
              + " reward_ledger(id,account_id,rule_id,reward_date,amount,source_activity_at,awarded_at)"
              + " values('"
              + Db.id()
              + "','"
              + owner
              + "','STUDY_DAY_V1',DATE '2026-11-01',5,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
      var migration = Flyway.configure().dataSource(url, "sa", "").load();
      migration.migrate();
      assertTrue(migration.validateWithResult().validationSuccessful);
      assertEquals(0, migration.migrate().migrationsExecuted);
      try (var r =
          s.executeQuery("select amount from reward_ledger where account_id='" + owner + "'")) {
        assertTrue(r.next());
        assertEquals(5, r.getInt(1));
      }
      try (var r = s.executeQuery("select count(*) from coin_spending_ledger")) {
        assertTrue(r.next());
        assertEquals(0, r.getInt(1));
      }
      try (var r = s.executeQuery("select password_hash from accounts where id='" + owner + "'")) {
        assertTrue(r.next());
        assertEquals("PRESERVED_HASH", r.getString(1));
      }
    }
  }

  @Test
  void walletReadIsAtomicAcrossConcurrentAwardAndRedemptionAndUsesOneCutoff() throws Exception {
    String a = owner(false);
    earn(a, 1);
    CountDownLatch read = new CountDownLatch(1), release = new CountDownLatch(1);
    java.util.concurrent.atomic.AtomicBoolean first =
        new java.util.concurrent.atomic.AtomicBoolean(true);
    Db observing =
        new Db(db.jdbc, db.json) {
          @Override
          public Map<String, Object> one(String sql, Object... args) {
            var row = super.one(sql, args);
            if (sql.contains("reward_ledger") && first.getAndSet(false)) {
              read.countDown();
              try {
                if (!release.await(15, TimeUnit.SECONDS))
                  throw new AssertionError("Writer did not complete");
              } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError(e);
              }
            }
            return row;
          }
        };
    try (ExecutorService pool = Executors.newSingleThreadExecutor()) {
      var snapshot = pool.submit(() -> new CoinWalletService(observing, clock).snapshot(a));
      assertTrue(read.await(10, TimeUnit.SECONDS));
      LocalDate day = LocalDate.ofInstant(now, ZoneOffset.UTC).minusDays(1);
      db.update(
          "insert into"
              + " reward_ledger(id,account_id,rule_id,reward_date,amount,source_activity_at,awarded_at)"
              + " values(?,?,'STUDY_DAY_V1',?,5,?,?)",
          Db.id(),
          a,
          day,
          day.atStartOfDay().atOffset(ZoneOffset.UTC),
          OffsetDateTime.ofInstant(now, ZoneOffset.UTC));
      orders.redeem(a, redeemBody("sql-review-cards", 1));
      release.countDown();
      var consistent = snapshot.get(15, TimeUnit.SECONDS);
      assertEquals(5, n(consistent.get("earnedCoins")));
      assertEquals(0, n(consistent.get("spentCoins")));
      assertEquals(5, n(consistent.get("availableCoins")));
      assertEquals(0, coins.available(a));
    } finally {
      release.countDown();
    }
    String b = owner(false);
    earn(b, 1);
    Instant cutoff = now;
    LocalDate previous = LocalDate.ofInstant(now, ZoneOffset.UTC).minusDays(1);
    db.update(
        "insert into"
            + " reward_ledger(id,account_id,rule_id,reward_date,amount,source_activity_at,awarded_at)"
            + " values(?,?,'STUDY_DAY_V1',?,5,?,?)",
        Db.id(),
        b,
        previous,
        previous.atStartOfDay().atOffset(ZoneOffset.UTC),
        OffsetDateTime.ofInstant(now.plusSeconds(1), ZoneOffset.UTC));
    when(clock.instant()).thenReturn(now.plusSeconds(2));
    orders.redeem(b, redeemBody("sql-review-cards", 1));
    var earlier = new CoinWalletService(db, Clock.fixed(cutoff, ZoneOffset.UTC)).snapshot(b);
    assertEquals(5, n(earlier.get("earnedCoins")));
    assertEquals(0, n(earlier.get("spentCoins")));
    assertEquals(5, n(earlier.get("availableCoins")));
    assertEquals(0, coins.available(b));
  }

  @Test
  void repeatedGoodiesImportDoesNotDuplicateSeedsOrResetOrdersAndStock() throws Exception {
    String a = owner(false), actor = owner(true);
    earn(a, 1);
    var order = redeem(a, "pattern-review-cards");
    String product = product(actor, false, false);
    stock(actor, product, 7);
    var before = ok(actor, "GET", "/api/admin/goodies/products/" + product, null);
    int productsBefore = db.count("select count(*) from goodie_products"),
        versionsBefore = db.count("select count(*) from goodie_product_versions"),
        artifactsBefore = db.count("select count(*) from goodie_artifacts");
    goods.run();
    goods.run();
    assertEquals(productsBefore, db.count("select count(*) from goodie_products"));
    assertEquals(versionsBefore, db.count("select count(*) from goodie_product_versions"));
    assertEquals(artifactsBefore, db.count("select count(*) from goodie_artifacts"));
    assertEquals(before, ok(actor, "GET", "/api/admin/goodies/products/" + product, null));
    assertEquals(id(order), id(ok(a, "GET", "/api/goodies/orders/" + id(order), null)));
    assertEquals(1, db.count("select count(*) from coin_spending_ledger where account_id=?", a));
    assertEquals(0, coins.available(a));
  }
}
