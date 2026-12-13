import { test, expect, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const screenshotDirectory = "test-results/screenshots/redesign";
const assetTypes = new Set(["image", "font", "script", "stylesheet", "media"]);

function watchErrors(page: Page, baseURL?: string) {
  const issues: string[] = [];
  const origin = new URL(baseURL ?? "http://127.0.0.1:5173").origin;
  const asset = (type: string, url: string) =>
    assetTypes.has(type) ||
    /\.(?:ico|svg|png|jpe?g|webp|avif|woff2?|ttf|otf|css|m?js)(?:$|[?#])/i.test(
      url,
    );
  page.on("pageerror", (error) => issues.push(`JavaScript: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // A visitor's session probe is intentionally 401, rather than a broken asset.
    const location = message.location().url;
    if (
      /\/api\/auth\/me(?:[?#]|$)/.test(location) &&
      /401|Unauthorized/.test(message.text())
    )
      return;
    issues.push(`Console: ${message.text()} (${location})`);
  });
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      asset(response.request().resourceType(), response.url())
    )
      issues.push(`Asset HTTP ${response.status()}: ${response.url()}`);
  });
  page.on("requestfailed", (request) => {
    if (asset(request.resourceType(), request.url()))
      issues.push(
        `Asset failed: ${request.url()} ${request.failure()?.errorText}`,
      );
  });
  page.on("request", (request) => {
    if (
      /^https?:/.test(request.url()) &&
      asset(request.resourceType(), request.url()) &&
      new URL(request.url()).origin !== origin
    )
      issues.push(`External asset: ${request.url()}`);
  });
  return issues;
}

async function readyLanding(page: Page) {
  const headline = page.locator(".qv-landing #landing-headline");
  await expect(headline).toBeVisible();
  const siteResponse = await page.request.get("/api/site");
  expect(siteResponse.ok()).toBe(true);
  const site = await siteResponse.json();
  const expected =
    site.heroHeadline?.trim() || "Build intuition. Write with confidence.";
  await expect
    .poll(async () => (await headline.innerText()).replace(/\s+/g, " ").trim())
    .toBe(expected.replace(/\s+/g, " "));
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.images].every(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      ),
    )
    .toBe(true);
  await expect(page.getByRole("button", { name: /pause/i })).toHaveCount(0);
}

async function noClippedActions(page: Page) {
  const layout = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const clipped = [
      ...document.querySelectorAll<HTMLElement>("a[href],button"),
    ]
      .filter((element) => {
        const style = getComputedStyle(element);
        return (
          element.getClientRects().length > 0 &&
          style.visibility !== "hidden" &&
          !element.closest("[aria-hidden=true],[inert]") &&
          (!element.matches(".skip-link") || element === document.activeElement)
        );
      })
      .flatMap((element) => {
        const rect = element.getBoundingClientRect();
        // Wide problem tables intentionally scroll inside a focusable region.
        // Keep testing its boundary while allowing offscreen table columns.
        const table = element.closest<HTMLElement>(
          '.dsa-table-scroll[role="region"][tabindex="0"]',
        );
        if (table && table.scrollWidth > table.clientWidth) {
          const bounds = table.getBoundingClientRect();
          if (
            /auto|scroll/.test(getComputedStyle(table).overflowX) &&
            bounds.left >= -1 &&
            bounds.right <= width + 1
          )
            return [];
        }
        return rect.left < -1 || rect.right > width + 1
          ? [
              {
                name:
                  element.getAttribute("aria-label") ??
                  element.textContent?.trim(),
                left: rect.left,
                right: rect.right,
              },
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
  expect(
    layout.scrollWidth,
    "page must fit the viewport horizontally",
  ).toBeLessThanOrEqual(layout.width + 1);
  expect(
    layout.clipped,
    "visible links and buttons must fit without clipping",
  ).toEqual([]);
}

async function capture(page: Page, name: string, fullPage = true) {
  await mkdir(screenshotDirectory, { recursive: true });
  await page.screenshot({
    path: `${screenshotDirectory}/${name}.png`,
    fullPage,
    animations: "disabled",
  });
}

async function movePointerToHeader(page: Page) {
  const header = await page.locator(".public-header").boundingBox();
  expect(
    header,
    "public header must provide an off-scene pointer target",
  ).not.toBeNull();
  await page.mouse.move(header!.x + 12, header!.y + header!.height / 2);
}

for (const viewport of [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "mobile", width: 390, height: 844 },
]) {
  for (const theme of ["light", "dark"] as const) {
    test(`redesign ${viewport.name} ${theme}: readable, complete and bounded`, async ({
      page,
      baseURL,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      const issues = watchErrors(page, baseURL);
      await page.goto("/");
      await readyLanding(page);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const fonts = await page.evaluate(() => ({
        body: getComputedStyle(document.body).fontFamily,
        heading: getComputedStyle(document.querySelector("h1")!).fontFamily,
        loaded: [...document.fonts]
          .filter((font) => font.status === "loaded")
          .map((font) => font.family),
      }));
      expect(fonts.body).toContain("DM Sans Variable");
      expect(fonts.heading).toContain("DM Sans Variable");
      expect(
        fonts.loaded.some((font) => font.includes("DM Sans Variable")),
      ).toBe(true);
      const visual = page.getByTestId("hero-visual");
      await expect(visual).toBeVisible();
      await expect(visual).toHaveAttribute("aria-hidden", "true");
      const geometry = await visual.evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
        perspective: getComputedStyle(element).perspective,
        stage: getComputedStyle(element.querySelector(".spatial-stage")!)
          .transformStyle,
      }));
      expect(geometry.width).toBeGreaterThan(120);
      expect(geometry.height).toBeGreaterThan(120);
      expect(geometry.perspective).not.toBe("none");
      expect(geometry.stage).toBe("preserve-3d");
      const automaticMotion = await visual.evaluate((element) =>
        element.getAnimations({ subtree: true }).map((animation) => {
          const timing = animation.effect!.getComputedTiming();
          return {
            finite: Number.isFinite(timing.endTime),
            endTime: timing.endTime,
          };
        }),
      );
      for (const motion of automaticMotion) {
        expect(
          motion.finite,
          "decorative motion cannot loop indefinitely",
        ).toBe(true);
        expect(
          motion.endTime,
          "automatic decorative motion must finish within five seconds",
        ).toBeLessThanOrEqual(5000);
      }
      if (viewport.name === "desktop") {
        await movePointerToHeader(page);
        const stage = visual.locator(".spatial-stage");
        const transform = () =>
          stage.evaluate((element) => getComputedStyle(element).transform);
        const original = await transform();
        const bounds = await visual.boundingBox();
        expect(
          bounds,
          "visible scene must accept a real pointer move",
        ).not.toBeNull();
        await page.mouse.move(
          bounds!.x + bounds!.width * 0.82,
          bounds!.y + bounds!.height * 0.24,
          { steps: 4 },
        );
        await expect
          .poll(transform, {
            message: "mouse movement must change the actual 3D transform",
          })
          .not.toBe(original);
        await movePointerToHeader(page);
        await expect
          .poll(transform, {
            message: "leaving the scene must restore its original transform",
          })
          .toBe(original);
      }
      await noClippedActions(page);
      await capture(page, `landing-${viewport.name}-${theme}`);
      const toggle = page.getByRole("button", {
        name:
          theme === "light" ? "Switch to dark theme" : "Switch to light theme",
        exact: true,
      });
      await toggle.focus();
      await toggle.press("Enter");
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        theme === "light" ? "dark" : "light",
      );
      expect(
        issues,
        "no JavaScript, console, failed or external assets",
      ).toEqual([]);
    });
  }
}

test("redesign reduced motion removes decorative animation without removing the scene", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const issues = watchErrors(page, baseURL);
  await page.goto("/");
  await readyLanding(page);
  await expect(page.getByTestId("hero-visual")).toBeVisible();
  const motion = await page.getByTestId("hero-visual").evaluate((element) => {
    const milliseconds = (duration: string) =>
      duration
        .split(",")
        .map(
          (part) => parseFloat(part) * (part.trim().endsWith("ms") ? 1 : 1000),
        );
    return [element, ...element.querySelectorAll("*")].flatMap((node) => {
      const style = getComputedStyle(node);
      return [
        ...(style.animationName === "none"
          ? []
          : milliseconds(style.animationDuration)),
        ...milliseconds(style.transitionDuration),
      ].filter((duration) => duration > 1);
    });
  });
  expect(
    motion,
    "no effective animation or transition under reduced motion",
  ).toEqual([]);
  await movePointerToHeader(page);
  const visual = page.getByTestId("hero-visual");
  const stage = visual.locator(".spatial-stage");
  const original = await stage.evaluate(
    (element) => getComputedStyle(element).transform,
  );
  const bounds = await visual.boundingBox();
  expect(bounds, "reduced-motion scene must still be visible").not.toBeNull();
  for (const point of [
    { x: 0.2, y: 0.25 },
    { x: 0.82, y: 0.76 },
  ]) {
    await page.mouse.move(
      bounds!.x + bounds!.width * point.x,
      bounds!.y + bounds!.height * point.y,
      { steps: 4 },
    );
    await expect
      .poll(
        () =>
          stage.evaluate(async (element) => {
            // Allow pointer handlers and a queued animation frame to commit before sampling.
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
            return getComputedStyle(element).transform;
          }),
        {
          message:
            "real pointer movement must not tilt the reduced-motion scene",
        },
      )
      .toBe(original);
  }
  await movePointerToHeader(page);
  await expect
    .poll(() =>
      stage.evaluate((element) => getComputedStyle(element).transform),
    )
    .toBe(original);
  await noClippedActions(page);
  await capture(page, "landing-reduced-motion");
  expect(issues).toEqual([]);
});

test("redesign mobile keyboard navigation traps, closes and restores focus", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const issues = watchErrors(page, baseURL);
  await page.goto("/prep");
  const open = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
    includeHidden: true,
  });
  await expect(open).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".workspace-header-brand .brand")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await expect(open).toHaveAttribute("aria-controls", "workspace-navigation");
  const drawer = page.locator("#workspace-navigation");
  await expect(
    page.getByRole("navigation", { name: "Workspace", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Close navigation", exact: true }),
  ).toBeFocused();
  const tabStops = await drawer.evaluate(
    (element) =>
      [
        ...element.querySelectorAll<HTMLElement>(
          "a[href],button,input,select,textarea,[tabindex]",
        ),
      ].filter(
        (node) =>
          node.tabIndex >= 0 &&
          node.getClientRects().length &&
          getComputedStyle(node).visibility !== "hidden" &&
          !node.hasAttribute("disabled"),
      ).length,
  );
  for (let stop = 0; stop <= tabStops; stop++) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(() =>
        Boolean(document.activeElement?.closest("#workspace-navigation")),
      ),
      "keyboard focus must stay in the open drawer",
    ).toBe(true);
  }
  await capture(page, "workspace-mobile-keyboard", false);
  await page.keyboard.press("Escape");
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  const practice = drawer.getByRole("button", {
    name: "Practice",
    exact: true,
  });
  for (
    let stop = 0;
    stop < tabStops &&
    !(await practice.evaluate((element) => element === document.activeElement));
    stop++
  )
    await page.keyboard.press("Tab");
  await expect(practice).toBeFocused();
  await expect(practice).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Enter");
  await expect(practice).toHaveAttribute("aria-expanded", "true");
  const dsa = page
    .getByRole("navigation", { name: "Workspace", exact: true })
    .locator('a[href="/dsa"]');
  for (
    let stop = 0;
    stop < tabStops &&
    !(await dsa.evaluate((element) => element === document.activeElement));
    stop++
  )
    await page.keyboard.press("Tab");
  await expect(dsa).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dsa$/);
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await noClippedActions(page);
  expect(issues).toEqual([]);
});
