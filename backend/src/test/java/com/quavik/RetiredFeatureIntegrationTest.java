package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:quavik-retired-feature-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class RetiredFeatureIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;

  String owner() {
    String id = Db.id();
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Retirement learner','UTC','LEARNER',true,false,?)",
        id,
        id + "@example.test",
        "unused",
        Db.now());
    return id;
  }

  @Test
  void retiredGetEntryPointsReturnGoneWithoutDisclosingWhetherPrivateObjectsExist()
      throws Exception {
    String owner = owner();
    for (String path :
        List.of(
            "/api/interviews/config",
            "/api/interviews/sessions",
            "/api/interviews/sessions/" + Db.id(),
            "/api/portfolio",
            "/api/revision",
            "/api/workspace/bugs")) {
      mvc.perform(get(path).with(user(owner).roles("LEARNER")))
          .andExpect(status().isGone())
          .andExpect(jsonPath("$.code").value("FEATURE_RETIRED"))
          .andExpect(header().string("Cache-Control", "no-store"));
    }
    mvc.perform(get("/api/shares/" + UUID.randomUUID()))
        .andExpect(status().isGone())
        .andExpect(jsonPath("$.code").value("FEATURE_RETIRED"));
  }

  @Test
  void retiredMutationsCannotCreateOrRepublishRecordsButCsrfAndAuthenticationStillApply()
      throws Exception {
    String owner = owner();
    for (String path :
        List.of(
            "/api/interviews/sessions",
            "/api/portfolio",
            "/api/workspace/bugs",
            "/api/revision/" + Db.id() + "/feedback")) {
      mvc.perform(
              post(path)
                  .with(user(owner).roles("LEARNER"))
                  .with(csrf())
                  .contentType("application/json")
                  .content("{}"))
          .andExpect(status().isGone());
    }
    mvc.perform(
            post("/api/portfolio")
                .with(user(owner).roles("LEARNER"))
                .contentType("application/json")
                .content("{}"))
        .andExpect(status().isForbidden());
    mvc.perform(get("/api/portfolio")).andExpect(status().isUnauthorized());
    assertEquals(0, db.count("select count(*) from portfolio where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from interview_sessions where account_id=?", owner));
    assertEquals(0, db.count("select count(*) from workspace_bugs where account_id=?", owner));
  }

  @Test
  void retirementPreservesOwnHistoricalExportAndDoesNotExposeItToAnotherLearner() throws Exception {
    String owner = owner(), other = owner(), id = Db.id(), secret = "retained-" + UUID.randomUUID();
    db.update(
        "insert into"
            + " workspace_bugs(id,account_id,title,description,status,root_cause,resolution,created_at,updated_at)"
            + " values(?,?,?,?,'OPEN','','',?,?)",
        id,
        owner,
        "Historical issue",
        secret,
        Db.now(),
        Db.now());
    String own =
        mvc.perform(get("/api/export").with(user(owner).roles("LEARNER")))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    String foreign =
        mvc.perform(get("/api/export").with(user(other).roles("LEARNER")))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertTrue(own.contains(secret));
    assertFalse(foreign.contains(secret));
    assertEquals(
        1, db.count("select count(*) from workspace_bugs where id=? and account_id=?", id, owner));
  }

  @Test
  void currentInterviewAndEmbeddedCodeSaveRemainAvailableWithPrivateOwnerChecks() throws Exception {
    String owner = owner();
    mvc.perform(get("/api/interview-studio/catalogue").with(user(owner).roles("LEARNER")))
        .andExpect(status().isOk());
    mvc.perform(get("/api/workspace/snippets").with(user(owner).roles("LEARNER")))
        .andExpect(status().isOk());
    mvc.perform(get("/api/workspace/lists").with(user(owner).roles("LEARNER")))
        .andExpect(status().isOk());
    mvc.perform(get("/api/workspace/snippets")).andExpect(status().isUnauthorized());
  }
}
