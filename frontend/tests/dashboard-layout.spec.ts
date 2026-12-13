import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

type Theme = "light" | "dark";
type QaLearner = { api: APIRequestContext; id: string };
const screenshotDirectory = "test-results/dashboard-layout";
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const isolatedQa = () =>
  process.env.QUAVIK_DASHBOARD_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";

const test = base.extend<object, { qaLearner: QaLearner }>({
  qaLearner: [
    async ({ playwright }, use) => {
      expect(isolatedQa(), "Never create fixtures on the retained API").toBe(
        true,
      );
      const api = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:8081",
      });
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      try {
        for (const transport of [api, ui]) {
          const config = await transport.get("/api/config");
          expect(config.status()).toBe(200);
          expect(await config.json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
        }
        const email = `dashboard-layout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
        const password = "DashboardLayoutJourney!2026";
        const registration = await mutation(api, "/auth/register", {
          email,
          password,
          displayName: "Synthetic Dashboard Learner",
          timezone: "UTC",
        });
        expect(registration.status()).toBe(200);
        const token = (await registration.json()).developmentVerificationToken;
        expect(typeof token).toBe("string");
        expect((await mutation(api, "/auth/verify", { token })).status()).toBe(
          200,
        );
        expect(
          (await mutation(api, "/auth/login", { email, password })).status(),
        ).toBe(200);
        const identity = await api.get("/api/auth/me");
        expect(identity.status()).toBe(200);
        const id = (await identity.json()).id;
        expect(typeof id).toBe("string");
        const dashboard = await (await api.get("/api/dashboard")).json();
        const target = new Date(`${dashboard.today}T00:00:00Z`);
        target.setUTCDate(target.getUTCDate() + 7);
        const plan = await mutation(api, "/planner/generate", {
          days: [1, 2, 3, 4, 5, 6, 7],
          minutesPerDay: 120,
          targetDate: target.toISOString().slice(0, 10),
          goals: ["dsa-window-sum"],
        });
        expect(plan.status()).toBe(200);
        expect((await plan.json()).tasks.length).toBeGreaterThan(0);
        await use({ api, id });
      } finally {
        await Promise.all([api.dispose(), ui.dispose()]);
      }
    },
    { scope: "worker" },
  ],
});

async function mutation(api: APIRequestContext, path: string, data: unknown) {
  const csrfResponse = await api.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return api.post("/api" + path, {
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}

const observations = new WeakMap<
  Page,
  { errors: string[]; unexpectedWrites: string[]; pinWrites: number }
>();
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});
test.beforeEach(async ({ page }) => {
  const observation = {
    errors: [] as string[],
    unexpectedWrites: [] as string[],
    pinWrites: 0,
  };
  observations.set(page, observation);
  page.on("pageerror", (error) => observation.errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["image", "font", "script", "stylesheet"].includes(
        response.request().resourceType(),
      )
    )
      observation.errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
  await page.route("**/*", (route) => {
    const request = route.request();
    if (readMethods.has(request.method())) return route.continue();
    const path = new URL(request.url()).pathname;
    if (
      isolatedQa() &&
      request.method() === "PUT" &&
      path === "/api/workspace/pins"
    ) {
      observation.pinWrites++;
      return route.continue();
    }
    observation.unexpectedWrites.push(`${request.method()} ${path}`);
    return route.abort("blockedbyclient");
  });
});
test.afterEach(async ({ page }) => {
  expect(
    observations.get(page)?.errors,
    "No hidden JavaScript/asset failures",
  ).toEqual([]);
  expect(
    observations.get(page)?.unexpectedWrites,
    "Only isolated-QA subject pin changes are permitted in browser inspection",
  ).toEqual([]);
});

async function capture(page: Page, name: string) {
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({
    path: `${screenshotDirectory}/${name}.png`,
    animations: "disabled",
    fullPage: false,
  });
}

async function rectangle(locator: Locator) {
  await expect(locator).toBeVisible();
  const result = await locator.boundingBox();
  expect(result).not.toBeNull();
  return result!;
}

async function appearance(page: Page, theme: Theme, headingSize: number) {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.evaluate(() => document.fonts.ready);
  const actual = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    const h1 = getComputedStyle(document.querySelector("h1")!);
    const names = [
      "bg",
      "surface",
      "surface2",
      "text",
      "muted",
      "line",
      "line-strong",
      "accent",
      "action",
      "action-contrast",
      "highlight",
      "success",
      "radius",
    ];
    return {
      tokens: Object.fromEntries(
        names.map((name) => [name, root.getPropertyValue("--" + name).trim()]),
      ),
      rootFontSize: root.fontSize,
      bodyFont: body.fontFamily,
      bodyFontSize: body.fontSize,
      headingFont: h1.fontFamily,
      headingFontSize: h1.fontSize,
      headingWeight: h1.fontWeight,
      bodyZoom: body.zoom,
      rootZoom: root.zoom,
      scale: visualViewport?.scale ?? 1,
      dpr: devicePixelRatio,
      overflow:
        Math.max(
          document.body.scrollWidth,
          document.documentElement.scrollWidth,
        ) - document.documentElement.clientWidth,
    };
  });
  // These values were read from the existing Paper app before the layout edit.
  // The dashboard layout must not change shared palette, type, or browser scale.
  expect(actual.tokens).toEqual(
    theme === "light"
      ? {
          bg: "#f6f1e7",
          surface: "#fffdf8",
          surface2: "#eee8dc",
          text: "#1b1a17",
          muted: "#6b665c",
          line: "#e3dccb",
          "line-strong": "#918674",
          accent: "#f2542d",
          action: "#f2542d",
          "action-contrast": "#1b1a17",
          highlight: "#ffd84d",
          success: "#1f7a55",
          radius: "8px",
        }
      : {
          bg: "#12110f",
          surface: "#1b1a17",
          surface2: "#25231e",
          text: "#ede8db",
          muted: "#a39d8f",
          line: "#2a2823",
          "line-strong": "#777164",
          accent: "#ff7a59",
          action: "#ff7a59",
          "action-contrast": "#1b1a17",
          highlight: "#ffd84d",
          success: "#5fd39a",
          radius: "8px",
        },
  );
  expect(actual.rootFontSize).toBe("14px");
  expect(actual.bodyFontSize).toBe("14px");
  expect(actual.bodyFont).toMatch(/Instrument Sans/);
  expect(actual.headingFont).toMatch(/Bricolage Grotesque/);
  expect(actual.headingFontSize).toBe(`${headingSize}px`);
  expect(actual.headingWeight).toBe("700");
  expect(["1", "normal"]).toContain(actual.bodyZoom);
  expect(["1", "normal"]).toContain(actual.rootZoom);
  expect(actual.dpr).toBe(1);
  expect(actual.scale).toBeCloseTo(1, 5);
  expect(actual.overflow).toBeLessThanOrEqual(1);
  await expect(page).toHaveTitle(/Quavik/);
}

async function layout(page: Page, width: number, theme: Theme, prefix: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const main = page.locator(".dashboard-main-column");
  const rail = page.getByRole("complementary", {
    name: "Daily learning overview",
    exact: true,
  });
  const mainBox = await rectangle(main);
  const railBox = await rectangle(rail);
  const greeting = await rectangle(main.locator(".dashboard-welcome"));
  const pins = await rectangle(main.locator(".pinned-subjects"));
  const banner = await rectangle(main.locator(".dashboard-planner-banner"));
  const topics = await rectangle(main.locator(".dashboard-popular-topics"));
  expect(greeting.y).toBeLessThan(pins.y);
  expect(pins.y + pins.height).toBeLessThanOrEqual(banner.y + 1);
  expect(banner.y + banner.height).toBeLessThanOrEqual(topics.y + 1);
  expect(Math.abs(banner.x - mainBox.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(banner.width - mainBox.width)).toBeLessThanOrEqual(2);
  await expect(
    main.getByRole("link", { name: "Open your plan", exact: true }),
  ).toHaveAttribute("href", "/planner");
  for (const href of ["/interview", "/design", "/labs"])
    expect(await main.locator(`a[href="${href}"]`).count()).toBeGreaterThan(0);
  await expect(rail.locator(".dashboard-progress-card")).toBeVisible();
  await expect(
    rail.getByLabel("Learning progress", { exact: true }),
  ).toBeVisible();
  const practice = rail.locator(".daily-challenge, .daily-practice");
  await expect(practice).toHaveCount(1);
  await expect(practice).toBeVisible();
  const planner = rail.getByRole("region", {
    name: "Daily planner",
    exact: true,
  });
  await expect(planner).toBeVisible();
  if (width >= 1024) {
    expect(railBox.x).toBeGreaterThan(mainBox.x + mainBox.width);
    expect(Math.abs(mainBox.y - railBox.y)).toBeLessThanOrEqual(2);
    expect(mainBox.width).toBeGreaterThan(railBox.width);
    expect(railBox.x + railBox.width).toBeLessThanOrEqual(width);
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture(page, `${prefix}-top-${width}-${theme}`);
  } else {
    expect(railBox.y).toBeGreaterThanOrEqual(mainBox.y + mainBox.height);
    expect(Math.abs(mainBox.x - railBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(mainBox.width - railBox.width)).toBeLessThanOrEqual(2);
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture(page, `${prefix}-top-${width}-${theme}`);
    for (const [name, section] of [
      ["progress", rail.locator(".dashboard-progress-card")],
      ["daily-practice", practice],
      ["daily-planner", planner],
    ] as const) {
      await section.scrollIntoViewIfNeeded();
      const box = await rectangle(section);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      await capture(page, `${prefix}-${name}-${width}-${theme}`);
    }
  }
  await appearance(page, theme, width <= 760 ? 28 : 32);
}

for (const width of [1440, 1920, 390, 320])
  for (const theme of ["light", "dark"] as const)
    test(`dashboard guest ${width} ${theme}: real layout, reachable rail and unchanged Paper type`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1080 });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.goto("/dashboard");
      await expect(page.locator(".dashboard-welcome h1")).toContainText(
        "Make space for",
      );
      await expect(page.locator(".dashboard-guest-notice")).toBeVisible();
      await expect(
        page.locator(".dashboard-metrics .metric>strong"),
      ).toHaveCount(4);
      for (const value of await page
        .locator(".dashboard-metrics .metric>strong")
        .allTextContents())
        expect(value.trim()).toBe("\u2014");
      await layout(page, width, theme, "guest");
      const add = page.getByRole("button", {
        name: "Add subjects",
        exact: true,
      });
      await add.focus();
      await page.keyboard.press("Enter");
      const chooser = page.getByRole("dialog", {
        name: "Choose your subjects",
        exact: true,
      });
      await expect(chooser).toBeVisible();
      await expect(
        chooser.getByRole("button", {
          name: "Close subject picker",
          exact: true,
        }),
      ).toBeFocused();
      await expect(
        chooser.getByRole("link", { name: /Sign in to pin subjects/ }),
      ).toHaveAttribute("href", "/login");
      await expect(
        chooser.getByRole("button", { name: /^(Unpin|Pin) / }),
      ).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(chooser).toBeHidden();
      await expect(add).toBeFocused();
      expect(observations.get(page)?.pinWrites).toBe(0);
    });

test("dashboard-only layout preserves existing prep, pricing and problem typography", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1080 });
  for (const theme of ["light", "dark"] as const) {
    await page.addInitScript(
      (value) => localStorage.setItem("learning-theme", value),
      theme,
    );
    for (const [route, ready, titleSize] of [
      ["/prep", ".lr-prep-hub", 21],
      ["/pricing", ".lr-pricing", 22],
      ["/content/dsa-window-sum", ".program-practice .code-workbench", 28],
    ] as const) {
      await page.goto(route);
      await expect(page.locator(ready).first()).toBeVisible();
      await appearance(page, theme, titleSize);
    }
  }
});

test.describe("isolated dashboard learner", () => {
  test.skip(
    !isolatedQa(),
    "Requires disposable 4173/8081 QA; never mutate retained data",
  );
  test("pins persist without changing planner or verified progress", async ({
    page,
    qaLearner,
    baseURL,
  }) => {
    expect(baseURL).toBe("http://127.0.0.1:4173");
    await page
      .context()
      .addCookies((await qaLearner.api.storageState()).cookies);
    await page.setViewportSize({ width: 1440, height: 1080 });
    await page.goto("/dashboard");
    const identity = await page.request.get("/api/auth/me");
    expect(identity.status()).toBe(200);
    expect((await identity.json()).id).toBe(qaLearner.id);
    const before = await (await page.request.get("/api/dashboard")).json();
    expect(before.verified).toBe(0);
    expect(before.todayTasks.length).toBeGreaterThan(0);
    const add = page.getByRole("button", { name: "Add subjects", exact: true });
    await add.click();
    const chooser = page.getByRole("dialog", {
      name: "Choose your subjects",
      exact: true,
    });
    await expect(chooser).toBeVisible();
    for (const title of ["SQL practice", "Low-level design"]) {
      const response = page.waitForResponse(
        (value) =>
          new URL(value.url()).pathname === "/api/workspace/pins" &&
          value.request().method() === "PUT",
      );
      await chooser
        .getByRole("button", { name: "Pin " + title, exact: true })
        .click();
      expect((await response).status()).toBe(200);
      await expect(
        chooser.getByRole("button", { name: "Unpin " + title, exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
    }
    await page.keyboard.press("Escape");
    await expect(chooser).toBeHidden();
    await expect(add).toBeFocused();
    await page.reload();
    const after = await (await page.request.get("/api/dashboard")).json();
    expect(after.pinnedSubjects).toEqual(["SQL", "DESIGN"]);
    expect(after.completed).toBe(before.completed);
    expect(after.verified).toBe(before.verified);
    expect(after.todayTasks).toEqual(before.todayTasks);
    const publishedTotal = after.topics.reduce(
      (sum: number, topic: { total: number }) => sum + topic.total,
      0,
    );
    const publishedCompleted = after.topics.reduce(
      (sum: number, topic: { completed: number }) => sum + topic.completed,
      0,
    );
    await expect(
      page.locator(".dashboard-progress-card").getByRole("img"),
    ).toHaveAttribute(
      "aria-label",
      `${publishedCompleted} of ${publishedTotal} published items have saved completion records`,
    );
    const pinned = page.locator(".pinned-subjects");
    await expect(
      pinned.getByRole("link", { name: /SQL practice/ }),
    ).toBeVisible();
    await expect(
      pinned.getByRole("link", { name: /Low-level design/ }),
    ).toBeVisible();
    const planner = page.getByRole("region", {
      name: "Daily planner",
      exact: true,
    });
    for (const task of after.todayTasks) {
      const link = planner.getByRole("link").filter({
        has: page.getByText(task.title, { exact: true }),
      });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", `/content/${task.contentId}`);
      expect(await link.getAttribute("href")).not.toContain(task.id);
    }
    for (const [width, theme] of [
      [1440, "light"],
      [1440, "dark"],
      [390, "light"],
      [320, "dark"],
    ] as const) {
      await page.setViewportSize({ width, height: 1080 });
      await page.evaluate(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.reload();
      await layout(page, width, theme, "learner");
    }
    expect(observations.get(page)?.pinWrites).toBe(2);
  });
});
