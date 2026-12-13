import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

type Theme = "light" | "dark";
type Kind = "DSA" | "SQL" | "DESIGN" | "INCIDENT";
type Item = {
  id: string;
  version: number;
  title: string;
  summary: string;
  kind: Kind;
  topic: string;
  minutes: number;
  access: "FREE" | "PACK";
  locked: boolean;
  prerequisites: string[];
  progress: {
    status: string;
    contentVersion: number | null;
    versionChanged: boolean;
    verified: boolean;
  };
};
type Section = {
  id: string;
  title: string;
  description: string;
  items: Item[];
};
type Roadmap = { title: string; sections: Section[]; items: Item[] };
type Learner = { api: APIRequestContext; id: string; itemId: string };
const screenshotDirectory = "test-results/prep-hub-layout";
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const isolatedQa = () =>
  process.env.QUAVIK_PREP_LAYOUT_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const test = base.extend<object, { prepLearner: Learner }>({
  prepLearner: [
    async ({ playwright }, use) => {
      expect(isolatedQa(), "Fixture writes require disposable QA").toBe(true);
      const api = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:8081",
      });
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      try {
        for (const context of [api, ui]) {
          const response = await context.get("/api/config");
          expect(response.status()).toBe(200);
          expect(await response.json()).toMatchObject({
            development: true,
            name: "Quavik",
          });
        }
        const email = `prep-layout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
        const password = "PrepLayoutJourney!2026";
        const registration = await mutate(api, "/auth/register", {
          email,
          password,
          displayName: "Synthetic Prep Layout Learner",
          timezone: "UTC",
        });
        expect(registration.status()).toBe(200);
        const token = (await registration.json()).developmentVerificationToken;
        expect(typeof token).toBe("string");
        expect((await mutate(api, "/auth/verify", { token })).status()).toBe(
          200,
        );
        expect(
          (await mutate(api, "/auth/login", { email, password })).status(),
        ).toBe(200);
        const identity = await api.get("/api/auth/me");
        expect(identity.status()).toBe(200);
        const id = (await identity.json()).id;
        expect(typeof id).toBe("string");
        const data = await roadmap(api);
        const item = data.items.find(
          (value) =>
            value.id === "sql-quiet-customers" && value.access === "FREE",
        );
        expect(item).toBeTruthy();
        expect(
          (
            await mutate(api, `/progress/${item!.id}`, { status: "READ" })
          ).status(),
        ).toBe(200);
        const dashboard = await (await api.get("/api/dashboard")).json();
        const target = new Date(`${dashboard.today}T00:00:00Z`);
        target.setUTCDate(target.getUTCDate() + 7);
        const plan = await mutate(api, "/planner/generate", {
          days: [1, 2, 3, 4, 5, 6, 7],
          minutesPerDay: 120,
          targetDate: target.toISOString().slice(0, 10),
          goals: ["dsa-window-sum"],
        });
        expect(plan.status()).toBe(200);
        expect((await plan.json()).tasks.length).toBeGreaterThan(0);
        await use({ api, id, itemId: item!.id });
      } finally {
        await Promise.all([api.dispose(), ui.dispose()]);
      }
    },
    { scope: "worker" },
  ],
});

async function mutate(api: APIRequestContext, path: string, data: unknown) {
  expect(isolatedQa(), "Never mutate the retained API").toBe(true);
  const csrfResponse = await api.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return api.post("/api" + path, {
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}

async function roadmap(api: APIRequestContext): Promise<Roadmap> {
  const response = await api.get("/api/roadmap");
  expect(response.status()).toBe(200);
  const data = (await response.json()) as Roadmap;
  expect(data.sections.length).toBeGreaterThan(0);
  expect(data.items.length).toBeGreaterThan(0);
  return data;
}

function sectionItems(data: Roadmap, kind: Kind) {
  return data.sections.flatMap((section) => {
    const items = section.items.filter((item) => item.kind === kind);
    return items.length ? [{ ...section, items }] : [];
  });
}
function contentHref(item: Item) {
  return `${item.kind === "INCIDENT" ? "/labs" : "/content"}/${item.id}`;
}
function duration(minutes: number) {
  const hours = Math.floor(minutes / 60),
    remainder = minutes % 60;
  return hours
    ? `${hours} h${remainder ? ` ${remainder} min` : ""}`
    : `${minutes} min`;
}

const observations = new WeakMap<
  Page,
  { errors: string[]; writes: string[] }
>();
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});
test.beforeEach(async ({ page }) => {
  const observed = { errors: [] as string[], writes: [] as string[] };
  observations.set(page, observed);
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["image", "font", "script", "stylesheet"].includes(
        response.request().resourceType(),
      )
    )
      observed.errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
  // Even the authenticated browser is read-only. Progress/planner fixtures use
  // only the explicitly guarded disposable API context above.
  await page.route("**/*", (route) => {
    if (readMethods.has(route.request().method())) return route.continue();
    observed.writes.push(
      `${route.request().method()} ${new URL(route.request().url()).pathname}`,
    );
    return route.abort("blockedbyclient");
  });
});
test.afterEach(async ({ page }) => {
  expect(
    observations.get(page)?.errors,
    "Unfiltered script and asset failures",
  ).toEqual([]);
  expect(
    observations.get(page)?.writes,
    "Browser layout inspection is read-only",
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
  const result = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement),
      body = getComputedStyle(document.body),
      title = getComputedStyle(document.querySelector("h1")!);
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
      rootSize: root.fontSize,
      bodySize: body.fontSize,
      bodyFont: body.fontFamily,
      titleSize: title.fontSize,
      titleFont: title.fontFamily,
      titleWeight: title.fontWeight,
      zoom: root.zoom,
      bodyZoom: body.zoom,
      scale: visualViewport?.scale ?? 1,
      dpr: devicePixelRatio,
      overflow:
        Math.max(
          document.body.scrollWidth,
          document.documentElement.scrollWidth,
        ) - document.documentElement.clientWidth,
    };
  });
  expect(result.tokens).toEqual(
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
  expect(result.rootSize).toBe("14px");
  expect(result.bodySize).toBe("14px");
  expect(result.bodyFont).toMatch(/Instrument Sans/);
  expect(result.titleSize).toBe(`${headingSize}px`);
  expect(result.titleFont).toMatch(/Bricolage Grotesque/);
  expect(result.titleWeight).toBe("700");
  expect(["1", "normal"]).toContain(result.zoom);
  expect(["1", "normal"]).toContain(result.bodyZoom);
  expect(result.scale).toBeCloseTo(1, 5);
  expect(result.dpr).toBe(1);
  expect(result.overflow).toBeLessThanOrEqual(1);
}

async function layout(page: Page, width: number, theme: Theme, name: string) {
  const overview = page.locator(".lr-prep-hub.lr-prep-overview");
  await expect(overview).toBeVisible();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    return document.fonts.ready;
  });
  const main = overview.locator(".lr-prep-content");
  const rail = overview.getByRole("complementary", {
    name: "Study planning",
    exact: true,
  });
  const tabs = main.getByRole("tablist", {
    name: "Preparation subjects",
    exact: true,
  });
  await expect(tabs.getByRole("tab")).toHaveCount(5);
  const mainBox = await rectangle(main),
    railBox = await rectangle(rail),
    tabBox = await rectangle(tabs);
  // The compact overview retains its page heading for assistive technology;
  // the visible top row starts with tabs rather than a large hero block.
  await expect(
    main.getByRole("heading", { level: 1, name: "Prep Hub", exact: true }),
  ).toHaveCount(1);
  expect(tabBox.y).toBeGreaterThanOrEqual(mainBox.y);
  expect(tabBox.y).toBeLessThanOrEqual(mainBox.y + 10);
  expect(tabBox.x).toBeGreaterThanOrEqual(mainBox.x);
  expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(
    mainBox.x + mainBox.width + 1,
  );
  await expect(
    main.getByRole("searchbox", {
      name: "Search roadmap modules",
      exact: true,
    }),
  ).toBeVisible();
  await expect(main.locator(".lr-prep-module-group").first()).toBeVisible();
  const group = main.locator(".lr-prep-group-grid").first();
  await expect(group).toBeVisible();
  const card = main.locator(".lr-prep-module").first();
  const artBox = await rectangle(card.locator(".lr-prep-module-art"));
  const cardTitle = card.getByRole("heading", { level: 2 });
  const titleBox = await rectangle(cardTitle);
  expect(artBox.x + artBox.width).toBeLessThanOrEqual(titleBox.x + 1);
  expect(
    await cardTitle.evaluate((element) => getComputedStyle(element).fontSize),
  ).toBe("13px");
  expect(
    await tabs
      .getByRole("tab")
      .first()
      .evaluate((element) => getComputedStyle(element).fontSize),
  ).toBe(width <= 760 ? "10px" : "11px");
  const pack = rail.locator(".lr-prep-pack-card");
  const planner = rail.locator(".lr-prep-planner");
  const packBox = await rectangle(pack),
    plannerBox = await rectangle(planner);
  expect(packBox.y + packBox.height).toBeLessThanOrEqual(plannerBox.y + 1);
  await expect(
    pack.getByRole("link", { name: "View pack details", exact: true }),
  ).toHaveAttribute("href", "/pricing");
  await expect(
    planner.getByRole("heading", { name: "Daily planner", exact: true }),
  ).toBeVisible();
  if (width >= 1024) {
    expect(railBox.x).toBeGreaterThan(mainBox.x + mainBox.width);
    expect(mainBox.width).toBeGreaterThan(railBox.width);
    expect(Math.abs(mainBox.y - railBox.y)).toBeLessThanOrEqual(2);
  } else {
    expect(railBox.y).toBeGreaterThanOrEqual(mainBox.y + mainBox.height);
    expect(Math.abs(mainBox.x - railBox.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(mainBox.width - railBox.width)).toBeLessThanOrEqual(2);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture(page, `${name}-top-${width}-${theme}`);
  if (width < 1024) {
    for (const [label, part] of [
      ["pack", pack],
      ["planner", planner],
    ] as const) {
      await part.scrollIntoViewIfNeeded();
      const box = await rectangle(part);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      await capture(page, `${name}-${label}-${width}-${theme}`);
    }
  }
  await appearance(page, theme, width <= 760 ? 20 : 21);
}

for (const width of [1440, 1920, 390, 320])
  for (const theme of ["light", "dark"] as const)
    test(`Prep Hub ${width} ${theme}: horizontal tracks, main tabs, reachable planner and original Paper type`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1080 });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.goto("/prep?area=DSA");
      const data = await roadmap(page.request);
      const expected = sectionItems(data, "DSA").slice(0, 6);
      const cards = page.locator(".lr-prep-module");
      await expect(cards).toHaveCount(expected.length);
      expect(expected.length).toBeGreaterThan(0);
      for (const section of expected) {
        const card = page.getByRole("article", {
          name: section.title,
          exact: true,
        });
        await expect(
          card.getByRole("link", {
            name: "Explore " + section.title,
            exact: true,
          }),
        ).toHaveAttribute("href", `/prep/${section.id}?area=DSA`);
        const meta = card.locator(".lr-prep-module-meta");
        await expect(meta).toContainText(`${section.items.length} activities`);
        await expect(meta).toContainText(
          `${new Set(section.items.map((item) => item.topic)).size} topics`,
        );
        await expect(meta).toContainText(
          duration(
            section.items.reduce((total, item) => total + item.minutes, 0),
          ),
        );
      }
      await layout(page, width, theme, "guest");
      await expect(
        page.getByRole("link", { name: "Sign in to plan", exact: true }),
      ).toHaveAttribute("href", "/login");
    });

test("real URL filters, search, ordered roadmap, module links and paid gates survive regrouping", async ({
  page,
}) => {
  await page.goto("/prep?area=DSA");
  const data = await roadmap(page.request);
  const sql = page.getByRole("tab", { name: "SQL", exact: true });
  await sql.click();
  await expect(page).toHaveURL(/area=SQL/);
  await expect(sql).toHaveAttribute("aria-selected", "true");
  const sqlSections = sectionItems(data, "SQL");
  await expect(page.locator(".lr-prep-module")).toHaveCount(
    Math.min(sqlSections.length, 6),
  );
  await page.goBack();
  await expect(
    page.getByRole("tab", { name: "DSA", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const dsa = page.getByRole("tab", { name: "DSA", exact: true });
  await dsa.focus();
  await page.keyboard.press("ArrowRight");
  await expect(sql).toBeFocused();
  await expect(sql).toHaveAttribute("aria-selected", "true");
  const search = page.getByRole("searchbox", {
    name: "Search roadmap modules",
    exact: true,
  });
  await search.fill("quavik-no-such-authored-module-9321");
  await expect(
    page.getByRole("heading", {
      name: "No modules match your search.",
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(search).toHaveValue("");
  const selected = sqlSections[0];
  await search.fill(selected.title);
  await expect(page).toHaveURL(/q=/);
  const explore = page.getByRole("link", {
    name: "Explore " + selected.title,
    exact: true,
  });
  await explore.click();
  const activities = page.getByRole("list", {
    name: "Ordered activities",
    exact: true,
  });
  await expect(activities.locator(":scope>li")).toHaveCount(
    selected.items.length,
  );
  await expect(activities.locator(":scope>li").first()).toHaveAttribute(
    "data-content-id",
    selected.items[0].id,
  );
  const showAll = page.getByRole("link", {
    name: "Show all activities in this module",
    exact: true,
  });
  await showAll.click();
  const fullSection = data.sections.find(
    (section) => section.id === selected.id,
  )!;
  await expect(activities.locator(":scope>li")).toHaveCount(
    fullSection.items.length,
  );
  for (const item of fullSection.items) {
    const row = activities.locator(`[data-content-id="${item.id}"]`);
    await expect(
      row.getByRole("link", {
        name: item.locked ? `See pack for ${item.title}` : item.title,
        exact: true,
      }),
    ).toHaveAttribute("href", item.locked ? "/pricing" : contentHref(item));
  }
  await capture(page, "sql-track-detail");
  await page.goto("/prep?area=ALL&page=999");
  const publishedSections = data.sections.filter(
    (section) => section.items.length,
  );
  const pages = Math.max(1, Math.ceil(publishedSections.length / 6));
  await expect
    .poll(() => new URL(page.url()).searchParams.get("page"))
    .toBe(pages > 1 ? String(pages - 1) : null);
  if (pages > 1) {
    const next = page.getByRole("button", {
      name: "Next modules",
      exact: true,
    });
    await expect(next).toBeDisabled();
    await page
      .getByRole("button", { name: "Previous modules", exact: true })
      .click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("page"))
      .toBe(String(pages - 2));
    await next.click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("page"))
      .toBe(String(pages - 1));
    await expect(next).toBeDisabled();
  }
  await page.getByRole("link", { name: "Full roadmap", exact: true }).click();
  await expect(page).toHaveURL(/view=roadmap/);
  await expect(page.locator(".lr-prep-roadmap-section>header h2")).toHaveText(
    publishedSections.map((section) => section.title),
  );
  const paid = data.items.find((item) => item.access === "PACK" && item.locked);
  expect(paid).toBeTruthy();
  const paidRow = page
    .getByRole("list", { name: "Ordered activities", exact: true })
    .locator(`[data-content-id="${paid!.id}"]`);
  await expect(
    paidRow.getByRole("link", {
      name: `See pack for ${paid!.title}`,
      exact: true,
    }),
  ).toHaveAttribute("href", "/pricing");
  await expect(
    paidRow.getByRole("link", { name: paid!.title, exact: true }),
  ).toHaveCount(0);
  expect(paid).not.toHaveProperty("solution");
  await capture(page, "full-roadmap");
});

test("Prep Hub layout leaves the current dashboard and program IDE typography unchanged", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1080 });
  for (const theme of ["light", "dark"] as const) {
    await page.addInitScript(
      (value) => localStorage.setItem("learning-theme", value),
      theme,
    );
    for (const [route, ready, size] of [
      ["/dashboard", ".dashboard-welcome", 32],
      ["/content/dsa-window-sum", ".program-practice .monaco-editor", 28],
    ] as const) {
      await page.goto(route);
      await expect(page.locator(ready).first()).toBeVisible();
      await appearance(page, theme, size);
    }
  }
});

test.describe("isolated Prep Hub layout learner", () => {
  test.skip(
    !isolatedQa(),
    "Progress/planner setup requires disposable4173/8081, never retained data",
  );
  test("READ, self-marked progress and real planner rows remain distinct and private", async ({
    page,
    prepLearner,
    baseURL,
  }) => {
    expect(baseURL).toBe("http://127.0.0.1:4173");
    await page
      .context()
      .addCookies((await prepLearner.api.storageState()).cookies);
    await page.goto("/prep?area=SQL");
    expect((await (await page.request.get("/api/auth/me")).json()).id).toBe(
      prepLearner.id,
    );
    const initial = await roadmap(prepLearner.api);
    const selected = initial.sections.find((section) =>
      section.items.some((item) => item.id === prepLearner.itemId),
    )!;
    const sqlItems = selected.items.filter((item) => item.kind === "SQL");
    const item = sqlItems.find((value) => value.id === prepLearner.itemId)!;
    expect(item.progress).toMatchObject({
      status: "READ",
      contentVersion: item.version,
      versionChanged: false,
      verified: false,
    });
    const card = page.getByRole("article", {
      name: selected.title,
      exact: true,
    });
    await expect(card.locator(".lr-prep-module-progress")).toContainText(
      `0 / ${sqlItems.length} recorded completions`,
    );
    await page.goto(`/prep/${selected.id}?area=SQL`);
    const row = page
      .getByRole("list", { name: "Ordered activities", exact: true })
      .locator(`[data-content-id="${item.id}"]`);
    await expect(row.getByText("Read", { exact: true })).toBeVisible();
    await expect(
      row.getByRole("link", { name: item.title, exact: true }),
    ).toHaveAttribute("href", contentHref(item));
    expect(
      (
        await mutate(prepLearner.api, `/progress/${item.id}`, {
          status: "SELF_COMPLETED",
        })
      ).status(),
    ).toBe(200);
    await page.reload();
    await expect(row.getByText("Self-marked", { exact: true })).toBeVisible();
    await expect(row.getByText("Verified", { exact: true })).toHaveCount(0);
    const saved = (await roadmap(prepLearner.api)).items.find(
      (value) => value.id === item.id,
    )!;
    expect(saved.progress).toMatchObject({
      status: "SELF_COMPLETED",
      contentVersion: item.version,
      versionChanged: false,
      verified: false,
    });
    expect(
      (
        await mutate(prepLearner.api, `/progress/${item.id}`, {
          status: "VERIFIED",
        })
      ).status(),
    ).toBe(400);
    await page.goto("/prep?area=SQL");
    await expect(card.locator(".lr-prep-module-progress")).toContainText(
      `1 / ${sqlItems.length} recorded completions`,
    );
    await expect(card.locator(".lr-prep-module-progress")).toContainText(
      "0 verified",
    );
    const dashboard = await (
      await prepLearner.api.get("/api/dashboard")
    ).json();
    expect(dashboard.todayTasks.length).toBeGreaterThan(0);
    const planner = page.locator(".lr-prep-planner");
    await expect(planner.locator(".lr-prep-planner-date")).toContainText(
      dashboard.today,
    );
    await expect(planner.locator(".lr-prep-planner-date")).toContainText("UTC");
    for (const task of dashboard.todayTasks) {
      const link = planner.getByRole("link", { name: task.title, exact: true });
      const content = initial.items.find(
        (value) => value.id === task.contentId,
      )!;
      expect(content).toBeTruthy();
      await expect(link).toHaveAttribute("href", contentHref(content));
      expect(await link.getAttribute("href")).not.toContain(task.id);
      await expect(link.locator("..")).toContainText(`${task.minutes} min`);
    }
    const paid = initial.items.find(
      (value) => value.access === "PACK" && value.locked,
    )!;
    expect(paid).toBeTruthy();
    expect(
      (await prepLearner.api.get(`/api/content/${paid.id}`)).status(),
    ).toBe(403);
    for (const [width, theme] of [
      [1440, "light"],
      [320, "dark"],
    ] as const) {
      await page.setViewportSize({ width, height: 1080 });
      await page.evaluate(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.reload();
      await layout(page, width, theme, "learner-sql");
    }
  });
});
