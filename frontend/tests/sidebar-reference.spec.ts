import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

type Theme = "light" | "dark";
type Observation = {
  errors: string[];
  writes: string[];
  logoutAllowed: boolean;
};
type Learner = { api: APIRequestContext; id: string; displayName: string };
const shots = "test-results/sidebar-reference";
const isolatedQa = () =>
  process.env.QUAVIK_SIDEBAR_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const test = base.extend<{ observation: Observation }, { learner: Learner }>({
  observation: [
    async ({ page, request, baseURL }, use) => {
      const origin = new URL(baseURL!);
      expect(["127.0.0.1", "localhost"]).toContain(origin.hostname);
      expect(["4173", "5173"]).toContain(origin.port);
      const config = await request.get("/api/config");
      expect(config.status()).toBe(200);
      expect(await config.json()).toMatchObject({ name: "Quavik" });
      const observation: Observation = {
        errors: [],
        writes: [],
        logoutAllowed: false,
      };
      page.on("pageerror", (error) => observation.errors.push(error.message));
      page.on("response", (response) => {
        if (
          response.status() >= 400 &&
          ["script", "stylesheet", "image", "font"].includes(
            response.request().resourceType(),
          )
        )
          observation.errors.push(
            `Asset ${response.status()}: ${response.url()}`,
          );
      });
      await page.route("**/api/**", (route) => {
        const request = route.request();
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
          return route.continue();
        const url = new URL(request.url());
        if (
          observation.logoutAllowed &&
          isolatedQa() &&
          url.origin === "http://127.0.0.1:4173" &&
          request.method() === "POST" &&
          url.pathname === "/api/auth/logout"
        )
          return route.continue();
        observation.writes.push(`${request.method()} ${url.pathname}`);
        return route.abort("blockedbyclient");
      });
      await use(observation);
      expect(
        observation.errors,
        "Unfiltered JavaScript and asset errors",
      ).toEqual([]);
      expect(
        observation.writes,
        "Sidebar inspection cannot write retained data",
      ).toEqual([]);
    },
    { auto: true },
  ],
  learner: [
    async ({ playwright }, use) => {
      expect(
        isolatedQa(),
        "Account fixtures require exact disposable-QA opt-in",
      ).toBe(true);
      const api = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:8081",
      });
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      try {
        for (const context of [api, ui]) {
          const response = await context.get("/api/config");
          expect(response.status()).toBe(200);
          expect(await response.json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
        }
        const email = `sidebar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
        const password = "SidebarJourney!2026";
        const displayName = "Synthetic Sidebar Learner";
        const registration = await mutate(api, "/auth/register", {
          email,
          password,
          displayName,
          timezone: "UTC",
        });
        expect(registration.status()).toBe(200);
        const token = (await registration.json()).developmentVerificationToken;
        expect(typeof token).toBe("string");
        expect((await mutate(api, "/auth/verify", { token })).status()).toBe(
          200,
        );
        expect(
          (await mutate(api, "/auth/login", { email, password })).status(),
        ).toBe(200);
        const identity = await api.get("/api/auth/me");
        expect(identity.status()).toBe(200);
        const id = (await identity.json()).id as string;
        expect(typeof id).toBe("string");
        const entitlements = await api.get("/api/plans/me");
        expect(entitlements.status()).toBe(200);
        expect(
          await entitlements.json(),
          "A newly registered QA learner has the actual Free plan",
        ).toMatchObject({
          planId: "free",
          planName: "Free",
          ownedProductIds: [],
        });
        await use({ api, id, displayName });
      } finally {
        await Promise.all([api.dispose(), ui.dispose()]);
      }
    },
    { scope: "worker" },
  ],
});
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});

async function mutate(api: APIRequestContext, path: string, data: unknown) {
  expect(isolatedQa()).toBe(true);
  const csrfResponse = await api.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return api.post("/api" + path, {
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
function nav(page: Page) {
  return page.getByRole("navigation", { name: "Workspace", exact: true });
}
function disclosure(page: Page, name: string) {
  return nav(page).getByRole("button", { name, exact: true });
}
async function ensureOpen(page: Page, name: string) {
  const button = disclosure(page, name);
  await expect(button).toBeVisible();
  if ((await button.getAttribute("aria-expanded")) === "false")
    await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  return button;
}
async function openDrawer(page: Page, width: number) {
  if (width >= 1024) {
    const show = page.getByRole("button", {
      name: "Show navigation",
      exact: true,
    });
    if (await show.isVisible()) await show.click();
  } else {
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Workspace navigation" }),
    ).toBeVisible();
  }
  await expect(nav(page)).toBeVisible();
}
async function setup(page: Page, width: number, theme: Theme, path = "/prep") {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((value) => {
    if (!localStorage.getItem("learning-theme"))
      localStorage.setItem("learning-theme", value);
  }, theme);
  await page.goto(path);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".lr-shell")).toHaveCSS(
    "font-family",
    /Instrument Sans/,
  );
  await openDrawer(page, width);
}
async function contained(page: Page, element: Locator) {
  await expect(element).toBeVisible();
  const viewport = page.viewportSize()!;
  await expect
    .poll(
      async () => {
        const box = await element.boundingBox();
        return (
          !!box &&
          box.x >= -1 &&
          box.y >= -1 &&
          box.x + box.width <= viewport.width + 1 &&
          box.y + box.height <= viewport.height + 1
        );
      },
      { message: "The flyout stays inside the viewport" },
    )
    .toBe(true);
  for (const control of await element
    .locator("a[href]:visible,button:visible")
    .all()) {
    // DOM visibility alone does not detect a menu clipped by a scrolling ancestor.
    await expect(control).toBeVisible();
    await expect
      .poll(
        () =>
          control.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            );
            return !!hit && (node === hit || node.contains(hit));
          }),
        {
          message:
            "Visible flyout controls are not hidden beneath another layer",
        },
      )
      .toBe(true);
  }
}
async function fits(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
}
async function capture(page: Page, name: string) {
  await mkdir(shots, { recursive: true });
  await page.screenshot({
    path: `${shots}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}
async function openAccount(page: Page) {
  const button = page.getByRole("button", {
    name: "Account options",
    exact: true,
  });
  await button.click();
  const account = page.getByRole("region", {
    name: "Account options",
    exact: true,
  });
  await expect(account).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  return account;
}
async function leftAlignedSignOut(account: Locator) {
  const positions = await Promise.all(
    [
      account.getByRole("link", { name: "Profile", exact: true }),
      account.getByRole("link", { name: "Troubleshooting", exact: true }),
      account.getByRole("button", { name: "Sign out", exact: true }),
    ].map((row) =>
      row.evaluate((element) => {
        const icon = element.querySelector("svg");
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let text: Node | null = walker.nextNode();
        while (text && !text.textContent?.trim()) text = walker.nextNode();
        if (!icon || !text)
          throw new Error("An account row must retain its icon and text");
        const range = document.createRange();
        range.selectNodeContents(text);
        return {
          icon: icon.getBoundingClientRect().left,
          text: range.getBoundingClientRect().left,
        };
      }),
    ),
  );
  const signOut = positions[2];
  for (const reference of positions.slice(0, 2)) {
    expect(
      Math.abs(signOut.icon - reference.icon),
      "Sign-out icon is left-aligned with account links",
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(signOut.text - reference.text),
      "Sign-out text is left-aligned with account links",
    ).toBeLessThanOrEqual(2);
  }
}

for (const width of [1920, 1440, 1024, 390, 320])
  for (const theme of ["light", "dark"] as const)
    test(`${width} ${theme}: recursive sidebar, pinned footer and anonymous account links fit`, async ({
      page,
    }) => {
      await setup(page, width, theme);
      for (const name of [
        "START",
        "PRACTISE",
        "BUILD HABITS",
        "CONNECT",
        "REWARDS",
        "REFERENCE",
        "Practice ground",
      ])
        await expect(disclosure(page, name)).toHaveAttribute(
          "aria-expanded",
          "true",
        );
      for (const name of ["Aptitude"])
        await expect(disclosure(page, name)).toHaveAttribute(
          "aria-expanded",
          "false",
        );
      await ensureOpen(page, "Aptitude");
      const expectedLinks = {
        Launchpad: "/dashboard",
        "Learning paths": "/prep",
        DSA: "/dsa",
        SQL: "/sql",
        Quantitative: "/aptitude/quantitative",
        Logical: "/aptitude/logical",
        Verbal: "/aptitude/verbal",
        "Low-level design": "/design",
        "Incident bay": "/labs",
        "Daily challenge": "/daily-challenge",
        "Study map": "/planner",
        Community: "/community",
        "Resources & articles": "/resources",
        Events: "/events",
        Milestones: "/milestones",
        "Interview Studio": "/interview",
        "Focus Loft": "/focus",
        Fieldnotes: "/notes",
        Collections: "/lists",
      };
      for (const [name, href] of Object.entries(expectedLinks))
        await expect(
          nav(page).getByRole("link", { name, exact: true }),
        ).toHaveAttribute("href", href);
      await nav(page).evaluate((element) => {
        element.scrollTop = 0;
      });
      await capture(page, `expanded-${width}-${theme}`);
      const footer = page.locator(".lr-account-row");
      await expect(footer).toBeVisible();
      const before = (await footer.boundingBox())!;
      const scroll = await nav(page).evaluate((element) => {
        element.scrollTop = element.scrollHeight;
        return {
          height: element.clientHeight,
          scrollHeight: element.scrollHeight,
          top: element.scrollTop,
        };
      });
      expect(scroll.scrollHeight).toBeGreaterThan(scroll.height);
      expect(scroll.top).toBeGreaterThan(0);
      const after = (await footer.boundingBox())!;
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
      await expect(
        page
          .locator(".lr-account-row")
          .getByRole("link", { name: "View Quavik plans", exact: true }),
      ).toHaveAttribute("href", "/pricing");
      await fits(page);
      await capture(page, `scrolled-${width}-${theme}`);
      const account = await openAccount(page);
      for (const [name, href] of [
        ["Sign in", "/login"],
        ["Create account", "/register"],
        ["Troubleshooting", "/support"],
        ["Updates & events", "/events"],
        ["Plans & pricing", "/pricing"],
      ])
        await expect(
          account.getByRole("link", { name, exact: true }),
        ).toHaveAttribute("href", href);
      await contained(page, account);
      await capture(page, `anonymous-account-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(account).toBeHidden();
      await expect(
        page.getByRole("button", { name: "Account options", exact: true }),
      ).toBeFocused();
      if (width < 1024) {
        await expect(
          page.getByRole("dialog", { name: "Workspace navigation" }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("button", { name: "Open navigation", exact: true }),
        ).toBeFocused();
      } else {
        await page
          .getByRole("button", { name: "Hide navigation", exact: true })
          .click();
        await expect(
          page.getByRole("button", { name: "Show navigation", exact: true }),
        ).toBeFocused();
      }
      await expect(page.locator("#workspace-navigation")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
      await fits(page);
      await capture(page, `hidden-${width}-${theme}`);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    });

test("recursive disclosures support Arrow keys and reveal all active aptitude ancestors", async ({
  page,
}) => {
  await setup(page, 1440, "light");
  const aptitude = disclosure(page, "Aptitude");
  const quantitative = nav(page).getByRole("link", {
    name: "Quantitative",
    exact: true,
    includeHidden: true,
  });
  await expect(quantitative).toBeHidden();
  await aptitude.focus();
  await page.keyboard.press("ArrowRight");
  await expect(aptitude).toHaveAttribute("aria-expanded", "true");
  await expect(quantitative).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(aptitude).toBeFocused();
  await expect(aptitude).toHaveAttribute("aria-expanded", "false");
  await expect(quantitative).toBeHidden();
  await page.keyboard.press("ArrowLeft");
  await expect(disclosure(page, "Practice ground")).toBeFocused();
  await page.goto("/aptitude/logical");
  for (const name of ["PRACTISE", "Practice ground", "Aptitude"])
    await expect(disclosure(page, name)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  const logical = nav(page).getByRole("link", {
    name: "Logical",
    exact: true,
  });
  await expect(logical).toHaveAttribute("aria-current", "page");
  await expect(nav(page).locator('[aria-current="page"]')).toHaveCount(1);
  for (const name of ["PRACTISE", "Practice ground", "Aptitude"])
    await expect(disclosure(page, name).locator("..")).toHaveClass(
      /\bis-active-ancestor\b/,
    );
});

test("real aliases select exactly one current learning destination", async ({
  page,
}) => {
  await setup(page, 1440, "dark");
  for (const [path, name] of [
    ["/practice/dsa", "DSA"],
    ["/practice/sql", "SQL"],
    ["/prep-hub", "Learning paths"],
    ["/interview", "Interview Studio"],
    ["/blogs", "Resources & articles"],
    ["/potd", "Daily challenge"],
  ]) {
    await page.goto(path);
    const link = nav(page).getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(link).toBeVisible();
    await expect(nav(page).locator('[aria-current="page"]')).toHaveCount(1);
  }
});

test.describe("isolated signed-in sidebar", () => {
  test.skip(
    !isolatedQa(),
    "Signed-in browser actions require exact disposable-QA opt-in",
  );
  test.beforeEach(async ({ page, learner }) => {
    await page.context().addCookies((await learner.api.storageState()).cookies);
    const identity = await page.request.get("/api/auth/me");
    expect(identity.status()).toBe(200);
    expect((await identity.json()).id).toBe(learner.id);
  });
  for (const theme of ["light", "dark"] as const)
    test(`${theme}: account and nested preferences flyouts are contained at every sidebar breakpoint`, async ({
      page,
      learner,
    }) => {
      for (const width of [1920, 1440, 1024, 390, 320]) {
        await setup(page, width, theme);
        const account = await openAccount(page);
        await expect(
          page.getByRole("button", { name: "Account options", exact: true }),
        ).toHaveAccessibleDescription(new RegExp(learner.displayName));
        await expect(page.locator(".lr-account-plan")).toHaveText("Free");
        await expect(
          account.getByRole("link", { name: "Profile", exact: true }),
        ).toHaveAttribute("href", "/profile");
        await expect(
          account.getByRole("button", { name: "Sign out", exact: true }),
        ).toBeVisible();
        await leftAlignedSignOut(account);
        await expect(
          account.getByRole("switch", { name: "Dark theme", exact: true }),
        ).toHaveAttribute("aria-checked", String(theme === "dark"));
        await contained(page, account);
        await capture(page, `account-${width}-${theme}`);
        const button = account.getByRole("button", {
          name: "Account",
          exact: true,
        });
        await button.focus();
        await page.keyboard.press("ArrowRight");
        const settings = page.getByRole("region", {
          name: "Account settings",
          exact: true,
        });
        await expect(settings).toBeVisible();
        await expect(button).toHaveAttribute("aria-expanded", "true");
        const overview = settings.getByRole("link", {
          name: "Overview",
          exact: true,
        });
        await expect(overview).toBeFocused();
        await button.focus();
        await page.keyboard.press("ArrowRight");
        await expect(overview).toBeFocused();
        for (const [name, hash] of [
          ["Overview", "overview"],
          ["Preferences", "preferences"],
          ["Learning data", "learning-data"],
          ["Privacy", "privacy"],
        ])
          await expect(
            settings.getByRole("link", { name, exact: true }),
          ).toHaveAttribute("href", "/settings#" + hash);
        await contained(page, settings);
        await capture(page, `account-settings-${width}-${theme}`);
        await page.keyboard.press("ArrowLeft");
        await expect(settings).toBeHidden();
        await expect(button).toBeFocused();
        await page.keyboard.press("ArrowRight");
        await expect(settings).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(settings).toBeHidden();
        await expect(account).toBeVisible();
        await expect(button).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(account).toBeHidden();
        await expect(
          page.getByRole("button", { name: "Account options", exact: true }),
        ).toBeFocused();
        if (width < 1024)
          await expect(
            page.getByRole("dialog", { name: "Workspace navigation" }),
          ).toBeVisible();
        await fits(page);
      }
    });

  test("account links focus real settings sections, local theme persists, and explicit sign-out ends only the QA session", async ({
    page,
    observation,
  }) => {
    await setup(page, 1440, "dark");
    for (const [name, hash] of [
      ["Overview", "overview"],
      ["Preferences", "preferences"],
      ["Learning data", "learning-data"],
      ["Privacy", "privacy"],
    ]) {
      const account = await openAccount(page);
      await account
        .getByRole("button", { name: "Account", exact: true })
        .click();
      const settings = page.getByRole("region", {
        name: "Account settings",
        exact: true,
      });
      await settings.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/settings#${hash}$`));
      const target = page.locator("#" + hash);
      await expect(target).toBeVisible();
      await expect(target).toBeFocused();
      await expect(account).toBeHidden();
    }
    let account = await openAccount(page);
    let themeSwitch = account.getByRole("switch", {
      name: "Dark theme",
      exact: true,
    });
    await expect(themeSwitch).toHaveAttribute("aria-checked", "true");
    let thumb = themeSwitch.locator(".lr-theme-thumb");
    const darkThumbX = (await thumb.boundingBox())!.x;
    await themeSwitch.click();
    await expect(themeSwitch).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(async () =>
        Math.abs(darkThumbX - (await thumb.boundingBox())!.x - 22),
      )
      .toBeLessThanOrEqual(1);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    expect(
      await page.evaluate(() => localStorage.getItem("learning-theme")),
    ).toBe("light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    account = await openAccount(page);
    themeSwitch = account.getByRole("switch", {
      name: "Dark theme",
      exact: true,
    });
    await expect(themeSwitch).toHaveAttribute("aria-checked", "false");
    thumb = themeSwitch.locator(".lr-theme-thumb");
    const lightThumbX = (await thumb.boundingBox())!.x;
    await themeSwitch.click();
    await expect(themeSwitch).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(async () =>
        Math.abs((await thumb.boundingBox())!.x - lightThumbX - 22),
      )
      .toBeLessThanOrEqual(1);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(
      await page.evaluate(() => localStorage.getItem("learning-theme")),
    ).toBe("dark");
    observation.logoutAllowed = true;
    const pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/auth/logout" &&
        response.request().method() === "POST",
    );
    await account
      .getByRole("button", { name: "Sign out", exact: true })
      .click();
    expect((await pending).status()).toBe(200);
    expect((await page.request.get("/api/auth/me")).status()).toBe(401);
    await expect(
      page.getByRole("button", { name: "Account options", exact: true }),
    ).toBeVisible();
    account = await openAccount(page);
    await expect(
      account.getByRole("link", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect(
      account.getByRole("button", { name: "Sign out", exact: true }),
    ).toHaveCount(0);
  });
});
