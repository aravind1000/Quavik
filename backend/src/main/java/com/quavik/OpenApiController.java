package com.quavik;

import java.util.*;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/** Small dependency-free OpenAPI document derived from registered application routes. */
@RestController
public class OpenApiController {
  private final RequestMappingHandlerMapping mappings;
  private final AppProperties props;

  public OpenApiController(
      @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping mappings,
      AppProperties props) {
    this.mappings = mappings;
    this.props = props;
  }

  @GetMapping("/api/openapi")
  Map<String, Object> document() {
    Map<String, Object> paths = new TreeMap<>();
    mappings
        .getHandlerMethods()
        .forEach(
            (mapping, method) -> {
              if (mapping.getPathPatternsCondition() == null) return;
              for (var pattern : mapping.getPathPatternsCondition().getPatterns()) {
                String path = pattern.getPatternString();
                if (!path.startsWith("/api/")) continue;
                @SuppressWarnings("unchecked")
                Map<String, Object> operations =
                    (Map<String, Object>) paths.computeIfAbsent(path, k -> new TreeMap<>());
                for (var verb : mapping.getMethodsCondition().getMethods()) {
                  Map<String, Object> operation = new LinkedHashMap<>();
                  operation.put(
                      "operationId",
                      method.getBeanType().getSimpleName() + "_" + method.getMethod().getName());
                  operation.put("summary", method.getMethod().getName());
                  operation.put(
                      "responses",
                      Map.of(
                          "200",
                          Map.of("description", "Successful JSON response"),
                          "400",
                          Map.of("description", "Validation failed"),
                          "401",
                          Map.of("description", "Session required"),
                          "403",
                          Map.of("description", "CSRF, ownership or entitlement denied"),
                          "503",
                          Map.of("description", "Required integration unavailable")));
                  List<Map<String, Object>> parameters = new ArrayList<>();
                  java.util.regex.Matcher matcher =
                      java.util.regex.Pattern.compile("\\{([^}]+)}").matcher(path);
                  while (matcher.find())
                    parameters.add(
                        Map.of(
                            "name",
                            matcher.group(1),
                            "in",
                            "path",
                            "required",
                            true,
                            "schema",
                            Map.of("type", "string")));
                  if (!Set.of("GET", "HEAD", "OPTIONS").contains(verb.name())
                      && !path.equals("/api/billing/webhook"))
                    parameters.add(
                        Map.of(
                            "name",
                            "X-CSRF-TOKEN",
                            "in",
                            "header",
                            "required",
                            true,
                            "schema",
                            Map.of("type", "string"),
                            "description",
                            "Fetch from GET /api/auth/csrf. Refresh after authentication"
                                + " changes."));
                  if (!parameters.isEmpty()) operation.put("parameters", parameters);
                  if (Set.of("POST", "PUT", "PATCH").contains(verb.name()))
                    operation.put(
                        "requestBody",
                        Map.of(
                            "required",
                            false,
                            "content",
                            Map.of(
                                "application/json",
                                Map.of(
                                    "schema",
                                    Map.of("type", "object", "additionalProperties", true)))));
                  operations.put(verb.name().toLowerCase(Locale.ROOT), operation);
                }
              }
            });
    return Map.of(
        "openapi",
        "3.0.3",
        "info",
        Map.of(
            "title",
            props.name() + " API",
            "version",
            "0.1.0",
            "description",
            "Same-origin server sessions and CSRF. Request field contracts and limits are"
                + " documented in docs/architecture.md and docs/backend.md. Execution is"
                + " unavailable; it never produces fabricated acceptance."),
        "servers",
        List.of(Map.of("url", "/")),
        "paths",
        paths,
        "components",
        Map.of(
            "securitySchemes",
            Map.of("session", Map.of("type", "apiKey", "in", "cookie", "name", "SESSION"))),
        "security",
        List.of(Map.of("session", List.of())));
  }
}
