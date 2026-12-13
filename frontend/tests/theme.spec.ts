import { expect, test, type Page } from "@playwright/test";

async function palette(page: Page) {
  return page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const values = Object.fromEntries(
      [
        "bg",
        "surface",
        "text",
        "muted",
        "action",
        "accent",
        "action-contrast",
      ].map((key) => [key, root.getPropertyValue("--" + key).trim()]),
    );
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    const luminance = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data]
        .slice(0, 3)
        .map((value) => value / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    };
    const ratios = [
      ["text", "bg"],
      ["text", "surface"],
      ["muted", "surface"],
      ["action-contrast", "action"],
    ].map(([foreground, background]) => {
      const a = luminance(values[foreground]);
      const b = luminance(values[background]);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    return {
      values,
      ratios,
      zoom: root.zoom,
      bodyZoom: getComputedStyle(document.body).zoom,
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    };
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`paper theme ${theme} at ${width}px stays cohesive across lazy workspaces`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/**", (route) =>
        ["GET", "HEAD", "OPTIONS"].includes(route.request().method())
          ? route.continue()
          : route.abort(),
      );
      for (const [path, ready] of [
        ["/", ".qv-landing h1"],
        ["/dashboard", ".dashboard-welcome"],
        ["/prep", ".lr-prep-hub"],
        ["/dsa", ".lr-dsa"],
        ["/sql", ".lr-dsa"],
        ["/pricing", ".lr-pricing"],
        ["/content/dsa-window-sum", ".code-workbench"],
      ]) {
        await page.goto(path);
        await expect(page.locator(ready).first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const actual = await palette(page);
        expect(actual.values.accent).toBe(
          theme === "dark" ? "#ff7a59" : "#f2542d",
        );
        expect(actual.values.bg).toBe(theme === "dark" ? "#12110f" : "#f6f1e7");
        for (const ratio of actual.ratios)
          expect(ratio).toBeGreaterThanOrEqual(4.5);
        expect(["1", "normal"]).toContain(actual.zoom);
        expect(["1", "normal"]).toContain(actual.bodyZoom);
        expect(
          actual.overflow,
          `${path} must not clip the viewport`,
        ).toBeLessThanOrEqual(1);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({
          path: testInfo.outputPath(
            `${path.replaceAll("/", "") || "landing"}-${theme}-${width}.png`,
          ),
          animations: "disabled",
        });
      }
      expect(errors).toEqual([]);
    });
  }
}

test("admin, planner and profile share the same light and dark palette", async ({
  page,
  request,
  baseURL,
}, testInfo) => {
  test.skip(
    process.env.QUAVIK_THEME_QA !== "true",
    "Requires an isolated development API.",
  );
  expect(baseURL).toBe("http://127.0.0.1:4173");
  expect(process.env.QA_API_URL).toBe("http://127.0.0.1:8081");
  const config = await (await request.get("/api/config")).json();
  expect(config).toMatchObject({ development: true, name: "Quavik" });
  const csrf = await (await request.get("/api/auth/csrf")).json();
  expect(
    (
      await request.post("/api/auth/login", {
        headers: { [csrf.headerName]: csrf.token },
        data: { email: "admin@quavik.local", password: "AdminQuavik!2026" },
      })
    ).status(),
  ).toBe(200);
  await page.context().addCookies((await request.storageState()).cookies);
  await page.goto("/");
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(
      (value) => localStorage.setItem("learning-theme", value),
      theme,
    );
    for (const [path, ready] of [
      ["/admin?section=sql", ".dsa-studio"],
      ["/planner", ".study-planner"],
      ["/profile", ".lr-profile-identity"],
    ]) {
      await page.goto(path);
      await expect(page.locator(ready).first()).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const actual = await palette(page);
      expect(actual.overflow).toBeLessThanOrEqual(1);
      for (const ratio of actual.ratios)
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({
        path: testInfo.outputPath(
          `${path.split("?")[0].slice(1)}-${theme}.png`,
        ),
        animations: "disabled",
      });
    }
  }
});
