import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type {
  BillingCheckoutResponse,
  BillingOrder,
  BillingOrderPage,
} from "../src/billing-types";

type Account = { api: APIRequestContext; id: string; email: string };
type Accounts = {
  owner: Account;
  other: Account;
  control: APIRequestContext;
  incident?: BillingOrder;
  paidEvent?: string;
};
type Observation = {
  owner: string | null;
  errors: string[];
  denied: string[];
  redirects: string[];
};
const ui = "http://127.0.0.1:4173",
  apiOrigin = "http://127.0.0.1:8081",
  fixture = "http://127.0.0.1:5140",
  providerPage = "http://payment-qa.localhost:5140";
const protocol = process.env.QUAVIK_PAYMENTS_PROTOCOL === "true";
const isolated = () =>
  process.env.QUAVIK_PAYMENTS_QA === "true" &&
  process.env.UI_BASE_URL === ui &&
  process.env.QA_API_URL === apiOrigin;
const test = base.extend<{ observation: Observation }, { accounts: Accounts }>({
  observation: [
    async ({ page, request }, use) => {
      expect(
        isolated(),
        "Payment checks require the exact disposable QA origins",
      ).toBe(true);
      const config = await request.get("/api/config");
      expect(config.status()).toBe(200);
      expect(await config.json()).toMatchObject({
        development: true,
        name: "Quavik",
        paymentProvider: "RAZORPAY",
        paymentMode: "TEST",
        paymentAvailable: protocol,
      });
      const observation: Observation = {
        owner: null,
        errors: [],
        denied: [],
        redirects: [],
      };
      page.on("pageerror", (error) => observation.errors.push(error.message));
      page.on("response", (response) => {
        if (
          response.status() >= 400 &&
          ["script", "stylesheet", "image", "font"].includes(
            response.request().resourceType(),
          )
        )
          observation.errors.push(
            `Asset ${response.status()}: ${new URL(response.url()).pathname}`,
          );
      });
      await page.route("**/*", async (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (["data:", "blob:"].includes(url.protocol)) return route.continue();
        if (
          url.origin === "https://rzp.io" &&
          /^\/i\/QuavikQa\d+$/.test(url.pathname) &&
          request.isNavigationRequest()
        ) {
          expect(protocol).toBe(true);
          observation.redirects.push(url.href);
          // Redirect only the synthetic provider's canonical link to its loopback page.
          // The application and its signed-webhook responses are never mocked.
          return route.fulfill({
            status: 307,
            headers: {
              location: `${providerPage}/qa/checkout/plink_${url.pathname.slice(3)}`,
            },
          });
        }
        if (
          url.origin === providerPage &&
          protocol &&
          /^\/qa\/checkout\/plink_QuavikQa\d+$/.test(url.pathname) &&
          ["GET", "POST"].includes(request.method())
        ) {
          expect(
            Boolean((await request.allHeaders()).cookie),
            "Application session cookies stay off the synthetic provider hostname",
          ).toBe(false);
          return route.continue();
        }
        if (url.origin !== ui) {
          observation.denied.push(`Unexpected origin ${url.origin}`);
          return route.abort("blockedbyclient");
        }
        if (
          !url.pathname.startsWith("/api/") ||
          ["GET", "HEAD", "OPTIONS"].includes(request.method())
        )
          return route.continue();
        if (
          observation.owner &&
          request.method() === "POST" &&
          (url.pathname === "/api/rewards/sync" ||
            url.pathname === "/api/billing/checkout" ||
            /^\/api\/billing\/orders\/[a-f0-9-]{36}\/reconcile$/.test(
              url.pathname,
            ))
        )
          return route.continue();
        observation.denied.push(`${request.method()} ${url.pathname}`);
        return route.abort("blockedbyclient");
      });
      await use(observation);
      expect(observation.errors, "Unfiltered browser and asset errors").toEqual(
        [],
      );
      expect(
        observation.denied,
        "No external provider requests or unapproved mutations",
      ).toEqual([]);
    },
    { auto: true },
  ],
  accounts: [
    async ({ playwright }, use) => {
      expect(isolated()).toBe(true);
      const contexts: APIRequestContext[] = [],
        learners: Account[] = [];
      try {
        for (const name of ["owner", "other"]) {
          const api = await playwright.request.newContext({
            baseURL: apiOrigin,
          });
          contexts.push(api);
          expect(await (await api.get("/api/config")).json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
          const email = `razorpay-${name}-${Date.now()}-${randomUUID().slice(0, 8)}@example.test`,
            password = "PaymentQaJourney!2026";
          const registered = await mutate(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic payment ${name}`,
            timezone: "UTC",
          });
          expect(registered.status()).toBe(200);
          const token = (await registered.json()).developmentVerificationToken;
          expect(typeof token).toBe("string");
          expect((await mutate(api, "/auth/verify", { token })).status()).toBe(
            200,
          );
          expect(
            (await mutate(api, "/auth/login", { email, password })).status(),
          ).toBe(200);
          const me = await get<{ id: string; email: string }>(api, "/auth/me");
          expect(me.email).toBe(email);
          learners.push({ api, id: me.id, email });
        }
        const control = await playwright.request.newContext({
          baseURL: fixture,
          extraHTTPHeaders: {
            "X-Quavik-Test-Control":
              "quavik-browser-qa-control-not-a-production-secret",
          },
        });
        contexts.push(control);
        if (protocol)
          expect(await (await control.get("/qa/health")).json()).toMatchObject({
            qaOnly: true,
            realProvider: false,
          });
        await use({ owner: learners[0], other: learners[1], control });
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    },
    { scope: "worker" },
  ],
});
test.skip(
  !isolated(),
  "Explicit QUAVIK_PAYMENTS_QA and disposable 4173/8081 are required",
);

async function get<T>(api: APIRequestContext, path: string): Promise<T> {
  const response = await api.get(`/api${path}`);
  expect(response.status(), `GET ${path}`).toBe(200);
  return response.json() as Promise<T>;
}
async function mutate(api: APIRequestContext, path: string, body: unknown) {
  const csrf = await (await api.get("/api/auth/csrf")).json();
  return api.post(`/api${path}`, {
    data: body,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function signIn(page: Page, account: Account, observation: Observation) {
  await page.context().clearCookies();
  await page.context().addCookies((await account.api.storageState()).cookies);
  observation.owner = account.id;
  expect((await (await page.request.get("/api/auth/me")).json()).email).toBe(
    account.email,
  );
}
async function entitlements(account: Account) {
  return get<Array<{ productId: string; active: boolean }>>(
    account.api,
    "/billing/entitlements",
  );
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
}
async function capture(page: Page, name: string) {
  await mkdir("test-results/razorpay", { recursive: true });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: `test-results/razorpay/${name}.png`,
    fullPage: false,
  });
}
function incidentCard(page: Page) {
  return page.locator(".lr-price-card-pack");
}
async function selectedStatus(page: Page, title: string) {
  const region = page.getByRole("region", {
    name: "Selected payment status",
    exact: true,
  });
  await expect(
    region.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  return region;
}

test("unconfigured Razorpay cannot create an order and forged return parameters never grant access", async ({
  page,
  accounts,
  observation,
}) => {
  test.skip(
    protocol,
    "Run this unavailable check against the packaged adapter without provider credentials",
  );
  await signIn(page, accounts.owner, observation);
  const before = await get<BillingOrderPage>(
    accounts.owner.api,
    "/billing/orders",
  );
  await page.goto(
    "/pricing?checkout=success&razorpay_payment_link_status=paid&razorpay_signature=forged",
  );
  await expect(
    page.getByText(
      "Payment configuration is unavailable. You will not be charged and no access is granted.",
      { exact: true },
    ),
  ).toBeVisible();
  const attempt = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/billing/checkout" &&
      response.request().method() === "POST",
  );
  await incidentCard(page)
    .getByRole("button", { name: "Check payment availability", exact: true })
    .click();
  expect((await attempt).status()).toBe(503);
  await expect(page.getByRole("alert")).toContainText(/Razorpay.*unavailable/i);
  expect(
    await get<BillingOrderPage>(accounts.owner.api, "/billing/orders"),
  ).toEqual(before);
  expect((await entitlements(accounts.owner)).some((item) => item.active)).toBe(
    false,
  );
  await page.goto(
    `/billing/return?order=${randomUUID()}&razorpay_payment_link_status=paid&razorpay_signature=forged`,
  );
  await expect(
    page.getByRole("heading", { name: "Your payments", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Payment verified", exact: true }),
  ).toHaveCount(0);
  expect((await entitlements(accounts.owner)).some((item) => item.active)).toBe(
    false,
  );
  await capture(page, "unavailable-no-entitlement");
});

test.describe("loopback payment protocol", () => {
  test.skip(
    !protocol,
    "Requires the src/test-only real HTTP protocol harness on loopback 5140",
  );
  test("lost checkout response reuses one real provider link; signed capture grants only the owner once", async ({
    page,
    accounts,
    observation,
  }) => {
    await signIn(page, accounts.owner, observation);
    const config = await get<{ price: number; currency: string }>(
      accounts.owner.api,
      "/config",
    );
    let lost = false;
    const requests: Array<{ productId: string; clientRequestId: string }> = [];
    await page.route("**/api/billing/checkout", async (route) => {
      requests.push(route.request().postDataJSON());
      if (!lost) {
        lost = true;
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        const checkout = (await response.json()) as BillingCheckoutResponse;
        expect(checkout).toMatchObject({
          provider: "RAZORPAY",
          mode: "TEST",
          state: "PENDING",
        });
        await route.abort("failed");
        return;
      }
      await route.fallback();
    });
    await page.goto("/pricing");
    await incidentCard(page)
      .getByRole("button", { name: "Continue to test checkout", exact: true })
      .click();
    await expect(
      incidentCard(page).getByRole("button", {
        name: "Retry same checkout",
        exact: true,
      }),
    ).toBeVisible();
    const pending = await get<BillingOrderPage>(
      accounts.owner.api,
      "/billing/orders",
    );
    expect(pending.items).toHaveLength(1);
    expect(pending.items[0]).toMatchObject({
      state: "PENDING",
      productId: "incident-pack",
      amountMinor: config.price * 100,
      currency: config.currency,
      entitlementActive: false,
    });
    expect(
      (await entitlements(accounts.owner)).some((item) => item.active),
    ).toBe(false);
    await incidentCard(page)
      .getByRole("button", { name: "Retry same checkout", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Local payment protocol fixture",
        exact: true,
      }),
    ).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(observation.redirects).toHaveLength(1);
    await expect(
      page.getByText(
        "TEST ONLY. This is not Razorpay and no money will move.",
        { exact: true },
      ),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Complete synthetic payment", exact: true })
      .click();
    await expect(page).toHaveURL(/\/billing\/return\?order=/);
    const paid = await selectedStatus(page, "Payment verified");
    await expect(paid).toContainText("TEST · NO LIVE PAYMENT");
    const order = await get<BillingOrder>(
      accounts.owner.api,
      `/billing/orders/${pending.items[0].id}`,
    );
    expect(order).toMatchObject({
      state: "PAID",
      entitlementActive: true,
      productId: "incident-pack",
    });
    accounts.incident = order;
    const state = (await (await accounts.control.get("/qa/state")).json()) as {
      events: string[];
      links: Array<{ reference_id: string; id: string }>;
    };
    const ownLinks = state.links.filter(
      (link) => link.reference_id === order.id,
    );
    expect(ownLinks).toHaveLength(1);
    accounts.paidEvent = ownLinks[0].id.replace(
      "plink_QuavikQa",
      "evt_QuavikPaid",
    );
    expect(state.events).toContain(accounts.paidEvent);
    const replay = await accounts.control.post(
      `/qa/resend/${accounts.paidEvent}`,
      { data: {} },
    );
    expect(await replay.json()).toMatchObject({
      status: 200,
      data: { duplicate: true },
    });
    expect(
      (await get<BillingOrderPage>(accounts.owner.api, "/billing/orders"))
        .total,
    ).toBe(1);
    expect(
      (await entitlements(accounts.owner)).filter(
        (item) => item.productId === "incident-pack" && item.active,
      ),
    ).toHaveLength(1);
    expect(
      (
        await accounts.other.api.get(`/api/billing/orders/${order.id}`)
      ).status(),
    ).toBe(404);
    expect(
      (
        await mutate(
          accounts.other.api,
          `/billing/orders/${order.id}/reconcile`,
          {},
        )
      ).status(),
    ).toBe(404);
    expect(
      (await get<BillingOrderPage>(accounts.other.api, "/billing/orders"))
        .items,
    ).toEqual([]);
    expect(JSON.stringify(order)).not.toMatch(
      /keySecret|webhookSecret|authorization|providerPayload|@example\.test/,
    );
    await capture(page, "signed-capture-owner-payment-status");
  });

  test("processed refund revokes access and an older paid event cannot restore it", async ({
    page,
    accounts,
    observation,
  }) => {
    expect(accounts.incident).toBeDefined();
    const order = accounts.incident!;
    const state = (await (await accounts.control.get("/qa/state")).json()) as {
      links: Array<{
        id: string;
        reference_id: string;
        payments: Array<{ payment_id: string }>;
      }>;
    };
    const link = state.links.find((item) => item.reference_id === order.id)!;
    expect(link.payments).toHaveLength(1);
    const response = await accounts.control.post(
      `/qa/refund/${link.payments[0].payment_id}`,
      { data: {} },
    );
    expect(await response.json()).toMatchObject({ status: 200 });
    const refunded = await get<BillingOrder>(
      accounts.owner.api,
      `/billing/orders/${order.id}`,
    );
    expect(refunded).toMatchObject({
      state: "REFUNDED",
      entitlementActive: false,
    });
    const stale = await accounts.control.post(
      `/qa/resend/${accounts.paidEvent}`,
      { data: { asNew: true } },
    );
    expect(await stale.json()).toMatchObject({ status: 200 });
    expect(
      await get<BillingOrder>(
        accounts.owner.api,
        `/billing/orders/${order.id}`,
      ),
    ).toMatchObject({ state: "REFUNDED", entitlementActive: false });
    expect(
      (await entitlements(accounts.owner)).some(
        (item) => item.productId === "incident-pack" && item.active,
      ),
    ).toBe(false);
    expect(
      (
        await accounts.owner.api.get("/api/content/the-slow-catalogue/solution")
      ).status(),
    ).toBe(403);
    await signIn(page, accounts.owner, observation);
    await page.goto(
      `/billing/return?order=${order.id}&razorpay_payment_link_status=paid&razorpay_signature=forged`,
    );
    await selectedStatus(page, "Payment refunded");
    await expect(
      page.getByRole("link", { name: "Open learning material", exact: true }),
    ).toHaveCount(0);
    await capture(page, "processed-refund-stale-capture-remains-refunded");
  });

  test("a forged return stays pending until an explicit provider check and real signed payment", async ({
    page,
    accounts,
    observation,
  }) => {
    const requestId = randomUUID();
    const response = await mutate(accounts.other.api, "/billing/checkout", {
      productId: "company-pass",
      clientRequestId: requestId,
    });
    expect(response.status()).toBe(200);
    const checkout = (await response.json()) as BillingCheckoutResponse;
    expect(checkout).toMatchObject({
      state: "PENDING",
      mode: "TEST",
      provider: "RAZORPAY",
    });
    await signIn(page, accounts.other, observation);
    await page.goto(
      `/billing/return?order=${checkout.orderId}&razorpay_payment_link_status=paid&razorpay_signature=forged`,
    );
    await selectedStatus(page, "Awaiting verified payment");
    expect(
      (await entitlements(accounts.other)).some((item) => item.active),
    ).toBe(false);
    const check = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/billing/orders/${checkout.orderId}/reconcile` &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Check with Razorpay", exact: true })
      .click();
    expect((await check).status()).toBe(200);
    await selectedStatus(page, "Awaiting verified payment");
    await page
      .getByRole("link", { name: "Open existing payment link", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Local payment protocol fixture",
        exact: true,
      }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Complete synthetic payment", exact: true })
      .click();
    await selectedStatus(page, "Payment verified");
    expect(
      (await entitlements(accounts.other)).filter(
        (item) => item.productId === "company-pass" && item.active,
      ),
    ).toHaveLength(1);
    expect(
      (await entitlements(accounts.other)).some(
        (item) => item.productId === "incident-pack" && item.active,
      ),
    ).toBe(false);
    expect(
      (
        await accounts.owner.api.get(`/api/billing/orders/${checkout.orderId}`)
      ).status(),
    ).toBe(404);
    const overview = await get<{
      folders: Array<{ slug: string; access: string }>;
    }>(accounts.other.api, "/dsa/overview");
    const locked = overview.folders.find(
      (folder) => folder.access === "COMPANY_PASS",
    )!;
    expect(
      (
        await accounts.other.api.get(`/api/dsa/folders/${locked.slug}`)
      ).status(),
    ).toBe(200);
    expect(
      (
        await accounts.owner.api.get(`/api/dsa/folders/${locked.slug}`)
      ).status(),
    ).toBe(403);
    await capture(page, "company-payment-separate-entitlement");
  });

  test("strict checkout bodies, unsigned events, missing CSRF and guessed owner orders cannot change paid access", async ({
    accounts,
    request,
  }) => {
    const before = await get<BillingOrderPage>(
      accounts.owner.api,
      "/billing/orders",
    );
    for (const extra of [
      { amountMinor: 1 },
      { accountId: accounts.other.id },
      { state: "PAID" },
      { mode: "LIVE" },
      { returnUrl: "https://evil.example" },
    ])
      expect(
        (
          await mutate(accounts.owner.api, "/billing/checkout", {
            productId: "incident-pack",
            clientRequestId: randomUUID(),
            ...extra,
          })
        ).status(),
      ).toBe(400);
    for (const body of [
      { productId: "incident-pack" },
      { productId: "missing", clientRequestId: randomUUID() },
      { productId: "incident-pack", clientRequestId: "not-a-uuid" },
    ])
      expect(
        (await mutate(accounts.owner.api, "/billing/checkout", body)).status(),
      ).toBe(400);
    expect(
      (
        await accounts.owner.api.post("/api/billing/checkout", {
          data: { productId: "incident-pack", clientRequestId: randomUUID() },
        })
      ).status(),
    ).toBe(403);
    expect((await request.get("/api/billing/orders")).status()).toBe(401);
    const raw = JSON.stringify({
      entity: "event",
      event: "payment_link.paid",
      payload: {
        payment_link: {
          entity: {
            id: "plink_Forged",
            reference_id: accounts.incident!.id,
            status: "paid",
          },
        },
      },
    });
    for (const signature of [undefined, "0".repeat(64)]) {
      const response = await request.post("/api/billing/webhook", {
        data: raw,
        headers: {
          "Content-Type": "application/json",
          "X-Razorpay-Event-Id": `evt_Forged${randomUUID().replaceAll("-", "")}`,
          ...(signature ? { "X-Razorpay-Signature": signature } : {}),
        },
      });
      expect(response.status()).toBe(400);
    }
    expect(
      await get<BillingOrderPage>(accounts.owner.api, "/billing/orders"),
    ).toEqual(before);
    expect(
      (await entitlements(accounts.owner)).some((item) => item.active),
    ).toBe(false);
  });
});

for (const width of [1920, 1440, 390, 320])
  for (const theme of ["light", "dark"] as const) {
    test(`Razorpay test pricing and private status fit ${width}px ${theme}`, async ({
      page,
      request,
      accounts,
      observation,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.goto("/pricing");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("heading", {
          name: "Choose your next step.",
          exact: true,
        }),
      ).toBeVisible();
      const config = await (await request.get("/api/config")).json();
      await expect(incidentCard(page).locator(".price")).toHaveText(
        new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: config.currency,
        }).format(config.price),
      );
      await expect(incidentCard(page)).toContainText(
        protocol
          ? "Test-mode hosted checkout through Razorpay. No live payment is requested."
          : "Payment configuration is unavailable.",
      );
      await expect(
        page.locator('[role="timer"],[class*="countdown"]'),
      ).toHaveCount(0);
      await noOverflow(page);
      await capture(page, `pricing-${width}-${theme}`);
      await signIn(page, accounts.owner, observation);
      await page.goto(
        accounts.incident
          ? `/billing/return?order=${accounts.incident.id}`
          : "/billing/return",
      );
      await expect(
        page.getByRole("heading", { name: "Your payments", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("region", {
          name: "Your private payment history",
          exact: true,
        }),
      ).toBeVisible();
      if (accounts.incident) await selectedStatus(page, "Payment refunded");
      await noOverflow(page);
      await capture(page, `payment-status-${width}-${theme}`);
    });
  }
