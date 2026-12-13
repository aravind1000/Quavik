import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api } from "./api";
import { SessionContext } from "./ui";
import { PrepHubPage, PrepTrackPage } from "./prep-hub";
import {
  durationLabel,
  evidenceState,
  filterModules,
  isAccessible,
  isRecordedComplete,
  learningHref,
  modulePage,
  nextActivity,
  prepArea,
  summarizeItems,
  type PrepItem,
  type PrepProgress,
  type PrepRoadmap,
} from "./prep-hub-model";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: vi.fn(),
}));
function item(
  id: string,
  kind = "DSA",
  status: PrepProgress["status"] = "NOT_STARTED",
): PrepItem {
  return {
    id,
    kind,
    title:
      id === "dsa-window"
        ? "Window readings"
        : id === "dsa-pair"
          ? "Pair ledger"
          : id === "lesson-collections"
            ? "Collection contracts"
            : id === "sql-orders"
              ? "Orders without requests"
              : id === "lab-free"
                ? "Shared reservation"
                : "Cache refresh",
    topic:
      kind === "DSA"
        ? id === "dsa-pair"
          ? "Hashing"
          : "Arrays"
        : kind === "SQL"
          ? "Joins"
          : kind === "LESSON"
            ? "Collections"
            : "Reliability",
    difficulty: "Easy",
    minutes: kind === "INCIDENT" ? 65 : kind === "LESSON" ? 20 : 25,
    access: "FREE",
    locked: false,
    version: 1,
    summary: "An original learning activity.",
    prerequisites: [],
    progress: {
      status,
      contentVersion: status === "NOT_STARTED" ? null : 1,
      updatedAt: null,
      versionChanged: false,
      verified: false,
    },
  };
}
function roadmap(): PrepRoadmap {
  const intro = item("lesson-collections", "LESSON"),
    window = item("dsa-window", "DSA", "READ"),
    pair = item("dsa-pair", "DSA", "SELF_COMPLETED"),
    sql = { ...item("sql-orders", "SQL"), prerequisites: [intro.id] },
    free = item("lab-free", "INCIDENT"),
    paid = { ...item("lab-paid", "INCIDENT"), access: "PACK", locked: true };
  const sections = [
    {
      id: "foundations",
      title: "Data foundations",
      description: "Begin with collections and data reasoning.",
      items: [intro, window, pair],
    },
    {
      id: "database",
      title: "Database boundaries",
      description: "Read relational data precisely.",
      items: [sql],
    },
    {
      id: "investigations",
      title: "Incident investigations",
      description: "Investigate an invariant with controlled evidence.",
      items: [free, paid],
    },
  ];
  return {
    id: "backend-route",
    title: "A connected backend route",
    description: "An authored order across concepts and investigations.",
    sections,
    items: sections.flatMap((section) => section.items),
  };
}
const learner = {
  id: "prep-learner",
  email: "prep@example.test",
  displayName: "Prep learner",
  timezone: "Asia/Kolkata",
  role: "LEARNER",
};
function HistoryControls() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <output data-testid="route-location">
        {location.pathname + location.search}
      </output>
      <button onClick={() => navigate(-1)}>Back in history</button>
    </div>
  );
}
function mount(path = "/prep", signedIn = false) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <SessionContext.Provider value={{ user: signedIn ? learner : null }}>
          <HistoryControls />
          <Routes>
            <Route path="/prep" element={<PrepHubPage />} />
            <Route path="/prep/:sectionId" element={<PrepTrackPage />} />
          </Routes>
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/dashboard"
      ? { today: "2026-11-05", timezone: "Asia/Kolkata", todayTasks: [] }
      : roadmap(),
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("honest roadmap model", () => {
  it("requires current trusted proof for verified progress, independent of retained row status", () => {
    const plain = item("plain");
    for (const status of ["READ", "NOT_STARTED", "VERIFIED"] as const) {
      const current = {
        ...plain,
        progress: {
          ...plain.progress!,
          status,
          contentVersion: 0,
          versionChanged: true,
          verified: true,
        },
      };
      expect(evidenceState(current)).toBe("VERIFIED");
      expect(isRecordedComplete(current)).toBe(true);
    }
    expect(evidenceState(item("unproved", "DSA", "VERIFIED"))).toBe(
      "UNVERIFIED",
    );
    expect(isRecordedComplete(item("unproved", "DSA", "VERIFIED"))).toBe(false);
  });
  it("never treats a page read, stale completion, or missing progress as current completion", () => {
    expect(isRecordedComplete(item("read", "LESSON", "READ"))).toBe(false);
    const stale = {
      ...item("old", "DSA", "SELF_COMPLETED"),
      progress: {
        ...item("old").progress!,
        status: "SELF_COMPLETED" as const,
        versionChanged: true,
      },
    };
    expect(evidenceState(stale)).toBe("EARLIER_VERSION");
    expect(isRecordedComplete(stale)).toBe(false);
    const missing = { ...item("missing"), progress: undefined };
    expect(evidenceState(missing)).toBe("UNKNOWN");
    expect(summarizeItems([missing]).progressKnown).toBe(false);
    expect(isRecordedComplete(item("self", "DESIGN", "SELF_COMPLETED"))).toBe(
      true,
    );
    expect(isRecordedComplete(item("check", "LESSON", "CHECK_PASSED"))).toBe(
      true,
    );
  });
  it("derives unique counts, topics and duration while preserving authored order and category filtering", () => {
    const data = roadmap();
    const dsa = filterModules(data.sections, "DSA", "");
    expect(dsa.map((section) => section.id)).toEqual(["foundations"]);
    expect(dsa[0].items.map((activity) => activity.id)).toEqual([
      "dsa-window",
      "dsa-pair",
    ]);
    expect(summarizeItems([...dsa[0].items, dsa[0].items[0]])).toMatchObject({
      items: 2,
      topics: 2,
      minutes: 50,
      completed: 1,
      selfMarked: 1,
      verified: 0,
      read: 1,
    });
    expect(durationLabel(1350)).toBe("22 h 30 min");
    expect(durationLabel(0, false)).toBe("Duration unavailable");
  });
  it("matches real module, activity, and topic text without replacing the curriculum", () => {
    const data = roadmap();
    expect(
      filterModules(data.sections, "DSA", "foundations")[0].items,
    ).toHaveLength(2);
    expect(
      filterModules(data.sections, "DSA", "hashing")[0].items.map(
        (activity) => activity.id,
      ),
    ).toEqual(["dsa-pair"]);
    expect(filterModules(data.sections, "SQL", "orders")[0].id).toBe(
      "database",
    );
    expect(filterModules(data.sections, "DSA", "orders")).toEqual([]);
    expect(prepArea("unsupported-course")).toBe("DSA");
  });
  it("clamps pagination after filtering or catalogue refresh and does not duplicate cards", () => {
    const modules = Array.from({ length: 13 }, (_, id) => ({ id }));
    expect(modulePage(modules, 1).items.map((value) => value.id)).toEqual([
      6, 7, 8, 9, 10, 11,
    ]);
    expect(modulePage(modules, 999)).toMatchObject({
      page: 2,
      totalPages: 3,
      items: [{ id: 12 }],
    });
    expect(modulePage(modules.slice(0, 2), 2)).toMatchObject({
      page: 0,
      totalPages: 1,
    });
    expect(modulePage([], Number.NaN)).toMatchObject({ page: 0, items: [] });
  });
  it("routes by actual content kind, respects paid access, and uses accurate start/resume labels", () => {
    const data = roadmap();
    expect(learningHref(data.items[4])).toBe("/labs/lab-free");
    expect(learningHref(data.items[3])).toBe("/content/sql-orders");
    expect(isAccessible(data.items[5])).toBe(false);
    expect(isAccessible({ ...data.items[5], locked: undefined })).toBe(false);
    expect(isAccessible({ ...data.items[5], locked: false })).toBe(true);
    expect(nextActivity(data.sections[0].items.slice(1))?.label).toBe(
      "Resume learning",
    );
    expect(nextActivity([data.items[5]])).toBeNull();
    expect(
      nextActivity([{ ...item("unknown"), progress: undefined }])?.label,
    ).toBe("Open activity");
  });
});

describe("Prep Hub workflows", () => {
  it("shows only actual modules with derived metadata and an honest guest planner", async () => {
    mount();
    const card = await screen.findByRole("article", {
      name: "Data foundations",
    });
    expect(within(card).getByText("2 activities")).toBeInTheDocument();
    expect(within(card).getByText("2 topics")).toBeInTheDocument();
    expect(within(card).getByText("50 min")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Explore Data foundations" }),
    ).toHaveAttribute("href", "/prep/foundations?area=DSA");
    expect(
      screen.getByRole("link", { name: "Practice catalogue" }),
    ).toHaveAttribute("href", "/dsa");
    expect(
      screen.getByRole("link", { name: "Sign in to plan" }),
    ).toHaveAttribute("href", "/login");
    expect(api).not.toHaveBeenCalledWith("/dashboard");
    expect(screen.queryByText(/recorded completions/)).not.toBeInTheDocument();
    expect(document.querySelectorAll("main")).toHaveLength(0);
  });

  it("keeps subjects and search in the URL and restores the subject through history", async () => {
    mount();
    await screen.findByRole("article", { name: "Data foundations" });
    fireEvent.click(screen.getByRole("tab", { name: "SQL" }));
    expect(screen.getByTestId("route-location")).toHaveTextContent(
      "/prep?area=SQL",
    );
    expect(
      screen.getByRole("article", { name: "Database boundaries" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Data foundations" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back in history" }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "DSA" })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search roadmap modules" }),
      { target: { value: "pair" } },
    );
    expect(screen.getByTestId("route-location")).toHaveTextContent("q=pair");
    expect(
      within(
        screen.getByRole("article", { name: "Data foundations" }),
      ).getByText("1 activities"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Showing matching activities. Clear the search to see full modules.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      within(
        screen.getByRole("article", { name: "Data foundations" }),
      ).getByText("2 activities"),
    ).toBeInTheDocument();
  });

  it("supports keyboard subject selection without creating extra tab stops", async () => {
    mount();
    const dsa = await screen.findByRole("tab", { name: "DSA" });
    fireEvent.keyDown(dsa, { key: "ArrowRight" });
    expect(screen.queryByRole("tab", { name: "Java & backend" })).toBeNull();
    expect(screen.getByRole("tab", { name: "SQL" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "SQL" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(screen.getByRole("tab", { name: "All subjects" })).toHaveFocus();
    expect(
      screen
        .getAllByRole("tab")
        .filter((tab) => tab.getAttribute("tabindex") === "0"),
    ).toHaveLength(1);
  });

  it("retains the complete authored order and descriptions in the full roadmap view", async () => {
    mount("/prep?area=ALL&view=roadmap");
    await screen.findByRole("heading", { name: "A connected backend route" });
    const sections = document.querySelectorAll(".lr-prep-roadmap-section");
    expect(
      [...sections].map((section) => section.querySelector("h2")?.textContent),
    ).toEqual([
      "Data foundations",
      "Database boundaries",
      "Incident investigations",
    ]);
    expect(
      screen.getByText("An authored order across concepts and investigations."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Module cards" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "See pack for Cache refresh" }),
    ).toHaveAttribute("href", "/pricing");
  });

  it("uses stable detail IDs, actual prerequisite links, and explicit paid access actions", async () => {
    const first = mount("/prep/database?area=SQL");
    const ordered = await screen.findByRole("list", {
      name: "Ordered activities",
    });
    expect(
      within(ordered).getByRole("link", {
        name: "Orders without requests",
      }),
    ).toHaveAttribute("href", "/content/sql-orders");
    expect(
      within(ordered).getByRole("link", { name: /Collection contracts/ }),
    ).toHaveAttribute("href", "/content/lesson-collections");
    expect(within(ordered).getByText("Recommended first")).toBeInTheDocument();
    first.unmount();
    mount("/prep/investigations?area=INCIDENT");
    await screen.findByRole("list", { name: "Ordered activities" });
    expect(
      screen.getByRole("link", { name: "See pack for Cache refresh" }),
    ).toHaveAttribute("href", "/pricing");
    expect(
      screen.queryByRole("link", { name: "Cache refresh" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Shared reservation" }),
    ).toHaveAttribute("href", "/labs/lab-free");
  });

  it("opens every subject in a module when its stable link has no filter", async () => {
    mount("/prep/database");
    const ordered = await screen.findByRole("list", {
      name: "Ordered activities",
    });
    expect(
      within(ordered).getByRole("link", { name: "Orders without requests" }),
    ).toHaveAttribute("href", "/content/sql-orders");
    expect(screen.getByRole("tab", { name: "All subjects" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("does not invent zero completion when progress metadata is unavailable", async () => {
    const data = roadmap();
    data.sections.forEach((section) =>
      section.items.forEach((activity) => {
        delete activity.progress;
      }),
    );
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/dashboard"
        ? { today: "2026-11-05", timezone: "Asia/Kolkata", todayTasks: [] }
        : data,
    );
    mount("/prep", true);
    await screen.findByText(
      "Saved progress is not available for this module yet.",
    );
    expect(
      screen.queryByText(/0 \/ 2 recorded completions/),
    ).not.toBeInTheDocument();
    expect(document.querySelector(".lr-prep-module-progress")).toBeNull();
  });

  it("shows actual pending tasks on the server's date with honest unknown and paid routes", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/dashboard"
        ? {
            today: "2027-01-01",
            timezone: "Pacific/Kiritimati",
            todayTasks: [
              {
                id: "task-sql",
                contentId: "sql-orders",
                title: "Orders without requests",
                minutes: 25,
                status: "PENDING",
              },
              {
                id: "task-paid",
                contentId: "lab-paid",
                title: "Cache refresh",
                minutes: 65,
                status: "PENDING",
              },
              {
                id: "task-other",
                contentId: "unlinked-content",
                title: "Retained planner task",
                minutes: 20,
                status: "PENDING",
              },
              {
                id: "task-personal",
                contentId: null,
                title: "Review my notes",
                kind: "CUSTOM",
                available: true,
                minutes: 15,
                status: "PENDING",
              },
              {
                id: "task-aptitude",
                contentId: null,
                aptitudeSetId: "logical-ordering-practice-1",
                title: "Ordering practice",
                kind: "APTITUDE",
                available: true,
                href: "/aptitude/logical/sets/logical-ordering-practice-1",
                minutes: 6,
                status: "PENDING",
              },
            ],
          }
        : roadmap(),
    );
    mount("/prep", true);
    const aside = screen.getByRole("complementary", { name: "Study planning" });
    await within(aside).findByText("2027-01-01");
    expect(within(aside).getByText("Pacific/Kiritimati")).toBeInTheDocument();
    expect(
      within(aside).getByRole("link", {
        name: "Orders without requests",
      }),
    ).toHaveAttribute("href", "/content/sql-orders");
    expect(
      within(aside).getByRole("link", { name: "Cache refresh" }),
    ).toHaveAttribute("href", "/pricing");
    expect(
      within(aside).getByRole("link", { name: "Retained planner task" }),
    ).toHaveAttribute("href", "/planner");
    expect(
      within(aside).getByRole("link", { name: "Review my notes" }),
    ).toHaveAttribute("href", "/planner");
    expect(
      within(aside).getByRole("link", { name: "Ordering practice" }),
    ).toHaveAttribute(
      "href",
      "/aptitude/logical/sets/logical-ordering-practice-1",
    );
    expect(
      within(aside).getByRole("link", { name: "Open your plan" }),
    ).toHaveAttribute("href", "/planner");
  });

  it("clamps an obsolete page parameter and clearly reports missing stable module IDs", async () => {
    const first = mount("/prep?area=DSA&page=999");
    await screen.findByRole("article", { name: "Data foundations" });
    await waitFor(() =>
      expect(screen.getByTestId("route-location")).not.toHaveTextContent(
        "page=999",
      ),
    );
    first.unmount();
    mount("/prep/not-a-current-module?area=DSA");
    await screen.findByRole("heading", { name: "Module not found" });
    expect(
      screen.getByRole("link", { name: "Browse the current roadmap" }),
    ).toHaveAttribute("href", "/prep");
  });
});
