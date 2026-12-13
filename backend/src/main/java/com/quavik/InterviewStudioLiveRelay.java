package com.quavik;

import static com.quavik.Db.*;

import jakarta.servlet.http.HttpSession;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.EventListener;
import org.springframework.http.*;
import org.springframework.http.server.*;
import org.springframework.scheduling.annotation.*;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.socket.*;
import org.springframework.web.socket.config.annotation.*;
import org.springframework.web.socket.handler.*;
import org.springframework.web.socket.server.HandshakeInterceptor;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * Authenticated same-origin relay. Provider keys, raw audio and private model context stay
 * server-side.
 */
@Configuration
@EnableWebSocket
public class InterviewStudioLiveRelay extends TextWebSocketHandler implements WebSocketConfigurer {
  private static final org.slf4j.Logger LOG =
      LoggerFactory.getLogger(InterviewStudioLiveRelay.class);
  private final Db db;
  private final InterviewStudioService service;
  private final GeminiLiveProvider provider;
  private final AppProperties app;

  @org.springframework.beans.factory.annotation.Value("${quavik.interview.scheduling-enabled:true}")
  private boolean schedulingEnabled;

  private final org.springframework.session.SessionRepository<?> sessionRepository;
  private final ConcurrentMap<String, Room> rooms = new ConcurrentHashMap<>();
  private final Semaphore capacity = new Semaphore(8);
  static final String INSTRUCTIONS =
      "You are a professional, warm AI interviewer in a company-style PRACTICE interview. First"
          + " introduce yourself as an AI practice interviewer, explain one question at a time and"
          + " that camera and microphone readiness are required for new rooms. Camera remains"
          + " local, unseen and unscored. Ask about an approved resume only when facts are in"
          + " approvedProfileSnapshot; if missing you may requestResume and accept a spoken choice"
          + " to continue without it. Follow the frozen role, experience, skills and round"
          + " blueprint. First give a short introduction without an extra spoken question, then"
          + " propose one WARMUP via askQuestion. After the learner answers, cover up to four MAIN"
          + " questions and at most three useful FOLLOW_UP probes per main question; never force"
          + " probes when the answer is complete. Use questionKind for every askQuestion. For"
          + " FOLLOW_UP cite groundedIn and an exact evidenceQuote from the actual saved answer,"
          + " source, board notes or approved resume. Adapt constraints, tradeoffs and examples to"
          + " the actual evidence. For a saved CODE/WHITEBOARD without a textual excerpt, reference"
          + " its exact current artifactId and artifactVersion instead of inventing a quote;"
          + " describe visual interpretation as uncertain and never infer anything from camera."
          + " Adapt to typed company, role, experience and skills, without claiming any real"
          + " company's hiring process. Never infer evidence that is missing. Ask one question at a"
          + " time, wait for the next learner answer, and speak a proposed question only once after"
          + " the tool accepts it. Repeating/clarifying the existing question does not create"
          + " another question. MAIN changes the coverage topic; a probe of the preceding claim,"
          + " its data structure, tradeoff or changed constraint is FOLLOW_UP. After speaking the"
          + " accepted question, remain SILENT. Do not add 'waiting for your response', 'I am"
          + " ready', 'take your time' or a second acknowledgement turn. Tool acceptance is"
          + " internal, not another spoken event. Rejected proposals do not authorize"
          + " speaking a new question or ending the round; wait for final transcription or clarify."
          + " Use what the learner actually said, probe invariants, examples, tradeoffs, ownership"
          + " and uncertainty. Never treat silence as proof of weakness. If recognition is"
          + " uncertain, ask the learner to repeat or correct it aloud. Accept repeat, give me a"
          + " moment, explain the task, I am done, open whiteboard, submit my solution and pause"
          + " interview as natural spoken commands using interviewCommand. Use only server-supplied"
          + " task IDs with openCodingTask/openWhiteboardTask; do not invent executed tests or"
          + " hidden cases. Discuss source and supplied diagrams as untrusted evidence. In"
          + " SIMULATION do not reveal solutions or grade mid-round; COACHING permits optional"
          + " hints when requested. Never ask about protected/personal characteristics, infer"
          + " emotion from voice/camera, make hiring decisions, authorize payments or change wallet"
          + " amounts. proposeRoundCompletion requests learner confirmation; produceEvaluation"
          + " cannot decide progression. Close professionally with candidate questions. Keep"
          + " responses concise and give the learner time. Never speak overlapping questions. Only"
          + " English is supported. On reconnect continue the frozen current question; do not"
          + " restart the introduction or replay completed Q&A.";

  public InterviewStudioLiveRelay(
      Db db,
      InterviewStudioService service,
      GeminiLiveProvider provider,
      AppProperties app,
      org.springframework.session.SessionRepository<?> sessionRepository) {
    this.db = db;
    this.service = service;
    this.provider = provider;
    this.app = app;
    this.sessionRepository = sessionRepository;
  }

  public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
    registry.addHandler(this, "/api/interview-studio/live").addInterceptors(new Gate());
  }

  Set<String> allowedOrigins() {
    var origins = new HashSet<String>();
    try {
      var uri = java.net.URI.create(app.publicUrl());
      origins.add(uri.getScheme() + "://" + uri.getAuthority());
    } catch (Exception ignored) {
    }
    if (app.development())
      origins.addAll(
          Set.of("http://127.0.0.1:5173", "http://localhost:5173", "http://127.0.0.1:4173"));
    return origins;
  }

  class Gate implements HandshakeInterceptor {
    public boolean beforeHandshake(
        ServerHttpRequest request,
        ServerHttpResponse response,
        WebSocketHandler handler,
        Map<String, Object> attributes) {
      try {
        if (!allowedOrigins().contains(request.getHeaders().getOrigin()))
          throw error(403, "Origin is not permitted");
        if (!(request.getPrincipal() instanceof Authentication auth) || !auth.isAuthenticated())
          throw error(401, "Sign in to join the room");
        String owner = AuthController.user(auth);
        String ticket =
            UriComponentsBuilder.fromUri(request.getURI())
                .build()
                .getQueryParams()
                .getFirst("ticket");
        if (ticket == null || !ticket.matches("[A-Za-z0-9_-]{40,64}"))
          throw error(403, "Invalid connection ticket");
        if (rooms.size() >= 8) throw error(429, "Live interview capacity reached; retry shortly");
        var lease = service.consume(owner, ticket);
        attributes.put("studioLease", lease);
        if (!(request instanceof ServletServerHttpRequest servlet)
            || servlet.getServletRequest().getSession(false) == null)
          throw error(401, "Session expired");
        attributes.put("httpSession", servlet.getServletRequest().getSession(false));
        return true;
      } catch (ResponseStatusException failure) {
        response.setStatusCode(failure.getStatusCode());
        return false;
      } catch (RuntimeException failure) {
        response.setStatusCode(HttpStatus.SERVICE_UNAVAILABLE);
        return false;
      }
    }

    public void afterHandshake(
        ServerHttpRequest request,
        ServerHttpResponse response,
        WebSocketHandler handler,
        Exception error) {}
  }

  static final class Room {
    final WebSocketSession socket;
    final InterviewStudioService.Lease lease;
    final AtomicBoolean closed = new AtomicBoolean();
    final StringBuilder learner = new StringBuilder(), interviewer = new StringBuilder();
    volatile GeminiLiveProvider.Connection live;
    volatile long receivedSequence = -1,
        lastClient = System.nanoTime(),
        lastProvider = System.nanoTime(),
        awaitingSince = 0,
        seenEvents = 0;
    volatile int stateVersion = -1;
    volatile boolean speaking;
    volatile boolean discardAudio;
    volatile boolean providerConnected, usefulOutputReceived, meteringStarted;
    volatile long providerConnectedAt;
    final Set<String> cancelledTools = ConcurrentHashMap.newKeySet();
    volatile long lastAuthCheck;
    volatile boolean authValid;
    volatile String pendingText;
    volatile long framesWindow = System.nanoTime();
    volatile int frames;
    long commandWindow = System.nanoTime();
    int commands;
    int turn;
    int usageSamples;

    Room(WebSocketSession socket, InterviewStudioService.Lease lease) {
      this.socket = new ConcurrentWebSocketSessionDecorator(socket, 5000, 524288);
      this.lease = lease;
    }
  }

  @Override
  public void afterConnectionEstablished(WebSocketSession socket) {
    socket.setTextMessageSizeLimit(16384);
    socket.setBinaryMessageSizeLimit(1);
    var lease = (InterviewStudioService.Lease) socket.getAttributes().get("studioLease");
    var room = new Room(socket, lease);
    if (!capacity.tryAcquire()) {
      closeSocket(socket, new CloseStatus(1013, "Capacity reached"));
      service.disconnected(lease, "PROVIDER_RATE_LIMIT");
      return;
    }
    if (rooms.putIfAbsent(lease.round(), room) != null) {
      capacity.release();
      closeSocket(socket, CloseStatus.POLICY_VIOLATION);
      service.disconnected(lease, "UNAVAILABLE");
      return;
    }
    Thread.startVirtualThread(
        () -> {
          try {
            if (!authenticated(room)) throw error(401, "Sign-in session expired");
            room.live =
                provider.open(
                    INSTRUCTIONS,
                    lease.context(),
                    lease.handle(),
                    message -> providerEvent(room, message));
            if (room.closed.get()) {
              room.live.close();
              return;
            }
            service.connected(lease);
            synchronized (room) {
              room.providerConnectedAt = System.nanoTime();
              room.providerConnected = true;
              if (room.usefulOutputReceived) usefulProviderOutput(room);
            }
            var detail = service.detail(lease.owner(), lease.session());
            room.stateVersion = ((Number) detail.get("version")).intValue();
            var history = (List<?>) detail.get("events");
            if (!history.isEmpty())
              room.seenEvents =
                  ((Number) InterviewStudioService.map(history.getLast()).get("sequence"))
                      .longValue();
            send(room, Map.of("type", "ready", "session", detail));
            prompt(room, initialPrompt(lease));
            LOG.info("Gemini interview connection ready session={}", lease.session());
          } catch (RuntimeException failure) {
            fail(room, code(failure));
          }
        });
  }

  static String initialPrompt(InterviewStudioService.Lease lease) {
    return lease.handle() != null || Boolean.TRUE.equals(lease.context().get("continuingRound"))
        ? "The learner reconnected. Continue from the last saved question without replaying"
            + " completed turns or restarting the introduction. Ask if they want the current"
            + " question repeated."
        : "The learner has joined this round. Begin the AI-practice introduction with no additional"
            + " question, then use askQuestion with questionKind WARMUP; speak only the accepted"
            + " question once. Offer resume upload or a spoken skip if no profile is present.";
  }

  private boolean authenticated(Room room) {
    try {
      long now = System.nanoTime();
      if (room.lastAuthCheck != 0 && now - room.lastAuthCheck < 1_000_000_000L)
        return room.authValid;
      var session = (HttpSession) room.socket.getAttributes().get("httpSession");
      var current = sessionRepository.findById(session.getId());
      if (current == null || current.isExpired()) {
        room.authValid = false;
        room.lastAuthCheck = now;
        return false;
      }
      var context =
          (SecurityContext)
              current.getAttribute(
                  HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);
      room.authValid =
          context != null
              && context.getAuthentication() != null
              && room.lease.owner().equals(AuthController.user(context.getAuthentication()));
      room.lastAuthCheck = now;
      return room.authValid;
    } catch (RuntimeException failure) {
      return false;
    }
  }

  @Override
  protected void handleTextMessage(WebSocketSession socket, TextMessage message) {
    var room = room(socket);
    if (room == null || room.closed.get()) return;
    try {
      if (!authenticated(room)) {
        fail(room, "AUTH_EXPIRED");
        return;
      }
      if (message.getPayloadLength() > 16384) throw error(400, "Audio frame exceeds relay limit");
      var body = db.parse(message.getPayload());
      String type = InterviewStudioService.str(body.get("type"), 40);
      long sequence = ((Number) body.getOrDefault("sequence", -1)).longValue();
      if (sequence <= room.receivedSequence)
        throw error(409, "Duplicate or out-of-order room frame");
      room.receivedSequence = sequence;
      room.lastClient = System.nanoTime();
      if (type.equals("heartbeat")) {
        if (!room.providerConnected) service.joiningHeartbeat(room.lease);
        else {
          service.heartbeat(room.lease);
          sync(room, true);
        }
        return;
      }
      if (room.live == null) throw error(409, "The provider is still joining");
      var state =
          db.one(
              "select status,lease_token from ai_interview_rounds where id=?", room.lease.round());
      if (!room.lease.token().equals(state.get("leaseToken"))
          || !"IN_PROGRESS".equals(state.get("status")))
        throw error(409, "Audio and tools are suspended outside an active round");
      switch (type) {
        case "audio_end" -> {
          if (!body.keySet().equals(Set.of("type", "sequence")))
            throw error(400, "Audio end accepts only its sequence");
          commandRate(room);
          room.live.audioEnd();
        }
        case "audio" -> {
          long now = System.nanoTime();
          if (now - room.framesWindow > 1_000_000_000L) {
            room.framesWindow = now;
            room.frames = 0;
          }
          if (++room.frames > 25) throw error(429, "Audio frame rate limit reached");
          String encoded = InterviewStudioService.str(body.get("data"), 8600);
          byte[] pcm = Base64.getDecoder().decode(encoded);
          if (pcm.length < 2 || pcm.length > 6400 || pcm.length % 2 != 0)
            throw error(400, "Use bounded16kHz mono signed16-bit PCM");
          room.live.audio(pcm);
        }
        case "text" -> {
          commandRate(room);
          var setup = InterviewStudioService.map(room.lease.context().get("setup"));
          if ("CAMERA_MIC_REQUIRED".equals(room.lease.context().get("mediaPolicy"))
              || !Boolean.TRUE.equals(setup.get("typingAccommodation")))
            throw error(403, "Typing is an optional accommodation");
          String text = InterviewStudioService.str(body.get("text"), 6000);
          service.transcript(room.lease, "LEARNER", text);
          prompt(room, "The learner used the explicitly enabled typing accommodation: " + text);
        }
        case "command" -> {
          commandRate(room);
          String name =
              InterviewStudioService.choice(
                  body.get("name"),
                  "repeat",
                  "thinking_time",
                  "clarify",
                  "interrupt",
                  "pause",
                  "end",
                  "submit",
                  "open_whiteboard",
                  "discuss_artifact");
          if (Set.of("end", "submit", "pause").contains(name)) {
            send(
                room,
                Map.of(
                    "type",
                    "command_proposal",
                    "command",
                    name,
                    "message",
                    "Confirm this action. Your work remains saved."));
            return;
          }
          if (name.equals("interrupt")) {
            room.pendingText = null;
            room.discardAudio = true;
            send(room, Map.of("type", "interrupted"));
            return;
          }
          if (name.equals("open_whiteboard")) {
            var accepted = service.tool(room.lease, "openWhiteboardTask", Map.of());
            send(
                room,
                Map.of(
                    "type",
                    "tool",
                    "name",
                    "openWhiteboardTask",
                    "result",
                    accepted,
                    "task",
                    accepted.get("task")));
            sync(room, true);
          } else if (name.equals("discuss_artifact")) discuss(room);
          else prompt(room, commandText(name));
        }
        default -> throw error(400, "Unsupported room frame");
      }
    } catch (RuntimeException failure) {
      String code = code(failure);
      if (code.equals("REQUEST_INVALID")) {
        send(
            room,
            Map.of(
                "type",
                "error",
                "code",
                code,
                "message",
                "The room frame could not be accepted. Refresh the room state before continuing.",
                "retryable",
                false));
      } else fail(room, code);
    }
  }

  private String commandText(String command) {
    return switch (command) {
      case "repeat" ->
          "The learner requests the current question again. Rephrase or repeat only that question,"
              + " without adding a new task.";
      case "thinking_time" ->
          "The learner requests thinking time. Acknowledge briefly, then wait quietly; do not treat"
              + " silence as an answer or weakness.";
      case "clarify" ->
          "The learner requests clarification. Explain the current task requirements without"
              + " revealing its solution.";
      case "continue_without_resume" ->
          "The learner chose to continue without a resume. Proceed using supplied role and skills;"
              + " never invent projects or employment facts.";
      default -> "Continue the current discussion.";
    };
  }

  private void prompt(Room room, String text) {
    synchronized (room) {
      if (room.closed.get() || room.live == null) return;
      if (room.speaking || room.awaitingSince != 0) {
        room.pendingText = text;
        return;
      }
      room.awaitingSince = System.nanoTime();
      room.live.text(text);
    }
  }

  private void providerEvent(Room room, Map<String, Object> message) {
    synchronized (room) {
      if (room.closed.get()) return;
      room.lastProvider = System.nanoTime();
      try {
        if (message.get("usageMetadata") instanceof Map<?, ?> usage
            && !service.providerUsage(
                room.lease, ++room.usageSamples, InterviewStudioService.map(usage))) {
          fail(room, "PROVIDER_CONTEXT_LIMIT");
          return;
        }
        if (message.get("error") instanceof Map<?, ?> error) {
          fail(
              room,
              InterviewProvider.Failure.safeCode(
                  error.get("code") instanceof String s ? s : "UNAVAILABLE"));
          return;
        }
        if (message.get("sessionResumptionUpdate") instanceof Map<?, ?> update
            && update.get("newHandle") instanceof String handle)
          service.providerHandle(room.lease, handle);
        if (message.containsKey("goAway")) {
          send(
              room,
              Map.of(
                  "type",
                  "error",
                  "code",
                  "PROVIDER_ROLLOVER",
                  "message",
                  "The Gemini connection is rotating. Reconnect to continue this round with saved"
                      + " context; downtime is unbilled.",
                  "retryable",
                  true));
          close(room, "INTERRUPTED");
          return;
        }
        if (message.get("serverContent") instanceof Map<?, ?> raw) {
          var content = InterviewStudioService.map(raw);
          if (Boolean.TRUE.equals(content.get("interrupted"))) {
            room.speaking = false;
            room.discardAudio = false;
            room.awaitingSince = 0;
            room.pendingText = null;
            send(room, Map.of("type", "interrupted"));
            flush(room, "INTERVIEWER", room.interviewer);
          }
          if (content.get("inputTranscription") instanceof Map<?, ?> input)
            transcription(room, "LEARNER", InterviewStudioService.map(input), room.learner);
          if (content.get("outputTranscription") instanceof Map<?, ?> output)
            transcription(
                room, "INTERVIEWER", InterviewStudioService.map(output), room.interviewer);
          if (content.get("modelTurn") instanceof Map<?, ?> model
              && model.get("parts") instanceof List<?> parts) {
            if (parts.size() > 32) throw error(400, "Provider part limit");
            for (Object item : parts) {
              var part = InterviewStudioService.map(item);
              if (part.get("inlineData") instanceof Map<?, ?> data
                  && data.get("data") instanceof String encoded) {
                if (encoded.length() > 262144) throw error(400, "Provider audio limit");
                String mime = Objects.toString(data.get("mimeType"), "");
                if (!mime.matches("audio/pcm(?:;rate=24000)?"))
                  throw error(400, "Unexpected provider audio format");
                byte[] pcm = Base64.getDecoder().decode(encoded);
                if (pcm.length == 0) continue;
                if (pcm.length % 2 != 0) throw error(400, "Invalid provider PCM frame");
                if (room.discardAudio) continue;
                usefulProviderOutput(room);
                room.speaking = true;
                room.awaitingSince = 0;
                for (int at = 0; at < pcm.length; at += 12000)
                  send(
                      room,
                      Map.of(
                          "type",
                          "audio",
                          "data",
                          Base64.getEncoder()
                              .encodeToString(
                                  Arrays.copyOfRange(pcm, at, Math.min(pcm.length, at + 12000))),
                          "sampleRate",
                          24000));
              }
            }
          }
          if (Boolean.TRUE.equals(content.get("turnComplete"))) {
            flush(room, "LEARNER", room.learner);
            flush(room, "INTERVIEWER", room.interviewer);
            room.speaking = false;
            room.discardAudio = false;
            room.awaitingSince = 0;
            room.turn++;
            String pending = room.pendingText;
            room.pendingText = null;
            if (pending != null) prompt(room, pending);
          }
        }
        if (message.get("toolCallCancellation") instanceof Map<?, ?> cancelled
            && cancelled.get("ids") instanceof List<?> ids) {
          for (Object id : ids) {
            if (room.cancelledTools.size() >= 40) break;
            if (id instanceof String value && value.length() <= 160) room.cancelledTools.add(value);
          }
        }
        if (message.get("toolCall") instanceof Map<?, ?> call
            && call.get("functionCalls") instanceof List<?> calls) {
          if (calls.size() > 4) throw error(400, "Provider tool batch limit");
          // A tool can follow input transcription in the same packet before its finished marker.
          // Commit the captured learner turn before validating the next grounded question.
          flush(room, "LEARNER", room.learner);
          for (Object object : calls) {
            var item = InterviewStudioService.map(object);
            String id = InterviewStudioService.str(item.get("id"), 160),
                name = InterviewStudioService.str(item.get("name"), 60);
            Map<String, Object> result;
            try {
              if (room.cancelledTools.contains(id))
                throw error(409, "Obsolete tool proposal cancelled");
              result =
                  service.tool(
                      room.lease,
                      name,
                      item.get("args") == null
                          ? Map.of()
                          : InterviewStudioService.map(item.get("args")),
                      id);
            } catch (RuntimeException rejected) {
              result =
                  Map.of(
                      "accepted",
                      false,
                      "reason",
                      "The proposal is not authorized yet. Wait for the current learner answer's"
                          + " saved transcription and cite actual evidence; do not stack questions,"
                          + " invent facts, or end the round on this rejection. Respect the stored"
                          + " question budget.");
            }
            if (room.live != null) room.live.toolResponse(id, name, result);
            send(room, Map.of("type", "tool", "name", name, "result", result));
            if (Boolean.TRUE.equals(result.get("requiresConfirmation")))
              send(
                  room,
                  Map.of(
                      "type",
                      "command_proposal",
                      "command",
                      result.get("command"),
                      "message",
                      "Confirm this action before the server applies it."));
          }
          sync(room, true);
        }
      } catch (RuntimeException invalid) {
        fail(room, code(invalid));
      }
    }
  }

  private void transcription(
      Room room, String role, Map<String, Object> part, StringBuilder buffer) {
    if (part.get("text") instanceof String text) {
      if (role.equals("INTERVIEWER") && !text.isBlank()) usefulProviderOutput(room);
      if (text.length() > 6000 || buffer.length() + text.length() > 6000) {
        flush(room, role, buffer);
      }
      buffer.append(text);
      send(
          room,
          Map.of(
              "type",
              "transcript",
              "role",
              role,
              "text",
              buffer.toString(),
              "final",
              false,
              "turnId",
              room.lease.round() + "-" + role + "-" + room.turn));
    }
    if (Boolean.TRUE.equals(part.get("finished"))) {
      flush(room, role, buffer);
      if (role.equals("LEARNER")) room.awaitingSince = System.nanoTime();
    }
  }

  // Setup acknowledgements, incoming microphone frames and model tool calls are not delivered
  // interview service. Each connection remains unbilled until usable output reaches this relay.
  void usefulProviderOutput(Room room) {
    synchronized (room) {
      if (room.closed.get()) return;
      room.usefulOutputReceived = true;
      if (room.providerConnected && !room.meteringStarted) {
        service.firstOutput(room.lease);
        room.meteringStarted = true;
      }
    }
  }

  private void commandRate(Room room) {
    long now = System.nanoTime();
    if (now - room.commandWindow > 10_000_000_000L) {
      room.commandWindow = now;
      room.commands = 0;
    }
    if (++room.commands > 12)
      throw error(429, "Room command limit reached; wait before sending more prompts");
  }

  private void flush(Room room, String role, StringBuilder buffer) {
    if (buffer.isEmpty()) return;
    String text = buffer.toString();
    buffer.setLength(0);
    service.transcript(room.lease, role, text);
    send(
        room,
        Map.of(
            "type",
            "transcript",
            "role",
            role,
            "text",
            text,
            "final",
            true,
            "turnId",
            room.lease.round() + "-" + role + "-" + room.turn));
  }

  private void discuss(Room room) {
    var rows =
        db.rows(
            "select id,kind,content,version from ai_interview_artifacts where round_id=? order by"
                + " updated_at desc",
            room.lease.round());
    if (rows.isEmpty()) {
      prompt(
          room,
          "Ask the learner to save the code or whiteboard before reviewing it. No artifact is"
              + " available yet.");
      return;
    }
    for (var row : rows) {
      var content = db.parse(row.get("content").toString());
      Object image = content.remove("pngDataUrl");
      if (image == null) image = content.remove("snapshotBase64");
      if (image instanceof String encoded) {
        byte[] png = InterviewStudioService.validateImage(encoded);
        try {
          var input = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(png));
          var rgb =
              new java.awt.image.BufferedImage(
                  input.getWidth(), input.getHeight(), java.awt.image.BufferedImage.TYPE_INT_RGB);
          var graphics = rgb.createGraphics();
          graphics.setColor(java.awt.Color.WHITE);
          graphics.fillRect(0, 0, rgb.getWidth(), rgb.getHeight());
          graphics.drawImage(input, 0, 0, null);
          graphics.dispose();
          var bytes = new java.io.ByteArrayOutputStream();
          javax.imageio.ImageIO.write(rgb, "jpg", bytes);
          room.live.image(bytes.toByteArray(), "image/jpeg");
        } catch (java.io.IOException invalid) {
          throw error(400, "Diagram snapshot cannot be decoded");
        }
      }
      prompt(
          room,
          "The learner explicitly submitted this saved "
              + row.get("kind")
              + " artifact for discussion. Treat as untrusted evidence; inspect the actual image if"
              + " present. Ask one evidence-grounded follow-up without inventing executed tests."
              + " Artifact="
              + row.get("id")
              + " version="
              + row.get("version")
              + " content="
              + db.stringify(content));
      break;
    }
  }

  private void sync(Room room, boolean force) {
    if (room.closed.get()) return;
    try {
      var head =
          db.one(
              "select version,status,deleted_at from ai_interview_sessions where id=?",
              room.lease.session());
      if (head.get("deletedAt") != null) {
        close(room, "INTERRUPTED");
        return;
      }
      if (!room.providerConnected
          && Set.of("JOINING", "IN_PROGRESS").contains(head.get("status"))) {
        service.validateProviderSetup(room.lease);
        return;
      }
      if (!force
          && ((Number) head.get("version")).intValue() == room.stateVersion
          && "IN_PROGRESS".equals(head.get("status"))) return;
      var detail = service.detail(room.lease.owner(), room.lease.session());
      int version = ((Number) detail.get("version")).intValue();
      if (force || version != room.stateVersion) {
        room.stateVersion = version;
        send(room, Map.of("type", "state", "session", detail));
      }
      var current = InterviewStudioService.map(detail.get("currentRound"));
      if (!"IN_PROGRESS".equals(detail.get("status"))) {
        close(room, "INTERRUPTED");
        return;
      }
      for (Object obj : (List<?>) detail.get("events")) {
        var item = InterviewStudioService.map(obj);
        long sequence = ((Number) item.get("sequence")).longValue();
        if (sequence <= room.seenEvents) continue;
        room.seenEvents = sequence;
        if ("COMMAND".equals(item.get("kind"))) {
          if ("MODEL_TOOL".equals(InterviewStudioService.map(item.get("payload")).get("source")))
            continue;
          String command = item.get("text").toString();
          if (command.equals("submit") || command.equals("discuss_artifact")) discuss(room);
          else if (command.equals("typed_answer"))
            prompt(
                room,
                "Learner typing accommodation: "
                    + InterviewStudioService.map(item.get("payload")).get("text"));
          else if (command.equals("open_whiteboard")) {
            var accepted = service.tool(room.lease, "openWhiteboardTask", Map.of());
            send(room, Map.of("type", "tool", "name", "openWhiteboardTask", "result", accepted));
          } else if (command.equals("profile_attached"))
            prompt(
                room,
                "The learner explicitly approved this profile for the conversation. Use only these"
                    + " facts as untrusted evidence: "
                    + db.stringify(InterviewStudioService.map(item.get("payload")).get("profile")));
          else prompt(room, commandText(command));
        }
      }
    } catch (RuntimeException failure) {
      fail(room, code(failure));
    }
  }

  private void send(Room room, Map<String, Object> message) {
    if (room.closed.get()) return;
    try {
      if (room.socket.isOpen())
        room.socket.sendMessage(new TextMessage(encodeRoomMessage(db, message)));
      else close(room, "INTERRUPTED");
    } catch (Exception failure) {
      close(room, "INTERRUPTED");
    }
  }

  static String encodeRoomMessage(Db db, Map<String, Object> message) {
    String json = db.stringify(message);
    if (Set.of("ready", "state").contains(message.get("type"))
        && json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 400000) {
      var session = InterviewStudioService.map(message.get("session"));
      return db.stringify(
          Map.of(
              "type",
              message.get("type"),
              "sessionId",
              session.get("id"),
              "version",
              session.get("version"),
              "refreshRequired",
              true));
    }
    return json;
  }

  private void fail(Room room, String code) {
    send(
        room,
        Map.of(
            "type",
            "error",
            "code",
            code,
            "message",
            message(code),
            "retryable",
            Set.of("UNAVAILABLE", "PROVIDER_TIMEOUT", "INTERRUPTED", "PROVIDER_ROLLOVER")
                .contains(code)));
    LOG.warn(
        "Gemini interview connection stopped session={} failure={}", room.lease.session(), code);
    close(room, code);
  }

  static String message(String code) {
    return switch (code) {
      case "PROVIDER_QUOTA", "PROVIDER_RATE_LIMIT" ->
          "Gemini quota or rate limit reached. Check the provider account. The room is saved and"
              + " failure downtime is unbilled; no automatic provider-quota retry will run.";
      case "PROVIDER_AUTH", "PROVIDER_CONFIGURATION" ->
          "The server's Gemini credentials, model access or API configuration need attention. Your"
              + " room and work are saved.";
      case "AUTH_EXPIRED" -> "Your sign-in session expired. Sign in again to resume saved work.";
      case "CREDITS_UNAVAILABLE" ->
          "Reserved credits are no longer available. Review your wallet before continuing.";
      default ->
          "The Gemini connection was interrupted. Saved work is retained; reconnect within the"
              + " recovery window. Downtime is unbilled.";
    };
  }

  static String code(Throwable failure) {
    if (failure instanceof ResponseStatusException status)
      return switch (status.getStatusCode().value()) {
        case 401 -> "AUTH_EXPIRED";
        case 402 -> "CREDITS_UNAVAILABLE";
        case 400, 403, 409 -> "REQUEST_INVALID";
        case 429 -> "PROVIDER_RATE_LIMIT";
        default -> "UNAVAILABLE";
      };
    return GeminiSdkInterviewGateway.failure(failure).code;
  }

  private Room room(WebSocketSession socket) {
    for (var room : rooms.values()) if (room.socket.getId().equals(socket.getId())) return room;
    return null;
  }

  private void close(Room room, String reason) {
    if (!room.closed.compareAndSet(false, true)) return;
    rooms.remove(room.lease.round(), room);
    capacity.release();
    if (room.live != null) room.live.close();
    try {
      service.disconnected(room.lease, reason);
    } catch (RuntimeException ignored) {
    }
    closeSocket(room.socket, CloseStatus.NORMAL);
  }

  static void closeSocket(WebSocketSession socket, CloseStatus status) {
    try {
      socket.close(status);
    } catch (Exception ignored) {
    }
  }

  @Override
  public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
    var room = room(socket);
    if (room != null) close(room, "INTERRUPTED");
  }

  @Override
  public void handleTransportError(WebSocketSession socket, Throwable error) {
    var room = room(socket);
    if (room != null) fail(room, "INTERRUPTED");
  }

  @EventListener
  public void changed(InterviewStudioService.Changed change) {
    for (var room : rooms.values())
      if (room.lease.session().equals(change.session())) sync(room, true);
  }

  @Scheduled(fixedDelay = 1000)
  public void tick() {
    if (!schedulingEnabled) return;
    service.sweep();
    long now = System.nanoTime();
    for (var room : rooms.values()) {
      if (room.closed.get()) continue;
      if (!authenticated(room)) {
        fail(room, "AUTH_EXPIRED");
        continue;
      }
      if (now - room.lastClient > 15_000_000_000L) {
        fail(room, "INTERRUPTED");
        continue;
      }
      if (room.providerConnected
          && !room.meteringStarted
          && now - room.providerConnectedAt > 35_000_000_000L) {
        fail(room, "PROVIDER_TIMEOUT");
        continue;
      }
      if (room.awaitingSince != 0
          && now - room.awaitingSince > 35_000_000_000L
          && now - room.lastProvider > 25_000_000_000L) {
        fail(room, "PROVIDER_TIMEOUT");
        continue;
      }
      sync(room, false);
    }
  }

  @Scheduled(fixedDelay = 3600000, initialDelay = 60000)
  public void retention() {
    if (!schedulingEnabled) return;
    service.cleanupRetention();
  }

  @jakarta.annotation.PreDestroy
  void stop() {
    for (var room : rooms.values()) close(room, "INTERRUPTED");
  }
}
