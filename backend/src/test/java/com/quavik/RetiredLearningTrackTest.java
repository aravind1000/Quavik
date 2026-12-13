package com.quavik;

import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:retired-track-test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json"
    })
@AutoConfigureMockMvc
@ActiveProfiles("native-dev")
class RetiredLearningTrackTest {
  @Autowired MockMvc mvc;

  @Test
  void retiredTrackIsAbsentFromDiscoveryButHistoricalLinksStillResolve() throws Exception {
    mvc.perform(get("/api/catalogue?size=100"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items", not(empty())))
        .andExpect(jsonPath("$.items[*].kind", not(hasItem("LESSON"))));
    mvc.perform(get("/api/catalogue?kind=LESSON"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.total", is(0)));
    mvc.perform(get("/api/roadmap"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items[*].kind", not(hasItem("LESSON"))));
    mvc.perform(get("/api/content/lesson-collections"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.id", is("lesson-collections")));
  }
}
