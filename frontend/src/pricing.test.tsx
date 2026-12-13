import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import {
  PricingPage,
  formatPlanPrice,
  secureCheckoutDestination,
} from "./pricing";
import { SessionContext } from "./ui";
import type { User } from "./types";
import type { PlanCatalogue, MyLearningPlan, FocusLimits } from "./plan-types";
import type {
  BillingSubscription,
  SubscriptionOffer,
  SubscriptionTerm,
} from "./subscription-types";
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
vi.mock("./site-content", () => ({
  CampaignCards: () => <div data-testid="campaigns" />,
}));
const learner: User = {
  id: "plan-learner",
  displayName: "Learner",
  email: "learner@example.test",
  role: "LEARNER",
  timezone: "UTC",
};
const limits = (tier: number): FocusLimits => ({
  maxStartsPerDay: [3, 12, 24][tier],
  maxMinutes: [50, 90, 120][tier],
  historyDays: [7, 30, 90][tier],
  exportAllowed: tier > 0,
  routinesAllowed: tier === 2,
  maxRoutines: tier === 2 ? 6 : 0,
  dailyLimitSeconds: 28800,
});
function offers(tier: "plus" | "max"): SubscriptionOffer[] {
  return ([1, 6, 12] as SubscriptionTerm[]).map((term, index) => ({
    id: `${tier}-${term}m`,
    planId: tier === "plus" ? "quavik-plus" : "quavik-max",
    termMonths: term,
    priceMinor: (tier === "plus"
      ? [29900, 149900, 239900]
      : [49900, 249900, 399900])[index],
    currency: "INR",
    editVersion: 1,
    monthlyBaselineMinor: tier === "plus" ? 29900 : 49900,
    savingPercent: 0,
    autoRenew: true,
  }));
}
function catalogue(): PlanCatalogue {
  return {
    plans: [
      {
        id: "free",
        name: "Quavik Free",
        priceMinor: 0,
        currency: "INR",
        description: "Build your rhythm.",
        focus: limits(0),
        incidentAccess: "FIRST",
        companyAccess: false,
        featured: false,
        offers: [],
      },
      {
        id: "quavik-plus",
        name: "Quavik Plus",
        priceMinor: 149900,
        currency: "INR",
        description: "Investigate and improve.",
        focus: limits(1),
        incidentAccess: "ALL",
        companyAccess: false,
        featured: true,
        offers: offers("plus"),
      },
      {
        id: "quavik-max",
        name: "Quavik Max",
        priceMinor: 249900,
        currency: "INR",
        description: "Bring it together.",
        focus: limits(2),
        incidentAccess: "ALL",
        companyAccess: true,
        featured: false,
        offers: offers("max"),
      },
    ],
    paymentAvailable: true,
    paymentMode: "TEST",
    pricingNote:
      "Subscriptions renew for the selected term. AI credits are separate.",
  };
}
function freeAccess(): MyLearningPlan {
  return {
    planId: "free",
    planName: "Free",
    ownedProductIds: [],
    focus: limits(0),
    incidentAccess: "FIRST",
    companyAccess: false,
    paymentMode: "TEST",
    currentSubscription: null,
    grandfathered: false,
    subscriptionPurchaseAllowed: true,
  };
}
let plans: PlanCatalogue, mine: MyLearningPlan;
const checkout = vi.fn(),
  id = "12345678-1234-4234-8234-123456789abc",
  clients: QueryClient[] = [];
function response(
  body: any,
  patch: Partial<BillingSubscription> = {},
): BillingSubscription {
  const offer = plans.plans
    .flatMap((plan) => plan.offers)
    .find((item) => item.id === body.offerId)!;
  return {
    id,
    subscriptionId: id,
    offerId: body.offerId,
    offerVersion: body.expectedVersion,
    planId: offer.planId,
    planName: offer.planId === "quavik-plus" ? "Quavik Plus" : "Quavik Max",
    termMonths: offer.termMonths,
    amountMinor: offer.priceMinor,
    currency: offer.currency,
    mode: "TEST",
    provider: "RAZORPAY",
    clientRequestId: body.clientRequestId,
    state: "CREATED",
    providerStatus: "created",
    url: "https://rzp.io/rzp/QuavikQa",
    paidUntil: null,
    accessActive: false,
    canCancel: true,
    canReconcile: true,
    cancelAtEnd: false,
    autoRenews: true,
    totalCycles:
      offer.termMonths === 1 ? 120 : offer.termMonths === 6 ? 20 : 10,
    billedCycles: 0,
    createdAt: "2026-11-15T08:00:00Z",
    updatedAt: "2026-11-15T08:00:00Z",
    message: "Authorize the mandate.",
    ...patch,
  };
}
function mount(user: User | null = null, navigate = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionContext.Provider value={{ user }}>
          <PricingPage navigateToCheckout={navigate} />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function card(name = "Quavik Plus") {
  return screen.getByRole("article", { name });
}
function acknowledge(name = "Quavik Plus") {
  fireEvent.click(
    within(card(name)).getByRole("checkbox", {
      name: /I agree to recurring charges/,
    }),
  );
}
beforeEach(() => {
  sessionStorage.clear();
  plans = catalogue();
  mine = freeAccess();
  checkout
    .mockReset()
    .mockImplementation((_path, _method, body) =>
      Promise.resolve(response(body)),
    );
  vi.mocked(api)
    .mockReset()
    .mockImplementation((path, method, body) =>
      path === "/plans"
        ? Promise.resolve(plans)
        : path === "/plans/me"
          ? Promise.resolve(mine)
          : checkout(path, method, body),
    );
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

it("shows server annual totals prominently, computes actual monthly equivalents and preserves all three capability columns", async () => {
  plans.plans[1].offers[2] = {
    ...plans.plans[1].offers[2],
    priceMinor: 219900,
  };
  mount();
  const plus = await screen.findByRole("article", { name: "Quavik Plus" });
  expect(screen.getAllByRole("article")).toHaveLength(3);
  expect(screen.getByRole("button", { name: "12 months" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    within(plus).getByText("₹2,199", { selector: "strong.q-plan-price" }),
  ).toBeVisible();
  expect(plus).toHaveTextContent("Total billed every 12 months");
  expect(plus).toHaveTextContent("₹183.25/month");
  expect(plus).toHaveTextContent("Save 38% vs 12 monthly payments");
  expect(
    within(card("Quavik Free"))
      .getByText("All five incident labs & reviewed fixes")
      .closest("li"),
  ).toHaveClass("is-excluded");
  expect(
    within(plus).getByText("Company DSA & SQL collections").closest("li"),
  ).toHaveClass("is-excluded");
  expect(
    within(card("Quavik Max")).getByText("Saved focus routines").closest("li"),
  ).toHaveClass("is-included");
  expect(plus).toHaveTextContent("12 starts per day · up to 90 minutes each");
  expect(
    screen.queryByText(/offer ends|most popular|pay once|no auto-renewal/i),
  ).not.toBeInTheDocument();
});
it("changes both full charges together for one and six months, with keyboard access and no anonymous purchase", async () => {
  mount();
  await screen.findByRole("article", { name: "Quavik Plus" });
  fireEvent.click(screen.getByRole("button", { name: "1 month" }));
  expect(
    within(card()).getByText("₹299", { selector: "strong" }),
  ).toBeVisible();
  expect(
    within(card("Quavik Max")).getByText("₹499", { selector: "strong" }),
  ).toBeVisible();
  fireEvent.keyDown(screen.getByRole("button", { name: "1 month" }), {
    key: "ArrowRight",
  });
  expect(screen.getByRole("button", { name: "6 months" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "6 months" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    within(card()).getByText("₹1,499", { selector: "strong" }),
  ).toBeVisible();
  expect(
    within(card("Quavik Max")).getByText("₹2,499", { selector: "strong" }),
  ).toBeVisible();
  expect(card()).toHaveTextContent("Save 16%");
  expect(checkout).not.toHaveBeenCalled();
});
it("offers guest registration and plan sign-in, preserving the selected public term in session", async () => {
  mount();
  expect(
    await screen.findByRole("link", { name: "Choose Quavik Plus" }),
  ).toHaveAttribute("href", "/login?next=%2Fpricing%23plus");
  expect(screen.getByRole("link", { name: /Start for free/ })).toHaveAttribute(
    "href",
    "/register",
  );
  fireEvent.click(screen.getByRole("button", { name: "6 months" }));
  expect(sessionStorage.getItem("quavik-pricing-term")).toBe("6");
  expect(checkout).not.toHaveBeenCalled();
  expect(vi.mocked(api).mock.calls.some(([path]) => path === "/plans/me")).toBe(
    false,
  );
});
it("keeps the full comparison inert until explicitly opened", async () => {
  mount();
  await screen.findByRole("article", { name: "Quavik Plus" });
  const button = screen.getByRole("button", { name: "Compare all features" }),
    controls = button.getAttribute("aria-controls")!.split(" ");
  controls.forEach((id) =>
    expect(document.getElementById(id)).toHaveAttribute("hidden"),
  );
  fireEvent.click(button);
  expect(
    screen.getByRole("region", { name: "More Quavik Free features" }),
  ).toBeVisible();
  expect(screen.getAllByText("AI credits purchased separately")).toHaveLength(
    3,
  );
  fireEvent.click(screen.getByRole("button", { name: "View less" }));
  controls.forEach((id) =>
    expect(document.getElementById(id)).toHaveAttribute("inert"),
  );
});
it("requires explicit recurring consent and resets it when the term changes", async () => {
  mount(learner);
  const button = await screen.findByRole("button", {
    name: "Subscribe to Quavik Plus",
  });
  expect(button).toBeDisabled();
  acknowledge();
  expect(button).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "6 months" }));
  expect(
    within(card()).getByRole("checkbox", {
      name: /I agree to recurring charges/,
    }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: "Subscribe to Quavik Plus" }),
  ).toBeDisabled();
  expect(card()).toHaveTextContent("₹1,499 every 6 months");
  expect(checkout).not.toHaveBeenCalled();
});
it("posts only the selected offer, immutable version and UUID after consent, then opens a safe hosted mandate", async () => {
  const navigate = vi.fn();
  mount(learner, navigate);
  await screen.findByRole("button", { name: "Subscribe to Quavik Plus" });
  fireEvent.click(screen.getByRole("button", { name: "6 months" }));
  acknowledge();
  fireEvent.click(
    screen.getByRole("button", { name: "Subscribe to Quavik Plus" }),
  );
  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith("https://rzp.io/rzp/QuavikQa"),
  );
  expect(checkout).toHaveBeenCalledWith("/billing/subscriptions", "POST", {
    offerId: "plus-6m",
    expectedVersion: 1,
    clientRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  expect(
    screen.getByRole("link", {
      name: "Return to Quavik to review subscription status",
    }),
  ).toHaveAttribute("href", `/subscription?subscription=${id}`);
});
it("blocks duplicate mandates while a subscription is paid through or awaiting authorization", async () => {
  mine = {
    ...mine,
    planId: "quavik-plus",
    planName: "Quavik Plus",
    subscriptionPurchaseAllowed: false,
    currentSubscription: response(
      { offerId: "plus-12m", expectedVersion: 1, clientRequestId: id },
      {
        state: "ACTIVE",
        accessActive: true,
        paidUntil: "2027-11-15T08:00:00Z",
        cancelAtEnd: true,
      },
    ),
  };
  mount(learner);
  await screen.findByText(/Changing tier or term requires/);
  expect(
    screen.getByRole("link", { name: "Manage existing subscription" }),
  ).toHaveAttribute("href", "/subscription");
  expect(
    screen.queryByRole("button", { name: /Subscribe to/ }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/₹1,000|Upgrade to Max/)).not.toBeInTheDocument();
  expect(checkout).not.toHaveBeenCalled();
});
it("preserves a legacy Max buyer's benefits without selling the same or lesser recurring access", async () => {
  mine = {
    ...mine,
    planId: "quavik-max",
    planName: "Quavik Max",
    ownedProductIds: ["quavik-max"],
    focus: limits(2),
    incidentAccess: "ALL",
    companyAccess: true,
    grandfathered: true,
    subscriptionPurchaseAllowed: false,
  };
  mount(learner);
  expect(
    await screen.findByText(
      /earlier one-time plan keeps its existing benefits/,
    ),
  ).toBeVisible();
  expect(
    screen.getAllByRole("link", { name: "Manage your current access" }),
  ).toHaveLength(2);
  expect(
    screen.queryByRole("button", { name: /Subscribe to/ }),
  ).not.toBeInTheDocument();
});
it("keeps permanent Plus access while allowing only the server-authorized higher Max subscription", async () => {
  mine = {
    ...mine,
    planId: "quavik-plus",
    planName: "Quavik Plus",
    ownedProductIds: ["quavik-plus"],
    focus: limits(1),
    incidentAccess: "ALL",
    grandfathered: true,
    subscriptionPurchaseAllowed: true,
  };
  mount(learner);
  await screen.findByText(/earlier one-time plan keeps its existing benefits/);
  expect(
    within(card()).getByRole("link", { name: "Manage your current access" }),
  ).toHaveAttribute("href", "/subscription");
  expect(within(card()).queryByRole("checkbox")).not.toBeInTheDocument();
  acknowledge("Quavik Max");
  expect(
    screen.getByRole("button", { name: "Subscribe to Quavik Max" }),
  ).toBeEnabled();
  expect(
    screen.getByText(/Your existing Plus benefits stay intact/),
  ).toBeVisible();
  expect(checkout).not.toHaveBeenCalled();
});
it("keeps earlier capability passes separate and allows an eligible new subscription", async () => {
  mine.ownedProductIds = ["incident-pack"];
  mount(learner);
  expect(await screen.findByText(/earlier passes remain active/)).toBeVisible();
  acknowledge();
  expect(
    screen.getByRole("button", { name: "Subscribe to Quavik Plus" }),
  ).toBeEnabled();
});
it("blocks checkout when the owner's current access cannot be confirmed", async () => {
  vi.mocked(api).mockImplementation((path) =>
    path === "/plans"
      ? Promise.resolve(plans)
      : Promise.reject(new ApiError("Access unavailable", 503)),
  );
  mount(learner);
  await screen.findByText("Access unavailable");
  screen
    .getAllByRole("button", { name: "Refresh access before checkout" })
    .forEach((button) => expect(button).toBeDisabled());
  expect(checkout).not.toHaveBeenCalled();
});
it("requires a new explicit authorization and acknowledgement after a definitive offer change", async () => {
  checkout
    .mockRejectedValueOnce(
      new ApiError("Subscription price changed", 409, {
        code: "SUBSCRIPTION_PRICE_CHANGED",
      }),
    )
    .mockImplementation((_path, _method, body) =>
      Promise.resolve(response(body)),
    );
  const navigate = vi.fn();
  mount(learner, navigate);
  await screen.findByRole("button", { name: "Subscribe to Quavik Plus" });
  acknowledge();
  fireEvent.click(
    screen.getByRole("button", { name: "Subscribe to Quavik Plus" }),
  );
  await screen.findByText("Subscription price changed");
  const first = checkout.mock.calls[0][2];
  plans = {
    ...plans,
    plans: plans.plans.map((plan) =>
      plan.id === "quavik-plus"
        ? {
            ...plan,
            offers: plan.offers.map((offer) =>
              offer.termMonths === 12
                ? { ...offer, editVersion: 2, priceMinor: 249900 }
                : offer,
            ),
          }
        : plan,
    ),
  };
  fireEvent.click(
    screen.getByRole("button", { name: "Review updated subscription prices" }),
  );
  await waitFor(() =>
    expect(
      within(card()).getByText("₹2,499", { selector: "strong.q-plan-price" }),
    ).toBeVisible(),
  );
  expect(
    within(card()).getByRole("checkbox", {
      name: /I agree to recurring charges/,
    }),
  ).not.toBeChecked();
  expect(checkout).toHaveBeenCalledTimes(1);
  acknowledge();
  fireEvent.click(
    screen.getByRole("button", { name: "Subscribe to Quavik Plus" }),
  );
  await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
  expect(checkout.mock.calls[1][2]).toMatchObject({
    offerId: "plus-12m",
    expectedVersion: 2,
  });
  expect(checkout.mock.calls[1][2].clientRequestId).not.toBe(
    first.clientRequestId,
  );
});
it("does not silently replace an unknown request after the visible term changes", async () => {
  checkout.mockRejectedValueOnce(
    new ApiError("Provider response interrupted", 0),
  );
  const navigate = vi.fn();
  mount(learner, navigate);
  await screen.findByRole("button", { name: "Subscribe to Quavik Plus" });
  acknowledge();
  fireEvent.click(
    screen.getByRole("button", { name: "Subscribe to Quavik Plus" }),
  );
  await screen.findByText("Provider response interrupted");
  fireEvent.click(screen.getByRole("button", { name: "1 month" }));
  acknowledge();
  expect(
    within(card()).getByRole("button", {
      name: "Review saved subscription first",
    }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Check saved subscription request" }),
  );
  expect(
    await screen.findByRole("link", { name: "Review subscription status" }),
  ).toHaveAttribute("href", `/subscription?subscription=${id}`);
  expect(checkout.mock.calls[0][2]).toEqual(checkout.mock.calls[1][2]);
  expect(navigate).not.toHaveBeenCalled();
});
it("keeps unavailable recurring checkout disabled while free learning remains usable", async () => {
  plans.paymentAvailable = false;
  plans.paymentUnavailableReason = "Razorpay subscriptions are not configured";
  mount(learner);
  expect(await screen.findByText(plans.paymentUnavailableReason)).toBeVisible();
  screen
    .getAllByRole("button", { name: "Subscriptions unavailable" })
    .forEach((button) => expect(button).toBeDisabled());
  expect(
    screen.getByRole("link", { name: /Your free learning/ }),
  ).toHaveAttribute("href", "/prep");
  expect(checkout).not.toHaveBeenCalled();
});
it("routes a definitively rejected provider request to saved-status review instead of repeatedly retrying it", async () => {
  checkout.mockImplementationOnce((_path, _method, body) =>
    Promise.resolve(
      response(body, {
        state: "FAILED",
        failureCode: "PROVIDER_REJECTED",
        url: null,
        canReconcile: false,
        message: "The merchant account needs subscription activation.",
      }),
    ),
  );
  const navigate = vi.fn();
  mount(learner, navigate);
  await screen.findByRole("button", { name: "Subscribe to Quavik Plus" });
  acknowledge();
  fireEvent.click(
    screen.getByRole("button", { name: "Subscribe to Quavik Plus" }),
  );
  await screen.findByText(
    "The merchant account needs subscription activation.",
  );
  expect(
    screen.getAllByRole("button", { name: "Review rejected subscription" }),
  ).toHaveLength(2);
  screen
    .getAllByRole("button", { name: "Review rejected subscription" })
    .forEach((button) => expect(button).toBeDisabled());
  expect(
    screen.getByRole("link", { name: "Review subscription status" }),
  ).toHaveAttribute("href", `/subscription?subscription=${id}`);
  expect(checkout).toHaveBeenCalledOnce();
  expect(navigate).not.toHaveBeenCalled();
});
it("does not invent subscription prices or fall back to old one-time amounts on incomplete or unavailable offers", async () => {
  plans.plans[1].offers = [];
  mount();
  expect(
    await screen.findByText(/subscription catalogue is incomplete/),
  ).toBeVisible();
  expect(screen.queryByText("₹1,499")).not.toBeInTheDocument();
  expect(checkout).not.toHaveBeenCalled();
});
it("retries a failed public catalogue read without inventing a quote", async () => {
  vi.mocked(api).mockRejectedValueOnce(
    new ApiError("Pricing unavailable", 503),
  );
  mount();
  expect(await screen.findByText("Pricing unavailable")).toBeVisible();
  expect(screen.queryByText("₹2,399")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(
    await screen.findByRole("article", { name: "Quavik Plus" }),
  ).toBeVisible();
});
it("formats bounded server minor amounts and rejects unsafe hosted destinations", () => {
  expect(formatPlanPrice(239900, "INR")).toBe("₹2,399");
  for (const amount of [NaN, -1, 1.5, Infinity])
    expect(formatPlanPrice(amount, "INR")).toBe("Price unavailable");
  expect(formatPlanPrice(100, "INVALID")).toBe("Price unavailable");
  for (const url of [
    "javascript:alert(1)",
    "http://rzp.io/i/a",
    "https://rzp.io.evil/i/a",
    "https://rzp.io/i/a?paid=true",
    "https://user@rzp.io/i/a",
  ])
    expect(secureCheckoutDestination(url)).toBeUndefined();
  expect(secureCheckoutDestination("https://rzp.io/rzp/QuavikQa")).toBe(
    "https://rzp.io/rzp/QuavikQa",
  );
});
