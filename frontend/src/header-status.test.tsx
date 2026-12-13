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
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { HeaderStatus, type HeaderSummary } from "./header-status";
import { SessionContext } from "./ui";
import type { User } from "./types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
let sequence = 0;
const clients: QueryClient[] = [];
function account(): User {
  return {
    id: `header-owner-${++sequence}`,
    displayName: "Practice learner",
    email: "practice@example.test",
    role: "LEARNER",
    timezone: "Pacific/Kiritimati",
  };
}
function summary(balance = 25, current = 2): HeaderSummary {
  return {
    coinBalance: balance,
    coinName: "Quavik Coins",
    streak: {
      currentStreak: current,
      longestStreak: 6,
      activeToday: false,
      today: "2026-11-15",
      timezone: "Pacific/Kiritimati",
      rules: [
        "Current streak may end today or yesterday.",
        "Opening a page does not count as study activity.",
      ],
    },
    plan: { label: "Free", productIds: [] },
    rewards: {
      ruleId: "STUDY_DAY_V1",
      coinsPerActiveDay: 5,
      dateBasis: "UTC",
      requiresSync: true,
      description:
        "Five learning points per eligible retained UTC activity date.",
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function tree(
  owner: User | null,
  client: QueryClient,
  planId?: "free" | "quavik-plus" | "quavik-max",
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionContext.Provider value={{ user: owner }}>
          <HeaderStatus planId={planId} />
          <button type="button">Outside control</button>
          <Link to="/planner">Navigate to planner</Link>
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function mount(
  owner: User | null = account(),
  planId?: "free" | "quavik-plus" | "quavik-max",
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return { ...render(tree(owner, client, planId)), client, owner };
}
function successful(value = summary()) {
  request.mockImplementation(async (path) =>
    path === "/rewards/sync" ? { awardedCoins: 0, hasMore: false } : value,
  );
}
beforeEach(() => {
  request.mockReset();
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("account-backed header status", () => {
  it("shows the confirmed Max plan instead of an upgrade and clears it on an owner change", async () => {
    successful();
    const view = mount(account(), "quavik-max");
    expect(screen.getByRole("link", { name: "Your plan" })).toHaveAttribute(
      "href",
      "/pricing",
    );
    expect(screen.getByRole("link", { name: "Your plan" })).toHaveAttribute(
      "title",
      "Quavik Max",
    );
    expect(
      screen.queryByRole("link", { name: /Upgrade/ }),
    ).not.toBeInTheDocument();
    view.rerender(tree(account(), view.client));
    expect(
      screen.queryByRole("link", { name: "Your plan" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: /Upgrade/ }),
    ).toHaveAttribute("href", "/pricing");
    expect(request).not.toHaveBeenCalledWith("/plans/me");
  });
  it("does not fetch or sync visitor data and never invents a visitor balance", () => {
    mount(null);
    expect(
      screen.queryByRole("button", { name: /Quavik coins/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Current streak/ }),
    ).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it("uses loading dashes until bounded sync and a genuine summary arrive, including real plan access", async () => {
    const pending = deferred<unknown>();
    const value = {
      ...summary(0, 0),
      plan: { label: "Incident collection", productIds: ["incident-pack"] },
    };
    request.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(value);
    mount();
    expect(
      screen.getByRole("button", { name: "Quavik coins: loading" }),
    ).toHaveTextContent("—");
    expect(
      screen.getByRole("button", { name: "Current streak: loading" }),
    ).toHaveTextContent("—");
    expect(screen.getByRole("link", { name: /Plans/ })).toHaveAttribute(
      "href",
      "/pricing",
    );
    await act(async () => pending.resolve({ awardedCoins: 0, hasMore: false }));
    const coins = await screen.findByRole("button", {
      name: "Quavik coins: 0",
    });
    expect(coins).toHaveTextContent("0");
    expect(coins).toHaveAttribute("aria-haspopup", "dialog");
    expect(coins).toHaveAccessibleDescription(
      "Learning points; no cash value.",
    );
    expect(screen.getByRole("link", { name: /Access/ })).toHaveAttribute(
      "title",
      "Incident collection",
    );
    expect(request.mock.calls).toEqual([
      ["/rewards/sync", "POST", {}],
      ["/header/mine"],
    ]);
  });

  it("shows exact timezone/today rules in a bounded accessible popover and restores focus on Escape", async () => {
    successful(summary(35, 2));
    mount();
    const button = await screen.findByRole("button", {
      name: "Current streak: 2 days",
    });
    expect(screen.getByRole("link", { name: /Upgrade/ })).toHaveAttribute(
      "title",
      "Free",
    );
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Your practice streak" });
    expect(
      screen.getByRole("button", { name: "Close streak details" }),
    ).toHaveFocus();
    expect(dialog).toHaveTextContent("No qualifying activity recorded today.");
    expect(dialog).toHaveTextContent("2026-11-15");
    expect(dialog).toHaveTextContent("Pacific/Kiritimati");
    expect(dialog).toHaveTextContent(
      "Opening a page does not count as study activity.",
    );
    expect(dialog).toHaveTextContent("Coin rewards use UTC activity dates.");
    expect(
      within(dialog).getByRole("link", { name: "View profile" }),
    ).toHaveAttribute("href", "/profile");
    expect(
      within(dialog).getByRole("link", { name: "Open planner" }),
    ).toHaveAttribute("href", "/planner");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(button);
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Outside control" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("link", { name: "Navigate to planner" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps a failed sync separate from the real saved balance and never fabricates an award", async () => {
    request
      .mockRejectedValueOnce(new ApiError("Sync unavailable", 503))
      .mockResolvedValueOnce(summary(15));
    mount();
    expect(
      await screen.findByRole("button", { name: "Quavik coins: 15" }),
    ).toHaveTextContent("15");
    fireEvent.click(
      screen.getByRole("button", { name: "Current streak: 2 days" }),
    );
    expect(
      screen.getByText(
        /Coin sync could not complete. The displayed balance is saved data/,
      ),
    ).toBeVisible();
    fireEvent.keyDown(document, { key: "Escape" });
    request.mockResolvedValueOnce(summary(15));
    fireEvent.click(
      screen.getByRole("button", { name: "Retry learning status" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Quavik coins: 15" }),
    ).toHaveTextContent("15");
  });

  it("shows unavailable rather than zero when the read model fails and retries honestly", async () => {
    request
      .mockResolvedValueOnce({ awardedCoins: 0 })
      .mockRejectedValueOnce(new ApiError("Read model unavailable", 503));
    mount();
    expect(
      await screen.findByRole("button", { name: "Quavik coins: unavailable" }),
    ).toHaveTextContent("—");
    expect(screen.getByRole("link", { name: /Plans/ })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Quavik coins: 0" }),
    ).not.toBeInTheDocument();
    request.mockResolvedValueOnce(summary(40));
    fireEvent.click(
      screen.getByRole("button", { name: "Retry learning status" }),
    );
    expect(
      await screen.findByRole("button", { name: "Quavik coins: 40" }),
    ).toHaveTextContent("40");
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(1);
  });

  it("cannot display the previous owner's delayed balance after an account switch", async () => {
    const oldSummary = deferred<HeaderSummary>(),
      first = account(),
      second = account();
    request
      .mockResolvedValueOnce({})
      .mockReturnValueOnce(oldSummary.promise)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(summary(70, 4));
    const page = mount(first);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    page.rerender(tree(second, page.client));
    expect(
      await screen.findByRole("button", { name: "Quavik coins: 70" }),
    ).toHaveTextContent("70");
    await act(async () => oldSummary.resolve(summary(999, 99)));
    expect(
      screen.queryByRole("button", { name: "Quavik coins: 999" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Current streak: 4 days" }),
    ).toBeVisible();
    expect(page.client.getQueryData(["header-status", first.id])).toEqual(
      summary(999, 99),
    );
    expect(page.client.getQueryData(["header-status", second.id])).toEqual(
      summary(70, 4),
    );
  });

  it("does not write the new owner's data into the old cache when an old sync finishes late", async () => {
    const oldSync = deferred<unknown>(),
      first = account(),
      second = account();
    request
      .mockReturnValueOnce(oldSync.promise)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(summary(55));
    const page = mount(first);
    page.rerender(tree(second, page.client));
    await screen.findByRole("button", { name: "Quavik coins: 55" });
    await act(async () => oldSync.resolve({}));
    expect(
      request.mock.calls.filter(([path]) => path === "/header/mine"),
    ).toHaveLength(1);
    expect(
      page.client.getQueryData(["header-status", first.id]),
    ).toBeUndefined();
  });

  it("refreshes spendable coins immediately after redemption without another reward sync", async () => {
    successful(summary(5));
    mount();
    await screen.findByRole("button", { name: "Quavik coins: 5" });
    request.mockResolvedValueOnce(summary(0));
    window.dispatchEvent(
      new CustomEvent("quavik:learning-activity", {
        detail: { path: "/goodies/orders" },
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Quavik coins: 0" }),
    ).toBeVisible();
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(1);
  });

  it("refreshes paid access and a later refund immediately without awarding study coins", async () => {
    successful(summary(5));
    mount();
    await screen.findByRole("button", { name: "Quavik coins: 5" });
    request.mockResolvedValueOnce({
      ...summary(5),
      plan: { label: "Incident collection", productIds: ["incident-pack"] },
    });
    window.dispatchEvent(
      new CustomEvent("quavik:learning-activity", {
        detail: { path: "/billing/status" },
      }),
    );
    expect(await screen.findByRole("link", { name: /Access/ })).toHaveAttribute(
      "title",
      "Incident collection",
    );
    request.mockResolvedValueOnce(summary(5));
    window.dispatchEvent(
      new CustomEvent("quavik:learning-activity", {
        detail: { path: "/billing/orders/order-one/reconcile" },
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /Upgrade/ })).toHaveAttribute(
        "title",
        "Free",
      ),
    );
    expect(
      screen.getByRole("button", { name: "Quavik coins: 5" }),
    ).toBeVisible();
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(1);
    expect(
      request.mock.calls.filter(([path]) => path === "/header/mine"),
    ).toHaveLength(3);
  });

  it("re-reads after an in-flight stale balance when a redemption commits", async () => {
    const earlierRead = deferred<HeaderSummary>();
    request
      .mockResolvedValueOnce({})
      .mockReturnValueOnce(earlierRead.promise)
      .mockResolvedValueOnce(summary(0));
    mount();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    window.dispatchEvent(
      new CustomEvent("quavik:learning-activity", {
        detail: { path: "/goodies/orders/order-one/cancel" },
      }),
    );
    await act(async () => earlierRead.resolve(summary(5)));
    expect(
      await screen.findByRole("button", { name: "Quavik coins: 0" }),
    ).toBeVisible();
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(1);
    expect(
      request.mock.calls.filter(([path]) => path === "/header/mine"),
    ).toHaveLength(2);
  });

  it("coalesces activity, focus, route and invalidation refreshes without a sync feedback or hasMore loop", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T10:00:00Z"));
    request.mockImplementation(async (path) => {
      if (path === "/rewards/sync") {
        window.dispatchEvent(
          new CustomEvent("quavik:learning-activity", { detail: { path } }),
        );
        return { awardedCoins: 0, hasMore: true };
      }
      return summary(20);
    });
    const page = mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(1);
    await act(async () => {
      for (let i = 0; i < 8; i++) {
        window.dispatchEvent(
          new CustomEvent("quavik:learning-activity", {
            detail: { path: "/progress/problem-one" },
          }),
        );
        window.dispatchEvent(new Event("focus"));
      }
      await page.client.invalidateQueries();
    });
    fireEvent.click(screen.getByRole("link", { name: "Navigate to planner" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59000);
    });
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(2);
    expect(
      request.mock.calls.filter(([path]) => path === "/header/mine"),
    ).toHaveLength(3);
  });
});
