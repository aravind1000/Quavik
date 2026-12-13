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
import { GoodieOrdersPage, GoodiesPage } from "./goodies";
import type {
  Goodie,
  GoodieOrder,
  GoodieRedemption,
  GoodieWallet,
} from "./goodies-types";
import { SessionContext } from "./ui";
import type { User } from "./types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
const owner: User = {
  id: "goodies-owner",
  email: "owner@example.test",
  displayName: "Learner",
  role: "LEARNER",
  timezone: "UTC",
};
function goodie(overrides: Partial<Goodie> = {}): Goodie {
  return {
    id: "pattern-cards",
    version: 1,
    title: "Pattern review cards",
    summary: "Original prompts for a focused review.",
    description:
      "A printable collection of original pattern-review prompts for your own study.",
    category: "DIGITAL",
    priceCoins: 5,
    publication: "PUBLISHED",
    fulfilment: "DIGITAL",
    illustrationId: "CARDS",
    requiresShipping: false,
    stockRemaining: null,
    available: true,
    unavailableReason: null,
    fulfilmentSlaDays: null,
    fulfilmentInstructions: "Download the original HTML kit from your order.",
    sortOrder: 0,
    featured: true,
    ...overrides,
  };
}
function order(overrides: Partial<GoodieOrder> = {}): GoodieOrder {
  return {
    id: "owned-order",
    version: 1,
    productId: "pattern-cards",
    productVersion: 1,
    title: "Pattern review cards",
    priceCoins: 5,
    category: "DIGITAL",
    fulfilment: "DIGITAL",
    illustrationId: "CARDS",
    status: "FULFILLED",
    requiresShipping: false,
    shipping: null,
    fulfilmentSlaDays: null,
    fulfilmentInstructions: "Use your authorized download.",
    fulfilmentNote: "",
    refundReason: "",
    createdAt: "2026-11-14T10:00:00Z",
    updatedAt: "2026-11-14T10:00:00Z",
    processedAt: null,
    fulfilledAt: "2026-11-14T10:00:00Z",
    refundedAt: null,
    downloadedAt: null,
    downloadAvailable: true,
    downloadHref: "/unsafe-untrusted-path",
    canCancel: false,
    provenance: "SERVER_REDEMPTION",
    ...overrides,
  };
}
const wallet = (balance = 5): GoodieWallet => ({
  earnedCoins: 10,
  spentCoins: 10 - balance,
  refundedCoins: 0,
  availableCoins: balance,
  coinName: "Quavik Coins",
  rules: ["No cash value."],
});
let product: Goodie, balance: number, orders: GoodieOrder[];
const clients: QueryClient[] = [];
function createClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  clients.push(client);
  return client;
}
function app(
  user: User | null = owner,
  client = createClient(),
  route = "/goodies",
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <SessionContext.Provider value={{ user }}>
          <Routes>
            <Route path="/goodies" element={<GoodiesPage />} />
            <Route path="/goodies/orders" element={<GoodieOrdersPage />} />
          </Routes>
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const posts = () =>
  request.mock.calls.filter(
    ([path, method]) => path === "/goodies/orders" && method === "POST",
  );
async function openRedemption() {
  const catalogue = await screen.findByRole("region", {
    name: "Goodies catalogue",
  });
  fireEvent.click(
    await within(catalogue).findByRole("button", {
      name: "Redeem " + product.title,
    }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Confirm redemption",
  });
  await within(dialog).findByRole("checkbox");
  return dialog;
}
function confirm(dialog: HTMLElement) {
  fireEvent.click(within(dialog).getByRole("checkbox"));
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Confirm and redeem" }),
  );
}
beforeEach(() => {
  request.mockReset();
  product = goodie();
  balance = 5;
  orders = [];
  localStorage.clear();
  sessionStorage.clear();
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
  request.mockImplementation(async (path, method = "GET") => {
    if (path.startsWith("/goodies?") && method === "GET")
      return {
        items: [product],
        total: 1,
        page: 0,
        size: 12,
        hasNext: false,
        categories: [],
        rules: ["No cash value."],
      };
    if (path === "/goodies/wallet") return wallet(balance);
    if (path === "/goodies/pattern-cards") return { ...product };
    if (path.startsWith("/goodies/orders?") && method === "GET")
      return {
        items: orders,
        total: orders.length,
        page: 0,
        size: 20,
        hasNext: false,
      };
    if (path === "/goodies/orders" && method === "POST") return order();
    throw new Error("Unexpected test endpoint: " + path);
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

describe("Goodies store", () => {
  it("lets visitors browse real products without fabricating a wallet or enabling coming-soon redemptions", async () => {
    product = goodie({
      publication: "COMING_SOON",
      available: false,
      priceCoins: null,
      featured: false,
      fulfilment: "MANUAL",
      category: "MERCHANDISE",
      stockRemaining: null,
    });
    render(app(null));
    expect(
      await screen.findByRole("heading", { name: product.title }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Coming soon" })).toBeDisabled();
    expect(screen.getByText("Price to be announced")).toBeVisible();
    expect(
      screen.getByRole("link", { name: /Sign in to redeem/ }),
    ).toHaveAttribute("href", "/login?next=%2Fgoodies");
    expect(
      request.mock.calls.some(([path]) => path === "/goodies/wallet"),
    ).toBe(false);
    expect(posts()).toHaveLength(0);
  });
  it("shows the actual available balance and shortfall without posting an unaffordable redemption", async () => {
    balance = 3;
    render(app());
    const dialog = await openRedemption();
    expect(
      await within(dialog).findByText(/You need 2 more coins/),
    ).toBeVisible();
    fireEvent.click(within(dialog).getByRole("checkbox"));
    expect(
      within(dialog).getByRole("button", { name: "Confirm and redeem" }),
    ).toBeDisabled();
    expect(posts()).toHaveLength(0);
  });
  it("retries an unknown outcome with the identical UUID and original version even after balance and availability change", async () => {
    const original = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/goodies/orders" && method === "POST") {
        if (++attempts === 1) {
          balance = 0;
          throw new ApiError("The response was interrupted.", 0);
        }
        return order();
      }
      return original(path, method, body);
    });
    const client = createClient();
    render(app(owner, client));
    const dialog = await openRedemption();
    confirm(dialog);
    const retry = await within(dialog).findByRole("button", {
      name: "Retry same redemption",
    });
    const first = posts()[0][2] as GoodieRedemption;
    expect(first).toEqual({
      productId: "pattern-cards",
      expectedVersion: 1,
      clientRequestId: expect.any(String),
      shipping: null,
    });
    product = goodie({ version: 2, priceCoins: 25, available: false });
    await client.invalidateQueries({ queryKey: ["goodies-wallet", owner.id] });
    await client.invalidateQueries({ queryKey: ["goodie-confirm", owner.id] });
    expect(retry).toBeEnabled();
    fireEvent.click(retry);
    await screen.findByRole("dialog", { name: "Redemption recorded" });
    expect(posts()[1][2]).toEqual(first);
    expect(screen.getByRole("link", { name: "View my order" })).toHaveAttribute(
      "href",
      "/goodies/orders?order=owned-order",
    );
  });
  it("requires fresh confirmation after a definitive stale-version response while preserving the delivery draft", async () => {
    const original = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/goodies/orders" && method === "POST") {
        if (++attempts === 1) {
          product = goodie({ version: 2, priceCoins: 4 });
          throw new ApiError(
            "Product changed. Review its current version.",
            409,
          );
        }
        return order({ productVersion: 2, priceCoins: 4 });
      }
      return original(path, method, body);
    });
    render(app());
    const dialog = await openRedemption();
    confirm(dialog);
    await within(dialog).findByText(/Product changed/);
    await waitFor(() =>
      expect(within(dialog).getByText("4 coins")).toBeVisible(),
    );
    expect(within(dialog).getByRole("checkbox")).not.toBeChecked();
    confirm(dialog);
    await screen.findByRole("dialog", { name: "Redemption recorded" });
    const [first, second] = posts().map((call) => call[2] as GoodieRedemption);
    expect(second.expectedVersion).toBe(2);
    expect(second.clientRequestId).not.toBe(first.clientRequestId);
  });
  it("keeps shipping private in memory and removes another owner's dialog immediately on account switch", async () => {
    product = goodie({
      category: "MERCHANDISE",
      fulfilment: "MANUAL",
      requiresShipping: true,
      fulfilmentSlaDays: 10,
      stockRemaining: 2,
    });
    const client = createClient();
    const view = render(app(owner, client));
    const dialog = await openRedemption();
    fireEvent.change(within(dialog).getByLabelText("Recipient name"), {
      target: { value: "Private Recipient" },
    });
    fireEvent.change(within(dialog).getByLabelText("Address line 1"), {
      target: { value: "Hidden street 42" },
    });
    expect(
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    ).not.toContain("Hidden street");
    view.rerender(app({ ...owner, id: "different-owner" }, client));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByDisplayValue("Private Recipient"),
    ).not.toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });
  it("uses category and search URL state in server queries without changing a product's authored metadata", async () => {
    render(app());
    await screen.findByRole("region", { name: "Goodies catalogue" });
    fireEvent.click(screen.getByRole("button", { name: "Merchandise" }));
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search goodies" }),
      { target: { value: "paper notes" } },
    );
    await waitFor(() =>
      expect(
        request.mock.calls.some(
          ([path]) =>
            path ===
            "/goodies?category=MERCHANDISE&q=paper%20notes&page=0&size=12",
        ),
      ).toBe(true),
    );
    expect(
      screen.getAllByRole("heading", { name: product.title }).length,
    ).toBeGreaterThan(0);
  });
});

describe("private Goodies orders", () => {
  it("exposes downloads only for fulfilled owner orders and constructs the authorized endpoint", async () => {
    orders = [
      order(),
      order({
        id: "refunded-order",
        title: "Revoked reward",
        status: "REFUNDED",
        refundedAt: "2026-11-14T11:00:00Z",
        downloadAvailable: true,
      }),
    ];
    render(app(owner, createClient(), "/goodies/orders"));
    const card = await screen.findByRole("article", {
      name: "Pattern review cards",
    });
    expect(
      within(card).getByRole("link", { name: "Download reward" }),
    ).toHaveAttribute("href", "/api/goodies/orders/owned-order/download");
    expect(
      within(
        screen.getByRole("article", { name: "Revoked reward" }),
      ).queryByRole("link", { name: "Download reward" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/private@example/)).not.toBeInTheDocument();
  });
  it("requires explicit cancellation and sends the owned order version before refreshing server history", async () => {
    orders = [
      order({
        id: "manual-order",
        fulfilment: "MANUAL",
        status: "PLACED",
        canCancel: true,
        downloadAvailable: false,
      }),
    ];
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/goodies/orders/manual-order/cancel") {
        orders = [
          order({
            ...orders[0],
            status: "CANCELLED",
            version: 2,
            canCancel: false,
          }),
        ];
        return orders[0];
      }
      return original(path, method, body);
    });
    render(app(owner, createClient(), "/goodies/orders"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel order" }),
    );
    expect(request.mock.calls.some(([path]) => path.endsWith("/cancel"))).toBe(
      false,
    );
    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: "Cancel this order?" }),
      ).getByRole("button", { name: "Confirm cancellation" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/goodies/orders/manual-order/cancel",
        "POST",
        { expectedVersion: 1 },
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Cancel order" }),
      ).not.toBeInTheDocument(),
    );
  });
});
