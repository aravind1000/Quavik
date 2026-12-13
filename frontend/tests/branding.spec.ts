import { expect, test, type Page } from "@playwright/test";

test.skip(
  process.env.QUAVIK_BRAND_QA !== "true",
  "Branding verification requires explicit opt-in and the disposable QA application.",
);

async function expectQuavik(page: Page) {
  await expect(page).toHaveTitle(/Quavik/);
  expect(await page.locator("body").innerText()).not.toMatch(/logicrally/i);
}

test("Quavik branding spans the public app, preserved sidebar preferences, practice catalogues and publishing studio", async ({
  page,
  request,
  baseURL,
}) => {
  expect(
    baseURL,
    "Use the isolated preview, never the owner's application",
  ).toBe("http://127.0.0.1:4173");
  expect(process.env.QA_API_URL).toBe("http://127.0.0.1:8081");
  for (const url of ["/api/config", "http://127.0.0.1:8081/api/config"]) {
    const response = await request.get(url);
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      name: "Quavik",
      development: true,
    });
  }

  const errors: string[] = [];
  const forbidden: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (
      ["GET", "HEAD", "OPTIONS"].includes(request.method()) ||
      (request.method() === "POST" && pathname === "/api/auth/login")
    ) {
      await route.continue();
      return;
    }
    forbidden.push(`${request.method()} ${pathname}`);
    await route.abort("blockedbyclient");
  });
  await page.route(
    "https://alfa-leetcode-api.onrender.com/**",
    async (route) => {
      forbidden.push("Public Alfa request: " + route.request().url());
      await route.abort("blockedbyclient");
    },
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    localStorage.setItem("learning-theme", "dark");
    if (sessionStorage.getItem("quavik-brand-qa-initialized")) return;
    sessionStorage.setItem("quavik-brand-qa-initialized", "true");
    localStorage.removeItem("quavik-sidebar");
    localStorage.setItem("logicrally-sidebar", "hidden");
  });

  await test.step("legacy sidebar visibility migrates without losing the header brand", async () => {
    await page.goto("/dashboard");
    const show = page.getByRole("button", {
      name: "Show navigation",
      exact: true,
    });
    await expect(show).toBeVisible();
    const headerBrand = page.locator(".workspace-header-brand");
    await expect(
      headerBrand.getByRole("link", { name: "Quavik home", exact: true }),
    ).toBeVisible();
    await expect(headerBrand.locator(".brand-copy strong")).toHaveText(
      "Quavik",
    );
    await expectQuavik(page);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("quavik-sidebar")))
      .toBe("hidden");
    await page.screenshot({
      path: test.info().outputPath("quavik-collapsed-header.png"),
      animations: "disabled",
    });

    await show.click();
    await expect(
      page.getByRole("button", { name: "Hide navigation" }),
    ).toBeFocused();
    await page.reload();
    const sidebar = page.getByRole("complementary", {
      name: "Workspace navigation",
      exact: true,
    });
    await expect(
      sidebar.getByRole("link", { name: "Quavik home", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Hide navigation" }),
    ).toBeVisible();
    await expect(page.locator(".workspace-header-brand")).toHaveCount(0);
    expect(
      await page.evaluate(() => ({
        current: localStorage.getItem("quavik-sidebar"),
        previous: localStorage.getItem("logicrally-sidebar"),
      })),
      "A newer preference takes priority while the previous value remains recoverable",
    ).toEqual({ current: "expanded", previous: "hidden" });
  });

  await test.step("both practice catalogues remain usable", async () => {
    for (const subject of ["DSA", "SQL"]) {
      const path = subject.toLowerCase();
      const response = await request.get(`/api/${path}/problems?size=1`);
      expect(response.status()).toBe(200);
      expect((await response.json()).total).toBeGreaterThan(0);
      await page.goto(`/${path}`);
      await expect(
        page.getByRole("heading", { name: `${subject} Practice`, level: 1 }),
      ).toBeVisible();
      const table = page.getByRole("region", {
        name: `${subject} problems`,
        exact: true,
      });
      await expect(table.locator("tr[data-problem-id]").first()).toBeVisible();
      await expectQuavik(page);
    }
  });

  await test.step("landing, footer and learner sign-in use the configured brand", async () => {
    await page.goto("/");
    await expect(
      page
        .getByRole("banner")
        .getByRole("link", { name: "Quavik home", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".rally-footer strong")).toHaveText("Quavik");
    await expectQuavik(page);
    await page.screenshot({
      path: test.info().outputPath("quavik-landing.png"),
      animations: "disabled",
      fullPage: true,
    });
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(
      page.getByLabel("Email address", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("banner")
        .getByRole("link", { name: "Quavik home", exact: true }),
    ).toBeVisible();
    await expectQuavik(page);
  });

  await test.step("the administrator sees QV branding and downloads a Quavik release", async () => {
    await page.goto("/admin/login");
    await expect(page.locator(".admin-access-brand")).toContainText("Quavik");
    await page.getByLabel("Administrator email").fill("admin@quavik.local");
    await page.getByLabel("Administrator password").fill("AdminQuavik!2026");
    await page
      .getByRole("button", { name: "Open publishing studio", exact: true })
      .click();
    const sidebar = page.getByRole("complementary", {
      name: "Administration navigation",
      exact: true,
    });
    await expect(sidebar).toBeVisible();
    const studioMark = sidebar.locator(
      ".studio-brand-mark > svg.quavik-symbol",
    );
    await expect(studioMark).toBeVisible();
    await expect(studioMark.locator("path")).toHaveCount(2);
    await expect(sidebar.locator(".studio-brand > a")).toContainText("Quavik");
    await expect(page.locator(".studio-footer")).toContainText(
      "Quavik Admin Studio",
    );
    await expectQuavik(page);
    await page.screenshot({
      path: test.info().outputPath("quavik-admin-studio.png"),
      animations: "disabled",
    });
    await page.goto("/admin?section=content");
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Export content release", exact: true })
      .click();
    const release = await download;
    expect(release.suggestedFilename()).toBe("quavik-content-release.json");
    await release.saveAs(test.info().outputPath(release.suggestedFilename()));
    await expectQuavik(page);
  });

  expect(
    forbidden,
    "Only QA sign-in may mutate state; no public provider requests are permitted",
  ).toEqual([]);
  expect(errors, "Branding must not introduce browser runtime errors").toEqual(
    [],
  );
});
