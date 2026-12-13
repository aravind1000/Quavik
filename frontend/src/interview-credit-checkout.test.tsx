import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { CreditPack } from "./interview-credit-pack";
import type { StudioCreditPack } from "./interview-studio-types";
import type { BillingOrder } from "./billing-types";
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api),
  id = "12345678-1234-4234-8234-123456789abc";
const pack: StudioCreditPack = {
  id: "practice-30-test",
  title: "30 interview credits",
  description: "Original practice time",
  credits: 30,
  creditSeconds: 1800,
  priceMinor: 17900,
  currency: "INR",
  mode: "TEST",
  enabled: true,
  paymentAvailable: true,
  editVersion: 1,
};
function record(
  body: unknown,
  override: Partial<BillingOrder> = {},
): BillingOrder {
  return {
    id,
    orderId: id,
    clientRequestId: (body as { clientRequestId: string }).clientRequestId,
    productId: "ai-credit-practice-30-test",
    productTitle: pack.title,
    amountMinor: 17900,
    currency: "INR",
    state: "PENDING",
    mode: "TEST",
    provider: "RAZORPAY",
    url: "https://rzp.io/rzp/ownedCredit",
    createdAt: "2026-11-15T10:00:00Z",
    updatedAt: "2026-11-15T10:00:00Z",
    entitlementActive: false,
    canReconcile: true,
    message: "Review payment status.",
    purchaseKind: "INTERVIEW_CREDITS",
    creditPackId: pack.id,
    creditPackVersion: 1,
    creditQuantitySeconds: 1800,
    ...override,
  };
}
const clients: QueryClient[] = [];
function LeaveCreditView() {
  const navigate = useNavigate();
  return (
    <button onClick={() => navigate("/interview?studio=setup")}>
      Change interview view
    </button>
  );
}
function app(
  owner = "owner",
  value = pack,
  navigate = vi.fn(),
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  }),
) {
  if (!clients.includes(client)) clients.push(client);
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <LeaveCreditView />
        <CreditPack
          key={`${owner}:${value.id}:${value.mode}`}
          ownerId={owner}
          pack={value}
          navigate={navigate}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  request.mockReset();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
describe("interview credit quote and checkout boundary", () => {
  it("shows active minutes and per-minute price without creating or granting anything", () => {
    render(app());
    expect(screen.getByText("₹179")).toBeInTheDocument();
    expect(screen.getByText("₹5.97 per active minute")).toBeInTheDocument();
    expect(
      screen.getByText("Purchased credits do not expire"),
    ).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
  it("opens only a matching server-owned Razorpay credit order", async () => {
    const navigate = vi.fn();
    request.mockImplementation(async (_path, _method, body) => record(body));
    render(app("owner", pack, navigate));
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("https://rzp.io/rzp/ownedCredit"),
    );
    expect(request).toHaveBeenCalledWith(
      "/interview-studio/credits/checkout",
      "POST",
      expect.objectContaining({ packId: pack.id, expectedVersion: 1 }),
    );
    expect(
      sessionStorage.getItem(`quavik-credit-checkout:owner:TEST:${pack.id}`),
    ).toContain('"quantitySeconds":1800');
  });
  it.each([
    { amountMinor: 19900 },
    { currency: "USD" },
    { creditQuantitySeconds: 900 },
    { creditPackId: "foreign-pack" },
    { creditPackVersion: 9 },
    { provider: "OTHER" },
    { mode: "LIVE" as const },
    { clientRequestId: "00000000-0000-4000-8000-000000000000" },
    { url: "https://evil.test/pay" },
  ])(
    "refuses a mismatched quote, request or unsafe provider URL: %j",
    async (override) => {
      const navigate = vi.fn();
      request.mockImplementation(async (_p, _m, body) =>
        record(body, override),
      );
      render(app("owner", pack, navigate));
      fireEvent.click(
        screen.getByRole("button", { name: "Buy test credit pack" }),
      );
      await screen.findByRole("alert");
      expect(navigate).not.toHaveBeenCalled();
    },
  );
  it("keeps the same request and exact original quote after a lost response", async () => {
    const navigate = vi.fn();
    let calls = 0;
    request.mockImplementation(async (_p, _m, body) => {
      if (++calls === 1) throw new ApiError("Interrupted response", 0);
      return record(body);
    });
    render(app("owner", pack, navigate));
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    await screen.findByRole("alert");
    fireEvent.click(
      screen.getByRole("button", { name: "Resume same credit checkout" }),
    );
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0][2]).toEqual(request.mock.calls[1][2]);
  });
  it("recovers an older-price checkout without silently opening it from a new price card", async () => {
    const navigate = vi.fn();
    request.mockRejectedValueOnce(new ApiError("Lost response", 0));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = render(app("owner", pack, navigate, client));
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    await screen.findByRole("alert");
    request.mockImplementation(async (_p, _m, body) => record(body));
    view.rerender(
      app(
        "owner",
        { ...pack, priceMinor: 19900, editVersion: 2 },
        navigate,
        client,
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Recover saved credit checkout" }),
    );
    await screen.findByText(/earlier checkout was recovered without opening/);
    expect(navigate).not.toHaveBeenCalled();
    expect(request.mock.calls[1][2]).toEqual(request.mock.calls[0][2]);
    expect(
      screen.getByRole("link", { name: "Check credit payment status" }),
    ).toHaveAttribute("href", `/billing/return?order=${id}`);
  });
  it("does not redirect the next account when the previous account's checkout finishes late", async () => {
    const navigate = vi.fn();
    let complete!: (value: BillingOrder) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const view = render(app("first", pack, navigate));
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    const body = request.mock.calls[0][2];
    view.rerender(app("second", pack, navigate));
    await act(async () => complete(record(body)));
    expect(navigate).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: "Check credit payment status" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    ).toBeEnabled();
  });
  it("does not reopen a completed payment or claim its grant locally", async () => {
    const navigate = vi.fn();
    request.mockImplementation(async (_p, _m, body) =>
      record(body, { state: "PAID", creditsGranted: true }),
    );
    render(app("owner", pack, navigate));
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "payment is already recorded",
    );
    expect(navigate).not.toHaveBeenCalled();
    expect(request.mock.calls).toHaveLength(1);
  });
  it("does not open a newly stale quote when prices change during the request", async () => {
    const navigate = vi.fn();
    let complete!: (value: BillingOrder) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = render(app("owner", pack, navigate, client));
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    const body = request.mock.calls[0][2];
    view.rerender(
      app(
        "owner",
        { ...pack, priceMinor: 19900, editVersion: 2 },
        navigate,
        client,
      ),
    );
    await act(async () => complete(record(body)));
    expect(navigate).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Check credit payment status" }),
    ).toHaveAttribute("href", `/billing/return?order=${id}`);
  });
  it("keeps a saved order without redirecting after the learner leaves the credits view", async () => {
    const navigate = vi.fn();
    let complete!: (value: BillingOrder) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    render(app("owner", pack, navigate));
    fireEvent.click(
      screen.getByRole("button", { name: "Buy test credit pack" }),
    );
    const body = request.mock.calls[0][2];
    fireEvent.click(
      screen.getByRole("button", { name: "Change interview view" }),
    );
    await act(async () => complete(record(body)));
    expect(navigate).not.toHaveBeenCalled();
    expect(
      screen.getByRole("link", { name: "Check credit payment status" }),
    ).toHaveAttribute("href", `/billing/return?order=${id}`);
  });
});
