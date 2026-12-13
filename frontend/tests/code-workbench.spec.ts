import {
  expect,
  test as base,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import { editorInput, expectCode } from "./helpers/editor-input";

type Learner = { api: APIRequestContext; email: string };
type AuthoredItem = { id: string; title: string; referenceCode: string };
const catalogue = JSON.parse(
  await readFile(
    new URL("../../content/catalogue.json", import.meta.url),
    "utf8",
  ),
) as { items: AuthoredItem[] };
const sql = catalogue.items.find((item) => item.id === "sql-quiet-customers")!;
const password = "WorkbenchJourney!2026";
const screenshots = "test-results/screenshots/code-workbench";
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);

const test = base.extend<object, { ideLearner: Learner }>({
  ideLearner: [
    async ({ playwright }, use) => {
      expect(process.env.QUAVIK_IDE_QA).toBe("true");
      expect(
        process.env.UI_BASE_URL,
        "Workbench writes require the isolated preview",
      ).toBe("http://127.0.0.1:4173");
      const apiUrl = process.env.QA_API_URL ?? "http://127.0.0.1:8081";
      expect(
        apiUrl,
        "Fixtures must never reach the retained application database",
      ).toBe("http://127.0.0.1:8081");
      const api = await playwright.request.newContext({ baseURL: apiUrl });
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      try {
        for (const transport of [api, ui]) {
          const config = await transport.get("/api/config");
          expect(config.status()).toBe(200);
          expect((await config.json()).development).toBe(true);
        }
        const suffix = `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
        const email = `workbench-qa-${suffix}@example.test`;
        const registered = await mutate(api, "/auth/register", "POST", {
          email,
          password,
          displayName: "Synthetic Workbench Learner",
          timezone: "UTC",
        });
        expect(registered.status()).toBe(200);
        const token = (await registered.json()).developmentVerificationToken;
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

async function authenticate(page: Page, learner: Learner) {
  expect(process.env.UI_BASE_URL).toBe("http://127.0.0.1:4173");
  await page.context().addCookies((await learner.api.storageState()).cookies);
  await page.goto("/dashboard");
  const response = await page.request.get("/api/auth/me");
  expect(response.status()).toBe(200);
  expect((await response.json()).email).toBe(learner.email);
}

async function editor(page: Page) {
  const workbench = page.locator(".code-workbench").filter({ visible: true });
  await expect(workbench).toHaveCount(1);
  await expect(workbench.locator(".monaco-editor")).toBeVisible();
  return workbench;
}

async function textEditor(workbench: Locator, label = "Source code") {
  return editorInput(workbench, label);
}

async function chooseLanguage(
  page: Page,
  workbench: Locator,
  query: string,
  id: string,
) {
  await workbench.getByRole("combobox", { name: /^Language:/ }).click();
  await page
    .getByRole("searchbox", { name: "Search languages", exact: true })
    .fill(query);
  const option = page
    .getByRole("listbox", { name: "Language options", exact: true })
    .getByRole("option")
    .filter({ has: page.getByText(id, { exact: true }) });
  await expect(option).toHaveCount(1);
  await option.click();
}

async function capture(page: Page, name: string, fullPage = true) {
  await mkdir(screenshots, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `${screenshots}/${name}.png`,
    fullPage,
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
    workbenches: [
      ...document.querySelectorAll<HTMLElement>(".code-workbench"),
    ].map((element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right };
    }),
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width + 1);
  for (const box of layout.workbenches) {
    expect(box.left).toBeGreaterThanOrEqual(-1);
    expect(box.right).toBeLessThanOrEqual(layout.width + 1);
  }
}

const observations = new WeakMap<
  Page,
  { errors: string[]; writes: string[]; attempts: string[] }
>();
test.beforeEach(async ({ page }) => {
  const observed = {
    errors: [] as string[],
    writes: [] as string[],
    attempts: [] as string[],
  };
  observations.set(page, observed);
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/attempts" &&
      request.method() === "POST"
    )
      observed.attempts.push(request.url());
  });
});
test.afterEach(async ({ page }) => {
  const observed = observations.get(page)!;
  expect(observed.errors).toEqual([]);
  expect(observed.writes).toEqual([]);
  expect(
    observed.attempts,
    "Browser-local runs and editing must not create hosted submissions",
  ).toEqual([]);
});

test.describe("visitor workbenches", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      if (readMethods.has(request.method())) return route.continue();
      observations
        .get(page)!
        .writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
      return route.abort("blockedbyclient");
    });
  });

  test("the Java workbench has real editor controls, independent scratch tabs and reversible full screen", async ({
    page,
  }) => {
    await page.goto("/content/dsa-window-sum");
    const workbench = await editor(page);
    await expect(
      workbench.locator('.code-editor[data-language="java"]'),
    ).toBeVisible();
    await expect(
      workbench.getByRole("combobox", { name: /^Language:/ }),
    ).toHaveCount(1);
    const full = workbench.getByRole("button", {
      name: "Enter full screen",
      exact: true,
    });
    await full.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("dialog", {
        name: "Full screen code workspace",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      workbench.getByRole("button", { name: "Exit full screen", exact: true }),
    ).toBeFocused();
    const splitter = workbench.getByRole("separator", {
      name: "Resize code and input panels",
      exact: true,
    });
    const previousSplit = Number(await splitter.getAttribute("aria-valuenow"));
    const previousWidth = (await workbench
      .locator(".cw-code-pane")
      .boundingBox())!.width;
    await splitter.focus();
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(async () => Number(await splitter.getAttribute("aria-valuenow")))
      .toBeGreaterThan(previousSplit);
    await expect
      .poll(
        async () =>
          (await workbench.locator(".cw-code-pane").boundingBox())!.width,
      )
      .toBeGreaterThan(previousWidth + 1);
    await capture(page, "fullscreen-editor-desktop-dark", false);
    await page.keyboard.press("Escape");
    await expect(full).toBeFocused();
    await expect(
      page.getByRole("dialog", {
        name: "Full screen code workspace",
        exact: true,
      }),
    ).toHaveCount(0);
    const source = await textEditor(workbench);
    const primary =
      'public class Main { public static void main(String[] args) { System.out.println("primary draft"); } }';
    await source.fill(primary);
    await workbench.locator('summary[aria-label="Editor settings"]').click();
    await workbench
      .getByRole("checkbox", { name: "Wrap long lines", exact: true })
      .uncheck();
    await expect(
      workbench.getByRole("checkbox", { name: "Wrap long lines", exact: true }),
    ).not.toBeChecked();
    await workbench
      .getByRole("button", { name: "Increase editor font size", exact: true })
      .click();
    await expect(workbench.locator(".view-lines").first()).toHaveCSS(
      "font-size",
      "13px",
    );
    await workbench
      .getByRole("button", { name: "Decrease editor font size", exact: true })
      .click();
    await workbench
      .getByRole("checkbox", { name: "Wrap long lines", exact: true })
      .check();
    await workbench.locator('summary[aria-label="Editor settings"]').click();
    await expect(
      workbench.getByRole("button", {
        name: /Use (accessible text|Monaco) editor/,
      }),
    ).toHaveCount(0);
    await expect(workbench.locator(".monaco-editor")).toBeVisible();
    await textEditor(workbench);
    await expectCode(source, primary);
    await workbench
      .getByRole("button", { name: "New code tab", exact: true })
      .click();
    await expect(
      workbench.getByRole("tab", { name: "Code 2", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    const code1 = workbench.getByRole("tab", { name: "Code 1", exact: true });
    const code2 = workbench.getByRole("tab", { name: "Code 2", exact: true });
    await code2.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(code1).toHaveAttribute("aria-selected", "true");
    await expect(code1).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(code2).toHaveAttribute("aria-selected", "true");
    await expect(code2).toBeFocused();
    const scratch = await textEditor(workbench);
    await scratch.fill("class ScratchOnly { /* never replaces Code 1 */ }");
    await workbench.getByRole("tab", { name: "Code 1", exact: true }).click();
    await expectCode(await textEditor(workbench), primary);
    await workbench.getByRole("tab", { name: "Code 2", exact: true }).click();
    await expectCode(
      await textEditor(workbench),
      "class ScratchOnly { /* never replaces Code 1 */ }",
    );
    page.once("dialog", (dialog) => dialog.accept());
    await workbench
      .getByRole("button", { name: "Close Code 2", exact: true })
      .click();
    await expect(
      workbench.getByRole("tab", { name: "Code 2", exact: true }),
    ).toHaveCount(0);
    await expectCode(await textEditor(workbench), primary);
    const answer = page.locator("details.exercise-answer");
    await answer.locator(":scope > summary").click();
    await expect(
      answer.getByRole("button", { name: "Submit", exact: true }),
    ).toBeDisabled();
    await answer.locator(":scope > summary").click();
    await capture(page, "java-controls-desktop-dark");
  });

  test("SQL output comes from genuine samples, becomes stale on edit and rejects writes", async ({
    page,
  }) => {
    test.setTimeout(180000);
    await page.addInitScript(() =>
      localStorage.setItem("learning-theme", "light"),
    );
    await page.goto("/content/" + sql.id);
    const answer = page.locator("details.exercise-answer");
    await answer.locator(":scope > summary").click();
    const workbench = answer.locator(".code-workbench");
    await expect(workbench.locator(".monaco-editor")).toBeVisible();
    const source = await textEditor(workbench);
    const result = workbench.locator(".local-result");
    await source.fill(sql.referenceCode);
    await workbench
      .getByRole("button", { name: "Check examples", exact: true })
      .click();
    await expect(result.locator("strong").first()).toHaveText(
      "SAMPLES PASSED",
      { timeout: 65000 },
    );
    await expect(
      workbench.getByRole("region", { name: "Output", exact: true }),
    ).toBeVisible();
    await expect(result).toContainText("Sample 1: passed");
    await expect(result).toContainText("LOCAL_UNVERIFIED");
    await source.fill("SELECT 0");
    await expect(result.locator(".local-stale")).toContainText(
      "Run again to test the current version",
    );
    await workbench
      .getByRole("button", { name: "Check examples", exact: true })
      .click();
    await expect(result.locator("strong").first()).toHaveText("WRONG ANSWER", {
      timeout: 65000,
    });
    await expect(result.locator(".local-stale")).toHaveCount(0);
    await expect(result).toContainText("Sample 1: failed");
    await source.fill("DELETE FROM customers");
    await workbench
      .getByRole("button", { name: "Check examples", exact: true })
      .click();
    await expect(result.locator("strong").first()).toHaveText("RUNTIME ERROR", {
      timeout: 65000,
    });
    await expect(result).toContainText(/read.only|select|unsupported/i);
    await expect(
      workbench.getByRole("button", { name: "Upload input", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Submit", exact: true }),
    ).toBeDisabled();
    await capture(page, "sql-genuine-output-desktop-light");
  });

  test("lesson and design source stay non-executable while guest lab editing requires sign-in", async ({
    page,
  }) => {
    for (const surface of [
      {
        url: "/content/lesson-collections",
        language: "java",
        label: "Lesson Java source",
      },
      {
        url: "/content/design-booking-desk",
        language: "markdown",
        label: "Design answer",
      },
    ]) {
      await page.goto(surface.url);
      if (surface.url === "/content/lesson-collections")
        await page
          .getByRole("button", { name: "Open Java scratchpad", exact: true })
          .click();
      const workbench = await editor(page);
      await expect(
        workbench.locator(`.code-editor[data-language="${surface.language}"]`),
      ).toBeVisible();
      await expect(
        workbench.getByRole("button", { name: "Run code", exact: true }),
      ).toBeDisabled();
      await expect(
        workbench.getByRole("region", { name: "Output", exact: true }),
      ).toContainText(/source|project|text|scratchpad|local|build/i);
      await expect(
        workbench.getByRole("button", { name: "New code tab", exact: true }),
      ).toHaveCount(0);
      const source = await textEditor(workbench, surface.label);
      await expect.poll(async () => source.isEditable()).toBe(true);
      await capture(
        page,
        surface.language === "markdown"
          ? "design-source-only"
          : "lesson-source-only",
      );
    }
    await page.goto("/labs/the-last-seat");
    await page.getByRole("button", { name: /05.*Fix/ }).click();
    const gate = page.locator(".error-state").filter({
      has: page.getByRole("heading", { name: "Access needed", exact: true }),
    });
    await expect(gate).toBeVisible();
    await expect(
      gate.getByRole("link", { name: "Sign in", exact: true }),
    ).toHaveAttribute("href", "/login");
    await expect(page.locator(".code-workbench")).toHaveCount(0);
    await capture(page, "guest-lab-sign-in");
  });

  test("the workbench fits desktop, tablet and narrow screens in both themes", async ({
    page,
  }) => {
    await page.goto("/content/dsa-window-sum");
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
        const workbench = await editor(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(
          workbench.getByRole("region", { name: "Input", exact: true }),
        ).toBeVisible();
        await expect(
          workbench.getByRole("region", { name: "Output", exact: true }),
        ).toBeVisible();
        await expect(
          workbench.getByRole("button", {
            name: "Run code",
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          workbench.getByRole("button", {
            name: "Enter full screen",
            exact: true,
          }),
        ).toBeVisible();
        await bounded(page);
        await capture(page, `${viewport.name}-${theme}`);
      }
  });
});

test.describe("isolated private workbenches", () => {
  test.skip(
    process.env.QUAVIK_IDE_QA !== "true",
    "Saved drafts require explicit disposable QA opt-in (4173/8081).",
  );

  test("private snippets run genuine uploaded input and preserve primary source across languages and scratch tabs", async ({
    page,
    ideLearner,
  }) => {
    test.setTimeout(150000);
    await authenticate(page, ideLearner);
    await page.goto("/code-workspace");
    await page
      .getByRole("button", { name: "New snippet", exact: true })
      .click();
    const workbench = await editor(page);
    await chooseLanguage(page, workbench, "JavaScript", "javascript");
    const title = "Workbench primary " + Date.now();
    await page.getByLabel("Snippet title", { exact: true }).fill(title);
    const primary = "console.log(stdin.trim().toUpperCase());";
    await (await textEditor(workbench, "Snippet code")).fill(primary);
    const stdin = workbench.getByRole("textbox", {
      name: "Local standard input",
      exact: true,
    });
    await stdin.fill("typed input");
    await workbench
      .getByLabel("Input text file", { exact: true })
      .setInputFiles({
        name: "synthetic-input.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("uploaded input\n"),
      });
    await expect(stdin).toHaveValue("uploaded input\n");
    await workbench
      .getByLabel("Input text file", { exact: true })
      .setInputFiles({
        name: "too-large.txt",
        mimeType: "text/plain",
        buffer: Buffer.alloc(32769, 65),
      });
    await expect(workbench).toContainText(
      "Input files must be 32 KiB or smaller",
    );
    await expect(stdin).toHaveValue("uploaded input\n");
    await workbench
      .getByRole("button", { name: "Run code", exact: true })
      .click();
    const result = workbench.locator(".local-result");
    await expect(result.locator("strong").first()).toHaveText("FINISHED", {
      timeout: 65000,
    });
    await expect(result.locator(".cw-stdout")).toHaveText("UPLOADED INPUT\n");
    await expect(result).toContainText("LOCAL_UNVERIFIED");
    page.once("dialog", (dialog) => dialog.accept());
    await workbench
      .getByRole("button", { name: "Reset input", exact: true })
      .click();
    await expect(stdin).toHaveValue("");
    await expect(result.locator(".local-stale")).toBeVisible();
    await expectCode(await textEditor(workbench, "Snippet code"), primary);
    await chooseLanguage(page, workbench, "Rust", "rust");
    const rust = 'fn main() { println!("syntax editing only"); }';
    await (await textEditor(workbench, "Snippet code")).fill(rust);
    await expect(
      workbench.getByRole("button", { name: "Run code", exact: true }),
    ).toBeDisabled();
    await expect(
      workbench.getByRole("region", { name: "Output", exact: true }),
    ).toContainText("A compiler runtime is not installed for it");
    await chooseLanguage(page, workbench, "JavaScript", "javascript");
    await expectCode(await textEditor(workbench, "Snippet code"), primary);
    await expect(page.getByLabel("Snippet title", { exact: true })).toHaveValue(
      title,
    );
    await workbench
      .getByRole("button", { name: "New code tab", exact: true })
      .click();
    await (
      await textEditor(workbench, "Snippet code")
    ).fill('console.log("BROWSER_ONLY_SCRATCH");');
    const pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/workspace/snippets" &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Save snippet", exact: true })
      .click();
    const saved = await pending;
    expect(saved.status()).toBe(200);
    const record = await saved.json();
    expect(record).toMatchObject({
      title,
      code: primary,
      language: "JAVASCRIPT",
    });
    await expect(page.locator(".ps-editor")).toBeVisible();
    await expect(
      page.getByRole("status").filter({
        hasText:
          "Current language saved. Other language drafts are still open and have not been overwritten.",
      }),
    ).toBeVisible();
    await expect(
      page.getByText(/Other unsaved language drafts:/),
    ).toContainText("Rust");
    await workbench.getByRole("tab", { name: "Code 1", exact: true }).click();
    await chooseLanguage(page, workbench, "Rust", "rust");
    await expectCode(await textEditor(workbench, "Snippet code"), rust);
    // Reload deliberately, retaining the browser's independent unsaved-language buffers.
    page.once("dialog", (dialog) => dialog.accept());
    await page.reload();
    const reopened = await editor(page);
    await reopened.getByRole("tab", { name: "Code 1", exact: true }).click();
    await expectCode(await textEditor(reopened, "Snippet code"), rust);
    await chooseLanguage(page, reopened, "JavaScript", "javascript");
    await reopened.getByRole("tab", { name: "Code 1", exact: true }).click();
    await expectCode(await textEditor(reopened, "Snippet code"), primary);
    const retained = await ideLearner.api.get(
      `/api/workspace/snippets/${record.id}`,
    );
    expect(retained.status()).toBe(200);
    expect(await retained.json()).toMatchObject({
      code: primary,
      language: "JAVASCRIPT",
    });
    await capture(page, "private-snippet-persisted");
  });

  test("versioned exercise answers and permitted lab source keep their separate save boundaries", async ({
    page,
    ideLearner,
  }) => {
    await authenticate(page, ideLearner);
    await page.goto("/content/dsa-window-sum");
    const answer = page.locator("details.exercise-answer");
    await answer.locator(":scope > summary").click();
    const workbench = answer.locator(".code-workbench");
    await expect(workbench.locator(".monaco-editor")).toBeVisible();
    const primary =
      'public class Solution { public static String solve(String input) { return "ACCOUNT_PRIMARY_DRAFT"; } }';
    await (await textEditor(workbench)).fill(primary);
    await expect(
      workbench.getByRole("button", { name: "New code tab", exact: true }),
    ).toHaveCount(0);
    let pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/drafts/dsa-window-sum" &&
        response.request().method() === "PUT",
    );
    await answer
      .getByRole("button", { name: "Save exercise answer", exact: true })
      .click();
    expect((await pending).status()).toBe(200);
    let retained = await ideLearner.api.get("/api/drafts/dsa-window-sum");
    expect(retained.status()).toBe(200);
    expect((await retained.json()).code).toBe(primary);
    await page.reload();
    await answer.locator(":scope > summary").click();
    const reopened = answer.locator(".code-workbench");
    await expect(reopened.locator(".monaco-editor")).toBeVisible();
    await reopened.getByRole("tab", { name: "Code 1", exact: true }).click();
    await expectCode(await textEditor(reopened), primary);
    await page.goto("/labs/the-last-seat");
    await page.getByRole("button", { name: /05.*Fix/ }).click();
    const lab = await editor(page);
    const field = await textEditor(lab, "Permitted Java source");
    const code =
      (await field.inputValue()) +
      "\n// Synthetic QA private draft; no evaluator has run.\n";
    await field.fill(code);
    pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/drafts/the-last-seat" &&
        response.request().method() === "PUT",
    );
    await page
      .getByRole("button", { name: "Save code draft", exact: true })
      .click();
    expect((await pending).status()).toBe(200);
    retained = await ideLearner.api.get("/api/drafts/the-last-seat");
    expect(retained.status()).toBe(200);
    expect((await retained.json()).code).toBe(code);
    await expect(
      lab.getByRole("button", { name: "Run code", exact: true }),
    ).toBeDisabled();
    await expect(lab.locator(".local-result")).toHaveCount(0);
    const attempts = await ideLearner.api.get("/api/attempts");
    expect(attempts.status()).toBe(200);
    expect(await attempts.json()).toEqual([]);
  });

  test("interview scratchpad code persists independently of reasoning without fake execution", async ({
    page,
    ideLearner,
  }) => {
    await authenticate(page, ideLearner);
    await page.goto("/interview");
    await page
      .getByLabel("Session name", { exact: true })
      .fill("Workbench guided interview");
    await page
      .getByLabel("Interview focus", { exact: true })
      .selectOption("BACKEND");
    await page.getByLabel("Questions", { exact: true }).selectOption("2");
    await page
      .getByRole("button", { name: "Start interview", exact: true })
      .click();
    await expect(page).toHaveURL(/session=/);
    const id = new URL(page.url()).searchParams.get("session")!;
    const reasoning =
      "I would reproduce the boundary with deterministic fixtures, keep the change small, and distinguish test facts from design tradeoffs.";
    const code =
      "class InterviewNotes { /* Source only; this does not prove correctness. */ }";
    await page
      .getByLabel("Talk through your reasoning", { exact: true })
      .fill(reasoning);
    await page
      .getByRole("tab", { name: "Java scratchpad", exact: true })
      .click();
    const workbench = await editor(page);
    await (await textEditor(workbench, "Interview Java scratchpad")).fill(code);
    await expect(
      workbench.getByRole("button", { name: "Run code", exact: true }),
    ).toBeDisabled();
    const pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          `/api/interviews/sessions/${id}/draft` &&
        response.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    expect((await pending).status()).toBe(200);
    await expect(
      page.getByText("Draft saved to your account.", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByLabel("Talk through your reasoning", { exact: true }),
    ).toHaveValue(reasoning);
    await page
      .getByRole("tab", { name: "Java scratchpad", exact: true })
      .click();
    const reopened = await editor(page);
    await expectCode(
      await textEditor(reopened, "Interview Java scratchpad"),
      code,
    );
    const saved = await ideLearner.api.get(`/api/interviews/sessions/${id}`);
    expect(saved.status()).toBe(200);
    expect((await saved.json()).draft).toMatchObject({
      answer: reasoning,
      code,
    });
    await expect(reopened.locator(".local-result")).toHaveCount(0);
    await capture(page, "interview-source-only");
  });

  test("the administrator sees matching authoring workbenches without changing published content", async ({
    page,
    playwright,
    ideLearner,
  }) => {
    expect(ideLearner.email).toContain("workbench-qa-");
    const api = await playwright.request.newContext({
      baseURL: "http://127.0.0.1:8081",
    });
    try {
      const config = await api.get("/api/config");
      expect((await config.json()).development).toBe(true);
      expect(
        (
          await mutate(api, "/auth/login", "POST", {
            email: "admin@quavik.local",
            password: "AdminQuavik!2026",
            adminOnly: true,
          })
        ).status(),
      ).toBe(200);
      await page.context().addCookies((await api.storageState()).cookies);
      const me = await page.request.get("/api/auth/me");
      expect(me.status()).toBe(200);
      expect((await me.json()).role).toBe("ADMIN");
      await page.route("**/api/**", async (route) => {
        if (readMethods.has(route.request().method())) return route.continue();
        observations
          .get(page)!
          .writes.push(
            `${route.request().method()} ${new URL(route.request().url()).pathname}`,
          );
        return route.abort("blockedbyclient");
      });
      await page.goto("/admin?section=content");
      const item = catalogue.items.find(
        (candidate) => candidate.id === "dsa-window-sum",
      )!;
      await page
        .locator(".studio-content-card")
        .filter({
          has: page.getByRole("heading", { name: item.title, exact: true }),
        })
        .click();
      const content = page.getByRole("region", {
        name: "Content editor",
        exact: true,
      });
      for (const name of ["Starter code", "Reviewed reference code"]) {
        const field = content
          .locator(".studio-code-field")
          .filter({ has: page.getByRole("heading", { name, exact: true }) });
        const workbench = field.locator(".code-workbench");
        await expect(workbench.locator(".monaco-editor")).toBeVisible();
        await expect(
          workbench.getByRole("button", { name: "Run code", exact: true }),
        ).toBeDisabled();
        await expect((await textEditor(workbench, name)).surface).toBeVisible();
      }
      await capture(page, "admin-authoring-workbenches");
      await content
        .getByRole("button", { name: "Open reference preflight", exact: true })
        .click();
      const preflight = content.locator(
        ".studio-reference-preflight .code-workbench",
      );
      await expect(preflight.locator(".monaco-editor")).toBeVisible();
      await expect(
        preflight.getByRole("region", { name: "Input", exact: true }),
      ).toBeVisible();
      await expect(
        preflight.getByRole("region", { name: "Output", exact: true }),
      ).toBeVisible();
      await expect(
        preflight.getByRole("button", {
          name: "Run code",
          exact: true,
        }),
      ).toBeEnabled();
      await expect(
        preflight.getByRole("button", { name: "New code tab", exact: true }),
      ).toHaveCount(0);
      await expect
        .poll(async () =>
          (
            await textEditor(preflight, "Reference preflight source")
          ).isEditable(),
        )
        .toBe(true);
      await preflight.screenshot({
        path: `${screenshots}/admin-reference-preflight.png`,
        animations: "disabled",
      });
    } finally {
      await api.dispose();
    }
  });
});
