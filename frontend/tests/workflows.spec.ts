import { test, expect, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { editorInput, expectCode } from "./helpers/editor-input";
const password = "BrowserJourney!2026";
const screenshotDirectory = "test-results/screenshots/workflows";
test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/config");
  expect(response.status()).toBe(200);
  expect(
    (await response.json()).development,
    "State-changing browser tests require development data",
  ).toBe(true);
});
async function shot(page: Page, name: string) {
  await mkdir(screenshotDirectory, { recursive: true });
  await expect(page.locator("h1").first()).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => {
          const end = animation.effect?.getComputedTiming().endTime;
          return typeof end === "number" && Number.isFinite(end) && end <= 5000;
        })
        .map((animation) => animation.finished.catch(() => {})),
    );
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: screenshotDirectory + "/" + name + ".png",
    fullPage: name !== "admin-editor-desktop",
    animations: "disabled",
  });
}
async function login(page: Page, email: string, pass: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(pass);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
}
async function logout(page: Page) {
  await page
    .getByRole("button", { name: "Account options", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Account options", exact: true })
    .getByRole("button", { name: "Sign out", exact: true })
    .click();
  await expect(page.getByText("Your next chapter")).toBeVisible();
}
test("real learner: verification, persistence, incident evidence and revocable portfolio", async ({
  page,
  baseURL,
}) => {
  const consoleErrors: string[] = [];
  const externalRequests: string[] = [];
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  page.on("request", (request) => {
    if (
      /^https?:/.test(request.url()) &&
      new URL(request.url()).origin !==
        new URL(baseURL ?? "http://127.0.0.1:5173").origin
    )
      externalRequests.push(request.url());
  });
  const email = `browser-${Date.now()}@example.test`;
  await page.addInitScript(() => {
    if (!localStorage.getItem("learning-theme"))
      localStorage.setItem("learning-theme", "light");
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /One workspace/, level: 1 }),
  ).toBeVisible();
  await shot(page, "landing-desktop");
  await page.goto("/labs/the-last-seat");
  await page.getByRole("button", { name: /03.*Hypothesis/ }).click();
  await page
    .getByLabel("Hypothesis notebook")
    .fill("Anonymous investigation worth keeping.");
  await page
    .getByRole("button", { name: "Save for this session", exact: true })
    .click();
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Browser Learner");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create free account" }).click();
  await page
    .getByRole("link", { name: "Open local verification link" })
    .click();
  await page.locator("summary").filter({ hasText: "Need a new link?" }).click();
  await page.getByLabel("Email for a new verification link").fill(email);
  await page
    .getByRole("button", { name: "Resend verification instructions" })
    .click();
  await page
    .getByRole("link", { name: "Open local verification link" })
    .click();
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByText("You’re ready.")).toBeVisible();
  await login(page, email, password);
  await shot(page, "dashboard-desktop");
  await page.goto("/dsa");
  const firstProblem = page
    .locator('.dsa-problem-table tbody a[href^="/content/"]')
    .first();
  await expect(firstProblem).toBeVisible();
  await firstProblem.click();
  const contentUrl = page.url();
  const exerciseAnswer = page.locator("details.exercise-answer");
  await exerciseAnswer.locator(":scope > summary").click();
  const exerciseSource = await editorInput(exerciseAnswer);
  await expect(exerciseSource.surface).toBeVisible();
  await expect(exerciseAnswer.locator(".monaco-editor")).toBeVisible();
  await shot(page, "problem-monaco-desktop");
  await exerciseSource.fill("class Solution { /* saved browser draft */ }");
  await exerciseAnswer
    .getByRole("button", { name: "Save exercise answer", exact: true })
    .click();
  await expect(page.getByText("Draft saved to your account")).toBeVisible();
  await page.getByRole("tab", { name: "Notes", exact: true }).click();
  await page
    .getByLabel("Your private note")
    .fill("I will explain the invariant before coding.");
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(
    page.getByText("Private note saved", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Solution", exact: true }).click();
  await page
    .getByRole("button", { name: "Open reviewed solution", exact: true })
    .click();
  await expect(page.getByLabel("Reviewed reference source")).toContainText(
    "public class Solution",
  );
  await expect(
    page.getByRole("heading", { name: "Reviewed Java reference", exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Description", exact: true }).click();
  await shot(page, "problem-workspace-desktop");
  await expect(
    exerciseAnswer.getByRole("button", { name: "Submit", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Run Samples", exact: true }),
  ).toHaveCount(0);
  await expect(
    exerciseAnswer.getByRole("button", { name: "Check examples", exact: true }),
  ).toBeEnabled();
  // Actual Java execution is covered by local-execution.spec.ts; avoid a second CDN runtime run here.
  const contentId = new URL(contentUrl).pathname.split("/").at(-1)!;
  const storedAttempts = await page.request.get(
    "/api/attempts?contentId=" + encodeURIComponent(contentId),
  );
  expect(storedAttempts.status()).toBe(200);
  expect(await storedAttempts.json()).toEqual([]);
  await page.getByRole("tab", { name: "Submissions", exact: true }).click();
  await expect(
    page.getByText("No attempts yet.", { exact: true }),
  ).toBeVisible();
  await page.goto("/planner");
  await page.getByLabel("Minutes per available day").fill("60");
  for (const day of ["Mon", "Wed", "Fri"])
    await page.getByRole("button", { name: day, exact: true }).click();
  await page.getByRole("button", { name: "Thu", exact: true }).click();
  const defaultTarget = new Date(
    (await page.getByLabel("Target date").inputValue()) + "T12:00:00Z",
  );
  defaultTarget.setUTCDate(defaultTarget.getUTCDate() + 14);
  const savedTarget = defaultTarget.toISOString().slice(0, 10);
  await page.getByLabel("Target date").fill(savedTarget);
  await page.locator(".goal-picker input").first().check();
  await page.getByRole("button", { name: "Generate my plan" }).click();
  await expect(page.locator(".schedule-task").first()).toBeVisible();
  await shot(page, "planner-desktop");
  await logout(page);
  await login(page, email, password);
  await page.goto("/planner");
  await expect(page.locator(".schedule-task").first()).toBeVisible();
  await page
    .getByRole("button", { name: "Plan preferences", exact: true })
    .click();
  await expect(page.getByLabel("Minutes per available day")).toHaveValue("60");
  await expect(page.getByLabel("Target date")).toHaveValue(savedTarget);
  await expect(
    page.getByRole("button", { name: "Thu", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Mon", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await page.goto("/notes");
  await expect(
    page.getByText("I will explain the invariant before coding."),
  ).toBeVisible();
  await page.evaluate(() => {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith("code:")) sessionStorage.removeItem(key);
    }
  });
  await page.goto(contentUrl);
  await exerciseAnswer.locator(":scope > summary").click();
  await expectCode(
    await editorInput(exerciseAnswer),
    "class Solution { /* saved browser draft */ }",
  );
  await page.goto("/content/design-booking-desk");
  const designAnswer = await editorInput(
    page.locator(".design-answer"),
    "Design answer",
  );
  await designAnswer.fill(
    "Use one reservation aggregate and a database invariant; keep notification delivery outside the transaction.",
  );
  await page
    .getByRole("button", { name: "Save private answer", exact: true })
    .click();
  await expect(
    page.getByText("Private design answer saved", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.endsWith(":design-booking-desk")) sessionStorage.removeItem(key);
    }
  });
  await page.reload();
  await expectCode(
    await editorInput(page.locator(".design-answer"), "Design answer"),
    "Use one reservation aggregate and a database invariant; keep notification delivery outside the transaction.",
  );
  await page.goto("/labs/the-last-seat");
  await page
    .getByRole("button", { name: "Attach session progress", exact: true })
    .click();
  await expect(
    page.getByText("Session investigation attached", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "The Last Seat", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /02.*Evidence/ }).click();
  await shot(page, "incident-room-desktop");
  await page.getByRole("button", { name: "Hint 1", exact: true }).click();
  await expect(page.locator(".incident-hints .prose").first()).toBeVisible();
  await page.getByRole("button", { name: /03.*Hypothesis/ }).click();
  await page
    .getByLabel("Hypothesis notebook")
    .fill("Both requests read capacity before either write commits.");
  await page
    .getByRole("button", { name: "Save investigation", exact: true })
    .click();
  await page.getByRole("button", { name: /06.*Tests/ }).click();
  await page
    .getByLabel("Local test report")
    .fill(
      "Browser acceptance report: SELF_REPORTED only; local test command not executed in this UI test.",
    );
  await page.getByRole("button", { name: "Save self-reported result" }).click();
  await expect(
    page.getByText("Local report saved as SELF_REPORTED"),
  ).toBeVisible();
  await page.getByRole("button", { name: /05.*Fix/ }).click();
  await expect(
    page.getByRole("link", { name: "Download reviewed reference project" }),
  ).not.toBeVisible();
  await page
    .getByRole("button", { name: "Review reference approach", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Download reviewed reference project" }),
  ).toHaveAttribute(
    "href",
    "/api/labs/the-last-seat/download?variant=reference",
  );
  await page.getByRole("button", { name: /07.*Explanation/ }).click();
  await expect(
    page.getByRole("heading", { name: "Interview reflection", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Compare conditional update, optimistic versioning and pessimistic locking.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.locator(".incident-review ol li")).toHaveCount(3);
  await expect(page.locator(".incident-review ul li")).toHaveCount(5);
  await expect(page.locator(".incident-review")).toContainText(
    "produces no automated grade",
  );
  await page
    .getByLabel("Root cause", { exact: true })
    .fill("Check and reserve were not atomic.");
  await page
    .getByLabel("Chosen fix", { exact: true })
    .fill("Serialize the capacity decision in the database.");
  await page
    .getByLabel("Rejected alternative and tradeoff")
    .fill("A JVM monitor cannot coordinate two application instances.");
  await page
    .getByLabel("Proposed monitoring")
    .fill("Track reservation conflicts and oversell invariant violations.");
  await page
    .getByRole("button", { name: "Save investigation", exact: true })
    .click();
  await page.getByRole("button", { name: /08.*Follow-up/ }).click();
  await expect(page.getByLabel("Follow-up approach")).toBeVisible();
  await page.goto("/portfolio");
  await page.getByRole("button", { name: "New case study" }).click();
  await page.getByLabel("Case study title").fill("The capacity decision");
  await page
    .getByLabel("Root cause, decision and tradeoffs")
    .fill("The read and write need one database guarantee across instances.");
  await page
    .getByLabel("Share-safe patch summary")
    .fill("Use a conditional update and inspect affected rows.");
  await page
    .getByLabel("Evidence and limitations")
    .fill(
      "SELF_REPORTED browser workflow fixture. No trusted learner code execution.",
    );
  await page.getByRole("button", { name: "Save private draft" }).click();
  await expect(page.getByText("Private case study saved")).toBeVisible();
  await page
    .locator(".portfolio-editor")
    .getByRole("button", { name: "Preview", exact: true })
    .click();
  await shot(page, "portfolio-preview-desktop");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Case study published")).toBeVisible();
  const share = page.getByRole("link", { name: "Open share" });
  await expect(share).toBeVisible();
  const sharePath = await share.getAttribute("href");
  await page.getByRole("button", { name: "Revoke link" }).click();
  await expect(page.getByText("Share link revoked")).toBeVisible();
  await page.goto(sharePath!);
  await expect(page.getByText("Could not load this page")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, name] of [
    ["/", "landing-mobile"],
    ["/dashboard", "dashboard-mobile"],
    ["/planner", "planner-mobile"],
    ["/labs/the-last-seat", "incident-room-mobile"],
  ]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
    await shot(page, name);
  }
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  const accountTrigger = drawer.getByRole("button", {
    name: "Account options",
    exact: true,
  });
  await accountTrigger.click();
  const account = drawer.getByRole("region", {
    name: "Account options",
    exact: true,
  });
  await expect(account).toBeVisible();
  await account.getByRole("button", { name: "Switch to dark theme" }).click();
  await page.keyboard.press("Escape");
  await expect(account).not.toBeVisible();
  await expect(accountTrigger).toBeFocused();
  await expect(drawer).toBeVisible();
  await page.getByRole("button", { name: "Close navigation" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await shot(page, "dashboard-mobile-dark");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(contentUrl);
  await expect(page.locator(".monaco-editor.vs-dark").first()).toBeVisible();
  await shot(page, "problem-monaco-dark");
  expect(externalRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
test("administrator can create, preview, validate, publish and archive original content", async ({
  page,
}) => {
  await login(page, "admin@quavik.local", "AdminQuavik!2026");
  await page.goto("/admin?section=content");
  await page.getByLabel("New content type").selectOption("DESIGN");
  await page.getByRole("button", { name: "New content", exact: true }).click();
  const id = "browser-authored-" + Date.now();
  await page
    .getByLabel("Content title")
    .fill("Browser authored invariant design");
  await page.getByLabel("Stable content ID").fill(id);
  await page.getByLabel("Topic", { exact: true }).fill("Testing");
  await page.getByLabel("Estimated minutes").fill("15");
  await page
    .getByLabel("Short summary")
    .fill("An original browser-test design about writing an invariant.");
  await page
    .getByLabel("Problem / incident statement")
    .fill(
      "## State the invariant\nA useful test describes a guarantee that must hold for every permitted input.",
    );
  await page.getByRole("button", { name: "Add knowledge check" }).click();
  await page
    .getByLabel("Check 1 question")
    .fill("What should a test describe?");
  for (const [index, text] of [
    "A stable guarantee",
    "A random implementation detail",
    "A fabricated score",
    "An unrelated timer",
  ].entries())
    await page
      .getByLabel(`Check 1 option ${index + 1}`, { exact: true })
      .fill(text);
  await page.getByLabel("Check 1 correct option").selectOption("0");
  await page
    .getByLabel("Check 1 answer explanation")
    .fill("Guarantees outlive implementation details.");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText("Content draft saved", { exact: true }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Learner preview" }).click();
  await expect(
    page.getByRole("heading", { name: "State the invariant" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Write", exact: true }).click();
  await shot(page, "admin-editor-desktop");
  await page.getByRole("button", { name: "Validate", exact: true }).click();
  await expect(
    page.getByText("Saved draft passed structural publication checks", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(
    page.getByText("Content published", { exact: true }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(
    page.getByText("Content archived", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Pack & pricing", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: /The Last Seat/ }),
  ).toBeDisabled();
});
