import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import type {
  AptitudeCatalogue,
  AptitudeSection,
  AptitudeSession,
} from "../src/aptitude-types";

const isolated = () =>
  process.env.QUAVIK_APTITUDE_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const directory = "test-results/aptitude-workflow";
const bank = JSON.parse(
  await readFile(
    new URL("../../content/aptitude.json", import.meta.url),
    "utf8",
  ),
) as { items: { id: string; answer: number; options: string[] }[] };
const answers = new Map(bank.items.map((question) => [question.id, question]));
type Access = { writes: boolean; unexpected: string[] };
type Accounts = { owner: APIRequestContext; other: APIRequestContext };
const test = base.extend<{ access: Access }, { accounts: Accounts }>({
  access: [
    async ({ page, request }, use) => {
      expect(isolated(), "This suite writes only to disposable QA").toBe(true);
      const config = await request.get("/api/config");
      expect(config.status()).toBe(200);
      expect(await config.json()).toMatchObject({
        development: true,
        name: "Quavik",
      });
      const access: Access = { writes: false, unexpected: [] };
      await page.route("**/api/**", async (route) => {
        const request = route.request();
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
          return route.continue();
        if (
          access.writes &&
          /^\/api\/aptitude\/sessions(?:\/|$)/.test(
            new URL(request.url()).pathname,
          )
        )
          return route.continue();
        access.unexpected.push(
          request.method() + " " + new URL(request.url()).pathname,
        );
        return route.abort();
      });
      await use(access);
      expect(access.unexpected).toEqual([]);
    },
    { auto: true },
  ],
  accounts: [
    async ({ playwright }, use) => {
      expect(isolated()).toBe(true);
      const contexts: APIRequestContext[] = [];
      for (const label of ["owner", "other"]) {
        const api = await playwright.request.newContext({
          baseURL: "http://127.0.0.1:8081",
        });
        contexts.push(api);
        const config = await api.get("/api/config");
        expect(await config.json()).toMatchObject({
          development: true,
          name: "Quavik",
        });
        const email = `aptitude-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
        const registration = await mutate(api, "/auth/register", {
          email,
          password: "AptitudeWorkflow!2026",
          displayName: "Synthetic Aptitude Learner",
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
          (
            await mutate(api, "/auth/login", {
              email,
              password: "AptitudeWorkflow!2026",
            })
          ).status(),
        ).toBe(200);
      }
      await use({ owner: contexts[0], other: contexts[1] });
      for (const context of contexts) await context.dispose();
    },
    { scope: "worker" },
  ],
});
async function mutate(
  api: APIRequestContext,
  path: string,
  data: unknown = {},
  method = "POST",
) {
  const csrf = await (await api.get("/api/auth/csrf")).json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function catalogue(api: APIRequestContext, section: AptitudeSection) {
  const response = await api.get("/api/aptitude/catalogue?section=" + section);
  expect(response.status()).toBe(200);
  const data = (await response.json()) as AptitudeCatalogue;
  const track = data.tracks.find((value) => value.section === section);
  expect(track).toBeTruthy();
  return track!;
}
async function shot(page: Page, name: string) {
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${directory}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}
const sections: AptitudeSection[] = ["QUANTITATIVE", "LOGICAL", "VERBAL"];
for (const section of sections)
  for (const width of [1920, 390])
    for (const theme of ["light", "dark"] as const) {
      test(`${section} ${width} ${theme}: real topics and set workflow in the Paper theme`, async ({
        page,
        request,
      }) => {
        await page.setViewportSize({ width, height: 1080 });
        await page.addInitScript(
          (value) => localStorage.setItem("learning-theme", value),
          theme,
        );
        const track = await catalogue(request, section);
        await page.goto("/aptitude/" + section.toLowerCase());
        await expect(
          page.getByRole("heading", { name: track.title, exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole("link", {
            name: "All aptitude questions",
            exact: true,
          }),
        ).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: "Cheat sheet", exact: true }),
        ).toBeVisible();
        for (const topic of track.topics) {
          const row = page.getByRole("row").filter({ hasText: topic.title });
          await expect(row).toBeVisible();
          for (const set of topic.sets)
            await expect(
              row.getByRole("button", {
                name: `Open ${set.title}`,
                exact: true,
              }),
            ).toHaveCount(1);
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        const appearance = await page
          .locator(".aptitude-workflow")
          .evaluate((element) => ({
            family: getComputedStyle(element).fontFamily,
            background: getComputedStyle(document.documentElement)
              .getPropertyValue("--bg")
              .trim(),
            heading: getComputedStyle(element.querySelector("h1")!).fontFamily,
          }));
        expect(appearance.family).toContain("Instrument Sans");
        expect(appearance.heading).toContain("Bricolage Grotesque");
        expect(appearance.background.toLowerCase()).toBe(
          theme === "light" ? "#f6f1e7" : "#12110f",
        );
        await shot(
          page,
          `${section.toLowerCase()}-catalogue-${width}-${theme}`,
        );
        const topic = track.topics[0];
        await page
          .getByRole("button", {
            name: `Resources for ${topic.title}`,
            exact: true,
          })
          .click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText(topic.title);
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
      });
    }

test("all three sections persist practice feedback, pause/resume, results and retakes", async ({
  page,
  access,
  accounts,
}) => {
  test.setTimeout(120000);
  access.writes = true;
  await page
    .context()
    .addCookies((await accounts.owner.storageState()).cookies);
  for (const section of sections) {
    const track = await catalogue(accounts.owner, section),
      set = track.topics[0].sets.find((value) => value.mode === "PRACTICE")!;
    await page.goto(`/aptitude/${section.toLowerCase()}/sets/${set.id}`);
    await expect(
      page.getByRole("region", { name: "Set overview", exact: true }),
    ).toBeVisible();
    await shot(page, `${section.toLowerCase()}-set-overview`);
    const start = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/aptitude/sessions" &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Start practising", exact: true })
      .click();
    const response = await start;
    expect(response.status()).toBe(200);
    const session = (await response.json()) as AptitudeSession;
    await expect(
      page.getByRole("region", {
        name: "Current aptitude question",
        exact: true,
      }),
    ).toBeVisible();
    await shot(page, `${section.toLowerCase()}-question`);
    for (let i = 0; i < session.questions.length; i++) {
      if (i)
        await page.getByRole("button", { name: "Next", exact: true }).click();
      const question = session.questions[i],
        key = answers.get(question.id)!;
      expect(key).toBeTruthy();
      const selected =
        i === 0 ? (key.answer + 1) % key.options.length : key.answer;
      const saved = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname.endsWith(`/answers/${question.id}`) &&
          r.request().method() === "PUT",
      );
      await page.getByRole("radio").nth(selected).click();
      expect((await saved).status()).toBe(200);
      const checked = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname.endsWith(`/${session.id}/check`) &&
          r.request().method() === "POST",
      );
      await page
        .getByRole("button", { name: "Check answer", exact: true })
        .click();
      const gradedResponse = await checked;
      expect(gradedResponse.status()).toBe(200);
      const graded = (await gradedResponse.json()) as AptitudeSession;
      expect(graded.questions[i].feedback).toMatchObject({
        correct: i !== 0,
        answer: key.answer,
      });
      expect(graded.verifiedCoding).toBe(false);
      await expect(page.locator(".aw-feedback")).toBeVisible();
      await page.getByText("Detailed solution", { exact: true }).click();
      await shot(page, `${section.toLowerCase()}-feedback-${i}`);
      if (i === 0) {
        await page.reload();
        await expect(page.locator(".aw-feedback")).toBeVisible();
        await page
          .getByRole("button", { name: "Pause test", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "Resume test", exact: true }),
        ).toBeVisible();
        await page.reload();
        await expect(
          page.getByRole("button", { name: "Resume test", exact: true }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "Resume test", exact: true })
          .click();
      }
    }
    const submitted = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.endsWith(`/${session.id}/submit`) &&
        r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Submit test", exact: true })
      .click();
    const complete = (await (await submitted).json()) as AptitudeSession;
    expect(complete.status).toBe("COMPLETED");
    expect(complete.result).toMatchObject({
      correct: session.questions.length - 1,
      total: session.questions.length,
      verifiedCoding: false,
    });
    await shot(page, `${section.toLowerCase()}-results`);
    const retaken = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.endsWith(`/${session.id}/retake`) &&
        r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Retake test", exact: true })
      .click();
    const next = (await (await retaken).json()) as AptitudeSession;
    expect(next.id).not.toBe(session.id);
    expect(
      next.questions.every((q) => q.selected === null && !q.feedback),
    ).toBe(true);
    expect(
      (
        await (
          await accounts.owner.get(`/api/aptitude/sessions/${session.id}`)
        ).json()
      ).status,
    ).toBe("COMPLETED");
    expect(
      (
        await mutate(accounts.owner, `/aptitude/sessions/${next.id}/submit`)
      ).status(),
    ).toBe(200);
  }
});

test("mock answers stay hidden until submission in every section", async ({
  page,
  access,
  accounts,
}) => {
  access.writes = true;
  await page
    .context()
    .addCookies((await accounts.owner.storageState()).cookies);
  for (const section of sections) {
    const track = await catalogue(accounts.owner, section),
      set = track.topics[0].sets.find((value) => value.mode === "MOCK")!;
    await page.goto(`/aptitude/${section.toLowerCase()}/sets/${set.id}`);
    const started = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/aptitude/sessions" &&
        r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Start mock", exact: true }).click();
    const session = (await (await started).json()) as AptitudeSession;
    expect(session.questions.every((q) => !q.feedback)).toBe(true);
    await expect(
      page.getByRole("button", { name: "Check answer", exact: true }),
    ).toHaveCount(0);
    const saved = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.endsWith(
          `/answers/${session.questions[0].id}`,
        ) && r.request().method() === "PUT",
    );
    await page.getByRole("radio").first().click();
    const state = (await (await saved).json()) as AptitudeSession;
    expect(state.questions.every((q) => !q.feedback)).toBe(true);
    await page.reload();
    await expect(page.getByRole("radio").first()).toBeChecked();
    const submission = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.endsWith(`/${session.id}/submit`) &&
        r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Submit test", exact: true })
      .click();
    const completed = (await (await submission).json()) as AptitudeSession;
    expect(completed.result?.unanswered).toBe(session.questions.length - 1);
    expect(completed.questions.every((q) => q.feedback)).toBe(true);
    await shot(page, `${section.toLowerCase()}-mock-results`);
  }
});

test("attempt ownership, CSRF and idempotency are enforced by the API", async ({
  accounts,
}) => {
  const track = await catalogue(accounts.owner, "VERBAL"),
    set = track.topics[0].sets[0];
  const payload = { setId: set.id, clientRequestId: crypto.randomUUID() };
  expect(
    (
      await accounts.owner.post("/api/aptitude/sessions", { data: payload })
    ).status(),
  ).toBe(403);
  const first = await mutate(accounts.owner, "/aptitude/sessions", payload);
  expect(first.status()).toBe(200);
  const session = (await first.json()) as AptitudeSession;
  const replay = await mutate(accounts.owner, "/aptitude/sessions", payload);
  expect((await replay.json()).id).toBe(session.id);
  expect(
    (await accounts.other.get(`/api/aptitude/sessions/${session.id}`)).status(),
  ).toBe(404);
  expect(
    (
      await mutate(accounts.other, `/aptitude/sessions/${session.id}/submit`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await mutate(
        accounts.owner,
        `/aptitude/sessions/${session.id}/answers/${session.questions[0].id}`,
        { selected: 0, correct: true },
        "PUT",
      )
    ).status(),
  ).toBe(400);
  expect(
    (
      await mutate(
        accounts.owner,
        `/aptitude/sessions/${session.id}/answers/${session.questions[0].id}`,
        { selected: 1.5 },
        "PUT",
      )
    ).status(),
  ).toBe(400);
  expect(
    (
      await mutate(accounts.owner, `/aptitude/sessions/${session.id}/submit`)
    ).status(),
  ).toBe(200);
});

test("topic search, focused modes and legacy question links remain useful", async ({
  page,
  request,
}) => {
  const track = await catalogue(request, "QUANTITATIVE"),
    topic = track.topics[1];
  await page.goto("/aptitude/quantitative");
  await page
    .getByRole("searchbox", { name: "Search aptitude topics", exact: true })
    .fill(topic.title);
  await expect(page.locator(".aw-topic-table tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "Cheat sheet", exact: true }).click();
  await expect(
    page.getByRole("columnheader", { name: "Resources", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Practice sets", exact: true }),
  ).toBeHidden();
  await page.getByRole("button", { name: "Mocks", exact: true }).click();
  await expect(
    page.getByRole("columnheader", { name: "Mock tests", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Resources", exact: true }),
  ).toBeHidden();
  await page.goto("/aptitude?question=aptitude-quant-fractional-queue");
  await expect(page).toHaveURL(
    /\/aptitude\/quantitative\/sets\/.+\?question=aptitude-quant-fractional-queue$/,
  );
  await expect(
    page.getByRole("region", { name: "Set overview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/This set includes A queue in two stages/),
  ).toBeVisible();
});

test("question controls, palette and contextual navigation remain usable on small screens", async ({
  page,
  accounts,
  access,
}) => {
  access.writes = true;
  await page
    .context()
    .addCookies((await accounts.owner.storageState()).cookies);
  for (const [section, width] of [
    ["QUANTITATIVE", 390],
    ["LOGICAL", 320],
    ["VERBAL", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    const track = await catalogue(accounts.owner, section),
      set = track.topics[1].sets.find(
        (value) => value.mode === "PRACTICE" && value.title.endsWith("4"),
      )!;
    await page.goto(`/aptitude/${section.toLowerCase()}/sets/${set.id}`);
    await page
      .getByRole("button", { name: "Start practising", exact: true })
      .click();
    await expect(
      page.getByRole("region", {
        name: "Current aptitude question",
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: /^Question 2:/ }).click();
    await expect(
      page.getByText("Question 2 of 2", { exact: true }),
    ).toBeVisible();
    await shot(page, `${section.toLowerCase()}-mobile-question-${width}`);
    await page.getByRole("button", { name: "Pause test", exact: true }).click();
    await expect(page.getByRole("radio").first()).toBeDisabled();
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await expect(
      page.getByRole("navigation", {
        name: "Aptitude topic navigation",
        exact: true,
      }),
    ).toBeVisible();
    await shot(page, `${section.toLowerCase()}-mobile-navigation-${width}`);
    await page.keyboard.press("Escape");
    const currentSession = new URL(page.url()).searchParams.get("session");
    expect(
      (
        await mutate(
          accounts.owner,
          `/aptitude/sessions/${currentSession}/submit`,
        )
      ).status(),
    ).toBe(200);
  }
});

test("saved attempts provide a private route back to paused work", async ({
  page,
  accounts,
  access,
}) => {
  access.writes = true;
  const track = await catalogue(accounts.owner, "VERBAL"),
    set = track.topics[2].sets.find((item) => item.mode === "PRACTICE")!;
  const started = await mutate(accounts.owner, "/aptitude/sessions", {
    setId: set.id,
    clientRequestId: crypto.randomUUID(),
  });
  expect(started.status()).toBe(200);
  const session = (await started.json()) as AptitudeSession;
  expect(
    (
      await mutate(
        accounts.owner,
        `/aptitude/sessions/${session.id}/answers/${session.questions[0].id}`,
        { selected: 0 },
        "PUT",
      )
    ).status(),
  ).toBe(200);
  expect(
    (
      await mutate(accounts.owner, `/aptitude/sessions/${session.id}/pause`)
    ).status(),
  ).toBe(200);
  await page
    .context()
    .addCookies((await accounts.owner.storageState()).cookies);
  await page.goto("/aptitude/verbal?history=1");
  const history = page.getByRole("region", {
    name: "Your aptitude attempts",
    exact: true,
  });
  await expect(history).toBeVisible();
  await history.locator(`a[href$="?session=${session.id}"]`).click();
  await expect(
    page.getByRole("button", { name: "Resume test", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("radio").first()).toBeChecked();
  await page.getByRole("button", { name: "Resume test", exact: true }).click();
  const submission = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith(`/${session.id}/submit`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Submit test", exact: true }).click();
  expect((await submission).status()).toBe(200);
  const other = await accounts.other.get("/api/aptitude/sessions");
  expect(other.status()).toBe(200);
  expect(
    (await other.json()).items.some(
      (item: { id: string }) => item.id === session.id,
    ),
  ).toBe(false);
});
