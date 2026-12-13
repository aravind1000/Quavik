import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import {
  ActivityCalendar,
  ProfilePage,
  safeProfileLink,
  type ProfileActivity,
  type ProfileEnvelope,
} from "./profile";
import { SessionContext } from "./ui";
import type { User } from "./types";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: vi.fn(),
}));
const learner: User = {
  id: "profile-a",
  displayName: "Asha Rao",
  email: "private@example.test",
  timezone: "Pacific/Kiritimati",
  role: "LEARNER",
};
function activity(year = 2027): ProfileActivity {
  return {
    year,
    today: `${year}-01-01`,
    timezone: "Pacific/Kiritimati",
    days: [{ date: `${year}-01-01`, count: 2 }],
    activeDays: 1,
    totalActivities: 2,
    currentStreak: 1,
    longestStreak: 1,
    rules: [
      "Only recorded learning actions count. Code drafts and page opens are excluded.",
    ],
  };
}
function envelope(): ProfileEnvelope {
  return {
    isOwner: true,
    profile: {
      displayName: "Asha Rao",
      handle: "asha-rao",
      headline: "Backend developer",
      bio: "Learning deliberately.",
      location: "Bengaluru",
      timezone: "Pacific/Kiritimati",
      githubUrl: "https://github.com/asha-rao",
      linkedinUrl: "",
      websiteUrl: "",
      avatarColor: "BLUE",
      joinedAt: "2026-11-01T12:00:00Z",
      isPublic: false,
      showStats: false,
      showActivity: false,
      version: 0,
    },
    selectedYear: 2027,
    stats: {
      scope: "LIFETIME",
      verified: { dsa: 0, sql: 0, labs: 0, total: 0 },
      selfCompleted: 1,
      knowledgeChecks: 1,
      read: 2,
      submittedAttempts: 1,
      sampleRuns: 1,
      selfReportedLabReports: 1,
      focusSeconds: 75,
      byKind: [
        {
          kind: "DSA",
          total: 20,
          completed: 0,
          verified: 0,
          selfCompleted: 0,
          knowledgeChecks: 0,
          attempted: 1,
        },
        {
          kind: "SQL",
          total: 8,
          completed: 1,
          verified: 0,
          selfCompleted: 0,
          knowledgeChecks: 1,
          attempted: 0,
        },
      ],
      byDifficulty: [
        {
          difficulty: "Easy",
          total: 15,
          completed: 1,
          verified: 0,
          selfCompleted: 1,
          knowledgeChecks: 1,
          attempted: 1,
        },
      ],
      byTopic: [
        {
          topic: "Collections",
          total: 3,
          completed: 1,
          verified: 0,
          selfCompleted: 1,
          knowledgeChecks: 1,
          attempted: 1,
        },
      ],
      rules: [
        "Progress categories are distinct. Current free catalogue denominators exclude unpublished content.",
      ],
    },
    activity: activity(),
    availableYears: [2027, 2026, 2025],
    recentActivity: [],
    caseStudies: [
      {
        title: "A careful local fix",
        url: "/share/safe-opaque-token",
        provenance: "SELF_REPORTED",
        updatedAt: "2027-01-01T01:00:00Z",
        incidentTitle: "The Last Seat",
      },
    ],
    rules: ["Profiles are private until explicitly published."],
  };
}
function privatePreview(): ProfileEnvelope {
  const original = envelope();
  const publicFields = { ...original.profile };
  delete publicFields.timezone;
  delete publicFields.version;
  return {
    isOwner: false,
    preview: true,
    profile: publicFields,
    selectedYear: 2027,
    caseStudies: original.caseStudies,
    rules: original.rules,
  };
}
function tree({
  path = "/profile",
  user = learner,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
}: { path?: string; user?: User | null; client?: QueryClient } = {}) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <SessionContext.Provider value={{ user }}>
          <div className="application-shell">
            <Routes>
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/profile/:handle" element={<ProfilePage />} />
            </Routes>
          </div>
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(0), 0),
  );
  vi.stubGlobal("cancelAnimationFrame", (frame: number) =>
    window.clearTimeout(frame),
  );
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    {},
  ] as unknown as DOMRectList);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("profile information and privacy boundaries", () => {
  it("requires a session for the owner route without querying or showing another user's data", () => {
    render(tree({ user: null }));
    expect(
      screen.getByRole("heading", { name: "Your learning profile" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(api).not.toHaveBeenCalled();
  });

  it("renders actual recorded and self-reported evidence without inventing verified results", async () => {
    vi.mocked(api).mockResolvedValue(envelope());
    render(tree());
    await screen.findByRole("heading", { name: "Asha Rao", level: 1 });
    expect(
      screen.getByRole("img", {
        name: "0 recorded completions out of 20 currently published free items",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("SELF_REPORTED", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("VERIFIED", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy profile link" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("link", { name: "Open public profile" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(learner.email)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Lessons" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "SQL" }));
    expect(
      screen.getByRole("img", {
        name: "1 recorded completions out of 8 currently published free items",
      }),
    ).toBeInTheDocument();
    const sqlSummary = screen
      .getByRole("heading", { name: "SQL progress" })
      .closest("section")!;
    expect(
      within(sqlSummary).getByText("Checks passed", { selector: "dt" })
        .nextElementSibling,
    ).toHaveTextContent("1");
    expect(
      within(sqlSummary).getByText("Verified", { selector: "dt" })
        .nextElementSibling,
    ).toHaveTextContent("0");
    expect(
      within(sqlSummary).getByText("Self-marked", { selector: "dt" })
        .nextElementSibling,
    ).toHaveTextContent("0");
    expect(screen.getByRole("link", { name: "GitHub" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
  });

  it("uses the server's timezone-local default year and preserves a manually selected year on refetch", async () => {
    vi.mocked(api).mockImplementation(async (path) => {
      const result = envelope();
      const requested = new URL(path, "https://example.test").searchParams.get(
        "year",
      );
      if (requested) {
        result.selectedYear = Number(requested);
        result.activity = activity(Number(requested));
      }
      return result;
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(tree({ client }));
    await screen.findByRole("figure", { name: "Learning activity in 2027" });
    expect(api).toHaveBeenCalledWith("/profile/me");
    expect(screen.getByLabelText("Activity year")).toHaveValue("2027");
    fireEvent.change(screen.getByLabelText("Activity year"), {
      target: { value: "2025" },
    });
    await screen.findByRole("figure", { name: "Learning activity in 2025" });
    await client.invalidateQueries();
    expect(screen.getByLabelText("Activity year")).toHaveValue("2025");
    expect(api).toHaveBeenLastCalledWith("/profile/me?year=2025");
  });

  it("previews only the safe DTO and never falls back to the owner's hidden activity or statistics", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path.startsWith("/profile/me/preview") ? privatePreview() : envelope(),
    );
    render(tree());
    await screen.findByRole("figure", { name: "Learning activity in 2027" });
    fireEvent.click(
      screen.getByRole("button", { name: "Preview public profile" }),
    );
    await screen.findByText("The activity calendar is private.");
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Activity year")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit profile" }),
    ).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledWith("/profile/me/preview");
    fireEvent.click(screen.getByRole("button", { name: "Back to my profile" }));
    await screen.findByRole("figure", { name: "Learning activity in 2027" });
  });

  it("renders a public 404 instead of retained graphs when a previously published profile becomes private", async () => {
    const published = { ...envelope(), isOwner: false };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(
      ["profile", "public", "asha-rao", "current"],
      published,
    );
    vi.mocked(api).mockRejectedValue(new ApiError("Not found", 404));
    render(tree({ path: "/profile/ASHA-RAO", user: null, client }));
    await screen.findByRole("heading", { name: "Profile not available" });
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Asha Rao" }),
    ).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledWith("/profiles/asha-rao");
  });

  it("drops cached public profile data and its URL after an explicit private save without revoking case-study links", async () => {
    let current = envelope();
    current.profile = { ...current.profile, isPublic: true };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(["profile", "public", "asha-rao", "current"], current);
    vi.mocked(api).mockImplementation(async (_path, method, body) => {
      if (method === "PUT") {
        current = {
          ...current,
          profile: { ...current.profile, ...(body as object), version: 1 },
        };
      }
      return current;
    });
    render(tree({ client }));
    await screen.findByRole("button", { name: "Make profile private" });
    fireEvent.click(
      screen.getByRole("button", { name: "Make profile private" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Copy profile link" }),
      ).toBeDisabled(),
    );
    expect(
      client.getQueryData(["profile", "public", "asha-rao", "current"]),
    ).toBeUndefined();
    expect(
      screen.queryByRole("link", { name: "Open public profile" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", {
        name: "Read case study: A careful local fix",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Published case studies" }),
    ).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(
      "/profile/me",
      "PUT",
      expect.objectContaining({ expectedVersion: 0, isPublic: false }),
    );
    expect(
      vi.mocked(api).mock.calls.filter((call) => call[1] === "PUT"),
    ).toHaveLength(1);
  });

  it("does not display the previous account's owner data while the new account is loading", async () => {
    let second = false;
    vi.mocked(api).mockImplementation(async () =>
      second ? new Promise(() => {}) : envelope(),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = render(tree({ client }));
    await screen.findByRole("heading", { name: "Asha Rao", level: 1 });
    second = true;
    view.rerender(
      tree({
        user: { ...learner, id: "profile-b", displayName: "Second learner" },
        client,
      }),
    );
    expect(
      screen.queryByRole("heading", { name: "Asha Rao" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
  });
});

describe("profile editing", () => {
  it("keeps privacy false until an explicit version-pinned save, saves all authored fields, and closes the dialog", async () => {
    let current = envelope();
    vi.mocked(api).mockImplementation(async (_path, method, body) => {
      if (method === "PUT")
        current = {
          ...current,
          profile: { ...current.profile, ...(body as object), version: 1 },
        };
      return current;
    });
    render(tree());
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit profile" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit your profile" });
    expect(
      within(dialog).getByRole("checkbox", { name: /^Publish my profile/ }),
    ).not.toBeChecked();
    expect(
      within(dialog).getByRole("checkbox", {
        name: /^Show learning statistics/,
      }),
    ).not.toBeChecked();
    expect(
      within(dialog).getByRole("checkbox", { name: /^Show activity calendar/ }),
    ).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Headline"), {
      target: { value: "Investigating service boundaries" },
    });
    fireEvent.change(screen.getByLabelText("About you"), {
      target: { value: "An original personal introduction." },
    });
    fireEvent.change(screen.getByLabelText("Avatar color"), {
      target: { value: "TEAL" },
    });
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: /^Publish my profile/ }),
    );
    expect(
      vi.mocked(api).mock.calls.filter((call) => call[1] === "PUT"),
    ).toHaveLength(0);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save profile" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(api).toHaveBeenCalledWith(
      "/profile/me",
      "PUT",
      expect.objectContaining({
        expectedVersion: 0,
        headline: "Investigating service boundaries",
        bio: "An original personal introduction.",
        avatarColor: "TEAL",
        isPublic: true,
        showStats: false,
        showActivity: false,
      }),
    );
    expect(sessionStorage.getItem("profile-edit:profile-a")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Open public profile" }),
    ).toHaveAttribute("href", "/profile/asha-rao");
  });

  it("preserves a rejected stale draft and requires an explicit reload before it can be saved again", async () => {
    let current = envelope();
    vi.mocked(api).mockImplementation(async (_path, method) => {
      if (method === "PUT") {
        current = {
          ...current,
          profile: {
            ...current.profile,
            version: 1,
            headline: "Updated elsewhere",
          },
        };
        throw new ApiError("This profile changed. Reload before saving.", 409);
      }
      return current;
    });
    render(tree());
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit profile" }),
    );
    fireEvent.change(screen.getByLabelText("Headline"), {
      target: { value: "My preserved local draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByText("This profile changed. Reload before saving.");
    expect(screen.getByLabelText("Headline")).toHaveValue(
      "My preserved local draft",
    );
    expect(sessionStorage.getItem("profile-edit:profile-a")).toContain(
      "My preserved local draft",
    );
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Reload latest saved profile" }),
    );
    expect(screen.getByLabelText("Headline")).toHaveValue("Updated elsewhere");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeEnabled();
  });

  it("restores focus and keeps an unsaved draft after Escape, while account-scoping the stored fields", async () => {
    vi.mocked(api).mockResolvedValue(envelope());
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(tree());
    const edit = await screen.findByRole("button", { name: "Edit profile" });
    fireEvent.click(edit);
    await waitFor(() =>
      expect(screen.getByLabelText("Display name")).toHaveFocus(),
    );
    fireEvent.change(screen.getByLabelText("Headline"), {
      target: { value: "Unsaved and retained" },
    });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(edit).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(edit);
    expect(screen.getByLabelText("Headline")).toHaveValue(
      "Unsaved and retained",
    );
    expect(sessionStorage.getItem("profile-edit:profile-a")).toContain(
      "Unsaved and retained",
    );
    expect(sessionStorage.getItem("profile-edit:profile-b")).toBeNull();
  });
});

describe("accessible activity calendar", () => {
  it("uses a single tab stop, accurate counts, leap-year days, and bounded day/week keyboard navigation", () => {
    const data = activity(2028);
    data.days = [
      { date: "2028-01-01", count: 2 },
      { date: "2028-02-29", count: 1 },
    ];
    render(<ActivityCalendar activity={data} />);
    const figure = screen.getByRole("figure", {
      name: "Learning activity in 2028",
    });
    expect(within(figure).getAllByRole("button")).toHaveLength(366);
    expect(figure.querySelectorAll("button[tabindex='0']")).toHaveLength(1);
    const start = within(figure).getByRole("button", {
      name: "January 1, 2028: 2 recorded learning actions",
    });
    start.focus();
    fireEvent.keyDown(start, { key: "ArrowRight" });
    const second = within(figure).getByRole("button", {
      name: "January 2, 2028: 0 recorded learning actions",
    });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second, { key: "ArrowDown" });
    expect(
      within(figure).getByRole("button", {
        name: "January 9, 2028: 0 recorded learning actions",
      }),
    ).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    const last = within(figure).getByRole("button", {
      name: "December 31, 2028: 0 recorded learning actions",
    });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "ArrowRight" });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: "Home" });
    expect(start).toHaveFocus();
    expect(figure.querySelectorAll("button[tabindex='0']")).toHaveLength(1);
  });
});

describe("profile social links", () => {
  it.each([
    "javascript:alert(1)",
    "http://example.org",
    "https://user:secret@example.org",
    "https://localhost/profile",
    "https://localhost./profile",
    "https://x.localhost/profile",
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://2130706433/",
  ])("does not follow unsafe destination %s", (url) => {
    expect(safeProfileLink(url)).toBeUndefined();
  });
  it("uses real HTTPS destinations without tracking images", () => {
    expect(safeProfileLink("https://github.com/asha-rao")).toBe(
      "https://github.com/asha-rao",
    );
  });
});
