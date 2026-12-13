import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import type { PlanCatalogue, MyLearningPlan } from "../src/plan-types";
import type { BillingSubscription } from "../src/subscription-types";
import type {
  FocusSnapshot,
  FocusSession,
  FocusRoutine,
} from "../src/focus-session-types";

const UI = "http://127.0.0.1:4173",
  API = "http://127.0.0.1:8081",
  PROVIDER = "http://127.0.0.1:5140";
const enabled = () =>
  process.env.QUAVIK_PLANS_FOCUS_QA === "true" &&
  process.env.UI_BASE_URL === UI &&
  process.env.QA_API_URL === API;
type Person = { api: APIRequestContext; id: string; email: string };
type People = {
  free: Person;
  other: Person;
  plus: Person;
  max: Person;
  catalogue: PlanCatalogue;
};
const observed = new WeakMap<
  Page,
  { owner: string | null; denied: string[]; errors: string[] }
>();
async function write(
  api: APIRequestContext,
  path: string,
  body: unknown = {},
  method: "POST" | "PUT" | "DELETE" = "POST",
) {
  expect(enabled()).toBe(true);
  const csrf = await (await api.get("/api/auth/csrf")).json();
  return api.fetch("/api" + path, {
    method,
    data: body,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function get<T>(person: Person, path: string): Promise<T> {
  const response = await person.api.get("/api" + path);
  expect(response.status(), path).toBe(200);
  return response.json();
}
const snapshot = (person: Person) =>
  get<FocusSnapshot>(person, "/workspace/focus-sessions");
const plan = (person: Person) => get<MyLearningPlan>(person, "/plans/me");

const test = base.extend<object, { people: People }>({
  people: [
    async ({ playwright }, use) => {
      expect(
        enabled(),
        "Plans and focus writes require the exact isolated QA origins and explicit opt-in",
      ).toBe(true);
      const contexts: APIRequestContext[] = [],
        people: Person[] = [];
      try {
        const qa = await playwright.request.newContext({
          baseURL: "http://127.0.0.1:5142",
        });
        contexts.push(qa);
        expect(await (await qa.get("/qa/health")).json()).toMatchObject({
          qaOnly: true,
          realProvider: false,
        });
        const control = await playwright.request.newContext({
          baseURL: PROVIDER,
          extraHTTPHeaders: {
            "X-Quavik-Test-Control":
              "quavik-browser-qa-control-not-a-production-secret",
          },
        });
        contexts.push(control);
        expect(await (await control.get("/qa/health")).json()).toMatchObject({
          qaOnly: true,
          realProvider: false,
        });
        let catalogue!: PlanCatalogue;
        for (const name of ["free", "other", "plus", "max"]) {
          const api = await playwright.request.newContext({ baseURL: API });
          contexts.push(api);
          expect(await (await api.get("/api/config")).json()).toMatchObject({
            name: "Quavik",
            development: true,
            paymentProvider: "RAZORPAY",
            paymentMode: "TEST",
            paymentAvailable: true,
          });
          const email = `plans-focus-${name}-${randomUUID()}@example.test`,
            password = "PlansFocus!2026";
          const registered = await write(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic focus ${name}`,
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
          people.push(person);
          catalogue = await get<PlanCatalogue>(person, "/plans");
          expect(catalogue.plans.map((p) => p.id)).toEqual([
            "free",
            "quavik-plus",
            "quavik-max",
          ]);
          expect((await plan(person)).planId).toBe("free");
          if (name === "plus" || name === "max") {
            const productId = name === "plus" ? "quavik-plus" : "quavik-max";
            const product = catalogue.plans.find((p) => p.id === productId)!;
            const offer = product.offers.find((row) => row.termMonths === 1)!;
            expect(offer).toBeTruthy();
            const checkout = await write(api, "/billing/subscriptions", {
              offerId: offer.id,
              clientRequestId: randomUUID(),
              expectedVersion: offer.editVersion,
            });
            expect(checkout.status()).toBe(200);
            const receipt = (await checkout.json()) as BillingSubscription;
            expect(receipt).toMatchObject({
              provider: "RAZORPAY",
              mode: "TEST",
              state: "CREATED",
              accessActive: false,
            });
            expect(receipt.url).toMatch(
              /^https:\/\/rzp\.io\/rzp\/QuavikSubQa\d+$/,
            );
            const state = await (await control.get("/qa/state")).json();
            const subscriptions = state.subscriptions.filter(
              (row: { notes: { quavikSubscriptionId: string } }) =>
                row.notes.quavikSubscriptionId === receipt.id,
            );
            expect(subscriptions).toHaveLength(1);
            const providerPlan = state.plans.find(
              (row: { id: string }) => row.id === subscriptions[0].plan_id,
            );
            expect(providerPlan).toMatchObject({
              period: "monthly",
              interval: 1,
              item: { amount: offer.priceMinor, currency: offer.currency },
            });
            // The TEST-only provider sends real signed webhooks. Authorizing a
            // mandate alone cannot grant a plan; only fetched paid-cycle proof can.
            const authenticated = await control.post(
              `/qa/subscriptions/${subscriptions[0].id}/authenticate`,
              { data: {} },
            );
            expect(authenticated.status()).toBe(200);
            expect(await authenticated.json()).toMatchObject({ status: 200 });
            expect((await plan(person)).planId).toBe("free");
            const captured = await control.post(
              `/qa/subscriptions/${subscriptions[0].id}/charge`,
              { data: {} },
            );
            expect(captured.status()).toBe(200);
            expect(await captured.json()).toMatchObject({ status: 200 });
            await expect
              .poll(async () => (await plan(person)).planId)
              .toBe(productId);
            expect(
              await get(person, `/billing/subscriptions/${receipt.id}`),
            ).toMatchObject({
              state: "ACTIVE",
              offerId: offer.id,
              mode: "TEST",
              accessActive: true,
              billedCycles: 1,
            });
          }
        }
        await use({
          free: people[0],
          other: people[1],
          plus: people[2],
          max: people[3],
          catalogue,
        });
      } finally {
        await Promise.all(contexts.map((c) => c.dispose()));
      }
    },
    { scope: "worker" },
  ],
});
test.skip(
  !enabled(),
  "Requires QUAVIK_PLANS_FOCUS_QA=true and disposable 4173/8081 with the synthetic payment fixture",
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
  observed.get(page)!.owner = person.id;
}
test.beforeEach(async ({ page, people }) => {
  const log = {
    owner: null as string | null,
    denied: [] as string[],
    errors: [] as string[],
  };
  observed.set(page, log);
  page.on("pageerror", (error) => log.errors.push(error.message));
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (["data:", "blob:"].includes(url.protocol)) return route.continue();
    if (url.origin !== UI) {
      log.denied.push(url.origin);
      return route.abort("blockedbyclient");
    }
    if (
      !url.pathname.startsWith("/api/") ||
      ["GET", "HEAD", "OPTIONS"].includes(req.method())
    )
      return route.continue();
    if (
      log.owner &&
      (url.pathname === "/api/rewards/sync" ||
        /^\/api\/workspace\/focus-(sessions|preferences|routines)(?:\/|$|\?)/.test(
          url.pathname,
        ))
    )
      return route.continue();
    log.denied.push(`${req.method()} ${url.pathname}`);
    return route.abort("blockedbyclient");
  });
  await page.addInitScript(() =>
    localStorage.setItem("learning-theme", "dark"),
  );
  await signIn(page, people.free);
  await test.info().attach("provider-boundary", {
    body: JSON.stringify({
      paymentProvider: "TEST_ONLY_LOOPBACK_HTTP",
      realCharge: false,
      entitlementGrant:
        "real captured-period subscription adapter and signed webhook",
      clock: "REAL_SERVER_TIME",
      mainRetainedDataMutated: false,
    }),
    contentType: "application/json",
  });
});
test.afterEach(async ({ page }) => {
  expect(observed.get(page)?.errors).toEqual([]);
  expect(observed.get(page)?.denied).toEqual([]);
});
async function shot(page: Page, name: string) {
  await mkdir("test-results/plans-focus", { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `test-results/plans-focus/${name}.png`,
    fullPage: false,
  });
}
async function openFocus(page: Page) {
  await page.goto("/focus");
  await expect(
    page.getByRole("heading", { name: "Focus Loft", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Focus timer", exact: true }),
  ).toBeVisible();
}
async function details(page: Page, label: string) {
  const summary = page.locator("summary").filter({ hasText: label });
  await expect(summary).toHaveCount(1);
  if (
    !(await summary.locator("..").getAttribute("open")) &&
    (await summary
      .locator("..")
      .evaluate((el) => !(el as HTMLDetailsElement).open))
  )
    await summary.click();
}

for (const width of [1440, 390])
  for (const theme of ["light", "dark"] as const)
    test(`${width} ${theme}: three actual plan prices and focus limits remain readable`, async ({
      page,
      people,
    }) => {
      await page.setViewportSize({ width, height: 980 });
      await page.addInitScript(
        (mode) => localStorage.setItem("learning-theme", mode),
        theme,
      );
      await page.goto("/pricing");
      await expect(page.locator(".q-plan-card")).toHaveCount(3);
      await page
        .getByRole("group", { name: "Subscription duration", exact: true })
        .getByRole("button", { name: "1 month", exact: true })
        .click();
      for (const product of people.catalogue.plans) {
        const offer = product.offers.find((row) => row.termMonths === 1);
        const amount = offer?.priceMinor ?? 0,
          currency = offer?.currency ?? product.currency;
        const card = page.getByRole("article", {
          name: product.name,
          exact: true,
        });
        const money = new Intl.NumberFormat("en-IN", {
          style: "currency",
          currency,
          minimumFractionDigits: amount % 100 ? 2 : 0,
          maximumFractionDigits: 2,
        }).format(amount / 100);
        await expect(card.locator(".q-plan-price")).toHaveText(money);
        await expect(card).toContainText(String(product.focus.maxStartsPerDay));
        await expect(card).toContainText(String(product.focus.maxMinutes));
      }
      await expect(
        page
          .getByRole("article", { name: "Free", exact: true })
          .getByRole("link", { name: "Your free learning" }),
      ).toBeVisible();
      await shot(page, `pricing-${width}-${theme}`);
      await openFocus(page);
      await expect(
        page.getByRole("spinbutton", { name: "Planned minutes", exact: true }),
      ).toHaveAttribute("max", "50");
      await expect(
        page.getByRole("button", { name: "New routine", exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Export focus CSV", exact: true }),
      ).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await shot(page, `free-focus-${width}-${theme}`);
    });

test("real active seconds, pause/reload, retained reflection after transport failure and explicit completion persist", async ({
  page,
  people,
}) => {
  await openFocus(page);
  const label = "Synthetic bounded focus reflection";
  await page
    .getByRole("textbox", { name: "Session intention", exact: true })
    .fill(label);
  await page
    .getByRole("spinbutton", { name: "Planned minutes", exact: true })
    .fill("5");
  await page
    .getByRole("button", { name: "Start focus session", exact: true })
    .click();
  await expect
    .poll(
      async () => (await snapshot(people.free)).active?.elapsedSeconds ?? 0,
      { timeout: 15000 },
    )
    .toBeGreaterThanOrEqual(5);
  const running = (await snapshot(people.free)).active!;
  await page.getByRole("button", { name: "Pause timer", exact: true }).click();
  await expect
    .poll(async () => (await snapshot(people.free)).active?.status)
    .toBe("PAUSED");
  const paused = (await snapshot(people.free)).active!;
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Resume timer", exact: true }),
  ).toBeVisible();
  await page.waitForTimeout(1100); // Real time demonstrates that paused seconds do not grow.
  expect((await snapshot(people.free)).active?.elapsedSeconds).toBe(
    paused.elapsedSeconds,
  );
  await page.getByRole("button", { name: "Resume timer", exact: true }).click();
  await expect
    .poll(async () => (await snapshot(people.free)).active?.elapsedSeconds ?? 0)
    .toBeGreaterThan(paused.elapsedSeconds);
  await page.getByRole("button", { name: "Pause timer", exact: true }).click();
  await expect
    .poll(async () => (await snapshot(people.free)).active?.status)
    .toBe("PAUSED");
  await details(page, "Session reflection");
  await page
    .getByRole("combobox", { name: "Session outcome", exact: true })
    .selectOption("PARTIAL");
  const note =
    "Compared two original approaches. I still need to test an empty input.";
  await page
    .getByRole("textbox", { name: "Session reflection", exact: true })
    .fill(note);
  const completePath = `**/api/workspace/focus-sessions/${running.id}/complete`;
  await page.route(completePath, (route) => route.abort("failed"), {
    times: 1,
  });
  await page
    .getByRole("button", { name: "Finish and save", exact: true })
    .click();
  await expect(
    page.getByText(/Cannot connect to the server/).first(),
  ).toBeVisible();
  expect((await snapshot(people.free)).active?.status).toBe("PAUSED");
  await expect(
    page.getByRole("textbox", { name: "Session reflection", exact: true }),
  ).toHaveValue(note);
  await page
    .getByRole("button", { name: "Finish and save", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await get<FocusSession>(
            people.free,
            `/workspace/focus-sessions/${running.id}`,
          )
        ).status,
    )
    .toBe("COMPLETED");
  const saved = await get<FocusSession>(
    people.free,
    `/workspace/focus-sessions/${running.id}`,
  );
  expect(saved).toMatchObject({
    label,
    outcome: "PARTIAL",
    reflection: note,
    provenance: "RECORDED_TIMER",
  });
  expect(saved.creditedSeconds).toBeGreaterThanOrEqual(5);
  expect(saved.creditedSeconds).toBeLessThan(30);
  expect(saved.creditedSeconds).toBeLessThanOrEqual(saved.elapsedSeconds);
  await page.reload();
  await page
    .getByRole("searchbox", { name: "Search focus history", exact: true })
    .fill(label);
  await expect(
    page.getByRole("region", { name: "Focus history" }),
  ).toContainText(label);
  await shot(page, "completed-reflection-desktop-dark");
});

test("saved preferences and device-local breaks do not record paused time or automatically resume; cancellation is explicit", async ({
  page,
  people,
}) => {
  await signIn(page, people.other);
  await openFocus(page);
  await details(page, "Daily goal & timer preferences");
  await page
    .getByRole("spinbutton", { name: "Daily goal minutes", exact: true })
    .fill("30");
  await page
    .getByRole("spinbutton", { name: "Default session minutes", exact: true })
    .fill("10");
  await page
    .getByRole("spinbutton", { name: "Break minutes", exact: true })
    .fill("2");
  await page
    .getByRole("button", { name: "Save focus preferences", exact: true })
    .click();
  await expect
    .poll(async () => (await snapshot(people.other)).preferences.defaultMinutes)
    .toBe(10);
  await page.reload();
  await details(page, "Daily goal & timer preferences");
  await expect(
    page.getByRole("spinbutton", { name: "Daily goal minutes", exact: true }),
  ).toHaveValue("30");
  await expect(
    page.getByRole("spinbutton", { name: "Break minutes", exact: true }),
  ).toHaveValue("2");
  await page
    .getByRole("textbox", { name: "Session intention", exact: true })
    .fill("Synthetic unbilled break");
  await page
    .getByRole("button", { name: "Start focus session", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Take a break", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Take a break", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Local break", exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => (await snapshot(people.other)).active?.status)
    .toBe("PAUSED");
  const paused = (await snapshot(people.other)).active!;
  await page.waitForTimeout(1100);
  expect((await snapshot(people.other)).active?.elapsedSeconds).toBe(
    paused.elapsedSeconds,
  );
  await page.setViewportSize({ width: 390, height: 980 });
  await shot(page, "paused-local-break-mobile-dark");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Cancel session", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await get<FocusSession>(
            people.other,
            `/workspace/focus-sessions/${paused.id}`,
          )
        ).status,
    )
    .toBe("CANCELLED");
  expect(
    (
      await get<FocusSession>(
        people.other,
        `/workspace/focus-sessions/${paused.id}`,
      )
    ).creditedSeconds,
  ).toBe(0);
  await page.reload();
  expect((await snapshot(people.other)).active).toBeNull();
});

test("server enforces Free duration/start caps, owner boundaries, CSRF and paid routine/export gates", async ({
  people,
}) => {
  const before = await snapshot(people.other);
  const over = await write(people.other.api, "/workspace/focus-sessions", {
    clientRequestId: randomUUID(),
    label: "Forbidden 51-minute Free timer",
    plannedMinutes: 51,
  });
  expect(over.status()).toBe(400);
  expect(await over.json()).toMatchObject({
    message: "The selected plan allows focus sessions from 5 to 50 minutes",
  });
  expect((await snapshot(people.other)).active).toBeNull();
  expect((await snapshot(people.other)).usage.startsToday).toBe(
    before.usage.startsToday,
  );
  expect(
    (await people.other.api.get("/api/workspace/focus-export.csv")).status(),
  ).toBe(403);
  expect(
    (
      await write(people.other.api, "/workspace/focus-routines", {
        name: "Unpaid routine",
        plannedMinutes: 5,
        breakMinutes: 2,
        notes: "",
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await people.other.api.post("/api/workspace/focus-sessions", {
        data: { label: "No CSRF", plannedMinutes: 5 },
      })
    ).status(),
  ).toBe(403);
  const owned = await write(people.free.api, "/workspace/focus-sessions", {
    clientRequestId: randomUUID(),
    label: "Private owner boundary",
    plannedMinutes: 5,
  });
  expect(owned.status()).toBe(200);
  const foreign = await owned.json();
  expect(
    (
      await people.other.api.get(`/api/workspace/focus-sessions/${foreign.id}`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await write(
        people.other.api,
        `/workspace/focus-sessions/${foreign.id}/cancel`,
      )
    ).status(),
  ).toBe(404);
  expect(
    (
      await write(
        people.free.api,
        `/workspace/focus-sessions/${foreign.id}/cancel`,
      )
    ).status(),
  ).toBe(200);
  expect(before.capabilities.maxStartsPerDay).toBe(3);
  for (let count = before.usage.startsToday; count < 3; count++) {
    const request = {
      clientRequestId: randomUUID(),
      label: `Synthetic quota check ${count}`,
      plannedMinutes: 5,
    };
    const started = await write(
      people.other.api,
      "/workspace/focus-sessions",
      request,
    );
    expect(started.status()).toBe(200);
    const row = await started.json();
    expect(
      (
        await write(people.other.api, "/workspace/focus-sessions", request)
      ).status(),
    ).toBe(200);
    expect(
      (
        await write(
          people.other.api,
          `/workspace/focus-sessions/${row.id}/cancel`,
        )
      ).status(),
    ).toBe(200);
  }
  expect((await snapshot(people.other)).usage.startsToday).toBe(3);
  expect(
    (
      await write(people.other.api, "/workspace/focus-sessions", {
        clientRequestId: randomUUID(),
        label: "Fourth Free start",
        plannedMinutes: 5,
      })
    ).status(),
  ).toBe(409);
});

test("captured TEST Plus and Max plans expose actual capabilities, Max routines and private CSV", async ({
  page,
  people,
}) => {
  await signIn(page, people.plus);
  expect(await plan(people.plus)).toMatchObject({
    planId: "quavik-plus",
    planName: "Quavik Plus",
    focus: {
      maxStartsPerDay: 12,
      maxMinutes: 90,
      exportAllowed: true,
      routinesAllowed: false,
    },
  });
  await openFocus(page);
  await expect(
    page.getByRole("spinbutton", { name: "Planned minutes", exact: true }),
  ).toHaveAttribute("max", "90");
  await expect(
    page.getByRole("button", { name: "New routine", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export focus CSV", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".lr-account-plan")).toHaveText("Quavik Plus");
  await page.goto("/pricing");
  const plusPlan = await plan(people.plus);
  expect(plusPlan.currentSubscription).toMatchObject({
    planId: "quavik-plus",
    accessActive: true,
    termMonths: 1,
  });
  expect(plusPlan.subscriptionPurchaseAllowed).toBe(false);
  await expect(
    page
      .getByRole("article", { name: "Quavik Plus", exact: true })
      .getByRole("link", { name: "Manage your current access", exact: true }),
  ).toHaveAttribute("href", "/subscription");
  await expect(
    page
      .getByRole("article", { name: "Quavik Max", exact: true })
      .getByRole("link", { name: "Manage existing subscription", exact: true }),
  ).toHaveAttribute("href", "/subscription");
  await expect(
    page.getByRole("button", { name: "Subscribe to Quavik Max", exact: true }),
  ).toHaveCount(0);
  await shot(page, "plus-current-subscription-desktop-dark");
  await signIn(page, people.max);
  expect(await plan(people.max)).toMatchObject({
    planId: "quavik-max",
    planName: "Quavik Max",
    focus: {
      maxStartsPerDay: 24,
      maxMinutes: 120,
      exportAllowed: true,
      routinesAllowed: true,
    },
  });
  await openFocus(page);
  await expect(page.locator(".lr-account-plan")).toHaveText("Quavik Max");
  await expect(page.locator(".hs-plan-link")).toHaveText("Your plan");
  await expect(page.locator(".hs-plan-link")).toHaveAttribute(
    "title",
    "Quavik Max",
  );
  await page.getByRole("button", { name: "New routine", exact: true }).click();
  const label = `Synthetic Max routine ${randomUUID().slice(0, 6)}`;
  await page
    .getByRole("textbox", { name: "Routine name", exact: true })
    .fill(label);
  await page
    .getByRole("spinbutton", { name: "Routine focus minutes", exact: true })
    .fill("75");
  await page
    .getByRole("spinbutton", { name: "Routine break minutes", exact: true })
    .fill("2");
  await page
    .getByRole("textbox", { name: "Routine notes", exact: true })
    .fill("Compare an original query plan, then test NULL handling.");
  await page.getByRole("button", { name: "Save routine", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await get<{ items: FocusRoutine[] }>(
            people.max,
            "/workspace/focus-routines",
          )
        ).items.length,
    )
    .toBe(1);
  await page.reload();
  await page.getByRole("button", { name: "Use routine", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Session intention", exact: true }),
  ).toHaveValue(label);
  await expect(
    page.getByRole("spinbutton", { name: "Planned minutes", exact: true }),
  ).toHaveValue("75");
  expect((await snapshot(people.max)).active).toBeNull();
  await page
    .getByRole("button", { name: "Start focus session", exact: true })
    .click();
  await expect
    .poll(async () => (await snapshot(people.max)).active?.elapsedSeconds ?? 0)
    .toBeGreaterThanOrEqual(1);
  await page
    .getByRole("button", { name: "Finish and save", exact: true })
    .click();
  await expect.poll(async () => (await snapshot(people.max)).active).toBeNull();
  const downloadEvent = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export focus CSV", exact: true })
    .click();
  const download = await downloadEvent,
    content = await readFile((await download.path())!, "utf8");
  expect(download.suggestedFilename()).toMatch(/focus.*\.csv$/);
  expect(content).toContain("creditedSeconds");
  expect(content).toContain(label);
  expect(content).not.toContain("Synthetic bounded focus reflection");
  expect(content).not.toContain(people.free.email);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: `Delete routine ${label}`, exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await get<{ items: FocusRoutine[] }>(
            people.max,
            "/workspace/focus-routines",
          )
        ).items.length,
    )
    .toBe(0);
  expect(
    (await snapshot(people.max)).items.find((item) => item.label === label)
      ?.routineName,
  ).toBe(label);
  await page.setViewportSize({ width: 390, height: 980 });
  await shot(page, "max-routine-history-mobile-dark");
});
