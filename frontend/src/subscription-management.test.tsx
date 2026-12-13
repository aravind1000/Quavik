import {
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
import { SessionContext } from "./ui";
import { SubscriptionManagement } from "./subscription-management";
import type { BillingSubscription } from "./subscription-types";
import { clearReviewedSubscriptionCheckout } from "./subscription-checkout";
import { authReturnPath } from "./auth-return";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
vi.mock("./subscription-checkout", () => ({
  clearReviewedSubscriptionCheckout: vi.fn(),
}));
const request = vi.mocked(api),
  id = "12345678-1234-4234-8234-123456789abc";
const owner = {
  id: "membership-owner",
  email: "owner@example.test",
  displayName: "Learner",
  role: "LEARNER" as const,
  timezone: "Asia/Kolkata",
};
let item: BillingSubscription, allowed: boolean;
const clients: QueryClient[] = [];
function Location() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname + location.search}
    </output>
  );
}
function app({
  user = owner as typeof owner | null,
  route = `/subscription?subscription=${id}`,
} = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        <SessionContext.Provider value={{ user }}>
          <SubscriptionManagement />
          <Location />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
beforeEach(() => {
  allowed = false;
  item = {
    id,
    subscriptionId: id,
    clientRequestId: id,
    offerId: "plus-6m",
    offerVersion: 0,
    planId: "quavik-plus",
    planName: "Quavik Plus",
    termMonths: 6,
    amountMinor: 149900,
    currency: "INR",
    mode: "TEST",
    provider: "RAZORPAY",
    state: "AUTHENTICATED",
    providerStatus: "authenticated",
    url: "https://rzp.io/rzp/owned",
    paidUntil: null,
    accessActive: false,
    canCancel: true,
    canReconcile: true,
    cancelAtEnd: false,
    autoRenews: true,
    totalCycles: 20,
    billedCycles: 0,
    createdAt: "2026-11-15T10:00:00Z",
    updatedAt: "2026-11-15T10:00:00Z",
    message: "Provider authorization is saved.",
  };
  request.mockReset();
  vi.mocked(clearReviewedSubscriptionCheckout).mockClear();
  request.mockImplementation(async (path, method = "GET") => {
    if (path === "/plans/me")
      return {
        planId: "free",
        planName: "Free",
        paymentMode: "TEST",
        subscriptionPurchaseAllowed: allowed,
      };
    if (path.startsWith("/billing/subscriptions?"))
      return { items: [{ ...item }], total: 1, page: 0, size: 10 };
    if (path === `/billing/subscriptions/${id}` && method === "GET")
      return { ...item };
    if (path === `/billing/subscriptions/${id}/reconcile`) return { ...item };
    if (path === `/billing/subscriptions/${id}/cancel`)
      return {
        ...item,
        state: "CANCELLED",
        cancelAtEnd: item.accessActive,
        canCancel: false,
      };
    throw Error("Unexpected endpoint: " + path);
  });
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
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
describe("recurring membership controls", () => {
  it("treats authorization and tampered browser payment parameters as unverified", async () => {
    app({
      route: `/subscription?subscription=${id}&paid=true&razorpay_payment_id=forged`,
    });
    await screen.findByText("Mandate authorized · payment unconfirmed", {
      selector: "p",
    });
    expect(screen.getByTestId("location")).toHaveTextContent(
      `/subscription?subscription=${id}`,
    );
    expect(screen.getByText("No verified paid period")).toBeInTheDocument();
    expect(screen.getByText(/₹1,499.00 every 6 months/)).toBeInTheDocument();
    expect(
      request.mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
    expect(
      screen.getByRole("link", { name: /Open existing authorization/ }),
    ).toHaveAttribute("href", "https://rzp.io/rzp/owned");
  });
  it("preserves safe sign-in continuation without sending private requests", () => {
    app({ user: null });
    expect(
      screen.getByRole("link", { name: /Sign in to manage/ }),
    ).toHaveAttribute(
      "href",
      `/login?next=${encodeURIComponent(`/subscription?subscription=${id}`)}`,
    );
    expect(request).not.toHaveBeenCalled();
    expect(authReturnPath(`/subscription?subscription=${id}`)).toBe(
      `/subscription?subscription=${id}`,
    );
    expect(authReturnPath(`/subscription?subscription=${id}&evil=true`)).toBe(
      "/dashboard",
    );
  });
  it("requires an explicit confirmation to cancel an unpaid authorization", async () => {
    app();
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel authorization" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "No paid access has been confirmed",
    );
    expect(
      request.mock.calls.filter(([, method]) => method === "POST"),
    ).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Keep subscription" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Cancel authorization" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm cancellation" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        `/billing/subscriptions/${id}/cancel`,
        "POST",
        {},
      ),
    );
    await screen.findByText("Subscription cancelled", { selector: "p" });
  });
  it("keeps the confirmation and reports an uncertain cancellation without assuming success", async () => {
    const implementation = request.getMockImplementation()!;
    request.mockImplementation((path, ...rest) =>
      path.endsWith("/cancel")
        ? Promise.reject(new ApiError("Provider unavailable", 503))
        : implementation(path, ...rest),
    );
    app();
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel authorization" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm cancellation" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "no cancellation or payment is assumed",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.queryByText("Subscription cancelled", { selector: "p" }),
    ).not.toBeInTheDocument();
  });
  it("shows the paid-through date in the learner timezone and preserves paid access after cancellation", async () => {
    item = {
      ...item,
      state: "ACTIVE",
      accessActive: true,
      paidUntil: "2026-12-01T00:00:00Z",
      billedCycles: 1,
    };
    app();
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop renewal" }),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Asia/Kolkata");
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm cancellation" }),
    );
    await screen.findByText("Renewal stopped · paid access continues", {
      selector: "p",
    });
    expect(screen.getByText("1 of 20 maximum")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Review new plans" }),
    ).not.toBeInTheDocument();
  });
  it("never renders an unsafe provider URL", async () => {
    item.url = "https://evil.test/checkout";
    app();
    await screen.findByText("Mandate authorized · payment unconfirmed", {
      selector: "p",
    });
    expect(
      screen.queryByRole("link", { name: /Open existing authorization/ }),
    ).not.toBeInTheDocument();
  });
  it("checks with Razorpay only on request and enforces a cooldown", async () => {
    app();
    fireEvent.click(
      await screen.findByRole("button", { name: "Check with Razorpay" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        `/billing/subscriptions/${id}/reconcile`,
        "POST",
        {},
      ),
    );
    expect(
      await screen.findByRole("button", { name: /Check again in/ }),
    ).toBeDisabled();
  });
  it("requires definitive server permission before clearing the reviewed checkout for a new plan", async () => {
    allowed = true;
    item = { ...item, state: "CANCELLED", canCancel: false, autoRenews: false };
    app();
    fireEvent.click(
      await screen.findByRole("button", { name: "Review new plans" }),
    );
    expect(clearReviewedSubscriptionCheckout).toHaveBeenCalledWith(
      owner.id,
      "TEST",
      id,
    );
    expect(screen.getByTestId("location")).toHaveTextContent("/pricing");
  });
  it("does not clear checkout when another paid subscription prevents purchase", async () => {
    item = { ...item, state: "EXPIRED", canCancel: false };
    app();
    await screen.findByText("Authorization expired", { selector: "p" });
    expect(
      screen.queryByRole("button", { name: "Review new plans" }),
    ).not.toBeInTheDocument();
    expect(clearReviewedSubscriptionCheckout).not.toHaveBeenCalled();
  });
  it("retains a useful invalid-reference message after sanitizing the URL", async () => {
    app({ route: "/subscription?subscription=not-a-valid-id&paid=true" });
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        /^\/subscription$/,
      ),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "subscription reference is invalid",
    );
    expect(
      request.mock.calls.every(
        ([path]) => !/\/subscriptions\/[a-z]/.test(path),
      ),
    ).toBe(true);
  });
  it("allows a new authorization only after explicit review of a definitively rejected owned request", async () => {
    allowed = true;
    item = {
      ...item,
      state: "FAILED",
      failureCode: "PROVIDER_REJECTED",
      canCancel: false,
      canReconcile: false,
      autoRenews: false,
      url: null,
    };
    app();
    await screen.findByText("Authorization rejected · no membership created", {
      selector: "p",
    });
    expect(
      screen.queryByRole("button", { name: "Cancel authorization" }),
    ).not.toBeInTheDocument();
    expect(clearReviewedSubscriptionCheckout).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Review new plans" }),
    );
    expect(clearReviewedSubscriptionCheckout).toHaveBeenCalledWith(
      owner.id,
      "TEST",
      id,
    );
    expect(
      request.mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
  });
  it("handles cross-account access denial without rendering subscription data", async () => {
    const implementation = request.getMockImplementation()!;
    request.mockImplementation((path, ...rest) =>
      path === `/billing/subscriptions/${id}`
        ? Promise.reject(new ApiError("Subscription not found", 404))
        : implementation(path, ...rest),
    );
    app();
    expect(
      await screen.findByText("Subscription not found"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancel authorization" }),
    ).not.toBeInTheDocument();
  });
});
