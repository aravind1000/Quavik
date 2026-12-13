package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:admin-content-version-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class AdminContentVersionTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  @Autowired ContentService content;
  String administrator, learner, ip;

  @BeforeEach
  void setup() {
    administrator =
        db.one("select id from accounts where email='admin@quavik.local'").get("id").toString();
    learner =
        db.one("select id from accounts where email='learner@quavik.local'").get("id").toString();
    ip = "cms-" + UUID.randomUUID();
  }

  MockHttpServletRequestBuilder admin(MockHttpServletRequestBuilder request) {
    return request
        .with(user(administrator).roles("ADMIN"))
        .with(
            r -> {
              r.setRemoteAddr(ip);
              return r;
            });
  }

  MockHttpServletRequestBuilder body(MockHttpServletRequestBuilder request, Object value) {
    return request
        .with(csrf())
        .contentType(MediaType.APPLICATION_JSON)
        .content(db.stringify(value));
  }

  Map<String, Object> result(ResultActions action) throws Exception {
    return db.parse(action.andReturn().getResponse().getContentAsString());
  }

  Map<String, Object> create(String source) throws Exception {
    var item = new LinkedHashMap<>(content.raw(source));
    item.put("id", "cms-" + UUID.randomUUID());
    item.put("title", "Original CMS fixture");
    return result(
        mvc.perform(body(admin(post("/api/admin/content")), item)).andExpect(status().isOk()));
  }

  @Test
  void staleEditorsCannotOverwriteOrCreateExtraHistory() throws Exception {
    var item = create("lesson-collections");
    String id = item.get("id").toString();
    item.put("baseVersion", 1);
    item.put("title", "First saved revision");
    mvc.perform(body(admin(put("/api/admin/content/" + id)), item))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.version").value(2));
    item.put("title", "Stale overwritten revision");
    mvc.perform(body(admin(put("/api/admin/content/" + id)), item))
        .andExpect(status().isConflict());
    assertEquals("First saved revision", content.raw(id).get("title"));
    mvc.perform(admin(get("/api/admin/content/" + id + "/versions")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.length()").value(2));
    mvc.perform(admin(get("/api/admin/content/" + id + "/versions/1")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title").value("Original CMS fixture"));
  }

  @Test
  void duplicateCreatesANewUnreviewedDraftWithoutChangingSource() throws Exception {
    String next = "cms-copy-" + UUID.randomUUID();
    mvc.perform(
            body(
                admin(post("/api/admin/content/dsa-window-sum/duplicate")),
                Map.of("id", next, "title", "Copied practice draft")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.id").value(next))
        .andExpect(jsonPath("$.version").value(1))
        .andExpect(jsonPath("$.publication").value("DRAFT"))
        .andExpect(jsonPath("$.referenceValidated").value(false));
    mvc.perform(get("/api/content/" + next)).andExpect(status().isNotFound());
    mvc.perform(body(admin(post("/api/admin/content/" + next + "/publish")), Map.of()))
        .andExpect(status().isBadRequest());
    assertEquals("PUBLISHED", content.raw("dsa-window-sum").get("publication"));
  }

  @Test
  void learnersCannotReadAuthoringHistoryOrDuplicateContent() throws Exception {
    mvc.perform(
            get("/api/admin/content/dsa-window-sum/versions").with(user(learner).roles("LEARNER")))
        .andExpect(status().isForbidden());
    mvc.perform(
            get("/api/admin/content/dsa-window-sum/versions/1")
                .with(user(learner).roles("LEARNER")))
        .andExpect(status().isForbidden());
    mvc.perform(
            body(
                post("/api/admin/content/dsa-window-sum/duplicate")
                    .with(user(learner).roles("LEARNER")),
                Map.of("id", "stolen-question", "title", "Denied")))
        .andExpect(status().isForbidden());
  }

  @Test
  void administratorLoginRejectsLearnerWithoutCreatingAuthentication() throws Exception {
    var result =
        mvc.perform(
                body(
                    post("/api/auth/login"),
                    Map.of(
                        "email",
                        "learner@quavik.local",
                        "password",
                        "LearnQuavik!2026",
                        "adminOnly",
                        true)))
            .andExpect(status().isForbidden())
            .andReturn();
    var session = result.getRequest().getSession(false);
    if (session != null) assertNull(session.getAttribute("SPRING_SECURITY_CONTEXT"));
    mvc.perform(
            body(
                post("/api/auth/login"),
                Map.of(
                    "email",
                    "admin@quavik.local",
                    "password",
                    "AdminQuavik!2026",
                    "adminOnly",
                    true)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.role").value("ADMIN"));
  }

  @Test
  void publicationUsesTheVersionThatWasReviewedAndRejectsFractionalVersions() throws Exception {
    var item = create("lesson-collections");
    String id = item.get("id").toString();
    item.put("baseVersion", 1.5);
    mvc.perform(body(admin(put("/api/admin/content/" + id)), item))
        .andExpect(status().isConflict());
    item.put("baseVersion", 1);
    item.put("title", "Another editor saved this revision");
    mvc.perform(body(admin(put("/api/admin/content/" + id)), item)).andExpect(status().isOk());
    mvc.perform(
            body(admin(post("/api/admin/content/" + id + "/publish")), Map.of("baseVersion", 1)))
        .andExpect(status().isConflict());
    mvc.perform(
            body(admin(post("/api/admin/content/" + id + "/archive")), Map.of("baseVersion", 1)))
        .andExpect(status().isConflict());
    assertEquals("DRAFT", content.raw(id).get("publication"));
    mvc.perform(
            body(admin(post("/api/admin/content/" + id + "/publish")), Map.of("baseVersion", 2)))
        .andExpect(status().isOk());
    mvc.perform(get("/api/content/" + id))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.title").value("Another editor saved this revision"));
  }

  @Test
  void authoredEvaluationCasesAndReleaseExportStayAdministratorOnly() throws Exception {
    mvc.perform(admin(get("/api/admin/content/dsa-window-sum")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.evaluationCases.length()").value(5));
    mvc.perform(get("/api/content/dsa-window-sum"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.evaluationCases").doesNotExist());
    mvc.perform(admin(get("/api/admin/content-export")))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.evaluators.dsa['dsa-window-sum'].cases.length()").value(5));
    mvc.perform(get("/api/admin/content-export").with(user(learner).roles("LEARNER")))
        .andExpect(status().isForbidden());
  }
}
