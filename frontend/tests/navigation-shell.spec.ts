import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const captures = "test-results/screenshots/navigation-shell";
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const observations = new WeakMap<
  Page,
  { mutations: string[]; errors: string[] }
>();

test.beforeEach(async ({ page }) => {
  const observed = { mutations: [] as string[], errors: [] as string[] };
  observations.set(page, observed);
  page.on("pageerror", (error) => observed.errors.push(error.message));
  // These journeys browse anonymously. Block accidental writes to retained learning data.
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (readMethods.has(request.method())) {
      await route.continue();
      return;
    }
    observed.mutations.push(
      `${request.method()} ${new URL(request.url()).pathname}`,
    );
    await route.abort("blockedbyclient");
  });
  await page.addInitScript(() => {
    localStorage.setItem("learning-theme", "dark");
  });
});

test.afterEach(async ({ page }) => {
  const observed = observations.get(page);
  expect(
    observed?.mutations,
    "Navigation must not write learning data",
  ).toEqual([]);
  expect(
    observed?.errors,
    "The navigation must not throw browser errors",
  ).toEqual([]);
});

async function openWorkspace(page: Page) {
  const response = await page.request.get("/api/config");
  expect(response.status()).toBe(200);
  const config = (await response.json()) as { name: string };
  expect(config.name).toBeTruthy();
  await page.goto("/prep");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".lr-shell")).toHaveCSS(
    "font-family",
    /Instrument Sans/,
  );
  expect(
    await page.evaluate(() =>
      [...document.fonts].some(
        (font) =>
          font.family.includes("Instrument Sans") && font.status === "loaded",
      ),
    ),
  ).toBe(true);
  return config.name;
}

function navigation(page: Page) {
  return page.getByRole("navigation", { name: "Workspace", exact: true });
}

function group(nav: Locator, name: string) {
  return nav.getByRole("button", { name, exact: true, includeHidden: true });
}

async function cannotReceiveFocus(link: Locator) {
  await expect(link).not.toBeVisible();
  const focused = await link.evaluate((element) => {
    const previous = document.activeElement;
    (element as HTMLElement).focus();
    const receivedFocus = document.activeElement === element;
    if (previous instanceof HTMLElement) previous.focus();
    return receivedFocus;
  });
  expect(focused, "A collapsed navigation child must not accept focus").toBe(
    false,
  );
}

async function oneNavigationControl(page: Page, name: string) {
  await expect(
    page.getByRole("button", {
      name: /^(Hide|Show|Open|Close) navigation$/,
    }),
  ).toHaveCount(1);
  await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
}

async function fitsViewport(page: Page) {
  const layout = () =>
    page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const reachableInBoundedScroller = (element: HTMLElement) => {
        if (getComputedStyle(element).position === "fixed") return false;
        const bounds = element.getBoundingClientRect();
        for (
          let parent = element.parentElement;
          parent && parent !== document.body;
          parent = parent.parentElement
        ) {
          const overflow = getComputedStyle(parent).overflowX;
          if (overflow !== "auto" && overflow !== "scroll") continue;
          if (
            parent.clientWidth <= 0 ||
            parent.scrollWidth <= parent.clientWidth + 1
          )
            continue;
          const viewport = parent.getBoundingClientRect();
          const contentLeft = bounds.left - viewport.left + parent.scrollLeft;
          const contentRight = bounds.right - viewport.left + parent.scrollLeft;
          // A deliberate horizontal scroller may contain offscreen actions,
          // but the scroller itself and each reachable action must still fit.
          if (
            viewport.left >= -1 &&
            viewport.right <= width + 1 &&
            bounds.width <= parent.clientWidth + 1 &&
            contentLeft >= -1 &&
            contentRight <= parent.scrollWidth + 1
          )
            return true;
        }
        return false;
      };
      const clipped = Array.from(
        document.querySelectorAll<HTMLElement>("a[href],button"),
      )
        .filter((element) => {
          const style = getComputedStyle(element);
          return (
            element.getClientRects().length > 0 &&
            style.visibility !== "hidden" &&
            !element.closest("[aria-hidden=true],[inert]") &&
            (!element.matches(".skip-link") ||
              element === document.activeElement)
          );
        })
        .flatMap((element) => {
          const bounds = element.getBoundingClientRect();
          return (bounds.left < -1 || bounds.right > width + 1) &&
            !reachableInBoundedScroller(element)
            ? [
                element.getAttribute("aria-label") ??
                  element.textContent?.trim(),
              ]
            : [];
        });
      return {
        width,
        scrollWidth: Math.max(
          document.documentElement.scrollWidth,
          document.body.scrollWidth,
        ),
        clipped,
      };
    });
  await expect
    .poll(
      async () => {
        const value = await layout();
        return value.scrollWidth <= value.width + 1;
      },
      { message: "The shell must not scroll horizontally" },
    )
    .toBe(true);
  await expect
    .poll(async () => (await layout()).clipped, {
      message:
        "Visible links and buttons must fit the viewport after the drawer settles",
    })
    .toEqual([]);
}

async function capture(page: Page, name: string) {
  await mkdir(captures, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${captures}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}

test("desktop sidebar preserves the header brand and one usable toggle when hidden", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const brand = await openWorkspace(page);
  await oneNavigationControl(page, "Hide navigation");
  await fitsViewport(page);
  await capture(page, "desktop");

  const hide = page.getByRole("button", {
    name: "Hide navigation",
    exact: true,
  });
  await expect(hide).toHaveAttribute("aria-controls", "workspace-navigation");
  await hide.click();
  const show = page.getByRole("button", {
    name: "Show navigation",
    exact: true,
  });
  await oneNavigationControl(page, "Show navigation");
  await expect(show).toBeFocused();
  await expect(show).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.getByRole("banner").getByRole("link", { name: `${brand} home` }),
  ).toBeVisible();
  await expect(page.locator("#workspace-navigation")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await fitsViewport(page);
  await capture(page, "collapsed");

  await page.reload();
  await oneNavigationControl(page, "Show navigation");
  await expect(
    page.getByRole("banner").getByRole("link", { name: `${brand} home` }),
  ).toBeVisible();
  await show.click();
  await oneNavigationControl(page, "Hide navigation");
  await expect(hide).toBeFocused();
  await expect(navigation(page)).toBeVisible();
  await fitsViewport(page);
});

test("narrow subject tabs remain keyboard reachable inside their bounded horizontal scroller", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await openWorkspace(page);
  const tabs = page.getByRole("tablist", { name: "Preparation subjects" });
  const dsa = tabs.getByRole("tab", { name: "DSA", exact: true });
  const all = tabs.getByRole("tab", { name: "All subjects", exact: true });
  const labs = tabs.getByRole("tab", { name: "Incident Labs", exact: true });
  await expect(tabs).toBeVisible();
  expect(
    await tabs.evaluate((element) => element.scrollWidth > element.clientWidth),
  ).toBe(true);
  const fullyRevealed = (tab: Locator) =>
    expect
      .poll(
        async () => {
          const [strip, control] = await Promise.all([
            tabs.boundingBox(),
            tab.boundingBox(),
          ]);
          if (!strip || !control) return false;
          return (
            control.x >= strip.x - 1 &&
            control.x + control.width <= strip.x + strip.width + 1 &&
            control.x >= -1 &&
            control.x + control.width <= 321
          );
        },
        {
          message:
            "The selected subject must scroll fully into the strip and viewport",
        },
      )
      .toBe(true);
  await dsa.focus();
  await page.keyboard.press("End");
  await expect(all).toBeFocused();
  await expect(all).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/area=ALL(?:&|$)/);
  await fullyRevealed(all);
  expect(await tabs.evaluate((element) => element.scrollLeft)).toBeGreaterThan(
    0,
  );
  await fitsViewport(page);
  await page.keyboard.press("ArrowLeft");
  await expect(labs).toBeFocused();
  await expect(labs).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/area=INCIDENT(?:&|$)/);
  await fullyRevealed(labs);
  await page.keyboard.press("Home");
  await expect(dsa).toBeFocused();
  await expect(dsa).toHaveAttribute("aria-selected", "true");
  await fullyRevealed(dsa);
  await expect(tabs.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
  await fitsViewport(page);
});

test("tree disclosures exclude hidden children and reopen the active DSA ancestors on navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openWorkspace(page);
  const nav = navigation(page);
  const prep = group(nav, "PRACTISE");
  const additional = group(nav, "REFERENCE");
  const mySpace = group(nav, "BUILD HABITS");
  const practice = group(nav, "Practice ground");
  const aptitude = group(nav, "Aptitude");
  for (const disclosure of [prep, additional, mySpace, practice, aptitude]) {
    await expect(disclosure).toHaveAttribute("aria-controls", /\S+/);
  }
  await expect(prep).toHaveAttribute("aria-expanded", "true");
  await expect(mySpace).toHaveAttribute("aria-expanded", "true");
  await expect(additional).toHaveAttribute("aria-expanded", "true");
  await expect(practice).toHaveAttribute("aria-expanded", "true");
  await expect(aptitude).toHaveAttribute("aria-expanded", "false");

  const dsa = nav.getByRole("link", {
    name: "DSA",
    exact: true,
    includeHidden: true,
  });
  const sql = nav.getByRole("link", {
    name: "SQL",
    exact: true,
    includeHidden: true,
  });
  await expect(dsa).toBeVisible();
  await expect(sql).toBeVisible();
  await practice.click();
  await cannotReceiveFocus(dsa);
  await cannotReceiveFocus(sql);
  await practice.click();
  await expect(practice).toHaveAttribute("aria-expanded", "true");
  await expect(dsa).toBeVisible();
  await expect(sql).toBeVisible();
  await practice.click();
  await cannotReceiveFocus(dsa);
  await cannotReceiveFocus(sql);

  await prep.click();
  await expect(prep).toHaveAttribute("aria-expanded", "false");
  await expect(practice).not.toBeVisible();
  await cannotReceiveFocus(dsa);
  await prep.focus();
  await page.keyboard.press("Tab");
  await expect(mySpace).toBeFocused();

  const resources = nav.getByRole("link", {
    name: "Resources & articles",
    exact: true,
    includeHidden: true,
  });
  await expect(resources).toBeVisible();
  await additional.click();
  await cannotReceiveFocus(resources);
  await additional.click();
  await expect(resources).toBeVisible();
  const notes = nav.getByRole("link", {
    name: "Fieldnotes",
    exact: true,
    includeHidden: true,
  });
  await mySpace.click();
  await cannotReceiveFocus(notes);
  await mySpace.click();
  await expect(notes).toBeVisible();

  await prep.click();
  await practice.click();
  await dsa.click();
  await expect(page).toHaveURL(/\/dsa(?:[?#]|$)/);
  await expect(dsa).toHaveAttribute("aria-current", "page");
  await expect(sql).not.toHaveAttribute("aria-current", "page");
  await expect(prep.locator("..")).toHaveClass(/\bis-active-ancestor\b/);
  await expect(practice.locator("..")).toHaveClass(/\bis-active-ancestor\b/);

  // Active groups remain user-collapsible; a later route change reveals its new path.
  await practice.click();
  await prep.click();
  await expect(prep).toHaveAttribute("aria-expanded", "false");
  await page.goBack();
  await expect(page).toHaveURL(/\/prep(?:[?#]|$)/);
  await expect(prep).toHaveAttribute("aria-expanded", "false");
  await expect(group(nav, "START")).toHaveAttribute("aria-expanded", "true");
  await page.goForward();
  await expect(page).toHaveURL(/\/dsa(?:[?#]|$)/);
  await expect(prep).toHaveAttribute("aria-expanded", "true");
  await expect(practice).toHaveAttribute("aria-expanded", "true");
  await expect(dsa).toBeVisible();
  await expect(dsa).toHaveAttribute("aria-current", "page");
  await expect(practice.locator("..")).toHaveClass(/\bis-active-ancestor\b/);
  await fitsViewport(page);
  await capture(page, "tree");
});

test("account preferences expose local themes and real links with outside-click and Escape dismissal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openWorkspace(page);
  const trigger = page.getByRole("button", {
    name: "Account options",
    exact: true,
  });
  const account = page.getByRole("region", {
    name: "Account options",
    exact: true,
  });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(account).toBeVisible();
  await expect(
    account.getByRole("link", { name: "Sign in", exact: true }),
  ).toHaveAttribute("href", "/login");
  await expect(
    account.getByRole("link", { name: "Create account", exact: true }),
  ).toHaveAttribute("href", "/register");
  await expect(
    account.getByRole("link", { name: "Troubleshooting", exact: true }),
  ).toHaveAttribute("href", "/support");
  await fitsViewport(page);
  await capture(page, "account");

  const themeSwitch = account.getByRole("switch", {
    name: "Dark theme",
    exact: true,
  });
  await expect(themeSwitch).toHaveAttribute("aria-checked", "true");
  const thumb = themeSwitch.locator(".lr-theme-thumb");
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
  await fitsViewport(page);
  await capture(page, "light");
  if (!(await account.isVisible())) await trigger.click();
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
  if (!(await account.isVisible())) await trigger.click();
  await page
    .locator(".lr-workspace-header")
    .click({ position: { x: 180, y: 20 } });
  await expect(account).not.toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(account).not.toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
});

test("mobile drawer stays within the viewport and Escape restores its single opener", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const brand = await openWorkspace(page);
  const open = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  await oneNavigationControl(page, "Open navigation");
  await expect(
    page.getByRole("banner").getByRole("link", { name: `${brand} home` }),
  ).toBeVisible();
  await fitsViewport(page);
  await open.click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer).toBeVisible();
  await expect(drawer).toHaveAttribute("aria-modal", "true");
  const close = drawer.getByRole("button", { name: "Close navigation" });
  await expect(close).toBeFocused();
  await oneNavigationControl(page, "Close navigation");
  const focusable = drawer.locator(
    'a[href]:visible,button:not([disabled]):visible,[tabindex="0"]:visible',
  );
  await focusable.last().focus();
  await page.keyboard.press("Tab");
  await expect(focusable.first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(focusable.last()).toBeFocused();
  await fitsViewport(page);
  await capture(page, "mobile");
  await page.keyboard.press("Escape");
  await expect(drawer).not.toBeVisible();
  await oneNavigationControl(page, "Open navigation");
  await expect(open).toBeFocused();
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await fitsViewport(page);
});
