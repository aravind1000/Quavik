package com.quavik;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import tools.jackson.databind.json.JsonMapper;

class InterviewStudioRelayProtocolTest {
  Db db = new Db(new JdbcTemplate(), JsonMapper.builder().build());

  @Test
  void largePrivateSnapshotUsesOwnedRefreshSignalRatherThanOverfillingAudioSocket() {
    var full =
        Map.<String, Object>of(
            "id",
            "private-session",
            "version",
            7,
            "artifacts",
            java.util.List.of(Map.of("content", Map.of("pngDataUrl", "x".repeat(500000)))));
    var result =
        db.parse(
            InterviewStudioLiveRelay.encodeRoomMessage(
                db, Map.of("type", "ready", "session", full)));
    assertEquals("ready", result.get("type"));
    assertEquals("private-session", result.get("sessionId"));
    assertEquals(7, result.get("version"));
    assertEquals(true, result.get("refreshRequired"));
    assertFalse(result.containsKey("session"));
    assertEquals(
        500000,
        ((Map<?, ?>)
                ((Map<?, ?>) ((java.util.List<?>) full.get("artifacts")).getFirst()).get("content"))
            .get("pngDataUrl")
            .toString()
            .length());
  }

  @Test
  void normalRoomUpdateRetainsItsCompleteAuthoritativePayload() {
    var message =
        Map.<String, Object>of(
            "type",
            "state",
            "session",
            Map.of("id", "private-session", "version", 2, "artifacts", java.util.List.of()));
    assertEquals(db.stringify(message), InterviewStudioLiveRelay.encodeRoomMessage(db, message));
  }

  @Test
  void savedRoundContinuesWithoutDependingOnAnOptionalProviderResumptionHandle() {
    var lease =
        new InterviewStudioService.Lease(
            "owner", "session", "round", "token", Map.of("continuingRound", true), null);
    String prompt = InterviewStudioLiveRelay.initialPrompt(lease);
    assertTrue(prompt.contains("Continue from the last saved question"));
    assertFalse(prompt.contains("Begin the AI-practice introduction"));
  }

  @Test
  void newRoundIntroducesItselfDespiteTranscriptContextFromAPreviousRound() {
    var lease =
        new InterviewStudioService.Lease(
            "owner",
            "session",
            "new-round",
            "token",
            Map.of(
                "continuingRound",
                false,
                "recentEvents",
                List.of(Map.of("textContent", "earlier round answer"))),
            null);
    assertTrue(
        InterviewStudioLiveRelay.initialPrompt(lease)
            .contains("Begin the AI-practice introduction"));
  }

  @Test
  void incomingAndBlankCaptionsNeverStartBillingButFirstUsableOutputStartsOnce() throws Exception {
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(db, service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.isOpen()).thenReturn(true);
    var lease =
        new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null);
    var room = new InterviewStudioLiveRelay.Room(socket, lease);
    room.providerConnected = true;
    providerEvent(relay, room, Map.of("setupComplete", Map.of()));
    providerEvent(
        relay,
        room,
        Map.of("serverContent", Map.of("inputTranscription", Map.of("text", "learner only"))));
    providerEvent(
        relay, room, Map.of("serverContent", Map.of("outputTranscription", Map.of("text", "  "))));
    verify(service, never()).firstOutput(any());
    providerEvent(
        relay,
        room,
        Map.of(
            "serverContent",
            Map.of("outputTranscription", Map.of("text", "Welcome to this practice interview."))));
    providerEvent(relay, room, pcm(new byte[] {0, 0, 1, 0}));
    verify(service, times(1)).firstOutput(lease);
  }

  @Test
  void emptyAndMalformedProviderAudioCannotAuthorizeUsage() throws Exception {
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(db, service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.isOpen()).thenReturn(true);
    var room =
        new InterviewStudioLiveRelay.Room(
            socket,
            new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null));
    room.providerConnected = true;
    providerEvent(relay, room, pcm(new byte[0]));
    verify(service, never()).firstOutput(any());
    providerEvent(relay, room, pcm(new byte[] {1}));
    verify(service, never()).firstOutput(any());
    assertTrue(room.closed.get(), "Malformed PCM must close the provider connection");
  }

  @Test
  void heartbeatWhileProviderHasNotReturnedDoesNotInvokeActiveMeterOrSendAnError()
      throws Exception {
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(db, service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.getId()).thenReturn("joining-socket");
    when(socket.isOpen()).thenReturn(true);
    var lease =
        new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null);
    var room = new InterviewStudioLiveRelay.Room(socket, lease);
    room.providerConnectedAt = System.nanoTime() - java.util.concurrent.TimeUnit.SECONDS.toNanos(6);
    registerAuthenticatedRoom(relay, room);
    relay.handleTextMessage(socket, new TextMessage("{\"type\":\"heartbeat\",\"sequence\":1}"));
    verify(service).joiningHeartbeat(lease);
    verify(service, never()).heartbeat(any());
    verify(socket, never()).sendMessage(any());
    assertFalse(room.closed.get());
  }

  @Test
  void audioEndIsAnActiveAuthenticatedSdkSignalAndDoesNotStartBilling() throws Exception {
    var queried = mock(Db.class);
    when(queried.parse(anyString())).thenAnswer(i -> db.parse(i.getArgument(0)));
    when(queried.stringify(any())).thenAnswer(i -> db.stringify(i.getArgument(0)));
    when(queried.one(anyString(), eq("round")))
        .thenReturn(Map.of("status", "IN_PROGRESS", "leaseToken", "token"));
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(queried, service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.getId()).thenReturn("audio-end-socket");
    when(socket.isOpen()).thenReturn(true);
    var room =
        new InterviewStudioLiveRelay.Room(
            socket,
            new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null));
    room.live = mock(GeminiLiveProvider.Connection.class);
    room.providerConnected = true;
    registerAuthenticatedRoom(relay, room);
    relay.handleTextMessage(socket, new TextMessage("{\"type\":\"audio_end\",\"sequence\":1}"));
    verify(room.live).audioEnd();
    verify(service, never()).firstOutput(any());
    relay.handleTextMessage(
        socket, new TextMessage("{\"type\":\"audio_end\",\"sequence\":2,\"activeSeconds\":99}"));
    verify(room.live, times(1)).audioEnd();
    assertFalse(room.meteringStarted);
  }

  @Test
  void modelOriginatedCommandIsNotPromptedBackButAnExplicitLearnerCommandIsSentOnce()
      throws Exception {
    var queried = mock(Db.class);
    when(queried.stringify(any())).thenAnswer(i -> db.stringify(i.getArgument(0)));
    when(queried.one(anyString(), eq("session")))
        .thenReturn(Map.of("version", 1, "status", "IN_PROGRESS"));
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(queried, service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.isOpen()).thenReturn(true);
    var room =
        new InterviewStudioLiveRelay.Room(
            socket,
            new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null));
    room.live = mock(GeminiLiveProvider.Connection.class);
    room.providerConnected = true;
    var spoken =
        Map.<String, Object>of(
            "kind",
            "COMMAND",
            "sequence",
            1,
            "text",
            "repeat",
            "payload",
            Map.of("source", "MODEL_TOOL"));
    when(service.detail("owner", "session"))
        .thenReturn(
            Map.of(
                "version",
                1,
                "status",
                "IN_PROGRESS",
                "currentRound",
                Map.of(),
                "events",
                List.of(spoken)));
    sync(relay, room);
    providerEvent(relay, room, Map.of("serverContent", Map.of("turnComplete", true)));
    verify(room.live, never()).text(anyString());
    var explicit =
        Map.<String, Object>of(
            "kind", "COMMAND", "sequence", 2, "text", "thinking_time", "payload", Map.of());
    when(service.detail("owner", "session"))
        .thenReturn(
            Map.of(
                "version",
                2,
                "status",
                "IN_PROGRESS",
                "currentRound",
                Map.of(),
                "events",
                List.of(spoken, explicit)));
    sync(relay, room);
    verify(room.live, times(1)).text(contains("requests thinking time"));
    sync(relay, room);
    verify(room.live, times(1)).text(anyString());
  }

  @SuppressWarnings("unchecked")
  private static void registerAuthenticatedRoom(
      InterviewStudioLiveRelay relay, InterviewStudioLiveRelay.Room room) throws Exception {
    room.authValid = true;
    room.lastAuthCheck = System.nanoTime();
    var rooms = InterviewStudioLiveRelay.class.getDeclaredField("rooms");
    rooms.setAccessible(true);
    ((Map<String, InterviewStudioLiveRelay.Room>) rooms.get(relay)).put(room.lease.round(), room);
  }

  private static void sync(InterviewStudioLiveRelay relay, InterviewStudioLiveRelay.Room room)
      throws Exception {
    var method =
        InterviewStudioLiveRelay.class.getDeclaredMethod(
            "sync", InterviewStudioLiveRelay.Room.class, boolean.class);
    method.setAccessible(true);
    method.invoke(relay, room, true);
  }

  @Test
  void schedulerSyncKeepsPendingProviderAliveButStillClosesPausedRoom() throws Exception {
    var queried = mock(Db.class);
    when(queried.stringify(any())).thenAnswer(i -> db.stringify(i.getArgument(0)));
    when(queried.one(anyString(), eq("session")))
        .thenReturn(Map.of("version", 1, "status", "JOINING"));
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(queried, service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.isOpen()).thenReturn(true);
    var lease =
        new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null);
    var room = new InterviewStudioLiveRelay.Room(socket, lease);
    room.live = mock(GeminiLiveProvider.Connection.class);
    room.providerConnectedAt = System.nanoTime() - java.util.concurrent.TimeUnit.SECONDS.toNanos(6);
    registerAuthenticatedRoom(relay, room);
    var scheduling = InterviewStudioLiveRelay.class.getDeclaredField("schedulingEnabled");
    scheduling.setAccessible(true);
    scheduling.setBoolean(relay, true);
    relay.tick();
    verify(service).validateProviderSetup(lease);
    verify(service, never()).detail(anyString(), anyString());
    verify(service, never()).firstOutput(any());
    verify(socket, never()).close(any());
    assertFalse(room.closed.get());
    when(queried.one(anyString(), eq("session")))
        .thenReturn(Map.of("version", 2, "status", "PAUSED"));
    when(service.detail("owner", "session"))
        .thenReturn(
            Map.of(
                "version", 2, "status", "PAUSED", "currentRound", Map.of(), "events", List.of()));
    room.lastAuthCheck = System.nanoTime();
    relay.tick();
    assertTrue(room.closed.get());
    verify(service).disconnected(lease, "INTERRUPTED");
  }

  @Test
  void schedulerSyncCannotKeepExpiredOrRevokedSetupAlive() throws Exception {
    for (String reason : List.of("PROVIDER_TIMEOUT", "CREDITS_UNAVAILABLE")) {
      var queried = mock(Db.class);
      when(queried.stringify(any())).thenAnswer(i -> db.stringify(i.getArgument(0)));
      when(queried.one(anyString(), eq("session")))
          .thenReturn(Map.of("version", 1, "status", "JOINING"));
      var service = mock(InterviewStudioService.class);
      var relay = new InterviewStudioLiveRelay(queried, service, null, null, null);
      var socket = mock(WebSocketSession.class);
      when(socket.isOpen()).thenReturn(true);
      var lease =
          new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null);
      var room = new InterviewStudioLiveRelay.Room(socket, lease);
      if (reason.equals("PROVIDER_TIMEOUT"))
        doThrow(new InterviewProvider.Failure(reason)).when(service).validateProviderSetup(lease);
      else
        doThrow(Db.error(402, "Synthetic revoked reservation"))
            .when(service)
            .validateProviderSetup(lease);
      sync(relay, room);
      assertTrue(room.closed.get());
      verify(service).disconnected(lease, reason);
      verify(service, never()).firstOutput(any());
    }
  }

  private static Map<String, Object> pcm(byte[] bytes) {
    return Map.of(
        "serverContent",
        Map.of(
            "modelTurn",
            Map.of(
                "parts",
                List.of(
                    Map.of(
                        "inlineData",
                        Map.of(
                            "mimeType",
                            "audio/pcm;rate=24000",
                            "data",
                            Base64.getEncoder().encodeToString(bytes)))))));
  }

  @Test
  void samePacketLearnerTranscriptionIsCommittedBeforeTheGroundedTool() throws Exception {
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(activeDb(), service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.isOpen()).thenReturn(true);
    var lease =
        new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null);
    var room = new InterviewStudioLiveRelay.Room(socket, lease);
    room.live = mock(GeminiLiveProvider.Connection.class);
    var args =
        Map.<String, Object>of(
            "question",
            "What changes in queue capacity?",
            "questionKind",
            "FOLLOW_UP",
            "groundedIn",
            "ANSWER",
            "evidenceQuote",
            "bounded queue");
    when(service.tool(lease, "askQuestion", args, "ask-1")).thenReturn(Map.of("accepted", true));
    when(service.detail("owner", "session"))
        .thenReturn(
            Map.of(
                "version",
                1,
                "status",
                "IN_PROGRESS",
                "currentRound",
                Map.of(),
                "events",
                List.of()));
    providerEvent(
        relay,
        room,
        Map.of(
            "serverContent",
            Map.of(
                "inputTranscription",
                Map.of("text", "I used a bounded queue and measured its capacity.")),
            "toolCall",
            Map.of(
                "functionCalls",
                List.of(Map.of("id", "ask-1", "name", "askQuestion", "args", args)))));
    var order = inOrder(service);
    order
        .verify(service)
        .transcript(lease, "LEARNER", "I used a bounded queue and measured its capacity.");
    order.verify(service).tool(lease, "askQuestion", args, "ask-1");
    verify(room.live).toolResponse("ask-1", "askQuestion", Map.of("accepted", true));
  }

  @Test
  void toolBeforeAnyFinalAnswerIsRejectedWithoutClosingAndCanRetryAfterTranscript()
      throws Exception {
    var service = mock(InterviewStudioService.class);
    var relay = new InterviewStudioLiveRelay(activeDb(), service, null, null, null);
    var socket = mock(WebSocketSession.class);
    when(socket.isOpen()).thenReturn(true);
    var lease =
        new InterviewStudioService.Lease("owner", "session", "round", "token", Map.of(), null);
    var room = new InterviewStudioLiveRelay.Room(socket, lease);
    room.live = mock(GeminiLiveProvider.Connection.class);
    var args =
        Map.<String, Object>of(
            "question", "What queue tradeoff did you choose?", "questionKind", "MAIN");
    when(service.tool(lease, "askQuestion", args, "late-answer"))
        .thenThrow(Db.error(409, "Wait for saved transcript"))
        .thenReturn(Map.of("accepted", true));
    when(service.detail("owner", "session"))
        .thenReturn(
            Map.of(
                "version",
                1,
                "status",
                "IN_PROGRESS",
                "currentRound",
                Map.of(),
                "events",
                List.of()));
    var tool =
        Map.<String, Object>of(
            "toolCall",
            Map.of(
                "functionCalls",
                List.of(Map.of("id", "late-answer", "name", "askQuestion", "args", args))));
    providerEvent(relay, room, tool);
    assertFalse(room.closed.get());
    providerEvent(
        relay,
        room,
        Map.of(
            "serverContent",
            Map.of(
                "inputTranscription",
                Map.of(
                    "text",
                    "I retained a bounded queue for overload control.",
                    "finished",
                    true))));
    providerEvent(relay, room, tool);
    assertFalse(room.closed.get());
    verify(room.live).toolResponse("late-answer", "askQuestion", Map.of("accepted", true));
    verify(service, times(2)).tool(lease, "askQuestion", args, "late-answer");
  }

  private Db activeDb() {
    var queried = mock(Db.class);
    when(queried.stringify(any())).thenAnswer(i -> db.stringify(i.getArgument(0)));
    when(queried.one(anyString(), eq("session")))
        .thenReturn(Map.of("version", 1, "status", "IN_PROGRESS"));
    return queried;
  }

  private static void providerEvent(
      InterviewStudioLiveRelay relay,
      InterviewStudioLiveRelay.Room room,
      Map<String, Object> message)
      throws Exception {
    var method =
        InterviewStudioLiveRelay.class.getDeclaredMethod(
            "providerEvent", InterviewStudioLiveRelay.Room.class, Map.class);
    method.setAccessible(true);
    method.invoke(relay, room, message);
  }
}
