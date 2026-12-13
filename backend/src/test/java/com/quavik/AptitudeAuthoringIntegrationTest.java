package com.quavik;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:aptitude-authoring-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class AptitudeAuthoringIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired AptitudeAuthoringService service;
  String ip, admin, learner;

  @BeforeEach
  void setup() {
    ip = "aptitude-admin-test-" + UUID.randomUUID();
    admin = account("ADMIN");
    learner = account("LEARNER");
  }

  @Test
  void administratorAndCsrfBoundariesProtectAnswerKeys() throws Exception {
    mvc.perform(req(get("/api/admin/aptitude/questions"))).andExpect(status().isUnauthorized());
    mvc.perform(as(get("/api/admin/aptitude/questions"), learner, "LEARNER"))
        .andExpect(status().isForbidden());
    mvc.perform(
            as(post("/api/admin/aptitude/questions"), admin, "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(body("aptitude-csrf-" + UUID.randomUUID(), true))))
        .andExpect(status().isForbidden());
    mvc.perform(as(get("/api/admin/aptitude/questions"), admin, "ADMIN"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].answer").isNumber())
        .andExpect(jsonPath("$[0].explanation").isString());
    mvc.perform(req(get("/api/aptitude/questions/aptitude-quant-fractional-queue")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.answer").doesNotExist())
        .andExpect(jsonPath("$.explanation").doesNotExist())
        .andExpect(jsonPath("$.reviewed").doesNotExist());
  }

  @Test
  void draftReviewPublicationAndArchivePreservePrivateHistory() throws Exception {
    String id = "aptitude-lifecycle-" + UUID.randomUUID();
    var draft = create(body(id, false));
    assertEquals(1, number(draft, "version"));
    assertEquals("DRAFT", draft.get("publication"));
    mvc.perform(req(get("/api/aptitude/questions/" + id))).andExpect(status().isNotFound());
    mvc.perform(adminJson(post("/api/admin/aptitude/questions/" + id + "/validate"), Map.of()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.valid").value(false));
    publish(id, 1)
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.message", containsString("Review")));
    draft.put("reviewed", true);
    var reviewed =
        object(
            mvc.perform(adminJson(put("/api/admin/aptitude/questions/" + id), draft))
                .andExpect(status().isOk()));
    assertEquals(2, number(reviewed, "version"));
    publish(id, 1).andExpect(status().isConflict());
    publish(id, 2).andExpect(status().isOk());
    mvc.perform(req(get("/api/aptitude/questions/" + id)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(2))
        .andExpect(jsonPath("$.answer").doesNotExist())
        .andExpect(jsonPath("$.explanation").doesNotExist());
    mvc.perform(
            learnerJson(
                post("/api/aptitude/questions/" + id + "/attempts"),
                Map.of("selected", 0, "version", 2)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.correct").value(true))
        .andExpect(jsonPath("$.verifiedCoding").value(false));
    mvc.perform(
            adminJson(
                post("/api/admin/aptitude/questions/" + id + "/archive"), Map.of("version", 2)))
        .andExpect(status().isOk());
    mvc.perform(req(get("/api/aptitude/questions/" + id))).andExpect(status().isNotFound());
    mvc.perform(
            learnerJson(post("/api/aptitude/questions/" + id + "/attempts"), Map.of("selected", 0)))
        .andExpect(status().isNotFound());
    mvc.perform(as(get("/api/aptitude/attempts"), learner, "LEARNER"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].questionId").value(id))
        .andExpect(jsonPath("$[0].questionVersion").value(2))
        .andExpect(jsonPath("$[0].correct").value(true));
    mvc.perform(
            adminJson(
                delete("/api/admin/aptitude/questions/" + id).param("version", "2"), Map.of()))
        .andExpect(status().isConflict());
    assertEquals(
        1,
        db.count(
            "select count(*) from audit_events where actor_id=? and content_id=? and"
                + " action='APTITUDE_PUBLISH'",
            admin,
            id));
  }

  @Test
  void editsRemainPrivateUntilPublishedAndStaleLearnerAnswersAreRejected() throws Exception {
    String id = "aptitude-history-" + UUID.randomUUID();
    var first = create(body(id, true));
    publish(id, 1).andExpect(status().isOk());
    mvc.perform(
            learnerJson(
                post("/api/aptitude/questions/" + id + "/attempts"),
                Map.of("selected", 0, "version", 1)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.correct").value(true));
    var update = new LinkedHashMap<>(first);
    update.put("title", "A revised synthetic question");
    update.put("answer", 1);
    update.put("reviewed", true);
    var second =
        object(
            mvc.perform(adminJson(put("/api/admin/aptitude/questions/" + id), update))
                .andExpect(status().isOk()));
    assertEquals(2, number(second, "version"));
    assertEquals(1, number(second, "liveVersion"));
    assertEquals(true, second.get("hasUnpublishedChanges"));
    mvc.perform(req(get("/api/aptitude/questions/" + id)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title").value(first.get("title")))
        .andExpect(jsonPath("$.version").value(1));
    publish(id, 2).andExpect(status().isOk());
    mvc.perform(
            learnerJson(
                post("/api/aptitude/questions/" + id + "/attempts"),
                Map.of("selected", 0, "version", 1)))
        .andExpect(status().isConflict());
    assertEquals(
        1,
        db.count(
            "select count(*) from aptitude_attempts where account_id=? and question_id=?",
            learner,
            id));
    mvc.perform(
            learnerJson(
                post("/api/aptitude/questions/" + id + "/attempts"),
                Map.of("selected", 1, "version", 2)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.correct").value(true))
        .andExpect(jsonPath("$.version").value(2));
    assertEquals(
        0,
        ((Number)
                db.one(
                        "select answer_index from aptitude_question_versions where question_id=?"
                            + " and version=1",
                        id)
                    .get("answerIndex"))
            .intValue());
    assertEquals(
        2,
        db.count(
            "select count(*) from aptitude_attempts where account_id=? and question_id=? and"
                + " correct=true",
            learner,
            id));
  }

  @Test
  void staleEditsCannotOverwriteASecondAdministratorsVersion() throws Exception {
    String id = "aptitude-conflict-" + UUID.randomUUID();
    var first = create(body(id, true));
    var changed = new LinkedHashMap<>(first);
    changed.put("prompt", "A changed synthetic prompt with a single well-defined correct option.");
    mvc.perform(adminJson(put("/api/admin/aptitude/questions/" + id), changed))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(2));
    mvc.perform(adminJson(put("/api/admin/aptitude/questions/" + id), first))
        .andExpect(status().isConflict());
    assertEquals(
        2, db.count("select count(*) from aptitude_question_versions where question_id=?", id));
    mvc.perform(adminJson(post("/api/admin/aptitude/questions"), body(id, true)))
        .andExpect(status().isConflict());
  }

  @Test
  void malformedOptionsKeysDurationsAndFractionalSelectionsAreRejected() throws Exception {
    for (var bad :
        List.<Map<String, Object>>of(
            Map.of("answer", 1.5),
            Map.of("minutes", 0),
            Map.of("section", "UNKNOWN"),
            Map.of("options", List.of("Same", "same", "Third", "Fourth")))) {
      var item = body("aptitude-invalid-" + UUID.randomUUID(), true);
      item.putAll(bad);
      mvc.perform(adminJson(post("/api/admin/aptitude/questions"), item))
          .andExpect(status().isBadRequest());
      assertEquals(
          0, db.count("select count(*) from aptitude_questions where id=?", item.get("id")));
    }
    mvc.perform(
            learnerJson(
                post("/api/aptitude/questions/aptitude-quant-fractional-queue/attempts"),
                Map.of("selected", 1.5)))
        .andExpect(status().isBadRequest());
    mvc.perform(
            learnerJson(
                post("/api/aptitude/questions/aptitude-quant-fractional-queue/attempts"), Map.of()))
        .andExpect(status().isBadRequest());
  }

  @Test
  void deletingNeverPublishedDraftCleansItsVersionsAndOptionsOnly() throws Exception {
    String id = "aptitude-deleted-" + UUID.randomUUID();
    create(body(id, false));
    mvc.perform(
            adminJson(
                delete("/api/admin/aptitude/questions/" + id).param("version", "1"), Map.of()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.deleted").value(true));
    assertEquals(
        0, db.count("select count(*) from aptitude_question_versions where question_id=?", id));
    assertEquals(
        0, db.count("select count(*) from aptitude_question_options where question_id=?", id));
    assertEquals(
        1,
        db.count(
            "select count(*) from aptitude_questions where id='aptitude-quant-fractional-queue'"));
  }

  @Test
  void repeatedSeedImportNeverOverwritesAdministratorChanges() throws Exception {
    String id = "aptitude-quant-fractional-queue";
    var original = service.raw(id);
    original.put("title", "An administrator-reviewed queue question");
    original.put("reviewed", true);
    var changed = service.edit(admin, id, original);
    int total = db.count("select count(*) from aptitude_questions");
    service.run();
    service.run();
    assertEquals(total, db.count("select count(*) from aptitude_questions"));
    assertEquals(changed.get("version"), service.raw(id).get("version"));
    assertEquals("An administrator-reviewed queue question", service.raw(id).get("title"));
    assertEquals(
        18,
        db.count(
            "select count(*) from aptitude_questions where id in"
                + " ('aptitude-quant-fractional-queue','aptitude-quant-weighted-latency','aptitude-quant-capacity-changes','aptitude-quant-parallel-work','aptitude-quant-two-colours','aptitude-quant-job-alignment','aptitude-logic-release-order','aptitude-logic-reviewers','aptitude-logic-sensor-statements','aptitude-logic-feature-flags','aptitude-logic-build-dependencies','aptitude-logic-explicit-sequence','aptitude-verbal-subject-agreement','aptitude-verbal-concise-definition','aptitude-verbal-preserve-actor','aptitude-verbal-reading-inference','aptitude-verbal-parallel-actions','aptitude-verbal-evidence-update')"));
  }

  Map<String, Object> body(String id, boolean reviewed) {
    var item = new LinkedHashMap<String, Object>();
    item.put("id", id);
    item.put("title", "An original synthetic reasoning task");
    item.put("section", "LOGICAL");
    item.put("topic", "Explicit assumptions");
    item.put("difficulty", "Easy");
    item.put("minutes", 2);
    item.put(
        "prompt",
        "A synthetic fixture defines the first option as its stated correct result. Which option"
            + " follows the fixture?");
    item.put(
        "options",
        List.of(
            "The stated result", "A different result", "An unrelated result", "No stated result"));
    item.put("answer", 0);
    item.put(
        "explanation",
        "The fixture explicitly states the first option, so index zero is the unique authored"
            + " answer.");
    item.put("reviewed", reviewed);
    return item;
  }

  Map<String, Object> create(Map<String, Object> body) throws Exception {
    return object(
        mvc.perform(adminJson(post("/api/admin/aptitude/questions"), body))
            .andExpect(status().isOk()));
  }

  ResultActions publish(String id, int version) throws Exception {
    return mvc.perform(
        adminJson(
            post("/api/admin/aptitude/questions/" + id + "/publish"), Map.of("version", version)));
  }

  int number(Map<String, Object> item, String field) {
    return ((Number) item.get(field)).intValue();
  }

  String account(String role) {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Aptitude authoring QA','UTC',?,true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        role,
        Db.now());
    return id;
  }

  MockHttpServletRequestBuilder req(MockHttpServletRequestBuilder builder) {
    return builder.with(
        request -> {
          request.setRemoteAddr(ip);
          return request;
        });
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder builder, String id, String role) {
    return req(builder).with(SecurityMockMvcRequestPostProcessors.user(id).roles(role));
  }

  MockHttpServletRequestBuilder adminJson(MockHttpServletRequestBuilder builder, Object body) {
    return as(builder, admin, "ADMIN")
        .with(csrf())
        .contentType(MediaType.APPLICATION_JSON)
        .content(db.stringify(body));
  }

  MockHttpServletRequestBuilder learnerJson(MockHttpServletRequestBuilder builder, Object body) {
    return as(builder, learner, "LEARNER")
        .with(csrf())
        .contentType(MediaType.APPLICATION_JSON)
        .content(db.stringify(body));
  }

  Map<String, Object> object(ResultActions result) throws Exception {
    return db.parse(result.andReturn().getResponse().getContentAsString());
  }
}
