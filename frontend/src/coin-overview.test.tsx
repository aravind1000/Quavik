import { afterEach, describe, expect, it, vi } from "vitest";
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
import { CoinOverview } from "./coin-overview";
import { api } from "./api";
vi.mock("./api", () => ({ api: vi.fn() }));
const request = vi.mocked(api);
const me = {
  totalCoins: 25,
  availableCoins: 15,
  monthlyCoins: 10,
  studyDays: 5,
  monthlyStudyDays: 2,
  globalRank: 2,
  friendsRank: 1,
  preferences: {
    alias: "steady-learner",
    optedIn: true,
    equippedTitle: null,
    version: 1,
  },
  friendCount: 1,
  pendingChallenges: 2,
};
const entries = [
  {
    publicId: "first",
    alias: "first-learner",
    rank: 1,
    score: 15,
    studyDays: 3,
    title: null,
    isMe: false,
  },
  {
    publicId: "second",
    alias: "steady-learner",
    rank: 2,
    score: 10,
    studyDays: 2,
    title: null,
    isMe: true,
  },
];
const board = {
  top: entries,
  own: entries[1],
  total: 2,
  periodStart: "2026-11-01",
  periodEnd: "2026-12-01",
};
const clients: QueryClient[] = [];
function setup(owner = "first-owner") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  const onOpen = vi.fn();
  const tree = (id: string, closeSignal = false) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CoinOverview
          key={id}
          ownerId={id}
          label="Quavik coins: 25"
          title="Your saved coins"
          closeSignal={closeSignal}
          onOpen={onOpen}
        >
          <span>25</span>
        </CoinOverview>
        <button type="button">Outside control</button>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(tree(owner)), tree, client, onOpen };
}
function success() {
  request.mockImplementation(async (path) =>
    path === "/gamification/me" ? me : board,
  );
}
function open() {
  const trigger = screen.getByRole("button", { name: "Quavik coins: 25" });
  fireEvent.click(trigger);
  return trigger;
}
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  request.mockReset();
});
describe("header coin overview", () => {
  it("does not fetch private ranking data before the overview is opened", () => {
    setup();
    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("shows real balances, ranks, leaderboard and pending challenges without awarding coins", async () => {
    success();
    const view = setup();
    open();
    const dialog = screen.getByRole("dialog", { name: "Your Quavik Coins" });
    expect(
      await within(dialog).findByText("first-learner"),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent("#2");
    expect(dialog).toHaveTextContent("#1");
    expect(dialog).toHaveTextContent("2 pending challenges");
    expect(dialog).toHaveTextContent("Available coins15");
    expect(
      within(dialog).getByRole("link", { name: "View rewards" }),
    ).toHaveAttribute("href", "/rewards");
    expect(
      within(dialog).getByRole("link", { name: /Challenge a friend/ }),
    ).toHaveAttribute("href", "/gamification?tab=challenges");
    expect(request.mock.calls.every((call) => call[1] === undefined)).toBe(
      true,
    );
    expect(view.onOpen).toHaveBeenCalledOnce();
  });
  it("uses close focus, Escape restoration, outside dismissal and mutually exclusive streak state", async () => {
    success();
    const view = setup();
    const trigger = open();
    await screen.findByText("first-learner");
    expect(
      screen.getByRole("button", { name: "Close coin overview" }),
    ).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    open();
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Outside control" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    open();
    view.rerender(view.tree("first-owner", true));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
  it("keeps an opted-out learner unranked and never invents podium rows", async () => {
    request.mockImplementation(async (path) =>
      path === "/gamification/me"
        ? {
            ...me,
            globalRank: null,
            friendsRank: null,
            preferences: { ...me.preferences, optedIn: false, alias: "" },
          }
        : { ...board, top: [], own: null, total: 0 },
    );
    setup();
    open();
    const dialog = screen.getByRole("dialog");
    expect(
      await within(dialog).findByText("Your ranking is private"),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText("Unranked")).toHaveLength(2);
    expect(
      within(dialog).queryByRole("list", { name: "Top learners this month" }),
    ).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent("No learners have joined");
  });
  it("offers a retry after failure and does not replace missing private data with zero", async () => {
    request.mockImplementation(async (path) => {
      if (path === "/gamification/me") throw new Error("Unavailable");
      return board;
    });
    setup();
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Coin overview could not load",
    );
    expect(screen.queryByText("Available coins")).not.toBeInTheDocument();
    success();
    fireEvent.click(
      screen.getByRole("button", { name: "Retry coin overview" }),
    );
    expect(await screen.findByText("Available coins")).toBeInTheDocument();
  });
  it("removes the old account's panel and ignores its delayed response on account change", async () => {
    let finish!: (value: unknown) => void;
    request.mockImplementation((path) =>
      path === "/gamification/me"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(board),
    );
    const view = setup();
    open();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/gamification/me"),
    );
    view.rerender(view.tree("second-owner"));
    finish({
      ...me,
      preferences: { ...me.preferences, alias: "private-first-account" },
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("private-first-account")).not.toBeInTheDocument();
  });
});
