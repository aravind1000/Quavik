package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:native-health;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "management.endpoint.health.show-details=always"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class NativeHealthIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;

  @Test
  void nativeLocalInboxDoesNotProbeUnconfiguredSmtpAndRetainsDatabaseAndDiskChecks()
      throws Exception {
    var response =
        mvc.perform(get("/actuator/health"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("UP"))
            .andExpect(jsonPath("$.components.db.status").value("UP"))
            .andExpect(jsonPath("$.components.diskSpace.status").value("UP"))
            .andReturn();
    Map<String, Object> health = db.parse(response.getResponse().getContentAsString());
    assertFalse(((Map<?, ?>) health.get("components")).containsKey("mail"));
    mvc.perform(get("/actuator/health/readiness"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("UP"));
    mvc.perform(get("/api/health/ready"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("UP"));
  }
}
