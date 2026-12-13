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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { FocusSessions } from "./focus-session";
import { SessionContext } from "./ui";
import type { User } from "./types";
import type {
  FocusRoutine,
  FocusSession,
  FocusSnapshot,
  FocusSummary,
} from "./focus-session-types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const owner: User = {
  id: "focus-owner",
  displayName: "Focus owner",
  email: "focus@example.test",
  role: "LEARNER",
  timezone: "Pacific/Kiritimati",
};
function session(patch: Partial<FocusSession> = {}): FocusSession {
  return {
    id: "focus-a",
    label: "Trace the window invariant",
    contentId: "dsa-window",
    contentHref: "/content/dsa-window",
    status: "RUNNING",
    plannedMinutes: 25,
    startedAt: "2026-11-15T08:00:00Z",
    runningSince: "2026-11-15T08:00:00Z",
    pausedAt: null,
    finishedAt: null,
    elapsedSeconds: 20,
    creditedSeconds: 0,
    timezone: "Pacific/Kiritimati",
    studyDate: "2026-11-15",
    expired: false,
    provenance: "RECORDED_TIMER",
    limitPlanId: "FREE",
    maxMinutesAtStart: 50,
    startsPerDayAtStart: 3,
    editVersion: 1,
    outcome: "NOT_RECORDED",
    reflection: "",
    breakMinutes: 7,
    ...patch,
  };
}
function snapshot(patch: Partial<FocusSnapshot> = {}): FocusSnapshot {
  return {
    active: null,
    items: [],
    page: 0,
    size: 20,
    total: 0,
    from: "2026-11-09",
    to: "2026-11-15",
    todaySeconds: 600,
    dayLimitSeconds: 28800,
    timezone: "Pacific/Kiritimati",
    localDate: "2026-11-15",
    preferences: {
      version: 0,
      dailyGoalMinutes: 60,
      defaultMinutes: 25,
      breakMinutes: 5,
      updatedAt: null,
    },
    capabilities: {
      planId: "FREE",
      planName: "Free",
      maxStartsPerDay: 3,
      maxMinutes: 50,
      historyDays: 7,
      exportAllowed: false,
      routinesAllowed: false,
      maxRoutines: 6,
      dailyLimitSeconds: 28800,
    },
    usage: { startsToday: 0, remainingStarts: 3 },
    ...patch,
  };
}
const summary: FocusSummary = {
  days: 7,
  from: "2026-11-09",
  to: "2026-11-15",
  timezone: "Pacific/Kiritimati",
  localDate: "2026-11-15",
  totalCreditedSeconds: 600,
  completedSessions: 1,
  startedSessions: 2,
  goalDays: 0,
  dailyGoalMinutes: 60,
  byDay: [
    { date: "2026-11-14", creditedSeconds: 0, completedSessions: 0, starts: 0 },
    {
      date: "2026-11-15",
      creditedSeconds: 600,
      completedSessions: 1,
      starts: 2,
    },
  ],
  provenance: "RECORDED_TIMER",
};
const routine: FocusRoutine = {
  id: "routine-a",
  name: "Query review",
  plannedMinutes: 50,
  breakMinutes: 8,
  notes: "Explain one join",
  editVersion: 3,
  createdAt: "2026-11-14T08:00:00Z",
  updatedAt: "2026-11-14T08:00:00Z",
};
let saved: FocusSnapshot;
let routines: FocusRoutine[];
let handler:
  | ((path: string, method: string, body: any) => Promise<unknown> | unknown)
  | undefined;
const clients: QueryClient[] = [];
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
function mount(user: User | null = owner, route = "/focus") {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  clients.push(client);
  const tree = (current: User | null) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <SessionContext.Provider value={{ user: current }}>
          <FocusSessions />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree(user));
  return {
    client,
    ...view,
    switchOwner: (next: User) => view.rerender(tree(next)),
  };
}
async function loaded() {
  await screen.findByRole("region", { name: "Focus timer" });
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("/workspace/focus-routines"),
  );
}
function details(name: string) {
  fireEvent.click(screen.getByText(name, { selector: "summary" }));
}
function posts(path: string) {
  return vi
    .mocked(api)
    .mock.calls.filter(([p, method]) => p === path && method === "POST");
}

beforeEach(() => {
  sessionStorage.clear();
  saved = snapshot();
  routines = [];
  handler = undefined;
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path, method = "GET", body) => {
      const custom = handler?.(path, method, body);
      if (custom !== undefined) return await custom;
      if (method !== "GET") throw new Error(`Unconfigured mutation: ${path}`);
      if (
        path === "/workspace/focus-sessions" ||
        path.startsWith("/workspace/focus-sessions?")
      )
        return clone(saved);
      if (path.startsWith("/workspace/focus-summary")) return clone(summary);
      if (path === "/workspace/focus-routines")
        return { items: clone(routines), maxRoutines: 6 };
      if (path.startsWith("/catalogue?"))
        return { items: [], total: 0, size: 30, page: 0 };
      throw new Error(`Unexpected read: ${path}`);
    });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Focus Loft server workflow", () => {
  it("shows actual plan and recorded totals, gates 90-minute sessions and CSV, and never writes on read", async () => {
    mount();
    await loaded();
    expect(screen.getByRole("button", { name: "90 min" })).toBeDisabled();
    expect(screen.getByLabelText("Planned minutes")).toHaveAttribute(
      "max",
      "50",
    );
    expect(
      screen.getByRole("link", { name: "CSV export with Plus or Max" }),
    ).toHaveAttribute("href", "/pricing");
    expect(screen.getByText(/3 of 3 starts left today/)).toBeInTheDocument();
    expect(
      screen.getByLabelText("Recorded time toward daily goal"),
    ).toHaveAttribute("value", "600");
    expect(
      screen.getAllByText("Pacific/Kiritimati", { exact: false })[0],
    ).toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.every(
          ([, method]) => method === undefined || method === "GET",
        ),
    ).toBe(true);
  });

  it("restores a running server snapshot, interpolates only active time, and pauses with no client duration", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    saved = snapshot({ active: session() });
    handler = (path, method) => {
      if (method === "POST" && path.endsWith("/pause")) {
        saved.active = session({
          status: "PAUSED",
          elapsedSeconds: 23,
          runningSince: null,
        });
        return clone(saved.active);
      }
    };
    mount();
    await loaded();
    expect(
      screen.getByLabelText("Elapsed active focus time"),
    ).toHaveTextContent("00:20");
    now = 4000;
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(
      screen.getByLabelText("Elapsed active focus time"),
    ).toHaveTextContent("00:23");
    vi.useRealTimers();
    fireEvent.click(screen.getByRole("button", { name: "Pause timer" }));
    await screen.findByRole("button", { name: "Resume timer" });
    expect(api).toHaveBeenCalledWith(
      "/workspace/focus-sessions/focus-a/pause",
      "POST",
      undefined,
    );
    now = 100000;
    expect(
      screen.getByLabelText("Elapsed active focus time"),
    ).toHaveTextContent("00:23");
    expect(
      screen.getByRole("link", { name: "Open linked learning activity" }),
    ).toHaveAttribute("href", "/content/dsa-window");
  });

  it("retains one request UUID and exact intention after an unknown start outcome", async () => {
    let count = 0;
    handler = (path, method, body) => {
      if (path === "/workspace/focus-sessions" && method === "POST") {
        if (++count === 1)
          throw new ApiError("The response was interrupted.", 0);
        saved.active = session({
          clientRequestId: body.clientRequestId,
          label: body.label,
          plannedMinutes: body.plannedMinutes,
        });
        return clone(saved.active);
      }
    };
    mount();
    await loaded();
    fireEvent.change(screen.getByLabelText("Session intention"), {
      target: { value: "Prove the invariant" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Start focus session" }),
    );
    await screen.findByRole("button", { name: "Retry same focus start" });
    expect(screen.getByLabelText("Session intention")).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry same focus start" }),
    );
    await screen.findByRole("button", { name: "Pause timer" });
    const calls = posts("/workspace/focus-sessions");
    expect(calls).toHaveLength(2);
    expect(calls[0][2]).toEqual(calls[1][2]);
    expect(calls[1][2]).toMatchObject({
      label: "Prove the invariant",
      plannedMinutes: 25,
      contentId: null,
      clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/i),
    });
  });

  it("does not enter a local break after a failed pause; a confirmed break never resumes or records focus automatically", async () => {
    saved = snapshot({ active: session() });
    let fail = true;
    handler = (path, method) => {
      if (method === "POST" && path.endsWith("/pause")) {
        if (fail) throw new ApiError("Pause not confirmed", 503);
        saved.active = session({
          status: "PAUSED",
          runningSince: null,
          editVersion: 2,
        });
        return clone(saved.active);
      }
    };
    mount();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Take a break" }));
    await screen.findByText("Pause not confirmed");
    expect(
      screen.queryByRole("region", { name: "Local break" }),
    ).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Take a break" }));
    const local = await screen.findByRole("region", { name: "Local break" });
    expect(
      within(local).getByLabelText("Local break remaining"),
    ).toHaveTextContent("07:00");
    fireEvent.click(within(local).getByRole("button", { name: "Pause break" }));
    fireEvent.click(
      within(local).getByRole("button", { name: "Resume break" }),
    );
    fireEvent.click(within(local).getByRole("button", { name: "End break" }));
    expect(
      screen.getByRole("button", { name: "Resume timer" }),
    ).toBeInTheDocument();
    expect(
      vi.mocked(api).mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(2);
  });

  it("keeps reflection and active timer on failed completion, then records only server time with the self-reported outcome", async () => {
    saved = snapshot({ active: session() });
    let fail = true;
    handler = (path, method, body) => {
      if (method === "POST" && path.endsWith("/complete")) {
        if (fail) throw new ApiError("Completion not confirmed", 0);
        const done = session({
          status: "COMPLETED",
          creditedSeconds: 24,
          elapsedSeconds: 24,
          finishedAt: "2026-11-15T08:00:24Z",
          outcome: body.outcome,
          reflection: body.reflection,
        });
        saved = snapshot({ items: [done], total: 1 });
        return done;
      }
    };
    mount();
    await loaded();
    details("Session reflection");
    fireEvent.change(screen.getByLabelText("Session outcome"), {
      target: { value: "PARTIAL" },
    });
    fireEvent.change(
      screen.getByLabelText("Session reflection", { selector: "textarea" }),
      { target: { value: "Found one boundary to revisit" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Finish and save" }));
    await screen.findByText("Completion not confirmed");
    expect(
      screen.getByLabelText("Session reflection", { selector: "textarea" }),
    ).toHaveValue("Found one boundary to revisit");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Finish and save" }));
    await screen.findByRole("button", { name: "Start focus session" });
    expect(posts("/workspace/focus-sessions/focus-a/complete")[1][2]).toEqual({
      outcome: "PARTIAL",
      reflection: "Found one boundary to revisit",
    });
    const history = screen.getByRole("region", { name: "Focus history" });
    expect(within(history).getByText("00:24")).toBeInTheDocument();
    expect(within(history).getByText("RECORDED_TIMER")).toBeInTheDocument();
  });

  it("preserves edited preferences through refetch and stale save, requiring explicit reload", async () => {
    const { client } = mount();
    await loaded();
    details("Daily goal & timer preferences");
    fireEvent.change(screen.getByLabelText("Daily goal minutes"), {
      target: { value: "80" },
    });
    saved.preferences = {
      ...saved.preferences,
      version: 2,
      dailyGoalMinutes: 90,
    };
    await act(async () => {
      await client.invalidateQueries();
    });
    expect(screen.getByLabelText("Daily goal minutes")).toHaveValue(80);
    handler = (path, method) => {
      if (path === "/workspace/focus-preferences" && method === "PUT")
        throw new ApiError("Preferences changed in another tab", 409);
      if (path === "/workspace/focus-preferences") return saved.preferences;
    };
    fireEvent.click(
      screen.getByRole("button", { name: "Save focus preferences" }),
    );
    await screen.findByText(/Your edited preferences are preserved/);
    expect(api).toHaveBeenCalledWith("/workspace/focus-preferences", "PUT", {
      dailyGoalMinutes: 80,
      defaultMinutes: 25,
      breakMinutes: 5,
      expectedVersion: 0,
    });
    expect(screen.getByLabelText("Daily goal minutes")).toHaveValue(80);
    fireEvent.click(
      screen.getByRole("button", { name: "Reload saved preferences" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Daily goal minutes")).toHaveValue(90),
    );
  });

  it("filters history independently while keeping the paused timer and reflection draft mounted", async () => {
    saved = snapshot({
      active: session({ status: "PAUSED", runningSince: null }),
    });
    mount(owner, "/focus?status=COMPLETED&q=old");
    await loaded();
    details("Session reflection");
    fireEvent.change(
      screen.getByLabelText("Session reflection", { selector: "textarea" }),
      { target: { value: "Keep this unsaved reflection" } },
    );
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search focus history" }),
      { target: { value: "windows" } },
    );
    await waitFor(() =>
      expect(
        vi
          .mocked(api)
          .mock.calls.some(
            ([path]) =>
              path.includes("q=windows") && path.includes("status=COMPLETED"),
          ),
      ).toBe(true),
    );
    expect(
      screen.getByLabelText("Session reflection", { selector: "textarea" }),
    ).toHaveValue("Keep this unsaved reflection");
    fireEvent.click(
      screen.getByRole("button", { name: "Reset history filters" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("searchbox", { name: "Search focus history" }),
      ).toHaveValue(""),
    );
    expect(screen.getByLabelText("Session status")).toHaveValue("ALL");
    expect(
      screen.getByRole("button", { name: "Resume timer" }),
    ).toBeInTheDocument();
  });

  it("updates a finished reflection with its edit version and preserves a stale draft", async () => {
    saved = snapshot({
      items: [
        session({
          status: "COMPLETED",
          creditedSeconds: 600,
          finishedAt: "2026-11-15T08:10:00Z",
          editVersion: 4,
        }),
      ],
      total: 1,
    });
    handler = (path, method) => {
      if (path.endsWith("/reflection") && method === "PUT")
        throw new ApiError("Session changed; reload before saving", 409);
    };
    mount();
    await loaded();
    details("Edit reflection for Trace the window invariant");
    fireEvent.change(screen.getByLabelText("Reflection notes"), {
      target: { value: "My retained private reflection" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save reflection" }));
    await screen.findByText(/Your reflection draft is preserved/);
    expect(api).toHaveBeenCalledWith(
      "/workspace/focus-sessions/focus-a/reflection",
      "PUT",
      {
        outcome: "NOT_RECORDED",
        reflection: "My retained private reflection",
        expectedVersion: 4,
      },
    );
    expect(screen.getByLabelText("Reflection notes")).toHaveValue(
      "My retained private reflection",
    );
  });

  it("uses Max routines without starting, retains a closed edit draft, and sends routine CAS", async () => {
    saved.capabilities = {
      ...saved.capabilities,
      planId: "FOCUS_MAX",
      planName: "Focus Max",
      maxMinutes: 120,
      routinesAllowed: true,
    };
    routines = [routine];
    handler = (path, method, body) => {
      if (path === "/workspace/focus-routines/routine-a" && method === "PUT") {
        routines = [{ ...routine, ...body, editVersion: 4 }];
        return routines[0];
      }
    };
    mount();
    await loaded();
    fireEvent.click(await screen.findByRole("button", { name: "Use routine" }));
    expect(screen.getByLabelText("Session intention")).toHaveValue(
      "Query review",
    );
    expect(screen.getByLabelText("Planned minutes")).toHaveValue(50);
    expect(posts("/workspace/focus-sessions")).toHaveLength(0);
    fireEvent.click(
      screen.getByRole("button", { name: "Edit routine Query review" }),
    );
    fireEvent.change(screen.getByLabelText("Routine notes"), {
      target: { value: "Keep this routine edit" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Close routine editor" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Resume routine draft" }),
    );
    expect(screen.getByLabelText("Routine notes")).toHaveValue(
      "Keep this routine edit",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save routine" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/workspace/focus-routines/routine-a",
        "PUT",
        {
          name: "Query review",
          plannedMinutes: 50,
          breakMinutes: 8,
          notes: "Keep this routine edit",
          expectedVersion: 3,
        },
      ),
    );
  });

  it("keeps downgraded routines readable but blocks use and honors exhausted starts and expired sessions", async () => {
    saved.usage = { startsToday: 3, remainingStarts: 0 };
    routines = [routine];
    const { client } = mount();
    await loaded();
    expect(
      screen.getByRole("button", { name: "Start focus session" }),
    ).toBeDisabled();
    expect(
      await screen.findByRole("button", { name: "Use routine" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "New routine" }),
    ).not.toBeInTheDocument();
    saved.active = session({ expired: true });
    await act(async () => {
      await client.invalidateQueries();
    });
    expect(
      await screen.findByRole("button", { name: "Cancel session" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Finish and save" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Pause timer" }),
    ).not.toBeInTheDocument();
  });

  it("does not carry another owner's timer or intention across account changes, and tolerates malformed session drafts", async () => {
    sessionStorage.setItem(
      "workspace-draft:focus-owner:focus-loft-intention",
      "{broken",
    );
    const view = mount();
    await loaded();
    fireEvent.change(screen.getByLabelText("Session intention"), {
      target: { value: "Owner A private intention" },
    });
    saved = snapshot({
      active: session({
        id: "owner-b-timer",
        label: "Owner B server timer",
        contentId: null,
      }),
    });
    view.switchOwner({ ...owner, id: "owner-b" });
    await screen.findByRole("heading", { name: "Owner B server timer" });
    expect(
      screen.queryByDisplayValue("Owner A private intention"),
    ).not.toBeInTheDocument();
    expect(
      view.client.getQueryData([
        "focus-loft",
        "owner-b",
        "sessions",
        "current",
      ]),
    ).toMatchObject({ active: { id: "owner-b-timer" } });
    expect(
      sessionStorage.getItem(
        "workspace-draft:focus-owner:focus-loft-intention",
      ),
    ).toContain("Owner A private intention");
  });

  it("does not load or mutate private Focus data for a visitor", () => {
    mount(null);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(api).not.toHaveBeenCalled();
  });

  it("downloads the authorized server CSV for the visible date range and aborts export on owner change", async () => {
    saved.capabilities = {
      ...saved.capabilities,
      exportAllowed: true,
      historyDays: 30,
      planName: "Focus Plus",
    };
    const create = vi.fn().mockReturnValue("blob:focus-csv");
    const revoke = vi.fn();
    const NativeURL = globalThis.URL;
    vi.stubGlobal(
      "URL",
      class extends NativeURL {
        static createObjectURL = create;
        static revokeObjectURL = revoke;
      },
    );
    let downloadName = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadName = this.download;
    });
    let exportSignal: AbortSignal | undefined;
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("date,seconds\n2026-11-15,600", {
          headers: { "Content-Type": "text/csv;charset=UTF-8" },
        }),
      )
      .mockImplementationOnce(
        (_path, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            exportSignal = options.signal as AbortSignal;
            exportSignal.addEventListener("abort", () =>
              reject(new DOMException("Cancelled", "AbortError")),
            );
          }),
      );
    vi.stubGlobal("fetch", request);
    const view = mount(owner, "/focus?from=2026-11-14&to=2026-11-15");
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Export focus CSV" }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(request.mock.calls[0][0]).toBe(
      "/api/workspace/focus-export.csv?from=2026-11-14&to=2026-11-15",
    );
    expect(request.mock.calls[0][1]).toMatchObject({
      credentials: "same-origin",
      headers: { Accept: "text/csv" },
    });
    expect(downloadName).toBe("quavik-focus-history.csv");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Export focus CSV" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export focus CSV" }));
    await waitFor(() => expect(exportSignal).toBeDefined());
    view.switchOwner({ ...owner, id: "export-owner-b" });
    await waitFor(() => expect(exportSignal?.aborted).toBe(true));
    expect(create).toHaveBeenCalledOnce();
  });
});
