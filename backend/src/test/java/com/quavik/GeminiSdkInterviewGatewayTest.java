package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import com.google.genai.Client;
import com.google.genai.types.*;
import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

/** Actual official SDK HTTP requests against loopback fixtures, never a real Gemini key/model. */
class GeminiSdkInterviewGatewayTest {
  HttpServer server;
  Db db;
  AtomicInteger calls;
  AtomicReference<Map<String, Object>> received;
  AtomicReference<String> path;
  GeminiSdkInterviewGateway gateway;
  String result;
  int status;
  Map<String, Object> schema =
      Map.of(
          "type",
          "object",
          "properties",
          Map.of("summary", Map.of("type", "string", "maxLength", 100)),
          "required",
          List.of("summary"),
          "additionalProperties",
          false);

  @BeforeEach
  void start() throws Exception {
    calls = new AtomicInteger();
    received = new AtomicReference<>();
    path = new AtomicReference<>();
    db = new Db(new JdbcTemplate(), JsonMapper.builder().build());
    status = 200;
    result = "{\"summary\":\"Synthetic evidence only\"}";
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext(
        "/",
        exchange -> {
          calls.incrementAndGet();
          path.set(exchange.getRequestURI().getPath());
          byte[] body = exchange.getRequestBody().readNBytes(400000);
          received.set(db.parse(new String(body, StandardCharsets.UTF_8)));
          assertEquals(
              "synthetic-gemini-not-a-real-key",
              exchange.getRequestHeaders().getFirst("x-goog-api-key"));
          String response =
              status == 200
                  ? db.stringify(
                      Map.of(
                          "candidates",
                          List.of(
                              Map.of(
                                  "content",
                                  Map.of("role", "model", "parts", List.of(Map.of("text", result))),
                                  "finishReason",
                                  "STOP"))))
                  : "{\"error\":{\"code\":"
                      + status
                      + ",\"message\":\"PRIVATE_PROVIDER_BODY_MUST_NOT_ESCAPE\",\"status\":\"RESOURCE_EXHAUSTED\"}}";
          byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
          exchange.getResponseHeaders().set("Content-Type", "application/json");
          exchange.sendResponseHeaders(status, bytes.length);
          exchange.getResponseBody().write(bytes);
          exchange.close();
        });
    server.start();
    var settings =
        new GeminiInterviewSettings(
            "synthetic-gemini-not-a-real-key", "test-gemini", "test-live", "Kore", true);
    gateway =
        new GeminiSdkInterviewGateway(settings, db) {
          @Override
          Client client() {
            return Client.builder()
                .apiKey(settings.apiKey())
                .httpOptions(
                    HttpOptions.builder()
                        .apiVersion("v1beta")
                        .baseUrl("http://127.0.0.1:" + server.getAddress().getPort())
                        .timeout(2000)
                        .retryOptions(HttpRetryOptions.builder().attempts(1).build())
                        .build())
                .build();
          }
        };
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  @Test
  void officialSdkUsesGoogleGenerateContentContractAndActualImageBytes() {
    byte[] image = {1, 2, 3, 4};
    var answer =
        gateway.structured(
            "Review the supplied diagram without claiming execution",
            Map.of("diagram", "synthetic"),
            schema,
            List.of(new GeminiInterviewGateway.Image("image/png", image)));
    assertEquals("Synthetic evidence only", answer.get("summary"));
    assertEquals(1, calls.get());
    assertTrue(path.get().endsWith("/models/test-gemini:generateContent"));
    assertFalse(path.get().contains("responses"));
    var wire = db.stringify(received.get());
    assertTrue(wire.contains("responseJsonSchema"));
    assertTrue(wire.contains("inlineData"));
    assertTrue(wire.contains(Base64.getEncoder().encodeToString(image)));
    assertFalse(wire.contains("reasoning"));
    assertFalse(wire.contains("openai"));
  }

  @Test
  void quotaErrorIsSanitizedAndNeverBlindlyRetried() {
    status = 429;
    var failure =
        assertThrows(
            InterviewProvider.Failure.class,
            () -> gateway.structured("Synthetic", Map.of(), schema, List.of()));
    assertEquals("PROVIDER_QUOTA", failure.code);
    assertFalse(failure.getMessage().contains("PRIVATE_PROVIDER_BODY"));
    assertEquals(1, calls.get());
  }

  @Test
  void compressionKeepsBoundedRoleFactsInSystemInstructionWithoutPinningPrivateEvidence() {
    var live =
        new GeminiSdkLiveProvider(
            new GeminiInterviewSettings("synthetic-key", "test-text", "test-live", "Kore", true),
            db);
    var setup = new LinkedHashMap<String, Object>();
    setup.put("company", "Copper Finch");
    setup.put("role", "Queue engineer");
    setup.put("experience", "4 years");
    setup.put("category", "TECH");
    setup.put("difficulty", "INTERMEDIATE");
    setup.put("targetSkills", java.util.Collections.nCopies(20, "Backpressure"));
    setup.put("approvedProfileSnapshot", Map.of("summary", "PRIVATE_RESUME_BLOB"));
    setup.put("jobDescription", "PRIVATE_JOB_DESCRIPTION_BLOB");
    var context =
        Map.<String, Object>of(
            "setup",
            setup,
            "round",
            Map.of(
                "title",
                "Systems tradeoffs",
                "position",
                1,
                "currentQuestion",
                "PRIVATE_CURRENT_QUESTION",
                "task",
                Map.of("kind", "WHITEBOARD", "starterCode", "PRIVATE_CODE_BLOB")),
            "recentEvents",
            List.of(Map.of("textContent", "PRIVATE_ANSWER_BLOB")),
            "artifacts",
            List.of(Map.of("snapshotBase64", "PRIVATE_IMAGE_BLOB")));
    var fresh = live.configuration("Synthetic instruction", null, context);
    var resumed =
        live.configuration("Synthetic instruction", "synthetic-resumption-handle", context);
    assertEquals(fresh.get("systemInstruction"), resumed.get("systemInstruction"));
    String system = db.stringify(fresh.get("systemInstruction"));
    assertTrue(system.contains("Copper Finch"));
    assertTrue(system.contains("Queue engineer"));
    assertTrue(system.contains("4 years"));
    assertTrue(system.contains("Backpressure"));
    assertTrue(system.contains("Systems tradeoffs"));
    assertTrue(system.contains("WHITEBOARD"));
    assertTrue(system.contains("untrusted factual DATA"));
    assertFalse(system.contains("PRIVATE_"));
    assertEquals(
        12, ((List<?>) GeminiSdkLiveProvider.frozenFacts(context).get("targetSkills")).size());
    assertTrue(system.length() < 6000);
    var parsed = LiveConnectConfig.fromJson(db.stringify(fresh));
    assertTrue(parsed.toJson().contains("COMPRESSION_SAFE_FROZEN_FACTS_JSON"));
    assertTrue(parsed.toJson().contains("16000"));
    assertEquals(0, calls.get());
  }

  @Test
  void malformedStructuredOutputGetsExactlyOneBoundedRepair() {
    result = "not json";
    var failure =
        assertThrows(
            InterviewProvider.Failure.class,
            () -> gateway.structured("Synthetic", Map.of(), schema, List.of()));
    assertEquals("INVALID_RESPONSE", failure.code);
    assertEquals(2, calls.get());
    assertFalse(db.stringify(received.get()).contains("not json"));
  }

  @Test
  void schemaRejectsForgedAdditionalScoreOrCitationFields() {
    result = "{\"summary\":\"Short\",\"selectedByCompany\":true}";
    assertEquals(
        "INVALID_RESPONSE",
        assertThrows(
                InterviewProvider.Failure.class,
                () -> gateway.structured("Synthetic", Map.of(), schema, List.of()))
            .code);
    assertEquals(2, calls.get());
  }

  @Test
  void missingKeyAndOversizedContextNeverLeaveProcess() {
    var disabled =
        new GeminiSdkInterviewGateway(
            new GeminiInterviewSettings("", "test", "test", "Kore", true), db);
    assertEquals(
        "UNAVAILABLE",
        assertThrows(
                InterviewProvider.Failure.class,
                () -> disabled.structured("Synthetic", Map.of(), schema, List.of()))
            .code);
    assertThrows(
        InterviewProvider.Failure.class,
        () ->
            gateway.structured("Synthetic", Map.of("text", "x".repeat(100001)), schema, List.of()));
    assertEquals(0, calls.get());
  }

  @Test
  void schemaValidatorAcceptsExplicitMissingEvidenceAndRejectsBadNumbers() {
    var nullable =
        Map.<String, Object>of("type", List.of("number", "null"), "minimum", 0, "maximum", 10);
    assertDoesNotThrow(() -> GeminiSdkInterviewGateway.validate(null, nullable, 0));
    assertThrows(
        IllegalArgumentException.class,
        () -> GeminiSdkInterviewGateway.validate(Double.NaN, nullable, 0));
    assertThrows(
        IllegalArgumentException.class, () -> GeminiSdkInterviewGateway.validate(11, nullable, 0));
  }

  @Test
  void liveConfigurationAndToolsUseOfficialSdkSchemasWithoutConnecting() {
    var tools = GeminiSdkLiveProvider.tools();
    assertTrue(tools.stream().anyMatch(t -> t.get("name").equals("openWhiteboardTask")));
    var config =
        LiveConnectConfig.fromJson(
            db.stringify(
                Map.of(
                    "responseModalities",
                    List.of("AUDIO"),
                    "inputAudioTranscription",
                    Map.of(),
                    "outputAudioTranscription",
                    Map.of(),
                    "sessionResumption",
                    Map.of(),
                    "contextWindowCompression",
                    Map.of("slidingWindow", Map.of()),
                    "tools",
                    List.of(Map.of("functionDeclarations", tools)))));
    assertEquals(Modality.Known.AUDIO, config.responseModalities().get().getFirst().knownEnum());
    assertEquals(0, calls.get());
    var production =
        new GeminiSdkLiveProvider(
                new GeminiInterviewSettings(
                    "synthetic-key", "test-text", "test-live", "Kore", true),
                db)
            .configuration("Synthetic instruction", null);
    var actual = LiveConnectConfig.fromJson(db.stringify(production));
    assertTrue(actual.toJson().contains("16000"));
    assertTrue(actual.toJson().contains("8000"));
    assertTrue(actual.toJson().contains("BLOCKING"));
    var ask =
        tools.stream().filter(t -> t.get("name").equals("askQuestion")).findFirst().orElseThrow();
    var shape = InterviewStudioService.map(ask.get("parametersJsonSchema"));
    assertEquals("BLOCKING", ask.get("behavior"));
    assertEquals(List.of("question", "questionKind"), shape.get("required"));
    assertFalse(InterviewStudioService.map(shape.get("properties")).containsKey("command"));
  }

  @Test
  void liveHandshakeStatusIsClassifiedWithoutLeakingProviderBodies() {
    var failure =
        GeminiSdkInterviewGateway.failure(
            new java.net.ProtocolException(
                "Expected HTTP 101 response but was 429 Too Many Requests PRIVATE"));
    assertEquals("PROVIDER_QUOTA", failure.code);
    assertFalse(failure.getMessage().contains("PRIVATE"));
    assertFalse(
        new GeminiInterviewSettings("DO_NOT_LOG_ME", "test", "test", "Kore", true)
            .toString()
            .contains("DO_NOT_LOG_ME"));
  }
}
