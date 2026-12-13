package com.quavik;

import static com.quavik.Db.*;

import jakarta.servlet.http.*;
import java.time.*;
import java.util.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.env.Environment;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.*;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class AuthController {
  private final Db db;
  private final AccountRepository accounts;
  private final PasswordEncoder passwords;
  private final AppProperties props;
  private final SecurityContextRepository contexts;
  private final ObjectProvider<JavaMailSender> mail;
  private final CsrfTokenRepository csrfTokens;
  private final Environment environment;
  private final ProfileService profiles;
  private static final String DUMMY_PASSWORD_HASH =
      new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder(12)
          .encode("unavailable-account-dummy-password");

  public AuthController(
      Db db,
      AccountRepository accounts,
      PasswordEncoder passwords,
      AppProperties props,
      SecurityContextRepository contexts,
      ObjectProvider<JavaMailSender> mail,
      CsrfTokenRepository csrfTokens,
      Environment environment,
      ProfileService profiles) {
    this.db = db;
    this.accounts = accounts;
    this.passwords = passwords;
    this.props = props;
    this.contexts = contexts;
    this.mail = mail;
    this.csrfTokens = csrfTokens;
    this.environment = environment;
    this.profiles = profiles;
  }

  public static String user(Authentication auth) {
    if (auth == null || !auth.isAuthenticated() || auth.getName().equals("anonymousUser"))
      throw error(401, "Sign in to continue");
    return auth.getName();
  }

  public Map<String, Object> profile(String id) {
    return db.one(
        "select id,email,display_name,timezone,role,email_verified,planner_paused,created_at from"
            + " accounts where id=?",
        id);
  }

  @GetMapping("/auth/csrf")
  Map<String, Object> csrf(CsrfToken csrf) {
    return Map.of("token", csrf.getToken(), "headerName", csrf.getHeaderName());
  }

  @GetMapping("/auth/me")
  Map<String, Object> me(Authentication auth) {
    return profile(user(auth));
  }

  @PostMapping("/auth/register")
  @Transactional
  Map<String, Object> register(@RequestBody Map<String, Object> body) {
    String email = email(body);
    String password = password(body);
    String display = required(body, "displayName", 80);
    String timezone = zone(body);
    requireMailDelivery();
    if (accounts.findByEmail(email).isPresent()) {
      passwords.encode(password);
      return Map.of(
          "message",
          "If registration is available, check your email for verification instructions. Delivery"
              + " may be delayed.");
    }
    Account a = new Account();
    a.id = id();
    a.email = email;
    a.passwordHash = passwords.encode(password);
    a.displayName = display;
    a.timezone = timezone;
    a.role = "LEARNER";
    a.createdAt = now();
    accounts.saveAndFlush(a);
    String token = issue(a.id, "VERIFY", Duration.ofHours(24));
    send(a, "Verify your email", props.publicUrl() + "/verify?token=" + token);
    Map<String, Object> result = new LinkedHashMap<>();
    result.put(
        "message",
        "If registration is available, check your email for verification instructions. Delivery may"
            + " be delayed.");
    if (props.development()) result.put("developmentVerificationToken", token);
    return result;
  }

  @PostMapping("/auth/login")
  Map<String, Object> login(
      @RequestBody Map<String, Object> body, HttpServletRequest req, HttpServletResponse res) {
    String email = email(body);
    String password = text(body, "password", 72);
    Account account = accounts.findByEmail(email).orElse(null);
    boolean matches =
        passwords.matches(password, account == null ? DUMMY_PASSWORD_HASH : account.passwordHash);
    if (account == null || !matches) throw error(401, "Email or password is incorrect.");
    if (Boolean.TRUE.equals(body.get("adminOnly")) && !account.role.equals("ADMIN"))
      throw error(403, "An administrator account is required for the publishing studio.");
    if (!account.emailVerified) throw error(403, "Verify your email before signing in.");
    if (req.getSession(false) != null) req.changeSessionId();
    else req.getSession(true);
    Authentication auth =
        new UsernamePasswordAuthenticationToken(
            account.id, null, List.of(new SimpleGrantedAuthority("ROLE_" + account.role)));
    var context = SecurityContextHolder.createEmptyContext();
    context.setAuthentication(auth);
    SecurityContextHolder.setContext(context);
    contexts.saveContext(context, req, res);
    csrfTokens.saveToken(null, req, res);
    return profile(account.id);
  }

  @PostMapping("/auth/logout")
  Map<String, Object> logout(HttpServletRequest req, HttpServletResponse res) {
    if (req.getSession(false) != null) req.getSession(false).invalidate();
    SecurityContextHolder.clearContext();
    return Map.of("message", "Signed out");
  }

  @PostMapping("/auth/verify")
  @Transactional
  Map<String, Object> verify(@RequestBody Map<String, Object> body) {
    String account = consume(required(body, "token", 150), "VERIFY");
    db.update("update accounts set email_verified=true where id=?", account);
    return Map.of("message", "Email verified. You can sign in.");
  }

  @PostMapping("/auth/forgot-password")
  @Transactional
  Map<String, Object> forgot(@RequestBody Map<String, Object> body) {
    String email = email(body);
    requireMailDelivery();
    accounts
        .findByEmail(email)
        .ifPresent(
            a -> {
              String t = issue(a.id, "RESET", Duration.ofMinutes(30));
              send(a, "Reset your password", props.publicUrl() + "/reset-password?token=" + t);
            });
    return Map.of(
        "message",
        "If an account exists, check your email for reset instructions. Delivery may be delayed.");
  }

  @PostMapping("/auth/resend-verification")
  @Transactional
  Map<String, Object> resend(@RequestBody Map<String, Object> body) {
    String email = email(body);
    requireMailDelivery();
    Map<String, Object> result = new LinkedHashMap<>();
    result.put(
        "message",
        "If verification is pending, check your email for instructions. Delivery may be delayed.");
    accounts
        .findByEmail(email)
        .filter(a -> !a.emailVerified)
        .ifPresent(
            a -> {
              String t = issue(a.id, "VERIFY", Duration.ofHours(24));
              send(a, "Verify your email", props.publicUrl() + "/verify?token=" + t);
              if (props.development()) result.put("developmentVerificationToken", t);
            });
    return result;
  }

  @PostMapping("/auth/reset-password")
  @Transactional
  Map<String, Object> reset(@RequestBody Map<String, Object> body) {
    String password = password(body);
    String account = consume(required(body, "token", 150), "RESET");
    db.update(
        "update accounts set password_hash=? where id=?", passwords.encode(password), account);
    db.update("delete from spring_session where principal_name=?", account);
    return Map.of("message", "Password updated. Sign in again.");
  }

  private void requireMailDelivery() {
    if (props.development()) return;
    String host = environment.getProperty("spring.mail.host", "");
    if (host.isBlank() || mail.getIfAvailable() == null)
      throw error(503, "Email delivery is unavailable. Please try again later.");
  }

  private String issue(String account, String purpose, Duration life) {
    db.update(
        "update auth_tokens set consumed_at=? where account_id=? and purpose=? and consumed_at is"
            + " null",
        now(),
        account,
        purpose);
    String t = token();
    db.update(
        "insert into auth_tokens(token_hash,account_id,purpose,expires_at) values(?,?,?,?)",
        hash(t),
        account,
        purpose,
        now().plus(life));
    return t;
  }

  private String consume(String token, String purpose) {
    var rows =
        db.rows(
            "select account_id from auth_tokens where token_hash=? and purpose=? and consumed_at is"
                + " null and expires_at>?",
            hash(token),
            purpose,
            now());
    if (rows.isEmpty()) throw error(400, "This link is invalid, expired, or already used.");
    if (db.update(
            "update auth_tokens set consumed_at=? where token_hash=? and consumed_at is null",
            now(),
            hash(token))
        != 1) throw error(400, "This link has already been used.");
    return rows.getFirst().get("accountId").toString();
  }

  private void send(Account a, String subject, String link) {
    if (props.development())
      db.update(
          "insert into mail_messages(id,account_id,subject,body,created_at) values(?,?,?,?,?)",
          id(),
          a.id,
          subject,
          link,
          now());
    JavaMailSender sender = mail.getIfAvailable();
    if (sender != null) {
      SimpleMailMessage message = new SimpleMailMessage();
      message.setFrom(props.mailFrom());
      message.setTo(a.email);
      message.setSubject(subject);
      message.setText(link);
      try {
        sender.send(message);
      } catch (Exception e) {
        org.slf4j.LoggerFactory.getLogger(AuthController.class)
            .warn(
                "mail_delivery_failed: recipient, token and exception details omitted; resend after"
                    + " adapter recovery");
      }
    }
  }

  private String email(Map<String, Object> body) {
    String e = required(body, "email", 254).toLowerCase(Locale.ROOT);
    if (!e.matches("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"))
      throw error(400, "Enter a valid email address.");
    return e;
  }

  private String password(Map<String, Object> body) {
    String p = text(body, "password", 72);
    if (p.length() < 12 || p.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72)
      throw error(400, "Use a password with at least 12 characters and at most 72 UTF-8 bytes.");
    return p;
  }

  private String zone(Map<String, Object> body) {
    String z = body.containsKey("timezone") ? required(body, "timezone", 80) : "UTC";
    try {
      ZoneId.of(z);
    } catch (Exception e) {
      throw error(400, "Use a valid IANA timezone.");
    }
    return z;
  }

  @GetMapping("/profile")
  Map<String, Object> getProfile(Authentication auth) {
    return me(auth);
  }

  @PutMapping("/profile")
  Map<String, Object> setProfile(Authentication auth, @RequestBody Map<String, Object> body) {
    String u = user(auth);
    profiles.updateLegacyPrivate(u, required(body, "displayName", 80), zone(body));
    return profile(u);
  }

  @GetMapping("/dev/mail")
  List<Map<String, Object>> inbox(Authentication auth) {
    if (!props.development()) throw error(404, "Not found");
    String u = user(auth);
    boolean admin =
        auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
    return admin
        ? db.rows(
            "select m.id,a.email,m.subject,m.body,m.created_at from mail_messages m join accounts a"
                + " on a.id=m.account_id order by m.created_at desc limit 100")
        : db.rows(
            "select id,subject,body,created_at from mail_messages where account_id=? order by"
                + " created_at desc limit 100",
            u);
  }
}
