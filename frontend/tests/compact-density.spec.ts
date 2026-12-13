import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});

const screenshots = "test-results/screenshots/compact-density";
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const observations = new WeakMap<
  Page,
  { errors: string[]; writes: string[] }
>();
const viewports = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "laptop", width: 1280, height: 900 },
  { name: "mobile", width: 390, height: 844 },
  { name: "narrow", width: 320, height: 812 },
];
const routes = [
  { name: "prep", path: "/prep", prose: ".lr-prep-toolbar p" },
  { name: "pricing", path: "/pricing", prose: ".lr-pricing-heading p" },
  { name: "problem", path: "/content/dsa-window-sum", prose: ".prose p" },
  { name: "profile-gate", path: "/profile", prose: ".lr-profile-state p" },
  {
    name: "dashboard-guest",
    path: "/dashboard",
    prose: ".dashboard-welcome-copy > p",
  },
  { name: "landing", path: "/", prose: ".rally-hero-copy > p" },
];

test.beforeEach(async ({ page }) => {
  const observed = { errors: [] as string[], writes: [] as string[] };
  observations.set(page, observed);
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["font", "image", "stylesheet", "script"].includes(
        response.request().resourceType(),
      )
    )
      observed.errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
  // This suite may inspect the retained app: all non-read transport is denied.
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (readMethods.has(request.method())) return route.continue();
    observed.writes.push(
      `${request.method()} ${new URL(request.url()).pathname}`,
    );
    return route.abort("blockedbyclient");
  });
});
test.afterEach(async ({ page }) => {
  expect(observations.get(page)?.errors).toEqual([]);
  expect(
    observations.get(page)?.writes,
    "Density inspection must not write application data",
  ).toEqual([]);
});

async function actualScale(page: Page) {
  const measured = await page.evaluate(() => ({
    dpr: devicePixelRatio,
    viewport: visualViewport?.scale ?? 1,
    roots: [
      ...document.querySelectorAll<HTMLElement>(
        "html,body,#root,.application-shell,#main-content,.code-workbench",
      ),
    ].map((element) => {
      const style = getComputedStyle(element);
      const matrix = new DOMMatrixReadOnly(
        style.transform === "none" ? undefined : style.transform,
      );
      return {
        name: element.id || element.className || element.tagName,
        zoom: style.zoom,
        scaleX: Math.hypot(matrix.m11, matrix.m12, matrix.m13),
        scaleY: Math.hypot(matrix.m21, matrix.m22, matrix.m23),
      };
    }),
  }));
  expect(measured.dpr, "Screenshots use physical device scale 1").toBe(1);
  expect(
    measured.viewport,
    "Browser viewport remains at 100% scale",
  ).toBeCloseTo(1, 5);
  for (const root of measured.roots) {
    expect(
      ["normal", "1", "100%"],
      `${root.name} must use real layout instead of CSS zoom`,
    ).toContain(root.zoom);
    expect(
      root.scaleX,
      `${root.name} must not scale its descendants`,
    ).toBeCloseTo(1, 4);
    expect(
      root.scaleY,
      `${root.name} must not scale its descendants`,
    ).toBeCloseTo(1, 4);
  }
}

async function readable(page: Page, selector: string) {
  const text = page.locator(selector).filter({ visible: true });
  expect(
    await text.count(),
    `Readable content exists: ${selector}`,
  ).toBeGreaterThan(0);
  const sizes = await text.evaluateAll((elements) =>
    elements.map((element) => ({
      text: element.textContent?.trim().slice(0, 70),
      fontSize: Number.parseFloat(getComputedStyle(element).fontSize),
    })),
  );
  for (const item of sizes)
    expect(item.fontSize, `Critical text: ${item.text}`).toBeGreaterThanOrEqual(
      11,
    );
  const metadata = await page
    .locator(".lr-prep-module-meta span,.lr-price-card-note,.editor-status")
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getClientRects().length)
        .map((element) =>
          Number.parseFloat(getComputedStyle(element).fontSize),
        ),
    );
  for (const size of metadata)
    expect(size, "Existing metadata stays at least 9px").toBeGreaterThanOrEqual(
      9,
    );
}

async function fits(page: Page) {
  const measure = () =>
    page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const hiddenByClosedDetails = (element: HTMLElement) => {
        for (
          let parent = element.parentElement;
          parent;
          parent = parent.parentElement
        ) {
          if (!(parent instanceof HTMLDetailsElement) || parent.open) continue;
          const summary = [...parent.children].find(
            (child) => child.tagName === "SUMMARY",
          );
          if (!summary?.contains(element)) return true;
        }
        return false;
      };
      const reachableScroller = (element: HTMLElement) => {
        const box = element.getBoundingClientRect();
        for (
          let parent = element.parentElement;
          parent && parent !== document.body;
          parent = parent.parentElement
        ) {
          if (
            !["auto", "scroll"].includes(getComputedStyle(parent).overflowX) ||
            parent.scrollWidth <= parent.clientWidth + 1
          )
            continue;
          const rect = parent.getBoundingClientRect();
          const left = box.left - rect.left + parent.scrollLeft;
          return (
            rect.left >= -1 &&
            rect.right <= width + 1 &&
            box.width <= parent.clientWidth + 1 &&
            left >= -1 &&
            left + box.width <= parent.scrollWidth + 1
          );
        }
        return false;
      };
      const clipped = [
        ...document.querySelectorAll<HTMLElement>(
          "a[href],button,input,select,textarea",
        ),
      ]
        .filter(
          (element) =>
            element.getClientRects().length &&
            getComputedStyle(element).visibility !== "hidden" &&
            !element.closest("[inert],[hidden],[aria-hidden=true]") &&
            !hiddenByClosedDetails(element) &&
            (!element.matches(".skip-link") ||
              element === document.activeElement),
        )
        .filter((element) => {
          const box = element.getBoundingClientRect();
          return (
            (box.left < -1 || box.right > width + 1) &&
            !reachableScroller(element)
          );
        })
        .map(
          (element) =>
            element.getAttribute("aria-label") ??
            element.textContent?.trim().slice(0, 70),
        );
      return {
        width,
        scrollWidth: Math.max(
          document.body.scrollWidth,
          document.documentElement.scrollWidth,
        ),
        clipped,
      };
    });
  await expect
    .poll(async () => {
      const size = await measure();
      return size.scrollWidth <= size.width + 1;
    })
    .toBe(true);
  await expect
    .poll(async () => (await measure()).clipped, {
      message:
        "Visible controls must fit, including those in bounded horizontal scrollers",
    })
    .toEqual([]);
}

async function dimensions(page: Page, desktop: boolean) {
  const controls = page.getByRole("button", {
    name: /^(Hide|Show|Open|Close) navigation$/,
  });
  await expect(controls).toHaveCount(1);
  if (!desktop) {
    await expect(
      page.getByRole("button", { name: "Open navigation", exact: true }),
    ).toBeVisible();
    return;
  }
  const sidebar = page.locator("#workspace-navigation");
  await expect(sidebar).toBeVisible();
  const sidebarBox = (await sidebar.boundingBox())!;
  expect(sidebarBox.width).toBeGreaterThanOrEqual(234);
  expect(sidebarBox.width).toBeLessThanOrEqual(240);
  const row = (await sidebar.locator('a[href="/prep"]').boundingBox())!;
  expect(row.height).toBeGreaterThanOrEqual(34);
  expect(row.height).toBeLessThanOrEqual(38);
  const header = (await page.locator(".lr-workspace-header").boundingBox())!;
  expect(header.height).toBeGreaterThanOrEqual(50);
  expect(header.height).toBeLessThanOrEqual(64);
  const navFont = await sidebar
    .locator('a[href="/prep"]')
    .evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).fontSize),
    );
  expect(navFont).toBeGreaterThanOrEqual(11);
  expect(navFont).toBeLessThanOrEqual(13);
}

async function keyboardNavigation(page: Page, desktop: boolean) {
  if (desktop) {
    const hide = page.getByRole("button", {
      name: "Hide navigation",
      exact: true,
    });
    await hide.focus();
    await page.keyboard.press("Enter");
    const show = page.getByRole("button", {
      name: "Show navigation",
      exact: true,
    });
    await expect(show).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(hide).toBeFocused();
  } else {
    const open = page.getByRole("button", {
      name: "Open navigation",
      exact: true,
    });
    await open.focus();
    await page.keyboard.press("Enter");
    const drawer = page.getByRole("dialog", {
      name: "Workspace navigation",
      exact: true,
    });
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole("button", { name: "Close navigation", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
  }
  await fits(page);
}

async function capture(page: Page, filename: string) {
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({
    path: `${screenshots}/${filename}.png`,
    animations: "disabled",
    fullPage: false,
  });
}

async function narrowEditorSettings(page: Page, width: number) {
  const settings = page.locator(
    ".program-practice .code-workbench .ewb-settings",
  );
  const summary = settings.locator('summary[aria-label="Editor settings"]');
  await expect(settings).toHaveJSProperty("open", false);
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(settings).toHaveJSProperty("open", true);
  const panel = settings.locator(".ewb-settings-panel");
  await expect(panel).toBeVisible();
  await expect
    .poll(
      async () => {
        const rect = await panel.boundingBox();
        return !!rect && rect.x >= -1 && rect.x + rect.width <= width + 1;
      },
      {
        message:
          "The opened editor settings panel must stay within the narrow viewport",
      },
    )
    .toBe(true);
  const checkboxes = panel.getByRole("checkbox");
  await expect(checkboxes).toHaveCount(2);
  for (const checkbox of await checkboxes.all()) {
    await expect(checkbox).toBeVisible();
    const rect = (await checkbox.boundingBox())!;
    expect(rect.x).toBeGreaterThanOrEqual(-1);
    expect(rect.x + rect.width).toBeLessThanOrEqual(width + 1);
  }
  const wrap = panel.getByRole("checkbox", {
    name: "Wrap long lines",
    exact: true,
  });
  await expect(wrap).toBeChecked();
  await wrap.focus();
  await expect(wrap).toBeFocused();
  await page.keyboard.press("Space");
  await expect(wrap).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(wrap).toBeChecked();
  await fits(page);
  await capture(page, "editor-settings-narrow-light");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(settings).toHaveJSProperty("open", false);
  await expect(summary).toBeFocused();
}

for (const viewport of viewports)
  for (const theme of ["light", "dark"] as const) {
    test(`${viewport.name} ${theme}: compact real layout at 100% browser scale`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript((value) => {
        localStorage.setItem("learning-theme", value);
        localStorage.setItem("quavik-sidebar", "expanded");
      }, theme);
      const desktop = viewport.width >= 1024;
      for (const route of routes) {
        await page.goto(route.path);
        await expect(
          page
            .locator("#main-content")
            .getByRole("heading", { level: 1 })
            .first(),
        ).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await page.evaluate(() => document.fonts.ready);
        if (route.name === "problem") {
          await expect(
            page.locator(".program-practice .code-workbench .monaco-editor"),
          ).toBeVisible();
          const codeSize = await page
            .locator(".program-practice .code-workbench .view-lines")
            .first()
            .evaluate((element) =>
              Number.parseFloat(getComputedStyle(element).fontSize),
            );
          expect(
            codeSize,
            "Source text keeps a readable monospace size",
          ).toBeGreaterThanOrEqual(11);
        }
        await actualScale(page);
        await readable(page, route.prose);
        await fits(page);
        if (
          route.name === "problem" &&
          viewport.name === "narrow" &&
          theme === "light"
        )
          await narrowEditorSettings(page, viewport.width);
        if (route.name === "prep") {
          await dimensions(page, desktop);
          if (
            (viewport.name === "desktop" && theme === "dark") ||
            (viewport.name === "mobile" && theme === "light")
          )
            await keyboardNavigation(page, desktop);
        }
        if (
          viewport.name === "desktop" ||
          viewport.name === "mobile" ||
          route.name === "prep"
        )
          await capture(page, `${route.name}-${viewport.name}-${theme}`);
        if (
          route.name === "problem" &&
          ((viewport.name === "desktop" && theme === "dark") ||
            (viewport.name === "narrow" && theme === "light"))
        ) {
          const full = page.locator(".program-practice").getByRole("button", {
            name: "Enter full screen",
            exact: true,
          });
          await full.focus();
          await page.keyboard.press("Enter");
          const dialog = page.getByRole("dialog", {
            name: "Full screen code workspace",
            exact: true,
          });
          await expect(dialog).toBeVisible();
          const box = (await dialog.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(viewport.width * 0.9);
          expect(box.height).toBeGreaterThanOrEqual(viewport.height * 0.85);
          await actualScale(page);
          await fits(page);
          await capture(page, `editor-fullscreen-${viewport.name}-${theme}`);
          await page.keyboard.press("Escape");
          await expect(full).toBeFocused();
        }
      }
    });
  }
