package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.SecurityContextRepository;

class AuthMailPrivacyTest {
  @Test
  @SuppressWarnings("unchecked")
  void smtpFailuresCannotRevealWhichAddressIsRegistered() {
    var db = mock(Db.class);
    var accounts = mock(AccountRepository.class);
    var passwords = mock(PasswordEncoder.class);
    var sender = mock(JavaMailSender.class);
    ObjectProvider<JavaMailSender> mail = mock(ObjectProvider.class);
    when(mail.getIfAvailable()).thenReturn(sender);
    doThrow(new MailSendException("Sensitive provider error deliberately omitted"))
        .when(sender)
        .send(any(SimpleMailMessage.class));
    var known = new Account();
    known.id = Db.id();
    known.email = "known@example.test";
    known.emailVerified = true;
    when(accounts.findByEmail(known.email)).thenReturn(Optional.of(known));
    when(accounts.findByEmail("new@example.test")).thenReturn(Optional.empty());
    when(passwords.encode(any())).thenReturn("test-only-hash");
    var props = new ApplicationSecurityTest().props(false);
    var controller =
        new AuthController(
            db,
            accounts,
            passwords,
            props,
            mock(SecurityContextRepository.class),
            mail,
            mock(org.springframework.security.web.csrf.CsrfTokenRepository.class),
            new MockEnvironment().withProperty("spring.mail.host", "smtp.example.test"),
            mock(ProfileService.class));
    assertEquals(
        controller.forgot(Map.of("email", known.email)),
        controller.forgot(Map.of("email", "new@example.test")));
    var existing =
        controller.register(
            Map.of(
                "email",
                known.email,
                "password",
                "Correct-password!2026",
                "displayName",
                "Example",
                "timezone",
                "UTC"));
    var fresh =
        controller.register(
            Map.of(
                "email",
                "new@example.test",
                "password",
                "Correct-password!2026",
                "displayName",
                "Example",
                "timezone",
                "UTC"));
    assertEquals(existing, fresh);
    assertFalse(fresh.containsKey("developmentVerificationToken"));
    known.emailVerified = false;
    assertEquals(
        controller.resend(Map.of("email", known.email)),
        controller.resend(Map.of("email", "new@example.test")));
    verify(sender, times(3)).send(any(SimpleMailMessage.class));
  }
}
