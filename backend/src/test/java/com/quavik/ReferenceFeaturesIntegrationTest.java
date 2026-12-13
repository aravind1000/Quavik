package com.quavik;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.core.type.TypeReference;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-reference-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class ReferenceFeaturesIntegrationTest {
  private static final String QUEUE = "aptitude-quant-fractional-queue";

  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired ContentService content;
  @MockitoBean Clock clock;
  String ip;

  @BeforeEach
  void setup() {
    ip = "reference-test-" + UUID.randomUUID();
    when(clock.instant()).thenReturn(Instant.parse("2026-11-04T10:30:00Z"));
    when(clock.getZone()).thenReturn(ZoneOffset.UTC);
    when(clock.withZone(any())).thenAnswer(inv -> Clock.fixed(clock.instant(), inv.getArgument(0)));
  }

  @Test
  void anonymousQuestionCatalogueAndDetailNeverDiscloseTheAnswerKey() throws Exception {
    var catalogue =
        object(mvc.perform(req(get("/api/aptitude/questions"))).andExpect(status().isOk()));
    assertEquals(72, ((Number) catalogue.get("total")).intValue());
    assertEquals("SERVER_KNOWLEDGE_CHECK", catalogue.get("grading"));
    var questions = rows(catalogue, "items");
    assertEquals(72, questions.size());
    for (var question : questions) {
      assertFalse(question.containsKey("answer"));
      assertFalse(question.containsKey("explanation"));
      assertEquals(4, ((List<?>) question.get("options")).size());
      mvc.perform(req(get("/api/aptitude/questions/" + question.get("id"))))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.id").value(question.get("id")))
          .andExpect(jsonPath("$.answer").doesNotExist())
          .andExpect(jsonPath("$.explanation").doesNotExist());
    }
    for (String section : List.of("QUANTITATIVE", "LOGICAL", "VERBAL")) {
      var filtered =
          object(
              mvc.perform(req(get("/api/aptitude/questions").param("section", section)))
                  .andExpect(status().isOk()));
      assertEquals(24, ((Number) filtered.get("total")).intValue());
      assertTrue(rows(filtered, "items").stream().allMatch(q -> section.equals(q.get("section"))));
    }
    mvc.perform(req(get("/api/aptitude/questions/not-a-question")))
        .andExpect(status().isNotFound());
    mvc.perform(req(get("/api/aptitude/questions").param("section", "UNSUPPORTED")))
        .andExpect(status().isBadRequest());
    mvc.perform(req(get("/api/aptitude/attempts"))).andExpect(status().isUnauthorized());
  }

  @Test
  void serverGradesRightAndWrongAnswersAndRetainsOnlyTheLearnersOwnHistory() throws Exception {
    String owner = account("LEARNER"), other = account("LEARNER");
    // The authored queue question has 18 remaining jobs: option index 2, not index 0.
    var wrong =
        object(
            mvc.perform(
                    json(
                        as(post("/api/aptitude/questions/" + QUEUE + "/attempts"), owner),
                        Map.of("selected", 0)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.correct").value(false))
                .andExpect(jsonPath("$.answer").value(2))
                .andExpect(jsonPath("$.verifiedCoding").value(false))
                .andExpect(jsonPath("$.provenance").value("SERVER_KNOWLEDGE_CHECK")));
    var right =
        object(
            mvc.perform(
                    json(
                        as(post("/api/aptitude/questions/" + QUEUE + "/attempts"), owner),
                        Map.of("selected", 2)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.correct").value(true))
                .andExpect(jsonPath("$.explanation", containsString("27 - 9 = 18")))
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.verifiedCoding").value(false)));
    assertNotEquals(wrong.get("id"), right.get("id"));
    var history =
        array(mvc.perform(as(get("/api/aptitude/attempts"), owner)).andExpect(status().isOk()));
    assertEquals(2, history.size());
    assertEquals(
        Set.of(wrong.get("id"), right.get("id")),
        history.stream().map(a -> a.get("id")).collect(java.util.stream.Collectors.toSet()));
    for (var attempt : history) {
      assertEquals(QUEUE, attempt.get("questionId"));
      assertEquals(1, ((Number) attempt.get("questionVersion")).intValue());
      assertEquals("2026-11-04T10:30:00Z", attempt.get("attemptedAt"));
      assertEquals(
          ((Number) attempt.get("selectedOption")).intValue() == 2, attempt.get("correct"));
      assertFalse(attempt.containsKey("answer"));
    }
    mvc.perform(as(get("/api/aptitude/attempts"), other))
        .andExpect(status().isOk())
        .andExpect(content().json("[]"));
    assertEquals(2, db.count("select count(*) from aptitude_attempts where account_id=?", owner));
    mvc.perform(req(get("/api/aptitude/questions/" + QUEUE)))
        .andExpect(jsonPath("$.answer").doesNotExist())
        .andExpect(jsonPath("$.explanation").doesNotExist());
  }

  @Test
  void missingOrInvalidChoicesNeverCreateAttemptsAndMutationNeedsAuthenticationAndCsrf()
      throws Exception {
    String owner = account("LEARNER"), path = "/api/aptitude/questions/" + QUEUE + "/attempts";
    for (Object body :
        List.of(
            Map.of(),
            Map.of("selected", -1),
            Map.of("selected", 4),
            Map.of("selected", "not-an-index"))) {
      mvc.perform(json(as(post(path), owner), body)).andExpect(status().isBadRequest());
    }
    mvc.perform(
            as(post(path), owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"selected\":null}"))
        .andExpect(status().isBadRequest());
    mvc.perform(
            as(post(path), owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"selected\":2}"))
        .andExpect(status().isForbidden());
    mvc.perform(json(req(post(path)), Map.of("selected", 2))).andExpect(status().isUnauthorized());
    assertEquals(0, db.count("select count(*) from aptitude_attempts where account_id=?", owner));
  }

  @Test
  void communityRequiresConsentAndKeepsPendingPostsAndOwnerMutationsPrivate() throws Exception {
    String owner = account("LEARNER"), other = account("LEARNER");
    String title = "Private pending question " + UUID.randomUUID();
    var body = postBody(title, "A synthetic question that is not yet public.");
    var noConsent = new LinkedHashMap<>(body);
    noConsent.remove("publicationConsent");
    mvc.perform(json(as(post("/api/community/posts"), owner), noConsent))
        .andExpect(status().isBadRequest());
    noConsent.put("publicationConsent", false);
    mvc.perform(json(as(post("/api/community/posts"), owner), noConsent))
        .andExpect(status().isBadRequest());
    mvc.perform(
            as(post("/api/community/posts"), owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content(db.stringify(body)))
        .andExpect(status().isForbidden());
    assertEquals(0, db.count("select count(*) from community_posts where account_id=?", owner));
    String post = createPost(owner, title, "A synthetic question that is not yet public.");
    mvc.perform(req(get("/api/community/posts/" + post))).andExpect(status().isNotFound());
    mvc.perform(as(get("/api/community/posts/" + post), other)).andExpect(status().isNotFound());
    mvc.perform(as(get("/api/community/posts/" + post), owner))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.owned").value(true))
        .andExpect(jsonPath("$.status").value("PENDING"));
    mvc.perform(req(get("/api/community/posts").param("q", title)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.total").value(0));
    var mine = array(mvc.perform(as(get("/api/community/mine"), owner)).andExpect(status().isOk()));
    assertEquals(List.of(post), mine.stream().map(p -> p.get("id")).toList());
    mvc.perform(as(get("/api/community/mine"), other)).andExpect(content().json("[]"));
    mvc.perform(
            json(
                as(put("/api/community/posts/" + post), other),
                postBody(
                    "Stolen post", "A different account tries to overwrite this private post.")))
        .andExpect(status().isNotFound());
    mvc.perform(json(as(delete("/api/community/posts/" + post), other), Map.of()))
        .andExpect(status().isNotFound());
    mvc.perform(
            json(
                as(put("/api/community/posts/" + post), owner),
                postBody(title, "The owner has revised the synthetic question.")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("PENDING"));
    mvc.perform(as(get("/api/community/posts/" + post), owner))
        .andExpect(jsonPath("$.body").value("The owner has revised the synthetic question."));
    mvc.perform(json(as(delete("/api/community/posts/" + post), owner), Map.of()))
        .andExpect(status().isOk());
    mvc.perform(as(get("/api/community/posts/" + post), owner)).andExpect(status().isNotFound());
    assertEquals(0, db.count("select count(*) from community_posts where id=?", post));
  }

  @Test
  void adminModerationIsAuditedAndCommentsRequireTheirOwnReviewWhileEditsReturnToPending()
      throws Exception {
    String owner = account("LEARNER"),
        commenter = account("LEARNER"),
        administrator = account("ADMIN");
    String title = "Moderated discussion " + UUID.randomUUID();
    String post =
        createPost(owner, title, "A synthetic discussion awaiting an administrator's decision.");
    mvc.perform(as(get("/api/admin/community"), owner)).andExpect(status().isForbidden());
    mvc.perform(
            json(
                as(post("/api/admin/community/" + post + "/review"), owner),
                review("POST", "PUBLISHED", "Bypass")))
        .andExpect(status().isForbidden());
    var queue =
        object(
            mvc.perform(admin(get("/api/admin/community"), administrator))
                .andExpect(status().isOk()));
    assertTrue(rows(queue, "posts").stream().anyMatch(p -> post.equals(p.get("id"))));
    moderate(administrator, post, "POST", "PUBLISHED", "Checked synthetic example");
    assertAudit(administrator, "COMMUNITY_POST_PUBLISHED", post, 1);
    mvc.perform(req(get("/api/community/posts/" + post)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.owned").value(false))
        .andExpect(jsonPath("$.moderationNote").doesNotExist())
        .andExpect(jsonPath("$.accountId").doesNotExist());
    mvc.perform(req(get("/api/community/posts").param("q", title)))
        .andExpect(jsonPath("$.total").value(1));
    String comment =
        createComment(commenter, post, "A useful synthetic reply requiring separate review.");
    mvc.perform(req(get("/api/community/posts/" + post)))
        .andExpect(jsonPath("$.comments").isEmpty());
    mvc.perform(as(get("/api/community/posts/" + post), owner))
        .andExpect(jsonPath("$.comments").isEmpty());
    mvc.perform(as(get("/api/community/posts/" + post), commenter))
        .andExpect(jsonPath("$.comments[0].id").value(comment))
        .andExpect(jsonPath("$.comments[0].status").value("PENDING"));
    queue =
        object(
            mvc.perform(admin(get("/api/admin/community"), administrator))
                .andExpect(status().isOk()));
    assertTrue(rows(queue, "comments").stream().anyMatch(c -> comment.equals(c.get("id"))));
    moderate(administrator, comment, "COMMENT", "PUBLISHED", "Reviewed reply");
    assertAudit(administrator, "COMMUNITY_COMMENT_PUBLISHED", comment, 1);
    mvc.perform(req(get("/api/community/posts/" + post)))
        .andExpect(jsonPath("$.comments.length()").value(1))
        .andExpect(jsonPath("$.comments[0].id").value(comment))
        .andExpect(jsonPath("$.comments[0].status").value("PUBLISHED"));
    String pendingReply =
        createComment(commenter, post, "Another reply must wait when the parent changes.");
    mvc.perform(
            json(
                as(put("/api/community/posts/" + post), owner),
                postBody(title, "An edited body must be moderated again before becoming public.")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("PENDING"));
    mvc.perform(req(get("/api/community/posts/" + post))).andExpect(status().isNotFound());
    mvc.perform(as(get("/api/community/posts/" + post), commenter))
        .andExpect(status().isNotFound());
    mvc.perform(req(get("/api/community/posts").param("q", title)))
        .andExpect(jsonPath("$.total").value(0));
    mvc.perform(
            json(
                admin(post("/api/admin/community/" + pendingReply + "/review"), administrator),
                review("COMMENT", "PUBLISHED", "Parent still pending")))
        .andExpect(status().isConflict());
    assertAudit(administrator, "COMMUNITY_COMMENT_PUBLISHED", pendingReply, 0);
    mvc.perform(
            json(
                as(post("/api/community/posts/" + post + "/comments"), commenter),
                Map.of("body", "Cannot comment on an unpublished parent.")))
        .andExpect(status().isNotFound());
    moderate(administrator, post, "POST", "PUBLISHED", "Checked revision");
    assertAudit(administrator, "COMMUNITY_POST_PUBLISHED", post, 2);
    mvc.perform(req(get("/api/community/posts/" + post)))
        .andExpect(
            jsonPath("$.body")
                .value("An edited body must be moderated again before becoming public."))
        .andExpect(jsonPath("$.comments.length()").value(1))
        .andExpect(jsonPath("$.comments[0].id").value(comment));
  }

  @Test
  void reportsAreDeduplicatedPerAccountAndArchivedPostsDisappearFromPublicViews() throws Exception {
    String owner = account("LEARNER"),
        reporter = account("LEARNER"),
        administrator = account("ADMIN");
    String title = "Reportable discussion " + UUID.randomUUID();
    String post =
        createPost(owner, title, "A synthetic public discussion used to verify report handling.");
    mvc.perform(
            json(
                as(post("/api/community/posts/" + post + "/reports"), reporter),
                Map.of("reason", "Pending content is not publicly reportable.")))
        .andExpect(status().isNotFound());
    moderate(administrator, post, "POST", "PUBLISHED", "Initial review");
    for (int repeat = 0; repeat < 2; repeat++) {
      mvc.perform(
              json(
                  as(post("/api/community/posts/" + post + "/reports"), reporter),
                  Map.of("reason", "Please review this synthetic example.")))
          .andExpect(status().isOk())
          .andExpect(jsonPath("$.recorded").value(true));
    }
    assertEquals(
        1,
        db.count(
            "select count(*) from community_reports where post_id=? and account_id=?",
            post,
            reporter));
    mvc.perform(
            json(
                as(post("/api/community/posts/" + post + "/reports"), owner),
                Map.of("reason", "A separate account may also report this.")))
        .andExpect(status().isOk());
    assertEquals(2, db.count("select count(*) from community_reports where post_id=?", post));
    var queue =
        object(
            mvc.perform(admin(get("/api/admin/community"), administrator))
                .andExpect(status().isOk()));
    assertEquals(
        2, rows(queue, "reports").stream().filter(r -> post.equals(r.get("postId"))).count());
    moderate(administrator, post, "POST", "ARCHIVED", "Archived after review");
    assertAudit(administrator, "COMMUNITY_POST_ARCHIVED", post, 1);
    mvc.perform(req(get("/api/community/posts/" + post))).andExpect(status().isNotFound());
    mvc.perform(req(get("/api/community/posts").param("q", title)))
        .andExpect(jsonPath("$.total").value(0));
    mvc.perform(as(get("/api/community/posts/" + post), owner))
        .andExpect(jsonPath("$.status").value("ARCHIVED"))
        .andExpect(jsonPath("$.moderationNote").value("Archived after review"));
  }

  @Test
  void supportTicketsAndRepliesRemainOwnedAndOnlyAdministratorsCanReply() throws Exception {
    String owner = account("LEARNER"), other = account("LEARNER"), administrator = account("ADMIN");
    var ticket =
        object(
            mvc.perform(
                    json(
                        as(post("/api/support/tickets"), owner),
                        Map.of(
                            "subject",
                            "Synthetic support question",
                            "message",
                            "Private details for the local application support inbox.")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("OPEN"))
                .andExpect(jsonPath("$.message", containsString("No external email was sent"))));
    String id = ticket.get("id").toString();
    mvc.perform(req(get("/api/support/tickets"))).andExpect(status().isUnauthorized());
    mvc.perform(as(get("/api/support/tickets"), other)).andExpect(content().json("[]"));
    mvc.perform(as(get("/api/admin/support"), owner)).andExpect(status().isForbidden());
    for (String learner : List.of(owner, other)) {
      mvc.perform(
              json(
                  as(patch("/api/admin/support/" + id), learner),
                  Map.of("status", "RESOLVED", "reply", "Unauthorized reply")))
          .andExpect(status().isForbidden());
    }
    var inbox =
        array(
            mvc.perform(admin(get("/api/admin/support"), administrator))
                .andExpect(status().isOk()));
    assertTrue(
        inbox.stream()
            .anyMatch(
                t ->
                    id.equals(t.get("id"))
                        && "Private details for the local application support inbox."
                            .equals(t.get("message"))));
    mvc.perform(
            json(
                admin(patch("/api/admin/support/" + id), administrator),
                Map.of(
                    "status", "IN_PROGRESS", "reply", "We are reviewing this private question.")))
        .andExpect(status().isOk());
    assertAudit(administrator, "SUPPORT_IN_PROGRESS", id, 1);
    mvc.perform(as(get("/api/support/tickets"), owner))
        .andExpect(jsonPath("$[0].id").value(id))
        .andExpect(jsonPath("$[0].status").value("IN_PROGRESS"))
        .andExpect(jsonPath("$[0].reply").value("We are reviewing this private question."));
    mvc.perform(as(get("/api/support/tickets"), other)).andExpect(content().json("[]"));
    mvc.perform(
            admin(patch("/api/admin/support/" + id), administrator)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"status\":\"RESOLVED\",\"reply\":\"No CSRF\"}"))
        .andExpect(status().isForbidden());
    assertAudit(administrator, "SUPPORT_RESOLVED", id, 0);
    mvc.perform(
            json(
                admin(patch("/api/admin/support/" + id), administrator),
                Map.of(
                    "status",
                    "RESOLVED",
                    "reply",
                    "The private support question has been answered.")))
        .andExpect(status().isOk());
    mvc.perform(as(get("/api/support/tickets"), owner))
        .andExpect(jsonPath("$[0].status").value("RESOLVED"))
        .andExpect(jsonPath("$[0].reply").value("The private support question has been answered."));
    assertAudit(administrator, "SUPPORT_RESOLVED", id, 1);
  }

  @Test
  void aptitudeMilestoneCountsDistinctCorrectQuestionsInsteadOfAttemptsOrOtherAccounts()
      throws Exception {
    String owner = account("LEARNER"), other = account("LEARNER");
    assertMilestone(owner, 0, false);
    for (int repeat = 0; repeat < 3; repeat++) answer(owner, QUEUE, 2, true);
    answer(owner, "aptitude-quant-weighted-latency", 0, false);
    assertMilestone(owner, 1, false);
    assertMilestone(other, 0, false);
    answer(other, "aptitude-quant-two-colours", 2, true);
    assertMilestone(owner, 1, false);
    assertMilestone(other, 1, false);
    answer(owner, "aptitude-quant-weighted-latency", 1, true);
    answer(owner, "aptitude-quant-capacity-changes", 0, true);
    answer(owner, "aptitude-quant-parallel-work", 3, true);
    answer(owner, "aptitude-quant-two-colours", 2, true);
    assertMilestone(owner, 5, true);
    answer(owner, QUEUE, 2, true);
    assertMilestone(owner, 5, true);
    assertEquals(9, db.count("select count(*) from aptitude_attempts where account_id=?", owner));
    mvc.perform(as(get("/api/milestones"), owner))
        .andExpect(jsonPath("$.rules", containsString("not certifications")));
    mvc.perform(req(get("/api/milestones"))).andExpect(status().isUnauthorized());
  }

  @Test
  void taskMilestoneUsesPersistedCompletedTasksAndCannotBeInflatedByRepeatingCompletion()
      throws Exception {
    String owner = account("LEARNER"), other = account("LEARNER");
    var plan =
        object(
            mvc.perform(
                    json(
                        as(post("/api/planner/generate"), owner),
                        Map.of(
                            "days",
                            List.of(1, 2, 3, 4, 5, 6, 7),
                            "minutesPerDay",
                            120,
                            "targetDate",
                            "2026-11-11",
                            "goals",
                            List.of(
                                "dsa-window-sum", "dsa-stable-compaction", "sql-quiet-customers"))))
                .andExpect(status().isOk()));
    var tasks = rows(plan, "tasks");
    assertTrue(tasks.size() >= 3);
    for (var task : tasks.subList(0, 3)) {
      mvc.perform(
              json(
                  as(patch("/api/planner/" + task.get("id")), owner),
                  Map.of("status", "COMPLETED")))
          .andExpect(status().isOk());
    }
    // Sending the same real completion action again must not count as another task.
    mvc.perform(
            json(
                as(patch("/api/planner/" + tasks.getFirst().get("id")), owner),
                Map.of("status", "COMPLETED")))
        .andExpect(status().isOk());
    var ownerMilestones =
        object(mvc.perform(as(get("/api/milestones"), owner)).andExpect(status().isOk()));
    var completed =
        rows(ownerMilestones, "items").stream()
            .filter(item -> "three-tasks".equals(item.get("id")))
            .findFirst()
            .orElseThrow();
    assertEquals(3, ((Number) completed.get("actual")).intValue());
    assertEquals(true, completed.get("earned"));
    var otherMilestones =
        object(mvc.perform(as(get("/api/milestones"), other)).andExpect(status().isOk()));
    var privateCount =
        rows(otherMilestones, "items").stream()
            .filter(item -> "three-tasks".equals(item.get("id")))
            .findFirst()
            .orElseThrow();
    assertEquals(0, ((Number) privateCount.get("actual")).intValue());
    assertEquals(false, privateCount.get("earned"));
  }

  @Test
  void paidSolutionsCannotBecomePublicThroughPostOrCommentModeration() throws Exception {
    String owner = account("LEARNER"), administrator = account("ADMIN");
    String protectedSolution = content.raw("the-slow-catalogue").get("solution").toString();
    assertTrue(protectedSolution.replaceAll("\\s+", "").length() > 200);
    var protectedPost =
        new LinkedHashMap<>(
            postBody("A private submission containing protected material", protectedSolution));
    protectedPost.put("category", "DISCUSSION");
    String post =
        object(
                mvc.perform(json(as(post("/api/community/posts"), owner), protectedPost))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("PENDING")))
            .get("id")
            .toString();
    mvc.perform(
            json(
                admin(post("/api/admin/community/" + post + "/review"), administrator),
                review("POST", "PUBLISHED", "Publication must still enforce protection")))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.message", containsString("protected solution")));
    assertAudit(administrator, "COMMUNITY_POST_PUBLISHED", post, 0);
    mvc.perform(req(get("/api/community/posts/" + post))).andExpect(status().isNotFound());
    mvc.perform(as(get("/api/community/posts/" + post), owner))
        .andExpect(jsonPath("$.status").value("PENDING"));
    assertEquals(
        "PENDING", db.one("select status from community_posts where id=?", post).get("status"));

    String parent =
        createPost(
            owner,
            "A share-safe synthetic discussion",
            "An original question without protected answer material.");
    moderate(administrator, parent, "POST", "PUBLISHED", "Safe parent approved");
    String variedWhitespace = protectedSolution.replace(" ", " \n\t ");
    assertTrue(variedWhitespace.length() <= 4000);
    String comment = createComment(owner, parent, variedWhitespace);
    mvc.perform(
            json(
                admin(post("/api/admin/community/" + comment + "/review"), administrator),
                review(
                    "COMMENT",
                    "PUBLISHED",
                    "Whitespace changes do not make a paid solution public")))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.message", containsString("protected solution")));
    assertAudit(administrator, "COMMUNITY_COMMENT_PUBLISHED", comment, 0);
    assertEquals(
        "PENDING",
        db.one("select status from community_comments where id=?", comment).get("status"));
    mvc.perform(req(get("/api/community/posts/" + parent)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.comments").isEmpty());
    mvc.perform(as(get("/api/community/posts/" + parent), owner))
        .andExpect(jsonPath("$.comments[0].id").value(comment))
        .andExpect(jsonPath("$.comments[0].status").value("PENDING"));
  }

  String account(String role) {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Reference test learner','UTC',?,true,false,?)",
        id,
        id + "@example.test",
        "not-a-login-password",
        role,
        Db.now());
    return id;
  }

  MockHttpServletRequestBuilder req(MockHttpServletRequestBuilder request) {
    return request.with(
        r -> {
          r.setRemoteAddr(ip);
          return r;
        });
  }

  MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, String account) {
    return req(request).with(SecurityMockMvcRequestPostProcessors.user(account).roles("LEARNER"));
  }

  MockHttpServletRequestBuilder admin(MockHttpServletRequestBuilder request, String account) {
    return req(request).with(SecurityMockMvcRequestPostProcessors.user(account).roles("ADMIN"));
  }

  MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, Object body) {
    return request.with(csrf()).contentType(MediaType.APPLICATION_JSON).content(db.stringify(body));
  }

  Map<String, Object> object(ResultActions actions) throws Exception {
    return db.parse(actions.andReturn().getResponse().getContentAsString());
  }

  List<Map<String, Object>> array(ResultActions actions) throws Exception {
    return db.json.readValue(
        actions.andReturn().getResponse().getContentAsString(), new TypeReference<>() {});
  }

  @SuppressWarnings("unchecked")
  List<Map<String, Object>> rows(Map<String, Object> object, String key) {
    return (List<Map<String, Object>>) object.get(key);
  }

  Map<String, Object> postBody(String title, String body) {
    return Map.of(
        "title",
        title,
        "body",
        body,
        "category",
        "QUESTION",
        "company",
        "Synthetic Co",
        "publicationConsent",
        true);
  }

  String createPost(String owner, String title, String body) throws Exception {
    return object(
            mvc.perform(json(as(post("/api/community/posts"), owner), postBody(title, body)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING")))
        .get("id")
        .toString();
  }

  String createComment(String owner, String post, String body) throws Exception {
    return object(
            mvc.perform(
                    json(
                        as(post("/api/community/posts/" + post + "/comments"), owner),
                        Map.of("body", body)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PENDING")))
        .get("id")
        .toString();
  }

  Map<String, Object> review(String type, String status, String note) {
    return Map.of("type", type, "status", status, "note", note);
  }

  void moderate(String administrator, String id, String type, String status, String note)
      throws Exception {
    mvc.perform(
            json(
                admin(post("/api/admin/community/" + id + "/review"), administrator),
                review(type, status, note)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value(status));
  }

  void assertAudit(String actor, String action, String target, int count) {
    assertEquals(
        count,
        db.count(
            "select count(*) from audit_events where actor_id=? and action=? and details=?",
            actor,
            action,
            "Target " + target));
  }

  void answer(String owner, String question, int choice, boolean correct) throws Exception {
    mvc.perform(
            json(
                as(post("/api/aptitude/questions/" + question + "/attempts"), owner),
                Map.of("selected", choice)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.correct").value(correct))
        .andExpect(jsonPath("$.verifiedCoding").value(false));
  }

  void assertMilestone(String owner, int expectedCount, boolean earned) throws Exception {
    var response =
        object(mvc.perform(as(get("/api/milestones"), owner)).andExpect(status().isOk()));
    var milestone =
        rows(response, "items").stream()
            .filter(item -> "five-checks".equals(item.get("id")))
            .findFirst()
            .orElseThrow();
    assertEquals(expectedCount, ((Number) milestone.get("actual")).intValue());
    assertEquals(5, ((Number) milestone.get("required")).intValue());
    assertEquals(earned, milestone.get("earned"));
  }
}
