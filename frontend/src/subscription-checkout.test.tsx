import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import {
  clearReviewedSubscriptionCheckout,
  useSubscriptionCheckout,
} from "./subscription-checkout";
import type {
  BillingSubscription,
  SubscriptionOffer,
} from "./subscription-types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const id = "12345678-1234-4234-8234-123456789abc";
const offer: SubscriptionOffer = {
  id: "plus-12m",
  planId: "quavik-plus",
  termMonths: 12,
  priceMinor: 239900,
  currency: "INR",
  editVersion: 1,
  monthlyBaselineMinor: 29900,
  savingPercent: 33,
  autoRenew: true,
};
const navigate = vi.fn();
function result(
  request: {
    clientRequestId: string;
    offerId: string;
    expectedVersion: number;
  },
  patch: Partial<BillingSubscription> = {},
): BillingSubscription {
  return {
    id,
    subscriptionId: id,
    offerId: request.offerId,
    offerVersion: request.expectedVersion,
    planId: "quavik-plus",
    planName: "Quavik Plus",
    termMonths: 12,
    amountMinor: 239900,
    currency: "INR",
    mode: "TEST",
    provider: "RAZORPAY",
    clientRequestId: request.clientRequestId,
    state: "CREATED",
    providerStatus: "created",
    url: "https://rzp.io/rzp/QuavikQa",
    paidUntil: null,
    accessActive: false,
    canCancel: true,
    canReconcile: true,
    cancelAtEnd: false,
    autoRenews: true,
    totalCycles: 10,
    billedCycles: 0,
    createdAt: "2026-11-15T08:00:00Z",
    updatedAt: "2026-11-15T08:00:00Z",
    message: "Authorize the recurring mandate.",
    ...patch,
  };
}
function Harness({
  owner = "owner-a",
  mode = "TEST",
  quote = offer,
}: {
  owner?: string;
  mode?: "TEST" | "LIVE";
  quote?: SubscriptionOffer;
}) {
  const action = useSubscriptionCheckout(owner, mode, navigate);
  return (
    <div>
      <button
        disabled={action.busy || action.opening}
        onClick={() => void action.checkout(quote)}
      >
        Subscribe
      </button>
      <button onClick={() => void action.inspectSavedQuote(quote)}>
        Inspect saved quote
      </button>
      <button onClick={() => action.reviewUpdatedPrice()}>
        Review updated price
      </button>
      <output aria-label="Pending request">
        {JSON.stringify(action.pending)}
      </output>
      <output aria-label="Price rejected">{String(action.rejected)}</output>
      {action.error && <p role="alert">{action.error}</p>}
    </div>
  );
}
beforeEach(() => {
  sessionStorage.clear();
  navigate.mockReset();
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (_path, _method, body) => result(body as any));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("subscription authorization recovery", () => {
  it("sends the immutable offer version and one request UUID, with no browser amount or grant", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("https://rzp.io/rzp/QuavikQa"),
    );
    expect(api).toHaveBeenCalledWith("/billing/subscriptions", "POST", {
      offerId: "plus-12m",
      expectedVersion: 1,
      clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
    expect(
      JSON.parse(
        sessionStorage.getItem("quavik-subscription-checkout:owner-a:TEST")!,
      ),
    ).toMatchObject({
      subscriptionId: id,
      amountMinor: 239900,
      termMonths: 12,
      expectedVersion: 1,
    });
  });
  it("reuses the exact UUID after an unknown outcome instead of creating a second mandate", async () => {
    vi.mocked(api).mockRejectedValueOnce(
      new ApiError("Connection interrupted", 0),
    );
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Connection interrupted");
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(vi.mocked(api).mock.calls[0]).toEqual(vi.mocked(api).mock.calls[1]);
  });
  it("does not discard an ambiguous 409 request without the explicit precreation price-change code", async () => {
    vi.mocked(api).mockRejectedValueOnce(
      new ApiError("Subscription state requires review", 409, {
        code: "SUBSCRIPTION_PENDING",
      }),
    );
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Subscription state requires review");
    const original = vi.mocked(api).mock.calls[0][2];
    fireEvent.click(
      screen.getByRole("button", { name: "Review updated price" }),
    );
    expect(screen.getByLabelText("Pending request")).not.toHaveTextContent(
      "null",
    );
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(vi.mocked(api).mock.calls[1][2]).toEqual(original);
  });
  it("keeps a definitively rejected mandate for review and permits a new UUID only after explicit reviewed clearance", async () => {
    vi.mocked(api).mockImplementationOnce(async (_path, _method, body) =>
      result(body as any, {
        state: "FAILED",
        failureCode: "PROVIDER_REJECTED",
        url: null,
        canReconcile: false,
        message:
          "The merchant account cannot create subscriptions yet. Resolve the provider configuration.",
      }),
    );
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText(/merchant account cannot create subscriptions/);
    const first = (vi.mocked(api).mock.calls[0][2] as any).clientRequestId;
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(api).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
    expect(
      JSON.parse(
        sessionStorage.getItem("quavik-subscription-checkout:owner-a:TEST")!,
      ),
    ).toMatchObject({
      subscriptionId: id,
      definitiveFailure: true,
      clientRequestId: first,
    });
    await act(async () => {
      expect(clearReviewedSubscriptionCheckout("owner-a", "TEST", id)).toBe(
        true,
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect((vi.mocked(api).mock.calls[1][2] as any).clientRequestId).not.toBe(
      first,
    );
  });
  it("does not replace an unconfirmed annual request when another term or tier is selected", async () => {
    vi.mocked(api).mockRejectedValueOnce(
      new ApiError("Response interrupted", 0),
    );
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Response interrupted");
    view.rerender(
      <Harness
        quote={{
          ...offer,
          id: "max-1m",
          planId: "quavik-max",
          termMonths: 1,
          priceMinor: 49900,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(api).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole("button", { name: "Inspect saved quote" }),
    );
    await screen.findByText(/earlier subscription request was recovered/);
    expect(vi.mocked(api).mock.calls[1][2]).toEqual(
      vi.mocked(api).mock.calls[0][2],
    );
    expect(navigate).not.toHaveBeenCalled();
  });
  it("requires explicit price review after a definitive precreation price change and then allocates a fresh UUID", async () => {
    vi.mocked(api).mockRejectedValueOnce(
      new ApiError("Subscription offer changed", 409, {
        code: "SUBSCRIPTION_PRICE_CHANGED",
      }),
    );
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Subscription offer changed");
    const first = vi.mocked(api).mock.calls[0][2] as any;
    view.rerender(
      <Harness quote={{ ...offer, editVersion: 2, priceMinor: 249900 }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    expect(api).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole("button", { name: "Review updated price" }),
    );
    vi.mocked(api).mockImplementation(async (_path, _method, body) =>
      result(body as any, { amountMinor: 249900 }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    const second = vi.mocked(api).mock.calls[1][2] as any;
    expect(second.expectedVersion).toBe(2);
    expect(second.clientRequestId).not.toBe(first.clientRequestId);
  });
  it.each([
    "https://rzp.io.evil/rzp/x",
    "http://rzp.io/rzp/x",
    "https://user@rzp.io/rzp/x",
    "https://rzp.io/rzp/x?status=paid",
  ])(
    "blocks unsafe hosted destination %s while keeping owner status recoverable",
    async (url) => {
      vi.mocked(api).mockImplementation(async (_path, _method, body) =>
        result(body as any, { url }),
      );
      render(<Harness />);
      fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
      await screen.findByText(
        /secure Razorpay subscription link was not returned/,
      );
      expect(navigate).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Pending request")).toHaveTextContent(id);
    },
  );
  it.each([
    { state: "PENDING" as const },
    { state: "ACTIVE" as const, accessActive: true },
    { amountMinor: 99900 },
    { mode: "LIVE" as const },
  ])(
    "keeps non-authorizable or mismatched server snapshots in status review: %j",
    async (patch) => {
      vi.mocked(api).mockImplementation(async (_path, _method, body) =>
        result(body as any, patch),
      );
      render(<Harness />);
      fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
      await screen.findByRole("alert");
      expect(navigate).not.toHaveBeenCalled();
    },
  );
  it("does not leak TEST retries into LIVE or another owner", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError("Not confirmed", 503));
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Not confirmed");
    const first = (vi.mocked(api).mock.calls[0][2] as any).clientRequestId;
    view.rerender(<Harness mode="LIVE" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Not confirmed");
    const second = (vi.mocked(api).mock.calls[1][2] as any).clientRequestId;
    expect(second).not.toBe(first);
    view.rerender(<Harness owner="owner-b" />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Not confirmed");
    expect((vi.mocked(api).mock.calls[2][2] as any).clientRequestId).not.toBe(
      first,
    );
  });
  it("ignores a late response after the owner changes and never navigates the new account", async () => {
    let release: (value: BillingSubscription) => void = () => {};
    let request: any;
    vi.mocked(api).mockImplementation((_path, _method, body) => {
      request = body;
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    view.rerender(<Harness owner="owner-b" />);
    await act(async () => {
      release(result(request));
    });
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Pending request")).toHaveTextContent("null");
  });
  it("clears only an explicitly reviewed matching known subscription, leaving unknown requests intact", async () => {
    vi.mocked(api).mockRejectedValueOnce(new ApiError("Not confirmed", 0));
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
    await screen.findByText("Not confirmed");
    expect(clearReviewedSubscriptionCheckout("owner-a", "TEST", id)).toBe(
      false,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Inspect saved quote" }),
    );
    await screen.findByText(/earlier subscription request was recovered/);
    expect(
      clearReviewedSubscriptionCheckout(
        "owner-a",
        "TEST",
        "22345678-1234-4234-8234-123456789abc",
      ),
    ).toBe(false);
    await act(async () => {
      expect(clearReviewedSubscriptionCheckout("owner-a", "TEST", id)).toBe(
        true,
      );
    });
    expect(screen.getByLabelText("Pending request")).toHaveTextContent("null");
    expect(
      sessionStorage.getItem("quavik-subscription-checkout:owner-a:TEST"),
    ).toBeNull();
  });
});
