package com.quavik;

import org.springframework.context.annotation.*;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;

@Configuration
public class SecurityConfig {
  @Bean
  java.time.Clock clock() {
    return java.time.Clock.systemUTC();
  }

  @Bean
  PasswordEncoder passwordEncoder() {
    return new BCryptPasswordEncoder(12);
  }

  @Bean
  SecurityContextRepository contextRepository() {
    return new HttpSessionSecurityContextRepository();
  }

  @Bean
  CsrfTokenRepository csrfTokenRepository() {
    return new HttpSessionCsrfTokenRepository();
  }

  @Bean
  SecurityFilterChain security(
      HttpSecurity http, SecurityContextRepository contexts, CsrfTokenRepository csrfTokens)
      throws Exception {
    http.securityContext(c -> c.securityContextRepository(contexts))
        .csrf(
            c ->
                c.csrfTokenRepository(csrfTokens)
                    .ignoringRequestMatchers(
                        "/api/billing/webhook", "/api/billing/subscriptions/webhook"))
        .authorizeHttpRequests(
            a ->
                a.requestMatchers(
                        "/api/goodies/wallet", "/api/goodies/orders", "/api/goodies/orders/**")
                    .authenticated()
                    .requestMatchers(HttpMethod.GET, "/api/goodies", "/api/goodies/*")
                    .permitAll()
                    .requestMatchers(HttpMethod.GET, "/api/labs/*/download")
                    .permitAll()
                    .requestMatchers(
                        HttpMethod.GET,
                        "/api/search",
                        "/api/plans",
                        "/api/aptitude/questions",
                        "/api/aptitude/questions/*",
                        "/api/aptitude/catalogue",
                        "/api/aptitude/sets/*",
                        "/api/community/posts",
                        "/api/community/posts/*",
                        "/api/site",
                        "/api/campaigns",
                        "/api/events",
                        "/api/events/*",
                        "/api/daily-challenge",
                        "/api/daily-challenges/history",
                        "/api/profiles/*")
                    .permitAll()
                    .requestMatchers(HttpMethod.GET, "/api/dsa/**", "/api/sql/**")
                    .permitAll()
                    .requestMatchers(HttpMethod.GET, "/api/interview-studio/credits/packs")
                    .permitAll()
                    .requestMatchers(
                        "/api/auth/**",
                        "/api/config",
                        "/api/catalogue",
                        "/api/content/**",
                        "/api/roadmap",
                        "/api/shares/**",
                        "/actuator/health/**",
                        "/api/health/**",
                        "/api/billing/webhook",
                        "/api/billing/subscriptions/webhook",
                        "/api/openapi")
                    .permitAll()
                    .requestMatchers("/api/admin/**")
                    .hasRole("ADMIN")
                    .anyRequest()
                    .authenticated())
        .exceptionHandling(
            e ->
                e.authenticationEntryPoint(
                        (req, res, ex) -> {
                          res.setStatus(401);
                          res.setContentType("application/json");
                          res.getWriter().write("{\"message\":\"Sign in to continue\"}");
                        })
                    .accessDeniedHandler(
                        (req, res, ex) -> {
                          res.setStatus(403);
                          res.setContentType("application/json");
                          res.getWriter()
                              .write(
                                  "{\"message\":\"Permission denied or CSRF token expired. Refresh"
                                      + " the session and try again.\"}");
                        }))
        .headers(
            h ->
                h.contentSecurityPolicy(
                    c -> c.policyDirectives("default-src 'none'; frame-ancestors 'none'")))
        .formLogin(f -> f.disable())
        .httpBasic(b -> b.disable())
        .logout(l -> l.disable());
    return http.build();
  }
}
