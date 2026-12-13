import {
  test,
  expect,
  type Page,
  type Browser,
  type BrowserContext,
  type APIResponse,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

test.skip(
  process.env.QUAVIK_ADMIN_QA !== "true",
  "Explicit QUAVIK_ADMIN_QA=true is required for isolated administrative QA mutations.",
);
const captures = "test-results/screenshots/admin-experience";

test.beforeEach(async ({ request }) => {
  const response = await request.get("/api/config");
  expect(response.status()).toBe(200);
  expect(
    (await response.json()).development,
    "Administrative browser checks require an explicitly isolated development database.",
  ).toBe(true);
});

async function adminSignIn(page: Page) {
  await page.goto("/admin/login");
  await page.getByLabel("Administrator email").fill("admin@quavik.local");
  await page.getByLabel("Administrator password").fill("AdminQuavik!2026");
  await page.getByRole("button", { name: "Open publishing studio" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(
    page.getByRole("heading", { name: "A thoughtful place to publish." }),
  ).toBeVisible();
}
async function learnerSignIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill("learner@quavik.local");
  await page.getByLabel("Password", { exact: true }).fill("LearnQuavik!2026");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}
async function mutate(
  page: Page,
  path: string,
  method: string,
  body?: unknown,
): Promise<APIResponse> {
  const csrfResponse = await page.request.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return page.request.fetch("/api" + path, {
    method,
    headers: { [csrf.headerName]: csrf.token },
    data: body,
  });
}
async function capture(page: Page, name: string) {
  await mkdir(captures, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({
    path: `${captures}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}
async function checkWidth(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "The page must not scroll horizontally.",
  ).toBe(true);
}
async function restoreVersioned(
  page: Page,
  path: string,
  baseline: Record<string, unknown>,
) {
  const response = await page.request.get("/api" + path);
  expect(response.status()).toBe(200);
  const current = await response.json();
  const restored = await mutate(page, path, "PUT", {
    ...baseline,
    expectedVersion: current.version,
  });
  expect(restored.ok(), `Restore ${path}: ${await restored.text()}`).toBe(true);
}
async function guestContext(
  browser: Browser,
  baseURL: string | undefined,
): Promise<BrowserContext> {
  return browser.newContext({
    baseURL,
    viewport: { width: 1440, height: 1000 },
  });
}

test("website copy reaches anonymous learners and the mobile admin drawer remains usable", async ({
  page,
  browser,
  baseURL,
}) => {
  const suffix = Date.now();
  const headline = `Practise deliberately. Investigate clearly. ${suffix}`;
  const question = `How is this authored learning reviewed? ${suffix}`;
  const answer =
    "An editor reviews the original material; a knowledge check and trusted coding verification remain distinct.";
  const footer = `Original learning, maintained with care. QA ${suffix}`;
  await adminSignIn(page);
  const baselineResponse = await page.request.get("/api/admin/studio/site");
  expect(baselineResponse.status()).toBe(200);
  const baseline = await baselineResponse.json();
  const guest = await guestContext(browser, baseURL);
  try {
    await page.goto("/admin?section=site");
    await page.getByLabel("Hero headline").fill(headline);
    const faqNumber = baseline.faqs.length + 1;
    await page.getByRole("button", { name: "Add FAQ", exact: true }).click();
    await page
      .getByLabel(`FAQ ${faqNumber} question`, { exact: true })
      .fill(question);
    await page
      .getByLabel(`FAQ ${faqNumber} answer`, { exact: true })
      .fill(answer);
    await page.getByLabel("Footer text", { exact: true }).fill(footer);
    const linkNumber = baseline.footerLinks.length + 1;
    await page
      .getByRole("button", { name: "Add footer link", exact: true })
      .click();
    await page
      .getByLabel(`Footer link ${linkNumber} label`, { exact: true })
      .fill("QA learning events");
    await page
      .getByLabel(`Footer link ${linkNumber} URL`, { exact: true })
      .fill("/events");
    await page.getByRole("button", { name: "Preview website copy" }).click();
    await expect(page.getByRole("heading", { name: headline })).toBeVisible();
    await page.getByRole("button", { name: "Edit website" }).click();
    await page
      .getByRole("button", { name: "Save website configuration" })
      .click();
    await expect(
      page.getByText("Website configuration updated", { exact: true }),
    ).toBeVisible();
    await page.getByLabel("Hero headline").scrollIntoViewIfNeeded();
    await capture(page, "site-editor-desktop");

    const publicPage = await guest.newPage();
    await publicPage.goto("/");
    await expect(
      publicPage.getByRole("heading", { name: headline, level: 1 }),
    ).toBeVisible();
    await capture(publicPage, "published-site-hero");
    await publicPage
      .locator(".site-faq summary")
      .filter({ hasText: question })
      .click();
    await expect(publicPage.getByText(answer, { exact: true })).toBeVisible();
    await expect(publicPage.getByText(footer, { exact: true })).toBeVisible();
    await expect(
      publicPage.getByRole("link", { name: "QA learning events", exact: true }),
    ).toHaveAttribute("href", "/events");
    await publicPage.locator(".site-faq").scrollIntoViewIfNeeded();
    await capture(publicPage, "published-site-faq-footer");
    expect((await publicPage.request.get("/api/auth/me")).status()).toBe(401);

    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await checkWidth(page);
      if (width < 761) {
        const opener = page.getByRole("button", {
          name: "Open admin navigation",
          exact: true,
        });
        await opener.click();
        await expect(opener).toHaveAttribute("aria-expanded", "true");
        const close = page.getByRole("button", {
          name: "Close admin navigation",
          exact: true,
        });
        await expect(close).toBeFocused();
        await expect(
          page.getByRole("complementary", {
            name: "Administration navigation",
          }),
        ).toBeVisible();
        const backdrop = page.getByRole("button", {
          name: "Dismiss admin navigation overlay",
          exact: true,
        });
        await backdrop.hover({ position: { x: 300, y: 100 } });
        await expect(backdrop).toHaveCSS(
          "background-color",
          /^rgba\(0, 0, 0, 0\.[0-9]+\)$/,
        );
        await checkWidth(page);
        if (width === 390) await capture(page, "admin-mobile-drawer");
        await page.keyboard.press("Escape");
        await expect(opener).toBeFocused();
        await expect(opener).toHaveAttribute("aria-expanded", "false");
        await expect(page.locator("#studio-navigation")).toHaveAttribute(
          "inert",
          "",
        );
      }
      await checkWidth(page);
      if (width === 390) await capture(page, "admin-mobile-site-editor");
    }
  } finally {
    await restoreVersioned(page, "/admin/studio/site", baseline);
    await guest.close();
  }
});

test("a reviewed authored aptitude question hides its answer and records real wrong and correct checks", async ({
  page,
  browser,
  baseURL,
}) => {
  const suffix = Date.now();
  const id = `qa-reasoning-${suffix}`;
  const title = `QA authored invariant question ${suffix}`;
  const explanation =
    "A database uniqueness constraint protects the invariant across independent application instances.";
  await adminSignIn(page);
  const guest = await guestContext(browser, baseURL);
  const learner = await guestContext(browser, baseURL);
  let created = false;
  try {
    await page.goto("/admin?section=aptitude");
    await page.getByRole("button", { name: "New aptitude question" }).click();
    await page.getByLabel("Question title").fill(title);
    await page.getByLabel("Question stable ID").fill(id);
    await page.getByLabel("Question section").selectOption("LOGICAL");
    await page.getByLabel("Question topic").fill("Invariants");
    await page.getByLabel("Question minutes").fill("4");
    await page
      .getByLabel("Question prompt (Markdown)")
      .fill(
        "Two independent API instances allocate one unique resource. Which mechanism can enforce uniqueness across both instances?",
      );
    for (const [index, text] of [
      "An instance-local lock",
      "A database uniqueness constraint",
      "An optimistic-looking UI",
      "An unrelated request timer",
    ].entries())
      await page
        .getByLabel(`Answer option ${index + 1}`, { exact: true })
        .fill(text);
    await page.getByLabel("Correct answer", { exact: true }).selectOption("1");
    await page.getByLabel("Reviewed answer explanation").fill(explanation);
    await page.getByRole("checkbox", { name: /I reviewed the prompt/ }).check();
    await page.getByRole("button", { name: "Save question draft" }).click();
    await expect(
      page.getByText("Question draft saved", { exact: true }),
    ).toBeVisible();
    created = true;
    let publicResponse = await guest.request.get(
      `/api/aptitude/questions?q=${encodeURIComponent(title)}`,
    );
    expect(
      (await publicResponse.json()).items.some(
        (item: { id: string }) => item.id === id,
      ),
    ).toBe(false);
    await page.getByRole("button", { name: "Validate", exact: true }).click();
    await expect(
      page.getByText("Question passed publication checks", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Publish question", exact: true })
      .click();
    await expect(
      page.getByText("Question published", { exact: true }),
    ).toBeVisible();
    publicResponse = await guest.request.get(
      `/api/aptitude/questions?q=${encodeURIComponent(title)}`,
    );
    expect(publicResponse.status()).toBe(200);
    const publicQuestion = (await publicResponse.json()).items.find(
      (item: { id: string }) => item.id === id,
    );
    expect(publicQuestion).toBeTruthy();
    expect(publicQuestion).not.toHaveProperty("answer");
    expect(publicQuestion).not.toHaveProperty("explanation");
    expect(publicQuestion).not.toHaveProperty("reviewed");

    const learnerPage = await learner.newPage();
    await learnerSignIn(learnerPage);
    await learnerPage.goto(
      `/aptitude/logical?q=${encodeURIComponent(title)}&question=${id}`,
    );
    await expect(
      learnerPage.getByRole("heading", { name: title, level: 2 }),
    ).toBeVisible();
    await expect(
      learnerPage.getByText(explanation, { exact: true }),
    ).toHaveCount(0);
    await learnerPage
      .getByRole("radio", { name: /An instance-local lock/ })
      .check();
    const wrongResponse = learnerPage.waitForResponse(
      (response) =>
        response.url().endsWith(`/aptitude/questions/${id}/attempts`) &&
        response.request().method() === "POST",
    );
    await learnerPage
      .getByRole("button", { name: "Check answer", exact: true })
      .click();
    const wrong = await (await wrongResponse).json();
    expect(wrong.correct).toBe(false);
    await expect(
      learnerPage.getByRole("heading", { name: "A useful one to revisit." }),
    ).toBeVisible();
    await expect(
      learnerPage.getByText(explanation, { exact: true }),
    ).toBeVisible();
    await learnerPage.locator(".aptitude-result").scrollIntoViewIfNeeded();
    await capture(learnerPage, "authored-question-wrong-answer");
    await learnerPage
      .getByRole("radio", { name: /A database uniqueness constraint/ })
      .check();
    const correctResponse = learnerPage.waitForResponse(
      (response) =>
        response.url().endsWith(`/aptitude/questions/${id}/attempts`) &&
        response.request().method() === "POST",
    );
    await learnerPage
      .getByRole("button", { name: "Check answer", exact: true })
      .click();
    const correct = await (await correctResponse).json();
    expect(correct.correct).toBe(true);
    await expect(
      learnerPage.getByRole("heading", { name: "Correct reasoning." }),
    ).toBeVisible();
    await expect(
      learnerPage.getByText(
        "SERVER KNOWLEDGE CHECK · NOT CODING VERIFICATION",
        { exact: true },
      ),
    ).toBeVisible();
    const history = await learnerPage.request.get("/api/aptitude/attempts");
    const attempts = (await history.json()).filter(
      (attempt: { questionId: string }) => attempt.questionId === id,
    );
    expect(attempts).toHaveLength(2);
    expect(
      attempts.map((attempt: { correct: boolean }) => attempt.correct).sort(),
    ).toEqual([false, true]);
    await learnerPage.locator(".aptitude-result").scrollIntoViewIfNeeded();
    await capture(learnerPage, "authored-question-correct-answer");
  } finally {
    if (created) {
      const currentResponse = await page.request.get(
        `/api/admin/aptitude/questions/${id}`,
      );
      if (currentResponse.ok()) {
        const current = await currentResponse.json();
        const archived = await mutate(
          page,
          `/admin/aptitude/questions/${id}/archive`,
          "POST",
          { version: current.version },
        );
        expect(archived.ok(), await archived.text()).toBe(true);
      }
    }
    await guest.close();
    await learner.close();
  }
});

test("roadmap ordering, actual product pricing, and UTC daily scheduling reach the learning app", async ({
  page,
  browser,
  baseURL,
}) => {
  await adminSignIn(page);
  const roadmap = await (
    await page.request.get("/api/admin/studio/roadmap")
  ).json();
  const pack = await (await page.request.get("/api/admin/studio/pack")).json();
  const daily = await (
    await page.request.get("/api/admin/studio/daily-challenges")
  ).json();
  const today = new Date().toISOString().slice(0, 10);
  const previousDaily = daily.find(
    (item: { date: string }) => item.date === today,
  );
  const description = `QA authored section: practise explicit invariants ${Date.now()}.`;
  const guest = await guestContext(browser, baseURL);
  try {
    await page.goto("/admin?section=roadmap");
    await page
      .getByLabel("Section 1 description", { exact: true })
      .fill(description);
    await page
      .getByRole("button", { name: "Move section 1 down", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Save roadmap", exact: true })
      .click();
    await expect(
      page.getByText("Roadmap updated", { exact: true }),
    ).toBeVisible();
    const publicPage = await guest.newPage();
    await publicPage.goto("/prep?area=ALL&view=roadmap");
    await expect(publicPage.locator(".roadmap-section h2").first()).toHaveText(
      roadmap.sections[1].title,
    );
    await expect(
      publicPage
        .locator(".roadmap-section")
        .nth(1)
        .getByText(description, { exact: true }),
    ).toBeVisible();
    const publicRoadmap = await (
      await publicPage.request.get("/api/roadmap")
    ).json();
    expect(
      publicRoadmap.sections
        .slice(0, 2)
        .map((section: { id: string }) => section.id),
    ).toEqual([roadmap.sections[1].id, roadmap.sections[0].id]);
    await capture(publicPage, "published-roadmap-order");

    await page.goto("/admin?section=pack");
    await page
      .getByLabel("Product title", { exact: true })
      .fill("QA one-time incident investigations");
    await page.getByLabel("Price in minor units", { exact: true }).fill("2400");
    await page.getByLabel("Currency", { exact: true }).selectOption("INR");
    await page
      .getByRole("button", { name: "Save product", exact: true })
      .click();
    await expect(
      page.getByText("Product price updated", { exact: true }),
    ).toBeVisible();
    await publicPage.goto("/pricing");
    await expect(publicPage.locator(".featured-price .price")).toContainText(
      "₹24.00",
    );
    await expect(
      publicPage.getByText(
        "Payment configuration is unavailable. You will not be charged and no access is granted.",
        { exact: true },
      ),
    ).toBeVisible();
    const publicConfig = await (
      await publicPage.request.get("/api/config")
    ).json();
    expect(publicConfig.currency).toBe("INR");
    expect(Number(publicConfig.price)).toBe(24);
    expect(publicConfig.paymentAvailable).toBe(false);
    await capture(publicPage, "persisted-product-pricing");

    await page.goto("/admin?section=daily");
    await page.getByLabel("Challenge date (UTC)", { exact: true }).fill(today);
    await page
      .getByLabel("Challenge content", { exact: true })
      .selectOption("dsa-window-sum");
    await page
      .getByRole("button", { name: "Save daily challenge", exact: true })
      .click();
    await expect(
      page.getByText("Daily challenge scheduled", { exact: true }),
    ).toBeVisible();
    await publicPage.goto("/daily-challenge");
    await expect(publicPage.locator(".daily-challenge h2")).toHaveText(
      "Peak inspection window",
    );
    await expect(publicPage.locator(".daily-challenge time")).toHaveText(today);
    await expect(
      publicPage
        .locator(".daily-challenge")
        .getByRole("link", { name: "Open today’s problem" }),
    ).toHaveAttribute("href", "/content/dsa-window-sum");
    await publicPage.goto("/dashboard");
    await expect(publicPage.locator(".daily-challenge h2")).toHaveText(
      "Peak inspection window",
    );
    await expect(publicPage.locator(".daily-challenge time")).toHaveText(today);
    await capture(publicPage, "scheduled-daily-dashboard");
  } finally {
    await restoreVersioned(page, "/admin/studio/roadmap", roadmap);
    await restoreVersioned(page, "/admin/studio/pack", pack);
    const currentDaily = await (
      await page.request.get("/api/admin/studio/daily-challenges")
    ).json();
    const current = currentDaily.find(
      (item: { date: string }) => item.date === today,
    );
    if (current) {
      const restored = previousDaily
        ? await mutate(page, `/admin/studio/daily-challenges/${today}`, "PUT", {
            contentId: previousDaily.contentId,
            expectedVersion: current.version,
          })
        : await mutate(
            page,
            `/admin/studio/daily-challenges/${today}?expectedVersion=${current.version}`,
            "DELETE",
          );
      expect(restored.ok(), await restored.text()).toBe(true);
    }
    await guest.close();
  }
});
