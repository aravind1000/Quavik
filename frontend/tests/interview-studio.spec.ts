import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
  type Route,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import type { Interview } from "../src/interview";
import type { StudioWorkspace } from "../src/interview-workspace";
import { emptyWhiteboard } from "../src/interview-whiteboard-model";
import { editorInput, expectCode } from "./helpers/editor-input";

const isolatedQa = () =>
  process.env.QUAVIK_INTERVIEW_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const screenshots = "test-results/interview-studio";
type Account = {
  api: APIRequestContext;
  id: string;
  email: string;
  password: string;
};
type Accounts = {
  owner: Account;
  other: Account;
  layout: Interview;
  owned: Set<string>;
};
type Observation = {
  allowWrites: boolean;
  allowPractice: boolean;
  unexpected: string[];
  errors: string[];
  external: string[];
  payloads: { path: string; body: string }[];
};
const test = base.extend<{ observation: Observation }, { accounts: Accounts }>({
  observation: [
    async ({ page, request, accounts }, use) => {
      expect(
        isolatedQa(),
        "Interview browser writes require exact disposable-QA opt-in",
      ).toBe(true);
      const response = await request.get("/api/config");
      expect(response.status()).toBe(200);
      expect(await response.json()).toMatchObject({
        development: true,
        name: "Quavik",
      });
      const observation: Observation = {
        allowWrites: false,
        allowPractice: false,
        unexpected: [],
        errors: [],
        external: [],
        payloads: [],
      };
      page.on("pageerror", (error) => observation.errors.push(error.message));
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (
          /^https?:$/.test(url.protocol) &&
          url.origin !== "http://127.0.0.1:4173" &&
          !(
            observation.allowPractice &&
            /^http:\/\/[a-z0-9-]+\.practice\.localhost:5174$/.test(url.origin)
          )
        )
          observation.external.push(url.origin + url.pathname);
        if (url.pathname.startsWith("/api/") && request.postData())
          observation.payloads.push({
            path: url.pathname,
            body: request.postData()!,
          });
      });
      await page.route("**/api/**", (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
          return route.continue();
        const session = url.pathname.match(
          /^\/api\/interviews\/sessions\/([^/]+)/,
        )?.[1];
        if (
          observation.allowWrites &&
          url.origin === "http://127.0.0.1:4173" &&
          (url.pathname === "/api/interviews/sessions" ||
            (session && accounts.owned.has(session)))
        )
          return route.continue();
        observation.unexpected.push(`${request.method()} ${url.pathname}`);
        return route.abort("blockedbyclient");
      });
      await use(observation);
      expect(
        observation.unexpected,
        "No writes beyond owned disposable interview sessions",
      ).toEqual([]);
      expect(observation.errors, "Unfiltered browser errors").toEqual([]);
      expect(
        observation.external,
        "Avatar, editor and camera model assets stay on this application origin",
      ).toEqual([]);
    },
    { auto: true },
  ],
  accounts: [
    async ({ playwright }, use) => {
      expect(isolatedQa()).toBe(true);
      const contexts: APIRequestContext[] = [],
        accounts: Account[] = [];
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
            const response = await context.get("/api/config");
            expect(response.status()).toBe(200);
            expect(await response.json()).toMatchObject({
              development: true,
              name: "Quavik",
            });
          }
          const email = `studio-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`,
            password = "InterviewStudio!2026";
          const registration = await mutate(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic studio ${label}`,
            timezone: "UTC",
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
          accounts.push({
            api,
            id: (await identity.json()).id,
            email,
            password,
          });
        }
        const fixture: Accounts = {
          owner: accounts[0],
          other: accounts[1],
          layout: {} as Interview,
          owned: new Set(),
        };
        fixture.layout = await create(fixture, "Responsive guided interview");
        await use(fixture);
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    },
    { scope: "worker" },
  ],
});
test.skip(
  true,
  "Historical legacy interview browser journeys are retired; current routes return a retirement notice. Gemini Studio remains covered by gemini-interview-studio.spec.ts.",
);
test.skip(
  !isolatedQa(),
  "Requires isolated interview QA, never the retained main application",
);
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  },
});

async function mutate(
  api: APIRequestContext,
  path: string,
  data: unknown = {},
  method = "POST",
) {
  expect(isolatedQa()).toBe(true);
  const response = await api.get("/api/auth/csrf");
  expect(response.status()).toBe(200);
  const csrf = await response.json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function create(
  accounts: Accounts,
  title: string,
  patch: Record<string, unknown> = {},
) {
  const response = await mutate(accounts.owner.api, "/interviews/sessions", {
    title,
    format: "LEGACY",
    mode: "GUIDED",
    track: "DESIGN",
    maxTurns: 2,
    aiConsent: false,
    cameraTelemetryConsent: false,
    ...patch,
  });
  expect(response.status()).toBe(200);
  const session = (await response.json()) as Interview;
  accounts.owned.add(session.id);
  return session;
}
async function detail(accounts: Accounts, id: string): Promise<Interview> {
  const response = await accounts.owner.api.get(
    `/api/interviews/sessions/${id}`,
  );
  expect(response.status()).toBe(200);
  return response.json();
}
async function workspace(
  accounts: Accounts,
  id: string,
): Promise<StudioWorkspace> {
  const response = await accounts.owner.api.get(
    `/api/interviews/sessions/${id}/workspace`,
  );
  expect(response.status()).toBe(200);
  return response.json();
}
async function enter(
  page: Page,
  accounts: Accounts,
  session?: Interview,
  theme: "light" | "dark" = "light",
) {
  await page
    .context()
    .addCookies((await accounts.owner.api.storageState()).cookies);
  await page.addInitScript((value) => {
    if (!localStorage.getItem("learning-theme"))
      localStorage.setItem("learning-theme", value);
  }, theme);
  const identity = await page.request.get("/api/auth/me");
  expect(identity.status()).toBe(200);
  expect((await identity.json()).id).toBe(accounts.owner.id);
  await page.goto(
    "/interview?legacy=1" + (session ? "&session=" + session.id : ""),
  );
  await expect(
    page.getByRole("heading", { name: "Interview Studio", exact: true }),
  ).toBeVisible();
  if (session)
    await expect(
      page.getByRole("heading", { name: session.title, exact: true }),
    ).toBeVisible();
}
async function write(
  page: Page,
  action: () => Promise<unknown>,
  path: string,
  method = "POST",
  status = 200,
): Promise<Response> {
  const pending = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api" + path &&
      response.request().method() === method,
  );
  await action();
  const response = await pending;
  expect(response.status()).toBe(status);
  return response;
}
async function shot(page: Page, name: string) {
  await mkdir(screenshots, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${screenshots}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}
async function disclosure(scope: Page | Locator, label: string, open = true) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const summary = scope
    .locator("summary")
    .filter({ hasText: new RegExp(`^\\s*${escaped}(?:\\s|$)`) });
  await expect(summary).toHaveCount(1);
  const details = summary.locator("..");
  if (((await details.getAttribute("open")) !== null) !== open)
    await summary.click();
  if (open) await expect(details).toHaveAttribute("open", "");
  else await expect(details).not.toHaveAttribute("open", "");
  return details;
}
async function compactLayout(page: Page, width: number) {
  const avatar = page.getByRole("region", {
    name: "Speaking interviewer",
    exact: true,
  });
  const rail = page.getByRole("complementary", {
    name: "Interview call controls",
    exact: true,
  });
  const main = page.locator(".interview-main-column");
  await expect(avatar).toHaveCount(1);
  const scene = await avatar.locator(".ia-scene").boundingBox();
  expect(scene).not.toBeNull();
  expect(scene!.height).toBeGreaterThan(0);
  expect(scene!.height).toBeLessThanOrEqual(200);
  const railBox = await rail.boundingBox(),
    mainBox = await main.boundingBox();
  expect(railBox).not.toBeNull();
  expect(mainBox).not.toBeNull();
  if (width <= 1250)
    expect(railBox!.y + railBox!.height).toBeLessThanOrEqual(mainBox!.y + 1);
  else {
    expect(await rail.evaluate((node) => getComputedStyle(node).position)).toBe(
      "sticky",
    );
    const top = await rail.evaluate((node) =>
      parseFloat(getComputedStyle(node).top),
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => window.scrollBy(0, 350));
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await expect
      .poll(async () => Math.abs((await rail.boundingBox())!.y - top))
      .toBeLessThanOrEqual(2);
    expect(mainBox!.width).toBeGreaterThanOrEqual(400);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
}
async function openWorkspace(page: Page, mode: "Whiteboard" | "Codebase") {
  await page.getByRole("tab", { name: mode, exact: true }).click();
  const room = page.getByRole("region", {
    name: "Interview whiteboard and codebase",
    exact: true,
  });
  await expect(room).toBeVisible();
  return room;
}
async function genuineScene(page: Page) {
  const host = page
    .getByRole("region", { name: "Speaking interviewer", exact: true })
    .getByRole("img", {
      name: /original 3D interviewer in a head-and-chest call frame$/,
    });
  const canvas = host.locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await expect(canvas).toHaveAttribute("data-renderer", "webgl2");
  await expect(canvas).toHaveAttribute("data-framing", "head-and-chest");
  await expect(
    page.getByText("Original 3D character · device voice", { exact: true }),
  ).toBeVisible();
  const actual = await canvas.evaluate((element) => {
    const node = element as HTMLCanvasElement,
      gl = node.getContext("webgl2");
    return {
      webgl2: !!gl,
      width: gl?.drawingBufferWidth ?? 0,
      height: gl?.drawingBufferHeight ?? 0,
      version: gl?.getParameter(gl.VERSION) as string | null,
    };
  });
  expect(actual.webgl2).toBe(true);
  expect(actual.width).toBeGreaterThan(0);
  expect(actual.height).toBeGreaterThan(0);
  expect(actual.version).toContain("WebGL");
  return actual;
}

for (const width of [1920, 1440, 1024, 390, 320])
  for (const theme of ["light", "dark"] as const)
    test(`${width} ${theme}: guided interview keeps real 3D avatar, captions, tools and mobile controls reachable`, async ({
      page,
      accounts,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const before = await detail(accounts, accounts.layout.id);
      await enter(page, accounts, accounts.layout, theme);
      const capabilities = await genuineScene(page);
      await testInfo.attach("actual-webgl-capability", {
        body: JSON.stringify(capabilities),
        contentType: "application/json",
      });
      const avatar = page.getByRole("region", {
        name: "Speaking interviewer",
        exact: true,
      });
      await expect(
        avatar.locator("details.ia-voice-settings"),
      ).not.toHaveAttribute("open", "");
      await expect(avatar.locator("details.ia-transcript")).not.toHaveAttribute(
        "open",
        "",
      );
      await expect(page.locator(".interview-record")).toHaveCount(0);
      await compactLayout(page, width);
      await disclosure(avatar, "Voice settings");
      await expect(avatar).toContainText(
        "Synthetic character, not a human interviewer",
      );
      await expect(
        avatar.getByText("Synthetic character, not a human interviewer", {
          exact: false,
        }),
      ).toBeVisible();
      await disclosure(avatar, "Voice settings", false);
      await disclosure(avatar, "Interviewer transcript");
      await expect(
        avatar.getByRole("heading", {
          name: "Interviewer caption",
          exact: true,
        }),
      ).toBeVisible();
      await expect(avatar.locator(".ia-caption")).toContainText(
        before.currentQuestion!.prompt,
      );
      await disclosure(avatar, "Interviewer transcript", false);
      await disclosure(page, "Camera & coaching");
      await expect(
        page.getByRole("button", { name: "Enable camera", exact: true }),
      ).toBeDisabled();
      await disclosure(page, "Camera & coaching", false);
      await shot(page, `interview-${width}-${theme}`);
      const room = await openWorkspace(page, "Whiteboard");
      const tabs = page.getByRole("tablist", {
        name: "Answer workspace",
        exact: true,
      });
      const whiteboardTab = tabs.getByRole("tab", {
        name: "Whiteboard",
        exact: true,
      });
      const panelId = await whiteboardTab.getAttribute("aria-controls");
      expect(panelId).toBeTruthy();
      const panel = page.getByRole("tabpanel");
      await expect(panel).toHaveAttribute("id", panelId!);
      await expect(panel).toHaveAttribute(
        "aria-labelledby",
        (await whiteboardTab.getAttribute("id"))!,
      );
      await whiteboardTab.focus();
      await page.keyboard.press("ArrowRight");
      await expect(
        tabs.getByRole("tab", { name: "Codebase", exact: true }),
      ).toBeFocused();
      await expect(
        tabs.getByRole("tab", { name: "Codebase", exact: true }),
      ).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Home");
      await expect(
        tabs.getByRole("tab", { name: "Your explanation", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("End");
      await expect(
        tabs.getByRole("tab", { name: "Codebase", exact: true }),
      ).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      await expect(whiteboardTab).toBeFocused();
      await expect(whiteboardTab).toHaveAttribute("aria-selected", "true");
      expect(await tabs.locator('[role="tab"][tabindex="0"]').count()).toBe(1);
      await expect(
        room.getByRole("img", {
          name: "Interview diagram canvas",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        room.getByRole("button", { name: "Save workspace", exact: true }),
      ).toBeDisabled();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      const mainBounds = await page
        .locator(".interview-main-column")
        .boundingBox();
      expect(mainBounds).not.toBeNull();
      expect(mainBounds!.x).toBeGreaterThanOrEqual(0);
      expect(mainBounds!.x + mainBounds!.width).toBeLessThanOrEqual(width + 1);
      await shot(page, `whiteboard-${width}-${theme}`);
      const after = await detail(accounts, accounts.layout.id);
      expect(after.turnCount).toBe(before.turnCount);
      expect(after.currentQuestion).toEqual(before.currentQuestion);
      expect(after.workspace).toEqual(before.workspace);
    });

test("guided setup is real and missing AI configuration cannot create a successful AI session", async ({
  page,
  accounts,
  observation,
}) => {
  observation.allowWrites = true;
  await enter(page, accounts);
  const config = await (
    await accounts.owner.api.get("/api/interviews/config")
  ).json();
  expect(config.aiAvailable).toBe(false);
  await expect(
    page
      .getByLabel("Experience", { exact: true })
      .locator('option[value="AI"]'),
  ).toBeDisabled();
  await page
    .getByLabel("Session name", { exact: true })
    .fill("QA created guided conversation");
  const response = await write(
    page,
    () =>
      page
        .getByRole("button", { name: "Start interview", exact: true })
        .click(),
    "/interviews/sessions",
  );
  const session = (await response.json()) as Interview;
  accounts.owned.add(session.id);
  expect(session).toMatchObject({
    format: "SIMULATION",
    mode: "GUIDED",
    status: "ACTIVE",
    turnCount: 0,
    currentQuestion: null,
    simulation: { phase: "INTRO", currentRound: 1 },
  });
  expect(session.simulation?.rounds).toHaveLength(3);
  await expect(page).toHaveURL(new RegExp("session=" + session.id));
  await expect(
    page.getByRole("heading", { name: "Meet Mira", exact: true }),
  ).toBeVisible();
  const before = await (
    await accounts.owner.api.get("/api/interviews/sessions")
  ).json();
  const unavailable = await mutate(accounts.owner.api, "/interviews/sessions", {
    title: "Unavailable AI must not appear",
    mode: "AI",
    track: "DESIGN",
    maxTurns: 2,
    aiConsent: true,
    cameraTelemetryConsent: false,
  });
  expect(unavailable.status()).toBe(503);
  expect(
    await (await accounts.owner.api.get("/api/interviews/sessions")).json(),
  ).toEqual(before);
});

test("whiteboard pointer/text notes and multiple source files save to the account and reload unchanged", async ({
  page,
  accounts,
  observation,
}) => {
  observation.allowWrites = true;
  const session = await create(
    accounts,
    "QA whiteboard and source persistence",
  );
  await enter(page, accounts, session);
  let room = await openWorkspace(page, "Whiteboard");
  const board = room.getByRole("img", {
    name: "Interview diagram canvas",
    exact: true,
  });
  await room.getByRole("button", { name: "Pen", exact: true }).click();
  await board.scrollIntoViewIfNeeded();
  await expect(board).toBeInViewport({ ratio: 0.9 });
  const box = (await board.boundingBox())!;
  const start = { x: box.x + box.width * 0.1, y: box.y + box.height * 0.1 };
  const end = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.3 };
  for (const point of [start, end]) {
    expect(
      await board.evaluate((element, location) => {
        const hit = document.elementFromPoint(location.x, location.y);
        return hit === element || (hit !== null && element.contains(hit));
      }, point),
      "The real pointer gesture must reach the visible SVG canvas",
    ).toBe(true);
  }
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(board.locator("g[data-object-id]")).toHaveCount(1);
  await expect(board.locator("g[data-object-id] path")).toHaveCount(1);
  await room.getByText("Keyboard drawing controls", { exact: true }).click();
  await room.getByRole("button", { name: "Text", exact: true }).click();
  await room
    .getByRole("textbox", { name: "Text label", exact: true })
    .fill("API → queue → worker");
  await room.getByRole("button", { name: "Add text", exact: true }).click();
  await room
    .getByRole("textbox", { name: "Diagram notes", exact: true })
    .fill("Private QA diagram: the worker owns bounded retries.");
  expect(
    (await workspace(accounts, session.id)).version,
    "Unsaved drawing stays local",
  ).toBe(0);
  await write(
    page,
    () =>
      room.getByRole("button", { name: "Save workspace", exact: true }).click(),
    `/interviews/sessions/${session.id}/workspace`,
    "PUT",
  );
  const boardSaved = await workspace(accounts, session.id);
  expect(boardSaved.whiteboard.objects).toHaveLength(2);
  expect(boardSaved.whiteboard.objects[0].type).toBe("stroke");
  expect(boardSaved.whiteboard.objects[1]).toMatchObject({
    type: "text",
    text: "API → queue → worker",
  });
  room = await openWorkspace(page, "Codebase");
  await room.getByLabel("New file path", { exact: true }).fill("src/Main.java");
  await room
    .getByRole("combobox", { name: "File language", exact: true })
    .selectOption("JAVA");
  await room.getByRole("button", { name: "Add file", exact: true }).click();
  const source =
    "public class Main { public static void main(String[] args) { System.out.println(42); } }";
  await (
    await editorInput(room, "Interview source src/Main.java")
  ).fill(source);
  await room
    .getByRole("combobox", { name: "File language", exact: true })
    .selectOption("PLAINTEXT");
  await room
    .getByLabel("New file path", { exact: true })
    .fill("notes/review.txt");
  await room.getByRole("button", { name: "Add file", exact: true }).click();
  await (
    await editorInput(room, "Interview source notes/review.txt")
  ).fill("A private codebase note.");
  await room
    .getByRole("combobox", { name: "File language", exact: true })
    .selectOption("JAVASCRIPT");
  await room.getByLabel("New file path", { exact: true }).fill("probe.js");
  await room.getByRole("button", { name: "Add file", exact: true }).click();
  await (
    await editorInput(room, "Interview source probe.js")
  ).fill("console.log(42);");
  const beforeRun = await workspace(accounts, session.id);
  observation.allowPractice = true;
  const executable = room.locator(".code-workbench");
  await executable
    .getByRole("button", { name: "Run current file", exact: true })
    .click();
  const result = executable.locator(".local-result");
  await expect(result.locator(".local-result-title strong")).toHaveText(
    "FINISHED",
    { timeout: 65000 },
  );
  await expect(result.locator(".cw-stdout")).toHaveText("42\n");
  await expect(result).toContainText("LOCAL_UNVERIFIED");
  await expect(result).toContainText(
    "never grant acceptance or a verified badge",
  );
  expect(
    await workspace(accounts, session.id),
    "Running one browser file does not save or verify the codebase",
  ).toEqual(beforeRun);
  expect((await detail(accounts, session.id)).turnCount).toBe(0);
  await shot(page, "codebase-real-javascript-local-unverified");
  await write(
    page,
    () =>
      room.getByRole("button", { name: "Save workspace", exact: true }).click(),
    `/interviews/sessions/${session.id}/workspace`,
    "PUT",
  );
  const saved = await workspace(accounts, session.id);
  expect(saved.files).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: "src/Main.java",
        language: "JAVA",
        content: source,
      }),
      expect.objectContaining({
        path: "notes/review.txt",
        content: "A private codebase note.",
      }),
      expect.objectContaining({
        path: "probe.js",
        language: "JAVASCRIPT",
        content: "console.log(42);",
      }),
    ]),
  );
  expect(saved.files).toHaveLength(3);
  await page.reload();
  room = await openWorkspace(page, "Whiteboard");
  await expect(
    room.getByRole("textbox", { name: "Diagram notes", exact: true }),
  ).toHaveValue(saved.whiteboard.notes);
  room = await openWorkspace(page, "Codebase");
  await room
    .getByRole("button", { name: "src/Main.java", exact: true })
    .click();
  await expectCode(
    await editorInput(room, "Interview source src/Main.java"),
    source,
  );
  expect(await workspace(accounts, session.id)).toEqual(saved);
  await shot(page, "saved-codebase-and-interviewer");
  room = await openWorkspace(page, "Whiteboard");
  await room
    .getByRole("textbox", { name: "Diagram notes", exact: true })
    .fill(saved.whiteboard.notes + " A reviewed transport-race edit.");
  const workspacePath = `/api/interviews/sessions/${session.id}/workspace`;
  let release!: () => void;
  let serverSaved!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    serverSaved = resolve;
  });
  const handler = async (route: Route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    expect(isolatedQa()).toBe(true);
    expect(accounts.owned.has(session.id)).toBe(true);
    expect(new URL(route.request().url()).origin).toBe("http://127.0.0.1:4173");
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    serverSaved();
    await held;
    await route.fulfill({ response });
  };
  await page.route("http://127.0.0.1:4173" + workspacePath, handler);
  try {
    await room
      .getByRole("button", { name: "Save workspace", exact: true })
      .click();
    await reached;
    expect((await workspace(accounts, session.id)).version).toBe(
      saved.version + 1,
    );
    const paused = await write(
      page,
      () => page.getByRole("button", { name: "Pause", exact: true }).click(),
      `/interviews/sessions/${session.id}/pause`,
    );
    expect(await paused.json()).toMatchObject({ status: "PAUSED" });
    await expect(
      page.getByRole("button", { name: "Resume", exact: true }),
    ).toBeVisible();
    const delivered = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === workspacePath &&
        response.request().method() === "PUT",
    );
    release();
    expect((await delivered).status()).toBe(200);
    await expect(
      room.getByText("Whiteboard and files saved to your account.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Resume", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
    expect((await detail(accounts, session.id)).status).toBe("PAUSED");
    await shot(page, "late-workspace-response-preserves-paused-session");
  } finally {
    release();
    await page.unroute("http://127.0.0.1:4173" + workspacePath, handler);
  }
});

test("authored probing and clarification are idempotent and never advance the active question", async ({
  page,
  accounts,
  observation,
}) => {
  observation.allowWrites = true;
  const session = await create(accounts, "QA authored probing");
  await enter(page, accounts, session);
  const reasoning =
    "I would identify the invariant, place writes inside one transaction, test rollback deterministically and explain the monitoring signals.";
  await page
    .getByLabel("Talk through your reasoning", { exact: true })
    .fill(reasoning);
  const conversation = page.getByRole("region", {
    name: "Interviewer follow-up conversation",
    exact: true,
  });
  await expect(
    conversation.getByText("Guided rubric prompts", { exact: true }),
  ).toBeVisible();
  await expect(
    conversation.getByRole("checkbox", { name: /Let the interviewer probe/ }),
  ).not.toBeChecked();
  const response = await write(
    page,
    () =>
      conversation
        .getByRole("button", { name: "Ask a probing question", exact: true })
        .click(),
    `/interviews/sessions/${session.id}/clarifications`,
  );
  const request = response.request().postDataJSON() as Record<string, unknown>;
  let result = await detail(accounts, session.id);
  expect(result.turnCount).toBe(0);
  expect(result.currentQuestion).toEqual(session.currentQuestion);
  expect(result.clarifications).toHaveLength(1);
  expect(result.clarifications![0]).toMatchObject({
    status: "REVIEWED",
    provenance: "GUIDED",
    workspaceVersion: 0,
  });
  expect(
    (
      await mutate(
        accounts.owner.api,
        `/interviews/sessions/${session.id}/clarifications`,
        request,
      )
    ).status(),
  ).toBe(200);
  expect((await detail(accounts, session.id)).clarifications).toHaveLength(1);
  await conversation
    .getByLabel("Ask the interviewer", { exact: true })
    .fill("Should the design work across several application instances?");
  await write(
    page,
    () =>
      conversation
        .getByRole("button", { name: "Ask clarification", exact: true })
        .click(),
    `/interviews/sessions/${session.id}/clarifications`,
  );
  await expect(conversation.locator(".studio-probe-history > li")).toHaveCount(
    2,
  );
  await expect(
    page.getByLabel("Talk through your reasoning", { exact: true }),
  ).toHaveValue(reasoning);
  result = await detail(accounts, session.id);
  expect(result.turnCount).toBe(0);
  expect(
    result.clarifications!.every((reply) => reply.provenance === "GUIDED"),
  ).toBe(true);
  await write(
    page,
    () =>
      page
        .getByRole("button", { name: "Submit for self-review", exact: true })
        .click(),
    `/interviews/sessions/${session.id}/answers`,
  );
  const reviewed = await detail(accounts, session.id);
  expect(reviewed.turnCount).toBe(1);
  expect(reviewed.turns[0].provenance).toBe("GUIDED_SELF_REVIEW");
  expect(
    (
      await mutate(
        accounts.owner.api,
        `/interviews/sessions/${session.id}/clarifications`,
        { ...request, clientRequestId: crypto.randomUUID() },
      )
    ).status(),
  ).toBe(409);
  expect((await detail(accounts, session.id)).turnCount).toBe(1);
  await disclosure(page, "Session record");
  await page
    .locator(".interview-turn")
    .first()
    .locator(":scope > summary")
    .click();
  await expect(page.locator(".interview-feedback .eyebrow")).toHaveText(
    "Guided self-review; no automated assessment",
  );
  await shot(page, "authored-probe-and-self-review");
});

test("workspace CAS conflicts preserve local work and ownership, CSRF and completed-state guards reject writes", async ({
  page,
  accounts,
  observation,
}) => {
  observation.allowWrites = true;
  const session = await create(accounts, "QA workspace isolation", {
    maxTurns: 1,
  });
  await enter(page, accounts, session);
  const room = await openWorkspace(page, "Whiteboard");
  const local = "My local draft survives a concurrent edit.";
  await room
    .getByRole("textbox", { name: "Diagram notes", exact: true })
    .fill(local);
  const path = `/interviews/sessions/${session.id}/workspace`,
    remote = {
      expectedVersion: 0,
      whiteboard: { ...emptyWhiteboard(), notes: "Saved in a second tab" },
      files: [],
    };
  expect((await mutate(accounts.owner.api, path, remote, "PUT")).status()).toBe(
    200,
  );
  await write(
    page,
    () =>
      room.getByRole("button", { name: "Save workspace", exact: true }).click(),
    path,
    "PUT",
    409,
  );
  await expect(room).toContainText("Your local edits are preserved");
  await expect(
    room.getByRole("textbox", { name: "Diagram notes", exact: true }),
  ).toHaveValue(local);
  await expect(
    room.getByRole("button", { name: "Save workspace", exact: true }),
  ).toBeDisabled();
  const saved = await workspace(accounts, session.id);
  expect(saved.whiteboard.notes).toBe(remote.whiteboard.notes);
  expect((await accounts.other.api.get("/api" + path)).status()).toBe(404);
  expect(
    (
      await mutate(
        accounts.other.api,
        path,
        { ...remote, expectedVersion: 1 },
        "PUT",
      )
    ).status(),
  ).toBe(404);
  expect(
    (
      await accounts.owner.api.put("/api" + path, {
        data: { ...remote, expectedVersion: 1 },
      })
    ).status(),
  ).toBe(403);
  expect(await workspace(accounts, session.id)).toEqual(saved);
  const question = session.currentQuestion!;
  expect(
    (
      await mutate(
        accounts.owner.api,
        `/interviews/sessions/${session.id}/answers`,
        {
          clientRequestId: crypto.randomUUID(),
          expectedQuestionId: question.id,
          expectedQuestionPosition: question.position,
          answer:
            "I would identify the invariant and test rollback at the transaction boundary before proposing a change.",
          code: "",
        },
      )
    ).status(),
  ).toBe(200);
  expect(
    (
      await mutate(
        accounts.owner.api,
        path,
        { ...remote, expectedVersion: 1 },
        "PUT",
      )
    ).status(),
  ).toBe(409);
  expect(await workspace(accounts, session.id)).toEqual(saved);
});

test("real local camera inference on a fake no-face video uploads only an explicitly saved numeric aggregate", async ({
  page,
  accounts,
  observation,
}) => {
  test.setTimeout(120000);
  observation.allowWrites = true;
  const session = await create(accounts, "QA local camera provenance", {
    cameraTelemetryConsent: true,
  });
  await enter(page, accounts, session);
  await disclosure(page, "Camera & coaching");
  await expect(
    page.getByRole("button", { name: "Enable camera", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: /Enable local face landmarks/ })
    .check();
  await page
    .getByRole("button", { name: "Enable camera", exact: true })
    .click();
  await expect(
    page.getByText(/Camera on · measurements stay on this device/),
  ).toBeVisible({ timeout: 50000 });
  await expect(page.locator(".camera-stat-grid dd").first()).toHaveText(
    "0% of samples",
    { timeout: 20000 },
  );
  expect((await detail(accounts, session.id)).cameraSummary).toBeNull();
  const response = await write(
    page,
    () =>
      page
        .getByRole("button", { name: "Save aggregate summary", exact: true })
        .click(),
    `/interviews/sessions/${session.id}/camera-summary`,
  );
  const payload = response.request().postDataJSON() as Record<string, unknown>;
  expect(Object.keys(payload).sort()).toEqual(
    [
      "awaySamples",
      "durationSeconds",
      "facePresentSamples",
      "movementEvents",
      "multipleFacesSamples",
      "samples",
    ].sort(),
  );
  for (const count of Object.values(payload))
    expect(typeof count).toBe("number");
  const result = await detail(accounts, session.id);
  expect(result.cameraSummary).toMatchObject({ facePresentSamples: 0 });
  expect(result.cameraSummary!.samples).toBeGreaterThan(0);
  expect(result.turnCount).toBe(0);
  for (const outgoing of observation.payloads) {
    expect(outgoing.body).not.toMatch(
      /data:(?:image|video)|base64|"landmarks"|"pixels"|"frame"/i,
    );
  }
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await disclosure(page, "Camera & coaching");
  await expect(
    page.getByText(/Camera is off while this interview is paused/),
  ).toBeVisible();
  await shot(page, "camera-paused-no-face-aggregate");
});

test("lost browser authentication cannot save and does not erase the private workspace draft", async ({
  page,
  accounts,
  observation,
}) => {
  observation.allowWrites = true;
  const session = await create(accounts, "QA lost-session draft retention");
  await enter(page, accounts, session);
  const room = await openWorkspace(page, "Whiteboard");
  const notes = "Private unsaved draft after cookies are lost.";
  await room
    .getByRole("textbox", { name: "Diagram notes", exact: true })
    .fill(notes);
  await page.context().clearCookies();
  expect(
    (
      await page.request.get(`/api/interviews/sessions/${session.id}/workspace`)
    ).status(),
  ).toBe(401);
  const pending = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `/api/interviews/sessions/${session.id}/workspace` &&
      response.request().method() === "PUT",
  );
  await room
    .getByRole("button", { name: "Save workspace", exact: true })
    .click();
  expect([401, 403]).toContain((await pending).status());
  await expect(
    room.getByRole("textbox", { name: "Diagram notes", exact: true }),
  ).toHaveValue(notes);
  expect((await workspace(accounts, session.id)).version).toBe(0);
});

test("device speech either drives genuine GPU mouth motion or shows an honest unavailable state", async ({
  page,
  accounts,
  observation,
}, testInfo) => {
  observation.allowWrites = true;
  await page.setViewportSize({ width: 1920, height: 1200 });
  await enter(page, accounts, accounts.layout);
  await genuineScene(page);
  const capabilities = await page.evaluate(async () => {
    if (
      !("speechSynthesis" in window) ||
      !("SpeechSynthesisUtterance" in window)
    )
      return { supported: false, voices: 0 };
    const count = () =>
      speechSynthesis
        .getVoices()
        .filter(
          (voice) => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang),
        ).length;
    if (count()) return { supported: true, voices: count() };
    return new Promise<{ supported: boolean; voices: number }>((resolve) => {
      const finish = () => {
        speechSynthesis.removeEventListener("voiceschanged", changed);
        clearTimeout(timer);
        resolve({ supported: true, voices: count() });
      };
      const changed = () => {
        if (count()) finish();
      };
      const timer = setTimeout(finish, 3000);
      speechSynthesis.addEventListener("voiceschanged", changed);
    });
  });
  await testInfo.attach("actual-device-speech-capability", {
    body: JSON.stringify(capabilities),
    contentType: "application/json",
  });
  const avatar = page.getByRole("region", {
    name: "Speaking interviewer",
    exact: true,
  });
  await avatar.scrollIntoViewIfNeeded();
  const canvas = avatar.locator('canvas[data-renderer="webgl2"]');
  const speak = avatar.getByRole("button", {
    name: /^(Start spoken interview|Read current turn)$/,
  });
  await expect(avatar.locator(".ia-status")).toHaveText("Ready to listen");
  async function unavailable(reason: string, started: boolean) {
    await expect
      .poll(() =>
        page.evaluate(() => Boolean(window.speechSynthesis?.speaking)),
      )
      .toBe(false);
    await expect(canvas).toHaveAttribute("data-speaking", "false");
    await expect
      .poll(async () => Number(await canvas.getAttribute("data-mouth-open")))
      .toBeCloseTo(0.011, 4);
    await disclosure(avatar, "Interviewer transcript");
    await expect(avatar.locator(".ia-caption")).toContainText(
      accounts.layout.currentQuestion!.prompt,
    );
    const notice = (await avatar.locator(".ia-notice").allTextContents()).join(
      " ",
    );
    expect(notice).toMatch(/Captions|captions/);
    if (started)
      await avatar
        .getByRole("button", { name: "Stop voice", exact: true })
        .click();
    await expect(
      avatar.getByRole("button", { name: "Stop voice", exact: true }),
    ).toBeDisabled();
    await expect(
      avatar.getByRole("button", {
        name: "Start spoken interview",
        exact: true,
      }),
    ).toHaveCount(1);
    const unchanged = await detail(accounts, accounts.layout.id);
    expect(unchanged.turnCount).toBe(0);
    expect(unchanged.currentQuestion).toEqual(accounts.layout.currentQuestion);
    await testInfo.attach("device-speech-outcome", {
      body: JSON.stringify({
        speechEngine: "UNAVAILABLE",
        mouthMotionVerified: false,
        reason,
        notice,
      }),
      contentType: "application/json",
    });
    await shot(page, "device-voice-unavailable-captions-closed-mouth");
  }
  if (capabilities.voices === 0) {
    await expect(speak).toBeDisabled();
    await unavailable(
      capabilities.supported
        ? "no installed local English voice"
        : "native speech is unsupported",
      false,
    );
    return;
  }
  expect(await page.evaluate(() => speechSynthesis.speaking)).toBe(false);
  await expect(speak).toBeEnabled();
  await speak.click();
  await expect
    .poll(
      async () => {
        if ((await canvas.getAttribute("data-speaking")) === "true")
          return "SPEAKING";
        const notice = (
          await avatar.locator(".ia-notice").allTextContents()
        ).join(" ");
        return /The device voice (?:could not read this turn|stopped responding)|Device speech is unavailable/.test(
          notice,
        )
          ? "UNAVAILABLE"
          : "PENDING";
      },
      {
        timeout: 15000,
        message:
          "Actual native speech must either start or display its explicit failure state",
      },
    )
    .toMatch(/^(SPEAKING|UNAVAILABLE)$/);
  if ((await canvas.getAttribute("data-speaking")) !== "true") {
    await unavailable("native speech could not start", true);
    return;
  }
  const poses = await canvas.evaluate(async (element) => {
    const samples: number[] = [],
      until = performance.now() + 1400;
    await new Promise<void>((resolve) => {
      const read = () => {
        const amount = Number(element.getAttribute("data-mouth-open"));
        if (
          element.getAttribute("data-speaking") === "true" &&
          Number.isFinite(amount)
        )
          samples.push(amount);
        if (performance.now() >= until) resolve();
        else requestAnimationFrame(read);
      };
      requestAnimationFrame(read);
    });
    return samples;
  });
  expect(poses.filter((pose) => pose > 0.0111).length).toBeGreaterThanOrEqual(
    3,
  );
  expect(
    new Set(poses).size,
    "Multiple actual GPU draw poses vary during real speech",
  ).toBeGreaterThanOrEqual(3);
  await testInfo.attach("actual-gpu-speaking-poses", {
    body: JSON.stringify({
      count: poses.length,
      minimum: Math.min(...poses),
      maximum: Math.max(...poses),
      distinct: new Set(poses).size,
    }),
    contentType: "application/json",
  });
  await expect(canvas).toHaveAttribute("data-speaking", "true");
  await expect
    .poll(async () => Number(await canvas.getAttribute("data-mouth-open")))
    .toBeGreaterThan(0.0111);
  await shot(page, "real-device-speech-gpu-mouth-pose");
  await avatar.getByRole("button", { name: "Stop voice", exact: true }).click();
  await expect(canvas).toHaveAttribute("data-speaking", "false");
  await expect
    .poll(async () => Number(await canvas.getAttribute("data-mouth-open")))
    .toBeCloseTo(0.011, 4);
  await expect
    .poll(() => page.evaluate(() => speechSynthesis.speaking))
    .toBe(false);
  await speak.click();
  await expect(canvas).toHaveAttribute("data-speaking", "true", {
    timeout: 15000,
  });
  await avatar.getByRole("button", { name: "Mute voice", exact: true }).click();
  await expect(
    avatar.getByRole("button", { name: "Unmute voice", exact: true }),
  ).toBeVisible();
  await expect(speak).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => speechSynthesis.speaking))
    .toBe(false);
  await expect(canvas).toHaveAttribute("data-speaking", "false");
  await avatar
    .getByRole("button", { name: "Unmute voice", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => speechSynthesis.speaking))
    .toBe(false);
  await speak.click();
  await expect(canvas).toHaveAttribute("data-speaking", "true", {
    timeout: 15000,
  });
  await write(
    page,
    () => page.getByRole("button", { name: "Pause", exact: true }).click(),
    `/interviews/sessions/${accounts.layout.id}/pause`,
  );
  await expect(avatar.locator(".ia-status")).toHaveText("Interview paused");
  await expect
    .poll(() => page.evaluate(() => speechSynthesis.speaking))
    .toBe(false);
  await write(
    page,
    () => page.getByRole("button", { name: "Resume", exact: true }).click(),
    `/interviews/sessions/${accounts.layout.id}/resume`,
  );
  await expect(avatar.locator(".ia-status")).toHaveText("Ready to listen");
  await expect
    .poll(() => page.evaluate(() => speechSynthesis.speaking))
    .toBe(false);
  await expect(canvas).toHaveAttribute("data-speaking", "false");
  await expect
    .poll(async () => Number(await canvas.getAttribute("data-mouth-open")))
    .toBeCloseTo(0.011, 4);
  expect((await detail(accounts, accounts.layout.id)).turnCount).toBe(0);
  await testInfo.attach("device-speech-outcome", {
    body: JSON.stringify({
      speechEngine: "AVAILABLE",
      mouthMotionVerified: true,
      reason: "actual native speech and changing GPU draw poses observed",
    }),
    contentType: "application/json",
  });
});
