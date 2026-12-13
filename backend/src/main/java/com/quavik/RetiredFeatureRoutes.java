package com.quavik;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Retires application entry points without deleting private historical records or exports. */
@Configuration
public class RetiredFeatureRoutes implements WebMvcConfigurer, HandlerInterceptor {
  private static final List<String> PREFIXES =
      List.of(
          "/api/interviews",
          "/api/portfolio",
          "/api/shares",
          "/api/revision",
          "/api/workspace/bugs");

  @Override
  public void addInterceptors(InterceptorRegistry registry) {
    registry.addInterceptor(this).addPathPatterns("/api/**");
  }

  @Override
  public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
      throws java.io.IOException {
    // Use Spring's matched mapping rather than the encoded URL: alternate encodings cannot
    // reactivate an old controller. The newer /api/interview-studio namespace is distinct.
    Object matched = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
    String pattern = matched == null ? "" : matched.toString();
    boolean retired =
        PREFIXES.stream()
            .anyMatch(prefix -> pattern.equals(prefix) || pattern.startsWith(prefix + "/"));
    if (!retired) return true;
    response.setStatus(410);
    response.setContentType("application/json");
    response.setCharacterEncoding("UTF-8");
    response.setHeader("Cache-Control", "no-store");
    response
        .getWriter()
        .write(
            "{\"code\":\"FEATURE_RETIRED\",\"message\":\"This section has been retired. Your"
                + " private historical data remains available in your account export. Gemini"
                + " Interview Studio and embedded exercise editors remain"
                + " available.\",\"exportUrl\":\"/api/export\"}");
    return false;
  }
}
