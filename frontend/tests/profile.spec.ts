import {
  expect,
  test as base,
  type APIRequestContext,
  type APIResponse,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

type Profile = {
  displayName: string;
  handle: string;
  headline: string;
  bio: string;
  location: string;
  githubUrl: string;
  linkedinUrl: string;
  websiteUrl: string;
  avatarColor: string;
  timezone: string;
  isPublic: boolean;
  showStats: boolean;
  showActivity: boolean;
  version: number;
};
type ProfileResponse = {
  isOwner: boolean;
  preview?: boolean;
  profile: Profile;
  stats?: Record<string, unknown>;
  activity?: unknown;
  recentActivity?: unknown;
  availableYears?: number[];
};
type Learner = {
  api: APIRequestContext;
  email: string;
  handle: string;
};

const password = "ProfileJourney!2026";
const screenshots = "test-results/screenshots/profile";
const test = base.extend<{ learner: Learner }>({
  learner: async ({ playwright, baseURL, request }, use) => {
    // Check the explicit UI opt-in before making even a configuration request.
    // Registration goes directly to the disposable API, never through an unknown proxy.
    expect(
      process.env.UI_BASE_URL,
      "Explicit isolated preview is required",
    ).toBe("http://127.0.0.1:4173");
    expect(baseURL).toBe("http://127.0.0.1:4173");
    const apiUrl = process.env.QA_API_URL ?? "http://127.0.0.1:8081";
    expect(apiUrl, "Only the isolated QA API may receive fixtures").toBe(
      "http://127.0.0.1:8081",
    );
    const api = await playwright.request.newContext({ baseURL: apiUrl });
    try {
      for (const transport of [api, request]) {
        const response = await transport.get("/api/config");
        expect(response.status()).toBe(200);
        expect((await response.json()).development).toBe(true);
      }
      const suffix = `${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
      const email = `profile-qa-${suffix}@example.test`;
      const registered = await mutate(api, "/auth/register", "POST", {
        displayName: "Profile QA Learner",
        email,
        password,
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
      await use({ api, email, handle: `qa${suffix}` });
    } finally {
      await api.dispose();
    }
  },
});

test.skip(
  process.env.QUAVIK_PROFILE_QA !== "true",
  "Profile mutations require explicit opt-in and a disposable API on 8081 behind preview 4173.",
);
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
});

async function mutate(
  api: APIRequestContext,
  path: string,
  method: string,
  data?: unknown,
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

async function owner(api: APIRequestContext): Promise<ProfileResponse> {
  const response = await api.get("/api/profile/me");
  expect(response.status()).toBe(200);
  return response.json();
}

function update(profile: Profile, changes: Partial<Profile> = {}) {
  const value = { ...profile, ...changes };
  return {
    expectedVersion: profile.version,
    displayName: value.displayName,
    handle: value.handle,
    headline: value.headline,
    bio: value.bio,
    location: value.location,
    githubUrl: value.githubUrl,
    linkedinUrl: value.linkedinUrl,
    websiteUrl: value.websiteUrl,
    avatarColor: value.avatarColor,
    timezone: value.timezone,
    isPublic: value.isPublic,
    showStats: value.showStats,
    showActivity: value.showActivity,
  };
}

async function seed(learner: Learner, changes: Partial<Profile> = {}) {
  const previous = await owner(learner.api);
  const response = await mutate(
    learner.api,
    "/profile/me",
    "PUT",
    update(previous.profile, {
      displayName: "Synthetic Profile Learner",
      handle: learner.handle,
      headline: "Building reliable Java services",
      bio: "A synthetic profile used only for isolated browser verification.",
      location: "Synthetic City",
      githubUrl: "https://github.com/example",
      linkedinUrl: "https://www.linkedin.com/in/example",
      websiteUrl: "https://example.test/learning",
      avatarColor: "TEAL",
      timezone: "Asia/Kolkata",
      isPublic: false,
      showStats: true,
      showActivity: true,
      ...changes,
    }),
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as ProfileResponse;
}

async function login(page: Page, learner: Learner, throughForm = false) {
  if (throughForm) {
    await page.goto("/login");
    await page.getByLabel("Email address", { exact: true }).fill(learner.email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
  } else {
    // Reuse the real authenticated QA session. The persistence journey below
    // separately exercises the login form; this keeps the suite within normal
    // authentication throttles without weakening the application limit.
    await page.context().addCookies((await learner.api.storageState()).cookies);
    await page.goto("/profile");
  }
  const response = await page.request.get("/api/auth/me");
  expect(response.status()).toBe(200);
  expect((await response.json()).email).toBe(learner.email);
  await page.goto("/profile");
}

async function save(page: Page, expectedStatus = 200) {
  const response = page.waitForResponse(
    (value) =>
      new URL(value.url()).pathname === "/api/profile/me" &&
      value.request().method() === "PUT",
    { timeout: 15000 },
  );
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  const result = await response;
  expect(result.status()).toBe(expectedStatus);
  return result;
}

function observe(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["font", "image", "stylesheet", "script"].includes(
        response.request().resourceType(),
      )
    )
      errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
  return errors;
}

async function shot(page: Page, filename: string) {
  await mkdir(screenshots, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `${screenshots}/${filename}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

async function noOverflow(page: Page) {
  const size = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: Math.max(
      document.documentElement.scrollWidth,
      document.body.scrollWidth,
    ),
  }));
  expect(
    size.document,
    "Only the heatmap may scroll inside its own region",
  ).toBeLessThanOrEqual(size.viewport + 1);
}

function publicProjection(
  value: ProfileResponse,
  privateValues: string[] = [],
) {
  expect(value.isOwner).toBe(false);
  const publicFields = new Set([
    "displayName",
    "handle",
    "headline",
    "bio",
    "location",
    "githubUrl",
    "linkedinUrl",
    "websiteUrl",
    "avatarColor",
    "joinedAt",
    "isPublic",
    "showStats",
    "showActivity",
  ]);
  const publicSections = new Set([
    "isOwner",
    "preview",
    "profile",
    "selectedYear",
    "stats",
    "activity",
    "availableYears",
    "recentActivity",
    "caseStudies",
    "caseStudiesRetired",
    "rules",
  ]);
  for (const key of Object.keys(value.profile))
    expect(publicFields.has(key), `Public identity field: ${key}`).toBe(true);
  for (const key of Object.keys(value))
    expect(publicSections.has(key), `Public section: ${key}`).toBe(true);
  expect(value).toMatchObject({ caseStudies: [], caseStudiesRetired: true });
  for (const field of [
    "email",
    "accountId",
    "account_id",
    "version",
    "timezone",
  ])
    expect(value.profile).not.toHaveProperty(field);
  for (const field of [
    "notes",
    "drafts",
    "submissions",
    "explanations",
    "email",
    "accountId",
  ])
    expect(value).not.toHaveProperty(field);
  const json = JSON.stringify(value);
  for (const secret of privateValues) expect(json).not.toContain(secret);
}

test("profile edits persist after reload and a new authenticated session", async ({
  page,
  learner,
}) => {
  const errors = observe(page);
  await page.addInitScript(() =>
    localStorage.setItem("learning-theme", "light"),
  );
  await login(page, learner, true);
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await page
    .getByLabel("Display name", { exact: true })
    .fill("QA Deliberate Engineer");
  await page.getByLabel("Public handle", { exact: true }).fill(learner.handle);
  await page
    .getByLabel("Headline", { exact: true })
    .fill("Investigating boundaries with evidence");
  await page
    .getByLabel("About you", { exact: true })
    .fill("Original synthetic browser profile. No personal information.");
  await page.getByLabel("Location", { exact: true }).fill("Synthetic City");
  await page
    .getByLabel("GitHub URL", { exact: true })
    .fill("https://github.com/example");
  await page
    .getByLabel("LinkedIn URL", { exact: true })
    .fill("https://www.linkedin.com/in/example");
  await page
    .getByLabel("Website URL", { exact: true })
    .fill("https://example.test/profile");
  await page.getByLabel("Timezone", { exact: true }).fill("Asia/Kolkata");
  await page.getByLabel("Avatar color", { exact: true }).selectOption("TEAL");
  await shot(page, "editor-desktop-light");
  await save(page);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "QA Deliberate Engineer", exact: true }),
  ).toBeVisible();
  const persisted = (await owner(learner.api)).profile;
  expect(persisted).toMatchObject({
    handle: learner.handle,
    displayName: "QA Deliberate Engineer",
    headline: "Investigating boundaries with evidence",
    bio: "Original synthetic browser profile. No personal information.",
    location: "Synthetic City",
    timezone: "Asia/Kolkata",
    avatarColor: "TEAL",
    githubUrl: "https://github.com/example",
    linkedinUrl: "https://www.linkedin.com/in/example",
    websiteUrl: "https://example.test/profile",
    isPublic: false,
  });
  expect((await mutate(page.request, "/auth/logout", "POST")).status()).toBe(
    200,
  );
  await login(page, learner, true);
  await expect(
    page.getByRole("heading", { name: persisted.displayName, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await expect(page.getByLabel("Headline", { exact: true })).toHaveValue(
    persisted.headline,
  );
  await expect(page.getByLabel("About you", { exact: true })).toHaveValue(
    persisted.bio,
  );
  expect(errors).toEqual([]);
});

test("a private profile has a sanitized owner preview and no guest access", async ({
  page,
  learner,
  browser,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("learning-theme", "light"),
  );
  const note = `PRIVATE_NOTE_${learner.handle}`;
  const code = `PRIVATE_CODE_${learner.handle}`;
  await seed(learner);
  expect(
    (
      await mutate(learner.api, "/notes", "POST", {
        contentId: "dsa-window-sum",
        text: note,
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await mutate(learner.api, "/drafts/dsa-window-sum", "PUT", { code })
    ).status(),
  ).toBe(200);
  await login(page, learner);
  await page
    .getByRole("button", { name: "Preview public profile", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Synthetic Profile Learner",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(note, { exact: true })).toHaveCount(0);
  await expect(page.getByText(code, { exact: true })).toHaveCount(0);
  await expect(
    page.locator(".lr-profile").getByText(learner.email, { exact: true }),
  ).toHaveCount(0);
  const preview = await learner.api.get("/api/profile/me/preview");
  expect(preview.status()).toBe(200);
  const projection = (await preview.json()) as ProfileResponse;
  expect(projection.preview).toBe(true);
  publicProjection(projection, [note, code, learner.email]);
  await shot(page, "private-public-preview-light");
  const guest = await browser.newContext();
  try {
    const api = await guest.request.get(
      `http://127.0.0.1:4173/api/profiles/${learner.handle}`,
    );
    expect(api.status()).toBe(404);
    const guestPage = await guest.newPage();
    const loaded = guestPage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/profiles/${learner.handle}`,
    );
    await guestPage.goto(`http://127.0.0.1:4173/profile/${learner.handle}`);
    expect((await loaded).status()).toBe(404);
    await expect(
      guestPage.getByRole("heading", {
        name: "Synthetic Profile Learner",
        exact: true,
      }),
    ).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test("publishing exposes the public projection and privacy toggles redact stats and activity", async ({
  page,
  learner,
  browser,
}) => {
  await seed(learner);
  expect(
    (
      await mutate(learner.api, "/progress/lesson-collections", "POST", {
        status: "SELF_COMPLETED",
      })
    ).status(),
  ).toBe(200);
  await login(page, learner);
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  await page.getByRole("checkbox", { name: /^Publish my profile/ }).check();
  await save(page);
  const guest = await browser.newContext();
  try {
    const guestPage = await guest.newPage();
    await guestPage.goto(`http://127.0.0.1:4173/profile/${learner.handle}`);
    await expect(
      guestPage.getByRole("heading", {
        name: "Synthetic Profile Learner",
        exact: true,
      }),
    ).toBeVisible();
    let response = await guest.request.get(
      `http://127.0.0.1:4173/api/profiles/${learner.handle}`,
    );
    expect(response.status()).toBe(200);
    let projection = (await response.json()) as ProfileResponse;
    publicProjection(projection, [learner.email]);
    expect(projection.stats).toMatchObject({
      selfCompleted: 1,
      verified: { total: 0 },
    });
    expect(projection.activity).toMatchObject({
      totalActivities: 1,
      activeDays: 1,
    });
    await page
      .getByRole("button", { name: "Edit profile", exact: true })
      .click();
    await page
      .getByRole("checkbox", { name: /^Show learning statistics/ })
      .uncheck();
    await page
      .getByRole("checkbox", { name: /^Show activity calendar and timeline/ })
      .uncheck();
    await save(page);
    await guestPage.reload();
    response = await guest.request.get(
      `http://127.0.0.1:4173/api/profiles/${learner.handle}`,
    );
    expect(response.status()).toBe(200);
    projection = (await response.json()) as ProfileResponse;
    publicProjection(projection, [learner.email]);
    for (const field of [
      "stats",
      "activity",
      "recentActivity",
      "availableYears",
    ])
      expect(projection).not.toHaveProperty(field);
    await expect(
      guestPage.getByRole("figure", { name: /^Learning activity in/ }),
    ).toHaveCount(0);
    await expect(guestPage.locator(".lr-profile-donut")).toHaveCount(0);
    await expect(
      guestPage.getByText("The activity calendar is private.", { exact: true }),
    ).toBeVisible();
    await expect(
      guestPage
        .getByText("Learning statistics are private.", { exact: true })
        .first(),
    ).toBeVisible();
    await expect(
      guestPage.getByRole("heading", {
        name: "Recent learning activity",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      guestPage.getByRole("button", { name: "Edit profile", exact: true }),
    ).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test("making a published profile private revokes its URL for guests and its owner", async ({
  page,
  learner,
  browser,
}) => {
  await seed(learner, { isPublic: true });
  await login(page, learner);
  const guest = await browser.newContext();
  try {
    const publicPath = `http://127.0.0.1:4173/api/profiles/${learner.handle}`;
    expect((await guest.request.get(publicPath)).status()).toBe(200);
    const revoked = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/profile/me" &&
        response.request().method() === "PUT",
    );
    await page
      .getByRole("button", { name: "Make profile private", exact: true })
      .click();
    expect((await revoked).status()).toBe(200);
    expect((await guest.request.get(publicPath)).status()).toBe(404);
    expect(
      (await learner.api.get(`/api/profiles/${learner.handle}`)).status(),
    ).toBe(404);
    const guestPage = await guest.newPage();
    const loaded = guestPage.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/profiles/${learner.handle}`,
    );
    await guestPage.goto(`http://127.0.0.1:4173/profile/${learner.handle}`);
    expect((await loaded).status()).toBe(404);
    await expect(
      guestPage.getByRole("heading", {
        name: "Synthetic Profile Learner",
        exact: true,
      }),
    ).toHaveCount(0);
    expect((await owner(learner.api)).profile.isPublic).toBe(false);
  } finally {
    await guest.close();
  }
});

test("a stale save reports conflict and preserves the learner's unsaved text", async ({
  page,
  learner,
}) => {
  const seeded = await seed(learner);
  await login(page, learner);
  await page.getByRole("button", { name: "Edit profile", exact: true }).click();
  const draft = "This browser's unsaved investigation draft";
  await page.getByLabel("Headline", { exact: true }).fill(draft);
  const concurrent = await mutate(
    learner.api,
    "/profile/me",
    "PUT",
    update(seeded.profile, {
      headline: "Saved from a second authenticated session",
    }),
  );
  expect(concurrent.status()).toBe(200);
  await save(page, 409);
  await expect(page.getByRole("alert")).toContainText(
    /changed|conflict|latest|another/i,
  );
  await expect(page.getByLabel("Headline", { exact: true })).toHaveValue(draft);
  expect((await owner(learner.api)).profile.headline).toBe(
    "Saved from a second authenticated session",
  );
});

test("profile layouts fit narrow, mobile, tablet and desktop screens with keyboard-accessible activity", async ({
  page,
  learner,
  browser,
}) => {
  const errors = observe(page);
  await seed(learner, { isPublic: true });
  expect(
    (
      await mutate(learner.api, "/progress/lesson-collections", "POST", {
        status: "SELF_COMPLETED",
      })
    ).status(),
  ).toBe(200);
  await login(page, learner);
  const calendar = page.getByRole("figure", {
    name: /^Learning activity in \d{4}$/,
  });
  await expect(calendar).toBeVisible();
  const days = calendar.getByRole("button");
  expect(await days.count()).toBeGreaterThanOrEqual(365);
  await expect(days.first()).toHaveAttribute(
    "aria-label",
    /\d{4}: \d+ recorded learning actions$/,
  );
  await expect(calendar.locator('button[tabindex="0"]')).toHaveCount(1);
  await calendar.locator('button[tabindex="0"]').focus();
  await page.keyboard.press("Home");
  await expect(days.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(days.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(days.nth(8)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(days.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(days.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(days.last()).toBeFocused();
  await expect(calendar.locator('button[tabindex="0"]')).toHaveCount(1);
  for (const view of [
    { name: "desktop-dark", width: 1440, height: 1000, theme: "dark" },
    { name: "narrow-dark", width: 320, height: 812, theme: "dark" },
    { name: "mobile-light", width: 390, height: 844, theme: "light" },
    { name: "tablet-light", width: 768, height: 1024, theme: "light" },
  ]) {
    await page.setViewportSize({ width: view.width, height: view.height });
    await page.evaluate(
      (theme) => localStorage.setItem("learning-theme", theme),
      view.theme,
    );
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      view.theme,
    );
    await expect(
      page.getByRole("heading", {
        name: "Synthetic Profile Learner",
        exact: true,
      }),
    ).toBeVisible();
    await noOverflow(page);
    await shot(page, "owner-" + view.name);
  }
  const guest = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  });
  try {
    const guestPage = await guest.newPage();
    await guestPage.addInitScript(() =>
      localStorage.setItem("learning-theme", "light"),
    );
    await guestPage.goto(`http://127.0.0.1:4173/profile/${learner.handle}`);
    await expect(
      guestPage.getByRole("heading", {
        name: "Synthetic Profile Learner",
        exact: true,
      }),
    ).toBeVisible();
    await noOverflow(guestPage);
    await shot(guestPage, "public-desktop-light");
  } finally {
    await guest.close();
  }
  expect(errors).toEqual([]);
});
