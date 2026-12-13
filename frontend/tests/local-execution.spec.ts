import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { editorInput } from "./helpers/editor-input";

const catalogue = JSON.parse(
  await readFile(
    new URL("../../content/catalogue.json", import.meta.url),
    "utf8",
  ),
) as {
  items: {
    id: string;
    referenceCode: string;
    examples: { input: string; output: string }[];
    schema: string;
  }[];
};
const windowProblem = catalogue.items.find(
  (item) => item.id === "dsa-window-sum",
)!;

test("Java21 exercise runs real visible tests without a hosted attempt or verified acceptance", async ({
  page,
}) => {
  test.setTimeout(180000);
  const attempts: string[] = [];
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/attempts" &&
      request.method() === "POST"
    )
      attempts.push(request.url());
  });
  await page.goto("/content/dsa-window-sum");
  const answer = page.locator("details.exercise-answer");
  await answer.locator(":scope > summary").click();
  await expect(answer.locator(".monaco-editor")).toBeVisible();
  const source = await editorInput(answer);
  await source.fill(windowProblem.referenceCode);
  await expect(
    answer.getByRole("button", { name: "Submit", exact: true }),
  ).toBeDisabled();
  await answer
    .getByRole("button", { name: "Check examples", exact: true })
    .click();
  const result = answer.locator(".local-result");
  await expect(result.getByText("SAMPLES PASSED", { exact: true })).toBeVisible(
    { timeout: 130000 },
  );
  await expect(
    result.getByText("Sample 1: passed", { exact: true }),
  ).toBeVisible();
  expect(attempts).toEqual([]);
  await expect(result).toContainText("LOCAL_UNVERIFIED");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Hosted execution is unavailable" }),
  ).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath("java21-visible-samples.png"),
    animations: "disabled",
    fullPage: true,
  });
});

async function chooseLanguage(page: Page, query: string, id?: string) {
  await page.getByRole("combobox", { name: /^Language:/ }).click();
  await page
    .getByRole("searchbox", { name: "Search languages", exact: true })
    .fill(query);
  const options = page
    .getByRole("listbox", { name: "Language options", exact: true })
    .getByRole("option");
  await (
    id ? options.filter({ has: page.getByText(id, { exact: true }) }) : options
  ).click();
}

test("private multilingual IDE executes Java, Python, JavaScript, TypeScript and SQL in separate browser jobs", async ({
  page,
}) => {
  test.setTimeout(240000);
  const config = await page.request.get("/api/config");
  expect(
    (await config.json()).development,
    "Synthetic registration requires development data",
  ).toBe(true);
  const email = `runtime-${Date.now()}@example.test`,
    password = "LocalRuntimes!2026";
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Runtime QA");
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
  await expect(page).toHaveURL(/dashboard/);
  await page.goto("/code-workspace");
  await page.getByRole("button", { name: "New snippet", exact: true }).click();
  await page.getByLabel("Snippet title").fill("Local runtime matrix");
  await expect(page.locator(".monaco-editor")).toBeVisible();
  const source = await editorInput(
    page.locator(".ps-full-editor"),
    "Snippet code",
  );
  await source.fill(
    "package demo; public class Hello { public static void main(String[] args) { System.out.println(new java.util.Scanner(System.in).nextLine().toUpperCase()); } }",
  );
  await expect(page.getByLabel("Java main class")).toHaveValue("demo.Hello");
  await page.getByLabel("Local standard input").fill("hello browser");
  await page.getByRole("button", { name: "Run code", exact: true }).click();
  await expect(page.locator(".local-result")).toContainText("FINISHED", {
    timeout: 130000,
  });
  await expect(page.locator(".local-result pre").first()).toHaveText(
    "HELLO BROWSER\n",
  );
  for (const item of [
    {
      name: "Python",
      id: "python",
      code: "print(input()[::-1])",
      stdin: "backend",
      out: "dnekcab\n",
    },
    {
      name: "JavaScript",
      id: "javascript",
      code: "console.log(Number(readline()) + 3);",
      stdin: "7",
      out: "10\n",
    },
    {
      name: "TypeScript",
      id: "typescript",
      code: "const twice = (value: number): number => value * 2; console.log(twice(Number(stdin)));",
      stdin: "7",
      out: "14\n",
    },
    {
      name: "SQL",
      id: "sql",
      code: "CREATE TABLE reading(value INTEGER); INSERT INTO reading VALUES (7),(3); SELECT SUM(value) AS total FROM reading;",
      stdin: "",
      out: '[{"columns":["total"],"values":[[10]]}]',
    },
  ]) {
    await chooseLanguage(page, item.name, item.id);
    await source.fill(item.code);
    if (item.id !== "sql")
      await page.getByLabel("Local standard input").fill(item.stdin);
    await page.getByRole("button", { name: "Run code", exact: true }).click();
    await expect(page.locator(".local-result")).toContainText("FINISHED", {
      timeout: 65000,
    });
    await expect(page.locator(".local-result pre").first()).toHaveText(
      item.out,
    );
    await expect(page.locator(".local-result")).toContainText(
      "LOCAL_UNVERIFIED",
    );
  }
  await chooseLanguage(page, "Rust", "rust");
  await source.fill('fn main() { println!("editing supported"); }');
  await expect(
    page.getByRole("button", { name: "Run code", exact: true }),
  ).toBeDisabled();
  await expect(
    page
      .getByRole("region", { name: "Output", exact: true })
      .getByText(
        "Syntax editing is available for this language. A compiler runtime is not installed for it.",
      ),
  ).toBeVisible();
  await chooseLanguage(page, "Python", "python");
  await source.fill('print("runtime evidence")');
  await page.getByRole("button", { name: "Run code", exact: true }).click();
  await expect(page.locator(".local-result")).toContainText("FINISHED", {
    timeout: 65000,
  });
  await page.screenshot({
    path: test.info().outputPath("multilingual-run-desktop.png"),
    animations: "disabled",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: test.info().outputPath("multilingual-run-mobile.png"),
    animations: "disabled",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  const history = await page.request.get("/api/attempts");
  expect(await history.json()).toEqual([]);
});

test("SQL exercise uses fresh readonly browser fixtures and compares the visible ordered result", async ({
  page,
}) => {
  const item = catalogue.items.find(
    (item) => item.id === "sql-quiet-customers",
  )!;
  await page.goto("/content/" + item.id);
  const answer = page.locator("details.exercise-answer");
  await answer.locator(":scope > summary").click();
  await expect(answer.locator(".monaco-editor")).toBeVisible();
  const code = await editorInput(answer);
  await code.fill(item.referenceCode);
  await answer
    .getByRole("button", { name: "Check examples", exact: true })
    .click();
  await expect(page.locator(".local-result")).toContainText("SAMPLES PASSED", {
    timeout: 65000,
  });
  await code.fill("SELECT 0");
  await answer
    .getByRole("button", { name: "Check examples", exact: true })
    .click();
  await expect(page.locator(".local-result")).toContainText("WRONG ANSWER", {
    timeout: 65000,
  });
  await expect(page.locator(".local-result")).toContainText("Sample 1: failed");
  await code.fill("DELETE FROM customers");
  await answer
    .getByRole("button", { name: "Check examples", exact: true })
    .click();
  await expect(page.locator(".local-result")).toContainText("RUNTIME ERROR", {
    timeout: 65000,
  });
  await expect(page.locator(".local-result")).toContainText("Only one SELECT");
  await code.fill(item.referenceCode);
  await answer
    .getByRole("button", { name: "Check examples", exact: true })
    .click();
  await expect(page.locator(".local-result")).toContainText("SAMPLES PASSED", {
    timeout: 65000,
  });
});
