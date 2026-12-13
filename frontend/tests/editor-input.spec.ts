import { expect, test } from "@playwright/test";
import { editorInput, expectCode } from "./helpers/editor-input";

test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
});

test("Monaco accepts complete multiline UI paste and exports exact source without a mode toggle", async ({
  page,
}) => {
  const writes: string[] = [];
  await page.route("**/api/**", async (route) => {
    if (["GET", "HEAD", "OPTIONS"].includes(route.request().method()))
      return route.continue();
    writes.push(route.request().method());
    return route.abort("blockedbyclient");
  });
  await page.goto("/content/dsa-window-sum");
  const scope = page.locator(".program-practice .code-workbench");
  const input = await editorInput(scope);
  await expect(
    scope.getByRole("button", { name: /Use (accessible text|Monaco) editor/ }),
  ).toHaveCount(0);
  const code = [
    "public class Main {",
    ...Array.from(
      { length: 80 },
      (_, index) => `    // Synthetic offscreen line ${index}: café`,
    ),
    '    public static void main(String[] args) { System.out.println("Keyboard source"); }',
    "}",
  ].join("\n");
  await input.fill(code);
  await expectCode(input, code);
  expect(writes).toEqual([]);
});

test("keyboard-edited JavaScript executes the actual controlled source in the isolated browser runtime", async ({
  page,
}) => {
  const attempts: string[] = [];
  await page.route("**/api/**", async (route) => {
    if (["GET", "HEAD", "OPTIONS"].includes(route.request().method()))
      return route.continue();
    attempts.push(new URL(route.request().url()).pathname);
    return route.abort("blockedbyclient");
  });
  await page.goto("/content/dsa-window-sum");
  const scope = page.locator(".program-practice .code-workbench");
  await expect(scope.locator(".monaco-editor")).toBeVisible();
  await scope.getByRole("combobox", { name: /^Language:/ }).click();
  await page
    .getByRole("searchbox", { name: "Search languages", exact: true })
    .fill("javascript");
  await page
    .getByRole("listbox", { name: "Language options", exact: true })
    .getByRole("option")
    .filter({ has: page.getByText("javascript", { exact: true }) })
    .click();
  const input = await editorInput(scope);
  const code = "console.log(Number(stdin.trim()) * 6);";
  const keyboardTarget = scope.getByRole("textbox", {
    name: "Source code",
    exact: true,
  });
  await keyboardTarget.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(code);
  await expectCode(input, code);
  await scope
    .getByRole("textbox", { name: "Local standard input", exact: true })
    .fill("7");
  await scope.getByRole("button", { name: "Run code", exact: true }).click();
  const result = scope.locator(".local-result");
  await expect(result.locator(".local-result-title strong")).toHaveText(
    "FINISHED",
    { timeout: 65000 },
  );
  await expect(result.locator(".cw-stdout")).toHaveText("42\n");
  await expect(result).toContainText("LOCAL_UNVERIFIED");
  expect(attempts).toEqual([]);
});
