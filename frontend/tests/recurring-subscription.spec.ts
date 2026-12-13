import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { MyLearningPlan, PlanCatalogue } from "../src/plan-types";
import type {
  BillingSubscription,
  SubscriptionOffer,
  SubscriptionPage,
} from "../src/subscription-types";

const UI = "http://127.0.0.1:4173",
  API = "http://127.0.0.1:8081";
const FIXTURE = "http://127.0.0.1:5140",
  HOSTED = "http://payment-qa.localhost:5140";
const enabled = () =>
  process.env.QUAVIK_SUBSCRIPTIONS_QA === "true" &&
  process.env.UI_BASE_URL === UI &&
  process.env.QA_API_URL === API;
type Person = { api: APIRequestContext; id: string; email: string };
type ProviderSubscription = {
  id: string;
  plan_id: string;
  status: string;
  notes: { quavikSubscriptionId: string };
  total_count: number;
  paid_count: number;
};
type ProviderState = {
  subscriptions: ProviderSubscription[];
  plans: {
    id: string;
    period: string;
    interval: number;
    item: { amount: number; currency: string };
  }[];
  invoices: {
    id: string;
    subscription_id: string;
    payment_id: string;
    billing_start: number;
    billing_end: number;
  }[];
  events: {
    id: string;
    body: {
      event: string;
      payload: { subscription?: { entity: { id: string } } };
    };
  }[];
  subscriptionCalls: {
    subscriptionCreates: number;
    invoiceLists: number;
    invoiceFetches: number;
  };
};
type People = {
  free: Person;
  owner: Person;
  other: Person;
  reversed: Person;
  control: APIRequestContext;
  catalogue: PlanCatalogue;
};
type Observation = {
  owner: string | null;
  denied: string[];
  errors: string[];
  redirects: string[];
};
const observations = new WeakMap<Page, Observation>();

async function write(api: APIRequestContext, path: string, body: unknown = {}) {
  expect(enabled(), "Only the opted-in disposable API may be mutated").toBe(
    true,
  );
  expect(path).toMatch(
    /^\/(auth\/(register|verify|login)|billing\/subscriptions(?:\/[a-f0-9-]{36}\/(?:cancel|reconcile))?)$/,
  );
  const csrf = await (await api.get("/api/auth/csrf")).json();
  return api.post("/api" + path, {
    data: body,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function get<T>(person: Person, path: string): Promise<T> {
  const response = await person.api.get("/api" + path);
  expect(response.status(), path).toBe(200);
  return response.json();
}
const mine = (person: Person) => get<MyLearningPlan>(person, "/plans/me");
const detail = (person: Person, id: string) =>
  get<BillingSubscription>(person, `/billing/subscriptions/${id}`);
const state = async (people: People): Promise<ProviderState> =>
  (await people.control.get("/qa/state")).json();
function offer(people: People, id = "plus-1m") {
  const selected = people.catalogue.plans
    .flatMap((plan) => plan.offers)
    .find((row) => row.id === id);
  expect(selected, `Real published offer ${id}`).toBeTruthy();
  return selected!;
}
function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: value % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(value / 100);
}
async function created(person: Person, selected: SubscriptionOffer) {
  const body = {
    offerId: selected.id,
    expectedVersion: selected.editVersion,
    clientRequestId: randomUUID(),
  };
  const response = await write(person.api, "/billing/subscriptions", body);
  expect(response.status()).toBe(200);
  const item = (await response.json()) as BillingSubscription;
  expect(item).toMatchObject({
    offerId: selected.id,
    termMonths: selected.termMonths,
    amountMinor: selected.priceMinor,
    mode: "TEST",
    provider: "RAZORPAY",
    state: "CREATED",
    accessActive: false,
    paidUntil: null,
  });
  return { item, body };
}
async function remote(people: People, id: string) {
  const found = (await state(people)).subscriptions.filter(
    (row) => row.notes.quavikSubscriptionId === id,
  );
  expect(found).toHaveLength(1);
  return found[0];
}
async function control(people: People, path: string, body: unknown = {}) {
  expect(enabled()).toBe(true);
  const result = await people.control.post(path, { data: body });
  expect(result.status(), path).toBe(200);
  const response = await result.json();
  expect(response.status, "Normal raw-HMAC application webhook accepted").toBe(
    200,
  );
  return response as { eventId: string; status: number };
}

const test = base.extend<object, { people: People }>({
  people: [
    async ({ playwright }, use) => {
      expect(
        enabled(),
        "Requires explicit subscriptions QA opt-in and exact isolated origins",
      ).toBe(true);
      const contexts: APIRequestContext[] = [],
        accounts: Person[] = [];
      try {
        const marker = await playwright.request.newContext({
          baseURL: "http://127.0.0.1:5142",
        });
        contexts.push(marker);
        expect(await (await marker.get("/qa/health")).json()).toMatchObject({
          qaOnly: true,
          realProvider: false,
        });
        const provider = await playwright.request.newContext({
          baseURL: FIXTURE,
          extraHTTPHeaders: {
            "X-Quavik-Test-Control":
              "quavik-browser-qa-control-not-a-production-secret",
          },
        });
        contexts.push(provider);
        expect(await (await provider.get("/qa/health")).json()).toMatchObject({
          qaOnly: true,
          realProvider: false,
        });
        let catalogue!: PlanCatalogue;
        for (const name of ["free", "owner", "other", "reversed"]) {
          const api = await playwright.request.newContext({ baseURL: API });
          contexts.push(api);
          expect(await (await api.get("/api/config")).json()).toMatchObject({
            name: "Quavik",
            development: true,
            paymentProvider: "RAZORPAY",
            paymentMode: "TEST",
            paymentAvailable: true,
          });
          const email = `recurring-${name}-${randomUUID()}@example.test`,
            password = "RecurringOnly!2026";
          const registered = await write(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic recurring ${name}`,
            timezone: "UTC",
          });
          expect(registered.status()).toBe(200);
          const token = (await registered.json()).developmentVerificationToken;
          expect(typeof token).toBe("string");
          expect((await write(api, "/auth/verify", { token })).status()).toBe(
            200,
          );
          expect(
            (await write(api, "/auth/login", { email, password })).status(),
          ).toBe(200);
          const identity = await (await api.get("/api/auth/me")).json();
          expect(identity.email).toBe(email);
          const person = { api, id: identity.id as string, email };
          accounts.push(person);
          catalogue = await get<PlanCatalogue>(person, "/plans");
          expect((await mine(person)).planId).toBe("free");
        }
        expect(
          catalogue.plans
            .flatMap((plan) => plan.offers)
            .map((row) => row.id)
            .sort(),
        ).toEqual([
          "max-12m",
          "max-1m",
          "max-6m",
          "plus-12m",
          "plus-1m",
          "plus-6m",
        ]);
        await use({
          free: accounts[0],
          owner: accounts[1],
          other: accounts[2],
          reversed: accounts[3],
          control: provider,
          catalogue,
        });
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    },
    { scope: "worker" },
  ],
});
test.skip(
  !enabled(),
  "Requires QUAVIK_SUBSCRIPTIONS_QA=true, disposable 4173/8081 and the guarded synthetic HTTP provider",
);
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
});
async function signIn(page: Page, person: Person) {
  await page.context().clearCookies();
  await page.context().addCookies((await person.api.storageState()).cookies);
  expect(await (await page.request.get("/api/auth/me")).json()).toMatchObject({
    id: person.id,
    email: person.email,
  });
  observations.get(page)!.owner = person.id;
}
test.beforeEach(async ({ page, people }) => {
  const log: Observation = {
    owner: null,
    denied: [],
    errors: [],
    redirects: [],
  };
  observations.set(page, log);
  page.on("pageerror", (error) => log.errors.push(error.message));
  await page.route("**/*", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (["data:", "blob:"].includes(url.protocol)) return route.continue();
    if (
      url.origin === "https://rzp.io" &&
      /^\/rzp\/QuavikSubQa\d+$/.test(url.pathname) &&
      request.isNavigationRequest()
    ) {
      log.redirects.push(url.href);
      // Only a canonical synthetic hosted URL is redirected. App API responses are genuine.
      return route.fulfill({
        status: 307,
        headers: {
          location: `${HOSTED}/qa/subscription-checkout/sub_${url.pathname.split("/").at(-1)}`,
        },
      });
    }
    if (
      url.origin === HOSTED &&
      /^\/qa\/subscription-checkout\/sub_QuavikSubQa\d+(?:\/(authenticate|charge))?$/.test(
        url.pathname,
      ) &&
      ["GET", "POST"].includes(request.method())
    ) {
      expect(
        (await request.allHeaders()).cookie,
        "App session is never sent to the provider hostname",
      ).toBeFalsy();
      return route.continue();
    }
    if (url.origin !== UI) {
      log.denied.push(url.origin);
      return route.abort("blockedbyclient");
    }
    if (
      !url.pathname.startsWith("/api/") ||
      ["GET", "HEAD", "OPTIONS"].includes(request.method())
    )
      return route.continue();
    if (
      log.owner &&
      request.method() === "POST" &&
      (url.pathname === "/api/rewards/sync" ||
        url.pathname === "/api/billing/subscriptions" ||
        /^\/api\/billing\/subscriptions\/[a-f0-9-]{36}\/(cancel|reconcile)$/.test(
          url.pathname,
        ))
    )
      return route.continue();
    log.denied.push(`${request.method()} ${url.pathname}`);
    return route.abort("blockedbyclient");
  });
  await page.addInitScript(() =>
    localStorage.setItem("learning-theme", "dark"),
  );
  await signIn(page, people.free);
  await test.info().attach("proof-boundary", {
    body: JSON.stringify({
      provider: "TEST_ONLY_LOOPBACK_HTTP",
      realMerchantCharge: false,
      appResponsesMocked: false,
      authorizationOnlyGrantsAccess: false,
      time: "REAL_SERVER_TIME",
      expiryClockCoverage: "Backend tests only",
      mainRetainedDataMutated: false,
    }),
    contentType: "application/json",
  });
});
test.afterEach(async ({ page }) => {
  expect(observations.get(page)?.errors).toEqual([]);
  expect(observations.get(page)?.denied).toEqual([]);
});
async function shot(page: Page, name: string, scrollTop = true) {
  await mkdir("test-results/recurring-subscription", { recursive: true });
  if (scrollTop) await page.evaluate(() => window.scrollTo(0, 0));
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `test-results/recurring-subscription/${name}.png`,
    fullPage: false,
  });
}

for (const width of [1440, 390])
  for (const theme of ["light", "dark"] as const)
    test(`${width} ${theme}: all three renewal terms show actual totals, independent savings and fresh consent`, async ({
      page,
      people,
    }) => {
      await page.setViewportSize({ width, height: 980 });
      await page.addInitScript(
        (mode) => localStorage.setItem("learning-theme", mode),
        theme,
      );
      await page.goto("/pricing");
      const durations = page.getByRole("group", {
        name: "Subscription duration",
        exact: true,
      });
      await expect(
        durations.getByRole("button", { name: "12 months", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      for (const term of [1, 6, 12] as const) {
        await durations
          .getByRole("button", {
            name: `${term} ${term === 1 ? "month" : "months"}`,
            exact: true,
          })
          .click();
        for (const plan of people.catalogue.plans) {
          const card = page.getByRole("article", {
            name: plan.name,
            exact: true,
          });
          const selected = plan.offers.find((row) => row.termMonths === term);
          await expect(card.locator(".q-plan-price")).toHaveText(
            money(
              selected?.priceMinor ?? 0,
              selected?.currency ?? plan.currency,
            ),
          );
          if (!selected) continue;
          const monthly = plan.offers.find((row) => row.termMonths === 1)!;
          const saving = Math.max(
            0,
            Math.floor(
              ((monthly.priceMinor * term - selected.priceMinor) * 100) /
                (monthly.priceMinor * term),
            ),
          );
          expect(selected.monthlyBaselineMinor).toBe(monthly.priceMinor);
          expect(selected.savingPercent).toBe(saving);
          await expect(card).toContainText(
            `Total billed every ${term} ${term === 1 ? "month" : "months"}`,
          );
          if (saving > 0)
            await expect(card.locator(".q-plan-saving")).toHaveText(
              `Save ${saving}% vs ${term} monthly payments`,
            );
          else await expect(card.locator(".q-plan-saving")).toHaveCount(0);
          const consent = card.getByRole("checkbox", {
            name: /I agree to recurring charges/,
          });
          const subscribe = card.getByRole("button", {
            name: `Subscribe to ${plan.name}`,
            exact: true,
          });
          await expect(consent).not.toBeChecked();
          await expect(subscribe).toBeDisabled();
          await consent.check();
          await expect(subscribe).toBeEnabled();
        }
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await shot(page, `pricing-${term}m-${width}-${theme}`);
        if (width === 390) {
          await page
            .getByRole("article", { name: "Quavik Plus", exact: true })
            .evaluate((element) =>
              window.scrollTo(
                0,
                element.getBoundingClientRect().top + scrollY - 82,
              ),
            );
          await shot(page, `pricing-${term}m-plus-${width}-${theme}`, false);
        }
      }
      await durations
        .getByRole("button", { name: "12 months", exact: true })
        .focus();
      await page.keyboard.press("Home");
      await expect(
        durations.getByRole("button", { name: "1 month", exact: true }),
      ).toBeFocused();
      await expect(
        page
          .getByRole("article", { name: "Quavik Plus", exact: true })
          .getByRole("checkbox", { name: /I agree to recurring charges/ }),
      ).not.toBeChecked();
      expect(
        (await get<SubscriptionPage>(people.free, "/billing/subscriptions"))
          .total,
      ).toBe(0);
    });

test("hosted authorization alone stays Free; an exact captured period unlocks access and cycle-end cancellation preserves it", async ({
  page,
  people,
}) => {
  await signIn(page, people.owner);
  await page.goto("/pricing");
  await page
    .getByRole("group", { name: "Subscription duration" })
    .getByRole("button", { name: "1 month", exact: true })
    .click();
  const selected = offer(people),
    card = page.getByRole("article", { name: "Quavik Plus", exact: true });
  await card
    .getByRole("checkbox", { name: /I agree to recurring charges/ })
    .check();
  await card
    .getByRole("button", { name: "Subscribe to Quavik Plus", exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`^${HOSTED}/qa/subscription-checkout/sub_QuavikSubQa\\d+$`),
  );
  await page
    .getByRole("button", {
      name: "Authorize synthetic subscription",
      exact: true,
    })
    .click();
  const list = await get<SubscriptionPage>(
    people.owner,
    "/billing/subscriptions",
  );
  expect(list.total).toBe(1);
  const item = list.items[0],
    provider = await remote(people, item.id);
  expect(await detail(people.owner, item.id)).toMatchObject({
    state: "AUTHENTICATED",
    accessActive: false,
    paidUntil: null,
    billedCycles: 0,
  });
  expect((await mine(people.owner)).planId).toBe("free");
  expect(
    (await state(people)).invoices.filter(
      (row) => row.subscription_id === provider.id,
    ),
  ).toHaveLength(0);
  await page
    .getByRole("link", { name: "Return to Quavik memberships", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText("Mandate authorized");
  await shot(page, "authorized-not-paid-desktop-dark");
  await page
    .getByRole("link", { name: "Open existing authorization", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Charge first synthetic billing period",
      exact: true,
    })
    .click();
  await page
    .getByRole("link", { name: "Return to Quavik memberships", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText("Paid access active");
  const paid = await detail(people.owner, item.id),
    proof = await state(people);
  expect(paid).toMatchObject({
    amountMinor: selected.priceMinor,
    accessActive: true,
    billedCycles: 1,
    totalCycles: 120,
  });
  const invoice = proof.invoices.find(
    (row) => row.subscription_id === provider.id,
  )!;
  expect(new Date(paid.paidUntil!).getTime()).toBe(invoice.billing_end * 1000);
  expect(
    proof.subscriptionCalls.invoiceLists +
      proof.subscriptionCalls.invoiceFetches,
  ).toBeGreaterThan(0);
  expect((await mine(people.owner)).planId).toBe("quavik-plus");
  await page.getByRole("button", { name: "Stop renewal", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Stop future renewals?",
    exact: true,
  });
  await expect(dialog).toContainText("Your verified access continues until");
  await dialog
    .getByRole("button", { name: "Confirm cancellation", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText("Renewal stopped");
  expect(await detail(people.owner, item.id)).toMatchObject({
    accessActive: true,
    paidUntil: paid.paidUntil,
    cancelAtEnd: true,
    autoRenews: false,
  });
  expect((await mine(people.owner)).planId).toBe("quavik-plus");
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText("Renewal stopped");
  await shot(page, "cancel-at-end-paid-period-desktop-dark");
  await page.setViewportSize({ width: 390, height: 980 });
  await shot(page, "cancel-at-end-paid-period-mobile-dark");
  await page
    .getByRole("region", { name: "Subscription details" })
    .evaluate((element) =>
      window.scrollTo(0, element.getBoundingClientRect().top + scrollY - 82),
    );
  await shot(page, "cancel-at-end-details-mobile-dark", false);
});

test("lost create transport retains the same mandate and explicit retry cannot create a duplicate", async ({
  page,
  people,
}) => {
  await signIn(page, people.other);
  await page.goto("/pricing");
  await page.getByRole("button", { name: "6 months", exact: true }).click();
  const card = page.getByRole("article", { name: "Quavik Max", exact: true });
  await card
    .getByRole("checkbox", { name: /I agree to recurring charges/ })
    .check();
  const before = (await state(people)).subscriptionCalls.subscriptionCreates;
  await page.route(
    "**/api/billing/subscriptions",
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const actual = await route.fetch();
      expect(actual.status()).toBe(200);
      await actual.dispose();
      await route.abort("failed");
    },
    { times: 1 },
  );
  await card
    .getByRole("button", { name: "Subscribe to Quavik Max", exact: true })
    .click();
  await expect(
    card.getByRole("button", {
      name: "Retry same subscription request",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    (await get<SubscriptionPage>(people.other, "/billing/subscriptions")).total,
  ).toBe(1);
  await card
    .getByRole("button", {
      name: "Retry same subscription request",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`^${HOSTED}/qa/subscription-checkout/`),
  );
  expect((await state(people)).subscriptionCalls.subscriptionCreates).toBe(
    before + 1,
  );
  const item = (
    await get<SubscriptionPage>(people.other, "/billing/subscriptions")
  ).items[0];
  expect(item).toMatchObject({
    offerId: "max-6m",
    termMonths: 6,
    totalCycles: 20,
    accessActive: false,
  });
  expect((await mine(people.other)).planId).toBe("free");
  await page
    .getByRole("link", { name: "Return to Quavik memberships", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Cancel authorization", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Cancel this authorization?", exact: true })
    .getByRole("button", { name: "Confirm cancellation", exact: true })
    .click();
  await expect
    .poll(async () => (await detail(people.other, item.id)).state)
    .toBe("CANCELLED");
  expect(await detail(people.other, item.id)).toMatchObject({
    accessActive: false,
    paidUntil: null,
  });
});

test("server owns price and state, rejects stale quotes, foreign access and forged callback grants", async ({
  page,
  people,
}) => {
  const selected = offer(people, "plus-12m"),
    before = await state(people);
  for (const extra of [
    { amountMinor: 1 },
    { ownerId: people.other.id },
    { state: "ACTIVE" },
    { paidUntil: "2099-01-01T00:00:00Z" },
  ]) {
    expect(
      (
        await write(people.free.api, "/billing/subscriptions", {
          offerId: selected.id,
          expectedVersion: selected.editVersion,
          clientRequestId: randomUUID(),
          ...extra,
        })
      ).status(),
    ).toBe(400);
  }
  for (const expectedVersion of [2147483648, Number.MAX_SAFE_INTEGER, "1", 1.5])
    expect(
      (
        await write(people.free.api, "/billing/subscriptions", {
          offerId: selected.id,
          expectedVersion,
          clientRequestId: randomUUID(),
        })
      ).status(),
    ).toBe(400);
  const stale = await write(people.free.api, "/billing/subscriptions", {
    offerId: selected.id,
    expectedVersion: selected.editVersion + 1,
    clientRequestId: randomUUID(),
  });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toMatchObject({
    code: "SUBSCRIPTION_PRICE_CHANGED",
  });
  expect((await state(people)).subscriptionCalls.subscriptionCreates).toBe(
    before.subscriptionCalls.subscriptionCreates,
  );
  const { item, body } = await created(people.free, selected);
  expect(
    (await write(people.free.api, "/billing/subscriptions", body)).status(),
  ).toBe(200);
  expect(
    (await get<SubscriptionPage>(people.free, "/billing/subscriptions")).total,
  ).toBe(1);
  expect(
    (
      await people.other.api.get(`/api/billing/subscriptions/${item.id}`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await write(people.other.api, `/billing/subscriptions/${item.id}/cancel`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await people.free.api.post(
        `/api/billing/subscriptions/${item.id}/cancel`,
        { data: {} },
      )
    ).status(),
  ).toBe(403);
  expect(
    (
      await write(
        people.free.api,
        `/billing/subscriptions/${item.id}/reconcile`,
        { captured: true },
      )
    ).status(),
  ).toBe(400);
  await page.goto(
    `/subscription?subscription=${item.id}&status=paid&razorpay_payment_id=pay_forged`,
  );
  await expect(page).toHaveURL(`${UI}/subscription?subscription=${item.id}`);
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText("Awaiting authorization");
  expect((await mine(people.free)).planId).toBe("free");
  expect(
    (
      await write(people.free.api, `/billing/subscriptions/${item.id}/cancel`)
    ).status(),
  ).toBe(200);
});

test("processed refund revokes only the captured period and stale charge replay cannot restore it", async ({
  page,
  people,
}) => {
  const { item } = await created(people.reversed, offer(people, "max-12m"));
  const provider = await remote(people, item.id);
  await control(people, `/qa/subscriptions/${provider.id}/authenticate`);
  expect((await mine(people.reversed)).planId).toBe("free");
  const charged = await control(
    people,
    `/qa/subscriptions/${provider.id}/charge`,
  );
  expect((await mine(people.reversed)).planId).toBe("quavik-max");
  const invoice = (await state(people)).invoices.find(
    (row) => row.subscription_id === provider.id,
  )!;
  await control(people, `/qa/refund/${invoice.payment_id}`);
  expect((await mine(people.reversed)).planId).toBe("free");
  expect(await detail(people.reversed, item.id)).toMatchObject({
    accessActive: false,
    paidUntil: null,
    billedCycles: 1,
  });
  await control(people, `/qa/resend/${charged.eventId}`);
  await control(people, `/qa/resend/${charged.eventId}`, { asNew: true });
  expect((await mine(people.reversed)).planId).toBe("free");
  expect(
    (await state(people)).invoices.filter(
      (row) => row.subscription_id === provider.id,
    ),
  ).toHaveLength(1);
  await signIn(page, people.reversed);
  await page.goto(`/subscription?subscription=${item.id}`);
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText("No verified paid period");
  await shot(page, "refunded-period-no-access-desktop-dark");
});

test("anonymous management remains private and forged browser return never grants a subscription", async ({
  page,
  people,
}) => {
  await page.context().clearCookies();
  observations.get(page)!.owner = null;
  await page.goto(`/subscription?subscription=${randomUUID()}&status=paid`);
  await expect(
    page.getByRole("link", {
      name: "Sign in to manage subscription",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toHaveCount(0);
  expect((await page.request.get("/api/billing/subscriptions")).status()).toBe(
    401,
  );
  expect((await mine(people.other)).planId).toBe("free");
});

test("a definitive merchant rejection is FAILED and only explicit review authorizes a new successful request", async ({
  page,
  people,
}) => {
  await signIn(page, people.other);
  const before = await get<SubscriptionPage>(
    people.other,
    "/billing/subscriptions",
  );
  const armed = await people.control.post(
    "/qa/subscriptions/fail-next-create",
    { data: { status: 400 } },
  );
  expect(armed.status()).toBe(200);
  expect(await armed.json()).toEqual({ armed: true, status: 400 });
  await page.goto("/pricing");
  await page.getByRole("button", { name: "1 month", exact: true }).click();
  const card = page.getByRole("article", { name: "Quavik Plus", exact: true });
  await card
    .getByRole("checkbox", { name: /I agree to recurring charges/ })
    .check();
  await card
    .getByRole("button", { name: "Subscribe to Quavik Plus", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Review subscription status", exact: true }),
  ).toBeVisible();
  const failed = (
    await get<SubscriptionPage>(people.other, "/billing/subscriptions")
  ).items.find((row) => !before.items.some((prior) => prior.id === row.id))!;
  expect(failed).toMatchObject({
    state: "FAILED",
    accessActive: false,
    paidUntil: null,
    url: null,
  });
  expect(await remoteCount(people, failed.id)).toBe(0);
  expect((await mine(people.other)).planId).toBe("free");
  const failedRequest = failed.clientRequestId;
  await page
    .getByRole("link", { name: "Review subscription status", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText(/failed|could not|rejected/i);
  await shot(page, "merchant-rejected-no-mandate-desktop-dark");
  await page
    .getByRole("button", { name: "Review new plans", exact: true })
    .click();
  await expect(page).toHaveURL(`${UI}/pricing`);
  await card
    .getByRole("checkbox", { name: /I agree to recurring charges/ })
    .check();
  await card
    .getByRole("button", { name: "Subscribe to Quavik Plus", exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`^${HOSTED}/qa/subscription-checkout/`),
  );
  await page
    .getByRole("button", {
      name: "Authorize synthetic subscription",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", {
      name: "Charge first synthetic billing period",
      exact: true,
    })
    .click();
  await page
    .getByRole("link", { name: "Return to Quavik memberships", exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Subscription details" }),
  ).toContainText("Paid access active");
  const result = await get<SubscriptionPage>(
    people.other,
    "/billing/subscriptions",
  );
  expect(result.total).toBe(before.total + 2);
  const successful = result.items.find((row) => row.accessActive)!;
  expect(successful.clientRequestId).not.toBe(failedRequest);
  expect(successful.id).not.toBe(failed.id);
  expect(await detail(people.other, failed.id)).toMatchObject({
    state: "FAILED",
    accessActive: false,
  });
  expect((await mine(people.other)).planId).toBe("quavik-plus");
});

async function remoteCount(people: People, id: string) {
  return (await state(people)).subscriptions.filter(
    (row) => row.notes.quavikSubscriptionId === id,
  ).length;
}
