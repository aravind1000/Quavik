import { test, expect, type Locator, type Page } from "@playwright/test";
import { editorInput, expectCode } from "./helpers/editor-input";

async function expectBrandThenToggle(
  group: Locator,
  brand: Locator,
  toggle: Locator,
) {
  const [row, logo, control] = await Promise.all([
    group.boundingBox(),
    brand.boundingBox(),
    toggle.boundingBox(),
  ]);
  expect(row).not.toBeNull();
  expect(logo).not.toBeNull();
  expect(control).not.toBeNull();
  expect(logo!.x + logo!.width).toBeLessThanOrEqual(control!.x + 1);
  expect(control!.x + control!.width).toBeGreaterThanOrEqual(
    row!.x + row!.width - 12,
  );
  expect(
    Math.abs(logo!.y + logo!.height / 2 - control!.y - control!.height / 2),
  ).toBeLessThanOrEqual(4);
}

async function expectBoundedHeader(page: Page) {
  const layout = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const clipped = [
      ...document.querySelectorAll<HTMLElement>(
        ".workspace-top a[href],.workspace-top button,.mobile-menu",
      ),
    ]
      .filter(
        (element) =>
          element.getClientRects().length &&
          getComputedStyle(element).visibility !== "hidden" &&
          !element.closest("[inert],[aria-hidden=true]"),
      )
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.left < -1 || box.right > width + 1;
      })
      .map(
        (element) => element.getAttribute("aria-label") ?? element.textContent,
      );
    return {
      width,
      scrollWidth: document.documentElement.scrollWidth,
      clipped,
    };
  });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width);
  expect(layout.clipped).toEqual([]);
}

test.beforeEach(async ({ request }) => {
  const config = await request.get("/api/config");
  expect(config.status()).toBe(200);
  expect(
    (await config.json()).development,
    "Browser mutations require development data",
  ).toBe(true);
});

test("desktop navigation uses one persistent hide and show control, while mobile preserves keyboard focus", async ({
  page,
}) => {
  const configuration = (await (
    await page.request.get("/api/config")
  ).json()) as { name: string };
  const brandName = configuration.name + " home";
  await page.addInitScript(() => {
    localStorage.setItem("learning-theme", "light");
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/dashboard");
  const sidebar = page.locator("#workspace-navigation");
  const headerBrand = page
    .locator(".workspace-header-brand")
    .getByRole("link", { name: brandName, exact: true });
  const sidebarBrand = sidebar.getByRole("link", {
    name: brandName,
    exact: true,
  });
  await expect(sidebar).toBeVisible();
  await expect(sidebarBrand).toBeVisible();
  await expect(headerBrand).not.toBeVisible();
  const hide = page.getByRole("button", {
    name: "Hide navigation",
    exact: true,
  });
  await expect(hide).toHaveCount(1);
  await expect(hide).toHaveAttribute("aria-controls", "workspace-navigation");
  await expect(hide).toHaveAttribute("aria-expanded", "true");
  await expect(
    sidebar.getByRole("button", { name: /navigation/i }),
  ).toHaveCount(1);
  await expect(
    page.locator(".workspace-top").getByRole("button", { name: /navigation/i }),
  ).toHaveCount(0);
  await expectBrandThenToggle(
    sidebar.locator(".sidebar-brand-row"),
    sidebarBrand,
    hide,
  );
  await hide.click();
  await expect(sidebar).not.toBeVisible();
  await expect(headerBrand).toBeVisible();
  await expect(headerBrand).toHaveAttribute("href", "/");
  await expect(headerBrand.locator(".brand-copy > strong")).toHaveText(
    configuration.name,
  );
  await expect(headerBrand.locator("svg")).toBeVisible();
  await expectBrandThenToggle(
    page.locator(".workspace-header-brand"),
    headerBrand,
    page.getByRole("button", { name: "Show navigation", exact: true }),
  );
  await expect(
    page.getByRole("button", { name: "Show navigation", exact: true }),
  ).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Show navigation", exact: true }),
  ).toHaveAttribute("aria-expanded", "false");
  const collapsedMain = await page.locator("main").boundingBox();
  expect(collapsedMain!.x).toBeLessThan(32);
  expect(collapsedMain!.width).toBeGreaterThan(page.viewportSize()!.width - 64);
  await page.reload();
  await expect(sidebar).not.toBeVisible();
  await expect(headerBrand).toBeVisible();
  await page
    .getByRole("button", { name: "Show navigation", exact: true })
    .click();
  await expect(sidebar).toBeVisible();
  await expect(sidebarBrand).toBeVisible();
  await expect(headerBrand).not.toBeVisible();
  await expect(hide).toBeFocused();
  await expectBrandThenToggle(
    sidebar.locator(".sidebar-brand-row"),
    sidebarBrand,
    hide,
  );
  await expect(page.locator(".application-shell")).toHaveClass(
    /sidebar-expanded/,
  );
  await page.screenshot({
    path: test.info().outputPath("expanded-workspace.png"),
    animations: "disabled",
  });
  await sidebar.locator(".sidebar-brand-row").screenshot({
    path: test.info().outputPath("expanded-sidebar-brand-row.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const opener = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  await expect(sidebar).not.toBeVisible();
  await expect(headerBrand).toBeVisible();
  await expectBrandThenToggle(
    page.locator(".workspace-header-brand"),
    headerBrand,
    opener,
  );
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(headerBrand).not.toBeVisible();
  await expect(
    dialog.getByRole("link", { name: brandName, exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Close navigation", exact: true }),
  ).toBeFocused();
  await expectBrandThenToggle(
    dialog.locator(".sidebar-brand-row"),
    dialog.getByRole("link", { name: brandName, exact: true }),
    dialog.getByRole("button", { name: "Close navigation", exact: true }),
  );
  await dialog.locator(".sidebar-brand-row").screenshot({
    path: test.info().outputPath("mobile-sidebar-brand-row.png"),
    animations: "disabled",
  });
  const first = dialog.getByRole("link").first();
  const last = dialog.getByRole("button", {
    name: "Account options",
    exact: true,
  });
  await first.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(last).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await expect(headerBrand).toBeVisible();
  await opener.click();
  const practice = dialog.getByRole("button", {
    name: "Practice",
    exact: true,
  });
  await expect(practice).toHaveAttribute("aria-expanded", "true");
  await dialog.getByRole("link", { name: "DSA", exact: true }).click();
  await expect(page).toHaveURL(/\/dsa$/);
  await expect(sidebar).not.toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: test.info().outputPath("mobile-workspace.png"),
    animations: "disabled",
  });
  expect(errors).toEqual([]);
});

test("closed navigation keeps the configured home brand visible across mobile, tablet and desktop themes", async ({
  page,
}) => {
  const configuration = (await (
    await page.request.get("/api/config")
  ).json()) as { name: string };
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() =>
    localStorage.setItem("quavik-sidebar", "hidden"),
  );
  await page.goto("/dashboard");
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["light", "dark"]) {
      await page.evaluate(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const brand = page
        .locator(".workspace-header-brand")
        .getByRole("link", { name: configuration.name + " home", exact: true });
      await expect(brand).toBeVisible();
      await expect(brand).toHaveAttribute("href", "/");
      await expect(brand.locator(".brand-copy > strong")).toHaveText(
        configuration.name,
      );
      await expect(brand.locator(".brand-copy > strong")).toBeVisible();
      await expect(brand.locator("svg")).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: configuration.name + " home",
          exact: true,
        }),
      ).toHaveCount(1);
      const navigationControl = page.getByRole("button", {
        name: /^(?:Show|Hide|Open|Close) navigation$/,
      });
      await expect(navigationControl).toHaveCount(1);
      await expect(navigationControl).toHaveAttribute("aria-expanded", "false");
      await expectBrandThenToggle(
        page.locator(".workspace-header-brand"),
        brand,
        navigationControl,
      );
      await expectBoundedHeader(page);
      await page.evaluate(() => document.fonts.ready);
      await page.locator(".workspace-top").screenshot({
        path: test
          .info()
          .outputPath(`closed-sidebar-header-${width}-${theme}.png`),
        animations: "disabled",
      });
    }
  }
  await page
    .locator(".workspace-header-brand")
    .getByRole("link", { name: configuration.name + " home", exact: true })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a permitted lab file opens in the local IDE and a private source save survives a fresh browser draft", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const email = `lab-editor-${Date.now()}@example.test`;
  const password = "LabEditorJourney!2026";
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Lab Editor QA");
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
  await expect(page).toHaveURL(/\/dashboard$/);

  const starterResponse = await page.request.get(
    "/api/labs/the-last-seat/starter-source",
  );
  expect(starterResponse.status()).toBe(200);
  const starter = (await starterResponse.json()) as {
    version: number;
    permittedFiles: string[];
    files: { path: string; code: string; language: string }[];
  };
  expect(starter.files).toHaveLength(1);
  expect(starter.permittedFiles).toEqual(
    starter.files.map((file) => file.path),
  );
  expect(starter.files[0].language).toBe("java");
  const originalAttempts = await page.request.get(
    "/api/attempts?contentId=the-last-seat",
  );
  expect(await originalAttempts.json()).toEqual([]);

  await page.goto("/labs/the-last-seat");
  await page.getByRole("button", { name: /05.*Fix/ }).click();
  const workspace = page.getByRole("region", {
    name: "Permitted source workspace",
  });
  await expect(workspace.locator(".monaco-editor")).toBeVisible();
  await expect(workspace.locator(".lab-source-file")).toContainText(
    starter.files[0].path,
  );
  await page.screenshot({
    path: test.info().outputPath("permitted-lab-ide.png"),
    animations: "disabled",
  });
  const permittedSource = await editorInput(workspace, "Permitted Java source");
  await expectCode(permittedSource, starter.files[0].code);
  const source =
    starter.files[0].code +
    "\n// Browser persistence fixture: this is not a tested fix.\n";
  await permittedSource.fill(source);
  const saveResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/drafts/the-last-seat" &&
      response.request().method() === "PUT",
  );
  await workspace
    .getByRole("button", { name: "Save code draft", exact: true })
    .click();
  expect((await saveResponse).status()).toBe(200);
  await expect(
    page.getByText("Private source draft saved", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByRole("button", { name: /05.*Fix/ }).click();
  await expectCode(
    await editorInput(workspace, "Permitted Java source"),
    source,
  );
  await expect(workspace).toContainText(
    "Saving code does not run the application or tests",
  );
  const afterSave = await page.request.get(
    "/api/attempts?contentId=the-last-seat",
  );
  expect(await afterSave.json()).toEqual([]);
  await page.getByRole("button", { name: /08.*Follow-up/ }).click();
  await expect(
    page.getByRole("heading", {
      name: "Build on your first solution.",
      exact: true,
    }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
