package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(
    properties = {
      "spring.datasource.url=jdbc:h2:mem:production-mail-unavailable;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
      "quavik.content-path=../content/catalogue.json",
      "quavik.development=false",
      "management.health.mail.enabled=false",
      "spring.mail.host="
    })
@AutoConfigureMockMvc
@ActiveProfiles("production")
class ProductionMailAvailabilityTest {
  @Autowired MockMvc mvc;
  @Autowired Db db;
  // Deliberately present: bean existence alone does not prove an SMTP host is configured.
  @MockitoBean JavaMailSender sender;

  @Test
  void blankProductionSmtpHostIsUnavailableForKnownAndUnknownAddressesWithoutSideEffects()
      throws Exception {
    String account = Db.id(), known = "known-" + UUID.randomUUID() + "@example.test";
    db.update(
        "insert into"
            + " accounts(id,email,password_hash,display_name,timezone,role,email_verified,planner_paused,created_at)"
            + " values(?,?,?,'Mail availability learner','UTC','LEARNER',false,false,?)",
        account,
        known,
        "not-a-login-hash",
        Db.now());
    int accountsBefore = db.count("select count(*) from accounts"),
        tokensBefore = db.count("select count(*) from auth_tokens"),
        mailBefore = db.count("select count(*) from mail_messages");
    for (String endpoint :
        java.util.List.of("register", "forgot-password", "resend-verification")) {
      for (String email :
          java.util.List.of(known, "unknown-" + UUID.randomUUID() + "@example.test")) {
        Map<String, Object> body =
            endpoint.equals("register")
                ? Map.of(
                    "email",
                    email,
                    "password",
                    "Correct-password!2026",
                    "displayName",
                    "Availability learner",
                    "timezone",
                    "UTC")
                : Map.of("email", email);
        mvc.perform(
                post("/api/auth/" + endpoint)
                    .with(csrf())
                    .with(
                        request -> {
                          request.setRemoteAddr("mail-unavailable-" + UUID.randomUUID());
                          return request;
                        })
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(db.stringify(body)))
            .andExpect(status().isServiceUnavailable());
      }
    }
    assertEquals(accountsBefore, db.count("select count(*) from accounts"));
    assertEquals(tokensBefore, db.count("select count(*) from auth_tokens"));
    assertEquals(mailBefore, db.count("select count(*) from mail_messages"));
    verifyNoInteractions(sender);
  }
}
