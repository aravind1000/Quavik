package com.quavik;

import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.function.Consumer;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.*;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.type.classreading.*;
import tools.jackson.databind.json.JsonMapper;

/** TEST CLASSPATH ONLY. Real HTTP/auth/WS/ledger, synthetic provider transcripts and PCM tones. */
public final class GeminiStudioBrowserQa {
  public static void main(String[] args) {
    if (args.length != 0
        || !"true".equals(System.getenv("QUAVIK_GEMINI_STUDIO_QA"))
        || !"http://127.0.0.1:4173".equals(System.getenv("UI_BASE_URL"))
        || !"http://127.0.0.1:8081".equals(System.getenv("QA_API_URL")))
      throw new IllegalStateException("Gemini studio QA requires explicit disposable origins");
    Path root = Path.of("").toAbsolutePath().normalize();
    if (!Files.isRegularFile(root.resolve("content/catalogue.json"))) root = root.getParent();
    if (root == null || !Files.isRegularFile(root.resolve("content/catalogue.json")))
      throw new IllegalStateException("Start QA inside this repository");
    Map<String, Object> fixed = new LinkedHashMap<>();
    fixed.put("server.address", "127.0.0.1");
    fixed.put("server.port", 8081);
    fixed.put("server.servlet.session.cookie.secure", false);
    fixed.put(
        "spring.datasource.url",
        "jdbc:h2:mem:gemini_studio_browser_qa;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;DB_CLOSE_DELAY=-1");
    fixed.put("spring.datasource.username", "sa");
    fixed.put("spring.datasource.password", "");
    fixed.put("quavik.development", true);
    fixed.put("quavik.content-path", root.resolve("content/catalogue.json").toString());
    fixed.put("quavik.labs-path", root.resolve("labs").toString());
    fixed.put("quavik.public-url", "http://127.0.0.1:4173");
    fixed.put("quavik.interview.scheduling-enabled", true);
    fixed.put("quavik.interview-studio-jobs-enabled", true);
    fixed.put(
        "quavik.interview-studio-upload-dir",
        root.resolve(".verification/gemini-studio-browser-uploads").toString());
    fixed.put("GEMINI_API_KEY", "synthetic-local-fixture-no-real-provider");
    fixed.put("GEMINI_INTERVIEW_TEXT_MODEL", "TEST_ONLY_LOCAL_GEMINI_FIXTURE");
    fixed.put("GEMINI_INTERVIEW_LIVE_MODEL", "TEST_ONLY_LOCAL_LIVE_FIXTURE");
    fixed.put("GEMINI_INTERVIEW_ENABLED", true);
    fixed.put("quavik.razorpay.mode", "TEST");
    fixed.put("quavik.razorpay.live-enabled", false);
    fixed.put("quavik.razorpay.key-id", "rzp_test_QuavikBrowserQa");
    fixed.put("quavik.razorpay.key-secret", "quavik-browser-qa-api-secret-not-a-real-key");
    fixed.put("quavik.razorpay.webhook-secret", "quavik-browser-qa-webhook-secret-not-a-real-key");
    fixed.put("quavik.subscriptions.enabled", true);
    fixed.put("management.health.mail.enabled", false);
    fixed.put("spring.mail.host", "");
    var app = new SpringApplication(QuavikApplication.class, Fixtures.class);
    app.setAdditionalProfiles("dev", "native-dev");
    app.addInitializers(
        context -> {
          context
              .getEnvironment()
              .getPropertySources()
              .addFirst(new MapPropertySource("fixed-gemini-studio-disposable-qa", fixed));
          context
              .getBeanFactory()
              .registerSingleton("excludeOtherTestComponents", new ExcludeTests());
        });
    app.run();
  }

  @TestConfiguration(proxyBeanMethods = false)
  static class Fixtures {
    @Bean(destroyMethod = "close")
    FixtureState state() throws Exception {
      return new FixtureState();
    }

    @Bean
    @Primary
    GeminiLiveProvider fakeLive(FixtureState state) {
      return state;
    }

    @Bean
    @Primary
    GeminiInterviewGateway fakeText(FixtureState state) {
      return new GeminiInterviewGateway() {
        public boolean configured() {
          return true;
        }

        public String model() {
          return "TEST_ONLY_LOCAL_GEMINI_FIXTURE";
        }

        public Map<String, Object> structured(
            String instruction,
            Map<String, Object> input,
            Map<String, Object> schema,
            List<Image> images) {
          state.evaluations.incrementAndGet();
          state.diagramEvaluations.addAndGet(images.size());
          if (input.get("rubric") instanceof List<?> rubric
              && input.get("evidence") instanceof List<?> evidence) {
            return fixtureReview(rubric, evidence);
          }
          throw new InterviewProvider.Failure("INVALID_RESPONSE");
        }
      };
    }

    @Bean
    @Primary
    PaymentProvider localPayment(AppProperties app, Db db, Clock clock) {
      return new RazorpayPaymentProvider(
          new RazorpayProperties(
              "TEST",
              "rzp_test_QuavikBrowserQa",
              "quavik-browser-qa-api-secret-not-a-real-key",
              "quavik-browser-qa-webhook-secret-not-a-real-key",
              false),
          app,
          db,
          clock,
          URI.create("http://127.0.0.1:5140/v1/"));
    }

    @Bean
    @Primary
    SubscriptionProvider localSubscriptions(AppProperties app, Db db, Clock clock) {
      return new RazorpaySubscriptionProvider(
          new RazorpayProperties(
              "TEST",
              "rzp_test_QuavikBrowserQa",
              "quavik-browser-qa-api-secret-not-a-real-key",
              "quavik-browser-qa-webhook-secret-not-a-real-key",
              false),
          app,
          db,
          clock,
          new SubscriptionSettings(true),
          URI.create("http://127.0.0.1:5140/v1/"));
    }
  }

  static Map<String, Object> fixtureReview(List<?> rubric, List<?> evidence) {
    var rows =
        rubric.stream()
            .map(InterviewStudioService::map)
            .map(
                c -> {
                  var allowed =
                      c.get("evidenceTypes") instanceof List<?> types
                          ? types
                          : List.of("TRANSCRIPT");
                  var refs =
                      evidence.stream()
                          .map(InterviewStudioService::map)
                          .filter(
                              e ->
                                  allowed.stream()
                                      .anyMatch(
                                          type ->
                                              evidenceKind(type)
                                                  .equals(evidenceKind(e.get("kind")))))
                          .filter(GeminiStudioBrowserQa::usableFixtureEvidence)
                          .map(e -> Objects.toString(e.get("id"), ""))
                          .filter(id -> !id.isBlank())
                          .distinct()
                          .limit(3)
                          .toList();
                  return Map.<String, Object>of(
                      "criterionId",
                      c.get("id"),
                      "score",
                      refs.isEmpty() ? 0 : 8,
                      "evidenceIds",
                      refs,
                      "rationale",
                      "TEST ONLY: matching saved evidence presence, not quality, execution, real"
                          + " Gemini reasoning or hiring readiness.");
                })
            .toList();
    return Map.of(
        "summary",
        "TEST ONLY: synthetic evidence-presence fixture; missing required evidence remains"
            + " unassessed by the real server aggregate.",
        "criteria",
        rows);
  }

  static boolean usableFixtureEvidence(Map<String, Object> evidence) {
    String text = Objects.toString(evidence.get("text"), "").trim();
    String kind = evidenceKind(evidence.get("kind"));
    if (kind.equals("TRANSCRIPT")) return text.length() >= 20;
    try {
      var value = new Db(null, JsonMapper.builder().build()).parse(text);
      if (kind.equals("CODE")) return Objects.toString(value.get("code"), "").trim().length() >= 5;
      if (kind.equals("WHITEBOARD")) {
        var board = InterviewStudioService.map(value.get("board"));
        return board.get("objects") instanceof List<?> objects && !objects.isEmpty()
            || Objects.toString(value.get("explanation"), "").trim().length() >= 20;
      }
    } catch (RuntimeException invalid) {
      return false;
    }
    return false;
  }

  static String evidenceKind(Object kind) {
    return switch (Objects.toString(kind, "").toUpperCase(Locale.ROOT)) {
      case "VOICE", "TEXT", "ANSWER", "TRANSCRIPT" -> "TRANSCRIPT";
      case "CODING", "CODE" -> "CODE";
      case "DIAGRAM", "WHITEBOARD" -> "WHITEBOARD";
      default -> Objects.toString(kind, "").toUpperCase(Locale.ROOT);
    };
  }

  static final class FixtureToolQueue {
    final Map<String, Runnable> pending = new ConcurrentHashMap<>();

    void await(String id, Runnable accepted) {
      if (pending.size() >= 16 || pending.putIfAbsent(id, accepted) != null)
        throw new IllegalStateException("TEST fixture tool queue bound");
    }

    void complete(String id, Map<String, Object> response) {
      Runnable accepted = pending.remove(id);
      if (accepted != null && Boolean.TRUE.equals(response.get("accepted"))) accepted.run();
    }

    void clear() {
      pending.clear();
    }
  }

  static final class FixtureDialogue {
    final String company, role, category;

    FixtureDialogue(Map<String, Object> context) {
      var setup = InterviewStudioService.map(context.get("setup"));
      company = bounded(setup.get("company"), "a fictional practice company", 160);
      role = bounded(setup.get("role"), "a practice role", 160);
      category = Objects.toString(setup.get("category"), "TECH");
    }

    static String bounded(Object value, String fallback, int limit) {
      String text = Objects.toString(value, "").replaceAll("[\\p{Cntrl}]", " ").trim();
      return text.isBlank() ? fallback : text.substring(0, Math.min(text.length(), limit));
    }

    String warmup() {
      return "For this fictional "
          + role
          + " practice interview at "
          + company
          + ", briefly describe one project and your contribution.";
    }

    String next(String answer, int turn) {
      String focus =
          category.equals("TECH")
              ? "failure boundary and verification"
              : "decision, evidence and tradeoff";
      return "In your "
          + role
          + " scenario at "
          + company
          + ", you said \""
          + quote(answer)
          + "\". "
          + (turn == 1 ? "What main " : "Which additional ")
          + focus
          + " would you investigate?";
    }

    String quote(String answer) {
      return bounded(answer, "No submitted evidence", 140);
    }
  }

  static final class FixtureState implements GeminiLiveProvider, AutoCloseable {
    final AtomicInteger audioFrames = new AtomicInteger(),
        opened = new AtomicInteger(),
        closed = new AtomicInteger(),
        repeatCommands = new AtomicInteger(),
        thinkingCommands = new AtomicInteger(),
        interruptions = new AtomicInteger(),
        diagramFrames = new AtomicInteger(),
        evaluations = new AtomicInteger(),
        diagramEvaluations = new AtomicInteger(),
        openDelayMs = new AtomicInteger(),
        pendingOpens = new AtomicInteger(),
        audioEnds = new AtomicInteger(),
        scriptedTurns = new AtomicInteger(),
        contextualQuestions = new AtomicInteger(),
        toolResponses = new AtomicInteger(),
        resumedConnections = new AtomicInteger();
    final Set<String> answered = ConcurrentHashMap.newKeySet();
    final Map<String, Queue<String>> turns = new ConcurrentHashMap<>();
    final Map<String, AtomicInteger> turnCounts = new ConcurrentHashMap<>();
    final Db codec = new Db(null, JsonMapper.builder().build());
    final HttpServer health;

    FixtureState() throws Exception {
      health = HttpServer.create(new InetSocketAddress("127.0.0.1", 5142), 4);
      health.createContext(
          "/qa/health",
          exchange -> {
            if (!exchange.getRequestMethod().equals("GET")
                || !exchange.getRequestURI().toString().equals("/qa/health")) {
              exchange.sendResponseHeaders(404, -1);
              exchange.close();
              return;
            }
            String json =
                "{\"qaOnly\":true,\"realProvider\":false,\"audioFrames\":"
                    + audioFrames.get()
                    + ",\"opened\":"
                    + opened.get()
                    + ",\"closed\":"
                    + closed.get()
                    + ",\"repeatCommands\":"
                    + repeatCommands.get()
                    + ",\"thinkingCommands\":"
                    + thinkingCommands.get()
                    + ",\"interruptions\":"
                    + interruptions.get()
                    + ",\"diagramFrames\":"
                    + diagramFrames.get()
                    + ",\"evaluations\":"
                    + evaluations.get()
                    + ",\"diagramEvaluations\":"
                    + diagramEvaluations.get()
                    + ",\"openDelayMs\":"
                    + openDelayMs.get()
                    + ",\"pendingOpens\":"
                    + pendingOpens.get()
                    + ",\"audioEnds\":"
                    + audioEnds.get()
                    + ",\"scriptedTurns\":"
                    + scriptedTurns.get()
                    + ",\"contextualQuestions\":"
                    + contextualQuestions.get()
                    + ",\"toolResponses\":"
                    + toolResponses.get()
                    + ",\"resumedConnections\":"
                    + resumedConnections.get()
                    + "}";
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
          });
      health.createContext(
          "/qa/turns",
          exchange -> {
            try {
              if (!exchange.getRequestMethod().equals("POST")
                  || !exchange.getRequestURI().toString().equals("/qa/turns")
                  || !"true".equals(exchange.getRequestHeaders().getFirst("X-Quavik-Test-Only"))) {
                exchange.sendResponseHeaders(404, -1);
                return;
              }
              byte[] bytes = exchange.getRequestBody().readNBytes(6401);
              if (bytes.length > 6400) {
                exchange.sendResponseHeaders(413, -1);
                return;
              }
              var body = codec.parse(new String(bytes, StandardCharsets.UTF_8));
              if (!body.keySet().equals(Set.of("roundId", "answers"))
                  || !(body.get("roundId") instanceof String id)
                  || !id.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
                  || !(body.get("answers") instanceof List<?> answers)
                  || answers.isEmpty()
                  || answers.size() > 4
                  || answers.stream()
                      .anyMatch(
                          a ->
                              !(a instanceof String text)
                                  || text.trim().length() < 20
                                  || text.length() > 1200
                                  || text.indexOf(0) >= 0)) {
                exchange.sendResponseHeaders(400, -1);
                return;
              }
              if (turns.size() >= 32
                  || turns.putIfAbsent(
                          id,
                          new ConcurrentLinkedQueue<>(
                              answers.stream().map(Object::toString).toList()))
                      != null) {
                exchange.sendResponseHeaders(409, -1);
                return;
              }
              byte[] result =
                  "{\"qaOnly\":true,\"realASR\":false,\"configured\":true}"
                      .getBytes(StandardCharsets.UTF_8);
              exchange.getResponseHeaders().set("Content-Type", "application/json");
              exchange.getResponseHeaders().set("Cache-Control", "no-store");
              exchange.sendResponseHeaders(200, result.length);
              exchange.getResponseBody().write(result);
            } catch (RuntimeException invalid) {
              exchange.sendResponseHeaders(400, -1);
            } finally {
              exchange.close();
            }
          });
      health.createContext(
          "/qa/open-delay",
          exchange -> {
            try {
              if (!exchange.getRequestMethod().equals("POST")
                  || !exchange.getRequestURI().toString().equals("/qa/open-delay")
                  || !"true".equals(exchange.getRequestHeaders().getFirst("X-Quavik-Test-Only"))
                  || !Objects.toString(exchange.getRequestHeaders().getFirst("Content-Type"), "")
                      .startsWith("application/json")) {
                exchange.sendResponseHeaders(404, -1);
                return;
              }
              byte[] body = exchange.getRequestBody().readNBytes(129);
              if (body.length > 128) {
                exchange.sendResponseHeaders(413, -1);
                return;
              }
              var value =
                  java.util.regex.Pattern.compile(
                          "\\s*\\{\\s*\"milliseconds\"\\s*:\\s*(0|[1-9][0-9]{0,4})\\s*\\}\\s*")
                      .matcher(new String(body, StandardCharsets.UTF_8));
              if (!value.matches()) {
                exchange.sendResponseHeaders(400, -1);
                return;
              }
              int delay = Integer.parseInt(value.group(1));
              if (delay > 10000) {
                exchange.sendResponseHeaders(400, -1);
                return;
              }
              openDelayMs.set(delay);
              byte[] result = ("{\"openDelayMs\":" + delay + "}").getBytes(StandardCharsets.UTF_8);
              exchange.getResponseHeaders().set("Content-Type", "application/json");
              exchange.getResponseHeaders().set("Cache-Control", "no-store");
              exchange.sendResponseHeaders(200, result.length);
              exchange.getResponseBody().write(result);
            } finally {
              exchange.close();
            }
          });
      health.start();
    }

    public boolean configured() {
      return true;
    }

    public Connection open(
        String instruction,
        Map<String, Object> context,
        String handle,
        Consumer<Map<String, Object>> emit) {
      int delay = openDelayMs.get();
      if (delay > 0) {
        pendingOpens.incrementAndGet();
        try {
          Thread.sleep(delay);
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          throw new InterviewProvider.Failure("UNAVAILABLE");
        } finally {
          pendingOpens.decrementAndGet();
        }
      }
      opened.incrementAndGet();
      if (handle != null && !handle.isBlank()) resumedConnections.incrementAndGet();
      String round = InterviewStudioService.map(context.get("round")).get("id").toString();
      var dialogue = new FixtureDialogue(context);
      String codeTask =
          (context.get("tasks") instanceof List<?> tasks ? tasks : List.of())
              .stream()
                  .map(InterviewStudioService::map)
                  .filter(
                      task ->
                          Set.of("CODE", "CODING").contains(Objects.toString(task.get("kind"), "")))
                  .map(task -> Objects.toString(task.get("id"), ""))
                  .filter(id -> !id.isBlank())
                  .findFirst()
                  .orElse("");
      boolean scripted = turns.containsKey(round);
      return new Connection() {
        boolean ended;
        final FixtureToolQueue pendingTools = new FixtureToolQueue();
        int localFrames;
        int turn = turnCounts.computeIfAbsent(round, ignored -> new AtomicInteger()).get();
        String lastQuestion =
            Objects.toString(
                InterviewStudioService.map(context.get("round")).get("currentQuestion"),
                dialogue.warmup());

        void speech(String text) {
          if (ended) return;
          emit.accept(
              Map.of(
                  "serverContent",
                  Map.of(
                      "outputTranscription",
                      Map.of("text", text, "finished", true),
                      "modelTurn",
                      Map.of(
                          "role",
                          "model",
                          "parts",
                          List.of(
                              Map.of(
                                  "inlineData",
                                  Map.of("mimeType", "audio/pcm;rate=24000", "data", tone())))),
                      "turnComplete",
                      true)));
        }

        void tool(String id, String name, Map<String, Object> args) {
          emit.accept(
              Map.of(
                  "toolCall",
                  Map.of("functionCalls", List.of(Map.of("id", id, "name", name, "args", args)))));
        }

        void question(String id, Map<String, Object> args, String spoken, boolean openCode) {
          pendingTools.await(
              id,
              () -> {
                if (ended) return;
                speech(spoken);
                if (openCode) tool("coding-" + round, "openCodingTask", Map.of("taskId", codeTask));
              });
          tool(id, "askQuestion", args);
        }

        void learnerTurn(String answer) {
          turn =
              turnCounts.computeIfAbsent(round, ignored -> new AtomicInteger()).incrementAndGet();
          scriptedTurns.addAndGet(scripted ? 1 : 0);
          localFrames = 0;
          String quote = dialogue.quote(answer);
          emit.accept(
              Map.of(
                  "serverContent",
                  Map.of(
                      "inputTranscription",
                      Map.of(
                          "text",
                          "TEST ONLY synthetic learner answer: " + answer,
                          "finished",
                          true))));
          lastQuestion = dialogue.next(answer, turn);
          contextualQuestions.incrementAndGet();
          var args = new LinkedHashMap<String, Object>();
          args.put("question", lastQuestion);
          args.put("questionKind", turn == 1 ? "MAIN" : "FOLLOW_UP");
          if (turn > 1) {
            args.put("groundedIn", "ANSWER");
            args.put("evidenceQuote", quote);
          }
          question(
              "followup-" + round + "-" + turn,
              args,
              "TEST FIXTURE grounded question: " + lastQuestion,
              turn == 1 && dialogue.category.equals("TECH") && !codeTask.isBlank());
        }

        public synchronized void audio(byte[] pcm) {
          if (ended) return;
          audioFrames.incrementAndGet();
          if (++localFrames >= 3 && !scripted && answered.add(round)) {
            interruptions.incrementAndGet();
            emit.accept(Map.of("serverContent", Map.of("interrupted", true)));
            learnerTurn(
                "I use a database unique constraint to keep the seat invariant across requests,"
                    + " then retry a conflict safely.");
          }
        }

        public synchronized void audioEnd() {
          if (!ended) {
            audioEnds.incrementAndGet();
            var queue = turns.get(round);
            if (scripted && localFrames >= 3 && queue != null) {
              String answer = queue.poll();
              if (answer != null) learnerTurn(answer);
            }
          }
        }

        public void text(String text) {
          if (ended) return;
          if (text.contains("requests the current question")) {
            repeatCommands.incrementAndGet();
            speech("TEST FIXTURE repeat: " + lastQuestion);
          } else if (text.contains("requests thinking time")) {
            thinkingCommands.incrementAndGet();
            speech("TEST FIXTURE: take a moment; I will wait.");
          } else if (text.contains("explicitly submitted")) {
            speech(
                "TEST FIXTURE artifact discussion: explain how the saved queue boundary controls"
                    + " duplicate delivery.");
          } else if (text.contains("has joined") || text.contains("learner reconnected")) {
            boolean continuing = Boolean.TRUE.equals(context.get("continuingRound"));
            if (continuing) {
              speech("TEST FIXTURE resumed saved question: " + lastQuestion);
              return;
            }
            lastQuestion = dialogue.warmup();
            question(
                "main-" + round,
                Map.of("question", lastQuestion, "questionKind", "WARMUP"),
                "This is a TEST ONLY deterministic interview fixture, not a real Gemini"
                    + " conversation. "
                    + lastQuestion,
                false);
          } else speech("TEST FIXTURE: continue with the saved question and your own reasoning.");
        }

        public void image(byte[] image, String mime) {
          if (!ended && image.length > 0 && mime.equals("image/jpeg"))
            diagramFrames.incrementAndGet();
        }

        public void toolResponse(String id, String name, Map<String, Object> response) {
          toolResponses.incrementAndGet();
          pendingTools.complete(id, response);
        }

        public void close() {
          if (!ended) {
            ended = true;
            pendingTools.clear();
            closed.incrementAndGet();
          }
        }
      };
    }

    static String tone() {
      byte[] pcm = new byte[7200];
      for (int i = 0; i < pcm.length / 2; i++) {
        short value = (short) (Math.sin(i * 2 * Math.PI * 440 / 24000) * 2000);
        pcm[2 * i] = (byte) value;
        pcm[2 * i + 1] = (byte) (value >> 8);
      }
      return Base64.getEncoder().encodeToString(pcm);
    }

    public void close() {
      health.stop(0);
    }
  }

  static final class ExcludeTests extends TypeExcludeFilter {
    public boolean match(MetadataReader reader, MetadataReaderFactory factory) {
      var a = reader.getAnnotationMetadata();
      return a.hasAnnotation(TestConfiguration.class.getName())
          || a.hasMetaAnnotation("org.springframework.boot.test.context.TestComponent");
    }

    public boolean equals(Object other) {
      return other instanceof ExcludeTests;
    }

    public int hashCode() {
      return ExcludeTests.class.hashCode();
    }
  }
}
