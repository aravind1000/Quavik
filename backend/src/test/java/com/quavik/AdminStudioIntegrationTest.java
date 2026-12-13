package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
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
      "spring.datasource.url=jdbc:h2:mem:quavik-admin-studio-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class AdminStudioIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired Bootstrap bootstrap;
  @Autowired AdminStudioService studio;
  @Autowired ContentService content;
  @Autowired AppProperties props;
  @MockitoBean Clock clock;
  @MockitoBean PaymentProvider payments;
  String admin, learner, ip;
  Instant now = Instant.parse("2026-11-04T12:00:00Z");

  @BeforeEach
  void setup() {
    when(clock.instant()).thenReturn(now);
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    admin = db.one("select id from accounts where email='admin@quavik.local'").get("id").toString();
    learner =
        db.one("select id from accounts where email='learner@quavik.local'").get("id").toString();
    ip = "studio-" + UUID.randomUUID();
  }

  MockHttpServletRequestBuilder admin(MockHttpServletRequestBuilder r) {
    return r.with(user(admin).roles("ADMIN"))
        .with(
            request -> {
              request.setRemoteAddr(ip);
              return request;
            });
  }

  MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder r, Object body) {
    return r.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(body));
  }

  Map<String, Object> result(ResultActions action) throws Exception {
    return db.parse(action.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> campaign(String kind) {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("kind", kind);
    m.put("title", "Original scheduled " + UUID.randomUUID());
    m.put("summary", "An authored practice event");
    m.put("body", "Original scenario details.");
    m.put("placement", "HOME");
    m.put("ctaLabel", "Explore");
    m.put("ctaUrl", "/labs");
    m.put("offerCode", "");
    m.put("offerLabel", "");
    m.put("priority", 10);
    m.put("publication", "DRAFT");
    return m;
  }

  Map<String, Object> create(Map<String, Object> body) throws Exception {
    return result(
        mvc.perform(body(admin(post("/api/admin/studio/campaigns")), body))
            .andExpect(status().isOk()));
  }

  Map<String, Object> save(String id, Map<String, Object> value) throws Exception {
    return result(
        mvc.perform(body(admin(put("/api/admin/studio/campaigns/" + id)), value))
            .andExpect(status().isOk()));
  }

  Map<String, Object> siteBody() throws Exception {
    var m = result(mvc.perform(admin(get("/api/admin/studio/site"))).andExpect(status().isOk()));
    m.put("expectedVersion", m.remove("version"));
    m.remove("updatedAt");
    return m;
  }

  @Test
  void studioRequiresAdministratorAndCsrfForEveryMutation() throws Exception {
    for (String endpoint :
        List.of("overview", "campaigns", "site", "roadmap", "pack", "daily-challenges")) {
      mvc.perform(get("/api/admin/studio/" + endpoint)).andExpect(status().isUnauthorized());
      mvc.perform(get("/api/admin/studio/" + endpoint).with(user(learner).roles("LEARNER")))
          .andExpect(status().isForbidden());
    }
    int before = db.count("select count(*) from studio_campaigns");
    mvc.perform(
            admin(post("/api/admin/studio/campaigns"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(campaign("ANNOUNCEMENT"))))
        .andExpect(status().isForbidden());
    mvc.perform(
            body(
                post("/api/admin/studio/campaigns").with(user(learner).roles("LEARNER")),
                campaign("ANNOUNCEMENT")))
        .andExpect(status().isForbidden());
    assertEquals(before, db.count("select count(*) from studio_campaigns"));
    mvc.perform(get("/api/site")).andExpect(status().isOk());
    mvc.perform(get("/api/campaigns")).andExpect(status().isOk());
  }

  @Test
  void campaignStartsInclusiveEndsExclusiveAndFutureEventsAreOnlyListedInEvents() throws Exception {
    var input = campaign("ANNOUNCEMENT");
    input.put("startsAt", now.toString());
    input.put("endsAt", now.plusSeconds(60).toString());
    var draft = create(input);
    String id = draft.get("id").toString();
    mvc.perform(get("/api/campaigns?placement=HOME"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + id + "')]").isEmpty());
    input.put("expectedVersion", 1);
    input.put("publication", "PUBLISHED");
    save(id, input);
    mvc.perform(get("/api/campaigns?placement=HOME"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + id + "')]").isNotEmpty());
    when(clock.instant()).thenReturn(now.plusSeconds(60));
    mvc.perform(get("/api/campaigns?placement=HOME"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + id + "')]").isEmpty());
    when(clock.instant()).thenReturn(now);
    var event = campaign("EVENT");
    event.put("startsAt", now.plusSeconds(3600).toString());
    event.put("eventAt", now.plusSeconds(7200).toString());
    var created = create(event);
    String eventId = created.get("id").toString();
    mvc.perform(get("/api/events/" + eventId)).andExpect(status().isNotFound());
    event.put("expectedVersion", 1);
    event.put("publication", "PUBLISHED");
    save(eventId, event);
    mvc.perform(get("/api/events/" + eventId))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.upcoming").value(true));
    mvc.perform(get("/api/campaigns"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[?(@.id == '" + eventId + "')]").isEmpty());
    mvc.perform(
            admin(delete("/api/admin/studio/campaigns/" + eventId + "?expectedVersion=2"))
                .with(csrf()))
        .andExpect(status().isOk());
    mvc.perform(get("/api/events/" + eventId)).andExpect(status().isNotFound());
    mvc.perform(get("/api/campaigns?placement=unrecognized")).andExpect(status().isBadRequest());
    var legacy = campaign("ANNOUNCEMENT");
    legacy.put("placement", "ANNOUNCEMENT");
    var banner = create(legacy);
    assertEquals("BANNER", banner.get("placement"));
    legacy.put("expectedVersion", 1);
    legacy.put("publication", "PUBLISHED");
    save(banner.get("id").toString(), legacy);
    for (String alias : List.of("BANNER", "ANNOUNCEMENT"))
      mvc.perform(get("/api/campaigns?placement=" + alias))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$[?(@.id == '" + banner.get("id") + "')]").isNotEmpty());
  }

  @Test
  void campaignConflictsAndUnsafeUrlsNeverOverwriteSavedCopy() throws Exception {
    var input = campaign("OFFER");
    var created = create(input);
    String id = created.get("id").toString();
    input.put("expectedVersion", 1);
    input.put("title", "Reviewed offer");
    save(id, input);
    input.put("title", "Stale overwrite");
    mvc.perform(body(admin(put("/api/admin/studio/campaigns/" + id)), input))
        .andExpect(status().isConflict());
    for (String url :
        List.of(
            "javascript:alert(1)",
            "//evil.invalid",
            "/\\evil.invalid",
            "/%2f%2fevil.invalid",
            "https://user:pass@external.invalid",
            "https://good.invalid\n")) {
      input.put("expectedVersion", 2);
      input.put("ctaUrl", url);
      mvc.perform(body(admin(put("/api/admin/studio/campaigns/" + id)), input))
          .andExpect(status().isBadRequest());
    }
    assertEquals("Reviewed offer", studio.campaign(id).get("title"));
    assertEquals(2, ((Number) studio.campaign(id).get("version")).intValue());
    input.put("ctaUrl", "https://example.invalid/resources");
    input.put("startsAt", now.toString());
    input.put("endsAt", now.minusSeconds(1).toString());
    mvc.perform(body(admin(put("/api/admin/studio/campaigns/" + id)), input))
        .andExpect(status().isBadRequest());
    assertEquals(2, ((Number) studio.campaign(id).get("version")).intValue());
  }

  @Test
  void siteCopyAndNormalizedFaqsPersistAndConfigUsesOneBrandSource() throws Exception {
    var body = siteBody();
    body.put("brandName", "Quavik Studio");
    body.put("tagline", "Original practice, thoughtfully authored.");
    body.put("heroEyebrow", "Build with confidence");
    body.put("heroHeadline", "A deliberate learning path");
    body.put("heroCtaLabel", "Begin");
    body.put("heroCtaUrl", "/prep");
    body.put(
        "faqs",
        List.of(
            Map.of(
                "question", "Is execution verified?", "answer", "Local practice is unverified.")));
    body.put("footerLinks", List.of(Map.of("label", "Pricing", "url", "/pricing")));
    var saved =
        result(
            mvc.perform(body(admin(put("/api/admin/studio/site")), body))
                .andExpect(status().isOk()));
    mvc.perform(get("/api/config"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.name").value("Quavik Studio"));
    mvc.perform(get("/api/site"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.faqs[0].answer").value("Local practice is unverified."));
    mvc.perform(body(admin(put("/api/admin/studio/site")), body)).andExpect(status().isConflict());
    body.put("expectedVersion", saved.get("version"));
    body.put("footerLinks", List.of(Map.of("label", "Unsafe", "url", "data:text/html,unsafe")));
    mvc.perform(body(admin(put("/api/admin/studio/site")), body))
        .andExpect(status().isBadRequest());
    assertEquals(
        "Pricing",
        db.one("select label from studio_footer_links where site_id='main'").get("label"));
  }

  @Test
  void authoredRoadmapOrderingSurvivesRepeatedImportAndRejectsInvalidReplacement()
      throws Exception {
    var old = studio.roadmap();
    var section =
        Map.of(
            "id",
            "studio-foundations",
            "title",
            "Foundations first",
            "description",
            "Our authored path",
            "contentIds",
            List.of("sql-quiet-customers", "dsa-window-sum"));
    var body = new LinkedHashMap<String, Object>();
    body.put("expectedVersion", old.get("version"));
    body.put("title", "Edited original roadmap");
    body.put("description", "A coherent two-task route");
    body.put("sections", List.of(section));
    var saved =
        result(
            mvc.perform(body(admin(put("/api/admin/studio/roadmap")), body))
                .andExpect(status().isOk()));
    bootstrap.importContent();
    bootstrap.importContent();
    mvc.perform(get("/api/roadmap"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title").value("Edited original roadmap"))
        .andExpect(jsonPath("$.sections[0].items[0].id").value("sql-quiet-customers"))
        .andExpect(jsonPath("$.sections[0].description").value("Our authored path"));
    body.put("expectedVersion", saved.get("version"));
    body.put("sections", List.of(section, section));
    mvc.perform(body(admin(put("/api/admin/studio/roadmap")), body))
        .andExpect(status().isBadRequest());
    assertEquals(1, db.count("select count(*) from track_sections where id='studio-foundations'"));
    assertEquals(
        2, db.count("select count(*) from track_entries where section_id='studio-foundations'"));
  }

  @Test
  void dailyScheduleHidesFutureAndArchivedExercisesAndNeverChangesLearningEvidence()
      throws Exception {
    String today = "2026-11-04", future = "2026-11-05";
    int progress = db.count("select count(*) from progress");
    for (String date : List.of(today, future))
      mvc.perform(
              body(
                  admin(put("/api/admin/studio/daily-challenges/" + date)),
                  Map.of("contentId", "dsa-window-sum")))
          .andExpect(status().isOk());
    mvc.perform(get("/api/daily-challenge?date=" + today))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.item.id").value("dsa-window-sum"))
        .andExpect(jsonPath("$.item.referenceCode").doesNotExist());
    mvc.perform(get("/api/daily-challenge?date=" + future))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.item").isEmpty());
    mvc.perform(get("/api/daily-challenges/history?size=1"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.total").value(1));
    mvc.perform(
            body(
                admin(put("/api/admin/studio/daily-challenges/" + today)),
                Map.of("contentId", "dsa-stable-compaction")))
        .andExpect(status().isConflict());
    mvc.perform(
            body(
                admin(put("/api/admin/studio/daily-challenges/2026-11-06")),
                Map.of("contentId", "lesson-collections")))
        .andExpect(status().isBadRequest());
    db.update("update content_items set publication='ARCHIVED' where id='dsa-window-sum'");
    try {
      mvc.perform(get("/api/daily-challenge?date=" + today))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.item").isEmpty());
    } finally {
      db.update("update content_items set publication='PUBLISHED' where id='dsa-window-sum'");
    }
    mvc.perform(
            admin(delete("/api/admin/studio/daily-challenges/" + today + "?expectedVersion=1"))
                .with(csrf()))
        .andExpect(status().isOk());
    assertEquals(progress, db.count("select count(*) from progress"));
  }

  @Test
  void productPriceEditsPreserveHistoricalOrdersAndHostedCheckoutUsesTheSnapshot()
      throws Exception {
    var product = studio.pack();
    String order = Db.id();
    db.update(
        "insert into"
            + " payment_orders(id,account_id,product_id,state,price_minor,currency,product_title,created_at)"
            + " values(?,?,'incident-pack','PENDING',1900,'USD','Original pack',?)",
        order,
        learner,
        Db.now());
    var saved =
        result(
            mvc.perform(
                    body(
                        admin(put("/api/admin/studio/pack")),
                        Map.of(
                            "expectedVersion",
                            product.get("version"),
                            "title",
                            "Reviewed incident pack",
                            "priceMinor",
                            2350,
                            "currency",
                            "EUR")))
                .andExpect(status().isOk()));
    mvc.perform(get("/api/config"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.price").value(23.5))
        .andExpect(jsonPath("$.currency").value("EUR"));
    var provider =
        new RazorpayPaymentProvider(
            new RazorpayProperties("TEST", "rzp_test_unit", "secret", "webhook", false),
            props,
            db,
            Clock.systemUTC());
    var payload = provider.checkoutPayload(order);
    assertEquals(1900, payload.get("amount"));
    assertEquals("USD", payload.get("currency"));
    assertEquals("Original pack", payload.get("description"));
    assertFalse(payload.containsKey("customer"));
    when(payments.configured()).thenReturn(true);
    when(payments.mode()).thenReturn("TEST");
    when(payments.createCheckout(anyString()))
        .thenAnswer(call -> RazorpayTestFixtures.link(db, call.getArgument(0)));
    mvc.perform(
            body(
                post("/api/billing/checkout").with(user(learner).roles("LEARNER")),
                Map.of("priceMinor", 1, "currency", "JPY")))
        .andExpect(status().isBadRequest());
    var checkout =
        result(
            mvc.perform(
                    body(
                        post("/api/billing/checkout").with(user(learner).roles("LEARNER")),
                        Map.of("productId", "incident-pack", "clientRequestId", Db.id())))
                .andExpect(status().isOk()));
    var newOrder = db.one("select * from payment_orders where id=?", checkout.get("orderId"));
    assertEquals(2350, ((Number) newOrder.get("priceMinor")).intValue());
    assertEquals("EUR", newOrder.get("currency"));
    assertEquals("Reviewed incident pack", newOrder.get("productTitle"));
    assertEquals("PENDING", newOrder.get("state"));
    assertEquals(
        0,
        db.count("select count(*) from entitlements where account_id=? and active=true", learner));
    bootstrap.run();
    assertEquals(2350, ((Number) studio.pack().get("priceMinor")).intValue());
    mvc.perform(
            body(
                admin(put("/api/admin/studio/pack")),
                Map.of(
                    "expectedVersion",
                    saved.get("version"),
                    "title",
                    "Unsafe currency",
                    "priceMinor",
                    2350,
                    "currency",
                    "JPY")))
        .andExpect(status().isBadRequest());
    assertEquals("EUR", studio.pack().get("currency"));
    mvc.perform(
            body(
                admin(put("/api/admin/studio/pack")),
                Map.of(
                    "expectedVersion",
                    saved.get("version"),
                    "title",
                    "Fractional minor units must be rejected",
                    "priceMinor",
                    2350.5,
                    "currency",
                    "EUR")))
        .andExpect(status().isBadRequest());
    assertEquals(2350, ((Number) studio.pack().get("priceMinor")).intValue());
    assertEquals(saved.get("version"), studio.pack().get("version"));
  }

  @Test
  void concurrentCampaignEditsWithOneVersionCannotSilentlyOverwriteEachOther() throws Exception {
    var created = create(campaign("ANNOUNCEMENT"));
    String id = created.get("id").toString();
    var ready = new CountDownLatch(2);
    var go = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      List<Future<Integer>> results = new ArrayList<>();
      for (int i = 0; i < 2; i++) {
        int index = i;
        results.add(
            pool.submit(
                () -> {
                  ready.countDown();
                  go.await();
                  try {
                    studio.saveCampaign(
                        admin,
                        id,
                        new AdminStudioRequests.Campaign(
                            1,
                            "ANNOUNCEMENT",
                            "Edit " + index,
                            "Summary",
                            "Body",
                            "HOME",
                            "",
                            "",
                            null,
                            null,
                            null,
                            "",
                            "",
                            0,
                            "DRAFT"));
                    return 200;
                  } catch (ResponseStatusException conflict) {
                    return conflict.getStatusCode().value();
                  }
                }));
      }
      assertTrue(ready.await(5, TimeUnit.SECONDS));
      go.countDown();
      List<Integer> codes = new ArrayList<>();
      for (var result : results) codes.add(result.get(10, TimeUnit.SECONDS));
      Collections.sort(codes);
      assertEquals(List.of(200, 409), codes);
    }
    assertEquals(2, ((Number) studio.campaign(id).get("version")).intValue());
  }
}
