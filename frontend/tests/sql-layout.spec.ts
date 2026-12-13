import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

type Theme = "light" | "dark";
type Subject = "SQL" | "DSA";
type Problem = {
  id: string;
  title: string;
  source: "ORIGINAL" | "LEETCODE";
  contentId: string | null;
  url: string | null;
  topic: string;
  difficulty: string;
  status: string;
  verified: boolean;
  bookmarked: boolean;
};
type ProblemPage = {
  items: Problem[];
  total: number;
  page: number;
  size: number;
};
type Overview = {
  counts: {
    total: number;
    original: number;
    external: number;
    easy: number;
    medium: number;
    hard: number;
    completed: number;
    verified: number;
    selfCompleted: number;
    review: number;
  };
  folders: {
    slug: string;
    title: string;
    company: string | null;
    locked: boolean;
    illustrative: boolean;
    problemCount: number;
    completedCount: number | null;
  }[];
  filterOptions: { topics: string[]; difficulties: string[] };
};
type QaLearner = {
  api: APIRequestContext;
  anonymous: APIRequestContext;
  id: string;
};
const screenshotDirectory = "test-results/sql-layout";
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const isolatedQa = () =>
  process.env.QUAVIK_SQL_LAYOUT_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const test = base.extend<object, { qaLearner: QaLearner }>({
  qaLearner: [
    async ({ playwright }, use) => {
      expect(
        isolatedQa(),
        "Account setup requires exact disposable-QA opt-in",
      ).toBe(true);
      const api = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:8081",
      });
      const anonymous = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:8081",
      });
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      try {
        for (const context of [api, anonymous, ui]) {
          const response = await context.get("/api/config");
          expect(response.status()).toBe(200);
          expect(await response.json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
        }
        const email = `sql-layout-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
        const password = "SqlLayoutJourney!2026";
        const registration = await mutate(api, "/auth/register", {
          email,
          password,
          displayName: "Synthetic SQL Layout Learner",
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
        await use({ api, anonymous, id });
      } finally {
        await Promise.all([api.dispose(), anonymous.dispose(), ui.dispose()]);
      }
    },
    { scope: "worker" },
  ],
});

async function mutate(api: APIRequestContext, path: string, data: unknown) {
  expect(isolatedQa(), "Never create fixtures in retained learning data").toBe(
    true,
  );
  const csrfResponse = await api.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return api.post("/api" + path, {
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function overview(
  api: APIRequestContext,
  subject: Subject = "SQL",
): Promise<Overview> {
  const response = await api.get(`/api/${subject.toLowerCase()}/overview`);
  expect(response.status()).toBe(200);
  const value = (await response.json()) as Overview;
  expect(value.counts.total).toBeGreaterThan(0);
  expect(value.counts.easy + value.counts.medium + value.counts.hard).toBe(
    value.counts.total,
  );
  return value;
}
async function problemPage(
  page: Page,
  subject: Subject = "SQL",
): Promise<ProblemPage> {
  const source = new URL(page.url()).searchParams;
  const fields = new URLSearchParams({
    q: source.get("q") ?? "",
    topic: source.get("topic") ?? "",
    difficulty: source.get("difficulty") ?? "",
    status: source.get("status") ?? "",
    page: source.get("page") ?? "0",
    size: source.get("size") ?? "10",
  });
  const response = await page.request.get(
    `/api/${subject.toLowerCase()}/problems?${fields}`,
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as ProblemPage;
}

const observations = new WeakMap<
  Page,
  {
    errors: string[];
    writes: string[];
    savedBookmarks: number;
    savedProgress: number;
  }
>();
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});
test.beforeEach(async ({ page }) => {
  const state = {
    errors: [] as string[],
    writes: [] as string[],
    savedBookmarks: 0,
    savedProgress: 0,
  };
  observations.set(page, state);
  page.on("pageerror", (error) => state.errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["image", "font", "script", "stylesheet"].includes(
        response.request().resourceType(),
      )
    )
      state.errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
  await page.route("**/*", (route) => {
    const request = route.request();
    if (readMethods.has(request.method())) return route.continue();
    const url = new URL(request.url());
    if (isolatedQa() && url.origin === "http://127.0.0.1:4173") {
      if (
        request.method() === "PUT" &&
        /^\/api\/sql\/problems\/[a-z0-9-]+\/bookmark$/.test(url.pathname)
      ) {
        state.savedBookmarks++;
        return route.continue();
      }
      if (
        request.method() === "POST" &&
        /^\/api\/sql\/problems\/[a-z0-9-]+\/progress$/.test(url.pathname)
      ) {
        state.savedProgress++;
        return route.continue();
      }
    }
    state.writes.push(`${request.method()} ${url.pathname}`);
    return route.abort("blockedbyclient");
  });
});
test.afterEach(async ({ page }) => {
  expect(
    observations.get(page)?.errors,
    "Unfiltered JavaScript and asset errors",
  ).toEqual([]);
  expect(
    observations.get(page)?.writes,
    "Only disposable-QA SQL bookmarks/self-marks are permitted",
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
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function appearance(page: Page, width: number, theme: Theme) {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.evaluate(() => document.fonts.ready);
  const actual = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement),
      body = getComputedStyle(document.body),
      h1 = getComputedStyle(document.querySelector("h1")!),
      table = getComputedStyle(document.querySelector(".dsa-problem-table")!);
    return {
      tokens: Object.fromEntries(
        [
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
        ].map((name) => [name, root.getPropertyValue("--" + name).trim()]),
      ),
      rootSize: root.fontSize,
      bodySize: body.fontSize,
      bodyFont: body.fontFamily,
      titleSize: h1.fontSize,
      titleFont: h1.fontFamily,
      titleWeight: h1.fontWeight,
      tableFont: table.fontFamily,
      tableSize: table.fontSize,
      rootZoom: root.zoom,
      bodyZoom: body.zoom,
      dpr: devicePixelRatio,
      scale: visualViewport?.scale ?? 1,
      overflow:
        Math.max(
          document.body.scrollWidth,
          document.documentElement.scrollWidth,
        ) - document.documentElement.clientWidth,
    };
  });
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
  expect(actual.rootSize).toBe("14px");
  expect(actual.bodySize).toBe("14px");
  expect(actual.bodyFont).toMatch(/Instrument Sans/);
  expect(actual.titleFont).toMatch(/Bricolage Grotesque/);
  expect(actual.titleWeight).toBe("700");
  expect(actual.titleSize).toBe(width <= 760 ? "22px" : "24px");
  expect(actual.tableFont).toMatch(/Instrument Sans/);
  expect(actual.tableSize).toBe("14px");
  expect(["1", "normal"]).toContain(actual.rootZoom);
  expect(["1", "normal"]).toContain(actual.bodyZoom);
  expect(actual.dpr).toBe(1);
  expect(actual.scale).toBeCloseTo(1, 5);
  expect(actual.overflow).toBeLessThanOrEqual(1);
}
async function assertRows(page: Page, expected: ProblemPage) {
  const rows = page.locator(".dsa-problem-table tbody tr[data-problem-id]");
  await expect(rows).toHaveCount(expected.items.length);
  expect(
    await rows.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-problem-id")),
    ),
  ).toEqual(expected.items.map((item) => item.id));
  await expect(page.locator(".dsa-table-top>strong")).toHaveText(
    `${expected.total} ${expected.total === 1 ? "problem" : "problems"}`,
  );
  for (const item of expected.items) {
    const row = page.locator(
      `.dsa-problem-table tbody tr[data-problem-id="${item.id}"]`,
    );
    await expect(row.locator(".dsa-problem-title")).toContainText(item.title);
    await expect(row.locator(".dsa-difficulty")).toHaveText(item.difficulty);
    await expect(row.locator(".dsa-topic")).toHaveText(item.topic);
    if (item.source === "ORIGINAL" && item.contentId)
      await expect(
        row.getByRole("link", {
          name: `Open workspace for ${item.title}`,
          exact: true,
        }),
      ).toHaveAttribute("href", `/content/${item.contentId}`);
    else if (item.url)
      await expect(
        row.getByRole("link", {
          name: `Open ${item.title} on LeetCode`,
          exact: true,
        }),
      ).toHaveAttribute("href", item.url);
  }
}
async function horizontalScroll(
  page: Page,
  subject: Subject,
  width: number,
  theme: Theme,
  name: string,
) {
  const region = page.getByRole("region", {
    name: `${subject} problems`,
    exact: true,
  });
  await expect(region).toBeVisible();
  await region.scrollIntoViewIfNeeded();
  const extent = await region.evaluate((node) => ({
    total: node.scrollWidth,
    visible: node.clientWidth,
  }));
  if (width <= 390) {
    expect(extent.total).toBeGreaterThan(extent.visible);
    await region.hover();
    await page.mouse.wheel(1200, 0);
    await expect
      .poll(() => region.evaluate((node) => node.scrollLeft))
      .toBeGreaterThan(0);
    await capture(page, `${name}-table-right-${width}-${theme}`);
  }
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
}
async function layout(
  page: Page,
  width: number,
  theme: Theme,
  data: Overview,
  name: string,
  authenticated = false,
) {
  const root = page.locator(
    '.lr-dsa.lr-sql.sql-overview.practice-overview[data-subject="SQL"]',
  );
  await expect(root).toBeVisible();
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    return document.fonts.ready;
  });
  const main = root.locator(".dsa-main-column"),
    rail = root.getByRole("complementary", {
      name: "SQL practice resources",
      exact: true,
    });
  const mainBox = await rectangle(main),
    railBox = await rectangle(rail);
  const top = main.locator(".dsa-overview-top"),
    intro = top.locator(".dsa-heading"),
    progress = top.locator(".dsa-progress-panel");
  const introBox = await rectangle(intro),
    progressBox = await rectangle(progress);
  if (width >= 1440)
    expect(progressBox.x).toBeGreaterThanOrEqual(introBox.x + introBox.width);
  else
    expect(progressBox.y).toBeGreaterThanOrEqual(introBox.y + introBox.height);
  await expect(progress).toHaveAttribute(
    "aria-label",
    "SQL catalogue and progress",
  );
  await expect(
    progress.locator(".dsa-progress-total>div:first-child>strong"),
  ).toHaveText(authenticated ? String(data.counts.completed) : "\u2014");
  await expect(
    progress.locator(".dsa-progress-total>div:first-child>span"),
  ).toHaveText(`/ ${data.counts.total}`);
  const difficulty = progress.locator(".dsa-library-difficulty");
  await expect(
    difficulty.locator(":scope>span").first().locator("b"),
  ).toHaveText(String(data.counts.total));
  for (const key of ["easy", "medium", "hard"] as const)
    await expect(difficulty.locator(`.${key}>b`)).toHaveText(
      String(data.counts[key]),
    );
  for (const [label, value] of [
    ["Self-marked", data.counts.selfCompleted],
    ["Verified", data.counts.verified],
    ["Needs review", data.counts.review],
  ] as const) {
    await expect(
      progress
        .locator(".dsa-progress-breakdown>div")
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator("dd"),
    ).toHaveText(authenticated ? String(value) : "\u2014");
  }
  const completion = progress.getByRole("progressbar", {
    name: "Your completion",
    exact: true,
  });
  if (authenticated) {
    await expect(completion).toHaveAttribute(
      "aria-valuenow",
      String(
        data.counts.total
          ? Math.round((data.counts.completed / data.counts.total) * 100)
          : 0,
      ),
    );
    await expect(completion).toHaveAttribute(
      "aria-valuetext",
      `${data.counts.completed} of ${data.counts.total} complete`,
    );
  } else await expect(completion).toHaveCount(0);
  await expect(
    main.getByRole("searchbox", { name: "Search SQL problems", exact: true }),
  ).toBeVisible();
  for (const label of ["Topic", "Difficulty", "Progress", "Problems per page"])
    await expect(
      main.getByRole("combobox", { name: label, exact: true }),
    ).toBeVisible();
  if (width <= 390) {
    for (const label of ["Topic", "Difficulty", "Progress"]) {
      const filter = await rectangle(
        main.getByRole("combobox", { name: label, exact: true }),
      );
      expect(
        filter.width,
        `${label} keeps a readable selected label on mobile`,
      ).toBeGreaterThanOrEqual(125);
      expect(filter.x).toBeGreaterThanOrEqual(0);
      expect(filter.x + filter.width).toBeLessThanOrEqual(width + 1);
    }
  }
  const tableBox = await rectangle(main.locator(".dsa-table-card"));
  const topBox = await rectangle(top);
  expect(tableBox.y).toBeGreaterThan(topBox.y + topBox.height);
  expect(Math.abs(tableBox.x - mainBox.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(tableBox.width - mainBox.width)).toBeLessThanOrEqual(2);
  await expect(rail.locator(".dsa-company-directory")).toHaveCount(0);
  const pack = rail.locator(".sql-pack-card");
  await expect(
    pack.getByRole("heading", { name: "Go beyond the query.", exact: true }),
  ).toBeVisible();
  await expect(
    pack.getByRole("link", { name: "Explore learning packs", exact: true }),
  ).toHaveAttribute("href", "/pricing");
  const collections = rail.getByRole("complementary", {
    name: "SQL collections",
    exact: true,
  });
  await expect(collections.locator(".dsa-tree-heading")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(collections.locator("nav")).toBeHidden();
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
    await rail.scrollIntoViewIfNeeded();
    const box = await rectangle(rail);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    await capture(page, `${name}-resources-${width}-${theme}`);
  }
  await appearance(page, width, theme);
  const progressSelect = await rectangle(
    main.locator(".dsa-problem-table select").first(),
  );
  expect(
    progressSelect.width,
    "Progress controls retain room for their selected label",
  ).toBeGreaterThan(100);
  await horizontalScroll(page, "SQL", width, theme, name);
}

for (const width of [1440, 1920, 390, 320])
  for (const theme of ["light", "dark"] as const)
    test(`SQL ${width} ${theme}: introduction, real catalogue table, resource rail and original Paper typography`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1080 });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.goto("/sql");
      const data = await overview(page.request),
        expected = await problemPage(page);
      expect(expected.total).toBe(data.counts.total);
      await assertRows(page, expected);
      await expect(page.locator(".dsa-progress-panel")).toContainText(
        /Sign in/,
      );
      await layout(page, width, theme, data, "guest");
      for (const checkbox of await page
        .getByRole("checkbox", { name: /^Mark / })
        .all())
        await expect(checkbox).toBeDisabled();
      expect(observations.get(page)?.savedBookmarks).toBe(0);
      expect(observations.get(page)?.savedProgress).toBe(0);
    });

test("SQL URL search, topic/difficulty filters, pagination and company access use genuine data", async ({
  page,
}) => {
  await page.goto("/sql");
  const data = await overview(page.request),
    initial = await problemPage(page);
  const chosen =
    initial.items.find((item) => item.source === "ORIGINAL") ??
    initial.items[0];
  const search = page.getByRole("searchbox", {
    name: "Search SQL problems",
    exact: true,
  });
  await search.fill(chosen.title);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("q"))
    .toBe(chosen.title);
  await assertRows(page, await problemPage(page));
  await page
    .getByRole("combobox", { name: "Topic", exact: true })
    .selectOption(chosen.topic);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("topic"))
    .toBe(chosen.topic);
  await page
    .getByRole("combobox", { name: "Difficulty", exact: true })
    .selectOption(chosen.difficulty);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("difficulty"))
    .toBe(chosen.difficulty);
  await assertRows(page, await problemPage(page));
  await search.fill("quavik-no-real-problem-match-932711");
  await expect(
    page.getByRole("heading", { name: "No matching problems", exact: true }),
  ).toBeVisible();
  await page
    .locator(".dsa-empty")
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(search).toHaveValue("");
  await expect(
    page.getByRole("combobox", { name: "Topic", exact: true }),
  ).toHaveValue("");
  await expect(
    page.getByRole("combobox", { name: "Difficulty", exact: true }),
  ).toHaveValue("");
  await assertRows(page, await problemPage(page));
  if (data.counts.total > initial.size) {
    await page.getByRole("button", { name: "Next page", exact: true }).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("page"))
      .toBe("1");
    await assertRows(page, await problemPage(page));
    await page
      .getByRole("button", { name: "Previous page", exact: true })
      .click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("page"))
      .toBe("0");
    await assertRows(page, await problemPage(page));
  } else
    await expect(
      page.getByRole("button", { name: "Next page", exact: true }),
    ).toBeDisabled();
  await page
    .getByRole("combobox", { name: "Problems per page", exact: true })
    .selectOption("20");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("size"))
    .toBe("20");
  await assertRows(page, await problemPage(page));
  const rail = page.getByRole("complementary", {
    name: "SQL practice resources",
    exact: true,
  });
  const collections = rail.getByRole("complementary", {
    name: "SQL collections",
    exact: true,
  });
  const toggle = collections.locator(".dsa-tree-heading");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const free = data.folders.find(
    (folder) => !folder.locked && !folder.company && folder.problemCount > 0,
  );
  expect(free).toBeTruthy();
  const freeLink = collections.locator(`a[href="/sql/folders/${free!.slug}"]`);
  await expect(freeLink).toContainText(free!.title);
  await freeLink.click();
  const detailResponse = await page.request.get(
    `/api/sql/folders/${free!.slug}`,
  );
  expect(detailResponse.status()).toBe(200);
  const detail = (await detailResponse.json()) as {
    sections: { problems: Problem[] }[];
  };
  const folderItems = detail.sections.flatMap((section) => section.problems);
  expect(folderItems.length).toBe(free!.problemCount);
  await assertRows(page, {
    items: folderItems.slice(0, 10),
    total: folderItems.length,
    page: 0,
    size: 10,
  });
  await expect(
    page.getByRole("heading", { level: 2, name: free!.title, exact: true }),
  ).toBeVisible();
  const locked = data.folders.find((folder) => folder.company && folder.locked);
  expect(locked).toBeTruthy();
  expect(
    (await page.request.get(`/api/sql/folders/${locked!.slug}`)).status(),
  ).toBe(403);
  if ((await toggle.getAttribute("aria-expanded")) !== "true")
    await toggle.click();
  const lockedLink = collections.locator(
    `a[href="/sql/companies/${locked!.slug}"]`,
  );
  await expect(lockedLink).toContainText(locked!.title);
  await lockedLink.click();
  await expect(
    page
      .locator(".dsa-upgrade")
      .getByRole("link", { name: "Explore Max company practice", exact: true }),
  ).toHaveAttribute("href", "/pricing#company-pass");
  await expect(page.locator("[data-problem-id]")).toHaveCount(0);
  await capture(page, "company-access-gate");
});

test("DSA keeps its actual catalogue, font scale and isolated horizontal table scroll", async ({
  page,
}) => {
  for (const width of [1440, 1920, 390, 320])
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 1080 });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.goto("/dsa");
      const data = await overview(page.request, "DSA"),
        expected = await problemPage(page, "DSA");
      expect(expected.total).toBe(data.counts.total);
      await assertRows(page, expected);
      await appearance(page, width, theme);
      await page.evaluate(() => window.scrollTo(0, 0));
      const dsa = page.locator(
        '.lr-dsa.dsa-overview.practice-overview[data-subject="DSA"]',
      );
      const main = await rectangle(dsa.locator(".dsa-main-column"));
      const rail = await rectangle(
        dsa.getByRole("complementary", {
          name: "Company practice",
          exact: true,
        }),
      );
      if (width >= 1440) {
        const intro = await rectangle(
          dsa.locator(".dsa-overview-top .dsa-heading"),
        );
        const progress = await rectangle(
          dsa.locator(".dsa-overview-top .dsa-progress-panel"),
        );
        expect(progress.x).toBeGreaterThanOrEqual(intro.x + intro.width);
        expect(rail.x).toBeGreaterThan(main.x + main.width);
        expect(main.width).toBeGreaterThan(rail.width);
        expect(Math.abs(main.y - rail.y)).toBeLessThanOrEqual(2);
      } else {
        expect(rail.y).toBeGreaterThanOrEqual(main.y + main.height);
        expect(Math.abs(main.width - rail.width)).toBeLessThanOrEqual(2);
      }
      await capture(page, `dsa-top-${width}-${theme}`);
      await horizontalScroll(page, "DSA", width, theme, "dsa");
    }
});

test.describe("isolated SQL layout learner", () => {
  test.skip(
    !isolatedQa(),
    "Bookmarked progress requires disposable4173/8081, never retained data",
  );
  test("self-reported progress and bookmarks persist without becoming verified or leaking to visitors", async ({
    page,
    qaLearner,
    baseURL,
  }) => {
    expect(baseURL).toBe("http://127.0.0.1:4173");
    await page
      .context()
      .addCookies((await qaLearner.api.storageState()).cookies);
    const source = await qaLearner.api.get(
      "/api/sql/problems/sql-quiet-customers",
    );
    expect(source.status()).toBe(200);
    const original = (await source.json()) as Problem;
    await page.goto("/sql?q=" + encodeURIComponent(original.title));
    expect((await (await page.request.get("/api/auth/me")).json()).id).toBe(
      qaLearner.id,
    );
    const problems = await problemPage(page);
    const chosen = problems.items.find(
      (item) => item.contentId === "sql-quiet-customers",
    )!;
    expect(chosen).toBeTruthy();
    const beforeDsa = await overview(qaLearner.api, "DSA");
    const row = page.locator(`[data-problem-id="${chosen.id}"]`);
    await expect(row.getByRole("checkbox")).not.toBeChecked();
    const saveProgress = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/sql/problems/${chosen.id}/progress` &&
        response.request().method() === "POST",
    );
    await row
      .getByRole("checkbox", {
        name: `Mark ${chosen.title} self-completed`,
        exact: true,
      })
      .click();
    expect((await saveProgress).status()).toBe(200);
    await expect(row.getByRole("checkbox")).toBeChecked();
    const saveBookmark = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/sql/problems/${chosen.id}/bookmark` &&
        response.request().method() === "PUT",
    );
    await row
      .getByRole("button", { name: `Bookmark ${chosen.title}`, exact: true })
      .click();
    expect((await saveBookmark).status()).toBe(200);
    await page.reload();
    await expect(row.getByRole("checkbox")).toBeChecked();
    await expect(
      row.getByRole("button", {
        name: `Remove bookmark for ${chosen.title}`,
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(row.locator(".dsa-verified")).toHaveCount(0);
    const saved = await (
      await qaLearner.api.get(`/api/sql/problems/${chosen.id}`)
    ).json();
    expect(saved).toMatchObject({
      status: "SELF_COMPLETED",
      bookmarked: true,
      verified: false,
    });
    const visitor = await (
      await qaLearner.anonymous.get(`/api/sql/problems/${chosen.id}`)
    ).json();
    expect(visitor).toMatchObject({
      status: "NOT_STARTED",
      bookmarked: false,
      verified: false,
    });
    expect(
      (
        await mutate(qaLearner.api, `/sql/problems/${chosen.id}/progress`, {
          status: "VERIFIED",
        })
      ).status(),
    ).toBe(400);
    expect((await overview(qaLearner.api, "DSA")).counts).toEqual(
      beforeDsa.counts,
    );
    await page
      .getByRole("combobox", { name: "Progress", exact: true })
      .selectOption("SELF_COMPLETED");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("status"))
      .toBe("SELF_COMPLETED");
    await page.reload();
    await expect(
      page.getByRole("combobox", { name: "Progress", exact: true }),
    ).toHaveValue("SELF_COMPLETED");
    await assertRows(page, await problemPage(page));
    const savedSqlUrl = page.url();
    await page.goto("/dsa");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "DSA Practice",
        exact: true,
      }),
    ).toBeVisible();
    await assertRows(page, await problemPage(page, "DSA"));
    for (const checkbox of await page
      .getByRole("checkbox", { name: /^Mark / })
      .all())
      await expect(checkbox).not.toBeChecked();
    for (const bookmark of await page.locator(".dsa-bookmark").all())
      await expect(bookmark).toHaveAttribute("aria-pressed", "false");
    expect((await overview(qaLearner.api, "DSA")).counts).toEqual(
      beforeDsa.counts,
    );
    await capture(page, "subject-switch-dsa");
    await page.goto(savedSqlUrl);
    await expect(row.getByRole("checkbox")).toBeChecked();
    await expect(
      row.getByRole("button", {
        name: `Remove bookmark for ${chosen.title}`,
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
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
      await layout(
        page,
        width,
        theme,
        await overview(qaLearner.api),
        "learner",
        true,
      );
    }
    expect(observations.get(page)?.savedBookmarks).toBe(1);
    expect(observations.get(page)?.savedProgress).toBe(1);
  });
});
