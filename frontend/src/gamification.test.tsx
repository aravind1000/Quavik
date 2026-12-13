import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { FriendInvitePage, GamificationPage } from "./gamification";
import { SessionContext } from "./ui";
import type { User } from "./types";
import type {
  Challenge,
  FriendRecord,
  GamificationMe,
  InviteMetadata,
  RankingEntry,
} from "./gamification-types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
const user: User = {
  id: "game-owner",
  displayName: "Practice learner",
  email: "private@example.test",
  role: "LEARNER",
  timezone: "UTC",
};
const token = "test_private_invitation_token_0123456789abcdefghijkl";
const friend: FriendRecord = {
  id: "friendship-one",
  friend: { publicId: "public-friend", alias: "study_friend", title: null },
  createdAt: "2026-11-14T10:00:00Z",
};
function makeMe(): GamificationMe {
  return {
    preferences: { version: 0, alias: "", optedIn: false, equippedTitle: null },
    totalCoins: 0,
    availableCoins: 0,
    monthlyCoins: 0,
    studyDays: 0,
    monthlyStudyDays: 0,
    globalRank: null,
    friendsRank: null,
    rankPeriod: "MONTH",
    title: null,
    friendCount: 0,
    pendingChallenges: 0,
    trophies: [
      {
        id: "five-days",
        label: "Five study dates",
        requiredDays: 5,
        currentDays: 0,
        earned: false,
      },
    ],
    titles: [
      {
        id: "STEADY_STARTER",
        label: "Steady starter",
        requiredDays: 5,
        earned: false,
        equipped: false,
      },
      {
        id: "STUDY_ANCHOR",
        label: "Study anchor",
        requiredDays: 60,
        earned: false,
        equipped: false,
      },
    ],
    rules: [
      "One retained eligible UTC study date earns five learning points.",
      "Ranking is optional and does not measure technical skill.",
    ],
  };
}
function challenge(patch: Partial<Challenge> = {}): Challenge {
  return {
    id: "challenge-one",
    title: "A modest shared study goal",
    mode: "DUEL",
    status: "PENDING",
    durationDays: 7,
    goalDays: 3,
    createdAt: "2026-11-14T10:00:00Z",
    invitationExpiresAt: "2026-11-21T10:00:00Z",
    startedAt: null,
    deadlineAt: null,
    completedAt: null,
    progressUpdatedAt: null,
    settled: false,
    winnerPublicId: null,
    reason: null,
    participants: [
      {
        publicId: "public-me",
        alias: "my_alias",
        title: null,
        role: "CHALLENGER",
        isMe: true,
        studyDays: 0,
        goalReached: false,
      },
      {
        ...friend.friend,
        role: "FRIEND",
        isMe: false,
        studyDays: 0,
        goalReached: false,
      },
    ],
    canAccept: false,
    canDecline: false,
    canCancel: true,
    canRefresh: false,
    rules: {
      id: "STUDY_DAYS_V1",
      dateBasis: "UTC",
      description:
        "Retained study evidence after acceptance, before the fixed deadline.",
      notes: [
        "No early winner.",
        "No bonus coins, access or verified code acceptance.",
      ],
    },
    ...patch,
  };
}
let me: GamificationMe;
let ranked: RankingEntry[];
let inviteRows: InviteMetadata[];
let challengeRows: Challenge[];
let failCreate: boolean;
const clients: QueryClient[] = [];
function page<T>(items: T[]) {
  return { items, total: items.length, page: 0, size: 20, hasNext: false };
}
function harness(route: string, client: QueryClient, owner: User | null) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <SessionContext.Provider value={{ user: owner }}>
          <Routes>
            <Route path="/gamification" element={<GamificationPage />} />
            <Route
              path="/friends/invite/:token"
              element={<FriendInvitePage />}
            />
          </Routes>
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function mount(route = "/gamification", owner: User | null = user) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return { ...render(harness(route, client, owner)), client };
}
beforeEach(() => {
  me = makeMe();
  ranked = [];
  inviteRows = [];
  challengeRows = [];
  failCreate = false;
  sessionStorage.clear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  request.mockReset();
  request.mockImplementation(async (path, method, value) => {
    if (path === "/gamification/me") return me;
    if (path === "/gamification/preferences") {
      const body = value as {
        expectedVersion: number;
        alias: string;
        optedIn: boolean;
        equippedTitle: string | null;
      };
      if (body.expectedVersion !== me.preferences.version)
        throw new ApiError("Preferences changed. Reload before saving.", 409);
      me = {
        ...me,
        preferences: {
          version: me.preferences.version + 1,
          alias: body.alias,
          optedIn: body.optedIn,
          equippedTitle: body.equippedTitle,
        },
      };
      return me;
    }
    if (path.startsWith("/gamification/leaderboard?"))
      return {
        period: "MONTH",
        scope: "GLOBAL",
        periodStart: "2026-11-01",
        periodEnd: "2026-12-01",
        today: "2026-11-14",
        entries: ranked,
        top: ranked.slice(0, 5),
        own: me.preferences.optedIn
          ? (ranked.find((entry) => entry.isMe) ?? null)
          : null,
        total: ranked.length,
        page: 0,
        size: 20,
        hasNext: false,
        rules: [
          "Equal scores share ranks.",
          "Month scoring follows rewardDate UTC, including historical sync.",
        ],
      };
    if (path.startsWith("/rewards?"))
      return { balance: me.totalCoins, items: [] };
    if (path.startsWith("/friends?")) return page([friend]);
    if (path.startsWith("/friends/invites?")) return page(inviteRows);
    if (path === "/friends/invites/preview")
      return {
        inviter: friend.friend,
        expiresAt: "2026-11-21T10:00:00Z",
        isOwn: false,
        alreadyFriends: false,
        canAccept: true,
        reason: null,
      };
    if (path === "/friends/invites/accept") return friend;
    if (path === "/friends/invites" && method === "POST") {
      const invite: InviteMetadata = {
        id: "invitation-metadata-one",
        status: "PENDING",
        createdAt: "2026-11-14T10:00:00Z",
        expiresAt: "2026-11-21T10:00:00Z",
        acceptedAt: null,
      };
      inviteRows = [invite];
      return { invite, token, href: "/friends/invite/" + token };
    }
    if (path.startsWith("/challenges?")) return page(challengeRows);
    if (path === "/challenges" && method === "POST") {
      if (failCreate) {
        failCreate = false;
        throw new ApiError("Response lost. The request may have committed.", 0);
      }
      const body = value as {
        mode: Challenge["mode"];
        durationDays: number;
        goalDays: number;
        title: string;
      };
      const created = challenge({
        mode: body.mode,
        durationDays: body.durationDays,
        goalDays: body.goalDays,
        title: body.title || "A modest shared study goal",
      });
      challengeRows = [created];
      return created;
    }
    if (path.endsWith("/refresh")) return challengeRows[0];
    throw new Error("Unexpected unit transport: " + path);
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

describe("honest learning gamification", () => {
  it("renders only actual podium rows, equal ranks at equal heights and the owner's pinned position", async () => {
    me.preferences = {
      version: 2,
      alias: "my_alias",
      optedIn: true,
      equippedTitle: null,
    };
    me.totalCoins = 10;
    ranked = [
      {
        publicId: "public-me",
        alias: "my_alias",
        rank: 1,
        score: 10,
        studyDays: 2,
        title: null,
        isMe: true,
      },
      {
        publicId: "other-public",
        alias: "equal_peer",
        rank: 1,
        score: 10,
        studyDays: 2,
        title: null,
        isMe: false,
      },
      {
        publicId: "third-public",
        alias: "third_peer",
        rank: 3,
        score: 5,
        studyDays: 1,
        title: null,
        isMe: false,
      },
    ];
    mount();
    const first = await screen.findByRole("article", {
      name: "Rank 1: my_alias",
    });
    const tie = screen.getByRole("article", { name: "Rank 1: equal_peer" });
    expect(first.style.getPropertyValue("--qg-podium-height")).toBe(
      tie.style.getPropertyValue("--qg-podium-height"),
    );
    expect(first.style.order).toBe("1");
    expect(tie.style.order).toBe("0");
    expect(document.querySelectorAll(".qg-podium article")).toHaveLength(3);
    expect(screen.getByLabelText("Your pinned ranking")).toHaveTextContent(
      "#1",
    );
    expect(
      screen.getByText(/not coding skill or verified acceptance/),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent(user.email);
  });

  it("keeps zero-score private learners unranked and requires an explicit versioned privacy save", async () => {
    mount();
    const alias = await screen.findByRole("textbox", { name: "Public alias" });
    expect(await screen.findByText("Unranked.")).toBeVisible();
    expect(document.querySelector(".qg-podium article")).toBeNull();
    expect(request.mock.calls.some(([, method]) => method === "PUT")).toBe(
      false,
    );
    fireEvent.change(alias, { target: { value: "my_alias" } });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Show my alias and score on public leaderboards",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save participation" }));
    await waitFor(() => expect(me.preferences.optedIn).toBe(true));
    await waitFor(() => expect(alias).toBeEnabled());
    expect(
      request.mock.calls.find(([, method]) => method === "PUT")?.[2],
    ).toEqual({
      expectedVersion: 0,
      alias: "my_alias",
      optedIn: true,
      equippedTitle: null,
    });
    expect(screen.getByText("Unranked.")).toBeVisible();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Show my alias and score on public leaderboards",
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save participation" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save participation" }));
    await waitFor(() => expect(me.preferences.optedIn).toBe(false));
  });

  it("offers only earned titles and preserves a stale preference draft after a server conflict", async () => {
    me.studyDays = 5;
    me.titles[0].earned = true;
    mount("/gamification?tab=titles");
    const select = await screen.findByRole("combobox", {
      name: "Equipped title",
    });
    expect(
      within(select).getByRole("option", { name: "Steady starter" }),
    ).toBeInTheDocument();
    expect(
      within(select).queryByRole("option", { name: "Study anchor" }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Public alias" }), {
      target: { value: "draft_alias" },
    });
    me = { ...me, preferences: { ...me.preferences, version: 9 } };
    fireEvent.click(screen.getByRole("button", { name: "Save participation" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("textbox", { name: "Public alias" })).toHaveValue(
      "draft_alias",
    );
    expect(screen.getByText("Not earned yet", { exact: true })).toBeVisible();
  });

  it("keeps raw invitation links in memory only and preserves them across in-page tabs", async () => {
    me.preferences = {
      version: 1,
      alias: "my_alias",
      optedIn: false,
      equippedTitle: null,
    };
    mount("/gamification?tab=friends");
    fireEvent.click(
      await screen.findByRole("button", { name: "Create invitation link" }),
    );
    const link = await screen.findByRole("textbox", {
      name: "Private invitation link",
    });
    expect(link).toHaveAttribute("data-sensitive", "invite-link");
    expect(link).toHaveValue(
      window.location.origin + "/friends/invite/" + token,
    );
    expect(
      Object.keys(sessionStorage)
        .map((key) => sessionStorage.getItem(key))
        .join(" "),
    ).not.toContain(token);
    fireEvent.click(screen.getByRole("button", { name: /^Leaderboard$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Friends$/ }));
    expect(
      await screen.findByRole("textbox", { name: "Private invitation link" }),
    ).toHaveValue(window.location.origin + "/friends/invite/" + token);
    fireEvent.click(
      screen.getByRole("button", { name: "Copy invitation link" }),
    );
    await screen.findByRole("button", { name: "Invitation link copied" });
    expect(navigator.clipboard.writeText).toHaveBeenCalledExactlyOnceWith(
      window.location.origin + "/friends/invite/" + token,
    );
  });

  it("previews a token without cache/storage leakage and creates a friendship only after explicit acceptance", async () => {
    me.preferences = {
      version: 1,
      alias: "my_alias",
      optedIn: false,
      equippedTitle: null,
    };
    const view = mount("/friends/invite/" + token);
    await screen.findByText("study_friend");
    expect(
      request.mock.calls.filter(([path]) => path === "/friends/invites/accept"),
    ).toHaveLength(0);
    expect(
      view.client
        .getQueryCache()
        .getAll()
        .map((query) => JSON.stringify(query.queryKey))
        .join(" "),
    ).not.toContain(token);
    expect(
      Object.keys(sessionStorage)
        .map((key) => sessionStorage.getItem(key))
        .join(" "),
    ).not.toContain(token);
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
    expect(
      await screen.findByText("You are now connected with study_friend."),
    ).toBeVisible();
    expect(
      request.mock.calls.find(([path]) => path === "/friends/invites/accept"),
    ).toEqual(["/friends/invites/accept", "POST", { token }]);
    expect(me.preferences.optedIn).toBe(false);
  });

  it("retains an uncertain challenge request UUID and never submits client-computed scores", async () => {
    me.preferences = {
      version: 1,
      alias: "my_alias",
      optedIn: false,
      equippedTitle: null,
    };
    failCreate = true;
    mount("/gamification?tab=challenges");
    fireEvent.click(
      await screen.findByText("Create a study challenge", {
        selector: "summary",
      }),
    );
    await screen.findByRole("option", { name: "study_friend" });
    fireEvent.change(
      screen.getByRole("combobox", { name: "Challenge friend" }),
      { target: { value: friend.id } },
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Challenge mode" }), {
      target: { value: "COOPERATIVE" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Duration in days" }),
      { target: { value: "3" } },
    );
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Study-day goal" }),
      { target: { value: "2" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send challenge" }));
    const retry = await screen.findByRole("button", {
      name: "Retry same challenge request",
    });
    const first = request.mock.calls.find(
      ([path, method]) => path === "/challenges" && method === "POST",
    )?.[2];
    expect(first).toEqual({
      friendshipId: friend.id,
      mode: "COOPERATIVE",
      durationDays: 3,
      goalDays: 2,
      title: "",
      clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
    fireEvent.click(retry);
    await screen.findByText(
      "Challenge invitation sent. Study time starts only after your friend accepts.",
    );
    const creates = request.mock.calls.filter(
      ([path, method]) => path === "/challenges" && method === "POST",
    );
    expect(creates).toHaveLength(2);
    expect(creates[1][2]).toEqual(first);
    expect(
      await screen.findByRole("article", {
        name: "A modest shared study goal",
      }),
    ).toHaveTextContent("Not started.");
    expect(screen.getByText(/They award no bonus coins/)).toBeVisible();
  });

  it("labels draws and frozen history from server outcomes without presenting a winner", async () => {
    challengeRows = [
      challenge({
        id: "settled-draw",
        status: "DRAW",
        startedAt: "2026-11-01T10:00:00Z",
        deadlineAt: "2026-11-08T10:00:00Z",
        completedAt: "2026-11-08T10:00:00Z",
        settled: true,
        reason: "Both participants recorded three qualifying dates.",
        canCancel: false,
      }),
    ];
    mount("/gamification?tab=challenges&challengeFilter=HISTORY");
    const card = await screen.findByRole("article", {
      name: "A modest shared study goal",
    });
    expect(card).toHaveTextContent(
      "Draw. Neither participant is presented as a winner.",
    );
    expect(card).toHaveTextContent(
      "Both participants recorded three qualifying dates.",
    );
    expect(
      within(card).queryByRole("button", { name: "Accept challenge" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Cancel challenge" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(card).getByText("Frozen challenge rules", { selector: "summary" }),
    );
    expect(within(card).getByText("No early winner.")).toBeVisible();
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(
      false,
    );
  });

  it("preserves a guest invitation only in safe auth continuation links and does not preview anonymously", () => {
    mount("/friends/invite/" + token, null);
    const login = screen.getByRole("link", {
      name: "Sign in to preview invitation",
    });
    expect(login.getAttribute("href")).toBe(
      "/login?next=" + encodeURIComponent("/friends/invite/" + token),
    );
    expect(
      screen.getByRole("link", { name: "Create an account" }),
    ).toHaveAttribute(
      "href",
      "/register?next=" + encodeURIComponent("/friends/invite/" + token),
    );
    expect(request).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });
});
