import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
  AdminGoodie,
  AdminGoodieBody,
  Goodie,
  GoodieCatalogue,
  GoodieOrder,
  GoodieOrderPage,
  GoodieRedemption,
  GoodieWallet,
} from "../src/goodies-types";

type Account = { api: APIRequestContext; id: string; email: string };
type Accounts = {
  owner: Account;
  other: Account;
  admin: Account;
  manualId: string;
};
type Access = {
  owner: string | null;
  administrator: boolean;
  financial: boolean;
  errors: string[];
  rejected: string[];
};
const directory = "test-results/goodies";
const isolated = () =>
  process.env.QUAVIK_GOODIES_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const test = base.extend<{ access: Access }, { accounts: Accounts }>({
  access: [
    async ({ page, request }, use) => {
      expect(
        isolated(),
        "Goodies tests require exact disposable QA origins",
      ).toBe(true);
      const config = await request.get("/api/config");
      expect(config.status()).toBe(200);
      expect(await config.json()).toMatchObject({
        name: "Quavik",
        development: true,
      });
      const access: Access = {
        owner: null,
        administrator: false,
        financial: false,
        errors: [],
        rejected: [],
      };
      page.on("pageerror", (error) => access.errors.push(error.message));
      page.on("response", (response) => {
        if (
          response.status() >= 400 &&
          ["script", "stylesheet", "font", "image"].includes(
            response.request().resourceType(),
          )
        )
          access.errors.push(
            `Asset ${response.status()}: ${new URL(response.url()).pathname}`,
          );
      });
      await page.route("**/api/**", (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (url.origin !== "http://127.0.0.1:4173") {
          access.rejected.push("Unexpected API origin " + url.origin);
          return route.abort("blockedbyclient");
        }
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
          return route.continue();
        if (
          access.owner &&
          request.method() === "POST" &&
          url.pathname === "/api/rewards/sync"
        )
          return route.continue();
        if (
          access.owner &&
          access.financial &&
          request.method() === "POST" &&
          /^\/api\/goodies\/orders(?:\/[a-f0-9-]{36}\/cancel)?$/.test(
            url.pathname,
          )
        )
          return route.continue();
        if (
          access.owner &&
          access.administrator &&
          ["POST", "PUT"].includes(request.method()) &&
          /^\/api\/admin\/goodies\/(?:products(?:\/[a-z0-9-]+(?:\/(?:publish|archive|stock))?)?|orders\/[a-f0-9-]{36}\/transition)$/.test(
            url.pathname,
          )
        )
          return route.continue();
        access.rejected.push(`${request.method()} ${url.pathname}`);
        return route.abort("blockedbyclient");
      });
      await use(access);
      expect(access.errors, "Unfiltered JavaScript and asset failures").toEqual(
        [],
      );
      expect(
        access.rejected,
        "Only approved synthetic-account mutations are permitted",
      ).toEqual([]);
    },
    { auto: true },
  ],
  accounts: [
    async ({ playwright }, use) => {
      expect(isolated()).toBe(true);
      const contexts: APIRequestContext[] = [],
        learners: Account[] = [];
      const nonce = `${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
      try {
        for (const role of ["owner", "other"]) {
          const api = await playwright.request.newContext({
            baseURL: "http://127.0.0.1:8081",
          });
          contexts.push(api);
          expect(await (await api.get("/api/config")).json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
          const email = `goodies-${role}-${nonce}@example.test`,
            password = "GoodiesJourney!2026";
          const registration = await mutate(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic Goodies ${role}`,
            timezone: "UTC",
          });
          expect(registration.status()).toBe(200);
          const { developmentVerificationToken: token } =
            await registration.json();
          expect(typeof token).toBe("string");
          expect((await mutate(api, "/auth/verify", { token })).status()).toBe(
            200,
          );
          expect(
            (await mutate(api, "/auth/login", { email, password })).status(),
          ).toBe(200);
          const identity = await api.get("/api/auth/me");
          expect(identity.status()).toBe(200);
          const { id } = await identity.json();
          const account = { api, id, email };
          learners.push(account);
          expect(
            (
              await mutate(api, "/progress/dsa-window-sum", {
                status: "SELF_COMPLETED",
              })
            ).status(),
          ).toBe(200);
          const synced = await mutate(api, "/rewards/sync");
          expect(synced.status()).toBe(200);
          expect(await synced.json()).toMatchObject({
            awardedCoins: 5,
            balance: 5,
          });
          expect(
            (
              await mutate(
                api,
                "/gamification/preferences",
                {
                  expectedVersion: 0,
                  alias: `good_${role}_${nonce.slice(-8)}`,
                  optedIn: true,
                  equippedTitle: null,
                },
                "PUT",
              )
            ).status(),
          ).toBe(200);
        }
        const adminApi = await playwright.request.newContext({
          baseURL: "http://127.0.0.1:8081",
        });
        contexts.push(adminApi);
        expect(
          (
            await mutate(adminApi, "/auth/login", {
              email: "admin@quavik.local",
              password: "AdminQuavik!2026",
            })
          ).status(),
        ).toBe(200);
        const identity = await (await adminApi.get("/api/auth/me")).json();
        expect(identity.role).toBe("ADMIN");
        await use({
          owner: learners[0],
          other: learners[1],
          admin: { api: adminApi, id: identity.id, email: identity.email },
          manualId: `qa-goodie-${nonce}`,
        });
      } finally {
        for (const api of contexts) await api.dispose();
      }
    },
    { scope: "worker" },
  ],
});
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});
test.skip(
  !isolated(),
  "Requires QUAVIK_GOODIES_QA and exact disposable origins",
);
async function mutate(
  api: APIRequestContext,
  path: string,
  data: unknown = {},
  method = "POST",
) {
  expect(isolated()).toBe(true);
  const response = await api.get("/api/auth/csrf");
  expect(response.status()).toBe(200);
  const csrf = await response.json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function get<T>(account: Account, path: string): Promise<T> {
  const response = await account.api.get("/api" + path);
  expect(response.status(), path).toBe(200);
  return response.json();
}
async function signIn(
  page: Page,
  account: Account,
  access: Access,
  administrator = false,
) {
  expect(isolated()).toBe(true);
  await page.context().addCookies((await account.api.storageState()).cookies);
  const identity = await page.request.get("/api/auth/me");
  expect(identity.status()).toBe(200);
  expect(await identity.json()).toMatchObject({
    id: account.id,
    email: account.email,
  });
  access.owner = account.id;
  access.administrator = administrator;
}
async function capture(page: Page, name: string) {
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() =>
    window.scrollTo({ top: 0, left: 0, behavior: "instant" }),
  );
  await page.screenshot({
    path: `${directory}/${name}.png`,
    animations: "disabled",
    fullPage: false,
    mask: [page.locator(".ag-private-shipping")],
  });
}
async function contained(locator: Locator, width: number, height: number) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(height + 1);
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}
function productCard(page: Page, id: string) {
  return page
    .getByRole("region", { name: "Goodies catalogue", exact: true })
    .locator(`article[data-product-id="${id}"]`);
}
const consentLabel = "I confirm the coin cost and delivery method shown above.";

async function redeemInUi(page: Page, product: Goodie) {
  await page.goto(`/goodies?q=${encodeURIComponent(product.title)}`);
  await productCard(page, product.id)
    .getByRole("button", { name: `Redeem ${product.title}`, exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Confirm redemption",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("checkbox", { name: consentLabel, exact: true })
    .check();
  const pending = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/goodies/orders",
  );
  await dialog
    .getByRole("button", { name: "Confirm and redeem", exact: true })
    .click();
  const response = await pending;
  expect(response.status()).toBe(200);
  const order = (await response.json()) as GoodieOrder;
  await expect(
    page.getByRole("dialog", { name: "Redemption recorded", exact: true }),
  ).toBeVisible();
  return order;
}
async function publishInUi(page: Page, comingSoon = false) {
  await page
    .getByRole("button", {
      name: comingSoon ? "Publish coming soon" : "Publish available reward",
      exact: true,
    })
    .click();
  const confirmation = page.getByRole("dialog", {
    name: "Publish this product?",
    exact: true,
  });
  await confirmation
    .getByRole("button", { name: "Confirm publication", exact: true })
    .click();
  await expect(confirmation).toHaveCount(0);
}
async function adminTransition(
  page: Page,
  order: GoodieOrder,
  status: string,
  note = "",
  reason = "",
) {
  await page.goto("/admin?section=goodies&goodiesView=orders");
  await page
    .locator(`.ag-order-list article[data-order-id="${order.id}"]`)
    .getByRole("button", { name: "Manage order", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Manage Goodies order",
    exact: true,
  });
  await dialog
    .getByRole("combobox", { name: "New order status", exact: true })
    .selectOption(status);
  if (note)
    await dialog
      .getByRole("textbox", { name: "Fulfilment note", exact: true })
      .fill(note);
  if (reason)
    await dialog
      .getByRole("textbox", {
        name: "Cancellation or refund reason",
        exact: true,
      })
      .fill(reason);
  await dialog
    .getByRole("button", { name: "Confirm order update", exact: true })
    .click();
  await expect
    .poll(async () =>
      (await page.request.get(`/api/admin/goodies/orders/${order.id}`))
        .json()
        .then((value) => value.status),
    )
    .toBe(status);
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
}

test("real earnings redeem a digital artifact once, survive a lost response and remain on the leaderboard", async ({
  page,
  accounts,
  access,
  request,
}) => {
  const product = await get<Goodie>(
    accounts.owner,
    "/goodies/pattern-review-cards",
  );
  expect(product).toMatchObject({
    priceCoins: 5,
    available: true,
    fulfilment: "DIGITAL",
  });
  expect(
    await get<GoodieWallet>(accounts.owner, "/goodies/wallet"),
  ).toMatchObject({
    earnedCoins: 5,
    spentCoins: 0,
    refundedCoins: 0,
    availableCoins: 5,
  });
  await signIn(page, accounts.owner, access);
  access.financial = true;
  let intercepted = false,
    committed: GoodieOrder | undefined,
    submitted: GoodieRedemption | undefined;
  await page.route("**/api/goodies/orders", async (route) => {
    if (route.request().method() !== "POST" || intercepted)
      return route.fallback();
    expect(isolated()).toBe(true);
    expect(access.owner).toBe(accounts.owner.id);
    intercepted = true;
    submitted = route.request().postDataJSON() as GoodieRedemption;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    committed = (await response.json()) as GoodieOrder;
    await route.abort("failed");
  });
  await page.goto("/goodies?q=Pattern");
  await productCard(page, product.id)
    .getByRole("button", { name: `Redeem ${product.title}`, exact: true })
    .click();
  const confirmation = page.getByRole("dialog", {
    name: "Confirm redemption",
    exact: true,
  });
  await expect(
    confirmation.getByRole("button", {
      name: "Confirm and redeem",
      exact: true,
    }),
  ).toBeDisabled();
  await confirmation
    .getByRole("checkbox", { name: consentLabel, exact: true })
    .check();
  await confirmation
    .getByRole("button", { name: "Confirm and redeem", exact: true })
    .click();
  await expect(
    confirmation.getByRole("button", {
      name: "Retry same redemption",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(confirmation).toContainText("The outcome is not yet confirmed.");
  expect(committed).toBeDefined();
  expect(submitted).toBeDefined();
  await confirmation
    .getByRole("button", { name: "Retry same redemption", exact: true })
    .click();
  const recorded = page.getByRole("dialog", {
    name: "Redemption recorded",
    exact: true,
  });
  await expect(recorded).toBeVisible();
  await recorded
    .getByRole("link", { name: "View my order", exact: true })
    .click();
  const order = committed!;
  await expect(
    page.locator(`article[data-order-id="${order.id}"]`),
  ).toContainText("fulfilled");
  await expect(
    page.getByRole("button", { name: "Quavik coins: 0", exact: true }),
  ).toBeVisible();
  expect(
    await get<GoodieWallet>(accounts.owner, "/goodies/wallet"),
  ).toMatchObject({
    earnedCoins: 5,
    spentCoins: 5,
    refundedCoins: 0,
    availableCoins: 0,
  });
  const game = await get<{
    totalCoins: number;
    availableCoins: number;
    trophies: { earned: boolean }[];
  }>(accounts.owner, "/gamification/me");
  expect(game).toMatchObject({ totalCoins: 5, availableCoins: 0 });
  expect(game.trophies.every((item) => !item.earned)).toBe(true);
  const board = await get<{ own: { score: number } }>(
    accounts.owner,
    "/gamification/leaderboard",
  );
  expect(board.own.score).toBe(5);
  const repeat = await mutate(accounts.owner.api, "/goodies/orders", submitted);
  expect(repeat.status()).toBe(200);
  expect((await repeat.json()).id).toBe(order.id);
  expect(
    (await get<GoodieOrderPage>(accounts.owner, "/goodies/orders")).total,
  ).toBe(1);
  expect(
    (
      await mutate(accounts.owner.api, "/goodies/orders", {
        ...submitted,
        clientRequestId: randomUUID(),
      })
    ).status(),
  ).toBe(409);
  const downloading = page.waitForEvent("download");
  await page
    .locator(`article[data-order-id="${order.id}"]`)
    .getByRole("link", { name: "Download reward", exact: true })
    .click();
  const download = await downloading;
  await mkdir(directory, { recursive: true });
  const downloadedPath = test.info().outputPath("pattern-review-cards-v1.html");
  await mkdir(dirname(downloadedPath), { recursive: true });
  await download.saveAs(downloadedPath);
  const received = await readFile(downloadedPath),
    expected = await readFile(
      new URL(
        "../../backend/src/main/resources/goodies/pattern-review-cards-v1.html",
        import.meta.url,
      ),
    );
  expect(createHash("sha256").update(received).digest("hex")).toBe(
    createHash("sha256").update(expected).digest("hex"),
  );
  const kit = await page.context().newPage();
  const kitNetwork: string[] = [];
  try {
    await kit.route("**/*", (route) => {
      kitNetwork.push(route.request().url());
      return route.abort("blockedbyclient");
    });
    await kit.setViewportSize({ width: 794, height: 1123 });
    await kit.emulateMedia({ media: "print", colorScheme: "light" });
    await kit.setContent(received.toString("utf8"));
    await expect(
      kit.getByRole("heading", { name: "Pattern Review Cards", exact: true }),
    ).toBeVisible();
    await expect(kit.locator("article.card")).toHaveCount(12);
    await expect(kit.locator("script,iframe,link,img")).toHaveCount(0);
    await kit.screenshot({
      path: test.info().outputPath("pattern-review-cards-print.png"),
      animations: "disabled",
    });
    await kit.pdf({
      path: test.info().outputPath("pattern-review-cards-print.pdf"),
      format: "A4",
      preferCSSPageSize: true,
      printBackground: true,
    });
    expect(kitNetwork).toEqual([]);
  } finally {
    await kit.close();
  }
  const attachment = await accounts.owner.api.get(
    `/api/goodies/orders/${order.id}/download`,
  );
  expect(attachment.status()).toBe(200);
  expect(attachment.headers()["content-disposition"]).toContain("attachment");
  expect(attachment.headers()["content-security-policy"]).toContain("sandbox");
  expect(attachment.headers()["cache-control"]).toContain("no-store");
  expect(
    (await accounts.other.api.get(`/api/goodies/orders/${order.id}`)).status(),
  ).toBe(404);
  expect(
    (
      await accounts.other.api.get(`/api/goodies/orders/${order.id}/download`)
    ).status(),
  ).toBe(404);
  expect(
    (await request.get(`/api/goodies/orders/${order.id}/download`)).status(),
  ).toBe(401);
  expect(
    (
      await accounts.owner.api.get(
        "/api/admin/goodies/artifacts/pattern-review-cards-v1/download",
      )
    ).status(),
  ).toBe(403);
  await capture(page, "owned-digital-download-and-zero-available-balance");
  const downloadedOrder = await get<GoodieOrder>(
    accounts.owner,
    `/goodies/orders/${order.id}`,
  );
  const refunded = await mutate(
    accounts.admin.api,
    `/admin/goodies/orders/${order.id}/transition`,
    {
      expectedVersion: downloadedOrder.version,
      status: "REFUNDED",
      note: "",
      reason: "QA refund after verifying the original learning download.",
    },
  );
  expect(refunded.status()).toBe(200);
  expect(
    await get<GoodieWallet>(accounts.owner, "/goodies/wallet"),
  ).toMatchObject({
    earnedCoins: 5,
    spentCoins: 5,
    refundedCoins: 5,
    availableCoins: 5,
  });
  expect(
    (
      await accounts.owner.api.get(`/api/goodies/orders/${order.id}/download`)
    ).status(),
  ).toBe(403);
});

test("administrator publishes a real finite manual reward and concurrent redemptions reserve its one unit", async ({
  page,
  accounts,
  access,
  request,
}) => {
  await signIn(page, accounts.admin, access, true);
  await page.goto("/admin?section=goodies");
  await expect(
    page.getByRole("heading", { name: "Goodies studio", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New goodie", exact: true }).click();
  const editor = page.getByRole("region", {
    name: "Goodie editor",
    exact: true,
  });
  await editor
    .getByRole("textbox", { name: "Stable product ID", exact: true })
    .fill(accounts.manualId);
  await editor
    .getByRole("textbox", { name: "Product title", exact: true })
    .fill("QA local review slot");
  await editor
    .getByRole("textbox", { name: "Short summary", exact: true })
    .fill("A synthetic local review slot used only by disposable QA.");
  await editor
    .getByRole("textbox", { name: "Description", exact: true })
    .fill(
      "This fixture tests manual capacity and administrator processing locally. It promises no external booking, service or shipment.",
    );
  await editor
    .getByRole("combobox", { name: "Category", exact: true })
    .selectOption("EXPERIENCE");
  await editor
    .getByRole("combobox", { name: "Fulfilment method", exact: true })
    .selectOption("MANUAL");
  await editor
    .getByRole("combobox", { name: "Illustration", exact: true })
    .selectOption("EXPERIENCE");
  await editor
    .getByRole("spinbutton", { name: "Coin price", exact: true })
    .fill("5");
  await editor
    .getByRole("textbox", {
      name: "Public fulfilment instructions",
      exact: true,
    })
    .fill(
      "A QA administrator records this fictional local handoff in the private order note. No external action is performed.",
    );
  const savingNew = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/admin/goodies/products",
  );
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  const savedNew = await savingNew;
  expect(savedNew.status()).toBe(200);
  expect(await savedNew.json()).toMatchObject({
    id: accounts.manualId,
    version: 1,
    publication: "DRAFT",
  });
  await expect
    .poll(
      async () =>
        (
          await get<AdminGoodie>(
            accounts.admin,
            `/admin/goodies/products/${accounts.manualId}`,
          )
        ).version,
    )
    .toBe(1);
  expect(
    (await request.get(`/api/goodies/${accounts.manualId}`)).status(),
  ).toBe(404);
  await editor
    .getByRole("button", { name: "Preview saved edition", exact: true })
    .click();
  const preview = page.getByRole("dialog", {
    name: "Saved goodie preview",
    exact: true,
  });
  await expect(preview).toContainText("manual fulfilment");
  await capture(page, "administrator-saved-draft-readiness-preview");
  await preview
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await publishInUi(page, true);
  expect(
    await get<Goodie>(accounts.owner, `/goodies/${accounts.manualId}`),
  ).toMatchObject({
    publication: "COMING_SOON",
    available: false,
    stockRemaining: null,
  });
  await editor
    .getByRole("spinbutton", { name: "Delivery SLA (days)", exact: true })
    .fill("2");
  await editor
    .getByRole("checkbox", {
      name: "Manual delivery is configured and genuinely ready",
      exact: true,
    })
    .check();
  await editor.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await get<AdminGoodie>(
            accounts.admin,
            `/admin/goodies/products/${accounts.manualId}`,
          )
        ).version,
    )
    .toBe(2);
  expect(
    (await get<Goodie>(accounts.owner, `/goodies/${accounts.manualId}`))
      .version,
  ).toBe(1);
  await editor
    .getByRole("spinbutton", { name: "Set available stock", exact: true })
    .fill("1");
  await editor
    .getByRole("button", { name: "Update inventory", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await get<AdminGoodie>(
            accounts.admin,
            `/admin/goodies/products/${accounts.manualId}`,
          )
        ).stockRemaining,
    )
    .toBe(1);
  await capture(page, "administrator-manual-reward-editor");
  await publishInUi(page);
  const product = await get<Goodie>(
    accounts.owner,
    `/goodies/${accounts.manualId}`,
  );
  expect(product).toMatchObject({
    version: 2,
    publication: "PUBLISHED",
    priceCoins: 5,
    available: true,
    stockRemaining: 1,
  });
  const before = await get<AdminGoodie>(
    accounts.admin,
    `/admin/goodies/products/${accounts.manualId}`,
  );
  const requests = [accounts.owner, accounts.other].map((account) =>
    mutate(account.api, "/goodies/orders", {
      productId: product.id,
      expectedVersion: product.version,
      clientRequestId: randomUUID(),
      shipping: null,
    }),
  );
  const raced = await Promise.all(requests);
  expect(raced.map((value) => value.status()).sort()).toEqual([200, 409]);
  const winnerIndex = raced.findIndex((value) => value.status() === 200),
    winner = [accounts.owner, accounts.other][winnerIndex],
    loser = [accounts.owner, accounts.other][1 - winnerIndex];
  const order = (await raced[winnerIndex].json()) as GoodieOrder;
  expect(order).toMatchObject({
    status: "PLACED",
    priceCoins: 5,
    shipping: null,
    fulfilment: "MANUAL",
  });
  expect(
    (await get<GoodieWallet>(winner, "/goodies/wallet")).availableCoins,
  ).toBe(0);
  expect(
    (await get<GoodieWallet>(loser, "/goodies/wallet")).availableCoins,
  ).toBe(5);
  expect(
    (
      await get<AdminGoodie>(
        accounts.admin,
        `/admin/goodies/products/${product.id}`,
      )
    ).stockRemaining,
  ).toBe(0);
  await adminTransition(page, order, "PROCESSING");
  let current = await get<GoodieOrder>(winner, `/goodies/orders/${order.id}`);
  expect(current.status).toBe("PROCESSING");
  const stale = await mutate(
    accounts.admin.api,
    `/admin/goodies/orders/${order.id}/transition`,
    {
      expectedVersion: order.version,
      status: "FULFILLED",
      note: "Synthetic QA handoff completed locally.",
      reason: "",
    },
  );
  expect(stale.status()).toBe(409);
  await adminTransition(
    page,
    current,
    "FULFILLED",
    "Synthetic QA handoff completed locally; no external booking or shipment.",
  );
  current = await get<GoodieOrder>(winner, `/goodies/orders/${order.id}`);
  expect(current.status).toBe("FULFILLED");
  await adminTransition(
    page,
    current,
    "REFUNDED",
    "",
    "QA goodwill refund after the local handoff; the used unit is not returned.",
  );
  const returned = await get<GoodieOrder>(
    winner,
    `/goodies/orders/${order.id}`,
  );
  expect(returned.status).toBe("REFUNDED");
  expect(
    (await get<GoodieWallet>(winner, "/goodies/wallet")).availableCoins,
  ).toBe(5);
  const consumed = await get<AdminGoodie>(
    accounts.admin,
    `/admin/goodies/products/${product.id}`,
  );
  expect(
    consumed.stockRemaining,
    "A delivered unit is not recreated by a coin refund",
  ).toBe(0);
  const duplicate = await mutate(
    accounts.admin.api,
    `/admin/goodies/orders/${order.id}/transition`,
    {
      expectedVersion: current.version,
      status: "REFUNDED",
      note: "",
      reason:
        "QA goodwill refund after the local handoff; the used unit is not returned.",
    },
  );
  expect(duplicate.status()).toBe(200);
  expect(
    (await get<GoodieOrder>(winner, `/goodies/orders/${order.id}`)).version,
  ).toBe(returned.version);
  expect(
    (await get<GoodieWallet>(winner, "/goodies/wallet")).availableCoins,
  ).toBe(5);
  expect(
    (
      await mutate(
        accounts.admin.api,
        `/admin/goodies/products/${product.id}/stock`,
        { expectedStockVersion: before.stockVersion, stock: 1 },
        "PUT",
      )
    ).status(),
  ).toBe(409);
  expect(
    (
      await mutate(
        accounts.admin.api,
        `/admin/goodies/products/${product.id}/stock`,
        { expectedStockVersion: consumed.stockVersion, stock: 1 },
        "PUT",
      )
    ).status(),
  ).toBe(200);
  const audit = await get<{ action: string; contentId: string }[]>(
    accounts.admin,
    "/admin/audit",
  );
  expect(
    audit.some(
      (item) =>
        item.action === "GOODIE_ORDER_REFUNDED" && item.contentId === order.id,
    ),
  ).toBe(true);
  await capture(page, "administrator-order-refund-queue");
});

test("a learner cancels an unprocessed manual order once and archived products retain owned history", async ({
  page,
  accounts,
  access,
}) => {
  const product = await get<Goodie>(
    accounts.owner,
    `/goodies/${accounts.manualId}`,
  );
  expect(product).toMatchObject({
    priceCoins: 5,
    available: true,
    stockRemaining: 1,
  });
  await signIn(page, accounts.owner, access);
  access.financial = true;
  const before = await get<GoodieWallet>(accounts.owner, "/goodies/wallet");
  expect(before.availableCoins).toBe(5);
  const order = await redeemInUi(page, product);
  expect(order.status).toBe("PLACED");
  await page
    .getByRole("dialog", { name: "Redemption recorded", exact: true })
    .getByRole("link", { name: "View my order", exact: true })
    .click();
  const card = page.locator(`article[data-order-id="${order.id}"]`);
  await expect(card).toContainText("placed");
  await expect(
    page.getByRole("button", { name: "Quavik coins: 0", exact: true }),
  ).toBeVisible();
  expect(
    (
      await mutate(accounts.other.api, `/goodies/orders/${order.id}/cancel`, {
        expectedVersion: order.version,
      })
    ).status(),
  ).toBe(404);
  await card.getByRole("button", { name: "Cancel order", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Cancel this order?",
    exact: true,
  });
  await dialog
    .getByRole("button", { name: "Confirm cancellation", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(card).toContainText("cancelled");
  await expect(
    page.getByRole("button", { name: "Quavik coins: 5", exact: true }),
  ).toBeVisible();
  expect(
    (await get<GoodieWallet>(accounts.owner, "/goodies/wallet")).availableCoins,
  ).toBe(5);
  expect(
    (
      await get<AdminGoodie>(
        accounts.admin,
        `/admin/goodies/products/${product.id}`,
      )
    ).stockRemaining,
  ).toBe(1);
  const cancelled = await get<GoodieOrder>(
    accounts.owner,
    `/goodies/orders/${order.id}`,
  );
  const cancelledWallet = await get<GoodieWallet>(
    accounts.owner,
    "/goodies/wallet",
  );
  const repeated = await mutate(
    accounts.owner.api,
    `/goodies/orders/${order.id}/cancel`,
    { expectedVersion: order.version },
  );
  expect(repeated.status()).toBe(200);
  expect(await repeated.json()).toEqual(cancelled);
  expect(await get<GoodieWallet>(accounts.owner, "/goodies/wallet")).toEqual(
    cancelledWallet,
  );
  expect(cancelledWallet.availableCoins).toBe(5);
  expect(
    (
      await get<AdminGoodie>(
        accounts.admin,
        `/admin/goodies/products/${product.id}`,
      )
    ).stockRemaining,
  ).toBe(1);
  await capture(page, "learner-cancelled-order-and-restored-balance");
  await signIn(page, accounts.admin, access, true);
  access.financial = false;
  await page.goto("/admin?section=goodies");
  await page
    .getByRole("region", { name: "Goodies products", exact: true })
    .getByRole("button")
    .filter({ hasText: product.title })
    .click();
  await page
    .getByRole("button", { name: "Archive product", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Archive this product?", exact: true })
    .getByRole("button", { name: "Confirm archive", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await get<AdminGoodie>(
            accounts.admin,
            `/admin/goodies/products/${product.id}`,
          )
        ).publication,
    )
    .toBe("ARCHIVED");
  expect(
    (await accounts.owner.api.get(`/api/goodies/${product.id}`)).status(),
  ).toBe(404);
  expect(
    await get<GoodieOrder>(accounts.owner, `/goodies/orders/${order.id}`),
  ).toMatchObject({
    title: product.title,
    productVersion: product.version,
    status: "CANCELLED",
    priceCoins: 5,
  });
});

test("public catalogue hides drafts and financial endpoints reject caller-controlled prices, ownership and overflow", async ({
  accounts,
  request,
}) => {
  expect((await request.get("/api/goodies/wallet")).status()).toBe(401);
  expect((await request.get("/api/goodies/orders")).status()).toBe(401);
  expect(
    (await accounts.owner.api.get("/api/admin/goodies/products")).status(),
  ).toBe(403);
  const product = await get<Goodie>(
      accounts.owner,
      "/goodies/pattern-review-cards",
    ),
    before = await get<GoodieWallet>(accounts.owner, "/goodies/wallet");
  const body: GoodieRedemption = {
    productId: product.id,
    expectedVersion: product.version,
    clientRequestId: randomUUID(),
    shipping: null,
  };
  for (const [label, invalid] of [
    ["client price", { ...body, priceCoins: 0 }],
    ["client owner", { ...body, ownerId: accounts.other.id }],
    ["client order status", { ...body, status: "FULFILLED" }],
    ["version overflow", { ...body, expectedVersion: 2147483648 }],
    ["numeric string", { ...body, expectedVersion: "1" }],
    ["decimal version", { ...body, expectedVersion: 1.5 }],
    [
      "unnecessary digital shipping",
      { ...body, shipping: { contactEmail: "synthetic@example.test" } },
    ],
  ] as const)
    expect(
      (await mutate(accounts.owner.api, "/goodies/orders", invalid)).status(),
      label,
    ).toBe(400);
  const csrf = await (await accounts.owner.api.get("/api/auth/csrf")).json();
  const longMax = JSON.stringify(body).replace(
    /"expectedVersion":\d+/,
    '"expectedVersion":9223372036854775807',
  );
  expect(
    (
      await accounts.owner.api.post("/api/goodies/orders", {
        data: longMax,
        headers: {
          "Content-Type": "application/json",
          [csrf.headerName]: csrf.token,
        },
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await accounts.owner.api.post("/api/goodies/orders", { data: body })
    ).status(),
  ).toBe(403);
  const catalogue = await get<GoodieCatalogue>(
    accounts.owner,
    "/goodies?size=50",
  );
  const coming = catalogue.items.find(
    (item) => item.publication === "COMING_SOON",
  )!;
  expect(coming).toBeDefined();
  expect(coming.available).toBe(false);
  expect(coming.stockRemaining).toBeNull();
  expect(
    (
      await mutate(accounts.owner.api, "/goodies/orders", {
        productId: coming.id,
        expectedVersion: coming.version,
        clientRequestId: randomUUID(),
        shipping: null,
      })
    ).status(),
  ).toBe(409);
  const costly = catalogue.items.find(
    (item) => item.publication === "PUBLISHED" && (item.priceCoins ?? 0) > 5,
  )!;
  expect(costly).toBeDefined();
  expect(
    (
      await mutate(accounts.owner.api, "/goodies/orders", {
        productId: costly.id,
        expectedVersion: costly.version,
        clientRequestId: randomUUID(),
        shipping: null,
      })
    ).status(),
  ).toBe(409);
  expect(await get<GoodieWallet>(accounts.owner, "/goodies/wallet")).toEqual(
    before,
  );
  const draftId = `qa-unpublished-${randomUUID()}`;
  const draft: AdminGoodieBody = {
    title: "QA unpublished learning kit",
    summary: "This draft must remain outside the public catalogue.",
    description:
      "A synthetic metadata fixture for checking the publication boundary; no external fulfilment is promised.",
    category: "DIGITAL",
    priceCoins: 5,
    fulfilment: "DIGITAL",
    illustrationId: "CARDS",
    featured: false,
    requiresShipping: false,
    artifactId: "pattern-review-cards-v1",
    manualReady: false,
    fulfilmentSlaDays: null,
    fulfilmentInstructions:
      "Download this original local fixture only after it is explicitly published.",
    sortOrder: 100,
  };
  expect(
    (
      await mutate(accounts.admin.api, "/admin/goodies/products", {
        id: draftId,
        ...draft,
      })
    ).status(),
  ).toBe(200);
  expect((await request.get(`/api/goodies/${draftId}`)).status()).toBe(404);
  const visible = await request.get(`/api/goodies?q=${draftId}`);
  expect((await visible.json()).items).toEqual([]);
  expect(
    (
      await accounts.owner.api.get(
        `/api/admin/goodies/products/${draftId}/preview`,
      )
    ).status(),
  ).toBe(403);
  for (const price of [2147483648, "5", 5.5])
    expect(
      (
        await mutate(
          accounts.admin.api,
          `/admin/goodies/products/${draftId}`,
          { ...draft, expectedVersion: 1, priceCoins: price },
          "PUT",
        )
      ).status(),
    ).toBe(400);
  expect(
    (
      await mutate(
        accounts.admin.api,
        `/admin/goodies/products/${draftId}`,
        { ...draft, expectedVersion: 0 },
        "PUT",
      )
    ).status(),
  ).toBe(400);
  expect(
    (
      await get<AdminGoodie>(
        accounts.admin,
        `/admin/goodies/products/${draftId}`,
      )
    ).version,
  ).toBe(1);
});

for (const width of [1920, 1440, 390, 320])
  for (const theme of ["light", "dark"] as const) {
    test(`visitor store, real cards and redemption preview fit ${width}px ${theme}`, async ({
      page,
      request,
      accounts,
      access,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.goto("/goodies");
      await expect(
        page.getByRole("heading", { name: "Quavik Goodies", exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const catalogue = await request.get("/api/goodies?size=50");
      expect(catalogue.status()).toBe(200);
      const data = (await catalogue.json()) as GoodieCatalogue;
      const featured = page.getByRole("region", {
        name: "Featured goodies",
        exact: true,
      });
      await expect(featured.locator("article[data-product-id]")).toHaveCount(3);
      const patterns = data.items.find(
        (item) => item.id === "pattern-review-cards",
      )!;
      await expect(productCard(page, patterns.id)).toContainText("5 coins");
      await expect(
        productCard(page, patterns.id).getByRole("link", {
          name: "Sign in to redeem",
          exact: true,
        }),
      ).toBeVisible();
      const unavailable = data.items.find(
        (item) => item.publication === "COMING_SOON",
      )!;
      await expect(
        productCard(page, unavailable.id).getByRole("button", {
          name: "Coming soon",
          exact: true,
        }),
      ).toBeDisabled();
      await noOverflow(page);
      await capture(page, `store-${width}-${theme}`);
      await page
        .locator(".qg-store-categories")
        .getByRole("button", { name: "Learning rewards", exact: true })
        .click();
      await expect(page).toHaveURL(/category=DIGITAL/);
      await page
        .getByRole("searchbox", { name: "Search goodies", exact: true })
        .fill("absent-qa-goodie");
      await expect(
        page.getByRole("region", { name: "Goodies catalogue", exact: true }),
      ).toContainText("No goodies");
      await page
        .getByRole("searchbox", { name: "Search goodies", exact: true })
        .fill("Pattern");
      await expect(productCard(page, patterns.id)).toBeVisible();
      await signIn(page, accounts.owner, access);
      await page.goto("/goodies?q=Pattern");
      await productCard(page, patterns.id)
        .getByRole("button", { name: `Redeem ${patterns.title}`, exact: true })
        .click();
      const dialog = page.getByRole("dialog", {
        name: "Confirm redemption",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      await contained(dialog, width, 1000);
      await expect(
        dialog.getByRole("checkbox", { name: consentLabel, exact: true }),
      ).not.toBeChecked();
      await expect(
        dialog.getByRole("button", { name: "Confirm and redeem", exact: true }),
      ).toBeDisabled();
      await capture(page, `redemption-preview-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await noOverflow(page);
    });
  }
