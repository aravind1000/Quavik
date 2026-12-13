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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { AdminGoodiesPage } from "./admin-goodies";
import type { AdminGoodie, GoodieOrder } from "./goodies-types";
import type { User } from "./types";
import { SessionContext } from "./ui";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
const admin: User = {
  id: "goodies-admin",
  email: "admin@example.test",
  displayName: "Admin",
  role: "ADMIN",
  timezone: "UTC",
};
function item(overrides: Partial<AdminGoodie> = {}): AdminGoodie {
  return {
    id: "review-kit",
    version: 1,
    latestVersion: 1,
    liveVersion: 1,
    hasUnpublishedChanges: false,
    title: "Reviewed learning kit",
    summary: "A useful set of original study prompts.",
    description:
      "An original learning kit with reviewed prompts and thoughtful revision questions.",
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
    fulfilmentInstructions:
      "Download your original kit from the authorized order page.",
    sortOrder: 0,
    featured: true,
    artifactId: "pattern-review-cards-v1",
    manualReady: false,
    stockVersion: 0,
    validationErrors: [],
    ...overrides,
  };
}
function fulfilledOrder(): GoodieOrder {
  return {
    id: "private-order",
    version: 1,
    productId: "review-kit",
    productVersion: 1,
    title: "Reviewed learning kit",
    priceCoins: 5,
    category: "DIGITAL",
    fulfilment: "DIGITAL",
    illustrationId: "CARDS",
    status: "FULFILLED",
    requiresShipping: false,
    shipping: null,
    fulfilmentSlaDays: null,
    fulfilmentInstructions: "Authorized digital download.",
    fulfilmentNote: "",
    refundReason: "",
    createdAt: "2026-11-14T10:00:00Z",
    updatedAt: "2026-11-14T10:00:00Z",
    processedAt: null,
    fulfilledAt: "2026-11-14T10:00:00Z",
    refundedAt: null,
    downloadedAt: null,
    downloadAvailable: true,
    downloadHref: "/api/goodies/orders/private-order/download",
    canCancel: false,
    provenance: "SERVER_REDEMPTION",
  };
}
let product: AdminGoodie, orders: GoodieOrder[];
const clients: QueryClient[] = [];
function app(user: User | null = admin) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/admin?section=goodies"]}>
        <SessionContext.Provider value={{ user }}>
          <AdminGoodiesPage />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  product = item();
  orders = [];
  request.mockReset();
  sessionStorage.clear();
  localStorage.clear();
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
  request.mockImplementation(async (path, method = "GET", body) => {
    if (path.startsWith("/admin/goodies/products?") && method === "GET")
      return {
        items: [product],
        total: 1,
        page: 0,
        size: 20,
        hasNext: false,
        artifacts: [
          {
            id: "pattern-review-cards-v1",
            title: "Original pattern cards",
            filename: "patterns.html",
            downloadHref:
              "/api/admin/goodies/artifacts/pattern-review-cards-v1/download",
          },
        ],
        illustrations: ["CARDS", "MUG"],
      };
    if (path.startsWith("/admin/goodies/orders?") && method === "GET")
      return {
        items: orders,
        total: orders.length,
        page: 0,
        size: 20,
        hasNext: false,
      };
    if (path.endsWith("/preview")) return { product, errors: [], valid: true };
    if (path.endsWith("/validate"))
      return { version: product.version, errors: [], valid: true };
    if (path.endsWith("/publish")) {
      product = {
        ...product,
        publication: (body as { publication: "PUBLISHED" }).publication,
        liveVersion: product.version,
        hasUnpublishedChanges: false,
      };
      return product;
    }
    if (path === "/admin/goodies/products" && method === "POST") {
      product = item({
        ...(body as Partial<AdminGoodie>),
        publication: "DRAFT",
        liveVersion: null,
      });
      return product;
    }
    if (path === "/admin/goodies/products/review-kit" && method === "PUT") {
      product = item({
        ...product,
        ...(body as Partial<AdminGoodie>),
        version: product.version + 1,
        latestVersion: product.version + 1,
        publication: "DRAFT",
        hasUnpublishedChanges: true,
      });
      return product;
    }
    throw new Error("Unexpected test endpoint: " + path);
  });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});
async function openExisting() {
  const list = await screen.findByRole("region", { name: "Goodies products" });
  fireEvent.click(
    await within(list).findByRole("button", { name: /Reviewed learning kit/ }),
  );
  return screen.getByRole("region", { name: "Goodie editor" });
}

describe("Goodies administration", () => {
  it("does not query private products or orders for a learner", () => {
    render(app({ ...admin, role: "LEARNER" }));
    expect(
      screen.getByRole("heading", { name: "Administrator access required" }),
    ).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });
  it("creates a draft with an allowlisted artifact and requires a separate versioned publish confirmation", async () => {
    render(app());
    await screen.findByRole("button", { name: "New goodie" });
    fireEvent.click(screen.getByRole("button", { name: "New goodie" }));
    const editor = screen.getByRole("region", { name: "Goodie editor" });
    fireEvent.change(within(editor).getByLabelText("Stable product ID"), {
      target: { value: "new-review-kit" },
    });
    fireEvent.change(within(editor).getByLabelText("Product title"), {
      target: { value: "New original review kit" },
    });
    fireEvent.change(within(editor).getByLabelText("Short summary"), {
      target: { value: "Original questions for thoughtful practice." },
    });
    fireEvent.change(within(editor).getByLabelText("Description"), {
      target: {
        value:
          "A new original set of guided review prompts and reflection questions.",
      },
    });
    fireEvent.change(
      within(editor).getByLabelText("Reviewed digital artifact"),
      { target: { value: "pattern-review-cards-v1" } },
    );
    fireEvent.click(within(editor).getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/admin/goodies/products",
        "POST",
        expect.objectContaining({
          id: "new-review-kit",
          artifactId: "pattern-review-cards-v1",
          priceCoins: 5,
        }),
      ),
    );
    expect(request.mock.calls.some(([path]) => path.endsWith("/publish"))).toBe(
      false,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Publish available reward" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Publish this product?",
    });
    expect(request.mock.calls.some(([path]) => path.endsWith("/publish"))).toBe(
      false,
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm publication" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/admin/goodies/products/new-review-kit/publish",
        "POST",
        { expectedVersion: 1, publication: "PUBLISHED" },
      ),
    );
  });
  it("preserves a stale product draft across a rejected save and an order-queue round trip", async () => {
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/admin/goodies/products/review-kit" && method === "PUT")
        throw new ApiError("Another administrator updated this product.", 409);
      return original(path, method, body);
    });
    render(app());
    const editor = await openExisting();
    fireEvent.change(within(editor).getByLabelText("Product title"), {
      target: { value: "My unsaved improvement" },
    });
    fireEvent.click(within(editor).getByRole("button", { name: "Save draft" }));
    await within(editor).findByRole("alert");
    expect(request).toHaveBeenCalledWith(
      "/admin/goodies/products/review-kit",
      "PUT",
      expect.objectContaining({
        expectedVersion: 1,
        title: "My unsaved improvement",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Order queue" }));
    fireEvent.click(screen.getByRole("button", { name: "Products" }));
    expect(screen.getByLabelText("Product title")).toHaveValue(
      "My unsaved improvement",
    );
    expect(
      screen.getByRole("button", { name: "Publish available reward" }),
    ).toBeDisabled();
  });
  it("updates inventory with its own stock version without overwriting unsaved product edits", async () => {
    product = item({
      fulfilment: "MANUAL",
      category: "MERCHANDISE",
      illustrationId: "MUG",
      artifactId: null,
      manualReady: true,
      fulfilmentSlaDays: 7,
      stockRemaining: 10,
      stockVersion: 3,
    });
    const original = request.getMockImplementation()!;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/admin/goodies/products/review-kit/stock") {
        product = { ...product, stockRemaining: 7, stockVersion: 4 };
        return product;
      }
      return original(path, method, body);
    });
    render(app());
    const editor = await openExisting();
    fireEvent.change(within(editor).getByLabelText("Short summary"), {
      target: { value: "This local editorial change must remain untouched." },
    });
    fireEvent.change(within(editor).getByLabelText("Set available stock"), {
      target: { value: "7" },
    });
    fireEvent.click(
      within(editor).getByRole("button", { name: "Update inventory" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/admin/goodies/products/review-kit/stock",
        "PUT",
        { expectedStockVersion: 3, stock: 7 },
      ),
    );
    await within(editor).findByText(/Current stock: 7/);
    expect(within(editor).getByLabelText("Short summary")).toHaveValue(
      "This local editorial change must remain untouched.",
    );
  });
  it("records a versioned refund reason through the real transition endpoint without showing a successful refund before response", async () => {
    orders = [fulfilledOrder()];
    const original = request.getMockImplementation()!;
    let resolve!: (value: GoodieOrder) => void;
    request.mockImplementation(async (path, method = "GET", body) => {
      if (path === "/admin/goodies/orders/private-order/transition")
        return new Promise<GoodieOrder>((done) => {
          resolve = done;
        });
      return original(path, method, body);
    });
    render(app());
    fireEvent.click(screen.getByRole("button", { name: "Order queue" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Manage order" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Manage Goodies order" });
    fireEvent.change(within(dialog).getByLabelText("New order status"), {
      target: { value: "REFUNDED" },
    });
    fireEvent.change(
      within(dialog).getByLabelText("Cancellation or refund reason"),
      { target: { value: "Learner requested a refund." } },
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm order update" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/admin/goodies/orders/private-order/transition",
        "POST",
        {
          expectedVersion: 1,
          status: "REFUNDED",
          note: "",
          reason: "Learner requested a refund.",
        },
      ),
    );
    expect(within(dialog).queryByText(/Order updated/)).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Updating order…" }),
    ).toBeDisabled();
    resolve({
      ...orders[0],
      version: 2,
      status: "REFUNDED",
      downloadAvailable: false,
      refundReason: "Learner requested a refund.",
    });
    await within(dialog).findByText(/Order updated/);
    expect(within(dialog).getByText(/No further transition/)).toBeVisible();
  });
});
