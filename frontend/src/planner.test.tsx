import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import { api, ApiError } from "./api";
import { Planner } from "./planner";
import { SessionContext } from "./ui";
import * as time from "./time";
import type { User } from "./types";
import type {
  PlannerPreview,
  PlannerSnapshot,
  PlannerTask,
} from "./planner-types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const user: User = {
  id: "planner-a",
  displayName: "Planner A",
  email: "planner-a@example.test",
  role: "LEARNER",
  timezone: "Pacific/Kiritimati",
};
const content = [
  {
    id: "dsa-window-sum",
    version: 1,
    title: "Window readings",
    kind: "DSA",
    topic: "Arrays",
    difficulty: "Easy",
    access: "FREE",
    minutes: 30,
    summary: "An original exercise.",
  },
  {
    id: "sql-orders",
    version: 1,
    title: "Orders without rows",
    kind: "SQL",
    topic: "Joins",
    difficulty: "Easy",
    access: "FREE",
    minutes: 25,
    summary: "An original query exercise.",
  },
];
function task(id: string, patch: Partial<PlannerTask> = {}): PlannerTask {
  return {
    id,
    contentId: "dsa-window-sum",
    aptitudeSetId: null,
    title: "Window readings",
    kind: "DSA",
    topic: "Arrays",
    available: true,
    href: "/content/dsa-window-sum",
    scheduledDate: "2026-11-16",
    minutes: 30,
    status: "PENDING",
    manual: false,
    priority: "NORMAL",
    notes: "",
    editVersion: 1,
    completedAt: null,
    createdAt: "2026-11-15T08:00:00Z",
    updatedAt: "2026-11-15T08:00:00Z",
    ...patch,
  };
}
function snapshot(patch: Partial<PlannerSnapshot> = {}): PlannerSnapshot {
  return {
    tasks: [
      task("task-a"),
      task("task-b", {
        contentId: null,
        title: "Review concurrency notes",
        kind: "CUSTOM",
        topic: "",
        available: true,
        href: null,
        scheduledDate: null,
        minutes: 20,
        notes: "Private reminder",
        manual: true,
        editVersion: 2,
      }),
    ],
    days: "1,3,5",
    minutesPerDay: 60,
    targetDate: "2026-12-14",
    paused: false,
    today: "2026-11-16",
    timezone: "Pacific/Kiritimati",
    goals: ["dsa-window-sum"],
    aptitudeGoals: [],
    weeklyAvailability: Array.from({ length: 7 }, (_, i) => ({
      day: i + 1,
      minutes: [1, 3, 5].includes(i + 1) ? 60 : 0,
    })),
    overrides: [],
    capacityMinutes: 780,
    requiredMinutes: 50,
    shortfallMinutes: 0,
    preferencesVersion: 2,
    readiness: { configured: true, paused: false },
    warnings: [],
    ...patch,
  };
}
function proposal(patch: Partial<PlannerPreview> = {}): PlannerPreview {
  return {
    proposedTasks: [
      {
        contentId: "dsa-window-sum",
        aptitudeSetId: null,
        title: "Window readings",
        kind: "DSA",
        topic: "Arrays",
        minutes: 30,
        scheduledDate: "2026-11-18",
        href: "/content/dsa-window-sum",
      },
    ],
    unscheduled: [],
    preserved: { total: 1, completed: 0, skipped: 0, manual: 1 },
    replacedAutomaticCount: 1,
    replacedTasks: [
      {
        id: "task-a",
        title: "Window readings",
        scheduledDate: "2026-11-16",
        minutes: 30,
      },
    ],
    capacityMinutes: 780,
    requiredMinutes: 50,
    shortfallMinutes: 0,
    warnings: [],
    previewFingerprint: "reviewed-fingerprint",
    today: "2026-11-16",
    timezone: "Pacific/Kiritimati",
    ...patch,
  };
}
let saved: PlannerSnapshot;
const clients: QueryClient[] = [];
function readApi(path: string) {
  if (path === "/planner") return saved;
  if (path.startsWith("/catalogue?"))
    return { items: content, total: 2, page: 0, size: 100 };
  if (path === "/aptitude/catalogue")
    return { tracks: [], provenance: "SERVER_KNOWLEDGE_CHECK" };
  throw new Error("Unexpected API path: " + path);
}
function wrapper(account: User | null, client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/planner"]}>
        <SessionContext.Provider value={{ user: account }}>
          <Planner />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function mount(path = "/planner", account: User | null = user) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });
  clients.push(client);
  const result = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <SessionContext.Provider value={{ user: account }}>
          <Planner />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...result, client };
}
beforeEach(() => {
  sessionStorage.clear();
  saved = snapshot();
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path, method) => {
      if (method && method !== "GET")
        throw new Error("Unexpected mutation: " + path);
      return readApi(path);
    });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("persisted advanced planner", () => {
  it("hydrates untouched preferences and saved goals once while retaining early edits across refetch", async () => {
    let release!: (value: PlannerSnapshot) => void;
    let calls = 0;
    saved = snapshot({
      tasks: [],
      days: "4",
      minutesPerDay: 60,
      targetDate: "2027-03-11",
      goals: ["sql-orders"],
      weeklyAvailability: Array.from({ length: 7 }, (_, i) => ({
        day: i + 1,
        minutes: i === 3 ? 60 : 0,
      })),
    });
    vi.mocked(api).mockImplementation((path) =>
      path === "/planner"
        ? calls++ === 0
          ? new Promise((resolve) => {
              release = resolve;
            })
          : Promise.resolve(
              snapshot({
                tasks: [],
                days: "1",
                minutesPerDay: 90,
                targetDate: "2027-04-01",
              }),
            )
        : Promise.resolve(readApi(path)),
    );
    const { client } = mount();
    fireEvent.change(screen.getByLabelText("Minutes per available day"), {
      target: { value: "45" },
    });
    fireEvent.click(
      await screen.findByRole("checkbox", { name: /Window readings/ }),
    );
    await act(async () => release(saved));
    await waitFor(() =>
      expect(screen.getByLabelText("Target date")).toHaveValue("2027-03-11"),
    );
    expect(screen.getByLabelText("Minutes per available day")).toHaveValue(45);
    expect(screen.getByRole("button", { name: "Thu" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByRole("checkbox", { name: /Window readings/ }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "SQL" }));
    expect(
      screen.getByRole("checkbox", { name: /Orders without rows/ }),
    ).toBeChecked();
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["planner", user.id] });
    });
    expect(screen.getByLabelText("Minutes per available day")).toHaveValue(45);
    expect(screen.getByLabelText("Target date")).toHaveValue("2027-03-11");
    expect(screen.getByRole("button", { name: "Thu" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows exact preserved and replaced work without generating until Apply is explicitly chosen", async () => {
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (path === "/planner/preview") return proposal();
      if (path === "/planner/generate") {
        expect(body).toMatchObject({
          previewFingerprint: "reviewed-fingerprint",
          expectedPreferencesVersion: 2,
          goals: ["dsa-window-sum"],
        });
        saved = snapshot({
          tasks: [
            task("new-task", { scheduledDate: "2026-11-18" }),
            saved.tasks[1],
          ],
          preferencesVersion: 3,
        });
        return saved;
      }
      if (method && method !== "GET") throw new Error("Unexpected mutation");
      return readApi(path);
    });
    mount();
    await screen.findByRole("article", { name: "Window readings" });
    fireEvent.click(screen.getByRole("button", { name: "Preview study plan" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Review proposed study plan",
    });
    expect(dialog).toHaveTextContent(
      /replaces 1 existing automatic pending tasks/,
    );
    expect(
      within(dialog).getByRole("heading", {
        name: "Automatic tasks to replace",
      }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Preserved work: 1 tasks/),
    ).toBeInTheDocument();
    expect(
      vi.mocked(api).mock.calls.some(([path]) => path === "/planner/generate"),
    ).toBe(false);
    expect(
      screen.getByRole("region", { name: "2026-11-16" }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply proposed plan" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Review proposed study plan" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("region", { name: "2026-11-18" }),
    ).toBeInTheDocument();
    expect(saved.tasks.some((task) => task.id === "task-b")).toBe(true);
  });

  it("disables a rejected stale preview and preserves edited preferences for a new review", async () => {
    vi.mocked(api).mockImplementation(async (path, method) => {
      if (path === "/planner/preview")
        return proposal({
          shortfallMinutes: 20,
          unscheduled: [
            {
              contentId: "sql-orders",
              aptitudeSetId: null,
              title: "Orders without rows",
              minutes: 20,
              reason: "Insufficient capacity",
            },
          ],
        });
      if (path === "/planner/generate")
        throw new ApiError("The schedule changed.", 409);
      if (method && method !== "GET") throw new Error("Unexpected mutation");
      return readApi(path);
    });
    mount();
    await screen.findByRole("article", { name: "Window readings" });
    fireEvent.change(screen.getByLabelText("Minutes per available day"), {
      target: { value: "45" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview study plan" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Review proposed study plan",
    });
    expect(dialog).toHaveTextContent(
      "Some work cannot be scheduled with these constraints.",
    );
    expect(dialog).toHaveTextContent("Insufficient capacity");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply proposed plan" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Your edits are preserved",
    );
    expect(
      within(dialog).getByRole("button", { name: "Apply proposed plan" }),
    ).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Adjust preferences" }),
    );
    expect(screen.getByLabelText("Minutes per available day")).toHaveValue(45);
    expect(saved.tasks[0].scheduledDate).toBe("2026-11-16");
  });

  it("disambiguates aptitude topics and describes unscheduled work without inventing an aggregate capacity deficit", async () => {
    const sets = ["Ratios", "Speed and distance"].map((topicTitle, i) => ({
      id: `apt-set-${i + 1}`,
      version: 1,
      title: "Practice set 1",
      description: "Original reasoning questions.",
      section: "QUANTITATIVE",
      topicId: `topic-${i + 1}`,
      topicTitle,
      mode: "PRACTICE",
      questionCount: 4,
      durationSeconds: 300,
      reusesQuestionPool: true,
      progress: null,
    }));
    saved = snapshot({
      tasks: [
        task("apt-task", {
          contentId: null,
          aptitudeSetId: sets[0].id,
          aptitudeSection: "QUANTITATIVE",
          title: "Practice set 1",
          kind: "APTITUDE",
          topic: "Ratios",
          href: `/aptitude/quantitative/sets/${sets[0].id}`,
        }),
      ],
      goals: [],
      aptitudeGoals: [sets[0].id],
    });
    vi.mocked(api).mockImplementation(async (path, method) => {
      if (path === "/aptitude/catalogue")
        return {
          tracks: [
            {
              id: "quantitative",
              title: "Quantitative",
              section: "QUANTITATIVE",
              description: "Original aptitude.",
              questionCount: 8,
              completedCount: 0,
              topics: sets.map((set) => ({
                id: set.topicId,
                title: set.topicTitle,
                description: "Reasoning.",
                resourceMarkdown: "An original guide.",
                questionCount: 4,
                completedCount: 0,
                sets: [set],
              })),
            },
          ],
          provenance: "SERVER_KNOWLEDGE_CHECK",
        };
      if (path === "/planner/preview")
        return proposal({
          capacityMinutes: 600,
          requiredMinutes: 120,
          shortfallMinutes: 30,
          proposedTasks: [
            {
              contentId: null,
              aptitudeSetId: sets[0].id,
              title: "Practice set 1",
              kind: "APTITUDE",
              topic: "Ratios",
              minutes: 30,
              scheduledDate: "2026-11-18",
              href: `/aptitude/quantitative/sets/${sets[0].id}`,
            },
          ],
          unscheduled: [
            {
              contentId: null,
              aptitudeSetId: sets[1].id,
              title: "Practice set 1",
              kind: "APTITUDE",
              topic: "Speed and distance",
              minutes: 30,
              reason: "A required prerequisite was skipped.",
            },
          ],
        });
      if (method && method !== "GET") throw new Error("Unexpected mutation");
      return readApi(path);
    });
    mount();
    const card = await screen.findByRole("article", { name: "Practice set 1" });
    expect(
      within(card).getByRole("link", { name: "Practice set 1" }),
    ).toHaveAttribute("href", `/aptitude/quantitative/sets/${sets[0].id}`);
    expect(within(card).getByText("Ratios")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Aptitude" }));
    const goals = document.querySelector<HTMLElement>(".pl-goals")!;
    const choices = within(goals).getAllByRole("checkbox");
    expect(choices).toHaveLength(2);
    expect(choices[0]).toHaveAccessibleDescription("Topic: Ratios");
    expect(choices[1]).toHaveAccessibleDescription("Topic: Speed and distance");
    expect(choices[0].closest("label")).toHaveTextContent("Ratios");
    expect(choices[1].closest("label")).toHaveTextContent("Speed and distance");
    expect(choices[0]).toHaveAccessibleName(
      /^Practice set 1\s*4 questions · 5 min · practice$/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview study plan" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Review proposed study plan",
    });
    expect(
      within(dialog).getByText("Unscheduled work", {
        selector: ".pl-preview-metrics span",
      }).parentElement,
    ).toHaveTextContent("30 min");
    expect(dialog).toHaveTextContent("total capacity is sufficient");
    expect(dialog).toHaveTextContent("A required prerequisite was skipped.");
    expect(dialog).not.toHaveTextContent("Capacity shortfall");
    expect(dialog.querySelector("ol.pl-preview-list")).toHaveTextContent(
      "Ratios",
    );
  });

  it("retains a failed custom-task draft and removes only its own new draft after a successful retry", async () => {
    const oldDraft = {
      source: "CONTENT",
      sourceId: "dsa-window-sum",
      title: "Window readings",
      minutes: 35,
      date: "2026-11-16",
      priority: "HIGH",
      notes: "Earlier private draft",
      expectedVersion: 1,
    };
    sessionStorage.setItem(
      `workspace-draft:${user.id}:planner-task-editors`,
      JSON.stringify({ "task-a": oldDraft }),
    );
    let failure = true;
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (path === "/planner/tasks") {
        expect(body).toMatchObject({
          title: "Review locking",
          scheduledDate: null,
          notes: "Private scratch note",
          minutes: 40,
        });
        if (failure) throw new Error("Task storage unavailable.");
        saved = snapshot({
          tasks: [
            ...saved.tasks,
            task("custom-new", {
              contentId: null,
              title: "Review locking",
              kind: "CUSTOM",
              href: null,
              scheduledDate: null,
              notes: "Private scratch note",
              minutes: 40,
              manual: true,
            }),
          ],
        });
        return saved;
      }
      if (method && method !== "GET") throw new Error("Unexpected mutation");
      return readApi(path);
    });
    mount();
    await screen.findByRole("article", { name: "Window readings" });
    fireEvent.click(screen.getByRole("button", { name: "Add task" }));
    let dialog = screen.getByRole("dialog", { name: "Add a study task" });
    fireEvent.change(within(dialog).getByLabelText("Task title"), {
      target: { value: "Review locking" },
    });
    fireEvent.change(within(dialog).getByLabelText("Task minutes"), {
      target: { value: "40" },
    });
    fireEvent.change(within(dialog).getByLabelText("Private task notes"), {
      target: { value: "Private scratch note" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save task" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Task storage unavailable",
    );
    expect(
      screen.queryByRole("article", { name: "Review locking" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Keep draft & close" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add task" }));
    dialog = screen.getByRole("dialog", { name: "Add a study task" });
    expect(within(dialog).getByLabelText("Private task notes")).toHaveValue(
      "Private scratch note",
    );
    failure = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Save task" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Add a study task" }),
      ).not.toBeInTheDocument(),
    );
    const drafts = JSON.parse(
      sessionStorage.getItem(
        `workspace-draft:${user.id}:planner-task-editors`,
      )!,
    );
    expect(drafts.new).toBeUndefined();
    expect(drafts["task-a"]).toEqual(oldDraft);
  });

  it("sends versions for every selected task and waits for actual bulk persistence", async () => {
    let release!: (value: PlannerSnapshot) => void;
    vi.mocked(api).mockImplementation((path, method, body) => {
      if (path === "/planner/bulk") {
        expect(body).toEqual({
          taskIds: ["task-a", "task-b"],
          expectedVersions: { "task-a": 1, "task-b": 2 },
          action: "RESCHEDULE",
          date: "2026-11-20",
        });
        return new Promise((resolve) => {
          release = resolve;
        });
      }
      if (method && method !== "GET")
        return Promise.reject(new Error("Unexpected mutation"));
      return Promise.resolve(readApi(path));
    });
    mount();
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Select Window readings" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Backlog" }));
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select Review concurrency notes" }),
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Bulk action" }), {
      target: { value: "RESCHEDULE" },
    });
    fireEvent.change(screen.getByLabelText("Bulk reschedule date"), {
      target: { value: "2026-11-20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply bulk action" }));
    await waitFor(() => expect(release).toBeTypeOf("function"));
    expect(saved.tasks[0].scheduledDate).toBe("2026-11-16");
    expect(
      screen.getByRole("article", { name: "Review concurrency notes" }),
    ).toBeInTheDocument();
    saved = snapshot({
      tasks: saved.tasks.map((task) => ({
        ...task,
        scheduledDate: "2026-11-20",
        editVersion: task.editVersion + 1,
      })),
    });
    await act(async () => release(saved));
    await waitFor(() =>
      expect(screen.getByText("Your backlog is clear.")).toBeInTheDocument(),
    );
    expect(
      screen.getByLabelText("Select all visible tasks").parentElement,
    ).toHaveTextContent("0 selected");
  });

  it("keeps an empty week navigable and shows a zero-capacity day honestly", async () => {
    saved = snapshot({
      tasks: [],
      overrides: [{ date: "2026-11-16", minutes: 0 }],
    });
    mount("/planner?view=week&week=2026-11-16");
    const week = await screen.findByRole("region", {
      name: "Weekly study schedule",
    });
    expect(within(week).getAllByRole("region")).toHaveLength(7);
    expect(
      within(week).getByRole("region", { name: "2026-11-16" }),
    ).toHaveTextContent("0 / 0 min pending");
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(
      screen.getByRole("heading", { name: "Week of 2026-11-23" }),
    ).toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
  });

  it("preserves a newer date-capacity draft while an earlier save is pending", async () => {
    let release!: (value: PlannerSnapshot) => void;
    vi.mocked(api).mockImplementation((path, method, body) => {
      if (path === "/planner/overrides/2026-11-17") {
        expect(body).toEqual({ minutes: 0, expectedPreferencesVersion: 2 });
        return new Promise((resolve) => {
          release = resolve;
        });
      }
      if (path === "/planner/overrides/2026-11-20") {
        expect(body).toEqual({ minutes: 60, expectedPreferencesVersion: 3 });
        saved = snapshot({
          preferencesVersion: 4,
          overrides: [...saved.overrides, { date: "2026-11-20", minutes: 60 }],
        });
        return Promise.resolve(saved);
      }
      if (method && method !== "GET")
        return Promise.reject(new Error("Unexpected mutation"));
      return Promise.resolve(readApi(path));
    });
    mount();
    await screen.findByRole("article", { name: "Window readings" });
    const date = screen.getByLabelText("Exception date");
    const minutes = screen.getByLabelText("Available minutes on date");
    fireEvent.change(date, { target: { value: "2026-11-17" } });
    fireEvent.click(screen.getByRole("button", { name: "Save date capacity" }));
    await waitFor(() => expect(release).toBeTypeOf("function"));
    expect(date).toBeEnabled();
    expect(minutes).toBeEnabled();
    fireEvent.change(date, { target: { value: "2026-11-20" } });
    fireEvent.change(minutes, { target: { value: "60" } });
    saved = snapshot({
      preferencesVersion: 3,
      overrides: [{ date: "2026-11-17", minutes: 0 }],
    });
    await act(async () => release(saved));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save date capacity" }),
      ).toBeEnabled(),
    );
    expect(date).toHaveValue("2026-11-20");
    expect(minutes).toHaveValue(60);
    expect(
      JSON.parse(
        sessionStorage.getItem(
          `workspace-draft:${user.id}:planner-date-capacity`,
        )!,
      ),
    ).toEqual({ date: "2026-11-20", minutes: 60 });
    fireEvent.click(screen.getByRole("button", { name: "Save date capacity" }));
    await waitFor(() => expect(date).toHaveValue(""));
    expect(minutes).toHaveValue(0);
    expect(saved.overrides).toEqual([
      { date: "2026-11-17", minutes: 0 },
      { date: "2026-11-20", minutes: 60 },
    ]);
  });

  it("remounts owner-scoped preferences and never renders the previous account's private tasks", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    clients.push(client);
    const page = render(wrapper(user, client));
    await screen.findByRole("article", { name: "Window readings" });
    fireEvent.change(screen.getByLabelText("Minutes per available day"), {
      target: { value: "77" },
    });
    let release!: (value: PlannerSnapshot) => void;
    vi.mocked(api).mockImplementation((path) =>
      path === "/planner"
        ? new Promise((resolve) => {
            release = resolve;
          })
        : Promise.resolve(readApi(path)),
    );
    page.rerender(
      wrapper({ ...user, id: "planner-b", displayName: "Planner B" }, client),
    );
    expect(
      screen.queryByRole("article", { name: "Window readings" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Private reminder")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Minutes per available day")).toHaveValue(30);
    await waitFor(() => expect(release).toBeTypeOf("function"));
    await act(async () => release(snapshot({ tasks: [], minutesPerDay: 90 })));
    await waitFor(() =>
      expect(screen.getByLabelText("Minutes per available day")).toHaveValue(
        90,
      ),
    );
    expect(
      JSON.parse(
        sessionStorage.getItem(
          `workspace-draft:${user.id}:planner-preferences-v2`,
        )!,
      ).value.minutesPerDay,
    ).toBe(77);
  });

  it("refreshes at a profile-local midnight without silently generating or moving tasks", async () => {
    let day = "2026-12-31";
    vi.spyOn(time, "localToday").mockImplementation(() => day);
    let tick: (() => void) | undefined;
    const nativeInterval = window.setInterval.bind(window);
    vi.spyOn(window, "setInterval").mockImplementation(
      (handler, delay, ...args) => {
        if (delay === 60_000) {
          tick = handler as () => void;
          return 123 as unknown as ReturnType<typeof window.setInterval>;
        }
        return nativeInterval(handler, delay, ...args) as unknown as ReturnType<
          typeof window.setInterval
        >;
      },
    );
    saved = snapshot({ today: day, targetDate: "2027-01-28" });
    mount();
    await screen.findByRole("article", { name: "Window readings" });
    const before = vi
      .mocked(api)
      .mock.calls.filter(([path]) => path === "/planner").length;
    day = "2027-01-01";
    saved = { ...saved, today: day };
    await act(async () => {
      tick?.();
    });
    await waitFor(() =>
      expect(
        vi.mocked(api).mock.calls.filter(([path]) => path === "/planner"),
      ).toHaveLength(before + 1),
    );
    expect(time.localToday).toHaveBeenCalledWith("Pacific/Kiritimati");
    expect(
      vi
        .mocked(api)
        .mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
    expect(saved.tasks[0].scheduledDate).toBe("2026-11-16");
  });

  it("aborts an in-flight private calendar export when its account workspace unmounts", async () => {
    let finish!: (response: Response) => void;
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_path: string, options: RequestInit) => {
        signal = options.signal as AbortSignal;
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const page = mount();
    await screen.findByRole("article", { name: "Window readings" });
    fireEvent.click(
      screen.getByRole("button", { name: "Export calendar (.ics)" }),
    );
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(fetch).toHaveBeenCalledWith(
      "/api/planner/calendar.ics",
      expect.objectContaining({ credentials: "same-origin", signal }),
    );
    page.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () =>
      finish(new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n")),
    );
    expect(click).not.toHaveBeenCalled();
  });
});
