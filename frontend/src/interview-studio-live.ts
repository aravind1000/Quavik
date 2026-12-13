import type { LiveSession, LiveTicket } from "./interview-studio-types";

export interface LiveCaption {
  role: "LEARNER" | "INTERVIEWER";
  text: string;
  final: boolean;
  turnId: string;
}
export interface LiveProposal {
  command: "end" | "pause" | "submit" | "complete_round";
  message: string;
}
export interface StudioLiveHandlers {
  onSession: (session: LiveSession) => void;
  onRefresh: (version: number) => void;
  onReady: () => void;
  onAudio: (data: string) => void;
  onCaption: (caption: LiveCaption) => void;
  onInterrupted: () => void;
  onProposal: (proposal: LiveProposal) => void;
  onTool: (name: string, result: unknown) => void;
  onError: (code: string, message: string, retryable: boolean) => void;
  onClose: (retryable: boolean) => void;
}
export function studioSocketUrl(
  ticket: LiveTicket,
  origin = window.location.origin,
): string {
  const base = new URL(origin),
    url = new URL(ticket.url, base);
  if (
    url.origin !== base.origin ||
    url.pathname !== "/api/interview-studio/live" ||
    url.hash ||
    url.username ||
    url.password ||
    [...url.searchParams.keys()].length !== 1 ||
    !/^[A-Za-z0-9_-]{20,256}$/.test(url.searchParams.get("ticket") ?? "") ||
    url.searchParams.get("ticket") !== ticket.ticket ||
    !Number.isFinite(Date.parse(ticket.expiresAt)) ||
    Date.parse(ticket.expiresAt) <= Date.now()
  )
    throw new Error(
      "The server did not return a valid same-origin live ticket.",
    );
  if (
    base.protocol !== "https:" &&
    !(
      base.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)
    )
  )
    throw new Error("Live audio requires HTTPS or loopback development.");
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
function sessionValue(value: unknown, id: string): value is LiveSession {
  return (
    object(value) &&
    value.id === id &&
    Number.isInteger(value.version) &&
    typeof value.status === "string" &&
    Array.isArray(value.rounds) &&
    Array.isArray(value.artifacts) &&
    Array.isArray(value.events)
  );
}
/** No token is persisted, logged, reused, or forwarded to a different origin. */
export class StudioLiveConnection {
  private socket?: WebSocket;
  private sequence = 0;
  private heartbeat?: number;
  private intentional = false;
  private ready = false;
  private retryAllowed = true;
  constructor(
    private sessionId: string,
    private handlers: StudioLiveHandlers,
  ) {}
  connect(ticket: LiveTicket) {
    if (this.socket) throw new Error("A live connection already exists.");
    this.intentional = false;
    this.sequence = 0;
    this.ready = false;
    this.retryAllowed = true;
    const socket = new WebSocket(studioSocketUrl(ticket));
    this.socket = socket;
    socket.onopen = () => {
      this.heartbeat = window.setInterval(
        () => this.send({ type: "heartbeat" }),
        5000,
      );
    };
    socket.onmessage = (event) => {
      if (
        this.intentional ||
        typeof event.data !== "string" ||
        event.data.length > 524288
      )
        return;
      let message: unknown;
      try {
        message = JSON.parse(event.data);
      } catch {
        this.handlers.onError(
          "INVALID_RELAY_MESSAGE",
          "The live connection returned invalid data. No result was applied.",
          false,
        );
        this.close();
        return;
      }
      if (!object(message)) return;
      if (
        (message.type === "state" || message.type === "ready") &&
        message.refreshRequired === true &&
        message.sessionId === this.sessionId &&
        Number.isSafeInteger(message.version) &&
        Number(message.version) >= 0
      ) {
        // A large private snapshot is fetched through the owned REST endpoint;
        // this marker must never be applied as a partially populated session.
        if (message.type === "ready") {
          this.ready = true;
          this.handlers.onReady();
        }
        this.handlers.onRefresh(Number(message.version));
      } else if (
        (message.type === "state" || message.type === "ready") &&
        sessionValue(message.session, this.sessionId)
      ) {
        this.handlers.onSession(message.session);
        if (message.type === "ready") {
          this.ready = true;
          this.handlers.onReady();
        }
      } else if (
        message.type === "audio" &&
        typeof message.data === "string" &&
        message.data.length <= 128000 &&
        message.sampleRate === 24000
      ) {
        if (this.ready) this.handlers.onAudio(message.data);
      } else if (
        message.type === "transcript" &&
        ["LEARNER", "INTERVIEWER"].includes(String(message.role)) &&
        typeof message.text === "string" &&
        message.text.length <= 8000 &&
        typeof message.turnId === "string" &&
        message.turnId.length <= 200 &&
        typeof message.final === "boolean"
      ) {
        this.handlers.onCaption(message as unknown as LiveCaption);
      } else if (message.type === "interrupted") this.handlers.onInterrupted();
      else if (
        message.type === "command_proposal" &&
        ["end", "pause", "submit", "complete_round"].includes(
          String(message.command),
        )
      )
        this.handlers.onProposal({
          command: message.command as LiveProposal["command"],
          message:
            typeof message.message === "string"
              ? message.message.slice(0, 600)
              : "Review this proposed interview action.",
        });
      else if (message.type === "tool" && typeof message.name === "string")
        this.handlers.onTool(message.name, message.result ?? message.task);
      else if (message.type === "error") {
        if (message.retryable !== true) this.retryAllowed = false;
        this.handlers.onError(
          typeof message.code === "string" ? message.code : "LIVE_UNAVAILABLE",
          typeof message.message === "string"
            ? message.message.slice(0, 1000)
            : "Live interview audio is unavailable.",
          message.retryable === true,
        );
      }
    };
    socket.onerror = () => {
      if (!this.intentional)
        this.handlers.onError(
          "CONNECTION_ERROR",
          "The live connection failed. Your server-saved workspace is retained.",
          true,
        );
    };
    socket.onclose = () => {
      this.ready = false;
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = undefined;
      if (!this.intentional) this.handlers.onClose(this.retryAllowed);
    };
  }
  private send(value: Record<string, unknown>) {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || this.intentional)
      return false;
    if (socket.bufferedAmount > 65536) {
      this.handlers.onError(
        "AUDIO_BACKPRESSURE",
        "The connection cannot keep up with live audio. Capture stopped rather than queuing old microphone audio.",
        true,
      );
      this.close();
      this.handlers.onClose(true);
      return false;
    }
    socket.send(JSON.stringify({ ...value, sequence: ++this.sequence }));
    return true;
  }
  audio(data: string) {
    const bytes =
      typeof data === "string"
        ? (data.length * 3) / 4 -
          (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0)
        : 0;
    if (
      !this.ready ||
      typeof data !== "string" ||
      data.length > 8536 ||
      data.length % 4 !== 0 ||
      bytes < 2 ||
      bytes > 6400 ||
      bytes % 2 !== 0 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(data)
    )
      return false;
    return this.send({ type: "audio", data });
  }
  command(
    name:
      | "repeat"
      | "thinking_time"
      | "clarify"
      | "interrupt"
      | "open_whiteboard"
      | "discuss_artifact",
  ) {
    return this.ready && this.send({ type: "command", name });
  }
  text(text: string) {
    return (
      this.ready &&
      text.trim().length > 0 &&
      text.length <= 6000 &&
      this.send({ type: "text", text })
    );
  }
  audioEnd() {
    return this.ready && this.send({ type: "audio_end" });
  }
  close() {
    this.intentional = true;
    this.ready = false;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    const socket = this.socket;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      )
        socket.close(1000, "Client left live audio");
    }
    this.socket = undefined;
  }
}
