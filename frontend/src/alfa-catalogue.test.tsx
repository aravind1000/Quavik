import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  AlfaCatalogue,
  type AlfaProblem,
  type AlfaRun,
  type AlfaStatus,
} from "./alfa-catalogue";
import { api } from "./api";
import { SessionContext } from "./ui";
import type { PracticeSubject } from "./dsa-types";
import type { User } from "./types";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: vi.fn(),
}));
const root = "/admin/problem-sources/alfa";
const admin: User = {
  id: "provider-admin",
  displayName: "Editor",
  email: "admin@example.test",
  role: "ADMIN",
  timezone: "UTC",
};
const clients: QueryClient[] = [];
function run(state: AlfaRun["state"] = "RUNNING"): AlfaRun {
  return {
    id: "run-one",
    state,
    fetched: 25,
    expectedTotal: 125,
    cursor: 25,
    pageSize: 25,
    attempts: 1,
    message: "Recorded provider response.",
    nextAttemptAt: null,
    startedAt: "2026-11-05T10:00:00Z",
    updatedAt: "2026-11-05T10:01:00Z",
    completedAt: null,
  };
}
function status(current: AlfaRun | null = null): AlfaStatus {
  return {
    provider: "Alfa",
    baseUrl: "https://alfa.example.test",
    sourceUrl: "https://github.com/example/public-source",
    canSync: !current || ["COMPLETE", "CANCELLED"].includes(current.state),
    catalogue: {
      total: 125,
      DSA: 125,
      SQL: 0,
      premium: 4,
      updatedAt: "2026-11-05T10:00:00Z",
    },
    run: current,
  };
}
function row(index: number, subject: PracticeSubject = "DSA"): AlfaProblem {
  return {
    id: "staged-question-" + index,
    externalId: String(index + 1),
    title: subject + " staged question " + index,
    slug: "staged-question-" + index,
    url: "https://leetcode.com/problems/staged-question-" + index + "/",
    difficulty: index % 2 ? "Medium" : "Easy",
    topic: subject === "SQL" ? "Joins" : "Arrays",
    tags: [{ slug: "arrays", name: "Arrays" }],
    subject,
    externalPremium: index === 1,
    syncedAt: "2026-11-05T10:00:00Z",
    selectedInLibrary: false,
    libraryId: null,
  };
}
function metadataPage(path: string, count = 125) {
  const url = new URL(path, "https://app.example.test"),
    subject = url.searchParams.get("subject") as PracticeSubject,
    page = Number(url.searchParams.get("page") ?? 0),
    q = url.searchParams.get("q") ?? "",
    difficulty = url.searchParams.get("difficulty") ?? "",
    premium = url.searchParams.get("premium");
  const rows = Array.from({ length: count }, (_, index) =>
    row(index, subject),
  ).filter(
    (item) =>
      (!q || item.title.includes(q)) &&
      (!difficulty || item.difficulty === difficulty) &&
      (premium === "premium"
        ? item.externalPremium
        : premium === "free"
          ? !item.externalPremium
          : true),
  );
  return {
    items: rows.slice(page * 25, (page + 1) * 25),
    total: rows.length,
    page,
    size: 25,
  };
}
function tree(
  subject: PracticeSubject,
  client: QueryClient,
  account: User | null = admin,
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionContext.Provider value={{ user: account }}>
          <AlfaCatalogue subject={subject} />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function mount(subject: PracticeSubject = "DSA", account: User | null = admin) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  return { ...render(tree(subject, client, account)), client };
}
function writes() {
  return vi.mocked(api).mock.calls.filter(([, method]) => method === "POST");
}
beforeEach(() => {
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path) =>
      path === root + "/status" ? status() : metadataPage(path),
    );
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("real Alfa staging controls", () => {
  it("requires administrator authorization before reading provider data", () => {
    mount("DSA", { ...admin, role: "LEARNER" });
    expect(
      screen.queryByRole("heading", { name: "Alfa problem catalogue" }),
    ).not.toBeInTheDocument();
    expect(api).not.toHaveBeenCalled();
  });
  it("shows staged counts and attributed metadata without publishing or fetching from the provider in the browser", async () => {
    mount();
    await screen.findByText("DSA staged question 0");
    expect(screen.getByLabelText("Staged catalogue counts")).toHaveTextContent(
      "Staged records125",
    );
    expect(
      screen.getByRole("link", { name: "Source project" }),
    ).toHaveAttribute("href", "https://github.com/example/public-source");
    expect(
      screen.getByText("LeetCode Premium", { selector: ".alfa-premium" }),
    ).toHaveAttribute(
      "title",
      expect.stringContaining("separate LeetCode Premium"),
    );
    expect(
      screen.getByRole("button", { name: "Import selected as drafts" }),
    ).toBeDisabled();
    expect(writes()).toHaveLength(0);
    expect(
      vi.mocked(api).mock.calls.every(([path]) => path.startsWith(root)),
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Sync Alfa catalogue" }),
    );
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(root + "/sync", "POST", {}),
    );
    expect(
      writes().some(
        ([path]) => path.includes("/publish") || path.endsWith("/import"),
      ),
    ).toBe(false);
  });
  it("keeps selection across pages, enforces 100 rows, and imports only selected metadata as drafts", async () => {
    vi.mocked(api).mockImplementation(async (path, method, body) =>
      method === "POST"
        ? {
            created: (body as { ids: string[] }).ids.length,
            unchanged: 0,
            updated: 0,
            dryRun: false,
            items: [],
          }
        : path === root + "/status"
          ? status()
          : metadataPage(path),
    );
    mount();
    for (let page = 0; page < 4; page++) {
      await screen.findByText("DSA staged question " + page * 25);
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: "Select this page of staged problems",
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Next staged page" }));
    }
    await screen.findByText("DSA staged question 100");
    expect(
      screen.getByRole("checkbox", {
        name: "Select staged DSA staged question 100",
      }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Select this page of staged problems",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Select up to 100",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Import selected as drafts" }),
    );
    await waitFor(() => expect(writes()).toHaveLength(1));
    const [path, method, body] = writes()[0];
    expect(path).toBe(root + "/import");
    expect(method).toBe("POST");
    expect((body as { subject: string }).subject).toBe("DSA");
    expect((body as { ids: string[] }).ids).toHaveLength(100);
    expect(new Set((body as { ids: string[] }).ids).size).toBe(100);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "100 draft records created; 0 already in the library. Nothing was published automatically.",
    );
  });
  it("preserves newer selections during a delayed import and keeps SQL subject links and requests scoped", async () => {
    let finish!: (value: unknown) => void;
    vi.mocked(api).mockImplementation((path, method) =>
      method === "POST"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(
            path === root + "/status" ? status() : metadataPage(path, 3),
          ),
    );
    const view = mount("SQL");
    await screen.findByText("SQL staged question 0");
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Select staged SQL staged question 0",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Import selected as drafts" }),
    );
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Select staged SQL staged question 1",
      }),
    );
    await act(async () =>
      finish({
        created: 1,
        updated: 0,
        unchanged: 0,
        dryRun: false,
        items: [],
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Import selected as drafts" }),
      ).toBeEnabled(),
    );
    expect(
      screen.getByRole("checkbox", {
        name: "Select staged SQL staged question 1",
      }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", {
        name: "Select staged SQL staged question 0",
      }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("link", { name: "Review SQL library drafts" }),
    ).toHaveAttribute("href", "/admin?section=sql&sqlTab=problems");
    expect(writes()[0][2]).toEqual({
      subject: "SQL",
      ids: ["staged-question-0"],
    });
    view.rerender(tree("DSA", view.client));
    await screen.findByText("DSA staged question 0");
    expect(
      screen.getByRole("checkbox", {
        name: "Select staged DSA staged question 1",
      }),
    ).not.toBeChecked();
  });
  it("retains the existing catalogue and selection when an import fails", async () => {
    vi.mocked(api).mockImplementation(async (path, method) => {
      if (method === "POST")
        throw new Error("Import was rejected; no drafts were created.");
      return path === root + "/status" ? status() : metadataPage(path, 2);
    });
    mount();
    await screen.findByText("DSA staged question 0");
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Select staged DSA staged question 0",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Import selected as drafts" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Import was rejected",
    );
    expect(
      screen.getByRole("checkbox", {
        name: "Select staged DSA staged question 0",
      }),
    ).toBeChecked();
    expect(screen.getByText("DSA staged question 1")).toBeInTheDocument();
    expect(
      screen.queryByText(/draft records created;/),
    ).not.toBeInTheDocument();
  });
  it("honors retry-after on failed jobs and never offers manual resume for automatic WAITING retries", async () => {
    let current = run("FAILED");
    current.nextAttemptAt = new Date(Date.now() + 60000).toISOString();
    vi.mocked(api).mockImplementation(async (path, method) =>
      method === "POST"
        ? current
        : path === root + "/status"
          ? status(current)
          : metadataPage(path, 1),
    );
    mount();
    await screen.findByText("DSA staged question 0");
    expect(screen.getByRole("button", { name: "Resume sync" })).toBeDisabled();
    expect(writes()).toHaveLength(0);
    current = {
      ...current,
      nextAttemptAt: new Date(Date.now() - 1000).toISOString(),
    };
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh sync status" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Resume sync" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Resume sync" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        root + "/sync/run-one/resume",
        "POST",
        {},
      ),
    );
    current = {
      ...current,
      state: "WAITING",
      nextAttemptAt: new Date(Date.now() + 60000).toISOString(),
    };
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh sync status" }),
    );
    await screen.findByRole("button", { name: "Cancel sync" });
    expect(
      screen.queryByRole("button", { name: "Resume sync" }),
    ).not.toBeInTheDocument();
  });
  it("polls only active status and stops polling when the run reaches COMPLETE", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let current = run("RUNNING");
    vi.mocked(api).mockImplementation(async (path) =>
      path === root + "/status" ? status(current) : metadataPage(path, 1),
    );
    mount();
    await screen.findByText("DSA staged question 0");
    const count = () =>
      vi.mocked(api).mock.calls.filter(([path]) => path === root + "/status")
        .length;
    const initial = count();
    await act(async () => vi.advanceTimersByTime(3000));
    await waitFor(() => expect(count()).toBeGreaterThan(initial));
    current = { ...current, state: "COMPLETE" };
    await act(async () => vi.advanceTimersByTime(3000));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Cancel sync" }),
      ).not.toBeInTheDocument(),
    );
    const stopped = count();
    await act(async () => vi.advanceTimersByTime(9000));
    expect(count()).toBe(stopped);
  });
});
