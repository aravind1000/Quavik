import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { SessionContext } from "./ui";
import { StudioSetupPanel } from "./interview-studio-setup";
import { StudioEntryCredits } from "./interview-studio-entry";
import { useState } from "react";
import { StudioProfilePanel } from "./interview-studio-profile";
import { StudioTaskWorkspace } from "./interview-studio-task";
import { StudioCreditsPanel } from "./interview-studio-credits";
import { StudioReportContent } from "./interview-studio-report";
import { AdminInterviewStudioPage } from "./interview-studio-admin";
import type {
  LiveSession,
  StudioCatalogue,
  StudioProfile,
  StudioCreditWallet,
} from "./interview-studio-types";
import type { User } from "./types";
import type { ReactNode } from "react";
import type { WhiteboardValue } from "./interview-whiteboard-model";
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
vi.mock("./code-workbench", () => ({
  CodeWorkbench: ({
    value,
    onChange,
    ariaLabel,
    readOnly,
    onSave,
    saveDisabled,
    schema,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
    readOnly?: boolean;
    onSave?: () => void;
    saveDisabled?: boolean;
    schema?: string;
  }) => (
    <div>
      {schema && <pre aria-label="Synthetic SQL practice schema">{schema}</pre>}
      <textarea
        aria-label={ariaLabel}
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" disabled={saveDisabled} onClick={onSave}>
        Save code through workbench
      </button>
    </div>
  ),
}));
vi.mock("./interview-whiteboard", () => ({
  InterviewWhiteboard: ({
    value,
    onChange,
  }: {
    value: WhiteboardValue;
    onChange: (value: WhiteboardValue) => void;
  }) => (
    <div>
      Original whiteboard editor
      <button
        type="button"
        onClick={() =>
          onChange({
            ...value,
            objects: [
              ...value.objects,
              {
                id: "queue-label",
                type: "text",
                color: "ink",
                x: 20,
                y: 20,
                text: "Queue",
                fontSize: 24,
              },
            ],
          })
        }
      >
        Add test diagram shape
      </button>
    </div>
  ),
}));
const request = vi.mocked(api),
  clients: QueryClient[] = [];
const owner: User = {
  id: "studio-owner",
  email: "owner@example.test",
  displayName: "Learner",
  timezone: "UTC",
  role: "ADMIN",
};
const blueprint: StudioCatalogue["blueprints"][number] = {
  id: "backend-foundations",
  version: 2,
  title: "Original backend practice",
  category: "TECH",
  level: "INTERMEDIATE",
  summary: "A generic original path",
  generic: true,
  sourceLabel: "Original practice",
  sourceUrl: null,
  sourceCheckedAt: null,
  rounds: [1, 2, 3].map((position) => ({
    position,
    title: `Round ${position}`,
    taskKind: "TEXT",
    minutes: 5,
    threshold: 6,
    criteria: [
      {
        id: "reasoning",
        title: "Reasoning",
        description: "Explain tradeoffs",
        weight: 1,
        required: true,
        evidenceTypes: ["TRANSCRIPT"],
      },
    ],
  })),
};
const catalogue: StudioCatalogue = {
  blueprints: [blueprint],
  capabilities: {
    liveConfigured: false,
    reason: "Gemini is not configured",
    provider: "GEMINI",
    liveModel: "live",
    textModel: "text",
    language: ["en"],
    audioInputRate: 16000,
    audioOutputRate: 24000,
    maxAudioBytes: 6400,
    runner: {
      configured: false,
      languages: [],
      reason: "No trusted evaluator",
    },
  },
};
const session = (): LiveSession => ({
  id: "owned-session",
  title: "Practice",
  status: "READY",
  version: 0,
  setup: {
    category: "TECH",
    company: "Generic",
    role: "Backend",
    blueprintId: blueprint.id,
    experience: "1–3 years",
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
  blueprint,
  currentRoundIndex: 0,
  rounds: [],
  currentRound: {
    id: "round-1",
    position: 1,
    title: "Round one",
    status: "READY",
    activeSeconds: 0,
    maxSeconds: 300,
    taskKind: "TEXT",
    currentQuestion: "Tell me about your approach.",
    task: { kind: "TEXT", prompt: "Tell me about your approach." },
    rubric: [],
    outcome: null,
    evaluation: null,
    practiceOverride: false,
  },
  artifacts: [],
  events: [],
  provider: { configured: false, reason: "Not configured" },
  createdAt: "2026-11-14T00:00:00Z",
  updatedAt: "2026-11-14T00:00:00Z",
});
const profile = (): StudioProfile => ({
  id: "profile-1",
  version: 3,
  approved: true,
  sourceResumeId: null,
  summary: "Authored facts",
  targetRole: "Backend developer",
  yearsExperience: 2,
  skills: ["Java"],
  experience: [],
  projects: [],
  education: [],
  createdAt: "2026-11-14T00:00:00Z",
  updatedAt: "2026-11-14T00:00:00Z",
});
const wallet: StudioCreditWallet = {
  availableSeconds: -60,
  heldSeconds: 0,
  availableCredits: -1,
  heldCredits: 0,
  totalGrantedSeconds: 900,
  totalSpentSeconds: 960,
  secondsPerCredit: 60,
  emailVerified: true,
  canClaimWelcome: false,
  canClaimReward: false,
  policy: {
    welcomeCredits: 15,
    welcomeExpiryDays: 30,
    monthlyPlanCredits: 10,
    rewardCredits: 5,
    rewardMinActiveSeconds: 300,
    rewardExpiryDays: 30,
    version: 1,
  },
  lots: [],
  notice: "Server balance",
};
function mount(children: ReactNode, user: User = owner) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  clients.push(client);
  return {
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SessionContext.Provider value={{ user }}>
            {children}
          </SessionContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
    client,
  };
}
beforeEach(() => {
  request.mockReset();
  sessionStorage.clear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  request.mockImplementation(async (path) => {
    if (path === "/interview-studio/profiles") return { items: [] };
    if (path === "/interview-studio/resumes") return { items: [] };
    throw new Error("Unexpected endpoint " + path);
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("spoken studio setup and persistent evidence", () => {
  it("starts from the first published beginner blueprint without manually repairing the default difficulty", async () => {
    const beginner = {
      ...catalogue,
      blueprints: [{ ...blueprint, level: "BEGINNER" as const }],
    };
    request.mockImplementation(async (path, method = "GET") =>
      path === "/interview-studio/profiles"
        ? { items: [] }
        : path === "/interview-studio/sessions" && method === "POST"
          ? session()
          : Promise.reject(new Error(path)),
    );
    const onCreated = vi.fn();
    mount(
      <StudioSetupPanel
        ownerId={owner.id}
        catalogue={beginner}
        onCreated={onCreated}
        onProfile={vi.fn()}
        onHistory={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Difficulty")).toHaveValue("BEGINNER");
    expect(
      screen.getByText("More personalization").closest("details"),
    ).not.toHaveAttribute("open");
    expect(
      screen.getByRole("checkbox", { name: /I opt in/ }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Start interview" }),
    ).toBeEnabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /I opt in/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start interview" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/sessions",
      "POST",
      expect.objectContaining({
        setup: expect.objectContaining({
          category: "TECH",
          difficulty: "BEGINNER",
          blueprintId: blueprint.id,
          codingLanguage: "java",
          language: "en",
        }),
      }),
    );
  });
  it("keeps category, difficulty and blueprint aligned while allowing a custom role and supported language", async () => {
    const options: StudioCatalogue = {
      ...catalogue,
      blueprints: [
        { ...blueprint, level: "BEGINNER" },
        { ...blueprint, id: "technical-advanced", level: "ADVANCED" },
        {
          ...blueprint,
          id: "management-path",
          category: "MANAGEMENT",
          level: "INTERMEDIATE",
        },
      ],
    };
    request.mockImplementation(async (path, method = "GET") =>
      path === "/interview-studio/profiles"
        ? { items: [] }
        : path === "/interview-studio/sessions" && method === "POST"
          ? session()
          : Promise.reject(new Error(path)),
    );
    mount(
      <StudioSetupPanel
        ownerId={owner.id}
        catalogue={options}
        onCreated={vi.fn()}
        onProfile={vi.fn()}
        onHistory={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Difficulty"), {
      target: { value: "ADVANCED" },
    });
    expect(screen.getByLabelText("Practice blueprint")).toHaveValue(
      "technical-advanced",
    );
    fireEvent.change(screen.getByLabelText("Practice blueprint"), {
      target: { value: blueprint.id },
    });
    expect(screen.getByLabelText("Difficulty")).toHaveValue("BEGINNER");
    fireEvent.change(screen.getByLabelText("Target role"), {
      target: { value: "My custom leadership role" },
    });
    fireEvent.change(screen.getByLabelText("Interview category"), {
      target: { value: "MANAGEMENT" },
    });
    expect(screen.getByLabelText("Difficulty")).toHaveValue("INTERMEDIATE");
    expect(screen.getByLabelText("Practice blueprint")).toHaveValue(
      "management-path",
    );
    expect(screen.getByLabelText("Target role")).toHaveValue(
      "My custom leadership role",
    );
    fireEvent.change(screen.getByLabelText("Coding language"), {
      target: { value: "sql" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /I opt in/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start interview" }));
    await waitFor(() =>
      expect(
        request.mock.calls.some(
          ([path, method]) =>
            path === "/interview-studio/sessions" && method === "POST",
        ),
      ).toBe(true),
    );
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/sessions",
      "POST",
      expect.objectContaining({
        setup: expect.objectContaining({
          category: "MANAGEMENT",
          difficulty: "INTERMEDIATE",
          blueprintId: "management-path",
          role: "My custom leadership role",
          codingLanguage: "sql",
        }),
      }),
    );
  });
  it("claims eligible welcome interview credits only after an explicit click and refreshes round funding", async () => {
    let claimed = false;
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/interview-studio/credits/sync" && method === "POST")
        claimed = true;
      if (
        path === "/interview-studio/credits" ||
        path === "/interview-studio/credits/sync"
      )
        return {
          ...wallet,
          availableSeconds: claimed ? 900 : 0,
          availableCredits: claimed ? 15 : 0,
          canClaimWelcome: !claimed,
        };
      throw new Error(path);
    });
    const onReady = vi.fn(),
      refresh = vi.fn();
    function Entry() {
      const [funded, setFunded] = useState(false);
      return (
        <StudioEntryCredits
          ownerId={owner.id}
          status="READY"
          quote={{
            requiredSeconds: 300,
            availableSeconds: funded ? 900 : 0,
            shortfallSeconds: funded ? 0 : 300,
            canReserve: funded,
            canJoin: funded,
            secondsPerCredit: 60,
          }}
          onReady={onReady}
          onRefresh={async () => {
            refresh();
            setFunded(true);
          }}
        />
      );
    }
    mount(<Entry />);
    const claim = await screen.findByRole("button", {
      name: "Claim free credits & continue",
    });
    expect(
      request.mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
    expect(onReady).toHaveBeenLastCalledWith(false);
    fireEvent.click(claim);
    await waitFor(() => expect(onReady).toHaveBeenLastCalledWith(true));
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/credits/sync",
      "POST",
      {},
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByText("Round budget ready")).toBeVisible();
    expect(screen.getByText("15 credits")).toBeVisible();
  });
  it("allows an authoritatively funded paused round to resume with zero free credits", async () => {
    request.mockResolvedValue({
      ...wallet,
      availableSeconds: 0,
      availableCredits: 0,
      heldSeconds: 900,
      heldCredits: 15,
      canClaimWelcome: false,
    });
    const onReady = vi.fn();
    mount(
      <StudioEntryCredits
        ownerId={owner.id}
        status="PAUSED"
        quote={{
          requiredSeconds: 900,
          availableSeconds: 0,
          shortfallSeconds: 900,
          canReserve: false,
          canJoin: true,
          heldForRoundSeconds: 900,
          secondsPerCredit: 60,
        }}
        onReady={onReady}
        onRefresh={vi.fn()}
      />,
    );
    await screen.findByText("Round budget ready");
    expect(onReady).toHaveBeenLastCalledWith(true);
    expect(screen.getByText(/already has a funded reservation/)).toBeVisible();
    expect(
      request.mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
  });
  it("loads the original diagram through a CSP-compatible self-contained SVG data URL before saving real canvas output", async () => {
    const imageUrls: string[] = [];
    class LocalImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        imageUrls.push(value);
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", LocalImage);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const png = "data:image/png;base64," + btoa("bounded-unit-canvas-output");
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue(png);
    const original = session();
    request.mockImplementation(async (_path, _method, body) => {
      const content = (
        body as { content: LiveSession["artifacts"][number]["content"] }
      ).content;
      return {
        ...original,
        version: 1,
        artifacts: [
          {
            id: "diagram",
            roundId: "round-1",
            kind: "WHITEBOARD",
            version: 1,
            content,
          },
        ],
      };
    });
    mount(
      <StudioTaskWorkspace
        session={original}
        onSession={vi.fn()}
        onDirty={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Whiteboard & notes" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Add test diagram shape" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save diagram image for review" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/interview-studio/sessions/owned-session/artifacts/WHITEBOARD",
        "PUT",
        expect.objectContaining({
          expectedVersion: 0,
          content: expect.objectContaining({
            pngDataUrl: png,
            board: expect.objectContaining({
              objects: [expect.objectContaining({ text: "Queue" })],
            }),
          }),
        }),
      ),
    );
    expect(imageUrls).toHaveLength(1);
    expect(imageUrls[0]).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(imageUrls[0]).not.toContain("blob:");
    const svg = decodeURIComponent(imageUrls[0].split(",").slice(1).join(",")),
      parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(parsed.querySelector("parsererror")).toBeNull();
    expect(parsed.documentElement.namespaceURI).toBe(
      "http://www.w3.org/2000/svg",
    );
    expect(parsed.querySelector("text")?.textContent).toBe("Queue");
    expect(parsed.querySelector("image,script,foreignObject")).toBeNull();
    expect(drawImage).toHaveBeenCalledWith(
      expect.any(LocalImage),
      0,
      0,
      900,
      600,
    );
    expect(encode).toHaveBeenCalledWith("image/png");
  });
  it("autosaves code and a diagram on schedule despite live parent updates every200ms", async () => {
    const original = session(),
      onDirty = vi.fn(),
      onSession = vi.fn();
    const saved: LiveSession["artifacts"] = [];
    request.mockImplementation(async (path, _method, body) => {
      const kind = path.endsWith("/CODE") ? "CODE" : "WHITEBOARD";
      const requestBody = body as {
        expectedVersion: number;
        content: LiveSession["artifacts"][number]["content"];
      };
      saved.push({
        id: kind,
        roundId: "round-1",
        kind,
        version: 1,
        content: requestBody.content,
      });
      return { ...original, version: saved.length, artifacts: [...saved] };
    });
    const view = mount(
      <StudioTaskWorkspace
        session={original}
        onSession={onSession}
        onDirty={onDirty}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Code notebook" }));
    const source = await screen.findByRole("textbox", {
      name: "Live interview source code",
    });
    const rerenderAt = (pulse: number) =>
      view.rerender(
        <QueryClientProvider client={view.client}>
          <MemoryRouter>
            <SessionContext.Provider value={{ user: owner }}>
              <StudioTaskWorkspace
                session={{
                  ...original,
                  currentRound: {
                    ...original.currentRound!,
                    activeSeconds: pulse,
                  },
                }}
                onSession={onSession}
                onDirty={onDirty}
              />
            </SessionContext.Provider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    vi.useFakeTimers();
    fireEvent.change(source, { target: { value: "console.log(42);" } });
    for (let pulse = 1; pulse <= 6; pulse++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      rerenderAt(pulse);
    }
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/sessions/owned-session/artifacts/CODE",
      "PUT",
      {
        expectedVersion: 0,
        content: { language: "java", code: "console.log(42);" },
      },
    );
    expect(source).toHaveValue("console.log(42);");
    fireEvent.click(screen.getByRole("tab", { name: "Whiteboard & notes" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Add test diagram shape" }),
    );
    for (let pulse = 7; pulse <= 14; pulse++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      rerenderAt(pulse);
    }
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/sessions/owned-session/artifacts/WHITEBOARD",
      "PUT",
      expect.objectContaining({
        expectedVersion: 0,
        content: expect.objectContaining({
          board: expect.objectContaining({
            objects: [expect.objectContaining({ type: "text", text: "Queue" })],
          }),
        }),
      }),
    );
    expect(request).toHaveBeenCalledTimes(2);
    expect(onSession).toHaveBeenCalledTimes(2);
    expect(screen.getByText("No unsaved workspace edits.")).toBeVisible();
  });
  it("keeps an autosave CAS failure dirty and blocked rather than retrying on live parent updates", async () => {
    request.mockRejectedValue(new ApiError("Artifact version changed", 409));
    const original = session(),
      onSession = vi.fn(),
      onDirty = vi.fn();
    const view = mount(
      <StudioTaskWorkspace
        session={original}
        onSession={onSession}
        onDirty={onDirty}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Code notebook" }));
    const source = await screen.findByRole("textbox", {
      name: "Live interview source code",
    });
    vi.useFakeTimers();
    fireEvent.change(source, { target: { value: "class MyPrivateDraft {}" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Artifact version changed",
    );
    expect(source).toHaveValue("class MyPrivateDraft {}");
    for (let pulse = 0; pulse < 10; pulse++) {
      view.rerender(
        <QueryClientProvider client={view.client}>
          <MemoryRouter>
            <SessionContext.Provider value={{ user: owner }}>
              <StudioTaskWorkspace
                session={{ ...original, version: pulse }}
                onSession={onSession}
                onDirty={onDirty}
              />
            </SessionContext.Provider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
    }
    expect(request).toHaveBeenCalledOnce();
    expect(onSession).not.toHaveBeenCalled();
    expect(screen.getByText(/Unsaved changes are kept/)).toBeVisible();
  });
  it("preserves setup fields after a definitive blueprint409, refreshes published options, and uses a new UUID only after explicit correction", async () => {
    let currentVersion = 2,
      attempts = 0;
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/interview-studio/catalogue")
        return {
          ...catalogue,
          blueprints: [{ ...blueprint, version: currentVersion }],
        };
      if (path === "/interview-studio/profiles") return { items: [] };
      if (path === "/interview-studio/sessions" && method === "POST") {
        if (++attempts === 1) {
          currentVersion = 3;
          throw new ApiError(
            "Blueprint changed; review published version",
            409,
          );
        }
        return session();
      }
      throw new Error(path);
    });
    const onCreated = vi.fn();
    function Host() {
      const query = useQuery({
        queryKey: ["studio-catalogue", owner.id],
        queryFn: () => api<StudioCatalogue>("/interview-studio/catalogue"),
      });
      return query.data ? (
        <StudioSetupPanel
          ownerId={owner.id}
          catalogue={query.data}
          onCreated={onCreated}
          onProfile={vi.fn()}
          onHistory={vi.fn()}
        />
      ) : null;
    }
    mount(<Host />);
    await screen.findByRole("heading", { name: "Set up your interview" });
    fireEvent.change(screen.getByLabelText("Target role"), {
      target: { value: "My retained target role" },
    });
    fireEvent.change(screen.getByLabelText("Target skills (comma-separated)"), {
      target: { value: "Java, queues" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /I opt in/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start interview" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Blueprint changed",
    );
    expect(screen.getByLabelText("Target role")).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Edit rejected setup" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Start interview" }),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Target role")).toHaveValue(
      "My retained target role",
    );
    expect(
      screen.getByLabelText("Target skills (comma-separated)"),
    ).toHaveValue("Java, queues");
    expect(screen.getByRole("checkbox", { name: /I opt in/ })).toBeChecked();
    expect(attempts).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Start interview" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    const bodies = request.mock.calls
      .filter(
        ([path, method]) =>
          path === "/interview-studio/sessions" && method === "POST",
      )
      .map(
        ([, , body]) =>
          body as {
            clientRequestId: string;
            setup: { blueprintVersion: number; role: string };
          },
      );
    expect(bodies[0].setup.blueprintVersion).toBe(2);
    expect(bodies[1].setup.blueprintVersion).toBe(3);
    expect(bodies[1].clientRequestId).not.toBe(bodies[0].clientRequestId);
    expect(bodies[1].setup.role).toBe("My retained target role");
  });
  it("renders category-keyed role suggestions from the actual catalogue DTO without crashing other mounted views", async () => {
    const grouped: StudioCatalogue = {
      ...catalogue,
      roles: {
        TECH: ["Backend engineer", "QA engineer"],
        MANAGEMENT: ["Engineering manager"],
        GENERAL: ["Career conversation"],
      },
      blueprints: [
        blueprint,
        {
          ...blueprint,
          id: "management",
          category: "MANAGEMENT",
          title: "Management practice",
        },
      ],
    };
    mount(
      <StudioSetupPanel
        ownerId={owner.id}
        catalogue={grouped}
        onCreated={vi.fn()}
        onProfile={vi.fn()}
        onHistory={vi.fn()}
      />,
    );
    expect(
      document.querySelector('#studio-roles option[value="Backend engineer"]'),
    ).not.toBeNull();
    expect(
      document.querySelector(
        '#studio-roles option[value="Engineering manager"]',
      ),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText("Interview category"), {
      target: { value: "MANAGEMENT" },
    });
    expect(
      document.querySelector(
        '#studio-roles option[value="Engineering manager"]',
      ),
    ).not.toBeNull();
    expect(
      document.querySelector('#studio-roles option[value="Backend engineer"]'),
    ).toBeNull();
    expect(
      screen.getByRole("heading", { name: "Set up your interview" }),
    ).toBeVisible();
  });
  it("passes the issued synthetic SQL schema and incomplete starter to the local workbench", async () => {
    const value = session();
    value.setup.codingLanguage = "sql";
    value.currentRound = {
      ...value.currentRound!,
      taskKind: "CODING",
      task: {
        id: "sql-task",
        kind: "CODE",
        language: "sql",
        starterCode:
          "SELECT customer_id FROM orders; -- Complete required aggregation",
        schema:
          "CREATE TABLE orders (customer_id INTEGER, amount INTEGER); INSERT INTO orders VALUES (1, 20);",
      },
    };
    mount(
      <StudioTaskWorkspace
        session={value}
        onSession={vi.fn()}
        onDirty={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Code notebook" }));
    expect(
      await screen.findByRole("textbox", {
        name: "Live interview source code",
      }),
    ).toHaveValue(value.currentRound.task!.starterCode);
    expect(
      screen.getByLabelText("Synthetic SQL practice schema"),
    ).toHaveTextContent("CREATE TABLE orders");
    expect(request).not.toHaveBeenCalled();
  });
  it("saves a zero-based selected round and retries the same setup UUID after an unknown response", async () => {
    let attempts = 0;
    const onCreated = vi.fn();
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/interview-studio/profiles")
        return { items: [{ ...profile(), approved: false }] };
      if (path === "/interview-studio/sessions" && method === "POST") {
        if (++attempts === 1) throw new ApiError("Response interrupted", 0);
        return session();
      }
      throw new Error(path);
    });
    mount(
      <StudioSetupPanel
        ownerId={owner.id}
        catalogue={catalogue}
        onCreated={onCreated}
        onProfile={vi.fn()}
        onHistory={vi.fn()}
      />,
    );
    await screen.findByRole("option", { name: /approval required/ });
    expect(
      screen.getByRole("option", { name: /approval required/ }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Practice format"), {
      target: { value: "ROUND" },
    });
    fireEvent.change(screen.getByLabelText("Selected round"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("Target skills (comma-separated)"), {
      target: { value: "Java, SQL" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /I opt in/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start interview" }));
    await screen.findByRole("alert");
    fireEvent.click(
      screen.getByRole("button", { name: "Retry same setup request" }),
    );
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    const bodies = request.mock.calls
      .filter(
        ([path, method]) =>
          path === "/interview-studio/sessions" && method === "POST",
      )
      .map(
        ([, , body]) =>
          body as {
            clientRequestId: string;
            setup: { selectedRound: number; targetSkills: string[] };
          },
      );
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[0].setup.selectedRound).toBe(0);
    expect(bodies[0].setup.targetSkills).toEqual(["Java", "SQL"]);
    expect(bodies[0].clientRequestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(request.mock.calls.some(([path]) => path.endsWith("/actions"))).toBe(
      false,
    );
  });
  it("does not present a delayed credit quote for a different active-time selection", async () => {
    let resolve!: (value: unknown) => void;
    request.mockImplementation(async (path) =>
      path === "/interview-studio/profiles"
        ? { items: [] }
        : new Promise((done) => {
            resolve = done;
          }),
    );
    mount(
      <StudioSetupPanel
        ownerId={owner.id}
        catalogue={catalogue}
        onCreated={vi.fn()}
        onProfile={vi.fn()}
        onHistory={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check credit budget" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/interview-studio/credits/quote",
        "POST",
        { maxSeconds: 900 },
      ),
    );
    fireEvent.change(screen.getByLabelText("Maximum active minutes"), {
      target: { value: "30" },
    });
    await act(async () => {
      resolve({
        requiredSeconds: 900,
        availableSeconds: 1000,
        shortfallSeconds: 0,
        canReserve: true,
        secondsPerCredit: 60,
      });
    });
    expect(screen.queryByText(/900s required/)).not.toBeInTheDocument();
    expect(
      request.mock.calls.some(([path]) => path.endsWith("/sessions")),
    ).toBe(false);
  });
  it("lets authors type multiple skills and clears approval on factual edits while retaining a failed CAS draft", async () => {
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/interview-studio/profiles") return { items: [profile()] };
      if (path === "/interview-studio/resumes") return { items: [] };
      if (method === "PUT")
        throw new ApiError("Profile changed in another tab", 409);
      throw new Error(path);
    });
    mount(<StudioProfilePanel ownerId={owner.id} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: /Backend developer.*Approved facts/,
      }),
    );
    const skills = screen.getByLabelText("Skills (comma-separated)");
    fireEvent.change(skills, { target: { value: "Java," } });
    expect(skills).toHaveValue("Java,");
    fireEvent.change(skills, { target: { value: "Java, SQL" } });
    expect(
      screen.getByRole("checkbox", { name: /reviewed every fact/ }),
    ).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Profile changed",
    );
    expect(skills).toHaveValue("Java, SQL");
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/profiles/profile-1",
      "PUT",
      expect.objectContaining({
        expectedVersion: 3,
        skills: ["Java", "SQL"],
        approved: false,
      }),
    );
  });
  it("retains newer source edits while a saved snapshot acknowledges only its own version", async () => {
    let resolve!: (value: LiveSession) => void;
    const original = session();
    request.mockImplementation(
      async () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    mount(
      <StudioTaskWorkspace
        session={original}
        onSession={vi.fn()}
        onDirty={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Code notebook" }));
    const source = await screen.findByRole("textbox", {
      name: "Live interview source code",
    });
    fireEvent.change(source, { target: { value: "class First {}" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Save code through workbench" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/interview-studio/sessions/owned-session/artifacts/CODE",
        "PUT",
        {
          expectedVersion: 0,
          content: { language: "java", code: "class First {}" },
        },
      ),
    );
    fireEvent.change(source, { target: { value: "class Newer {}" } });
    await act(async () => {
      resolve({
        ...original,
        version: 1,
        artifacts: [
          {
            id: "artifact-1",
            roundId: "round-1",
            kind: "CODE",
            version: 1,
            content: { language: "java", code: "class First {}" },
          },
        ],
      });
    });
    expect(source).toHaveValue("class Newer {}");
    expect(screen.getByText(/Unsaved changes are kept/)).toBeVisible();
  });
  it("uses an editable safe draft when browser session JSON is malformed", async () => {
    sessionStorage.setItem(
      `workspace-draft:${owner.id}:studio-task:owned-session:round-1`,
      "null",
    );
    mount(
      <StudioTaskWorkspace
        session={session()}
        onSession={vi.fn()}
        onDirty={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "Code notebook" }));
    const source = await screen.findByRole("textbox", {
      name: "Live interview source code",
    });
    fireEvent.change(source, { target: { value: "class Recovered {}" } });
    expect(source).toHaveValue("class Recovered {}");
  });
  it("hydrates a newly issued coding starter after introduction while preserving an edited draft on later task updates", async () => {
    const original = session(),
      onSession = vi.fn(),
      onDirty = vi.fn();
    const view = mount(
      <StudioTaskWorkspace
        session={original}
        onSession={onSession}
        onDirty={onDirty}
      />,
    );
    const renderWorkspace = (value: LiveSession) => (
      <QueryClientProvider client={clients[0]}>
        <MemoryRouter>
          <SessionContext.Provider value={{ user: owner }}>
            <StudioTaskWorkspace
              session={value}
              onSession={onSession}
              onDirty={onDirty}
            />
          </SessionContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>
    );
    const issued = {
      ...original,
      currentRound: {
        ...original.currentRound!,
        taskKind: "CODING" as const,
        task: {
          id: "question-1",
          kind: "CODE",
          starterCode: "class Solution { int solve() { return 0; } }",
        },
      },
    };
    view.rerender(renderWorkspace(issued));
    const source = await screen.findByRole("textbox", {
      name: "Live interview source code",
    });
    await waitFor(() =>
      expect(source).toHaveValue(issued.currentRound.task.starterCode),
    );
    fireEvent.change(source, { target: { value: "class MyAnswer {}" } });
    view.rerender(
      renderWorkspace({
        ...issued,
        currentRound: {
          ...issued.currentRound,
          task: {
            id: "question-2",
            kind: "CODE",
            starterCode: "class AnotherStarter {}",
          },
        },
      }),
    );
    expect(source).toHaveValue("class MyAnswer {}");
  });
  it("never grants credits from GET and displays an actual negative balance before an explicit claim", async () => {
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/interview-studio/credits") return wallet;
      if (path === "/interview-studio/credits/packs")
        return {
          items: [],
          paymentMode: "TEST",
          paymentAvailable: false,
          unavailableReason: "Provider not configured",
        };
      if (path.includes("/credits/history"))
        return { items: [], total: 0, page: 0, size: 20 };
      if (path === "/interview-studio/credits/sync" && method === "POST")
        return wallet;
      throw new Error(path);
    });
    mount(<StudioCreditsPanel ownerId={owner.id} />);
    expect(await screen.findByText("-60 seconds available")).toBeVisible();
    expect(
      request.mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Claim eligible credits" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/interview-studio/credits/sync",
        "POST",
        {},
      ),
    );
    expect(screen.getByText("-60 seconds available")).toBeVisible();
  });
  it("renders unassessed report evidence without inventing a zero or a hiring result", () => {
    mount(
      <StudioReportContent
        report={{
          reportId: "r",
          sessionId: "s",
          createdAt: "2026-11-14T00:00:00Z",
          provenance: "DETERMINISTIC_EVIDENCE",
          overallScore: null,
          outcome: "INSUFFICIENT_EVIDENCE",
          summary: "No completed reviews",
          rounds: [
            {
              roundId: "round",
              position: 1,
              title: "Systems",
              score: null,
              outcome: "NOT_REACHED",
              evidenceStatus: "UNASSESSED",
              criteria: [],
            },
          ],
          priorities: [],
          limitations: ["No trusted code evaluator was run"],
        }}
      />,
    );
    expect(screen.getByText("No overall score")).toBeVisible();
    expect(screen.getByText(/Unscored/)).toBeVisible();
    expect(screen.queryByText("0/10")).not.toBeInTheDocument();
    expect(screen.getByText("No trusted code evaluator was run")).toBeVisible();
  });
  it("retains the same credit checkout UUID and pack version after an unknown creation outcome", async () => {
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/interview-studio/credits")
        return { ...wallet, availableSeconds: 900, availableCredits: 15 };
      if (path.endsWith("/credits/packs"))
        return {
          items: [
            {
              id: "small",
              title: "Small credit pack",
              description: "Original practice time",
              credits: 15,
              creditSeconds: 900,
              priceMinor: 10000,
              currency: "INR",
              mode: "TEST",
              enabled: true,
              paymentAvailable: true,
              editVersion: 2,
            },
          ],
          paymentMode: "TEST",
          paymentAvailable: true,
        };
      if (path.includes("/credits/history"))
        return { items: [], total: 0, page: 0, size: 20 };
      if (path.endsWith("/credits/checkout") && method === "POST")
        throw new ApiError("Creation response was interrupted", 0);
      throw new Error(path);
    });
    mount(<StudioCreditsPanel ownerId={owner.id} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Buy test credit pack" }),
    );
    await screen.findByRole("alert");
    fireEvent.click(
      screen.getByRole("button", { name: "Resume same credit checkout" }),
    );
    await waitFor(() =>
      expect(
        request.mock.calls.filter(
          ([path, method]) =>
            path.endsWith("/credits/checkout") && method === "POST",
        ),
      ).toHaveLength(2),
    );
    const bodies = request.mock.calls
      .filter(
        ([path, method]) =>
          path.endsWith("/credits/checkout") && method === "POST",
      )
      .map(([, , body]) => body);
    expect(bodies[0]).toEqual(
      expect.objectContaining({
        packId: "small",
        expectedVersion: 2,
        clientRequestId: expect.any(String),
      }),
    );
    expect(bodies[1]).toEqual(bodies[0]);
    expect(
      sessionStorage.getItem(`quavik-credit-checkout:${owner.id}:TEST:small`),
    ).toContain('"expectedVersion":2');
    expect(
      screen.getByRole("link", { name: "Check credit payment status" }),
    ).toHaveAttribute("href", "/billing/return");
  });
  it("requires an explicit current-price review before replacing a rejected stale credit-pack request", async () => {
    let version = 2,
      attempts = 0;
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/interview-studio/credits") return wallet;
      if (path.endsWith("/credits/packs"))
        return {
          items: [
            {
              id: "small",
              title: "Small credit pack",
              description: "Original practice time",
              credits: 15,
              creditSeconds: 900,
              priceMinor: version * 100,
              currency: "INR",
              mode: "TEST",
              enabled: true,
              paymentAvailable: true,
              editVersion: version,
            },
          ],
          paymentMode: "TEST",
          paymentAvailable: true,
        };
      if (path.includes("/credits/history"))
        return { items: [], total: 0, page: 0, size: 20 };
      if (path.endsWith("/credits/checkout") && method === "POST") {
        if (++attempts === 1) {
          version = 3;
          throw new ApiError("Pack changed before order creation", 409, {
            code: "CREDIT_PACK_CHANGED",
          });
        }
        throw new ApiError("Network response interrupted", 0);
      }
      throw new Error(path);
    });
    mount(<StudioCreditsPanel ownerId={owner.id} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Buy test credit pack" }),
    );
    const review = await screen.findByRole("button", {
      name: "I reviewed the updated pack",
    });
    expect(
      screen.getByRole("button", { name: "Resume same credit checkout" }),
    ).toBeDisabled();
    expect(attempts).toBe(1);
    fireEvent.click(review);
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    await waitFor(() => expect(attempts).toBe(2));
    const bodies = request.mock.calls
      .filter(
        ([path, method]) =>
          path.endsWith("/credits/checkout") && method === "POST",
      )
      .map(
        ([, , body]) =>
          body as { clientRequestId: string; expectedVersion: number },
      );
    expect(bodies[0].expectedVersion).toBe(2);
    expect(bodies[1].expectedVersion).toBe(3);
    expect(bodies[1].clientRequestId).not.toBe(bodies[0].clientRequestId);
  });
  it("sends only authored blueprint fields with CAS and preserves unpublished edits on409", async () => {
    const item = {
      ...blueprint,
      publication: "PUBLISHED",
      liveVersion: 2,
      hasUnpublishedChanges: false,
      rounds: blueprint.rounds.map((row) => ({
        ...row,
        prompt: "Original round prompt",
      })),
    };
    request.mockImplementation(async (path, method = "GET") => {
      if (path === "/admin/interview-studio/blueprints" && method === "GET")
        return { items: [item] };
      if (method === "GET")
        return path.endsWith("/policy") ? { version: 1 } : [];
      if (method === "PUT")
        throw new ApiError("Blueprint version changed", 409);
      throw new Error(path);
    });
    mount(<AdminInterviewStudioPage />);
    fireEvent.click(
      await screen.findByRole("button", { name: blueprint.title }),
    );
    fireEvent.change(screen.getByLabelText("Blueprint title"), {
      target: { value: "New private title" },
    });
    expect(
      screen.getByRole("button", { name: "Publish blueprint" }),
    ).toBeDisabled();
    fireEvent.submit(
      screen
        .getByRole("button", { name: "Save blueprint draft" })
        .closest("form")!,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Blueprint version changed",
    );
    expect(screen.getByLabelText("Blueprint title")).toHaveValue(
      "New private title",
    );
    const call = request.mock.calls.find(([, method]) => method === "PUT")!;
    expect(call[2]).toEqual(
      expect.objectContaining({
        expectedVersion: 2,
        title: "New private title",
      }),
    );
    expect(call[2]).not.toHaveProperty("hasUnpublishedChanges");
    expect(call[2]).not.toHaveProperty("publication");
    const roundField = within(screen.getByRole("group", { name: "Round 1" }));
    expect(roundField.getByLabelText("Round prompt")).toHaveValue(
      "Original round prompt",
    );
  });
});
