import { test, expect, type Page } from "@playwright/test";
import { getLanguageStarter } from "../src/language-templates";
import { editorInput, expectCode } from "./helpers/editor-input";

test("all pinned languages stay registered while the original Java exercise answer retains its contract", async ({
  page,
  baseURL,
}) => {
  const sourceProbe = await page.request.get("/src/editor-languages.ts");
  test.skip(
    !/javascript/.test(sourceProbe.headers()["content-type"] ?? ""),
    "The direct module registry probe applies to the Vite development server; compiled UI language selection is covered separately.",
  );
  const errors: string[] = [];
  const external: string[] = [];
  const origin = new URL(baseURL ?? "http://127.0.0.1:5173").origin;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (
      /^https?:/.test(request.url()) &&
      new URL(request.url()).origin !== origin
    )
      external.push(request.url());
  });
  await page.goto("/content/dsa-window-sum");
  await expect(
    page.locator(
      '.program-practice .code-editor[data-language="java"] .monaco-editor',
    ),
  ).toBeVisible();
  await expect(
    page
      .locator(".program-practice")
      .getByRole("combobox", { name: /^Language:/ }),
  ).toHaveCount(1);
  const answer = page.locator("details.exercise-answer");
  await answer.locator(":scope > summary").click();
  await expect(
    answer.locator('.code-editor[data-language="java"] .monaco-editor'),
  ).toBeVisible();
  await expect(
    answer.getByRole("combobox", { name: /^Language:/ }),
  ).toHaveCount(0);
  const result = await page.evaluate(async () => {
    // Read-only browser integration probe of the actual installed editor modules.
    const registryUrl = "/src/editor-languages.ts";
    const coreUrl = "/node_modules/monaco-editor/esm/vs/editor/editor.api.js";
    const module = await import(registryUrl);
    const core = await import(coreUrl);
    await Promise.all(
      module.languageIds.map((id: string) => module.ensureEditorLanguage(id)),
    );
    const missing = module.languageIds.filter(
      (id: string) =>
        !core.languages
          .getLanguages()
          .some((item: { id: string }) => item.id === id),
    );
    const models = module.languageIds.map((id: string) =>
      core.editor.createModel("example = 1", id),
    );
    const mismatches = models.filter(
      (model: { getLanguageId: () => string }, index: number) =>
        model.getLanguageId() !== module.languageIds[index],
    ).length;
    models.forEach((model: { dispose: () => void }) => model.dispose());
    return { count: module.languageIds.length, missing, mismatches };
  });
  await page.waitForLoadState("networkidle");
  expect(result).toEqual({ count: 91, missing: [], mismatches: 0 });
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

async function chooseLanguage(page: Page, search: string, id?: string) {
  await page.getByRole("combobox", { name: /^Language:/ }).click();
  await page
    .getByRole("searchbox", { name: "Search languages", exact: true })
    .fill(search);
  const listbox = page.getByRole("listbox", {
    name: "Language options",
    exact: true,
  });
  const option = id
    ? listbox
        .getByRole("option")
        .filter({ has: page.getByText(id, { exact: true }) })
    : listbox.getByRole("option");
  await expect(option).toHaveCount(1);
  await option.click();
}
async function saveSnippet(page: Page, method: "POST" | "PUT", id?: string) {
  const path = "/api/workspace/snippets" + (id ? "/" + id : "");
  const pending = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
  await page.getByRole("button", { name: "Save snippet", exact: true }).click();
  const response = await pending;
  expect(response.status()).toBe(200);
  return (await response.json()) as {
    id: string;
    code: string;
    language: string;
  };
}

test("language switching preserves independent drafts and saved Java, Python and long-ID source rows", async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  const config = await request.get("/api/config");
  expect(
    (await config.json()).development,
    "Browser mutations require development data",
  ).toBe(true);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const suffix = Date.now();
  const email = `languages-${suffix}@example.test`;
  const password = "LanguageDrafts!2026";
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Language QA");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page
    .getByRole("button", { name: "Create free account", exact: true })
    .click();
  await page
    .getByRole("link", { name: "Open local verification link", exact: true })
    .click();
  await page.getByRole("button", { name: "Verify email", exact: true }).click();
  await expect(page.getByText("You’re ready.", { exact: true })).toBeVisible();
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const javaTitle = `Java source ${suffix}`;
  const pythonTitle = `Python source ${suffix}`;
  const originalJava = "class PreservedJava {}";
  const draftJava = "class PreservedJava { int answer = 42; }";
  const pythonCode = "print('independent Python source')\n";
  const input = () =>
    editorInput(page.locator(".ps-full-editor"), "Snippet code");
  await page.goto("/code-workspace");
  await page.getByRole("button", { name: "New snippet", exact: true }).click();
  await page.getByLabel("Snippet title").fill(javaTitle);
  await (await input()).fill(originalJava);
  const java = await saveSnippet(page, "POST");
  await expect(page.locator(".ps-editor")).not.toBeVisible();
  const card = (title: string) =>
    page
      .locator(".ps-snippet-card")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await card(javaTitle)
    .getByRole("button", { name: "Open snippet", exact: true })
    .click();
  await (await input()).fill(draftJava);
  await chooseLanguage(page, "Python");
  await expectCode(await input(), getLanguageStarter("python"));
  await page.getByLabel("Snippet title").fill(pythonTitle);
  await (await input()).fill(pythonCode);
  await chooseLanguage(page, "Java", "java");
  await expect(page.getByLabel("Snippet title")).toHaveValue(javaTitle);
  await expectCode(await input(), draftJava);
  await chooseLanguage(page, "Python");
  await expect(page.getByLabel("Snippet title")).toHaveValue(pythonTitle);
  await expectCode(await input(), pythonCode);
  const python = await saveSnippet(page, "POST");
  expect(python.id).not.toBe(java.id);
  expect(python.language).toBe("PYTHON");
  await expect(
    page.getByText(
      "Current language saved. Other language drafts are still open and have not been overwritten.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(
    (
      await (
        await page.request.get("/api/workspace/snippets/" + java.id)
      ).json()
    ).code,
  ).toBe(originalJava);
  await chooseLanguage(page, "Java", "java");
  await expectCode(await input(), draftJava);
  await saveSnippet(page, "PUT", java.id);
  await expect(page.locator(".ps-editor")).not.toBeVisible();
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await card(pythonTitle)
    .getByRole("button", { name: "Open snippet", exact: true })
    .click();
  await expect(
    page.getByRole("combobox", { name: "Language: Python", exact: true }),
  ).toBeVisible();
  await expectCode(await input(), pythonCode);
  // Fresh selection offers the curated 19; an existing legacy record remains editable.
  await page
    .getByRole("button", { name: "Discard editor", exact: true })
    .click();
  await expect(page.locator(".ps-editor")).not.toBeVisible();
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  const legacyTitle = `FreeMarker source ${suffix}`;
  const created = await page.request.post("/api/workspace/snippets", {
    headers: { [csrf.headerName]: csrf.token },
    data: {
      title: legacyTitle,
      description: "Synthetic legacy compatibility record",
      language: "FREEMARKER2.TAG-BRACKET.INTERPOLATION-BRACKET",
      code: '<#assign message = "Preserved legacy source">',
      tags: [],
      contentId: null,
    },
  });
  expect(created.status()).toBe(200);
  const legacy = await created.json();
  await page.reload();
  await card(legacyTitle)
    .getByRole("button", { name: "Open snippet", exact: true })
    .click();
  await expect(
    page.locator(
      '.code-editor[data-language="freemarker2.tag-bracket.interpolation-bracket"] .monaco-editor',
    ),
  ).toBeVisible();
  await (await input()).fill('<#assign message = "Independent source">');
  const freemarker = await saveSnippet(page, "PUT", legacy.id);
  expect(freemarker.language).toBe(
    "FREEMARKER2.TAG-BRACKET.INTERPOLATION-BRACKET",
  );
  expect(
    (
      await (
        await page.request.get("/api/workspace/snippets/" + python.id)
      ).json()
    ).code,
  ).toBe(pythonCode);
  await card(pythonTitle)
    .getByRole("button", { name: "Open snippet", exact: true })
    .click();
  await expect(
    page.locator('.code-editor[data-language="python"] .monaco-editor'),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("multilanguage-workspace-desktop.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("combobox", { name: "Language: Python", exact: true })
    .click();
  await page
    .getByRole("searchbox", { name: "Search languages", exact: true })
    .fill("C++");
  const bounds = (await page
    .locator(".language-selector-panel")
    .boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: test.info().outputPath("multilanguage-workspace-mobile.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("combobox", { name: "Language: Python", exact: true }),
  ).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
