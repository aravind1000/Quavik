import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  StudioLiveConnection,
  studioSocketUrl,
  type StudioLiveHandlers,
} from "./interview-studio-live";
import type { LiveTicket } from "./interview-studio-types";
class Socket {
  static OPEN = 1;
  static CONNECTING = 0;
  readyState = 1;
  bufferedAmount = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    sockets.push(this);
  }
  message(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}
const sockets: Socket[] = [];
const ticket = (): LiveTicket => ({
  ticket: "A".repeat(40),
  expiresAt: new Date(Date.now() + 30000).toISOString(),
  url: "/api/interview-studio/live?ticket=" + "A".repeat(40),
  inputSampleRate: 16000,
  outputSampleRate: 24000,
});
const handlers = (): StudioLiveHandlers => ({
  onSession: vi.fn(),
  onRefresh: vi.fn(),
  onReady: vi.fn(),
  onAudio: vi.fn(),
  onCaption: vi.fn(),
  onInterrupted: vi.fn(),
  onProposal: vi.fn(),
  onTool: vi.fn(),
  onError: vi.fn(),
  onClose: vi.fn(),
});
beforeEach(() => {
  sockets.length = 0;
  vi.stubGlobal("WebSocket", Socket);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("private live relay protocol", () => {
  it("sends the audio-end cue only after an owned provider-ready frame", () => {
    const live = new StudioLiveConnection("owned", handlers());
    live.connect(ticket());
    expect(live.audioEnd()).toBe(false);
    sockets[0].message({
      type: "ready",
      sessionId: "owned",
      version: 1,
      refreshRequired: true,
    });
    expect(live.audioEnd()).toBe(true);
    expect(sockets[0].send).toHaveBeenCalledWith(
      JSON.stringify({ type: "audio_end", sequence: 1 }),
    );
    live.close();
    expect(live.audioEnd()).toBe(false);
  });
  it("refreshes oversized owned snapshots without passing metadata as a full session or discarding its saved arrays", () => {
    const callbacks = handlers(),
      live = new StudioLiveConnection("owned", callbacks);
    live.connect(ticket());
    const socket = sockets[0];
    const preserved = {
      id: "owned",
      version: 1,
      status: "IN_PROGRESS",
      rounds: [{ id: "round" }],
      artifacts: [
        {
          content: {
            pngDataUrl: "data:image/png;base64," + "A".repeat(300000),
          },
        },
      ],
      events: [{ id: "saved-transcript", text: "Preserved answer" }],
    };
    socket.message({ type: "state", session: preserved });
    socket.message({
      type: "ready",
      sessionId: "owned",
      version: 2,
      refreshRequired: true,
    });
    expect(callbacks.onReady).toHaveBeenCalledOnce();
    expect(callbacks.onRefresh).toHaveBeenCalledWith(2);
    expect(callbacks.onSession).toHaveBeenCalledOnce();
    expect(callbacks.onSession).toHaveBeenLastCalledWith(preserved);
    expect(live.audio(btoa("ab"))).toBe(true);
    for (const marker of [
      { sessionId: "other", version: 3, refreshRequired: true },
      { sessionId: "owned", version: -1, refreshRequired: true },
      { sessionId: "owned", version: 2.5, refreshRequired: true },
      { sessionId: "owned", version: 3, refreshRequired: false },
    ])
      socket.message({ type: "state", ...marker });
    expect(callbacks.onRefresh).toHaveBeenCalledOnce();
    expect(callbacks.onSession).toHaveBeenCalledOnce();
    live.close();
  });
  it("accepts only fresh same-origin single-use endpoint tickets", () => {
    expect(studioSocketUrl(ticket(), "https://quavik.example")).toMatch(
      /^wss:\/\/quavik.example\/api\/interview-studio\/live\?ticket=/,
    );
    for (const url of [
      "https://evil.example/api/interview-studio/live?ticket=" + "A".repeat(40),
      "/api/admin?ticket=" + "A".repeat(40),
      ticket().url + "&other=1",
      ticket().url + "#x",
    ]) {
      expect(() =>
        studioSocketUrl({ ...ticket(), url }, "https://quavik.example"),
      ).toThrow();
    }
    expect(() => studioSocketUrl(ticket(), "http://quavik.example")).toThrow();
    expect(() =>
      studioSocketUrl(
        { ...ticket(), expiresAt: new Date(Date.now() - 1).toISOString() },
        "https://quavik.example",
      ),
    ).toThrow();
  });
  it("sends no microphone frames before owned ready and enforces PCM byte limits and sequence", () => {
    const callbacks = handlers(),
      live = new StudioLiveConnection("owned", callbacks);
    live.connect(ticket());
    const socket = sockets[0];
    socket.onopen?.();
    expect(live.audio(btoa("ab"))).toBe(false);
    socket.message({
      type: "ready",
      session: {
        id: "other",
        version: 0,
        status: "IN_PROGRESS",
        rounds: [],
        artifacts: [],
        events: [],
      },
    });
    expect(callbacks.onReady).not.toHaveBeenCalled();
    socket.message({
      type: "ready",
      session: {
        id: "owned",
        version: 1,
        status: "IN_PROGRESS",
        rounds: [],
        artifacts: [],
        events: [],
      },
    });
    expect(callbacks.onReady).toHaveBeenCalledOnce();
    expect(live.audio(btoa("a".repeat(6402)))).toBe(false);
    expect(live.audio(btoa("abc"))).toBe(false);
    expect(live.audio(btoa("ab"))).toBe(true);
    expect(live.command("repeat")).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(socket.send.mock.calls.map(([json]) => JSON.parse(json))).toEqual([
      { type: "audio", data: btoa("ab"), sequence: 1 },
      { type: "command", name: "repeat", sequence: 2 },
      { type: "heartbeat", sequence: 3 },
    ]);
    live.close();
  });
  it("never converts a model proposal to a consequential client action", () => {
    const callbacks = handlers(),
      live = new StudioLiveConnection("owned", callbacks);
    live.connect(ticket());
    sockets[0].message({
      type: "command_proposal",
      command: "end",
      message: "End?",
    });
    expect(callbacks.onProposal).toHaveBeenCalledWith({
      command: "end",
      message: "End?",
    });
    expect(sockets[0].send).not.toHaveBeenCalled();
    sockets[0].message({
      type: "command_proposal",
      command: "grant_credits",
      message: "invalid",
    });
    expect(callbacks.onProposal).toHaveBeenCalledOnce();
    live.close();
  });
  it("retains fatal provider errors and cleans heartbeat/handlers without reconnect on intentional leave", () => {
    const callbacks = handlers(),
      live = new StudioLiveConnection("owned", callbacks);
    live.connect(ticket());
    const socket = sockets[0];
    socket.onopen?.();
    socket.message({
      type: "error",
      code: "PROVIDER_UNAVAILABLE",
      message: "No configured provider",
      retryable: false,
    });
    socket.onclose?.();
    expect(callbacks.onClose).toHaveBeenCalledWith(false);
    live.close();
    vi.advanceTimersByTime(20000);
    expect(socket.send).not.toHaveBeenCalled();
    expect(socket.onmessage).toBeNull();
    expect(socket.onclose).toBeNull();
  });
  it("drops backlogged microphone data instead of retaining old audio", () => {
    const callbacks = handlers(),
      live = new StudioLiveConnection("owned", callbacks);
    live.connect(ticket());
    sockets[0].message({
      type: "ready",
      session: {
        id: "owned",
        version: 1,
        status: "IN_PROGRESS",
        rounds: [],
        artifacts: [],
        events: [],
      },
    });
    sockets[0].bufferedAmount = 70000;
    expect(live.audio(btoa("ab"))).toBe(false);
    expect(callbacks.onError).toHaveBeenCalledWith(
      "AUDIO_BACKPRESSURE",
      expect.any(String),
      true,
    );
    expect(sockets[0].close).toHaveBeenCalledOnce();
    expect(sockets[0].send).not.toHaveBeenCalled();
  });
});
