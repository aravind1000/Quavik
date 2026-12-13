import { expect, test, type Page } from "@playwright/test";
import { editorInput } from "./helpers/editor-input";

test("real isolated Java reports wrong answers, compilation, exceptions, timeouts and bounded UTF8 output honestly", async ({
  page,
}) => {
  test.setTimeout(420000);
  const attempts: string[] = [];
  const jobOrigins = new Set<string>();
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/attempts" &&
      request.method() === "POST"
    )
      attempts.push(request.url());
  });
  page.on("framenavigated", (frame) => {
    if (frame.parentFrame() !== page.mainFrame()) return;
    let url: URL;
    try {
      url = new URL(frame.url());
    } catch {
      // Initial about:blank does not identify a practice job.
      return;
    }
    if (url.hostname.startsWith("job-")) {
      expect(url.hostname).not.toBe(new URL(page.url()).hostname);
      jobOrigins.add(url.origin);
    }
  });

  await page.goto("/content/dsa-window-sum");
  const answer = page.locator("details.exercise-answer");
  await answer.locator(":scope > summary").click();
  await expect(answer.locator(".monaco-editor")).toBeVisible();
  const input = await editorInput(answer);
  await expect(
    answer.getByRole("button", { name: "Submit", exact: true }),
  ).toBeDisabled();

  async function run(source: string, status: string) {
    await input.fill(source);
    await answer
      .getByRole("button", { name: "Check examples", exact: true })
      .click();
    const result = answer.locator(".local-result");
    await expect(result.locator(".local-result-title strong")).toHaveText(
      status,
      { timeout: 130000 },
    );
    await expect(result).toHaveClass(/local-failure/);
    await expect(result).toContainText("LOCAL_UNVERIFIED");
    await expect(answer.locator(".local-result.local-success")).toHaveCount(0);
    return result;
  }

  await test.step("wrong return value fails an actual visible sample", async () => {
    const result = await run(
      'public class Solution { public static String solve(String input) { return "DELIBERATELY_WRONG"; } }',
      "WRONG ANSWER",
    );
    await expect(
      result.getByText("Sample 1: failed", { exact: true }),
    ).toBeVisible();
    await expect(result).toContainText("DELIBERATELY_WRONG");
  });

  await test.step("invalid source returns real javac diagnostics", async () => {
    const result = await run(
      'public class Solution { public static String solve(String input) { return "unfinished" } }',
      "COMPILE ERROR",
    );
    await expect(result).toContainText("/str/Solution.java:1:");
    await expect(result).toContainText(/error:.*expected/);
  });

  await test.step("a thrown Java exception remains a runtime failure", async () => {
    const result = await run(
      'public class Solution { public static String solve(String input) { throw new IllegalArgumentException("JAVA_RUNTIME_REGRESSION"); } }',
      "RUNTIME ERROR",
    );
    await expect(result).toContainText(
      "java.lang.IllegalArgumentException: JAVA_RUNTIME_REGRESSION",
    );
  });

  await test.step("an infinite loop is terminated by the real frame watchdog", async () => {
    const result = await run(
      "public class Solution { public static String solve(String input) { while (true) { } } }",
      "TIMEOUT",
    );
    await expect(result).toContainText("exceeded 5 seconds and was terminated");
  });

  await test.step("multibyte output is bounded in bytes without corrupting UTF8", async () => {
    const result = await run(
      'public class Solution { public static String solve(String input) { System.out.print("€".repeat(20000)); return "8"; } }',
      "OUTPUT LIMIT",
    );
    const output = await readLog(page, "Output");
    const details = await readLog(page, "Details");
    expect(output.startsWith("€")).toBe(true);
    expect(output).not.toContain("\uFFFD");
    expect(
      new TextEncoder().encode(output + details).length,
    ).toBeLessThanOrEqual(32768);
    await expect(result).toContainText("32 KiB limit");
  });

  expect(
    jobOrigins.size,
    "each run must use a fresh isolated job hostname",
  ).toBe(5);
  expect(
    attempts,
    "visible browser runs must never submit a hosted attempt",
  ).toEqual([]);
  await expect(
    answer.getByRole("button", { name: "Submit", exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: test.info().outputPath("java-runtime-failure-states.png"),
    animations: "disabled",
    fullPage: true,
  });
});

async function readLog(page: Page, heading: string) {
  return (
    (await page
      .locator(".exercise-answer .local-result")
      .getByRole("heading", { name: heading, exact: true })
      .locator("..")
      .locator("pre")
      .textContent()) ?? ""
  );
}
