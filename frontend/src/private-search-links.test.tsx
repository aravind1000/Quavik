import {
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
import { api } from "./api";
import { Notes } from "./workspace";
import { ListWorkspace, CodeWorkspace, BugTracker } from "./personal-space";
import { Planner } from "./planner";
import { createSnippetEditor } from "./snippet-drafts";
import { SessionContext } from "./ui";
import type { User } from "./types";
import type { PlannerSnapshot, PlannerTask } from "./planner-types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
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
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
const user: User = {
  id: "private-search-owner",
  displayName: "Practice learner",
  email: "practice@example.test",
  role: "LEARNER",
  timezone: "UTC",
};
const notes = [
  {
    id: "wanted-note",
    contentId: "dsa-window",
    text: "Wanted saved note about a fictional invariant.",
  },
];
const lists = [
  {
    id: "wanted-list",
    title: "Wanted learning list",
    description: "Private ordered activities",
    itemCount: 0,
  },
];
const snippets = [
  {
    id: "wanted-snippet",
    title: "Wanted source snippet",
    language: "JAVA",
    description: "Private source metadata",
    tags: [],
  },
];
const bugs = [
  {
    id: "wanted-bug",
    title: "Wanted investigation",
    description: "A fictional reproduction",
    status: "OPEN",
    rootCause: "",
    resolution: "",
  },
];
const task: PlannerTask = {
  id: "wanted-task",
  contentId: null,
  aptitudeSetId: null,
  title: "Wanted custom planner task",
  kind: "CUSTOM",
  topic: "",
  available: true,
  href: null,
  scheduledDate: null,
  minutes: 20,
  status: "PENDING",
  manual: true,
  priority: "HIGH",
  notes: "A private manual reminder.",
  editVersion: 1,
  completedAt: null,
  createdAt: "2026-11-14T10:00:00Z",
  updatedAt: "2026-11-14T10:00:00Z",
};
const snapshot: PlannerSnapshot = {
  tasks: [task],
  days: "1,3,5",
  minutesPerDay: 60,
  targetDate: "2026-12-14",
  paused: false,
  today: "2026-11-14",
  timezone: "UTC",
  goals: [],
  aptitudeGoals: [],
  weeklyAvailability: Array.from({ length: 7 }, (_, i) => ({
    day: i + 1,
    minutes: [1, 3, 5].includes(i + 1) ? 60 : 0,
  })),
  overrides: [],
  capacityMinutes: 300,
  requiredMinutes: 20,
  shortfallMinutes: 0,
  preferencesVersion: 1,
  readiness: { configured: true, paused: false },
  warnings: [],
};
const clients: QueryClient[] = [];
function server() {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/notes") return notes;
    if (path === "/bookmarks") return [];
    if (path.startsWith("/catalogue?"))
      return { items: [], total: 0, page: 0, size: 100 };
    if (path === "/workspace/lists") return lists;
    if (path === "/workspace/lists/wanted-list")
      return { ...lists[0], contentIds: [], items: [] };
    if (path === "/workspace/snippets") return snippets;
    if (path === "/workspace/bugs") return bugs;
    if (path === "/planner") return snapshot;
    if (path === "/aptitude/catalogue") return { tracks: [] };
    throw new Error("Unexpected private lookup: " + path);
  });
}
function tree(
  component: React.ReactNode,
  route: string,
  client: QueryClient,
  owner = user,
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <SessionContext.Provider value={{ user: owner }}>
          {component}
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function mount(component: React.ReactNode, route: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return { ...render(tree(component, route, client)), client };
}
beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset();
  server();
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
const destinations = [
  {
    name: "notes",
    component: <Notes />,
    route: "/notes?note=wanted-note",
    text: notes[0].text,
  },
  {
    name: "lists",
    component: <ListWorkspace />,
    route: "/lists?list=wanted-list",
    text: lists[0].title,
  },
  {
    name: "snippets",
    component: <CodeWorkspace />,
    route: "/code-workspace?snippet=wanted-snippet",
    text: snippets[0].title,
  },
  {
    name: "bugs",
    component: <BugTracker />,
    route: "/bug-tracker?bug=wanted-bug",
    text: bugs[0].title,
  },
];
describe("private search destinations", () => {
  it.each(destinations)(
    "highlights and focuses the owned $name result without automatically opening its editor",
    async ({ component, route, text }) => {
      mount(component, route);
      const card = (await screen.findByText(text)).closest("article")!;
      expect(card).toHaveAttribute("data-search-target", "true");
      await waitFor(() => expect(card).toHaveFocus());
      expect(screen.getByText(/Search result highlighted/)).toBeVisible();
      expect(
        document.querySelector(".note-editor, .ps-editor"),
      ).not.toBeInTheDocument();
      expect(
        vi
          .mocked(api)
          .mock.calls.some(([path]) =>
            /\/workspace\/(snippets|lists)\/.+/.test(path),
          ),
      ).toBe(false);
      expect(
        vi
          .mocked(api)
          .mock.calls.every(([, method]) => !method || method === "GET"),
      ).toBe(true);
    },
  );

  it("preserves a dirty note editor while highlighting a different saved result and guards replacement", async () => {
    sessionStorage.setItem(
      "workspace-draft:private-search-owner:notes-editor",
      JSON.stringify({
        id: "editing-note",
        contentId: "dsa-window",
        text: "Original saved note",
      }),
    );
    sessionStorage.setItem(
      "workspace-draft:private-search-owner:notes-text",
      JSON.stringify("My newer private note draft must remain open."),
    );
    sessionStorage.setItem(
      "workspace-draft:private-search-owner:notes-content",
      JSON.stringify("dsa-window"),
    );
    mount(<Notes />, "/notes?note=wanted-note");
    await screen.findByText(notes[0].text);
    expect(screen.getByRole("textbox", { name: "Your note" })).toHaveValue(
      "My newer private note draft must remain open.",
    );
    expect(
      within(screen.getByText(notes[0].text).closest("article")!).getByRole(
        "button",
        { name: "Edit" },
      ),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "New note" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Search notes" }), {
      target: { value: "unrelated filter" },
    });
    expect(screen.getByText(notes[0].text)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Search notes" })).toHaveValue(
      "unrelated filter",
    );
  });

  it.each([
    {
      name: "list",
      component: <ListWorkspace />,
      route: "/lists?list=wanted-list",
      key: "personal-lists-editor",
      body: {
        title: "Original list draft",
        description: "Keep this list draft",
        contentIds: [],
      },
      label: "List title",
      value: "Newer unsaved list title",
      text: lists[0].title,
    },
    {
      name: "bug",
      component: <BugTracker />,
      route: "/bug-tracker?bug=wanted-bug",
      key: "personal-bug-editor",
      body: {
        title: "Original bug draft",
        description: "Keep this bug draft",
        status: "INVESTIGATING",
        rootCause: "",
        resolution: "",
      },
      label: "Bug title",
      value: "Newer unsaved investigation title",
      text: bugs[0].title,
    },
  ])(
    "preserves an existing $name form and exposes the requested result without overwriting it",
    async ({ component, route, key, body, label, value, text }) => {
      sessionStorage.setItem(
        "workspace-draft:private-search-owner:" + key,
        JSON.stringify({
          ...body,
          title: value,
          baseline: JSON.stringify(body),
        }),
      );
      mount(component, route);
      await screen.findByText(text);
      expect(screen.getByRole("textbox", { name: label })).toHaveValue(value);
      expect(screen.getByText(text).closest("article")).toHaveAttribute(
        "data-search-target",
        "true",
      );
    },
  );

  it("does not retrieve source or replace a private language draft when a snippet result is requested", async () => {
    const draft = createSnippetEditor({
      title: "Unsaved source draft",
      description: "",
      language: "JAVA",
      code: "class Original {}",
    });
    sessionStorage.setItem(
      "workspace-draft:private-search-owner:personal-code-editor",
      JSON.stringify({ ...draft, code: "class NewerPrivateDraft {}" }),
    );
    mount(<CodeWorkspace />, "/code-workspace?snippet=wanted-snippet");
    await screen.findByText(snippets[0].title);
    expect(screen.getByRole("textbox", { name: "Snippet title" })).toHaveValue(
      "Unsaved source draft",
    );
    expect(
      await screen.findByRole("textbox", { name: "Snippet code" }),
    ).toHaveValue("class NewerPrivateDraft {}");
    expect(
      within(screen.getByText(snippets[0].title).closest("article")!).getByRole(
        "button",
        { name: "Open snippet" },
      ),
    ).toBeDisabled();
    expect(
      vi
        .mocked(api)
        .mock.calls.some(
          ([path]) => path === "/workspace/snippets/wanted-snippet",
        ),
    ).toBe(false);
  });

  it("does not fetch a missing or another account's identifier directly", async () => {
    mount(
      <CodeWorkspace />,
      "/code-workspace?snippet=another-owners-private-id",
    );
    expect(
      await screen.findByText(/not in the saved items loaded for this account/),
    ).toBeVisible();
    expect(
      document.querySelector("[data-search-target]"),
    ).not.toBeInTheDocument();
    expect(vi.mocked(api).mock.calls).toEqual([["/workspace/snippets"]]);
  });

  it("shows a requested backlog task outside the current week and filters without moving it or touching preferences", async () => {
    mount(
      <Planner />,
      "/planner?task=wanted-task&view=week&week=2026-12-07&q=unrelated",
    );
    const card = await screen.findByRole("article", { name: task.title });
    expect(card).toHaveAttribute("data-search-target", "true");
    expect(
      screen.getByRole("region", {
        name: "Requested task outside current view",
      }),
    ).toContainElement(card);
    expect(
      screen.getByText(/outside your current filters or dates/),
    ).toBeVisible();
    const minutes = screen.getByRole("spinbutton", {
      name: "Minutes per available day",
    });
    fireEvent.change(minutes, { target: { value: "111" } });
    expect(minutes).toHaveValue(111);
    expect(
      vi
        .mocked(api)
        .mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
    expect(task.scheduledDate).toBeNull();
  });
});
