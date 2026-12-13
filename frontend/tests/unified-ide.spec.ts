import {
  expect,
  test as base,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { getLanguageStarter } from "../src/language-templates";
import { editorInput, expectCode } from "./helpers/editor-input";

const languageIds = [
  "java",
  "python",
  "javascript",
  "typescript",
  "sql",
  "c",
  "cpp",
  "csharp",
  "go",
  "rust",
  "kotlin",
  "swift",
  "php",
  "ruby",
  "shell",
  "html",
  "css",
  "json",
  "markdown",
];
const runtimeIds = new Set([
  "java",
  "python",
  "javascript",
  "typescript",
  "sql",
]);
const password = "UnifiedIdeJourney!2026";
const screenshots = "test-results/screenshots/unified-ide";
type Learner = { api: APIRequestContext; email: string; id: string };
const test = base.extend<object, { learner: Learner }>({
  learner: [
    async ({ playwright }, use) => {
      expect(process.env.QUAVIK_IDE_QA).toBe("true");
      expect(
        process.env.UI_BASE_URL,
        "Writing journeys require isolated preview 4173",
      ).toBe("http://127.0.0.1:4173");
      const apiUrl = process.env.QA_API_URL ?? "http://127.0.0.1:8081";
      expect(apiUrl).toBe("http://127.0.0.1:8081");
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
        const email = `unified-ide-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.test`;
        const registration = await mutate(api, "/auth/register", "POST", {
          email,
          password,
          displayName: "Synthetic Unified IDE Learner",
          timezone: "UTC",
        });
        expect(registration.status()).toBe(200);
        const token = (await registration.json()).developmentVerificationToken;
        expect(typeof token).toBe("string");
        expect(
          (await mutate(api, "/auth/verify", "POST", { token })).status(),
        ).toBe(200);
        const login = await mutate(api, "/auth/login", "POST", {
          email,
          password,
        });
        expect(login.status()).toBe(200);
        await use({ api, email, id: (await login.json()).id });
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
  const csrf = await (await api.get("/api/auth/csrf")).json();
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
  const me = await page.request.get("/api/auth/me");
  expect(me.status()).toBe(200);
  expect((await me.json()).email).toBe(learner.email);
}
async function program(page: Page) {
  const workbench = page.locator(".program-practice .code-workbench");
  await expect(workbench).toHaveCount(1);
  await expect(workbench.locator(".monaco-editor")).toBeVisible();
  return workbench;
}
async function source(workbench: Locator, name = "Source code") {
  return editorInput(workbench, name);
}
async function choose(page: Page, workbench: Locator, id: string) {
  await workbench.getByRole("combobox", { name: /^Language:/ }).click();
  await page
    .getByRole("searchbox", { name: "Search languages", exact: true })
    .fill(id);
  const option = page
    .getByRole("listbox", { name: "Language options", exact: true })
    .getByRole("option")
    .filter({ has: page.getByText(id, { exact: true }) });
  await expect(option).toHaveCount(1);
  await option.click();
}
async function offeredLanguages(page: Page, workbench: Locator) {
  await workbench.getByRole("combobox", { name: /^Language:/ }).click();
  const options = page
    .getByRole("listbox", { name: "Language options", exact: true })
    .getByRole("option");
  const ids = await options.locator("small").allTextContents();
  await page.keyboard.press("Escape");
  return ids;
}
async function capture(page: Page, name: string) {
  await mkdir(screenshots, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${screenshots}/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}
async function run(workbench: Locator, output: string, timeout = 65000) {
  await workbench
    .getByRole("button", { name: "Run code", exact: true })
    .click();
  const result = workbench.locator(".local-result");
  await expect(result.locator(".local-result-title strong")).toHaveText(
    "FINISHED",
    { timeout },
  );
  await expect(result.locator(".cw-stdout")).toHaveText(output);
  await expect(result).toContainText("LOCAL_UNVERIFIED");
  await expect(result).not.toContainText("SAMPLES PASSED");
}

const observations = new WeakMap<
  Page,
  { errors: string[]; writes: string[]; attempts: string[] }
>();
test.beforeEach(async ({ page }) => {
  const value = {
    errors: [] as string[],
    writes: [] as string[],
    attempts: [] as string[],
  };
  observations.set(page, value);
  page.on("pageerror", (error) => value.errors.push(error.message));
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/attempts" &&
      request.method() === "POST"
    )
      value.attempts.push(request.url());
  });
});
test.afterEach(async ({ page }) => {
  const value = observations.get(page)!;
  expect(value.errors).toEqual([]);
  expect(value.writes).toEqual([]);
  expect(
    value.attempts,
    "Running a standalone program cannot create exercise acceptance",
  ).toEqual([]);
});

test.describe("public standalone IDE", () => {
  test.beforeEach(async ({ page }) => {
    await page.route("**/api/**", async (route) => {
      if (["GET", "HEAD", "OPTIONS"].includes(route.request().method()))
        return route.continue();
      observations
        .get(page)!
        .writes.push(
          `${route.request().method()} ${new URL(route.request().url()).pathname}`,
        );
      return route.abort("blockedbyclient");
    });
  });

  test("a fresh exercise opens Java Main with exactly 19 template languages and independent primary/scratch buffers", async ({
    page,
  }) => {
    await page.goto("/content/dsa-window-sum");
    const workbench = await program(page);
    await expect(
      workbench.getByRole("tab", { name: "Code 1", exact: true }),
    ).toHaveAttribute("title", "Main.java");
    await expect(
      workbench.getByRole("button", { name: "Run code", exact: true }),
    ).toHaveText("Run");
    await expect(
      page.getByRole("button", { name: /Run Samples/i }),
    ).toHaveCount(0);
    expect(await offeredLanguages(page, workbench)).toEqual(languageIds);
    for (const id of languageIds) {
      await choose(page, workbench, id);
      const text = await source(workbench);
      expect(getLanguageStarter(id).trim().length).toBeGreaterThan(0);
      await expectCode(text, getLanguageStarter(id));
      const button = workbench.getByRole("button", {
        name: "Run code",
        exact: true,
      });
      if (runtimeIds.has(id)) await expect(button).toBeEnabled();
      else await expect(button).toBeDisabled();
    }
    const java =
      'public class Main { public static void main(String[] args) { System.out.println("UNSAVED_PRIMARY"); } }';
    const python = 'print("UNSAVED_PYTHON")\n';
    await choose(page, workbench, "java");
    await (await source(workbench)).fill(java);
    await choose(page, workbench, "python");
    await (await source(workbench)).fill(python);
    await choose(page, workbench, "java");
    await expectCode(await source(workbench), java);
    await workbench
      .getByRole("button", { name: "New code tab", exact: true })
      .click();
    const scratchJava = "public class Main { /* UNSAVED_SCRATCH_JAVA */ }";
    const scratchPython = 'print("UNSAVED_SCRATCH_PYTHON")\n';
    await expectCode(await source(workbench), getLanguageStarter("java"));
    await (await source(workbench)).fill(scratchJava);
    await choose(page, workbench, "python");
    await expectCode(await source(workbench), getLanguageStarter("python"));
    await (await source(workbench)).fill(scratchPython);
    await choose(page, workbench, "java");
    await expectCode(await source(workbench), scratchJava);
    await workbench.getByRole("tab", { name: "Code 1", exact: true }).click();
    await expectCode(await source(workbench), java);
    await choose(page, workbench, "python");
    await expectCode(await source(workbench), python);
    await capture(page, "nineteen-languages-independent-buffers");
  });

  test("standalone Java, Python, JavaScript, TypeScript and SQL execute real input without sample or verified claims", async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.goto("/content/dsa-window-sum");
    const workbench = await program(page);
    for (const value of [
      {
        id: "java",
        code: "public class Main { public static void main(String[] args) { System.out.println(new java.util.Scanner(System.in).nextLine().toUpperCase()); } }",
        stdin: "java program",
        output: "JAVA PROGRAM\n",
      },
      {
        id: "python",
        code: "print(int(input()) * 3)",
        stdin: "7",
        output: "21\n",
      },
      {
        id: "javascript",
        code: "console.log(Number(stdin.trim()) + 8);",
        stdin: "7",
        output: "15\n",
      },
      {
        id: "typescript",
        code: "const value: number = Number(stdin.trim()); console.log(value - 2);",
        stdin: "7",
        output: "5\n",
      },
      {
        id: "sql",
        code: "CREATE TABLE reading(value INTEGER); INSERT INTO reading VALUES (7),(3); SELECT SUM(value) AS total FROM reading;",
        stdin: "",
        output: '[{"columns":["total"],"values":[[10]]}]',
      },
    ]) {
      await choose(page, workbench, value.id);
      await (await source(workbench)).fill(value.code);
      if (value.id !== "sql")
        await workbench
          .getByRole("textbox", { name: "Local standard input", exact: true })
          .fill(value.stdin);
      await run(workbench, value.output, value.id === "java" ? 130000 : 65000);
      await expect(
        workbench.getByRole("button", { name: /Run Samples/i }),
      ).toHaveCount(0);
    }
    await capture(page, "five-real-program-runtimes");
  });

  test("both loopback app hostnames can start isolated browser programs through the real CSP boundary", async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(150000);
    const url = new URL(baseURL ?? "http://127.0.0.1:5173");
    expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
    for (const hostname of ["127.0.0.1", "localhost"]) {
      url.hostname = hostname;
      url.pathname = "/content/dsa-window-sum";
      url.search = "";
      await page.goto(url.href);
      const workbench = await program(page);
      await choose(page, workbench, "javascript");
      await (
        await source(workbench)
      ).fill('console.log("origin: " + stdin.trim());');
      await workbench
        .getByRole("textbox", { name: "Local standard input", exact: true })
        .fill(hostname);
      await run(workbench, `origin: ${hostname}\n`);
      await expect(
        workbench.getByRole("region", { name: "Output", exact: true }),
      ).not.toContainText("UNAVAILABLE");
    }
  });
});

test.describe("isolated saved programs", () => {
  test.skip(
    process.env.QUAVIK_IDE_QA !== "true",
    "Saving programs requires explicit disposable QA opt-in (4173/8081).",
  );

  test("saving a standalone program preserves the exact existing server and unsaved exercise-answer drafts", async ({
    page,
    learner,
  }) => {
    const contentId = "dsa-window-sum";
    const serverCode =
      'public class Solution { public static String solve(String input) { return "LEGACY_SERVER_DRAFT"; } }';
    const localCode =
      'public class Solution { public static String solve(String input) { return "UNSAVED_LEGACY_BROWSER_DRAFT"; } }';
    expect(
      (
        await mutate(learner.api, `/drafts/${contentId}`, "PUT", {
          code: serverCode,
        })
      ).status(),
    ).toBe(200);
    const original = await (
      await learner.api.get(`/api/drafts/${contentId}`)
    ).json();
    await authenticate(page, learner);
    const legacyKey = `code:${learner.id}:${contentId}`;
    await page.evaluate(
      ({ key, value }) => sessionStorage.setItem(key, value),
      { key: legacyKey, value: localCode },
    );
    await page.goto(`/content/${contentId}`);
    const workbench = await program(page);
    await expectCode(await source(workbench), getLanguageStarter("java"));
    expect(
      await (await learner.api.get(`/api/drafts/${contentId}`)).json(),
    ).toEqual(original);
    const answer = page.locator("details.exercise-answer");
    await answer.locator(":scope > summary").click();
    const legacyEditor = answer.locator(".code-workbench");
    await expect(legacyEditor.locator(".monaco-editor")).toBeVisible();
    await expectCode(await source(legacyEditor), localCode);
    await expect(
      answer.getByRole("button", { name: "Save exercise answer", exact: true }),
    ).toBeVisible();
    await expect(
      legacyEditor.getByRole("button", { name: "Check examples", exact: true }),
    ).toBeEnabled();
    await expect(
      legacyEditor.getByRole("button", { name: "Run code", exact: true }),
    ).toHaveCount(0);
    await answer.locator(":scope > summary").click();
    const standalone =
      'public class Main { public static void main(String[] args) { System.out.println("SAVED_PROGRAM_IS_SEPARATE"); } }';
    await (await source(workbench)).fill(standalone);
    const pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/workspace/snippets" &&
        response.request().method() === "POST",
    );
    await page
      .locator(".program-practice")
      .getByRole("button", { name: "Save program", exact: true })
      .click();
    const response = await pending;
    expect(response.status()).toBe(200);
    const saved = await response.json();
    expect(saved).toMatchObject({
      code: standalone,
      language: "JAVA",
      contentId,
    });
    expect(saved.tags).toContain("program-practice");
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Program saved privately to your account" }),
    ).toBeVisible();
    expect(
      await (await learner.api.get(`/api/drafts/${contentId}`)).json(),
    ).toEqual(original);
    expect(
      await page.evaluate((key) => sessionStorage.getItem(key), legacyKey),
    ).toBe(localCode);
    await page.reload();
    const reopened = await program(page);
    await expectCode(await source(reopened), standalone);
    expect(
      await (await learner.api.get(`/api/drafts/${contentId}`)).json(),
    ).toEqual(original);
    const retained = await learner.api.get(
      `/api/workspace/snippets/${saved.id}`,
    );
    expect(retained.status()).toBe(200);
    expect((await retained.json()).code).toBe(standalone);
    await capture(page, "saved-program-preserved-exercise-answer");
  });

  test("private snippet templates do not overwrite unsaved language drafts or save a scratch tab as the primary source", async ({
    page,
    learner,
  }) => {
    await authenticate(page, learner);
    await page.goto("/code-workspace");
    await page
      .getByRole("button", { name: "New snippet", exact: true })
      .click();
    const workbench = page.locator(".ps-full-editor .code-workbench");
    await expect(workbench.locator(".monaco-editor")).toBeVisible();
    expect(await offeredLanguages(page, workbench)).toEqual(languageIds);
    await expectCode(
      await source(workbench, "Snippet code"),
      getLanguageStarter("java"),
    );
    const title = "Unified primary " + Date.now();
    const java =
      'public class Main { public static void main(String[] args) { System.out.println("PRIVATE_JAVA_BUFFER"); } }';
    const python = 'print("PRIVATE_PYTHON_BUFFER")\n';
    await page.getByLabel("Snippet title", { exact: true }).fill(title);
    await (await source(workbench, "Snippet code")).fill(java);
    await choose(page, workbench, "python");
    await expectCode(
      await source(workbench, "Snippet code"),
      getLanguageStarter("python"),
    );
    await (await source(workbench, "Snippet code")).fill(python);
    await choose(page, workbench, "java");
    await expectCode(await source(workbench, "Snippet code"), java);
    await expect(page.getByLabel("Snippet title", { exact: true })).toHaveValue(
      title,
    );
    await workbench
      .getByRole("button", { name: "New code tab", exact: true })
      .click();
    await (
      await source(workbench, "Snippet code")
    ).fill("class ScratchOnly { /* NEVER_ACCOUNT_PRIMARY */ }");
    const pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/workspace/snippets" &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Save snippet", exact: true })
      .click();
    const response = await pending;
    expect(response.status()).toBe(200);
    const saved = await response.json();
    expect(saved).toMatchObject({ code: java, language: "JAVA" });
    await expect(
      page.getByRole("status").filter({
        hasText:
          "Current language saved. Other language drafts are still open and have not been overwritten.",
      }),
    ).toBeVisible();
    await workbench.getByRole("tab", { name: "Code 1", exact: true }).click();
    await choose(page, workbench, "python");
    await expectCode(await source(workbench, "Snippet code"), python);
    page.once("dialog", (dialog) => dialog.accept());
    await page.reload();
    await expect(workbench.locator(".monaco-editor")).toBeVisible();
    await workbench.getByRole("tab", { name: "Code 1", exact: true }).click();
    await expectCode(await source(workbench, "Snippet code"), python);
    const retained = await learner.api.get(
      `/api/workspace/snippets/${saved.id}`,
    );
    expect(retained.status()).toBe(200);
    expect((await retained.json()).code).toBe(java);
    await capture(page, "private-unsaved-language-preservation");
  });

  test("an existing noncurated language remains readable as an additional option without changing saved source", async ({
    page,
    learner,
  }) => {
    const legacyId = "freemarker2.tag-auto.interpolation-dollar";
    const code = '<#assign message = "SYNTHETIC_LEGACY_SOURCE">\n${message}\n';
    const title = "Preserved legacy syntax " + Date.now();
    const created = await mutate(learner.api, "/workspace/snippets", "POST", {
      title,
      description: "Synthetic compatibility fixture",
      language: legacyId.toUpperCase(),
      code,
      tags: [],
      contentId: null,
    });
    expect(created.status()).toBe(200);
    const saved = await created.json();
    await authenticate(page, learner);
    await page.goto("/code-workspace");
    await page
      .locator(".ps-snippet-card")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
      .getByRole("button", { name: "Open snippet", exact: true })
      .click();
    const workbench = page.locator(".ps-full-editor .code-workbench");
    await expect(workbench.locator(".monaco-editor")).toBeVisible();
    expect(await offeredLanguages(page, workbench)).toEqual([
      legacyId,
      ...languageIds,
    ]);
    await expectCode(await source(workbench, "Snippet code"), code);
    await expect(
      workbench.getByRole("button", { name: "Run code", exact: true }),
    ).toBeDisabled();
    await choose(page, workbench, "java");
    await expectCode(
      await source(workbench, "Snippet code"),
      getLanguageStarter("java"),
    );
    // Legacy syntax is offered while that saved record is open, outside the fresh curated menu.
    await page
      .getByRole("button", { name: "Discard editor", exact: true })
      .click();
    await expect(page.locator(".ps-editor")).not.toBeVisible();
    await page
      .locator(".ps-snippet-card")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) })
      .getByRole("button", { name: "Open snippet", exact: true })
      .click();
    await expect(workbench.locator(".monaco-editor")).toBeVisible();
    await expectCode(await source(workbench, "Snippet code"), code);
    const retained = await learner.api.get(
      `/api/workspace/snippets/${saved.id}`,
    );
    expect(retained.status()).toBe(200);
    expect(await retained.json()).toMatchObject({
      language: legacyId.toUpperCase(),
      code,
    });
  });
});
