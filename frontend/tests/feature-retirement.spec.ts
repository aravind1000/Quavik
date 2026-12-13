import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";

const UI = "http://127.0.0.1:4173";
const API = "http://127.0.0.1:8081";
const observations = new WeakMap<
  Page,
  { writes: string[]; errors: string[] }
>();
const isolated = () =>
  process.env.QUAVIK_NAV_QA === "true" &&
  process.env.UI_BASE_URL === UI &&
  process.env.QA_API_URL === API;
const retired = [
  ["/portfolio", "Portfolio"],
  ["/revision", "Revision"],
  ["/bug-tracker", "Bug tracker"],
  ["/code-workspace", "Code Workspace"],
  ["/ide", "Standalone IDE"],
  [
    "/interview?legacy=1&session=retired-synthetic-id",
    "The earlier interview workspace",
  ],
  ["/share/retired-synthetic-share", "Shared portfolios"],
] as const;
const test = base.extend<object, { owner: APIRequestContext }>({
  owner: [
    async ({ playwright }, use) => {
      expect(
        isolated(),
        "Synthetic account writes require the exact isolated QA origins and opt-in",
      ).toBe(true);
      const api = await playwright.request.newContext({ baseURL: API });
      try {
        expect(await (await api.get("/api/config")).json()).toMatchObject({
          name: "Quavik",
          development: true,
        });
        const email = `navigation-retirement-${randomUUID()}@example.test`;
        const password = "NavigationRetirement!2026";
        async function post(path: string, data: unknown) {
          const csrf = await (await api.get("/api/auth/csrf")).json();
          return api.post("/api" + path, {
            data,
            headers: { [csrf.headerName]: csrf.token },
          });
        }
        const registration = await post("/auth/register", {
          email,
          password,
          displayName: "Synthetic Navigation Learner",
          timezone: "UTC",
        });
        expect(registration.status()).toBe(200);
        const token = (await registration.json()).developmentVerificationToken;
        expect(typeof token).toBe("string");
        expect((await post("/auth/verify", { token })).status()).toBe(200);
        expect((await post("/auth/login", { email, password })).status()).toBe(
          200,
        );
        expect(await (await api.get("/api/auth/me")).json()).toMatchObject({
          email,
        });
        await use(api);
      } finally {
        await api.dispose();
      }
    },
    { scope: "worker" },
  ],
});
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
});
test.beforeEach(async ({ page, baseURL, request }) => {
  const url = new URL(baseURL!);
  expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
  expect(["4173", "5173"]).toContain(url.port);
  expect(await (await request.get("/api/config")).json()).toMatchObject({
    name: "Quavik",
  });
  const writes: string[] = [];
  const errors: string[] = [];
  observations.set(page, { writes, errors });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", async (route) => {
    if (["GET", "HEAD", "OPTIONS"].includes(route.request().method()))
      return route.continue();
    writes.push(
      `${route.request().method()} ${new URL(route.request().url()).pathname}`,
    );
    return route.abort("blockedbyclient");
  });
  await test.info().attach("read-only-surface", {
    body: JSON.stringify({
      authenticatedBrowser: false,
      apiWrites: "DENIED",
    }),
    contentType: "application/json",
  });
});
test.afterEach(async ({ page }) => {
  expect(observations.get(page)).toEqual({ writes: [], errors: [] });
});

for (const width of [1440, 390, 320])
  for (const theme of ["light", "dark"] as const)
    test(`${width} ${theme}: current navigation and retirement notice fit without private writes`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 980 });
      await page.addInitScript(
        (mode) => localStorage.setItem("learning-theme", mode),
        theme,
      );
      await page.goto("/dsa");
      if (width < 1024)
        await page
          .getByRole("button", { name: "Open navigation", exact: true })
          .click();
      const nav = page.getByRole("navigation", {
        name: "Workspace",
        exact: true,
      });
      await expect(
        nav.getByRole("link", { name: "Launchpad", exact: true }),
      ).toHaveAttribute("href", "/dashboard");
      await expect(
        nav.getByRole("link", { name: "Interview Studio", exact: true }),
      ).toHaveAttribute("href", "/interview");
      for (const route of [
        "/portfolio",
        "/revision",
        "/bug-tracker",
        "/code-workspace",
        "/ide",
      ])
        expect(await nav.locator(`a[href='${route}']`).count()).toBe(0);
      await mkdir("test-results/feature-retirement", { recursive: true });
      await page.screenshot({
        path: `test-results/feature-retirement/navigation-${width}-${theme}.png`,
        fullPage: false,
      });
      await page.goto("/code-workspace");
      await expect(
        page.getByRole("heading", {
          name: "Code Workspace has been retired",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("region", { name: "Retired feature" })
          .getByRole("link", { name: "Open Interview Studio" }),
      ).toHaveAttribute("href", "/interview");
      await expect(page.locator(".code-workbench")).toHaveCount(0);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      await page.screenshot({
        path: `test-results/feature-retirement/retired-${width}-${theme}.png`,
        fullPage: false,
      });
    });

test("all retired direct links explain data preservation while embedded practice and Gemini entry remain available", async ({
  page,
}) => {
  for (const [route, title] of retired) {
    await page.goto(route);
    await expect(
      page.getByRole("heading", {
        name: `${title} has been retired`,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(/Existing saved records have not been deleted/),
    ).toBeVisible();
    await expect(page.locator(".code-workbench")).toHaveCount(0);
  }
  await page.goto("/content/dsa-window-sum");
  await expect(page.locator(".program-practice .code-workbench")).toBeVisible();
  await page.goto("/interview");
  await expect(
    page.getByRole("region", { name: "Retired feature" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Earlier interview workspace" }),
  ).toHaveCount(0);
});

test.describe("isolated retirement API contract", () => {
  test.skip(
    !isolated(),
    "Requires QUAVIK_NAV_QA=true with disposable 4173/8081 origins",
  );
  test("isolated owner receives actual retired API responses and retains export and current editor APIs", async ({
    owner,
  }) => {
    for (const route of [
      "/interviews/config",
      "/portfolio",
      "/revision",
      "/workspace/bugs",
    ]) {
      const response = await owner.get("/api" + route);
      expect(response.status()).toBe(410);
      expect(await response.json()).toMatchObject({
        code: "FEATURE_RETIRED",
        exportUrl: "/api/export",
      });
    }
    expect((await owner.get("/api/export")).status()).toBe(200);
    expect((await owner.get("/api/workspace/snippets")).status()).toBe(200);
    const studio = await owner.get("/api/interview-studio/catalogue");
    expect(studio.status()).toBe(200);
    expect((await studio.json()).blueprints.length).toBeGreaterThan(0);
    expect(await (await owner.get("/api/plans/me")).json()).toMatchObject({
      planId: "free",
      planName: "Free",
    });
  });
});
