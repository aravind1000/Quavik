import {
  expect,
  test as base,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";

type Kind = "DSA" | "SQL" | "LESSON" | "DESIGN" | "INCIDENT";
type Progress = {
  status:
    "NOT_STARTED" | "READ" | "SELF_COMPLETED" | "CHECK_PASSED" | "VERIFIED";
  contentVersion: number | null;
  updatedAt: string | null;
  versionChanged: boolean;
  verified: boolean;
};
type Item = {
  id: string;
  version: number;
  title: string;
  summary: string;
  kind: Kind;
  minutes: number;
  access: "FREE" | "PACK";
  locked: boolean;
  prerequisites: string[];
  progress: Progress;
};
type Section = {
  id: string;
  title: string;
  description: string;
  items: Item[];
};
type Roadmap = { title: string; sections: Section[]; items: Item[] };
type Learner = { api: APIRequestContext; email: string };
type PlannerTask = {
  id: string;
  contentId: string;
  scheduledDate: string;
  status: "PENDING" | "COMPLETED" | "SKIPPED";
  title: string;
};

const password = "PrepHubJourney!2026";
const screenshots = "test-results/screenshots/prep-hub";
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const seed = JSON.parse(
  await readFile(
    new URL("../../content/catalogue.json", import.meta.url),
    "utf8",
  ),
) as {
  items: { id: string; version: number; checks?: { answer: number }[] }[];
};
const lessonCheck = seed.items.find(
  (item) => item.id === "lesson-concurrency",
)!;

const test = base.extend<object, { prepLearner: Learner }>({
  prepLearner: [
    async ({ playwright }, use) => {
      expect(process.env.QUAVIK_PREP_QA).toBe("true");
      expect(
        process.env.UI_BASE_URL,
        "Only the explicitly isolated preview may receive writes",
      ).toBe("http://127.0.0.1:4173");
      const apiUrl = process.env.QA_API_URL ?? "http://127.0.0.1:8081";
      expect(apiUrl).toBe("http://127.0.0.1:8081");
      const api = await playwright.request.newContext({ baseURL: apiUrl });
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      try {
        for (const transport of [api, ui]) {
          const response = await transport.get("/api/config");
          expect(response.status()).toBe(200);
          expect((await response.json()).development).toBe(true);
        }
        const suffix = `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
        const email = `prep-hub-qa-${suffix}@example.test`;
        const registration = await mutate(api, "/auth/register", "POST", {
          email,
          displayName: "Synthetic Prep Hub Learner",
          password,
          timezone: "UTC",
        });
        expect(registration.status()).toBe(200);
        const token = (await registration.json()).developmentVerificationToken;
        expect(typeof token).toBe("string");
        expect(
          (await mutate(api, "/auth/verify", "POST", { token })).status(),
        ).toBe(200);
        expect(
          (
            await mutate(api, "/auth/login", "POST", { email, password })
          ).status(),
        ).toBe(200);
        await use({ api, email });
      } finally {
        await api.dispose();
        await ui.dispose();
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

async function mutate(
  api: APIRequestContext,
  path: string,
  method: string,
  data: unknown,
): Promise<APIResponse> {
  const response = await api.get("/api/auth/csrf");
  expect(response.status()).toBe(200);
  const csrf = await response.json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}

async function roadmap(api: APIRequestContext): Promise<Roadmap> {
  const response = await api.get("/api/roadmap");
  expect(response.status()).toBe(200);
  const value = (await response.json()) as Roadmap;
  expect(value.sections.length).toBeGreaterThan(0);
  return value;
}

function path(item: Pick<Item, "id" | "kind">) {
  return `${item.kind === "INCIDENT" ? "/labs" : "/content"}/${item.id}`;
}

function recorded(item: Item) {
  return (
    item.progress.verified ||
    (!item.progress.versionChanged &&
      ["SELF_COMPLETED", "CHECK_PASSED"].includes(item.progress.status))
  );
}

async function authenticate(page: Page, learner: Learner, throughForm = false) {
  expect(process.env.UI_BASE_URL).toBe("http://127.0.0.1:4173");
  if (throughForm) {
    await page.goto("/login");
    await page.getByLabel("Email address", { exact: true }).fill(learner.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  } else {
    // These are genuine server-session cookies from the disposable API, not mocked responses.
    await page.context().addCookies((await learner.api.storageState()).cookies);
    await page.goto("/prep");
  }
  const response = await page.request.get("/api/auth/me");
  expect(response.status()).toBe(200);
  expect((await response.json()).email).toBe(learner.email);
  await page.goto("/prep");
}

async function capture(page: Page, name: string) {
  await mkdir(screenshots, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `${screenshots}/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

async function bounded(page: Page) {
  const layout = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scrollWidth: Math.max(
      document.documentElement.scrollWidth,
      document.body.scrollWidth,
    ),
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width + 1);
}

const observations = new WeakMap<
  Page,
  { errors: string[]; mutations: string[] }
>();
test.beforeEach(async ({ page }) => {
  const observed = { errors: [] as string[], mutations: [] as string[] };
  observations.set(page, observed);
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["font", "image", "stylesheet", "script"].includes(
        response.request().resourceType(),
      )
    )
      observed.errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
});
test.afterEach(async ({ page }) => {
  expect(observations.get(page)?.errors).toEqual([]);
  expect(observations.get(page)?.mutations).toEqual([]);
});

test.describe("visitor Prep Hub", () => {
  test.beforeEach(async ({ page }) => {
    // Read-only journeys can safely browse the retained local application as well.
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      if (readMethods.has(request.method())) return route.continue();
      observations
        .get(page)!
        .mutations.push(
          `${request.method()} ${new URL(request.url()).pathname}`,
        );
      return route.abort("blockedbyclient");
    });
  });

  test("category tabs preserve URLs, browser history and keyboard selection", async ({
    page,
  }) => {
    const data = await roadmap(page.request);
    await page.goto("/prep?area=DSA");
    await expect(
      page.getByRole("heading", { name: "Prep Hub", exact: true }),
    ).toBeVisible();
    const tabs = page.getByRole("tablist");
    const dsa = tabs.getByRole("tab", { name: "DSA", exact: true });
    await expect(dsa).toHaveAttribute("aria-selected", "true");
    await expect(tabs.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
    await dsa.focus();
    await page.keyboard.press("ArrowRight");
    const active = tabs.locator('[role="tab"][aria-selected="true"]');
    await expect(active).toBeFocused();
    await expect(active).not.toHaveText("DSA");
    await page.keyboard.press("Home");
    await expect(dsa).toBeFocused();
    await expect(dsa).toHaveAttribute("aria-selected", "true");
    await capture(page, "main-dsa-desktop");
    await tabs.getByRole("tab", { name: "SQL", exact: true }).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("area"))
      .toBe("SQL");
    await expect(page.locator(".lr-prep-module")).toHaveCount(
      Math.min(
        6,
        data.sections.filter((section) =>
          section.items.some((item) => item.kind === "SQL"),
        ).length,
      ),
    );
    await capture(page, "main-sql-desktop");
    await expect(
      tabs.getByRole("tab", { name: "Java & backend", exact: true }),
    ).toHaveCount(0);
    await tabs
      .getByRole("tab", { name: "Low-level design", exact: true })
      .click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("area"))
      .toBe("DESIGN");
    await page.goBack();
    await expect(
      tabs.getByRole("tab", { name: "SQL", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page.reload();
    await expect(
      tabs.getByRole("tab", { name: "SQL", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await page.goto("/prep-hub?area=SQL&q=database#catalogue");
    await expect.poll(() => new URL(page.url()).pathname).toBe("/prep");
    expect(new URL(page.url()).searchParams.get("area")).toBe("SQL");
    expect(new URL(page.url()).searchParams.get("q")).toBe("database");
    expect(new URL(page.url()).hash).toBe("#catalogue");
  });

  test("search clears cleanly, empty results recover and Explore opens real published activities", async ({
    page,
  }) => {
    const data = await roadmap(page.request);
    const section = data.sections.find((candidate) =>
      candidate.items.some((item) => item.access === "FREE"),
    )!;
    await page.goto("/prep?area=ALL");
    const search = page.getByRole("searchbox", {
      name: "Search roadmap modules",
      exact: true,
    });
    await search.fill(section.title);
    await expect
      .poll(() => new URL(page.url()).searchParams.get("q"))
      .toBe(section.title);
    await expect(
      page.getByRole("link", { name: `Explore ${section.title}`, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(search).toHaveValue("");
    await search.fill("no-synthetic-module-can-match-" + Date.now());
    await expect(page.locator(".lr-prep-module")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: /no.*modules|no.*matches/i }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(search).toHaveValue("");
    await page.goto("/prep?area=ALL&page=999");
    const lastPage = Math.max(
      0,
      Math.ceil(
        data.sections.filter((candidate) => candidate.items.length).length / 6,
      ) - 1,
    );
    await expect
      .poll(() => new URL(page.url()).searchParams.get("page") ?? "0")
      .toBe(String(lastPage));
    await expect(page.locator(".lr-prep-module").first()).toBeVisible();
    await page.goto("/prep?area=ALL");
    const explore = page.getByRole("link", {
      name: `Explore ${section.title}`,
      exact: true,
    });
    await expect(explore).toHaveAttribute(
      "href",
      `/prep/${section.id}?area=ALL`,
    );
    const card = page.getByRole("article", {
      name: section.title,
      exact: true,
    });
    await expect(card.locator(".lr-prep-module-meta")).toContainText(
      `${section.items.length} activities`,
    );
    await explore.click();
    await expect(
      page.getByRole("heading", { name: section.title, exact: true, level: 1 }),
    ).toBeVisible();
    const activities = page.getByRole("list", {
      name: "Ordered activities",
      exact: true,
    });
    const item = section.items.find(
      (candidate) => candidate.access === "FREE",
    )!;
    const link = activities
      .locator(`li[data-content-id="${item.id}"]`)
      .getByRole("link", { name: item.title, exact: true });
    await expect(link).toHaveAttribute("href", path(item));
    await capture(page, "module-detail-desktop");
    await link.click();
    await expect.poll(() => new URL(page.url()).pathname).toBe(path(item));
    await expect(
      page.getByRole("heading", { name: item.title, exact: true, level: 1 }),
    ).toBeVisible();
  });

  test("the full roadmap retains authored order and prerequisites remain recommendations", async ({
    page,
  }) => {
    const data = await roadmap(page.request);
    await page.goto("/prep?area=DSA");
    await page.getByRole("link", { name: "Full roadmap", exact: true }).click();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("area"))
      .toBe("ALL");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("view"))
      .toBe("roadmap");
    await expect(page.locator(".roadmap-section h2")).toHaveText(
      data.sections
        .filter((section) => section.items.length)
        .map((section) => section.title),
    );
    await capture(page, "full-roadmap-desktop");
    await expect(
      page.getByRole("link", { name: "Module cards", exact: true }),
    ).toBeVisible();
    const section = data.sections.find((candidate) =>
      candidate.items.some(
        (item) => item.access === "FREE" && item.prerequisites.length,
      ),
    )!;
    await page.goto(`/prep/${section.id}?area=ALL`);
    const activities = page.getByRole("list", {
      name: "Ordered activities",
      exact: true,
    });
    await expect(activities.locator("li[data-content-id]")).toHaveCount(
      section.items.length,
    );
    expect(
      await activities
        .locator("li[data-content-id]")
        .evaluateAll((rows) =>
          rows.map((row) => row.getAttribute("data-content-id")),
        ),
    ).toEqual(section.items.map((item) => item.id));
    const item = section.items.find(
      (candidate) =>
        candidate.access === "FREE" && candidate.prerequisites.length,
    )!;
    const row = activities.locator(`[data-content-id="${item.id}"]`);
    const prerequisite = data.items.find(
      (candidate) => candidate.id === item.prerequisites[0],
    );
    const prerequisiteId = item.prerequisites[0];
    await expect(row.locator(".lr-prep-prerequisites")).toContainText(
      "Recommended first",
    );
    if (prerequisite) {
      await expect(
        row.locator(".lr-prep-prerequisites").getByRole("link", {
          name: prerequisite.title,
          exact: true,
        }),
      ).toHaveAttribute("href", path(prerequisite));
    } else {
      await expect(row.locator(".lr-prep-missing-prerequisite")).toContainText(
        prerequisiteId + " · unavailable in this roadmap",
      );
      await expect(
        row.locator(
          `.lr-prep-prerequisites a[href="/content/${prerequisiteId}"]`,
        ),
      ).toHaveCount(0);
    }
    const direct = row.getByRole("link", { name: item.title, exact: true });
    await expect(direct).toHaveAttribute("href", path(item));
    await direct.click();
    await expect(
      page.getByRole("heading", { name: item.title, exact: true, level: 1 }),
    ).toBeVisible();
  });

  test("light and dark layouts preserve essential controls at narrow, mobile, tablet and desktop widths", async ({
    page,
  }) => {
    await page.goto("/prep?area=DSA");
    for (const viewport of [
      { name: "narrow", width: 320, height: 812 },
      { name: "mobile", width: 390, height: 844 },
      { name: "tablet", width: 768, height: 1024 },
      { name: "desktop", width: 1440, height: 1000 },
    ])
      for (const theme of ["light", "dark"]) {
        await page.setViewportSize(viewport);
        await page.evaluate(
          (value) => localStorage.setItem("learning-theme", value),
          theme,
        );
        await page.reload();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(
          page.getByRole("searchbox", {
            name: "Search roadmap modules",
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          page.getByRole("tab", { name: "DSA", exact: true }),
        ).toBeVisible();
        await expect(
          page.locator(".lr-prep-module").first().getByRole("link"),
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Sign in to plan", exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Sign in to plan", exact: true }),
        ).toHaveAttribute("href", "/login");
        await bounded(page);
        await capture(page, `${viewport.name}-${theme}`);
      }
  });
});

test.describe("isolated learner Prep Hub", () => {
  test.skip(
    process.env.QUAVIK_PREP_QA !== "true",
    "Progress/planner fixtures require explicit disposable QA opt-in (4173/8081).",
  );

  test("reading remains distinct from persisted self-marked completion", async ({
    page,
    prepLearner,
  }) => {
    const initial = await roadmap(prepLearner.api);
    const section = initial.sections.find((candidate) =>
      candidate.items.some((item) => item.id === "sql-quiet-customers"),
    )!;
    const item = section.items.find(
      (candidate) => candidate.id === "sql-quiet-customers",
    )!;
    expect(item.progress).toMatchObject({
      status: "NOT_STARTED",
      contentVersion: null,
      versionChanged: false,
      verified: false,
    });
    expect(
      (
        await mutate(prepLearner.api, `/progress/${item.id}`, "POST", {
          status: "READ",
        })
      ).status(),
    ).toBe(200);
    await authenticate(page, prepLearner, true);
    await page.goto("/prep?area=SQL");
    const module = page.getByRole("article", {
      name: section.title,
      exact: true,
    });
    const lessonCount = section.items.filter(
      (candidate) => candidate.kind === "SQL",
    ).length;
    await expect(module.locator(".lr-prep-module-progress")).toContainText(
      `0 / ${lessonCount} recorded completions`,
    );
    await page.goto(`/prep/${section.id}?area=SQL`);
    const row = page
      .getByRole("list", { name: "Ordered activities", exact: true })
      .locator(`[data-content-id="${item.id}"]`);
    await expect(row.getByText("Read", { exact: true })).toBeVisible();
    let persisted = (await roadmap(prepLearner.api)).items.find(
      (candidate) => candidate.id === item.id,
    )!;
    expect(recorded(persisted)).toBe(false);
    expect(persisted.progress).toMatchObject({
      contentVersion: item.version,
      versionChanged: false,
      verified: false,
    });
    expect(
      (
        await mutate(prepLearner.api, `/progress/${item.id}`, "POST", {
          status: "SELF_COMPLETED",
        })
      ).status(),
    ).toBe(200);
    await page.reload();
    await expect(row.getByText("Self-marked", { exact: true })).toBeVisible();
    persisted = (await roadmap(prepLearner.api)).items.find(
      (candidate) => candidate.id === item.id,
    )!;
    expect(recorded(persisted)).toBe(true);
    expect(persisted.progress).toMatchObject({
      status: "SELF_COMPLETED",
      contentVersion: item.version,
      versionChanged: false,
      verified: false,
    });
    expect(Number.isNaN(Date.parse(persisted.progress.updatedAt!))).toBe(false);
    await page.goto("/prep?area=SQL");
    await expect(module.locator(".lr-prep-module-progress")).toContainText(
      `1 / ${lessonCount} recorded completions`,
    );
    await expect(module.locator(".lr-prep-module-progress")).toContainText(
      "0 verified",
    );
    await page.goto(`/prep/${section.id}?area=SQL`);
    await expect(row.getByText("Self-marked", { exact: true })).toBeVisible();
    await expect(row.getByText("Verified", { exact: true })).toHaveCount(0);
  });

  test("server-graded checks and current content versions never masquerade as verified coding", async ({
    page,
    prepLearner,
  }) => {
    expect(lessonCheck.checks?.length).toBeGreaterThan(0);
    const response = await prepLearner.api.get(
      `/api/content/${lessonCheck.id}`,
    );
    expect(response.status()).toBe(200);
    const lesson = (await response.json()) as {
      title: string;
      version: number;
      checks: { options: string[]; answer?: number }[];
    };
    expect(lesson.version).toBe(lessonCheck.version);
    for (const question of lesson.checks)
      expect(question).not.toHaveProperty("answer");
    const forged = await mutate(
      prepLearner.api,
      `/progress/${lessonCheck.id}`,
      "POST",
      { status: "VERIFIED", contentVersion: 999 },
    );
    expect(forged.status()).toBe(400);
    const answers = lessonCheck.checks!.map((question) => question.answer);
    const wrong = await mutate(
      prepLearner.api,
      `/content/${lessonCheck.id}/check`,
      "POST",
      {
        answers: answers.map(
          (answer, index) => (answer + 1) % lesson.checks[index].options.length,
        ),
      },
    );
    expect(wrong.status()).toBe(200);
    expect((await wrong.json()).passed).toBe(false);
    let data = await roadmap(prepLearner.api);
    expect(data.items.some((item) => item.id === lessonCheck.id)).toBe(false);
    const before = await prepLearner.api.get(`/api/content/${lessonCheck.id}`);
    expect((await before.json()).progress).toBeNull();
    const correct = await mutate(
      prepLearner.api,
      `/content/${lessonCheck.id}/check`,
      "POST",
      { answers },
    );
    expect(correct.status()).toBe(200);
    expect(await correct.json()).toMatchObject({
      passed: true,
      provenance: "KNOWLEDGE_CHECK",
    });
    data = await roadmap(prepLearner.api);
    const retained = await prepLearner.api.get(
      `/api/content/${lessonCheck.id}`,
    );
    expect((await retained.json()).progress).toMatchObject({
      status: "CHECK_PASSED",
      contentVersion: lesson.version,
    });
    expect(data.items.some((item) => item.id === lessonCheck.id)).toBe(false);
    // Historical-version transitions are covered by the backend integration test.
    // The browser consumes the actual version flag, never manufactures stale completion evidence.
    for (const current of data.items) {
      expect(current.progress).toMatchObject({
        status: expect.any(String),
        versionChanged: expect.any(Boolean),
        verified: expect.any(Boolean),
      });
      expect(
        current.progress.contentVersion === null ||
          Number.isInteger(current.progress.contentVersion),
      ).toBe(true);
      if (current.progress.versionChanged)
        expect(current.progress.contentVersion).not.toBe(current.version);
      if (!current.progress.verified && current.progress.versionChanged)
        expect(recorded(current)).toBe(false);
    }
    await authenticate(page, prepLearner);
    await page.goto(`/content/${lessonCheck.id}`);
    await expect(
      page.getByRole("heading", { level: 1, name: lesson.title }),
    ).toBeVisible();
    await page.goto("/prep");
    await expect(
      page.getByRole("tab", { name: "Java & backend", exact: true }),
    ).toHaveCount(0);
    const attempts = await prepLearner.api.get(
      `/api/attempts?contentId=${lessonCheck.id}`,
    );
    expect(attempts.status()).toBe(200);
    expect(await attempts.json()).toEqual([]);
  });

  test("the daily planner displays real saved task links and respects completion", async ({
    page,
    prepLearner,
  }) => {
    const dashboard = await prepLearner.api.get("/api/dashboard");
    expect(dashboard.status()).toBe(200);
    const today = (await dashboard.json()).today;
    const generated = await mutate(
      prepLearner.api,
      "/planner/generate",
      "POST",
      {
        days: [1, 2, 3, 4, 5, 6, 7],
        minutesPerDay: 480,
        targetDate: today,
        goals: ["dsa-window-sum", "sql-quiet-customers"],
      },
    );
    expect(generated.status()).toBe(200);
    const plan = (await generated.json()) as {
      tasks: PlannerTask[];
      shortfallMinutes: number;
    };
    expect(plan.shortfallMinutes).toBe(0);
    const task = plan.tasks.find(
      (candidate) => candidate.contentId === "dsa-window-sum",
    )!;
    expect(task).toMatchObject({ status: "PENDING", scheduledDate: today });
    await authenticate(page, prepLearner);
    const planner = page
      .getByRole("complementary")
      .filter({ has: page.getByRole("heading", { name: /^Daily planner$/i }) });
    const activity = planner.getByRole("link", {
      name: task.title,
      exact: true,
    });
    await expect(activity).toBeVisible();
    await expect(activity).toHaveAttribute("href", "/content/dsa-window-sum");
    await capture(page, "authenticated-daily-planner");
    const completed = await mutate(
      prepLearner.api,
      `/planner/${task.id}`,
      "PATCH",
      { status: "COMPLETED" },
    );
    expect(completed.status()).toBe(200);
    expect(await completed.json()).toMatchObject({
      id: task.id,
      status: "COMPLETED",
    });
    await page.reload();
    await expect(
      planner.getByRole("link", { name: task.title, exact: true }),
    ).toHaveCount(0);
    const retained = await prepLearner.api.get("/api/planner");
    expect(retained.status()).toBe(200);
    expect(
      (await retained.json()).tasks.find(
        (candidate: PlannerTask) => candidate.id === task.id,
      ),
    ).toMatchObject({ status: "COMPLETED" });
    const refreshed = await (
      await prepLearner.api.get("/api/dashboard")
    ).json();
    await expect(
      planner.getByRole("link", {
        name: refreshed.todayTasks.length
          ? "Open your plan"
          : "Build your plan",
        exact: true,
      }),
    ).toHaveAttribute("href", "/planner");
  });
});
