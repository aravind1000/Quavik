import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
});
const screenshots = "test-results/screenshots/pricing-typography";
const viewports = [
  { name: "narrow", width: 320, height: 812 },
  { name: "mobile", width: 390, height: 844 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1440, height: 1000 },
];
type Theme = "light" | "dark";
type Configuration = {
  price: number;
  currency: string;
  paymentAvailable: boolean;
};
type Campaign = {
  title: string;
  startsAt?: string | null;
  endsAt?: string | null;
};
type CompanyPass = {
  product: {
    title: string;
    priceMinor: number;
    currency: string;
    paymentAvailable: boolean;
  };
};

function observe(page: Page) {
  const issues: string[] = [],
    mutations: string[] = [];
  page.on("pageerror", (error) => issues.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.pathname.startsWith("/api/") &&
      !["GET", "HEAD", "OPTIONS"].includes(request.method())
    )
      mutations.push(`${request.method()} ${url.pathname}`);
  });
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      ["font", "image", "stylesheet", "script"].includes(
        response.request().resourceType(),
      )
    )
      issues.push(`Asset ${response.status()}: ${response.url()}`);
  });
  return { issues, mutations };
}

async function ready(page: Page, theme: Theme) {
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(() => ({
    body: getComputedStyle(document.querySelector(".lr-shell")!).fontFamily,
    loaded: [...document.fonts]
      .filter((font) => font.status === "loaded")
      .map((font) => font.family),
  }));
  expect(fonts.body).toContain("DM Sans Variable");
  expect(
    fonts.loaded.some((family) => family.includes("DM Sans Variable")),
  ).toBe(true);
}

async function boundedLayout(page: Page) {
  const layout = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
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
          (!element.matches(".skip-link") ||
            element === document.activeElement),
      )
      .flatMap((element) => {
        const rect = element.getBoundingClientRect();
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
  expect(layout.scrollWidth, "page must fit its viewport").toBeLessThanOrEqual(
    layout.width + 1,
  );
  expect(
    layout.clipped,
    "visible controls must not be clipped horizontally",
  ).toEqual([]);
}

async function capture(page: Page, filename: string) {
  await mkdir(screenshots, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `${screenshots}/${filename}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

for (const viewport of viewports)
  for (const theme of ["light", "dark"] as const) {
    test(`pricing ${viewport.name} ${theme}: real prices, accessible comparison and bounded layout`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(
        (value) => localStorage.setItem("learning-theme", value),
        theme,
      );
      const observed = observe(page);
      const configuration = await page.request.get("/api/config");
      expect(configuration.ok()).toBe(true);
      const config = (await configuration.json()) as Configuration;
      expect(Number.isFinite(Number(config.price))).toBe(true);
      expect(Number(config.price)).toBeGreaterThan(0);
      const currency = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: config.currency,
      });
      const campaignResponse = await page.request.get(
        "/api/campaigns?placement=PRICING",
      );
      expect(campaignResponse.ok()).toBe(true);
      const campaigns = (await campaignResponse.json()) as Campaign[];
      const companyResponse = await page.request.get("/api/dsa/overview");
      expect(companyResponse.ok()).toBe(true);
      const company = (await companyResponse.json()) as CompanyPass;
      await page.goto("/pricing");
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Choose your next step.",
          exact: true,
        }),
      ).toBeVisible();
      await ready(page, theme);
      const pricing = page.locator(".lr-pricing"),
        cards = pricing.locator("article.lr-price-card");
      await expect(cards).toHaveCount(3);
      const free = cards.filter({
        has: page.getByRole("heading", {
          name: "Free foundations",
          exact: true,
        }),
      });
      const pack = cards.filter({
        has: page.getByRole("heading", { name: "Incident pack", exact: true }),
      });
      await expect(free.locator(".price")).toHaveText(currency.format(0));
      await expect(pack.locator(".price")).toHaveText(
        currency.format(Number(config.price)),
      );
      await expect(pack).toContainText("One payment");
      await expect(pack).toContainText("no subscription");
      const companyCard = cards.filter({
        has: page.getByRole("heading", {
          name: company.product.title,
          exact: true,
        }),
      });
      await expect(companyCard.locator(".price")).toHaveText(
        new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: company.product.currency,
        }).format(company.product.priceMinor / 100),
      );
      await expect(
        companyCard.getByRole("link", {
          name: "Sign in for the company pass",
          exact: true,
        }),
      ).toHaveAttribute("href", "/login?next=%2Fpricing%23company-pass");
      await expect(companyCard).toContainText(
        "A separate product from the incident pack",
      );
      if (!company.product.paymentAvailable)
        await expect(companyCard).toContainText(
          "Company pass checkout is unavailable",
        );
      await expect(
        free.getByRole("link", { name: "Start for free", exact: true }),
      ).toHaveAttribute("href", "/register");
      await expect(
        pack.getByRole("link", {
          name: "Sign in to get the pack",
          exact: true,
        }),
      ).toHaveAttribute("href", "/login?next=%2Fpricing");
      await expect(
        cards.locator('[role="timer"],[class*="countdown"],[data-countdown]'),
      ).toHaveCount(0);
      await expect(
        pricing.getByRole("button", { name: /^\d+\s*(?:months?|years?)/i }),
      ).toHaveCount(0);
      expect(
        (await cards.locator(".price").allTextContents()).join(" "),
      ).not.toMatch(
        /\/\s*(?:mo|month|year)|\b(?:6|12|24)\s+(?:months?|years?)\b/i,
      );
      if (!config.paymentAvailable)
        await expect(pricing).toContainText(
          "Payment configuration is unavailable. You will not be charged and no access is granted.",
        );

      const now = Date.now();
      for (const campaign of campaigns.filter(
        (item) =>
          (!item.startsAt || Date.parse(item.startsAt) < now - 10000) &&
          (!item.endsAt || Date.parse(item.endsAt) > now + 10000),
      )) {
        await expect(
          pricing
            .locator(".campaign-cards")
            .getByRole("heading", { name: campaign.title, exact: true }),
        ).toBeVisible();
      }
      if (!campaigns.length)
        await expect(pricing.locator(".campaign-cards")).toHaveCount(0);
      await boundedLayout(page);
      if (
        viewport.width === 1440 ||
        (viewport.width === 390 && theme === "dark") ||
        (viewport.width === 768 && theme === "light")
      )
        await capture(page, `pricing-${viewport.name}-${theme}`);

      const more = pricing.getByRole("button", {
        name: "Show all features",
        exact: true,
      });
      const freeDetails = pricing.getByRole("region", {
        name: "More free features",
        includeHidden: true,
      });
      const packDetails = pricing.getByRole("region", {
        name: "More incident pack features",
        includeHidden: true,
      });
      await expect(more).toHaveAttribute("aria-expanded", "false");
      await expect(freeDetails).toBeHidden();
      await expect(packDetails).toBeHidden();
      expect(
        await freeDetails.evaluate((element) => element.hasAttribute("inert")),
      ).toBe(true);
      const controls = (await more.getAttribute("aria-controls"))
        ?.split(/\s+/)
        .sort();
      expect(controls).toEqual(
        [
          (await freeDetails.getAttribute("id"))!,
          (await packDetails.getAttribute("id"))!,
        ].sort(),
      );
      await more.focus();
      await page.keyboard.press("Enter");
      const fewer = pricing.getByRole("button", {
        name: "Show fewer features",
        exact: true,
      });
      await expect(fewer).toHaveAttribute("aria-expanded", "true");
      await expect(freeDetails).toBeVisible();
      await expect(packDetails).toBeVisible();
      expect(
        await packDetails.evaluate((element) => element.hasAttribute("inert")),
      ).toBe(false);
      await boundedLayout(page);
      await fewer.click();
      await expect(freeDetails).toBeHidden();
      await expect(packDetails).toBeHidden();
      if (viewport.width < 1024) {
        await page
          .getByRole("button", { name: "Open navigation", exact: true })
          .click();
        await expect(
          page.getByRole("dialog", {
            name: "Workspace navigation",
            exact: true,
          }),
        ).toBeVisible();
        await boundedLayout(page);
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("button", { name: "Open navigation", exact: true }),
        ).toBeFocused();
      }
      expect(observed.issues).toEqual([]);
      expect(
        observed.mutations,
        "pricing must not change account or payment data",
      ).toEqual([]);
    });
  }

test("workspace typography is compact at native scale in both themes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    if (!localStorage.getItem("learning-theme"))
      localStorage.setItem("learning-theme", "dark");
  });
  const observed = observe(page);
  for (const theme of ["dark", "light"] as const) {
    await page.goto("/dashboard");
    if (theme === "light")
      await page
        .getByRole("button", { name: "Switch to light theme", exact: true })
        .click();
    for (const route of ["/dashboard", "/content/dsa-window-sum"]) {
      if (route !== "/dashboard") await page.goto(route);
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
      await ready(page, theme);
      await boundedLayout(page);
      const metrics = await page.evaluate(() => {
        const main = document.querySelector("#main-content")!;
        const heading = main.querySelector("h1")!;
        const copy = main.querySelector(".dashboard-welcome p,.prose p")!;
        const labels = [
          ...document.querySelectorAll<HTMLElement>(
            ".lr-navigation .lr-nav-label",
          ),
        ].filter(
          (element) =>
            element.getClientRects().length &&
            !element.closest("[hidden],[inert]"),
        );
        const roots = [
          document.documentElement,
          document.body,
          document.querySelector("#root"),
          document.querySelector(".application-shell"),
          main,
          document.querySelector("#workspace-navigation"),
        ].filter(Boolean) as Element[];
        return {
          heading: parseFloat(getComputedStyle(heading).fontSize),
          body: parseFloat(getComputedStyle(document.body).fontSize),
          copy: parseFloat(getComputedStyle(copy).fontSize),
          navigation: labels.map((label) => ({
            label: label.textContent?.trim(),
            size: parseFloat(getComputedStyle(label).fontSize),
          })),
          scaling: roots.map((element) => {
            const style = getComputedStyle(element),
              matrix = new DOMMatrixReadOnly(
                style.transform === "none" ? undefined : style.transform,
              );
            return {
              tag: element.id || element.tagName,
              zoom: style.zoom,
              m11: matrix.m11,
              m22: matrix.m22,
              m33: matrix.m33,
            };
          }),
          viewportScale: window.visualViewport?.scale ?? 1,
        };
      });
      expect(metrics.heading).toBeLessThanOrEqual(26);
      expect(metrics.body).toBeGreaterThanOrEqual(13);
      expect(metrics.body).toBeLessThanOrEqual(15.5);
      expect(metrics.copy).toBeGreaterThanOrEqual(12);
      expect(metrics.copy).toBeLessThanOrEqual(13);
      expect(metrics.navigation.length).toBeGreaterThan(0);
      for (const item of metrics.navigation) {
        expect(item.size, `navigation ${item.label}`).toBeGreaterThanOrEqual(
          11,
        );
        expect(item.size, `navigation ${item.label}`).toBeLessThanOrEqual(13);
      }
      for (const item of metrics.scaling) {
        expect(["1", "normal"], `CSS zoom ${item.tag}`).toContain(item.zoom);
        expect(item.m11).toBeCloseTo(1);
        expect(item.m22).toBeCloseTo(1);
        expect(item.m33).toBeCloseTo(1);
      }
      expect(metrics.viewportScale).toBe(1);
      if (theme === "dark") {
        await capture(
          page,
          route === "/dashboard"
            ? "dashboard-compact-dark"
            : "problem-compact-dark",
        );
        if (route === "/dashboard")
          await page.locator("#workspace-navigation").screenshot({
            path: `${screenshots}/sidebar-compact-dark.png`,
            animations: "disabled",
          });
      }
    }
  }
  expect(observed.issues).toEqual([]);
  expect(
    observed.mutations,
    "anonymous typography inspection must not persist learner work",
  ).toEqual([]);
});
