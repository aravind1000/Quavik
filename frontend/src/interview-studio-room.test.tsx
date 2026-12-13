import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { StrictMode, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { SessionContext } from "./ui";
import { StudioDeviceCheck } from "./interview-studio-devices";
import { StudioSessionRoom } from "./interview-studio-room";
import { StudioCandidateTile } from "./interview-studio-entry";
import type { LiveSession } from "./interview-studio-types";
import type { StudioLiveHandlers } from "./interview-studio-live";
import type { StudioAudioHandlers } from "./interview-studio-audio";
vi.mock("./api", () => ({
  api: vi.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public status: number,
    ) {
      super(message);
    }
  },
}));
const audioState = vi.hoisted(() => ({
  engines: [] as {
    startMicrophone: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    handlers: StudioAudioHandlers;
  }[],
  denied: false,
  speakerGate: null as Promise<void> | null,
}));
vi.mock("./interview-studio-audio", () => ({
  StudioAudio: class {
    startMicrophone = vi.fn(async () => {
      if (audioState.denied)
        throw new Error(
          "Microphone permission was denied. Choose typing accommodation.",
        );
    });
    activateMicrophone = vi.fn(async () => {});
    enableSpeaker = vi.fn(async () => {
      if (audioState.speakerGate) await audioState.speakerGate;
    });
    testSpeaker = vi.fn(async () => {});
    close = vi.fn();
    interrupt = vi.fn();
    setMuted = vi.fn();
    play = vi.fn();
    constructor(public handlers: StudioAudioHandlers = {}) {
      audioState.engines.push(this);
    }
  },
}));
const relay = vi.hoisted(() => ({
  handlers: null as StudioLiveHandlers | null,
  close: vi.fn(),
  text: vi.fn(() => true),
  command: vi.fn(() => true),
  connect: vi.fn(),
  audio: vi.fn(),
}));
vi.mock("./interview-studio-live", () => ({
  StudioLiveConnection: class {
    constructor(_id: string, handlers: StudioLiveHandlers) {
      relay.handlers = handlers;
    }
    close = relay.close;
    text = relay.text;
    command = relay.command;
    connect = relay.connect;
    audio = relay.audio;
    audioEnd = vi.fn(() => true);
  },
}));
vi.mock("./interviewer-webgl", () => ({
  createInterviewerScene: () => ({
    refresh: vi.fn(),
    dispose: vi.fn(),
    theme: vi.fn(),
  }),
}));
vi.mock("./code-workbench", () => ({
  CodeWorkbench: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
  }) => (
    <div>
      Private code editor
      <textarea
        aria-label={ariaLabel}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  ),
}));
vi.mock("./interview-whiteboard", () => ({
  InterviewWhiteboard: () => <div>Private whiteboard</div>,
}));
const request = vi.mocked(api),
  clients: QueryClient[] = [];
const user = {
  id: "room-owner",
  email: "room@example.test",
  displayName: "Learner",
  timezone: "UTC",
  role: "LEARNER",
};
const makeSession = (): LiveSession => ({
  id: "room-1",
  title: "Original practice",
  status: "READY",
  version: 0,
  setup: {
    category: "TECH",
    company: "Generic",
    role: "Backend",
    blueprintId: "original",
    experience: "2 years",
    difficulty: "INTERMEDIATE",
    targetSkills: [],
    codingLanguage: "java",
    durationMinutes: 15,
    journeyMode: "FULL",
    selectedRound: 0,
    language: "en",
    mode: "SIMULATION",
    profileId: null,
    jobDescription: "",
  },
  blueprint: {
    id: "original",
    version: 1,
    title: "Practice",
    category: "TECH",
    level: "INTERMEDIATE",
    summary: "Original",
    generic: true,
    sourceLabel: "Original",
    sourceUrl: null,
    sourceCheckedAt: null,
    rounds: [],
  },
  currentRoundIndex: 0,
  rounds: [],
  currentRound: {
    id: "round-1",
    position: 1,
    title: "Introduction",
    status: "READY",
    activeSeconds: 0,
    maxSeconds: 300,
    taskKind: "TEXT",
    currentQuestion: "Introduce your background",
    task: null,
    rubric: [],
    outcome: null,
    evaluation: null,
    practiceOverride: false,
  },
  artifacts: [],
  events: [],
  provider: { configured: true, reason: "" },
  creditQuote: {
    requiredSeconds: 300,
    availableSeconds: 900,
    shortfallSeconds: 0,
    canReserve: true,
    canJoin: true,
    heldForRoundSeconds: 0,
    secondsPerCredit: 60,
  },
  createdAt: "2026-11-14T00:00:00Z",
  updatedAt: "2026-11-14T00:00:00Z",
});
function mount(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionContext.Provider value={{ user }}>
          {children}
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function Room({ initial = makeSession() }: { initial?: LiveSession } = {}) {
  const [session, setSession] = useState(initial);
  return (
    <StudioSessionRoom
      session={session}
      onSession={setSession}
      onLeave={vi.fn()}
      onReport={vi.fn()}
    />
  );
}

function mediaStream() {
  const video = Object.assign(new EventTarget(), {
      kind: "video",
      readyState: "live",
      enabled: true,
      muted: false,
      stop: vi.fn(),
    }),
    audio = Object.assign(new EventTarget(), {
      kind: "audio",
      readyState: "live",
      enabled: true,
      muted: false,
      stop: vi.fn(),
    });
  return {
    getTracks: () => [video, audio],
    getVideoTracks: () => [video],
    getAudioTracks: () => [audio],
  } as unknown as MediaStream;
}
let server: LiveSession;
beforeEach(() => {
  audioState.engines.length = 0;
  audioState.denied = false;
  audioState.speakerGate = null;
  relay.handlers = null;
  relay.close.mockReset();
  relay.audio.mockClear();
  relay.connect.mockClear();
  relay.text.mockClear();
  relay.command.mockClear();
  request.mockReset();
  sessionStorage.clear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  server = makeSession();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      enumerateDevices: vi.fn(async () => [
        { kind: "audioinput", deviceId: "mic", label: "Local microphone" },
      ]),
      getUserMedia: vi.fn(async () => mediaStream()),
    },
  });
  request.mockImplementation(async (path, method = "GET", body) => {
    if (path === "/interview-studio/credits")
      return {
        availableSeconds: 900,
        heldSeconds: 0,
        availableCredits: 15,
        heldCredits: 0,
        emailVerified: true,
        canClaimWelcome: false,
        policy: { welcomeCredits: 15 },
        notice: "",
      };
    if (path.endsWith("/actions")) {
      const action = body as { action: string; data?: Record<string, unknown> };
      server = {
        ...server,
        version: server.version + 1,
        status:
          action.action === "join"
            ? "JOINING"
            : ["pause", "media_lost"].includes(action.action)
              ? "PAUSED"
              : "READY",
        setup: {
          ...server.setup,
          ...(action.action === "ready"
            ? { typingAccommodation: action.data?.typingAccommodation === true }
            : {}),
        },
      };
      return server;
    }
    if (path.endsWith("/live-ticket"))
      return {
        ticket: "A".repeat(40),
        url: "/api/interview-studio/live?ticket=" + "A".repeat(40),
        expiresAt: new Date(Date.now() + 30000).toISOString(),
        inputSampleRate: 16000,
        outputSampleRate: 24000,
      };
    if (path.includes("/events?")) return { items: [], lastSequence: 0 };
    if (method === "GET") return server;
    throw new Error(path);
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function enterTyping() {
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Join interview" }),
    ).toBeEnabled(),
  );
}
async function joinActiveRoom() {
  mount(<Room />);
  await enterTyping();
  fireEvent.click(screen.getByRole("button", { name: "Join interview" }));
  await waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());
  await act(async () => {
    server = { ...server, status: "IN_PROGRESS", version: server.version + 1 };
    relay.handlers?.onSession(server);
    relay.handlers?.onReady();
  });
  return audioState.engines.at(-1)!;
}
describe("explicit device and live-room lifecycle", () => {
  it("acknowledges queued follow-up controls without claiming an AI response or free thinking time", async () => {
    await joinActiveRoom();
    fireEvent.click(screen.getByText("More controls", { selector: "summary" }));
    fireEvent.click(screen.getByRole("button", { name: "Thinking time" }));
    expect(relay.command).toHaveBeenCalledWith("thinking_time");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Use Pause interview to pause active-time billing",
    );
    fireEvent.click(screen.getByRole("button", { name: "Repeat question" }));
    expect(relay.command).toHaveBeenCalledWith("repeat");
    expect(screen.getByRole("status")).toHaveTextContent("Repeat request sent");
  });
  it("does not submit a financial Join if a required device is lost while readiness is being saved", async () => {
    const media = mediaStream();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue(media);
    const delegate = request.getMockImplementation()!;
    let complete!: (value: LiveSession) => void;
    request.mockImplementation(async (path, method = "GET", body) =>
      path.endsWith("/actions") && (body as any)?.action === "ready"
        ? new Promise((resolve) => {
            complete = resolve;
          })
        : delegate(path, method, body),
    );
    mount(<Room />);
    await enterTyping();
    fireEvent.click(screen.getByRole("button", { name: "Join interview" }));
    await waitFor(() => expect(complete).toBeDefined());
    const camera = media.getVideoTracks()[0];
    Object.defineProperty(camera, "readyState", {
      value: "ended",
      configurable: true,
    });
    await act(async () => {
      camera.dispatchEvent(new Event("ended"));
      complete({ ...server, version: 1, status: "READY" });
    });
    expect(
      request.mock.calls.some(([, , body]) => (body as any)?.action === "join"),
    ).toBe(false);
    expect(relay.connect).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Join interview" }),
    ).toBeDisabled();
  });
  it("keeps completed-round review and the next-round control reachable without another paid join", async () => {
    server = {
      ...makeSession(),
      status: "ROUND_COMPLETE",
      currentRound: {
        ...makeSession().currentRound!,
        status: "ROUND_COMPLETE",
        outcome: "ADVANCE",
        evaluation: { summary: "Saved advisory evidence" },
      },
    };
    mount(<Room initial={server} />);
    expect(
      screen.getByRole("button", { name: "Continue to next round" }),
    ).toBeVisible();
    expect(screen.getByText("Saved advisory evidence")).toBeVisible();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(relay.connect).not.toHaveBeenCalled();
  });
  it("requests combined permissions once under development effect replay and closes both tracks on leave", async () => {
    const media = mediaStream();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue(media);
    const view = mount(
      <StrictMode>
        <Room />
      </StrictMode>,
    );
    await enterTyping();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    expect(request.mock.calls.some(([path]) => path.endsWith("/actions"))).toBe(
      false,
    );
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const track of media.getTracks())
      expect(track.stop).toHaveBeenCalledOnce();
  });
  it("stops camera loss during a pending Join again after the server commits, without attaching or sending PCM", async () => {
    const media = mediaStream();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValue(media);
    const delegate = request.getMockImplementation()!;
    let finish!: (session: LiveSession) => void;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path.endsWith("/actions") && (body as any)?.action === "join")
        return new Promise((resolve) => {
          finish = resolve;
        });
      return delegate(path, method, body);
    });
    mount(<Room />);
    await enterTyping();
    fireEvent.click(screen.getByRole("button", { name: "Join interview" }));
    await waitFor(() => expect(finish).toBeDefined());
    const engine = audioState.engines.at(-1)!;
    const camera = media.getVideoTracks()[0];
    Object.defineProperty(camera, "readyState", {
      value: "ended",
      configurable: true,
    });
    await act(async () => {
      camera.dispatchEvent(new Event("ended"));
    });
    expect(relay.connect).not.toHaveBeenCalled();
    await act(async () => {
      server = { ...server, status: "JOINING", version: server.version + 1 };
      finish(server);
    });
    await waitFor(() =>
      expect(
        request.mock.calls.some(
          ([, , body]) => (body as any)?.action === "media_lost",
        ),
      ).toBe(true),
    );
    expect(server.status).toBe("PAUSED");
    expect(relay.connect).not.toHaveBeenCalled();
    expect(
      request.mock.calls.some(([path]) => path.endsWith("/live-ticket")),
    ).toBe(false);
    engine.handlers.onFrame?.("AAAA");
    expect(relay.audio).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Join interview" }),
    ).toBeDisabled();
  });
  it("requires fresh devices and a new readiness declaration to resume a paused round", async () => {
    await joinActiveRoom();
    fireEvent.click(screen.getByRole("button", { name: "Pause interview" }));
    await waitFor(() => expect(server.status).toBe("PAUSED"));
    expect(
      await screen.findByRole("button", { name: "Join interview" }),
    ).toBeDisabled();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry camera & microphone" }),
      ).toBeEnabled(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Retry camera & microphone" }),
    );
    await enterTyping();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Join interview" }));
    await waitFor(() =>
      expect(
        request.mock.calls.some(
          ([, , body]) => (body as any)?.action === "resume",
        ),
      ).toBe(true),
    );
    const resume = request.mock.calls.find(
      ([, , body]) => (body as any)?.action === "resume",
    )![2] as any;
    expect(resume.data).toEqual({
      authorizedMaxSeconds: 300,
      deviceCheck: { version: 1, cameraReady: true, microphoneReady: true },
    });
  });
  it("shows one prejoin with required local preview, quote and a single financial Join action", async () => {
    const view = mount(<Room />);
    await enterTyping();
    const panel = screen.getByRole("region", { name: "Interview prejoin" });
    expect(within(panel).getByText(/Maximum for this round:/)).toBeVisible();
    expect(
      screen.getAllByRole("button", { name: "Join interview" }),
    ).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Continue to lobby" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /typing accommodation instead/ }),
    ).not.toBeInTheDocument();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: expect.any(Object),
        video: expect.any(Object),
      }),
    );
    expect(relay.connect).not.toHaveBeenCalled();
    expect(view.container.querySelector(".is-stage-visual")).not.toBeVisible();
    expect(request.mock.calls.some(([path]) => path.endsWith("/actions"))).toBe(
      false,
    );
  });

  it.each(["RECOVERABLE_ERROR", "COMPLETED", "ABANDONED", "ROUND_COMPLETE"])(
    "offers a new-round retry for %s without resuming a released hold or losing prior saved work",
    async (status) => {
      const original = {
        ...makeSession(),
        status,
        creditQuote: {
          requiredSeconds: 300,
          availableSeconds: 900,
          shortfallSeconds: 0,
          canReserve: true,
          canJoin: false,
          heldForRoundSeconds: 0,
          secondsPerCredit: 60,
        },
        artifacts: [
          {
            id: "old-code",
            roundId: "round-1",
            kind: "CODE" as const,
            version: 1,
            content: {
              language: "java" as const,
              code: "class RetainedAttempt {}",
            },
          },
        ],
      };
      server = original;
      const delegate = request.getMockImplementation()!;
      request.mockImplementation(async (path, method = "GET", body) => {
        if (
          path.endsWith("/actions") &&
          (body as { action?: string })?.action === "retry_round"
        ) {
          const newRound = {
            ...server.currentRound!,
            id: "round-retry",
            status: "READY",
            taskKind: "INTRO" as const,
            activeSeconds: 0,
          };
          server = {
            ...server,
            status: "READY",
            version: server.version + 1,
            currentRound: newRound,
            rounds: [original.currentRound!, newRound],
            creditQuote: { ...original.creditQuote, canJoin: true },
          };
          return server;
        }
        return delegate(path, method, body);
      });
      mount(<Room initial={original} />);
      expect(
        screen.getAllByRole("button", { name: "Retry this round" }),
      ).toHaveLength(1);
      expect(
        screen.queryByRole("region", { name: "Camera and microphone check" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Resume live interview" }),
      ).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", {
          name: /^(Review saved workspace|Open workspace)$/,
        }),
      );
      fireEvent.click(screen.getByRole("tab", { name: "Code notebook" }));
      expect(
        await screen.findByRole("textbox", {
          name: "Live interview source code",
        }),
      ).toHaveValue("class RetainedAttempt {}");
      expect(audioState.engines).toHaveLength(0);
      fireEvent.click(screen.getByRole("button", { name: "Retry this round" }));
      await waitFor(() => expect(server.currentRound?.id).toBe("round-retry"));
      expect(server.artifacts).toEqual(original.artifacts);
      expect(
        sessionStorage.getItem(
          `workspace-draft:${user.id}:studio-task:room-1:round-1`,
        ),
      ).toContain("class RetainedAttempt {}");
      const actions = request.mock.calls.filter(
        ([, method]) => method === "POST",
      );
      expect(actions).toHaveLength(1);
      expect(actions[0][2]).toEqual(
        expect.objectContaining({ action: "retry_round", version: 0 }),
      );
      expect(actions[0][2]).not.toEqual(
        expect.objectContaining({ action: "complete_round" }),
      );
      expect(relay.connect).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Join interview" }),
        ).toBeEnabled(),
      );
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    },
  );
  it("claims eligible welcome credits only on the single Join action and reuses the checked stream", async () => {
    server = {
      ...makeSession(),
      creditQuote: {
        requiredSeconds: 300,
        availableSeconds: 0,
        shortfallSeconds: 300,
        canReserve: false,
        canJoin: false,
        heldForRoundSeconds: 0,
        secondsPerCredit: 60,
      },
    };
    let claimed = false;
    const delegate = request.getMockImplementation()!;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/interview-studio/credits/sync") {
        claimed = true;
        server = {
          ...server,
          creditQuote: {
            ...server.creditQuote!,
            availableSeconds: 900,
            shortfallSeconds: 0,
            canJoin: true,
            canReserve: true,
          },
        };
      }
      if (
        path === "/interview-studio/credits" ||
        path === "/interview-studio/credits/sync"
      )
        return {
          availableSeconds: claimed ? 900 : 0,
          heldSeconds: 0,
          availableCredits: claimed ? 15 : 0,
          heldCredits: 0,
          emailVerified: true,
          canClaimWelcome: !claimed,
          policy: { welcomeCredits: 15 },
          notice: "",
        };
      return delegate(path, method, body);
    });
    mount(<Room initial={server} />);
    const join = await screen.findByRole("button", {
      name: "Join & use free credits",
    });
    await waitFor(() => expect(join).toBeEnabled());
    expect(
      request.mock.calls.some(
        ([path]) => path.endsWith("/actions") || path.endsWith("/sync"),
      ),
    ).toBe(false);
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    fireEvent.click(join);
    await waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/credits/sync",
      "POST",
      {},
    );
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    const actions = request.mock.calls
      .filter(([path]) => path.endsWith("/actions"))
      .map(([, , body]) => (body as any).action);
    expect(actions).toEqual(["ready", "join"]);
  });

  it("provides media-free workspace review before device checks and preserves its draft when returning to conversation", async () => {
    const view = mount(<Room />);
    expect(
      screen.getByRole("region", { name: "Camera and microphone check" }),
    ).toBeVisible();
    expect(
      view.container.querySelector(".is-interviewer-tile"),
    ).not.toBeVisible();
    fireEvent.click(
      screen.getByRole("button", {
        name: /^(Review saved workspace|Open workspace)$/,
      }),
    );
    expect(
      screen.queryByRole("region", { name: "Camera and microphone check" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Prepare to join" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: "Code notebook" }));
    const source = await screen.findByRole("textbox", {
      name: "Live interview source code",
    });
    fireEvent.change(source, {
      target: { value: "class PrivateReviewDraft {}" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Return to conversation" }),
    );
    expect(source).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open workspace" }));
    expect(source).toBeVisible();
    expect(source).toHaveValue("class PrivateReviewDraft {}");
    expect(audioState.engines).toHaveLength(0);
    expect(relay.connect).not.toHaveBeenCalled();
    expect(request.mock.calls.some(([path]) => path.endsWith("/actions"))).toBe(
      false,
    );
  });
  it("renders the shared candidate stream without requesting or owning a second camera capture", async () => {
    const stream = mediaStream();
    const view = mount(<StudioCandidateTile stream={stream} />);
    expect(
      (screen.getByLabelText("Your private camera") as HTMLVideoElement)
        .srcObject,
    ).toBe(stream);
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    view.unmount();
    for (const track of stream.getTracks())
      expect(track.stop).not.toHaveBeenCalled();
  });

  it.each([
    { action: "pause", label: "Pause interview", status: "PAUSED" },
    {
      action: "complete_round",
      label: "Submit saved round",
      status: "EVALUATING",
    },
    { action: "end", label: "End interview", status: "ABANDONED" },
  ])(
    "turns audio off immediately but keeps the socket until the $action request is accepted",
    async ({ action, label, status }) => {
      const engine = await joinActiveRoom();
      let resolve!: (value: LiveSession) => void,
        accepted = false;
      const closeBeforeAccepted: boolean[] = [];
      relay.close.mockImplementation(() => {
        closeBeforeAccepted.push(!accepted);
      });
      const original = request.getMockImplementation()!;
      request.mockImplementation(async (path, method = "GET", body) => {
        if (
          path.endsWith("/actions") &&
          (body as { action?: string })?.action === action
        )
          return new Promise<LiveSession>((done) => {
            resolve = done;
          });
        return original(path, method, body);
      });
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(engine.close).toHaveBeenCalled();
      expect(relay.close).not.toHaveBeenCalled();
      engine.handlers.onFrame?.(btoa("ab"));
      expect(relay.audio).not.toHaveBeenCalled();
      const posted = request.mock.calls.find(
        ([, , body]) =>
          (body as { action?: string } | undefined)?.action === action,
      )!;
      if (action !== "pause")
        expect(posted[2]).toEqual(
          expect.objectContaining({ data: { confirmed: true } }),
        );
      await act(async () => {
        accepted = true;
        server = { ...server, status, version: server.version + 1 };
        resolve(server);
      });
      expect(relay.close).toHaveBeenCalled();
      expect(closeBeforeAccepted.every((value) => value === false)).toBe(true);
    },
  );
  it("closes transport after the two-second grace for an unknown pause and does not automatically repeat the request", async () => {
    const engine = await joinActiveRoom();
    let reject!: (failure: Error) => void;
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (
        path.endsWith("/actions") &&
        (body as { action?: string })?.action === "pause"
      )
        return new Promise<LiveSession>((_done, fail) => {
          reject = fail;
        });
      return original(path, method, body);
    });
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Pause interview" }));
    expect(engine.close).toHaveBeenCalled();
    expect(relay.close).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1999);
    });
    expect(relay.close).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(relay.close).toHaveBeenCalledOnce();
    await act(async () => reject(new ApiError("Pause response unknown", 0)));
    expect(
      screen.getByRole("button", { name: "Retry same session action" }),
    ).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    const calls = request.mock.calls.filter(
      ([, , body]) =>
        (body as { action?: string } | undefined)?.action === "pause",
    );
    expect(calls).toHaveLength(1);
    const pending = JSON.parse(
      sessionStorage.getItem(
        `workspace-draft:${user.id}:studio-action:room-1`,
      )!,
    );
    expect(pending).toEqual(calls[0][2]);
  });
  it("recovers a definitive stale pause once from the owned active round using the same UUID", async () => {
    await joinActiveRoom();
    const original = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (
        path.endsWith("/actions") &&
        (body as { action?: string })?.action === "pause" &&
        ++attempts === 1
      ) {
        server = {
          ...server,
          status: "RECONNECTING",
          version: server.version + 1,
        };
        throw new ApiError("Interview changed", 409);
      }
      return original(path, method, body);
    });
    fireEvent.click(screen.getByRole("button", { name: "Pause interview" }));
    await waitFor(() => expect(attempts).toBe(2));
    expect(
      screen.getByRole("button", { name: "Join interview" }),
    ).toBeVisible();
    const calls = request.mock.calls
      .filter(
        ([, , body]) =>
          (body as { action?: string } | undefined)?.action === "pause",
      )
      .map(
        ([, , body]) => body as { version: number; clientRequestId: string },
      );
    expect(calls[1].version).toBe(calls[0].version + 1);
    expect(calls[1].clientRequestId).toBe(calls[0].clientRequestId);
    expect(relay.close).toHaveBeenCalled();
  });
  it("synchronously locks repeated Join clicks while the audio context is preparing", async () => {
    mount(<Room />);
    await enterTyping();
    let resolve!: () => void;
    audioState.speakerGate = new Promise((done) => {
      resolve = done;
    });
    const join = screen.getByRole("button", { name: "Join interview" });
    act(() => {
      fireEvent.click(join);
      fireEvent.click(join);
    });
    expect(audioState.engines).toHaveLength(1);
    expect(join).toBeDisabled();
    expect(
      request.mock.calls.some(
        ([, , body]) =>
          (body as { action?: string } | undefined)?.action === "join",
      ),
    ).toBe(false);
    await act(async () => resolve());
    await waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());
    expect(
      request.mock.calls.filter(
        ([, , body]) =>
          (body as { action?: string } | undefined)?.action === "join",
      ),
    ).toHaveLength(1);
  });
  it("disconnects all media and requests server pause immediately after a fatal microphone processor failure", async () => {
    mount(<Room />);
    await enterTyping();
    fireEvent.click(screen.getByRole("button", { name: "Join interview" }));
    await waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());
    await act(async () => {
      server = {
        ...server,
        status: "IN_PROGRESS",
        version: server.version + 1,
      };
      relay.handlers?.onSession(server);
      relay.handlers?.onReady();
    });
    const engine = audioState.engines.at(-1)!;
    relay.close.mockClear();
    await act(async () =>
      engine.handlers.onCaptureFailure?.("Microphone processor failed"),
    );
    expect(relay.close).toHaveBeenCalled();
    expect(engine.close).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        request.mock.calls.some(
          ([, , body]) =>
            (body as { action?: string } | undefined)?.action === "media_lost",
        ),
      ).toBe(true),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Microphone processor failed",
    );
    expect(
      screen.getByRole("button", { name: "Join interview" }),
    ).toBeVisible();
  });
  it("coalesces large-state refresh markers and retains the current question until a full owned GET succeeds", async () => {
    mount(<Room />);
    await enterTyping();
    fireEvent.click(screen.getByRole("button", { name: "Join interview" }));
    await waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());
    let resolve!: (value: LiveSession) => void;
    let getCount = 0;
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/interview-studio/sessions/room-1" && method === "GET") {
        getCount++;
        return new Promise((done) => {
          resolve = done;
        });
      }
      return original(path, method, body);
    });
    await act(async () => {
      relay.handlers?.onRefresh(3);
      relay.handlers?.onRefresh(4);
      relay.handlers?.onRefresh(5);
    });
    expect(getCount).toBe(1);
    expect(
      screen.getByRole("heading", { name: "Original practice" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open workspace" }));
    const workspace = within(
      screen.getByRole("region", { name: "Interview task workspace" }),
    );
    expect(workspace.getByText("Introduce your background")).toBeVisible();
    await act(async () =>
      resolve({
        ...server,
        version: 5,
        currentRound: {
          ...server.currentRound!,
          currentQuestion: "The complete refreshed question",
        },
        artifacts: [
          {
            id: "image",
            roundId: "round-1",
            kind: "WHITEBOARD",
            version: 1,
            content: { explanation: "Saved detailed diagram context" },
          },
        ],
        events: [
          {
            id: "event",
            sequence: 1,
            kind: "TRANSCRIPT_FINAL",
            role: "LEARNER",
            text: "Server-saved answer",
            payload: {},
            createdAt: "2026-11-14T00:00:00Z",
          },
        ],
      }),
    );
    await workspace.findByText("The complete refreshed question");
    expect(getCount).toBe(1);
    expect(screen.getByText("Server-saved answer")).toBeInTheDocument();
  });
  it("renders device readiness from its owner without capturing devices or offering a typing-only bypass", () => {
    const stream = mediaStream();
    mount(
      <StudioDeviceCheck
        stream={stream}
        selection={{
          mode: "VOICE",
          cameraEnabled: true,
          cameraId: "",
          microphoneId: "",
        }}
        onSelection={vi.fn()}
        checking={false}
        processingReady
        level={0.3}
        error=""
        onRetry={vi.fn()}
        onCancel={vi.fn()}
        onSpeakerTest={vi.fn()}
      />,
    );
    expect(screen.getByText("Camera ready")).toBeVisible();
    expect(screen.getByText("Microphone ready")).toBeVisible();
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
    expect(screen.queryByText(/typing accommodation/)).not.toBeInTheDocument();
  });

  it("never retries denied permissions automatically and requires an explicit device retry before Join", async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
      new DOMException("denied", "NotAllowedError"),
    );
    mount(<Room />);
    await screen.findByText(/permission was denied/);
    expect(
      screen.getByRole("button", { name: "Join interview" }),
    ).toBeDisabled();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
    expect(relay.connect).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry camera & microphone" }),
    );
    await enterTyping();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.some(([path]) => path.endsWith("/actions"))).toBe(
      false,
    );
  });

  it("stops both devices if permission resolves after leaving prejoin", async () => {
    let release!: (stream: MediaStream) => void;
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
    const view = mount(<Room />);
    await waitFor(() =>
      expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce(),
    );
    view.unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const stream = mediaStream();
    await act(async () => {
      release(stream);
    });
    for (const track of stream.getTracks())
      expect(track.stop).toHaveBeenCalledOnce();
    expect(relay.connect).not.toHaveBeenCalled();
  });

  it("does not reserve credits on ready, explicitly authorizes the current round before joining, and closes media on pause", async () => {
    mount(<Room />);
    await enterTyping();
    const actions = () =>
      request.mock.calls
        .filter(([path]) => path.endsWith("/actions"))
        .map(
          ([, , body]) =>
            body as { action: string; data: Record<string, unknown> },
        );
    expect(actions()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Join interview" }));
    await waitFor(() => expect(relay.connect).toHaveBeenCalledOnce());
    expect(actions().find((row) => row.action === "join")?.data).toEqual({
      authorizedMaxSeconds: 300,
      deviceCheck: { version: 1, cameraReady: true, microphoneReady: true },
    });
    expect(audioState.engines.at(-1)?.startMicrophone).toHaveBeenCalledOnce();
    expect(actions().find((row) => row.action === "ready")?.data).toEqual({
      deviceCheck: { version: 1, cameraReady: true, microphoneReady: true },
    });
    await act(async () => {
      server = {
        ...server,
        status: "IN_PROGRESS",
        version: server.version + 1,
      };
      relay.handlers?.onSession(server);
      relay.handlers?.onReady();
    });
    fireEvent.click(screen.getByRole("button", { name: "Pause interview" }));
    await waitFor(() =>
      expect(actions().some((row) => row.action === "pause")).toBe(true),
    );
    expect(relay.close).toHaveBeenCalled();
    expect(audioState.engines.at(-1)?.close).toHaveBeenCalled();
  });
  it("does not expose a typing-only answer bypass for a required-media interview", async () => {
    await joinActiveRoom();
    expect(
      screen.queryByRole("textbox", { name: "Typing accommodation answer" }),
    ).not.toBeInTheDocument();
    expect(relay.text).not.toHaveBeenCalled();
  });
});
