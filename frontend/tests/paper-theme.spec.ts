import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

type Theme = "light" | "dark";
type QaAccounts = {
  admin: APIRequestContext;
  learner: APIRequestContext;
  learnerId: string;
};
const readMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const screenshotDirectory = "test-results/paper-theme";
const test = base.extend<object, { qaAccounts: QaAccounts }>({
  qaAccounts: [
    async ({ playwright }, use) => {
      expect(
        process.env.QUAVIK_PAPER_QA,
        "Account setup requires explicit disposable-QA opt-in",
      ).toBe("true");
      expect(process.env.UI_BASE_URL).toBe("http://127.0.0.1:4173");
      expect(process.env.QA_API_URL).toBe("http://127.0.0.1:8081");
      const admin = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:8081",
      });
      const learner = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:8081",
      });
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      try {
        for (const transport of [admin, learner, ui]) {
          const response = await transport.get("/api/config");
          expect(response.status()).toBe(200);
          expect(await response.json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
        }
        const email = `paper-theme-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
        const password = "PaperThemeJourney!2026";
        const registration = await mutate(learner, "/auth/register", {
          email,
          password,
          displayName: "Synthetic Paper Learner",
          timezone: "UTC",
        });
        expect(registration.status()).toBe(200);
        const token = (await registration.json()).developmentVerificationToken;
        expect(typeof token).toBe("string");
        expect(
          (await mutate(learner, "/auth/verify", { token })).status(),
        ).toBe(200);
        expect(
          (await mutate(learner, "/auth/login", { email, password })).status(),
        ).toBe(200);
        expect(
          (
            await mutate(admin, "/auth/login", {
              email: "admin@quavik.local",
              password: "AdminQuavik!2026",
            })
          ).status(),
        ).toBe(200);
        const identity = await learner.get("/api/auth/me");
        expect(identity.status()).toBe(200);
        const learnerId = (await identity.json()).id;
        expect(typeof learnerId).toBe("string");
        await use({ admin, learner, learnerId });
      } finally {
        await Promise.all([admin.dispose(), learner.dispose(), ui.dispose()]);
      }
    },
    { scope: "worker" },
  ],
});

async function mutate(api: APIRequestContext, path: string, data: unknown) {
  const response = await api.get("/api/auth/csrf");
  expect(response.status()).toBe(200);
  const csrf = await response.json();
  return api.post("/api" + path, {
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}

const observations = new WeakMap<
  Page,
  { errors: string[]; writes: string[] }
>();
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  deviceScaleFactor: 1,
});
test.beforeEach(async ({ page }) => {
  const observed = { errors: [] as string[], writes: [] as string[] };
  observations.set(page, observed);
  page.on("pageerror", (error) => observed.errors.push(error.message));
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["image", "font", "script", "stylesheet"].includes(
        response.request().resourceType(),
      )
    )
      observed.errors.push(`Asset ${response.status()}: ${response.url()}`);
  });
  // Even authenticated browser inspection is read-only. Only the separately
  // guarded fixture may create synthetic accounts on the disposable API.
  await page.route("**/*", async (route) => {
    if (readMethods.has(route.request().method())) return route.continue();
    observed.writes.push(
      `${route.request().method()} ${new URL(route.request().url()).pathname}`,
    );
    return route.abort("blockedbyclient");
  });
});
test.afterEach(async ({ page }) => {
  expect(
    observations.get(page)?.errors,
    "Unfiltered JavaScript and asset failures",
  ).toEqual([]);
  expect(
    observations.get(page)?.writes,
    "Visual inspection must not modify application data",
  ).toEqual([]);
});

async function setTheme(page: Page, theme: Theme) {
  const themeControl = page.getByRole("button", {
    name: /^(Switch to|Use) (light|dark) theme$/,
  });
  const mobileNavigation = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  let openedAccount = false;
  if ((await themeControl.count()) === 0) {
    await expect(mobileNavigation).toBeVisible();
    await mobileNavigation.click();
    const navigation = page.getByRole("dialog", {
      name: "Workspace navigation",
    });
    await expect(navigation).toBeVisible();
    await navigation
      .getByRole("button", { name: "Account options", exact: true })
      .click();
    openedAccount = true;
  }
  await expect(themeControl).toBeEnabled();
  if ((await page.locator("html").getAttribute("data-theme")) !== theme) {
    await page
      .getByRole("button", {
        name: new RegExp(`^(Switch to|Use) ${theme} theme$`),
      })
      .click();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  expect(
    await page.evaluate(() => localStorage.getItem("learning-theme")),
  ).toBe(theme);
  if (openedAccount) {
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Account options", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Escape");
    await expect(mobileNavigation).toBeFocused();
  }
}

async function appearance(page: Page, theme: Theme, checkEditor = false) {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const palette = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const names = [
      "bg",
      "surface",
      "text",
      "muted",
      "accent",
      "action",
      "action-contrast",
      "highlight",
      "success",
    ];
    const tokens = Object.fromEntries(
      names.map((name) => [
        name,
        style
          .getPropertyValue("--" + name)
          .trim()
          .toLowerCase(),
      ]),
    );
    const canvas = document.createElement("canvas"),
      context = canvas.getContext("2d")!;
    canvas.width = canvas.height = 1;
    const luminance = (color: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data]
        .slice(0, 3)
        .map((n) => n / 255)
        .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
        .reduce(
          (sum, n, index) => sum + n * [0.2126, 0.7152, 0.0722][index],
          0,
        );
    };
    const contrast = [
      ["text", "bg"],
      ["text", "surface"],
      ["muted", "surface"],
      ["action-contrast", "action"],
    ].map(([foreground, background]) => {
      const a = luminance(tokens[foreground]),
        b = luminance(tokens[background]);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    const bodyFont = getComputedStyle(document.body).fontFamily;
    const headings = [...document.querySelectorAll<HTMLElement>("h1")]
      .filter((element) => element.getClientRects().length)
      .map((element) => getComputedStyle(element).fontFamily);
    const roots = [
      ...document.querySelectorAll<HTMLElement>(
        "html,body,#root,.application-shell,#main-content,.code-workbench,.admin-studio",
      ),
    ].map((element) => {
      const computed = getComputedStyle(element),
        matrix = new DOMMatrixReadOnly(
          computed.transform === "none" ? undefined : computed.transform,
        );
      return {
        name: element.id || element.className || element.tagName,
        zoom: computed.zoom,
        scaleX: Math.hypot(matrix.m11, matrix.m12, matrix.m13),
        scaleY: Math.hypot(matrix.m21, matrix.m22, matrix.m23),
      };
    });
    return {
      tokens,
      contrast,
      bodyFont,
      headings,
      roots,
      dpr: devicePixelRatio,
      scale: visualViewport?.scale ?? 1,
      overflow:
        Math.max(
          document.body.scrollWidth,
          document.documentElement.scrollWidth,
        ) - document.documentElement.clientWidth,
      notebookData: localStorage.getItem("quavik-notebook-v1"),
    };
  });
  expect(palette.tokens).toMatchObject(
    theme === "light"
      ? {
          bg: "#f6f1e7",
          surface: "#fffdf8",
          text: "#1b1a17",
          accent: "#f2542d",
          action: "#f2542d",
          "action-contrast": "#1b1a17",
          success: "#1f7a55",
        }
      : {
          bg: "#12110f",
          surface: "#1b1a17",
          text: "#ede8db",
          accent: "#ff7a59",
          action: "#ff7a59",
          "action-contrast": "#1b1a17",
          success: "#5fd39a",
        },
  );
  for (const ratio of palette.contrast)
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  expect(palette.bodyFont).toMatch(/Instrument Sans/);
  expect(palette.headings.length).toBeGreaterThan(0);
  for (const family of palette.headings)
    expect(family).toMatch(/Bricolage Grotesque/);
  expect(
    palette.overflow,
    "The page must fit horizontally; internal problem-table scrolling is allowed",
  ).toBeLessThanOrEqual(1);
  expect(palette.dpr).toBe(1);
  expect(palette.scale).toBeCloseTo(1, 5);
  for (const root of palette.roots) {
    expect(["1", "normal", "100%"], root.name).toContain(root.zoom);
    expect(root.scaleX, root.name).toBeCloseTo(1, 4);
    expect(root.scaleY, root.name).toBeCloseTo(1, 4);
  }
  expect(
    palette.notebookData,
    "The existing API application must not acquire the unrelated notebook prototype's mock store",
  ).toBeNull();
  await expect(
    page.locator(
      'a[href="/roadmap"],a[href="/signup"],a[href="/sheets/pattern-foundations"],a[href="/problems/two-sum"]',
    ),
  ).toHaveCount(0);
  await expect(page).toHaveTitle(/Quavik/);
  if (checkEditor) {
    const monaco = page
      .locator(".monaco-editor")
      .filter({ visible: true })
      .first();
    await expect(monaco).toBeVisible();
    expect(
      await monaco
        .locator(".view-lines")
        .evaluate((element) => getComputedStyle(element).fontFamily),
    ).toMatch(/JetBrains Mono/);
    await expect(
      page.getByRole("button", {
        name: "Use accessible text editor",
        exact: true,
      }),
    ).toHaveCount(0);
  }
}

async function capture(page: Page, name: string) {
  await mkdir(screenshotDirectory, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `${screenshotDirectory}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}

async function navigation(page: Page, width: number, theme: Theme) {
  if (width >= 1024) {
    const hide = page.getByRole("button", {
      name: "Hide navigation",
      exact: true,
    });
    await expect(page.locator("#workspace-navigation")).toBeVisible();
    await hide.focus();
    await page.keyboard.press("Enter");
    const show = page.getByRole("button", {
      name: "Show navigation",
      exact: true,
    });
    await expect(show).toBeFocused();
    await capture(page, `navigation-collapsed-${width}-${theme}`);
    await page.keyboard.press("Enter");
    await expect(hide).toBeFocused();
    await expect(page.locator("#workspace-navigation")).toBeVisible();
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
    await expect(
      drawer.getByRole("link", { name: "Prep Hub", exact: true }),
    ).toBeVisible();
    await capture(page, `navigation-open-${width}-${theme}`);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await expect(drawer).not.toBeVisible();
  }
}

for (const width of [1440, 390])
  for (const theme of ["light", "dark"] as const) {
    test(`paper existing routes ${theme} ${width}: read-only brand, typography, theme persistence and navigation`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto("/");
      const configResponse = await page.request.get("/api/config");
      expect(configResponse.status()).toBe(200);
      const config = await configResponse.json();
      expect(config.name).toBe("Quavik");
      await setTheme(page, theme === "light" ? "dark" : "light");
      await setTheme(page, theme);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const siteResponse = await page.request.get("/api/site");
      expect(siteResponse.status()).toBe(200);
      const site = await siteResponse.json();
      const expectedHeadline =
        site.heroHeadline?.trim() || "Build intuition. Write with confidence.";
      await expect
        .poll(async () =>
          (await page.locator(".qv-landing #landing-headline").innerText())
            .replace(/\s+/g, " ")
            .trim(),
        )
        .toBe(expectedHeadline.replace(/\s+/g, " "));
      await appearance(page, theme);
      await capture(page, `landing-${width}-${theme}`);
      for (const [name, path, ready] of [
        ["dashboard-guest", "/dashboard", ".dashboard-welcome"],
        ["prep", "/prep", ".lr-prep-hub"],
        ["dsa", "/dsa", ".lr-dsa"],
        ["sql", "/sql", ".lr-dsa"],
        [
          "problem",
          "/content/dsa-window-sum",
          ".program-practice .code-workbench",
        ],
        ["pricing", "/pricing", ".lr-pricing"],
      ]) {
        await page.goto(path);
        await expect(page.locator(ready).first()).toBeVisible();
        if (name === "dashboard-guest") {
          await expect(page.locator(".dashboard-guest-notice")).toBeVisible();
          for (const metric of await page
            .locator(".dashboard-metrics .metric>strong")
            .allTextContents())
            expect(metric.trim()).toBe("—");
        }
        if (name === "prep") await navigation(page, width, theme);
        if (name === "dsa" || name === "sql") {
          const actual = await page.request.get(`/api/${name}/overview`);
          expect(actual.status()).toBe(200);
          expect(typeof (await actual.json()).counts.total).toBe("number");
        }
        if (name === "pricing")
          await expect(page.locator(".featured-price .price")).toHaveText(
            new Intl.NumberFormat("en-US", {
              style: "currency",
              currency: config.currency,
              minimumFractionDigits: 2,
            }).format(Number(config.price)),
          );
        await appearance(page, theme, name === "problem");
        await capture(page, `${name}-${width}-${theme}`);
      }
    });
  }

test.describe("isolated paper account inspection", () => {
  test.skip(
    process.env.QUAVIK_PAPER_QA !== "true",
    "Authenticated screenshots require disposable 4173/8081 QA. The retained main API must not receive fixture writes.",
  );
  for (const width of [1440, 390])
    for (const theme of ["light", "dark"] as const) {
      test(`paper actual learner dashboard and existing admin editor ${theme} ${width}`, async ({
        page,
        qaAccounts,
        baseURL,
      }) => {
        expect(baseURL).toBe("http://127.0.0.1:4173");
        await page.setViewportSize({ width, height: 1000 });
        await page
          .context()
          .addCookies((await qaAccounts.learner.storageState()).cookies);
        await page.goto("/dashboard");
        await expect(page.locator(".dashboard-welcome")).toBeVisible();
        const identity = await page.request.get("/api/auth/me");
        expect(identity.status()).toBe(200);
        expect((await identity.json()).id).toBe(qaAccounts.learnerId);
        await expect(page.locator(".dashboard-guest-notice")).toHaveCount(0);
        await setTheme(page, theme);
        await page.reload();
        const dashboard = await (
          await page.request.get("/api/dashboard")
        ).json();
        for (const [label, value] of [
          ["Completed learning items", dashboard.completed ?? 0],
          ["Verified coding passes", dashboard.verified ?? 0],
          ["Saved notes", dashboard.notesCount ?? 0],
        ] as const)
          await expect(
            page
              .locator(".dashboard-metrics .metric")
              .filter({ has: page.getByText(label, { exact: true }) })
              .locator(":scope>strong"),
          ).toHaveText(String(value));
        await appearance(page, theme);
        await capture(page, `dashboard-learner-${width}-${theme}`);
        await page.context().clearCookies();
        await page
          .context()
          .addCookies((await qaAccounts.admin.storageState()).cookies);
        const recordsResponse =
          await qaAccounts.admin.get("/api/admin/content");
        expect(recordsResponse.status()).toBe(200);
        const records = await recordsResponse.json();
        expect(Array.isArray(records)).toBe(true);
        const record =
          records.find(
            (item: { id: string; kind: string }) =>
              item.id === "dsa-window-sum",
          ) ?? records.find((item: { kind: string }) => item.kind === "DSA");
        expect(record).toBeTruthy();
        await page.goto("/admin?section=content");
        await expect(
          page.getByRole("heading", {
            level: 1,
            name: "Learning content",
            exact: true,
          }),
        ).toBeVisible();
        const adminNavigation = page.getByRole("complementary", {
          name: "Administration navigation",
        });
        if (width >= 1024) await expect(adminNavigation).toBeVisible();
        else {
          const openNavigation = page.getByRole("button", {
            name: "Open admin navigation",
            exact: true,
          });
          await expect(openNavigation).toBeVisible();
          await openNavigation.focus();
          await page.keyboard.press("Enter");
          await expect(adminNavigation).toBeVisible();
          await expect(
            page.getByRole("button", {
              name: "Close admin navigation",
              exact: true,
            }),
          ).toBeFocused();
          await page.keyboard.press("Escape");
          await expect(openNavigation).toBeFocused();
          await expect(adminNavigation).toHaveCount(0);
        }
        await setTheme(page, theme);
        await appearance(page, theme);
        await capture(page, `admin-catalogue-${width}-${theme}`);
        await page
          .getByRole("textbox", { name: "Search content", exact: true })
          .fill(record.id);
        await page
          .locator(".studio-content-card")
          .filter({
            has: page.getByRole("heading", { name: record.title, exact: true }),
          })
          .click();
        const editor = page.getByRole("region", {
          name: "Content editor",
          exact: true,
        });
        await expect(editor).toBeVisible();
        await expect(
          editor.getByLabel("Content title", { exact: true }),
        ).toHaveValue(record.title);
        await appearance(page, theme, true);
        await capture(page, `admin-editor-${width}-${theme}`);
      });
    }
});
