import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { api, ApiError } from "./api";
import { AdminPlanPricing } from "./plan-pricing-admin";
import { SessionContext } from "./ui";
import type { User } from "./types";
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const admin: User = {
  id: "price-admin",
  displayName: "Admin",
  email: "admin@example.test",
  role: "ADMIN",
  timezone: "UTC",
};
const pricing = (version = 0) => ({
  version,
  plans: ["plus", "max"].map((tier) => ({
    id: `quavik-${tier}`,
    name: `Quavik ${tier}`,
    offers: [1, 6, 12].map((term, index) => ({
      id: `${tier}-${term}m`,
      planId: `quavik-${tier}`,
      termMonths: term,
      priceMinor: (tier === "plus"
        ? [29900, 149900, 239900]
        : [49900, 249900, 399900])[index],
      currency: "INR",
      editVersion: 1,
      monthlyBaselineMinor: tier === "plus" ? 29900 : 49900,
      savingPercent: 0,
      autoRenew: true,
    })),
  })),
});
const clients: QueryClient[] = [];
function mount(user = admin) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionContext.Provider value={{ user }}>
          <AdminPlanPricing />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset().mockResolvedValue(pricing());
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
it("edits and saves all six full-term INR charges with one expected version and no old upgrade price", async () => {
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit subscription prices" }),
  );
  expect(screen.getAllByRole("textbox")).toHaveLength(6);
  fireEvent.change(screen.getByLabelText("Plus · 6 months total price (INR)"), {
    target: { value: "1599.50" },
  });
  fireEvent.change(screen.getByLabelText("Max · 12 months total price (INR)"), {
    target: { value: "4199.50" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save subscription prices" }),
  );
  await screen.findByText(/Subscription prices saved and audited/);
  expect(api).toHaveBeenCalledWith("/admin/plans/pricing", "PUT", {
    expectedVersion: 0,
    offers: [
      { id: "plus-1m", priceMinor: 29900 },
      { id: "plus-6m", priceMinor: 159950 },
      { id: "plus-12m", priceMinor: 239900 },
      { id: "max-1m", priceMinor: 49900 },
      { id: "max-6m", priceMinor: 249900 },
      { id: "max-12m", priceMinor: 419950 },
    ],
  });
  expect(screen.queryByText(/Plus → Max upgrade/)).not.toBeInTheDocument();
});
it("derives savings from the draft one-month baseline instead of inventing a discount", async () => {
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit subscription prices" }),
  );
  fireEvent.change(screen.getByLabelText("Plus · 1 month total price (INR)"), {
    target: { value: "100" },
  });
  const annual = screen
    .getByRole("heading", { name: "Plus · 12 months" })
    .closest("article")!;
  expect(annual).not.toHaveTextContent(/less than/);
  expect(annual).toHaveTextContent("₹199.92/month equivalent");
  expect(api).not.toHaveBeenCalledWith(
    "/admin/plans/pricing",
    "PUT",
    expect.anything(),
  );
});
it("rejects invalid same-term tier ordering and fractional minor values before sending", async () => {
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit subscription prices" }),
  );
  fireEvent.change(screen.getByLabelText("Max · 6 months total price (INR)"), {
    target: { value: "999" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save subscription prices" }),
  );
  expect(await screen.findByText(/Max must cost more than Plus/)).toBeVisible();
  fireEvent.change(screen.getByLabelText("Max · 6 months total price (INR)"), {
    target: { value: "2499.001" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save subscription prices" }),
  );
  expect(await screen.findByText(/at most two decimal places/)).toBeVisible();
  expect(vi.mocked(api).mock.calls.some(([, method]) => method === "PUT")).toBe(
    false,
  );
});
it("keeps all edited prices after stale CAS and requires explicit adoption of the newer version", async () => {
  let version = 0;
  vi.mocked(api).mockImplementation((_path, method) =>
    method === "PUT"
      ? Promise.reject(new ApiError("Prices changed in another tab", 409))
      : Promise.resolve(pricing(version)),
  );
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit subscription prices" }),
  );
  fireEvent.change(screen.getByLabelText("Plus · 6 months total price (INR)"), {
    target: { value: "1799" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save subscription prices" }),
  );
  await screen.findByText(/Your six edited prices are preserved/);
  expect(
    screen.getByLabelText("Plus · 6 months total price (INR)"),
  ).toHaveValue("1799");
  version = 1;
  fireEvent.click(screen.getByRole("button", { name: "Reload server prices" }));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Use current version and keep my edits",
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Save subscription prices" }),
  );
  await waitFor(() =>
    expect(
      vi
        .mocked(api)
        .mock.calls.filter(([, method]) => method === "PUT")
        .at(-1)?.[2],
    ).toMatchObject({
      expectedVersion: 1,
      offers: expect.arrayContaining([{ id: "plus-6m", priceMinor: 179900 }]),
    }),
  );
});
it("does not discard the private six-price draft when a discard confirmation is declined", async () => {
  mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Edit subscription prices" }),
  );
  fireEvent.change(screen.getByLabelText("Plus · 1 month total price (INR)"), {
    target: { value: "349" },
  });
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  fireEvent.click(
    screen.getByRole("button", { name: "Cancel editing prices" }),
  );
  expect(screen.getByLabelText("Plus · 1 month total price (INR)")).toHaveValue(
    "349",
  );
});
it("offers no admin pricing controls or reads to a learner", () => {
  mount({ ...admin, role: "LEARNER" });
  expect(screen.getByText("Administrator access required.")).toBeVisible();
  expect(api).not.toHaveBeenCalled();
});
