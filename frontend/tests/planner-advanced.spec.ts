import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import type { AptitudeCatalogue, AptitudeSet } from "../src/aptitude-types";
import type {
  PlannerPreview,
  PlannerRebalancePreview,
  PlannerSnapshot,
  PlannerTask,
} from "../src/planner-types";
import { addCalendarDays } from "../src/time";

const isolatedQa = () =>
  process.env.QUAVIK_PLANNER_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const directory = "test-results/planner-advanced";
const privateNote = "PRIVATE-PLANNER-NOTE-never-in-calendar";
type Theme = "light" | "dark";
type Account = { api: APIRequestContext; id: string; email: string };
type Fixtures = {
  owner: Account;
  other: Account;
  today: string;
  aptitude: AptitudeSet;
  contentId: string;
  todayTask: PlannerTask;
  backlog: PlannerTask;
  overdue: PlannerTask;
  completed: PlannerTask;
  reserved: PlannerTask;
  otherTask: PlannerTask;
};
type Access = { writes: boolean; unexpected: string[]; errors: string[] };

const test = base.extend<{ access: Access }, { fixtures: Fixtures }>({
  access: [
    async ({ page, request }, use) => {
      expect(isolatedQa(), "Only opt-in disposable Planner QA may write").toBe(
        true,
      );
      const config = await request.get("/api/config");
      expect(config.status()).toBe(200);
      expect(await config.json()).toMatchObject({
        name: "Quavik",
        development: true,
      });
      const access: Access = { writes: false, unexpected: [], errors: [] };
      page.on("pageerror", (error) => access.errors.push(error.message));
      page.on("response", (response) => {
        if (
          response.status() >= 400 &&
          ["image", "font", "script", "stylesheet"].includes(
            response.request().resourceType(),
          )
        )
          access.errors.push(`Asset ${response.status()}: ${response.url()}`);
      });
      await page.route("**/*", (route) => {
        const request = route.request();
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
          return route.continue();
        const url = new URL(request.url());
        if (
          access.writes &&
          isolatedQa() &&
          url.origin === "http://127.0.0.1:4173" &&
          /^\/api\/planner\//.test(url.pathname) &&
          ["POST", "PUT", "PATCH", "DELETE"].includes(request.method())
        )
          return route.continue();
        access.unexpected.push(`${request.method()} ${url.pathname}`);
        return route.abort("blockedbyclient");
      });
      await use(access);
      expect(
        access.unexpected,
        "No writes outside owned QA Planner data",
      ).toEqual([]);
      expect(access.errors, "Unfiltered application and asset errors").toEqual(
        [],
      );
    },
    { auto: true },
  ],
  fixtures: [
    async ({ playwright }, use) => {
      expect(isolatedQa()).toBe(true);
      const contexts: APIRequestContext[] = [];
      const accounts: Account[] = [];
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      contexts.push(ui);
      try {
        for (const label of ["owner", "other"]) {
          const api = await playwright.request.newContext({
            baseURL: "http://127.0.0.1:8081",
          });
          contexts.push(api);
          for (const context of [api, ui]) {
            const config = await context.get("/api/config");
            expect(config.status()).toBe(200);
            expect(await config.json()).toMatchObject({
              name: "Quavik",
              development: true,
            });
          }
          const email = `planner-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
          const password = "PlannerWorkflow!2026";
          const registration = await mutate(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic Planner ${label}`,
            timezone: "America/Los_Angeles",
          });
          expect(registration.status()).toBe(200);
          const token = (await registration.json())
            .developmentVerificationToken;
          expect(typeof token).toBe("string");
          expect((await mutate(api, "/auth/verify", { token })).status()).toBe(
            200,
          );
          expect(
            (await mutate(api, "/auth/login", { email, password })).status(),
          ).toBe(200);
          const identity = await api.get("/api/auth/me");
          expect(identity.status()).toBe(200);
          const id = (await identity.json()).id as string;
          expect(typeof id).toBe("string");
          accounts.push({ api, id, email });
        }
        const [owner, other] = accounts;
        const initial = await snapshot(owner.api);
        expect(initial.timezone).toBe("America/Los_Angeles");
        expect(initial.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        const catalogueResponse = await owner.api.get(
          "/api/aptitude/catalogue",
        );
        expect(catalogueResponse.status()).toBe(200);
        const catalogue = (await catalogueResponse.json()) as AptitudeCatalogue;
        const aptitude = catalogue.tracks
          .flatMap((track) => track.topics.flatMap((topic) => topic.sets))
          .find((set) => set.mode === "PRACTICE");
        expect(aptitude).toBeTruthy();
        const contentId = "dsa-window-sum";
        const preferences = await mutate(
          owner.api,
          "/planner/preferences",
          generationBody(initial, contentId, aptitude!.id),
          "PUT",
        );
        expect(preferences.status()).toBe(200);
        const today = initial.today;
        const todayTask = await createTask(owner.api, {
          title: "QA planner today",
          minutes: 20,
          scheduledDate: today,
          priority: "HIGH",
          notes: privateNote,
        });
        const backlog = await createTask(owner.api, {
          title: "QA planner backlog",
          minutes: 15,
          scheduledDate: null,
          notes: privateNote + "-backlog",
        });
        const overdue = await createTask(owner.api, {
          title: "QA planner overdue",
          minutes: 25,
          scheduledDate: addCalendarDays(today, -1),
          priority: "HIGH",
          notes: privateNote + "-overdue",
        });
        const done = await createTask(owner.api, {
          title: "QA planner earlier success",
          minutes: 10,
          scheduledDate: today,
          notes: privateNote + "-completed",
        });
        const completedResponse = await mutate(
          owner.api,
          "/planner/" + done.id,
          { status: "COMPLETED", expectedVersion: done.editVersion },
          "PATCH",
        );
        expect(completedResponse.status()).toBe(200);
        const completed = (await completedResponse.json()) as PlannerTask;
        expect(completed.completedAt).toBeTruthy();
        const reserved = await createTask(owner.api, {
          title: "QA planner manual reservation",
          minutes: 15,
          scheduledDate: addCalendarDays(today, 2),
          priority: "LOW",
          notes: privateNote + "-manual",
        });
        const otherTask = await createTask(other.api, {
          title: "Other owner's private planner task",
          minutes: 12,
          scheduledDate: null,
          notes: "OTHER-OWNER-PRIVATE-NOTE",
        });
        await use({
          owner,
          other,
          today,
          aptitude: aptitude!,
          contentId,
          todayTask,
          backlog,
          overdue,
          completed,
          reserved,
          otherTask,
        });
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    },
    { scope: "worker" },
  ],
});

test.skip(!isolatedQa(), "Requires explicit disposable Planner QA opt-in");
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});

async function mutate(
  api: APIRequestContext,
  path: string,
  data: unknown = {},
  method = "POST",
) {
  expect(isolatedQa(), "Never mutate retained learning data").toBe(true);
  const csrfResponse = await api.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function snapshot(api: APIRequestContext): Promise<PlannerSnapshot> {
  const response = await api.get("/api/planner");
  expect(response.status()).toBe(200);
  const value = (await response.json()) as PlannerSnapshot;
  expect(Array.isArray(value.tasks)).toBe(true);
  expect(Number.isInteger(value.preferencesVersion)).toBe(true);
  return value;
}
async function createTask(
  api: APIRequestContext,
  body: Record<string, unknown>,
): Promise<PlannerTask> {
  const before = new Set((await snapshot(api)).tasks.map((task) => task.id));
  const response = await mutate(api, "/planner/tasks", body);
  expect(response.status()).toBe(200);
  const result = (await response.json()) as PlannerSnapshot;
  const added = result.tasks.filter((task) => !before.has(task.id));
  expect(added).toHaveLength(1);
  return added[0];
}
function generationBody(
  value: PlannerSnapshot,
  contentId: string,
  aptitudeId: string,
) {
  return {
    days: [1, 2, 3, 4, 5, 6, 7],
    minutesPerDay: 60,
    targetDate: addCalendarDays(value.today, 21),
    goals: [contentId],
    aptitudeGoals: [aptitudeId],
    weeklyAvailability: Array.from({ length: 7 }, (_, index) => ({
      day: index + 1,
      minutes: 60,
    })),
    expectedPreferencesVersion: value.preferencesVersion,
  };
}
function rows(value: PlannerSnapshot) {
  return [...value.tasks].sort((a, b) => a.id.localeCompare(b.id));
}
function taskRow(page: Page, id: string): Locator {
  return page.locator(`article[data-task-id="${id}"]`);
}
async function enter(
  page: Page,
  fixtures: Fixtures,
  theme: Theme = "light",
  path = "/planner?view=agenda",
) {
  await page
    .context()
    .addCookies((await fixtures.owner.api.storageState()).cookies);
  await page.addInitScript(
    (value) => localStorage.setItem("learning-theme", value),
    theme,
  );
  const identity = await page.request.get("/api/auth/me");
  expect(identity.status()).toBe(200);
  expect((await identity.json()).id).toBe(fixtures.owner.id);
  await page.goto(path);
  await expect(page.locator(".study-planner")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add task", exact: true }),
  ).toBeEnabled();
}
async function uiWrite(
  page: Page,
  action: () => Promise<unknown>,
  path: string,
  method = "POST",
  expectedStatus = 200,
): Promise<Response> {
  const pending = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api" + path &&
      response.request().method() === method,
  );
  await action();
  const response = await pending;
  expect(response.status()).toBe(expectedStatus);
  return response;
}
async function capture(page: Page, name: string) {
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${directory}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    "The page fits the viewport; the weekly schedule may scroll inside its region",
  ).toBe(true);
}
async function centeredDialog(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  await expect
    .poll(
      async () => {
        const box = await dialog.boundingBox();
        if (!box || !viewport) return Number.POSITIVE_INFINITY;
        return Math.max(
          Math.abs(box.x + box.width / 2 - viewport.width / 2),
          Math.abs(box.y + box.height / 2 - viewport.height / 2),
        );
      },
      { message: "The native dialog is centered horizontally and vertically" },
    )
    .toBeLessThanOrEqual(2);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(12);
  expect(box.y).toBeGreaterThanOrEqual(12);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport!.width - 12);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport!.height - 12);
}
async function openPreferences(page: Page) {
  const toggle = page.getByRole("button", {
    name: /^(Hide preferences|Plan preferences)$/,
  });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", /^(true|false)$/);
  if ((await toggle.getAttribute("aria-expanded")) === "false")
    await toggle.click();
  const panel = page.getByRole("complementary", { name: "Plan preferences" });
  await expect(panel).toBeVisible();
  return panel;
}

for (const width of [1920, 1440, 390, 320])
  for (const theme of ["light", "dark"] as const)
    test(`${width} ${theme}: real agenda, week and backlog remain reachable`, async ({
      page,
      fixtures,
    }) => {
      await page.setViewportSize({ width, height: 1080 });
      const before = await snapshot(fixtures.owner.api);
      await enter(page, fixtures, theme);
      await expect(
        page.getByRole("heading", { name: "Make room for progress." }),
      ).toBeVisible();
      await expect(taskRow(page, fixtures.todayTask.id)).toBeVisible();
      await expect(taskRow(page, fixtures.completed.id)).toContainText(
        "Completed · self-reported",
      );
      const metrics = page.getByLabel("Your planner metrics");
      await expect(
        metrics
          .locator(".pl-metric")
          .filter({ hasText: "Pending tasks" })
          .locator("strong"),
      ).toHaveText(
        String(before.tasks.filter((task) => task.status === "PENDING").length),
      );
      await expect(
        page.getByText("Task completion is self-reported.", { exact: false }),
      ).toBeVisible();
      await noOverflow(page);
      await capture(page, `agenda-${width}-${theme}`);
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Week", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        page.getByRole("region", { name: "Weekly study schedule" }),
      ).toBeVisible();
      await expect(taskRow(page, fixtures.todayTask.id)).toBeAttached();
      await page.getByRole("region", { name: "Weekly study schedule" }).focus();
      await page.keyboard.press("ArrowRight");
      await noOverflow(page);
      await capture(page, `week-${width}-${theme}`);
      await page.getByRole("button", { name: "Backlog", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Backlog", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(taskRow(page, fixtures.backlog.id)).toBeVisible();
      await expect(taskRow(page, fixtures.todayTask.id)).toHaveCount(0);
      await noOverflow(page);
      await capture(page, `backlog-${width}-${theme}`);
      const appearance = await page
        .locator(".study-planner")
        .evaluate((element) => ({
          family: getComputedStyle(element).fontFamily,
          bg: getComputedStyle(document.documentElement)
            .getPropertyValue("--bg")
            .trim(),
        }));
      expect(appearance.family).toContain("Instrument Sans");
      expect(appearance.bg.toLowerCase()).toBe(
        theme === "light" ? "#f6f1e7" : "#12110f",
      );
      await page.getByRole("button", { name: "Add task", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Add a study task" });
      await centeredDialog(page, dialog);
      await capture(page, `dialog-${width}-${theme}`);
      await dialog
        .getByRole("button", { name: "Close dialog", exact: true })
        .click();
      await expect(dialog).toBeHidden();
      expect(
        rows(await snapshot(fixtures.owner.api)),
        "Changing views is read-only",
      ).toEqual(rows(before));
    });

test("custom tasks preserve edits, notes and real complete/skip/reopen/backlog bulk transitions", async ({
  page,
  fixtures,
  access,
}) => {
  access.writes = true;
  await enter(page, fixtures);
  const title = "QA task lifecycle " + Date.now();
  await page.getByRole("button", { name: "Add task", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add a study task" });
  await dialog.getByLabel("Task title", { exact: true }).fill(title);
  await dialog.getByLabel("Task minutes", { exact: true }).fill("35");
  await dialog.getByLabel("Task date", { exact: true }).fill(fixtures.today);
  await dialog.getByLabel("Priority", { exact: true }).selectOption("HIGH");
  await dialog
    .getByLabel("Private task notes", { exact: true })
    .fill(privateNote + "-lifecycle");
  const created = (await (
    await uiWrite(
      page,
      () =>
        dialog.getByRole("button", { name: "Save task", exact: true }).click(),
      "/planner/tasks",
    )
  ).json()) as PlannerSnapshot;
  const task = created.tasks.find((value) => value.title === title)!;
  expect(task).toMatchObject({
    title,
    minutes: 35,
    priority: "HIGH",
    manual: true,
    status: "PENDING",
  });
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(taskRow(page, task.id)).toContainText(
    privateNote + "-lifecycle",
  );
  await taskRow(page, task.id)
    .getByRole("button", { name: "Edit " + title, exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "Edit study task" });
  await editor.getByLabel("Task minutes", { exact: true }).fill("40");
  await editor.getByLabel("Priority", { exact: true }).selectOption("LOW");
  await editor
    .getByLabel("Private task notes", { exact: true })
    .fill(privateNote + "-edited");
  await editor
    .getByRole("button", { name: "Move to backlog", exact: true })
    .click();
  await uiWrite(
    page,
    () =>
      editor.getByRole("button", { name: "Save task", exact: true }).click(),
    "/planner/" + task.id,
    "PATCH",
  );
  await expect(editor).toBeHidden();
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await expect(taskRow(page, task.id)).toContainText(privateNote + "-edited");
  await expect(taskRow(page, task.id)).toContainText("40 min");
  for (const [action, status] of [
    ["COMPLETE", "COMPLETED"],
    ["SKIP", "SKIPPED"],
    ["REOPEN", "PENDING"],
  ] as const) {
    await taskRow(page, task.id)
      .getByRole("checkbox", { name: "Select " + title, exact: true })
      .click();
    await page.getByLabel("Bulk action", { exact: true }).selectOption(action);
    await uiWrite(
      page,
      () =>
        page
          .getByRole("button", { name: "Apply bulk action", exact: true })
          .click(),
      "/planner/bulk",
    );
    await expect
      .poll(
        async () =>
          (await snapshot(fixtures.owner.api)).tasks.find(
            (value) => value.id === task.id,
          )?.status,
      )
      .toBe(status);
    await expect(taskRow(page, task.id)).toContainText(
      status === "COMPLETED"
        ? "Completed · self-reported"
        : status === "SKIPPED"
          ? "Skipped"
          : "Pending",
    );
  }
  await taskRow(page, task.id)
    .getByRole("checkbox", { name: "Select " + title, exact: true })
    .click();
  await page
    .getByLabel("Bulk action", { exact: true })
    .selectOption("RESCHEDULE");
  const date = addCalendarDays(fixtures.today, 3);
  await page.getByLabel("Bulk reschedule date", { exact: true }).fill(date);
  await uiWrite(
    page,
    () =>
      page
        .getByRole("button", { name: "Apply bulk action", exact: true })
        .click(),
    "/planner/bulk",
  );
  await page.getByRole("button", { name: "Agenda", exact: true }).click();
  await expect(taskRow(page, task.id)).toBeVisible();
  await taskRow(page, task.id)
    .getByRole("checkbox", { name: "Select " + title, exact: true })
    .click();
  await page.getByLabel("Bulk action", { exact: true }).selectOption("BACKLOG");
  await uiWrite(
    page,
    () =>
      page
        .getByRole("button", { name: "Apply bulk action", exact: true })
        .click(),
    "/planner/bulk",
  );
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await page.reload();
  const saved = (await snapshot(fixtures.owner.api)).tasks.find(
    (value) => value.id === task.id,
  )!;
  expect(saved).toMatchObject({
    scheduledDate: null,
    status: "PENDING",
    priority: "LOW",
    minutes: 40,
    notes: privateNote + "-edited",
    completedAt: null,
  });
  expect(saved.editVersion).toBeGreaterThan(task.editVersion);
  await expect(taskRow(page, task.id)).toContainText("Manual schedule");
  await capture(page, "custom-task-backlog-persisted");
});

test("unequal weekday budgets and a zero-minute day off persist; generation previews do not write", async ({
  page,
  fixtures,
  access,
}) => {
  access.writes = true;
  await enter(page, fixtures);
  const preferences = await openPreferences(page);
  await preferences
    .getByText("Set minutes for each weekday", { exact: true })
    .click();
  await preferences
    .getByLabel("Mon available minutes", { exact: true })
    .fill("45");
  await preferences
    .getByLabel("Tue available minutes", { exact: true })
    .fill("90");
  await uiWrite(
    page,
    () =>
      preferences
        .getByRole("button", { name: "Save preferences", exact: true })
        .click(),
    "/planner/preferences",
    "PUT",
  );
  const offDate = addCalendarDays(fixtures.today, 1);
  await preferences.getByLabel("Exception date", { exact: true }).fill(offDate);
  await preferences
    .getByLabel("Available minutes on date", { exact: true })
    .fill("0");
  await uiWrite(
    page,
    () =>
      preferences
        .getByRole("button", { name: "Save date capacity", exact: true })
        .click(),
    "/planner/overrides/" + offDate,
    "PUT",
  );
  const saved = await snapshot(fixtures.owner.api);
  expect(saved.weeklyAvailability).toEqual(
    expect.arrayContaining([
      { day: 1, minutes: 45 },
      { day: 2, minutes: 90 },
    ]),
  );
  expect(saved.overrides).toContainEqual({ date: offDate, minutes: 0 });
  expect(saved.goals).toContain(fixtures.contentId);
  expect(saved.aptitudeGoals).toContain(fixtures.aptitude.id);
  await page.reload();
  const panel = await openPreferences(page);
  await panel
    .getByText("Set minutes for each weekday", { exact: true })
    .click();
  await expect(
    panel.getByLabel("Mon available minutes", { exact: true }),
  ).toHaveValue("45");
  await expect(
    panel.getByLabel("Tue available minutes", { exact: true }),
  ).toHaveValue("90");
  await expect(
    panel.getByRole("button", {
      name: "Remove date override " + offDate,
      exact: true,
    }),
  ).toBeVisible();
  const before = await snapshot(fixtures.owner.api);
  const response = await uiWrite(
    page,
    () =>
      panel
        .getByRole("button", { name: "Preview study plan", exact: true })
        .click(),
    "/planner/preview",
  );
  const preview = (await response.json()) as PlannerPreview;
  const review = page.getByRole("dialog", {
    name: "Review proposed study plan",
  });
  await centeredDialog(page, review);
  expect(preview.previewFingerprint).toBeTruthy();
  expect(
    preview.proposedTasks.some((task) => task.contentId === fixtures.contentId),
  ).toBe(true);
  expect(
    preview.proposedTasks.some(
      (task) => task.aptitudeSetId === fixtures.aptitude.id,
    ),
  ).toBe(true);
  expect(
    preview.proposedTasks.every((task) => task.scheduledDate !== offDate),
  ).toBe(true);
  expect(rows(await snapshot(fixtures.owner.api))).toEqual(rows(before));
  await capture(page, "review-generated-content-and-aptitude");
  await uiWrite(
    page,
    () =>
      review
        .getByRole("button", { name: "Apply proposed plan", exact: true })
        .click(),
    "/planner/generate",
  );
  await expect(review).toBeHidden();
  const applied = await snapshot(fixtures.owner.api);
  for (const preserved of before.tasks.filter(
    (task) => task.manual || task.status !== "PENDING",
  ))
    expect(applied.tasks.find((task) => task.id === preserved.id)).toEqual(
      preserved,
    );
  for (const proposed of preview.proposedTasks)
    expect(applied.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contentId: proposed.contentId,
          aptitudeSetId: proposed.aptitudeSetId,
          scheduledDate: proposed.scheduledDate,
          minutes: proposed.minutes,
        }),
      ]),
    );
  const contentTask = applied.tasks.find(
    (task) => task.contentId === fixtures.contentId,
  )!;
  const aptitudeTask = applied.tasks.find(
    (task) => task.aptitudeSetId === fixtures.aptitude.id,
  )!;
  await page.reload();
  await expect(
    taskRow(page, contentTask.id).getByRole("link", {
      name: contentTask.title,
      exact: true,
    }),
  ).toHaveAttribute("href", "/content/" + fixtures.contentId);
  await expect(
    taskRow(page, aptitudeTask.id).getByRole("link", {
      name: aptitudeTask.title,
      exact: true,
    }),
  ).toHaveAttribute("href", aptitudeTask.href!);
  // Linked tasks use stable learning URLs, never planner UUIDs, on both connected views.
  const linkedToday = await createTask(fixtures.owner.api, {
    contentId: "sql-quiet-customers",
    minutes: 15,
    scheduledDate: fixtures.today,
  });
  const dueAptitudeResponse = await mutate(
    fixtures.owner.api,
    "/planner/" + aptitudeTask.id,
    {
      scheduledDate: fixtures.today,
      expectedVersion: aptitudeTask.editVersion,
    },
    "PATCH",
  );
  expect(dueAptitudeResponse.status()).toBe(200);
  const dueAptitude = (await dueAptitudeResponse.json()) as PlannerTask;
  await page.goto("/dashboard");
  const daily = page.getByRole("complementary", {
    name: "Daily learning overview",
  });
  await expect(
    daily.locator(".dashboard-task-row").filter({ hasText: linkedToday.title }),
  ).toHaveAttribute("href", linkedToday.href!);
  await expect(
    daily
      .locator(".dashboard-task-row")
      .filter({ hasText: fixtures.todayTask.title }),
  ).toHaveAttribute("href", "/planner");
  await expect(
    daily.locator(".dashboard-task-row").filter({ hasText: dueAptitude.title }),
  ).toHaveAttribute("href", dueAptitude.href!);
  await page.goto("/prep?area=SQL");
  const planner = page.locator(".lr-prep-planner");
  await expect(
    planner.getByRole("link", { name: linkedToday.title, exact: true }),
  ).toHaveAttribute("href", linkedToday.href!);
  await expect(
    planner.getByRole("link", { name: fixtures.todayTask.title, exact: true }),
  ).toHaveAttribute("href", "/planner");
  await expect(
    planner.getByRole("link", { name: dueAptitude.title, exact: true }),
  ).toHaveAttribute("href", dueAptitude.href!);
});

test("a changed schedule invalidates the reviewed fingerprint; stale task edits retain the local draft", async ({
  page,
  fixtures,
  access,
}) => {
  access.writes = true;
  await enter(page, fixtures);
  const panel = await openPreferences(page);
  await uiWrite(
    page,
    () =>
      panel
        .getByRole("button", { name: "Preview study plan", exact: true })
        .click(),
    "/planner/preview",
  );
  const review = page.getByRole("dialog", {
    name: "Review proposed study plan",
  });
  await expect(review).toBeVisible();
  let task = (await snapshot(fixtures.owner.api)).tasks.find(
    (value) => value.id === fixtures.todayTask.id,
  )!;
  const concurrent = await mutate(
    fixtures.owner.api,
    "/planner/" + task.id,
    { notes: privateNote + "-other-tab", expectedVersion: task.editVersion },
    "PATCH",
  );
  expect(concurrent.status()).toBe(200);
  const beforeApply = await snapshot(fixtures.owner.api);
  await uiWrite(
    page,
    () =>
      review
        .getByRole("button", { name: "Apply proposed plan", exact: true })
        .click(),
    "/planner/generate",
    "POST",
    409,
  );
  await expect(review).toContainText("Your edits are preserved");
  await expect(
    review.getByRole("button", { name: "Apply proposed plan", exact: true }),
  ).toBeDisabled();
  expect(rows(await snapshot(fixtures.owner.api))).toEqual(rows(beforeApply));
  await review
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await expect(taskRow(page, task.id)).toContainText(
    privateNote + "-other-tab",
  );
  await taskRow(page, task.id)
    .getByRole("button", { name: "Edit " + task.title, exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "Edit study task" });
  const draft = "My unsaved conflict draft is still here";
  await editor.getByLabel("Private task notes", { exact: true }).fill(draft);
  task = (await snapshot(fixtures.owner.api)).tasks.find(
    (value) => value.id === task.id,
  )!;
  expect(
    (
      await mutate(
        fixtures.owner.api,
        "/planner/" + task.id,
        { priority: "NORMAL", expectedVersion: task.editVersion },
        "PATCH",
      )
    ).status(),
  ).toBe(200);
  const concurrentState = await snapshot(fixtures.owner.api);
  await uiWrite(
    page,
    () =>
      editor.getByRole("button", { name: "Save task", exact: true }).click(),
    "/planner/" + task.id,
    "PATCH",
    409,
  );
  await expect(
    editor.getByLabel("Private task notes", { exact: true }),
  ).toHaveValue(draft);
  await expect(editor).toContainText("Your edits are preserved");
  expect(rows(await snapshot(fixtures.owner.api))).toEqual(
    rows(concurrentState),
  );
  await capture(page, "stale-task-draft-preserved");
});

test("catch-up is previewed explicitly and changes only selected dates while preserving manual work and notes", async ({
  page,
  fixtures,
  access,
}) => {
  access.writes = true;
  await enter(page, fixtures);
  const before = await snapshot(fixtures.owner.api);
  const overdueIds = before.tasks
    .filter(
      (task) =>
        task.status === "PENDING" &&
        task.scheduledDate !== null &&
        task.scheduledDate < before.today,
    )
    .map((task) => task.id);
  expect(overdueIds).toContain(fixtures.overdue.id);
  const response = await uiWrite(
    page,
    () =>
      page
        .getByRole("button", { name: "Preview catch-up", exact: true })
        .click(),
    "/planner/rebalance/preview",
  );
  const preview = (await response.json()) as PlannerRebalancePreview;
  expect(
    preview.moves.some((move) => move.taskId === fixtures.overdue.id),
  ).toBe(true);
  expect(preview.moves.every((move) => overdueIds.includes(move.taskId))).toBe(
    true,
  );
  expect(
    preview.moves.some((move) => move.taskId === fixtures.backlog.id),
  ).toBe(false);
  expect(rows(await snapshot(fixtures.owner.api))).toEqual(rows(before));
  const review = page.getByRole("dialog", { name: "Review catch-up schedule" });
  await expect(review).toBeVisible();
  await capture(page, "catch-up-explicit-review");
  await uiWrite(
    page,
    () =>
      review
        .getByRole("button", { name: "Apply catch-up schedule", exact: true })
        .click(),
    "/planner/rebalance",
  );
  await expect(review).toBeHidden();
  const after = await snapshot(fixtures.owner.api);
  for (const old of before.tasks) {
    const actual = after.tasks.find((task) => task.id === old.id)!;
    const move = preview.moves.find((value) => value.taskId === old.id);
    if (!move) expect(actual).toEqual(old);
    else {
      expect(actual).toMatchObject({
        scheduledDate: move.toDate,
        notes: old.notes,
        priority: old.priority,
        minutes: old.minutes,
        status: old.status,
        manual: true,
        completedAt: old.completedAt,
      });
      expect(actual.editVersion).toBe(old.editVersion + 1);
      expect(actual.scheduledDate! >= before.today).toBe(true);
    }
  }
  await page.reload();
  await expect(taskRow(page, fixtures.overdue.id)).toContainText(
    privateNote + "-overdue",
  );
  await page.getByRole("button", { name: "Backlog", exact: true }).click();
  await expect(taskRow(page, fixtures.backlog.id)).toBeVisible();
});

test("calendar download preserves dirty preferences without confirmation and excludes private notes and identity", async ({
  page,
  fixtures,
}, testInfo) => {
  await enter(page, fixtures);
  const current = await snapshot(fixtures.owner.api);
  const preferences = await openPreferences(page);
  const unsavedMinutes = current.minutesPerDay === 47 ? "48" : "47";
  await preferences
    .getByLabel("Minutes per available day", { exact: true })
    .fill(unsavedMinutes);
  const confirmations: string[] = [];
  page.on("dialog", async (dialog) => {
    confirmations.push(`${dialog.type()}: ${dialog.message()}`);
    await dialog.dismiss();
  });
  const originalUrl = page.url();
  const eventTasks = current.tasks.filter(
    (task) =>
      task.scheduledDate !== null &&
      task.scheduledDate >= current.today &&
      task.scheduledDate <= current.targetDate,
  );
  expect(eventTasks.length).toBeGreaterThan(0);
  const pending = page.waitForEvent("download", { timeout: 15000 });
  await page
    .getByRole("button", { name: "Export calendar (.ics)", exact: true })
    .click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("quavik-study-plan.ics");
  const file = testInfo.outputPath("private-study-plan.ics");
  await download.saveAs(file);
  const raw = await readFile(file, "utf8");
  const calendar = raw.replace(/\r?\n[ \t]/g, "");
  expect(calendar).toMatch(/^BEGIN:VCALENDAR\r?\n/);
  expect(calendar).toContain("END:VCALENDAR");
  expect(calendar.match(/BEGIN:VEVENT/g)).toHaveLength(eventTasks.length);
  for (const task of eventTasks) {
    expect(calendar).toContain(`UID:${task.id}@quavik.local`);
    expect(calendar).toContain(
      `DTSTART;VALUE=DATE:${task.scheduledDate!.replaceAll("-", "")}`,
    );
    expect(calendar).toContain(
      `DTEND;VALUE=DATE:${addCalendarDays(task.scheduledDate!, 1).replaceAll("-", "")}`,
    );
  }
  expect(calendar).toContain("Self-reported study activity");
  expect(calendar).not.toContain(privateNote);
  expect(calendar).not.toContain(fixtures.owner.email);
  expect(calendar).not.toContain(fixtures.other.email);
  for (const task of current.tasks.filter((task) => task.notes))
    expect(calendar).not.toContain(task.notes);
  await expect(
    page.getByText("Calendar downloaded. Private task notes are excluded.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    confirmations,
    "Downloading is not a navigation that discards edits",
  ).toEqual([]);
  expect(page.url()).toBe(originalUrl);
  await expect(
    preferences.getByLabel("Minutes per available day", { exact: true }),
  ).toHaveValue(unsavedMinutes);
  const after = await snapshot(fixtures.owner.api);
  expect(after.minutesPerDay).toBe(current.minutesPerDay);
  expect(after.preferencesVersion).toBe(current.preferencesVersion);
  expect(rows(after)).toEqual(rows(current));
});

test("ownership, CSRF and version checks reject changes atomically, including mixed-owner bulk requests", async ({
  fixtures,
  playwright,
}) => {
  const owner = fixtures.owner.api;
  const other = fixtures.other.api;
  const ownerBefore = await snapshot(owner);
  const otherBefore = await snapshot(other);
  expect(
    otherBefore.tasks.some((task) =>
      ownerBefore.tasks.some((value) => value.id === task.id),
    ),
  ).toBe(false);
  expect(JSON.stringify(otherBefore)).not.toContain(privateNote);
  const ownerTask = ownerBefore.tasks.find(
    (task) => task.id === fixtures.reserved.id,
  )!;
  expect(
    (
      await mutate(
        other,
        "/planner/" + ownerTask.id,
        {
          title: "Cross-owner overwrite",
          expectedVersion: ownerTask.editVersion,
        },
        "PATCH",
      )
    ).status(),
  ).toBe(404);
  const withoutCsrf = await owner.patch("/api/planner/" + ownerTask.id, {
    data: { notes: "No CSRF write", expectedVersion: ownerTask.editVersion },
  });
  expect(withoutCsrf.status()).toBe(403);
  expect(
    (
      await mutate(owner, "/planner/bulk", {
        taskIds: [ownerTask.id, fixtures.otherTask.id],
        expectedVersions: {
          [ownerTask.id]: ownerTask.editVersion,
          [fixtures.otherTask.id]: fixtures.otherTask.editVersion,
        },
        action: "COMPLETE",
      })
    ).status(),
  ).toBe(404);
  expect(rows(await snapshot(owner))).toEqual(rows(ownerBefore));
  expect(rows(await snapshot(other))).toEqual(rows(otherBefore));
  const second = ownerBefore.tasks.find((task) => task.id !== ownerTask.id)!;
  expect(
    (
      await mutate(owner, "/planner/bulk", {
        taskIds: [ownerTask.id, second.id],
        expectedVersions: {
          [ownerTask.id]: ownerTask.editVersion,
          [second.id]: second.editVersion + 1,
        },
        action: "COMPLETE",
      })
    ).status(),
  ).toBe(409);
  expect(rows(await snapshot(owner))).toEqual(rows(ownerBefore));
  expect(
    (
      await mutate(
        owner,
        "/planner/" + ownerTask.id,
        { minutes: 480, expectedVersion: ownerTask.editVersion + 1 },
        "PATCH",
      )
    ).status(),
  ).toBe(409);
  const anonymous = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:8081",
  });
  try {
    expect((await anonymous.get("/api/planner/calendar.ics")).status()).toBe(
      401,
    );
  } finally {
    await anonymous.dispose();
  }
  expect(rows(await snapshot(owner))).toEqual(rows(ownerBefore));
});
