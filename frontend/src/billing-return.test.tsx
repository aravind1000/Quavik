import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { BillingReturnPage } from "./billing-return";
import type { BillingOrder } from "./billing-types";
import { SessionContext } from "./ui";
import type { User } from "./types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
const id = "12345678-1234-4234-8234-123456789abc",
  clientRequestId = "abcdef12-1234-4234-8234-123456789abc";
const owner: User = {
  id: "billing-owner",
  email: "owner@example.test",
  displayName: "Learner",
  role: "LEARNER",
  timezone: "UTC",
};
function record(overrides: Partial<BillingOrder> = {}): BillingOrder {
  return {
    id,
    orderId: id,
    clientRequestId,
    productId: "incident-pack",
    productTitle: "Incident pack",
    amountMinor: 1900,
    currency: "INR",
    state: "PENDING",
    mode: "TEST",
    provider: "RAZORPAY",
    url: "https://rzp.io/i/owned_payment",
    createdAt: "2026-11-14T10:00:00Z",
    updatedAt: "2026-11-14T10:00:00Z",
    entitlementActive: false,
    canReconcile: true,
    message: "Awaiting server-confirmed payment.",
    ...overrides,
  };
}
let order: BillingOrder;
const clients: QueryClient[] = [];
function createClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  return client;
}
function Location() {
  const location = useLocation();
  return (
    <output data-testid="return-location">
      {location.pathname + location.search}
    </output>
  );
}
function app({
  user = owner,
  route = `/billing/return?order=${id}`,
  client = createClient(),
  navigate = vi.fn(),
}: {
  user?: User | null;
  route?: string;
  client?: QueryClient;
  navigate?: (url: string) => void;
} = {}) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <SessionContext.Provider value={{ user }}>
          <BillingReturnPage navigateToPricing={navigate} />
          <Location />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  order = record();
  request.mockReset();
  sessionStorage.clear();
  request.mockImplementation(async (path, method = "GET") => {
    if (path.startsWith("/billing/orders?"))
      return { items: [order], total: 1, page: 0, size: 20 };
    if (path === `/billing/orders/${id}` && method === "GET")
      return { ...order };
    if (path === `/billing/orders/${id}/reconcile` && method === "POST")
      return { ...order };
    throw new Error("Unexpected test endpoint: " + path);
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("owner payment return and history", () => {
  it("shows verified consumable credit grants without inventing a pack entitlement, and resets only the reviewed purchase", async () => {
    order = record({
      state: "PAID",
      productId: "ai-credit-small",
      productTitle: "Practice credit pack",
      purchaseKind: "INTERVIEW_CREDITS",
      creditPackId: "small",
      creditPackVersion: 2,
      creditQuantitySeconds: 900,
      creditsGranted: true,
      creditsRevoked: false,
      entitlementActive: false,
      canReconcile: false,
      url: null,
    });
    const navigate = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const key = `quavik-credit-checkout:${owner.id}:TEST:small`;
    sessionStorage.setItem(
      key,
      JSON.stringify({ clientRequestId, orderId: id, expectedVersion: 2 }),
    );
    render(app({ navigate }));
    expect(
      await screen.findByRole("heading", {
        name: "Payment verified; credits granted",
      }),
    ).toBeVisible();
    expect(screen.getByText("15 credits granted")).toBeVisible();
    expect(screen.queryByText("Not active")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Buy another credit pack" }),
    );
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(navigate).toHaveBeenCalledWith("/interview?studio=credits");
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(
      false,
    );
  });
  it("announces a server-verified lost credit dispute once and refreshes the credit wallet without a browser grant", async () => {
    order = record({
      state: "DISPUTED",
      productId: "ai-credit-small",
      purchaseKind: "INTERVIEW_CREDITS",
      creditPackId: "small",
      creditQuantitySeconds: 900,
      creditsGranted: true,
      creditsRevoked: true,
      canReconcile: false,
      url: null,
    });
    const listener = vi.fn();
    window.addEventListener("quavik:learning-activity", listener);
    const client = createClient();
    client.setQueryDefaults(["studio-credit-wallet"], { gcTime: Infinity });
    client.setQueryData(["studio-credit-wallet", owner.id], {
      availableSeconds: 900,
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const view = render(app({ client }));
    expect(
      await screen.findByRole("heading", { name: "Payment disputed" }),
    ).toBeVisible();
    expect(screen.getByText("Reversed by the server")).toBeVisible();
    await waitFor(() => expect(listener).toHaveBeenCalledOnce());
    expect(invalidate).toHaveBeenCalled();
    expect(
      client.getQueryState(["studio-credit-wallet", owner.id])?.isInvalidated,
    ).toBe(true);
    view.rerender(app({ client }));
    expect(listener).toHaveBeenCalledOnce();
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(
      false,
    );
    window.removeEventListener("quavik:learning-activity", listener);
  });
  it("requires authentication, preserves only a safe order continuation and makes no anonymous status calls", () => {
    render(
      app({
        user: null,
        route: `/billing/return?order=${id}&razorpay_signature=private_callback&status=paid`,
      }),
    );
    expect(
      screen.getByRole("link", { name: "Sign in to check payment" }),
    ).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(`/billing/return?order=${id}`)}`,
    );
    expect(screen.getByTestId("return-location")).toHaveTextContent(
      `/billing/return?order=${id}`,
    );
    expect(screen.getByTestId("return-location")).not.toHaveTextContent(
      "private_callback",
    );
    expect(request).not.toHaveBeenCalled();
  });
  it("ignores claimed success and provider signature parameters until server-owned state is verified", async () => {
    render(
      app({
        route: `/billing/return?order=${id}&status=PAID&razorpay_payment_link_status=paid&razorpay_signature=fake`,
      }),
    );
    expect(
      await screen.findByRole("heading", { name: "Awaiting verified payment" }),
    ).toBeVisible();
    expect(screen.getByText("Not active")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Open learning material" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("return-location")).toHaveTextContent(
      `/billing/return?order=${id}`,
    );
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(
      false,
    );
  });
  it("checks with Razorpay only after explicit action and shows access only after the verified server response", async () => {
    const original = request.getMockImplementation()!;
    let resolve!: (value: BillingOrder) => void;
    request.mockImplementation(async (path, method = "GET", body) =>
      path.endsWith("/reconcile")
        ? new Promise<BillingOrder>((done) => {
            resolve = done;
          })
        : original(path, method, body),
    );
    render(app());
    fireEvent.click(
      await screen.findByRole("button", { name: "Check with Razorpay" }),
    );
    expect(request).toHaveBeenCalledWith(
      `/billing/orders/${id}/reconcile`,
      "POST",
      {},
    );
    expect(
      screen.getByRole("button", { name: "Checking with Razorpay…" }),
    ).toBeDisabled();
    expect(
      screen.queryByRole("link", { name: "Open learning material" }),
    ).not.toBeInTheDocument();
    order = record({
      state: "PAID",
      entitlementActive: true,
      canReconcile: false,
      message: "Payment verified on the server.",
    });
    resolve(order);
    expect(
      await screen.findByRole("heading", { name: "Payment verified" }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open learning material" }),
    ).toHaveAttribute("href", "/labs");
  });
  it("announces GET-confirmed paid and refunded transitions once and refreshes only this owner's access cache", async () => {
    const client = createClient();
    client.setQueryDefaults(["content"], { gcTime: Infinity });
    client.setQueryDefaults(["my-learning-plan"], { gcTime: Infinity });
    client.setQueryDefaults(["focus-loft"], { gcTime: Infinity });
    client.setQueryData(["content", owner.id, "paid-incident"], {
      locked: true,
    });
    client.setQueryData(["content", "another-owner", "paid-incident"], {
      locked: true,
    });
    client.setQueryData(["my-learning-plan", owner.id], { planId: "free" });
    client.setQueryData(["my-learning-plan", "another-owner"], {
      planId: "free",
    });
    client.setQueryData(["focus-loft", owner.id, "sessions"], {
      capabilities: "free",
    });
    const changed = vi.fn();
    window.addEventListener("quavik:learning-activity", changed);
    try {
      render(app({ client }));
      await screen.findByRole("heading", { name: "Awaiting verified payment" });
      expect(changed).not.toHaveBeenCalled();
      order = record({
        state: "PAID",
        entitlementActive: true,
        canReconcile: false,
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Refresh saved status" }),
      );
      await screen.findByRole("heading", { name: "Payment verified" });
      await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      expect((changed.mock.calls[0][0] as CustomEvent).detail).toEqual({
        path: "/billing/status",
      });
      expect(
        client.getQueryState(["content", owner.id, "paid-incident"])
          ?.isInvalidated,
      ).toBe(true);
      expect(
        client.getQueryState(["content", "another-owner", "paid-incident"])
          ?.isInvalidated,
      ).toBe(false);
      expect(
        client.getQueryState(["my-learning-plan", owner.id])?.isInvalidated,
      ).toBe(true);
      expect(
        client.getQueryState(["focus-loft", owner.id, "sessions"])
          ?.isInvalidated,
      ).toBe(true);
      expect(
        client.getQueryState(["my-learning-plan", "another-owner"])
          ?.isInvalidated,
      ).toBe(false);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Refresh saved status" }),
        ).toBeEnabled(),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Refresh saved status" }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Refresh saved status" }),
        ).toBeEnabled(),
      );
      expect(changed).toHaveBeenCalledTimes(1);
      order = record({
        state: "REFUNDED",
        entitlementActive: false,
        canReconcile: false,
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Refresh saved status" }),
      );
      await screen.findByRole("heading", { name: "Payment refunded" });
      await waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
      expect(
        screen.queryByRole("link", { name: "Open learning material" }),
      ).not.toBeInTheDocument();
      expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(
        false,
      );
    } finally {
      window.removeEventListener("quavik:learning-activity", changed);
    }
  });
  it("stops automatic read-only polling after one minute and never automatically reconciles or creates checkout", async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      render(app());
      await vi.advanceTimersByTimeAsync(100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(
      screen.getByText(/Automatic saved-status checks have stopped/),
    ).toBeVisible();
    const reads = request.mock.calls.filter(
      ([path]) => path === `/billing/orders/${id}`,
    ).length;
    expect(reads).toBeGreaterThan(1);
    expect(reads).toBeLessThanOrEqual(12);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120000);
    });
    expect(
      request.mock.calls.filter(([path]) => path === `/billing/orders/${id}`),
    ).toHaveLength(reads);
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(
      false,
    );
  });
  it("hides another account's cached order immediately and does not offer revoked access on permission failure", async () => {
    const client = createClient();
    const view = render(app({ client }));
    await screen.findByRole("heading", { name: "Awaiting verified payment" });
    request.mockRejectedValue(new ApiError("Order not found", 404));
    view.rerender(app({ user: { ...owner, id: "another-owner" }, client }));
    expect(
      screen.queryByRole("region", { name: "Selected payment status" }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByText("Order not found").length).toBeGreaterThan(0),
    );
    expect(
      screen.queryByRole("link", { name: "Open existing payment link" }),
    ).not.toBeInTheDocument();
  });
  it("keeps a failed provider check honest and makes it retryable without creating a new payment", async () => {
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path.endsWith("/reconcile"))
        throw new ApiError(
          "Razorpay is unavailable. The saved state is unchanged.",
          503,
        );
      return original(path, method, body);
    });
    render(app());
    fireEvent.click(
      await screen.findByRole("button", { name: "Check with Razorpay" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "saved state is unchanged",
    );
    expect(
      screen.getByRole("heading", { name: "Awaiting verified payment" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Check again in 10s" }),
    ).toBeDisabled();
    expect(
      request.mock.calls.some(([path]) => path === "/billing/checkout"),
    ).toBe(false);
  });
  it("clears only the matching reviewed terminal request before an explicit new checkout", async () => {
    order = record({ state: "EXPIRED", canReconcile: false });
    const navigate = vi.fn();
    sessionStorage.setItem(
      `quavik-checkout:${owner.id}:TEST:incident-pack`,
      JSON.stringify({ clientRequestId, orderId: id }),
    );
    sessionStorage.setItem(
      `quavik-checkout:${owner.id}:TEST:company-pass`,
      JSON.stringify({ clientRequestId: "different-request" }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(app({ navigate }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Start a new checkout" }),
    );
    expect(
      sessionStorage.getItem(`quavik-checkout:${owner.id}:TEST:incident-pack`),
    ).toBeNull();
    expect(
      sessionStorage.getItem(`quavik-checkout:${owner.id}:TEST:company-pass`),
    ).toContain("different-request");
    expect(navigate).toHaveBeenCalledWith("/pricing");
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(
      false,
    );
  });
  it("preserves a newer unmatched pending request when reviewing an old terminal order", async () => {
    order = record({ state: "REFUNDED", canReconcile: false });
    const navigate = vi.fn();
    const raw = JSON.stringify({
      clientRequestId: "87654321-1234-4234-8234-123456789abc",
      orderId: "87654321-4321-4321-8321-123456789abc",
    });
    sessionStorage.setItem(
      `quavik-checkout:${owner.id}:TEST:incident-pack`,
      raw,
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(app({ navigate }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Start a new checkout" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "different saved checkout request",
    );
    expect(
      sessionStorage.getItem(`quavik-checkout:${owner.id}:TEST:incident-pack`),
    ).toBe(raw);
    expect(navigate).not.toHaveBeenCalled();
  });
});
