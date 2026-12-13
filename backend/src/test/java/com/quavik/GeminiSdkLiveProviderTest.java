package com.quavik;

import static org.junit.jupiter.api.Assertions.*;

import com.google.genai.errors.ApiException;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;

class GeminiSdkLiveProviderTest {
  @Test
  void failedSdkSendReportsOnlySafeClassifiedError() {
    var events = new ArrayList<Map<String, Object>>();
    GeminiSdkLiveProvider.observeSend(
        CompletableFuture.failedFuture(
            new ApiException(429, "RESOURCE_EXHAUSTED", "PRIVATE_UPSTREAM_BODY")),
        events::add,
        () -> false);
    assertEquals(List.of(Map.of("error", Map.of("code", "PROVIDER_QUOTA"))), events);
    assertFalse(events.toString().contains("PRIVATE_UPSTREAM_BODY"));
  }

  @Test
  void delayedSdkSendTimeoutIsObservedButClosedConnectionCannotEmitStaleFailure() {
    var events = new ArrayList<Map<String, Object>>();
    var closed = new AtomicBoolean();
    var operation = new CompletableFuture<Void>();
    GeminiSdkLiveProvider.observeSend(operation, events::add, closed::get);
    assertTrue(events.isEmpty());
    operation.completeExceptionally(new TimeoutException("PRIVATE_TIMEOUT_DETAIL"));
    assertEquals(List.of(Map.of("error", Map.of("code", "PROVIDER_TIMEOUT"))), events);
    var stale = new CompletableFuture<Void>();
    GeminiSdkLiveProvider.observeSend(stale, events::add, closed::get);
    closed.set(true);
    stale.completeExceptionally(
        new ApiException(401, "UNAUTHENTICATED", "PRIVATE_CREDENTIAL_DETAIL"));
    assertEquals(1, events.size());
  }

  @Test
  void successfulSdkSendDoesNotFabricateAnErrorOrProviderReply() {
    var events = new ArrayList<Map<String, Object>>();
    GeminiSdkLiveProvider.observeSend(
        CompletableFuture.completedFuture(null), events::add, () -> false);
    assertTrue(events.isEmpty());
  }
}
