import { test, expect, type Locator, type Page } from "@playwright/test";
import { editorInput, expectCode } from "./helpers/editor-input";
import { mkdir, readFile } from "node:fs/promises";

const password = "ReferenceJourney!2026";
const screenshotDirectory = "test-results/screenshots/reference-features";
test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/config");
  expect(response.status()).toBe(200);
  expect(
    (await response.json()).development,
    "State-changing browser tests require development data",
  ).toBe(true);
});
type Row = Record<string, unknown>;
type AuthoredQuestion = {
  id: string;
  title: string;
  options: string[];
  answer: number;
};
// Test-process fixture only. The browser receives no answer key from this file.
const bank = JSON.parse(
  await readFile(
    new URL("../../content/aptitude.json", import.meta.url),
    "utf8",
  ),
) as { items: AuthoredQuestion[] };
const queueQuestion = bank.items.find(
  (question) => question.id === "aptitude-quant-fractional-queue",
)!;

test("public discovery tabs are keyboard operable and global search includes original aptitude", async ({
  page,
}) => {
  await page.goto("/");
  const tab = page.getByRole("tab", { name: "Study plan", exact: true });
  await tab.focus();
  await tab.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Curriculum", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(
    page.getByRole("tab", { name: "Portfolio", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.goto("/search?q=" + encodeURIComponent(queueQuestion.title));
  const result = page
    .getByRole("link")
    .filter({ hasText: queueQuestion.title });
  await expect(result).toBeVisible();
  await result.click();
  await expect(page).toHaveURL(new RegExp("question=" + queueQuestion.id));
  await expect(
    page.getByText(
      "This set includes " +
        queueQuestion.title +
        ". Start practising to open that question.",
      { exact: true },
    ),
  ).toBeVisible();
});
const catalogue = JSON.parse(
  await readFile(
    new URL("../../content/catalogue.json", import.meta.url),
    "utf8",
  ),
) as { items: { id: string; title: string; access: string }[] };
const learningItems = ["dsa-window-sum", "lesson-collections"].map((id) => {
  const item = catalogue.items.find((candidate) => candidate.id === id);
  if (!item || item.access !== "FREE")
    throw new Error(`Browser fixture requires original free content ${id}`);
  return item;
});

async function screenshot(page: Page, name: string) {
  await mkdir(screenshotDirectory, { recursive: true });
  await expect(page.locator("h1").first()).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `${screenshotDirectory}/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

async function mutation(
  page: Page,
  control: Locator,
  path: string,
  method = "POST",
): Promise<Row> {
  const pending = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === method,
  );
  await control.click();
  const response = await pending;
  expect(response.status(), `${method} ${path}`).toBe(200);
  return (await response.json()) as Row;
}

async function login(page: Page, email: string, secret = password) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function registerLearner(page: Page, prefix: string) {
  const email = `${prefix}-${Date.now()}-${test.info().workerIndex}@example.test`;
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Reference QA Learner");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create free account" }).click();
  await page
    .getByRole("link", { name: "Open local verification link" })
    .click();
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByText("You’re ready.")).toBeVisible();
  await login(page, email);
  return email;
}

async function focusData(page: Page) {
  const response = await page.request.get("/api/workspace/focus-sessions");
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as {
    active: (Row & { elapsedSeconds: number }) | null;
    items: Row[];
    todaySeconds: number;
  };
}

test("private workspace persists lists, source, investigations, measured focus and knowledge checks", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const email = await registerLearner(page, "workspace-qa");
  const suffix = Date.now();
  const listTitle = `QA deliberate practice ${suffix}`;
  const snippetTitle = `QA invariant snippet ${suffix}`;
  const bugTitle = `QA boundary investigation ${suffix}`;
  const source =
    "public class CounterInvariant {\n  public static boolean valid(int count) {\n    return count >= 0;\n  }\n}\n";

  await page.goto("/lists");
  await page.getByRole("button", { name: "Create list", exact: true }).click();
  await page.getByLabel("List title", { exact: true }).fill(listTitle);
  await page
    .getByLabel("Description", { exact: true })
    .fill("Synthetic browser QA: two original free learning items.");
  for (const item of learningItems) {
    await page.getByLabel("Add a learning item").selectOption(item.id);
    await page.getByRole("button", { name: "Add item", exact: true }).click();
  }
  await page
    .getByRole("button", {
      name: `Move ${learningItems[1].title} up`,
      exact: true,
    })
    .click();
  await expect(
    page
      .getByRole("list", { name: "Ordered learning items", exact: true })
      .locator("li strong"),
  ).toHaveText([learningItems[1].title, learningItems[0].title]);
  const savedList = await mutation(
    page,
    page.getByRole("button", { name: "Save list", exact: true }),
    "/api/workspace/lists",
  );
  expect(savedList.contentIds).toEqual([
    learningItems[1].id,
    learningItems[0].id,
  ]);
  // The client persists the opened-list ID after refreshing its queries.
  // Wait for that visible state before reloading rather than racing the save UI.
  await expect(
    page.getByRole("list", {
      name: "Saved ordered learning items",
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  const savedOrder = page.getByRole("list", {
    name: "Saved ordered learning items",
    exact: true,
  });
  await expect(savedOrder.getByRole("link")).toHaveText([
    learningItems[1].title,
    learningItems[0].title,
  ]);
  await screenshot(page, "list-workspace-desktop");

  await page.goto("/code-workspace");
  await page.getByRole("button", { name: "New snippet", exact: true }).click();
  await page.getByLabel("Snippet title").fill(snippetTitle);
  await expect(
    page.getByRole("combobox", { name: "Language: Java", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".ps-full-editor .monaco-editor")).toBeVisible();
  const snippetSource = await editorInput(
    page.locator(".ps-full-editor"),
    "Snippet code",
  );
  await snippetSource.fill(source);
  await mutation(
    page,
    page.getByRole("button", { name: "Save snippet", exact: true }),
    "/api/workspace/snippets",
  );
  await expect(snippetSource.surface).not.toBeVisible();
  await page.reload();
  const snippetCard = page.locator(".ps-snippet-card").filter({
    has: page.getByRole("heading", { name: snippetTitle, exact: true }),
  });
  await snippetCard
    .getByRole("button", { name: "Open snippet", exact: true })
    .click();
  const restoredSnippet = await editorInput(
    page.locator(".ps-full-editor"),
    "Snippet code",
  );
  await expectCode(restoredSnippet, source);
  await expect(
    page.getByRole("combobox", { name: "Language: Java", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Save snippet stores private source. It does not run tests or award verified completion.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.locator(".ps-full-editor .monaco-editor")).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Use accessible text editor",
      exact: true,
    }),
  ).toHaveCount(0);
  await screenshot(page, "code-workspace-desktop");
  await expectCode(restoredSnippet, source);
  await page
    .getByRole("button", { name: "Discard editor", exact: true })
    .click();

  await page.goto("/bug-tracker");
  await page.getByRole("button", { name: "Track a bug", exact: true }).click();
  await page.getByLabel("Bug title").fill(bugTitle);
  await page
    .getByLabel("Investigation notes")
    .fill(
      "Synthetic QA reproduction: a counter can receive a negative input. Review its boundary contract before changing behavior.",
    );
  await page.getByLabel("Investigation status").selectOption("INVESTIGATING");
  const bug = await mutation(
    page,
    page.getByRole("button", { name: "Save bug record", exact: true }),
    "/api/workspace/bugs",
  );
  const bugCard = page.locator(".ps-bug-card").filter({
    has: page.getByRole("heading", { name: bugTitle, exact: true }),
  });
  await bugCard.getByRole("button", { name: "Edit", exact: true }).click();
  await page
    .getByLabel("Root cause", { exact: true })
    .fill("The precondition was not stated at the boundary.");
  await page
    .getByLabel("Resolution and limits", { exact: true })
    .fill(
      "Document the invariant and reject negative input. This note does not prove that executable tests passed.",
    );
  await page.getByLabel("Investigation status").selectOption("RESOLVED");
  await mutation(
    page,
    page.getByRole("button", { name: "Save bug record", exact: true }),
    `/api/workspace/bugs/${String(bug.id)}`,
    "PUT",
  );
  await expect(
    bugCard.getByText("The precondition was not stated at the boundary.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await expect(bugCard.getByText("RESOLVED", { exact: true })).toBeVisible();
  await expect(
    bugCard.getByText("The precondition was not stated at the boundary.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await screenshot(page, "bug-tracker-mobile");
  await page.setViewportSize({ width: 1440, height: 1000 });

  await page.goto("/focus");
  const intention = `QA measured focus ${suffix}`;
  await page.getByLabel("Session intention").fill(intention);
  await page.getByLabel("Planned minutes", { exact: true }).fill("5");
  const started = await mutation(
    page,
    page.getByRole("button", { name: "Start focus session", exact: true }),
    "/api/workspace/focus-sessions",
  );
  expect(started.status).toBe("RUNNING");
  expect(started.provenance).toBe("RECORDED_TIMER");
  expect(started.creditedSeconds).toBe(0);
  // Wait on actual server elapsed time; do not advance a browser or backend fake clock.
  await expect
    .poll(async () => (await focusData(page)).active?.elapsedSeconds ?? 0)
    .toBeGreaterThanOrEqual(1);
  const paused = await mutation(
    page,
    page.getByRole("button", { name: "Pause timer", exact: true }),
    `/api/workspace/focus-sessions/${String(started.id)}/pause`,
  );
  expect(paused.status).toBe("PAUSED");
  expect(paused.runningSince).toBeNull();
  const pausedSeconds = Number(paused.elapsedSeconds);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Resume timer", exact: true }),
  ).toBeVisible();
  expect((await focusData(page)).active?.elapsedSeconds).toBe(pausedSeconds);
  await mutation(
    page,
    page.getByRole("button", { name: "Resume timer", exact: true }),
    `/api/workspace/focus-sessions/${String(started.id)}/resume`,
  );
  await expect
    .poll(async () => (await focusData(page)).active?.elapsedSeconds ?? 0)
    .toBeGreaterThan(pausedSeconds);
  const completed = await mutation(
    page,
    page.getByRole("button", { name: "Finish and save", exact: true }),
    `/api/workspace/focus-sessions/${String(started.id)}/complete`,
  );
  expect(completed.status).toBe("COMPLETED");
  expect(completed.provenance).toBe("RECORDED_TIMER");
  expect(Number(completed.creditedSeconds)).toBeGreaterThanOrEqual(2);
  expect(Number(completed.creditedSeconds)).toBeLessThan(5 * 60);
  expect(completed.creditedSeconds).toBe(completed.elapsedSeconds);
  await page.reload();
  const recorded = await focusData(page);
  expect(recorded.active).toBeNull();
  expect(recorded.todaySeconds).toBe(Number(completed.creditedSeconds));
  const focusRow = page.getByRole("row").filter({ hasText: intention });
  await expect(focusRow).toContainText("COMPLETED");
  await expect(focusRow).toContainText("RECORDED_TIMER");
  await expect(focusRow).not.toContainText("05:00");
  await screenshot(page, "focus-session-desktop");

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Add subjects", exact: true }).click();
  const subjectPicker = page.getByRole("dialog", {
    name: "Choose your subjects",
    exact: true,
  });
  await expect(subjectPicker).toBeVisible();
  await mutation(
    page,
    subjectPicker.getByRole("button", {
      name: "Pin SQL practice",
      exact: true,
    }),
    "/api/workspace/pins",
    "PUT",
  );
  await mutation(
    page,
    subjectPicker.getByRole("button", {
      name: "Pin Low-level design",
      exact: true,
    }),
    "/api/workspace/pins",
    "PUT",
  );
  await subjectPicker
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await expect(subjectPicker).toBeHidden();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Unpin SQL practice", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("button", { name: "Unpin Low-level design", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  await page.goto(`/aptitude/quantitative?question=${queueQuestion.id}`);
  await expect(
    page.getByRole("region", { name: "Set overview", exact: true }),
  ).toBeVisible();
  const aptitudeAttempt = await mutation(
    page,
    page.getByRole("button", { name: "Start practising", exact: true }),
    "/api/aptitude/sessions",
  );
  const aptitudeAttemptUrl = page.url();
  await mutation(
    page,
    page.getByRole("radio", {
      name: queueQuestion.options[queueQuestion.answer],
      exact: false,
    }),
    `/api/aptitude/sessions/${aptitudeAttempt.id}/answers/${queueQuestion.id}`,
    "PUT",
  );
  const answer = await mutation(
    page,
    page.getByRole("button", { name: "Check answer", exact: true }),
    `/api/aptitude/sessions/${aptitudeAttempt.id}/check`,
  );
  const checkedQuestion = (answer.questions as Row[]).find(
    (question) => question.id === queueQuestion.id,
  )!;
  expect((checkedQuestion.feedback as Row).correct).toBe(true);
  expect(answer.provenance).toBe("SERVER_KNOWLEDGE_CHECK");
  expect(answer.verifiedCoding).toBe(false);
  await expect(page.locator(".aw-feedback")).toContainText("Correct.");
  await expect(page.locator(".aw-workspace")).toContainText(
    "not a verified coding result",
  );
  await screenshot(page, "aptitude-check-desktop");

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByText("Your next chapter")).toBeVisible();
  await login(page, email);
  await page.goto("/lists");
  const listCard = page.locator(".ps-list-card").filter({
    has: page.getByRole("heading", { name: listTitle, exact: true }),
  });
  await listCard
    .getByRole("button", { name: "Open list", exact: true })
    .click();
  await expect(savedOrder.getByRole("link")).toHaveText([
    learningItems[1].title,
    learningItems[0].title,
  ]);
  await page.goto(aptitudeAttemptUrl);
  await expect(page.locator(".aw-feedback")).toContainText("Correct.");
  expect(errors).toEqual([]);
});

test("community consent, reviewed comments and private support replies use real role-separated sessions", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await registerLearner(page, "community-qa");
  const adminContext = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  const anonymousContext = await browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  const adminPage = await adminContext.newPage();
  const anonymousPage = await anonymousContext.newPage();
  const errors: string[] = [];
  for (const surface of [page, adminPage, anonymousPage])
    surface.on("pageerror", (error) => errors.push(error.message));
  const suffix = Date.now();
  const title = `QA discussion awaiting review ${suffix}`;
  const postBody =
    "Synthetic browser QA discussion: how would you state a counter invariant? This is not a learner testimonial or hiring claim.";
  const commentBody = `Synthetic QA reply ${suffix}: state the allowed input range before choosing a data structure.`;
  try {
    await page.goto("/community");
    await page
      .getByRole("button", { name: "Write a post", exact: true })
      .click();
    await page.getByLabel("Post title").fill(title);
    await page.getByLabel("Post category").selectOption("DISCUSSION");
    await page.getByLabel("Your post", { exact: true }).fill(postBody);
    await expect(
      page.getByRole("button", { name: "Submit for review", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("checkbox", { name: /I want this contribution to be public/ })
      .check();
    const post = await mutation(
      page,
      page.getByRole("button", { name: "Submit for review", exact: true }),
      "/api/community/posts",
    );
    expect(post.status).toBe("PENDING");
    const postPath = `/community/${String(post.id)}`;
    await page
      .getByRole("button", { name: "My submissions", exact: true })
      .click();
    const ownPost = page
      .locator(".community-list-item")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
    await expect(ownPost.getByText("PENDING", { exact: true })).toBeVisible();
    await screenshot(page, "community-pending-desktop");
    await anonymousPage.goto(postPath);
    await expect(
      anonymousPage.getByText("Could not load this page", { exact: true }),
    ).toBeVisible();
    await anonymousPage.goto(`/community?q=${encodeURIComponent(title)}`);
    await expect(
      anonymousPage.getByRole("heading", { name: title, exact: true }),
    ).not.toBeVisible();

    await login(adminPage, "admin@quavik.local", "AdminQuavik!2026");
    await adminPage.goto("/admin/moderation");
    const moderationPost = adminPage.locator(".moderation-item").filter({
      has: adminPage.getByRole("heading", { name: title, exact: true }),
    });
    await moderationPost.getByLabel("Review outcome").selectOption("PUBLISHED");
    await moderationPost
      .getByLabel("Review note")
      .fill("Synthetic QA post checked for safe public wording.");
    await screenshot(adminPage, "moderation-queue-desktop");
    await mutation(
      adminPage,
      moderationPost.getByRole("button", { name: "Apply review", exact: true }),
      `/api/admin/community/${String(post.id)}/review`,
    );
    await anonymousPage.goto(postPath);
    await expect(
      anonymousPage.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(anonymousPage.locator(".community-article")).toContainText(
      postBody,
    );
    await expect(
      anonymousPage.getByText(
        "Synthetic QA post checked for safe public wording.",
        { exact: false },
      ),
    ).not.toBeVisible();

    await page.goto(postPath);
    await page.getByLabel("Your comment", { exact: true }).fill(commentBody);
    const comment = await mutation(
      page,
      page.getByRole("button", { name: "Send for review", exact: true }),
      `/api/community/posts/${String(post.id)}/comments`,
    );
    expect(comment.status).toBe("PENDING");
    await expect(
      page.locator(".community-comment").filter({ hasText: commentBody }),
    ).toContainText("PENDING");
    await anonymousPage.reload();
    await expect(anonymousPage.locator(".community-comment")).toHaveCount(0);
    await adminPage.reload();
    const moderationComment = adminPage
      .locator(".moderation-item")
      .filter({ hasText: commentBody });
    await moderationComment
      .getByLabel("Review outcome")
      .selectOption("PUBLISHED");
    await mutation(
      adminPage,
      moderationComment.getByRole("button", {
        name: "Apply review",
        exact: true,
      }),
      `/api/admin/community/${String(comment.id)}/review`,
    );
    await anonymousPage.reload();
    await expect(
      anonymousPage
        .locator(".community-comment")
        .filter({ hasText: commentBody }),
    ).toContainText("PUBLISHED");
    await anonymousPage.setViewportSize({ width: 390, height: 844 });
    expect(
      await anonymousPage.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
    await screenshot(anonymousPage, "community-reviewed-mobile");

    const subject = `QA private support request ${suffix}`;
    const reply =
      "Synthetic QA support reply: the saved learning record is retained. No external mail was sent.";
    await page.goto("/support");
    await page.getByLabel("Support subject").fill(subject);
    await page
      .getByLabel("What happened?")
      .fill(
        "Synthetic browser QA request for the local application inbox. No real customer or production issue is being reported.",
      );
    const ticket = await mutation(
      page,
      page.getByRole("button", { name: "Save support request", exact: true }),
      "/api/support/tickets",
    );
    await adminPage.reload();
    const supportTicket = adminPage.locator(".support-ticket").filter({
      has: adminPage.getByRole("heading", { name: subject, exact: true }),
    });
    await supportTicket.getByLabel("Support status").selectOption("RESOLVED");
    await supportTicket.getByLabel("Response", { exact: true }).fill(reply);
    await mutation(
      adminPage,
      supportTicket.getByRole("button", { name: "Save response", exact: true }),
      `/api/admin/support/${String(ticket.id)}`,
      "PATCH",
    );
    await page.reload();
    const ownTicket = page.locator(".support-ticket").filter({
      has: page.getByRole("heading", { name: subject, exact: true }),
    });
    await expect(ownTicket).toContainText(reply);
    await expect(ownTicket).toContainText("RESOLVED");
    await screenshot(page, "support-reply-desktop");

    // Archive this explicitly synthetic QA post through the real reporting/moderation UI.
    await page.goto(postPath);
    await page.getByText("Report a concern", { exact: true }).click();
    await page
      .getByLabel("Reason", { exact: true })
      .fill(
        "Synthetic QA cleanup: archive this test-created discussion after the workflow is verified.",
      );
    await mutation(
      page,
      page.getByRole("button", { name: "Send report", exact: true }),
      `/api/community/posts/${String(post.id)}/reports`,
    );
    await adminPage.reload();
    const report = adminPage
      .locator(".moderation-section")
      .filter({
        has: adminPage.getByRole("heading", {
          name: "Reported concerns",
          exact: true,
        }),
      })
      .locator("article")
      .filter({
        has: adminPage.getByRole("link", { name: title, exact: true }),
      });
    await mutation(
      adminPage,
      report.getByRole("button", { name: "Archive post", exact: true }),
      `/api/admin/community/${String(post.id)}/review`,
    );
    await anonymousPage.reload();
    await expect(
      anonymousPage.getByText("Could not load this page", { exact: true }),
    ).toBeVisible();
    await page.goto("/community?view=mine");
    await expect(ownPost.getByText("ARCHIVED", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await adminContext.close();
    await anonymousContext.close();
  }
});
