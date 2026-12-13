import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api } from "./api";
import { SessionContext } from "./ui";
import { RewardsPage } from "./rewards";
import type { User } from "./types";
vi.mock("./api", () => ({ api: vi.fn() }));
const request = vi.mocked(api);
const owner = {
  id: "coin-owner",
  displayName: "Learner",
  role: "LEARNER",
  timezone: "UTC",
  email: "coins@example.test",
} as User;
const rules = {
  ruleId: "STUDY_DAY_V1",
  description:
    "Earn 5 Quavik Coins once per UTC date with retained qualifying study activity.",
  notes: [
    "Streak dates use your current profile timezone; coin award dates always use UTC.",
  ],
  coinsPerActiveDay: 5,
  dateBasis: "UTC",
  maxDatesPerSync: 366,
  syncCooldownSeconds: 10,
};
function setup(user: User | null = owner) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SessionContext.Provider value={{ user }}>
            <RewardsPage />
          </SessionContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}
afterEach(() => {
  cleanup();
  request.mockReset();
});
describe("coin history", () => {
  it("does not read or award a visitor's coins", () => {
    setup(null);
    expect(request).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /Sign in/ })).toBeInTheDocument();
  });
  it("shows genuine zero and preserves saved balance when sync fails", async () => {
    request.mockImplementation(async (path) => {
      if (path === "/rewards/sync")
        throw new Error("Offline; no award confirmed.");
      return {
        balance: 0,
        coinName: "Quavik Coins",
        items: [],
        total: 0,
        page: 0,
        size: 20,
        rules,
      };
    });
    const view = setup();
    expect(
      await screen.findByText("Your first study award is ahead"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Sync study activity" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Offline; no award confirmed.",
    );
    expect(request).toHaveBeenCalledWith("/rewards/sync", "POST");
    expect(
      screen.getByRole("region", { name: "Coin balance" }),
    ).toHaveTextContent("0 Quavik Coins");
    view.client.clear();
  });
  it("uses server awards and cooldown, exposing bounded historical backfill explicitly", async () => {
    let balance = 5;
    request.mockImplementation(async (path) => {
      if (path === "/rewards/sync") {
        balance = 10;
        return {
          awardedCoins: 5,
          awardedDays: 1,
          balance,
          hasMore: true,
          throttled: false,
          retryAfterSeconds: 0,
          rules,
        };
      }
      return {
        balance,
        coinName: "Quavik Coins",
        items: [
          {
            id: "award",
            rewardDate: "2026-11-13",
            amount: 5,
            sourceActivityAt: "2026-11-13T23:50:00Z",
            awardedAt: "2026-11-14T00:01:00Z",
            ruleId: "STUDY_DAY_V1",
          },
        ],
        total: 1,
        page: 0,
        size: 20,
        rules,
      };
    });
    const view = setup();
    await screen.findByText("2026-11-13");
    expect(screen.getByText(/Nov 14, 2026/)).toHaveTextContent("UTC");
    fireEvent.click(
      screen.getByRole("button", { name: "Sync study activity" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Added 5 Quavik Coins for 1 eligible UTC study date.",
    );
    expect(screen.getByRole("button", { name: /Sync in/ })).toBeDisabled();
    expect(screen.getByText(/More historical dates remain/)).toHaveTextContent(
      "366",
    );
    expect(
      screen.getByRole("region", { name: "Coin balance" }),
    ).toHaveTextContent("10 Quavik Coins");
    view.client.clear();
  });
});
