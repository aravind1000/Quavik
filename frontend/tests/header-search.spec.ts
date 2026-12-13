import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

type Hit = {
  id: string;
  type: string;
  title: string;
  href: string;
  scope: "PUBLIC" | "PRIVATE";
  source: string;
  external: boolean;
  externalPremium: boolean;
};
type Account = {
  api: APIRequestContext;
  id: string;
  email: string;
  displayName: string;
};
type Accounts = { owner: Account; other: Account; query: string };
type Observation = {
  errors: string[];
  writes: string[];
  authenticated: boolean;
};
const directory = "test-results/header-search";
const isolated = () =>
  process.env.QUAVIK_HEADER_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const test = base.extend<{ observation: Observation }, { accounts: Accounts }>({
  observation: [
    async ({ page, request }, use) => {
      expect(isolated(), "Header workflows require disposable QA opt-in").toBe(
        true,
      );
      const config = await request.get("/api/config");
      expect(config.status()).toBe(200);
      expect(await config.json()).toMatchObject({
        name: "Quavik",
        development: true,
      });
      const observation: Observation = {
        errors: [],
        writes: [],
        authenticated: false,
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
        const url = new URL(request.url());
        if (url.origin !== "http://127.0.0.1:4173") {
          observation.writes.push(`Unexpected API origin ${url.origin}`);
          return route.abort("blockedbyclient");
        }
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
          return route.continue();
        if (
          observation.authenticated &&
          url.origin === "http://127.0.0.1:4173" &&
          request.method() === "POST" &&
          url.pathname === "/api/rewards/sync"
        )
          return route.continue();
        observation.writes.push(`${request.method()} ${url.pathname}`);
        return route.abort("blockedbyclient");
      });
      await use(observation);
      expect(observation.errors, "Real JavaScript and asset errors").toEqual(
        [],
      );
      expect(observation.writes, "Only owned reward sync is allowed").toEqual(
        [],
      );
    },
    { auto: true },
  ],
  accounts: [
    async ({ playwright }, use) => {
      expect(isolated()).toBe(true);
      const accounts: Account[] = [];
      const query = `saved${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
      try {
        for (const role of ["owner", "other"]) {
          const api = await playwright.request.newContext({
            baseURL: "http://127.0.0.1:8081",
          });
          const config = await api.get("/api/config");
          expect(await config.json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
          const email = `header-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
          const displayName = `Synthetic Header ${role}`;
          const password = "HeaderSearchJourney!2026";
          const registration = await mutate(api, "/auth/register", {
            email,
            password,
            displayName,
            timezone: "UTC",
          });
          expect(registration.status()).toBe(200);
          const { developmentVerificationToken: token } =
            await registration.json();
          expect(typeof token).toBe("string");
          expect((await mutate(api, "/auth/verify", { token })).status()).toBe(
            200,
          );
          expect(
            (await mutate(api, "/auth/login", { email, password })).status(),
          ).toBe(200);
          const identity = await api.get("/api/auth/me");
          expect(identity.status()).toBe(200);
          const { id } = await identity.json();
          accounts.push({ api, id, email, displayName });
          for (const [path, body] of [
            [
              "/notes",
              {
                contentId: "dsa-window-sum",
                text: `${query} ${role} private note body`,
              },
            ],
            [
              "/workspace/lists",
              {
                title: `${query} ${role} list`,
                description: "Private QA study list",
                contentIds: ["dsa-window-sum"],
              },
            ],
            [
              "/workspace/snippets",
              {
                title: `${query} ${role} snippet`,
                language: "JAVA",
                code: `// secret-source-${role}`,
                description: "Private QA source",
                tags: ["header-search"],
              },
            ],
            [
              "/workspace/bugs",
              {
                title: `${query} ${role} bug`,
                description: "Private QA investigation",
                status: "OPEN",
                rootCause: "",
                resolution: "",
              },
            ],
            [
              "/interviews/sessions",
              {
                title: `${query} ${role} interview`,
                mode: "GUIDED",
                track: "JAVA",
                maxTurns: 2,
                aiConsent: false,
                cameraTelemetryConsent: false,
                format: "LEGACY",
              },
            ],
            [
              "/planner/tasks",
              {
                title: `${query} ${role} study task`,
                minutes: 15,
                scheduledDate: null,
                priority: "NORMAL",
                notes: "Private QA planning notes",
              },
            ],
          ] as const) {
            const result = await mutate(api, path, body);
            expect(result.status(), path).toBe(200);
          }
        }
        // A genuine retained self-completion is eligible. No fabricated activity, wallet grant,
        // timestamp override, or verified coding evidence is inserted by the fixture.
        expect(
          (
            await mutate(accounts[0].api, "/progress/dsa-window-sum", {
              status: "SELF_COMPLETED",
            })
          ).status(),
        ).toBe(200);
        await use({ owner: accounts[0], other: accounts[1], query });
      } finally {
        for (const account of accounts) await account.api.dispose();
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
test.skip(
  !isolated(),
  "Requires QUAVIK_HEADER_QA and exact disposable origins",
);

async function mutate(
  api: APIRequestContext,
  path: string,
  data: unknown,
  method = "POST",
) {
  expect(isolated()).toBe(true);
  const csrfResponse = await api.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function signIn(page: Page, account: Account, observation: Observation) {
  expect(isolated()).toBe(true);
  await page.context().addCookies((await account.api.storageState()).cookies);
  observation.authenticated = true;
  const identity = await page.request.get("/api/auth/me");
  expect(identity.status()).toBe(200);
  expect(await identity.json()).toMatchObject({
    id: account.id,
    email: account.email,
  });
}
async function screenshot(page: Page, name: string) {
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${directory}/${name}.png`,
    fullPage: false,
    animations: "disabled",
  });
}
async function contained(locator: Locator, width: number, height: number) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(height + 1);
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}
async function result(api: APIRequestContext, query: string, type = "ALL") {
  const response = await api.get(
    `/api/search?q=${encodeURIComponent(query)}&type=${type}&size=50`,
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as { items: Hit[]; total: number };
}

for (const width of [1920, 1440, 390, 320]) {
  for (const theme of ["light", "dark"] as const) {
    test(`signed-in header and keyboard search fit ${width}px ${theme}`, async ({
      page,
      accounts,
      observation,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((initialTheme) => {
        localStorage.setItem("learning-theme", initialTheme);
      }, theme);
      await signIn(page, accounts.other, observation);
      await page.goto("/dsa");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const header = page.getByRole("banner");
      await expect(header).toBeVisible();
      await contained(header, width, 1000);
      const open = page.getByRole("button", {
        name: "Search all learning",
        exact: true,
      });
      await expect(open).toBeVisible();
      await contained(open, width, 1000);
      await expect(page.locator(".hs-plan-link")).toHaveText("Upgrade");
      await expect(page.locator(".hs-plan-link")).toHaveAttribute(
        "href",
        "/pricing",
      );
      await expect(
        page.getByRole("button", { name: "Quavik coins: 0", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", {
          name: "Current streak: 0 days",
          exact: true,
        }),
      ).toBeVisible();
      await contained(page.locator(".quavik-header-status"), width, 1000);
      if (width <= 480) {
        const planSymbol = page.locator(".hs-plan-link .hs-plan-symbol");
        await expect(planSymbol).toBeVisible();
        const symbolBox = await planSymbol.boundingBox();
        expect(symbolBox).not.toBeNull();
        expect(symbolBox!.width).toBeGreaterThanOrEqual(12);
        expect(symbolBox!.height).toBeGreaterThanOrEqual(12);
        await contained(planSymbol, width, 1000);
      }
      await noOverflow(page);
      if (width >= 1024) {
        await expect(
          page
            .locator(".lr-sidebar")
            .getByRole("link", { name: "Quavik home", exact: true }),
        ).toBeVisible();
      } else {
        await page
          .getByRole("button", { name: "Open navigation", exact: true })
          .click();
        const drawer = page.getByRole("dialog", {
          name: "Workspace navigation",
          exact: true,
        });
        await expect(
          drawer.getByRole("link", { name: "Quavik home", exact: true }),
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("button", { name: "Open navigation", exact: true }),
        ).toBeFocused();
      }
      await open.focus();
      await page.keyboard.press("ControlOrMeta+k");
      const dialog = page.getByRole("dialog", {
        name: "Search Quavik",
        exact: true,
      });
      await expect(dialog).toBeVisible();
      await contained(dialog, width, 1000);
      const query = dialog.getByRole("combobox", {
        name: "Search Quavik",
        exact: true,
      });
      await expect(query).toBeFocused();
      await query.fill("binarysearch");
      const suggestions = dialog.getByRole("listbox", {
        name: "Search suggestions",
      });
      await expect(suggestions.getByRole("option").first()).toBeVisible();
      await expect(query).toHaveAttribute("aria-activedescendant", /.+-0$/);
      const options = suggestions.getByRole("option");
      const count = await options.count();
      if (count > 1) {
        await query.press("ArrowDown");
        await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
        await expect(query).toBeFocused();
        await query.press("ArrowUp");
        await expect(options.first()).toHaveAttribute("aria-selected", "true");
      }
      await screenshot(page, `palette-${width}-${theme}`);
      await query.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(open).toBeFocused();
      await noOverflow(page);
      await screenshot(page, `header-${width}-${theme}`);
      const streakTrigger = page.getByRole("button", {
        name: "Current streak: 0 days",
        exact: true,
      });
      await streakTrigger.click();
      const streak = page.getByRole("dialog", {
        name: "Your practice streak",
        exact: true,
      });
      await expect(streak).toBeVisible();
      await contained(streak, width, 1000);
      await expect(
        streak.getByRole("button", {
          name: "Close streak details",
          exact: true,
        }),
      ).toBeFocused();
      await screenshot(page, `streak-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(streak).toHaveCount(0);
      await expect(streakTrigger).toBeFocused();
    });
  }
}

test("genuine study activity syncs one five-coin award, real streak and private ledger", async ({
  page,
  accounts,
  observation,
}) => {
  const { owner } = accounts;
  const before = await owner.api.get("/api/rewards");
  expect(await before.json()).toMatchObject({ balance: 0, total: 0 });
  await signIn(page, owner, observation);
  let syncRequests = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/rewards/sync"
    )
      syncRequests++;
  });
  await page.goto("/dashboard");
  await expect(
    page.getByRole("button", { name: "Quavik coins: 5", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Current streak: 1 day", exact: true }),
  ).toBeVisible();
  expect(syncRequests).toBe(1);
  const saved = await (await owner.api.get("/api/rewards")).json();
  expect(saved).toMatchObject({ balance: 5, total: 1 });
  expect(saved.items).toHaveLength(1);
  expect(saved.items[0]).toMatchObject({ amount: 5, ruleId: "STUDY_DAY_V1" });
  const header = await (await owner.api.get("/api/header/mine")).json();
  expect(header).toMatchObject({
    coinBalance: 5,
    streak: {
      currentStreak: 1,
      longestStreak: 1,
      activeToday: true,
      timezone: "UTC",
    },
    plan: { label: "Free", productIds: [] },
  });
  await page
    .getByRole("button", { name: "Current streak: 1 day", exact: true })
    .click();
  const streak = page.getByRole("dialog", {
    name: "Your practice streak",
    exact: true,
  });
  await expect(streak).toBeVisible();
  await expect(streak).toContainText("Activity recorded today.");
  await expect(streak).toContainText("no cash value");
  await screenshot(page, "authenticated-streak-and-coins");
  await streak.getByRole("link", { name: "View profile", exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(
    page.getByRole("figure", { name: /^Learning activity in / }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Quavik coins: 5", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Your Quavik Coins", exact: true })
    .getByRole("link", { name: "View rewards", exact: true })
    .click();
  await expect(page).toHaveURL(/\/rewards$/);
  await expect(
    page.getByRole("heading", { name: "Quavik Coins", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Coin balance", exact: true }),
  ).toContainText("5");
  await expect(
    page.getByRole("heading", { name: "Study awards 1 date", exact: true }),
  ).toBeVisible();
  const ledger = page.getByRole("table", {
    name: "Your Quavik Coin awards, newest study date first",
    exact: true,
  });
  await expect(ledger.locator("tbody tr")).toHaveCount(1);
  await expect(
    ledger.getByRole("cell", { name: "+5", exact: true }),
  ).toBeVisible();
  await screenshot(page, "rewards-ledger");
  const duplicate = await mutate(owner.api, "/rewards/sync", {});
  expect(duplicate.status()).toBe(200);
  expect(await duplicate.json()).toMatchObject({
    awardedCoins: 0,
    awardedDays: 0,
    balance: 5,
  });
  const after = await (await owner.api.get("/api/rewards")).json();
  expect(after.items).toEqual(saved.items);
  expect(after.total).toBe(1);
  expect(
    (await (await accounts.other.api.get("/api/rewards")).json()).balance,
  ).toBe(0);
});

test("unified private search returns only the signed-in owner and follows stable record links", async ({
  page,
  accounts,
  observation,
}) => {
  const owner = await result(accounts.owner.api, accounts.query);
  const other = await result(accounts.other.api, accounts.query);
  expect(owner.items).toHaveLength(6);
  expect(other.items).toHaveLength(6);
  const otherIds = new Set(other.items.map((item) => item.id));
  expect(
    owner.items.every(
      (item) => item.scope === "PRIVATE" && !otherIds.has(item.id),
    ),
  ).toBe(true);
  expect(JSON.stringify(owner.items)).not.toContain("secret-source-");
  expect(JSON.stringify(owner.items)).not.toContain("private note body");
  await signIn(page, accounts.owner, observation);
  await page.goto(`/search?q=${accounts.query}`);
  await expect(
    page.getByRole("heading", { name: "6 results", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".qs-results .qs-result")).toHaveCount(6);
  await expect(page.locator(".qs-results")).not.toContainText(
    `${accounts.query} other`,
  );
  await page
    .getByRole("group", { name: "Search categories" })
    .getByRole("button", { name: /^My lists/ })
    .click();
  await expect(page).toHaveURL(/type=LIST/);
  const list = owner.items.find((item) => item.type === "LIST")!;
  const link = page.locator(".qs-results").getByRole("link");
  await expect(link).toHaveAttribute("href", list.href);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/lists\\?list=${list.id}$`));
  await expect(
    page.getByText(`${accounts.query} owner list`, { exact: true }).first(),
  ).toBeVisible();
  const target = page.locator('[data-search-target="true"]');
  await expect(target).toHaveAccessibleName(`${accounts.query} owner list`);
  await expect(target).toBeFocused();
  await expect(
    page.getByRole("status").filter({ hasText: "Search result highlighted" }),
  ).toBeVisible();
  await target.getByRole("button", { name: "Open list", exact: true }).click();
  await expect(
    page.getByRole("list", {
      name: "Saved ordered learning items",
      exact: true,
    }),
  ).toBeVisible();
  await screenshot(page, "owner-private-list-deeplink");
  const anonymous = await page
    .context()
    .browser()!
    .newContext({ baseURL: "http://127.0.0.1:4173" });
  try {
    const response = await anonymous.request.get(
      `/api/search?q=${accounts.query}`,
    );
    expect(response.status()).toBe(200);
    expect((await response.json()).items).toEqual([]);
  } finally {
    await anonymous.close();
  }
});

test("header theme persists, streak popup restores keyboard focus and zero activity stays zero", async ({
  page,
  accounts,
  observation,
}) => {
  await signIn(page, accounts.other, observation);
  await page.goto("/dsa");
  await expect(
    page.getByRole("button", { name: "Quavik coins: 0", exact: true }),
  ).toBeVisible();
  const trigger = page.getByRole("button", {
    name: "Current streak: 0 days",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  await trigger.click();
  const dialog = page.getByRole("dialog", {
    name: "Your practice streak",
    exact: true,
  });
  await expect(dialog).toContainText("No qualifying activity recorded today.");
  await expect(
    dialog.getByRole("button", { name: "Close streak details", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  const initial = await page.locator("html").getAttribute("data-theme");
  const next = initial === "dark" ? "light" : "dark";
  await page
    .getByRole("banner")
    .getByRole("button", { name: `Switch to ${next} theme`, exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", next);
  expect(
    await page.evaluate(() => localStorage.getItem("learning-theme")),
  ).toBe(next);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", next);
  await expect(
    page.getByRole("button", { name: "Quavik coins: 0", exact: true }),
  ).toBeVisible();
  expect(
    (await (await accounts.other.api.get("/api/rewards")).json()).total,
  ).toBe(0);
});

test("published external metadata paginates with premium disclosure and palette Enter opens original content", async ({
  page,
  playwright,
}) => {
  const admin = await playwright.request.newContext({
    baseURL: "http://127.0.0.1:8081",
  });
  const tag = `headerqa${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
  try {
    const config = await admin.get("/api/config");
    expect(await config.json()).toMatchObject({
      name: "Quavik",
      development: true,
    });
    expect(
      (
        await mutate(admin, "/auth/login", {
          email: "admin@quavik.local",
          password: "AdminQuavik!2026",
        })
      ).status(),
    ).toBe(200);
    const imported = await mutate(admin, "/admin/dsa/problems/import", {
      format: "JSON",
      dryRun: false,
      items: Array.from({ length: 23 }, (_, index) => ({
        title: `${tag} problem ${String(index).padStart(2, "0")}`,
        url: `https://leetcode.com/problems/${tag}-${index}/`,
        topic: "Arrays",
        difficulty: "Easy",
        minutes: 10,
        externalPremium: index === 0,
      })),
    });
    expect(imported.status()).toBe(200);
    const staged = await imported.json();
    expect(staged.created).toBe(23);
    // Draft metadata must remain absent until explicit publication.
    const visitor = await playwright.request.newContext({
      baseURL: "http://127.0.0.1:4173",
    });
    try {
      expect((await result(visitor, tag)).total).toBe(0);
      for (const item of staged.items as { id: string }[]) {
        const published = await mutate(
          admin,
          `/admin/dsa/problems/${item.id}/publish`,
          { expectedVersion: 1 },
        );
        expect(published.status()).toBe(200);
      }
      const published = await result(visitor, tag, "DSA");
      expect(published.total).toBe(23);
      expect(
        published.items.filter((item) => item.externalPremium),
      ).toHaveLength(1);
    } finally {
      await visitor.dispose();
    }
    await page.goto(`/search?q=${tag}&type=DSA`);
    await expect(
      page.getByRole("heading", { name: "23 results", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".qs-results .qs-result")).toHaveCount(20);
    const premium = page
      .locator(".qs-results .qs-result")
      .filter({ hasText: `${tag} problem 00` });
    await expect(premium).toContainText("LeetCode Premium");
    await expect(premium).toHaveAttribute(
      "href",
      `https://leetcode.com/problems/${tag}-0/`,
    );
    await expect(premium).toHaveAttribute("target", "_blank");
    await expect(premium).toHaveAttribute("rel", /noopener/);
    await screenshot(page, "published-search-premium-and-pagination");
    const pagination = page.getByRole("navigation", {
      name: "Search result pages",
      exact: true,
    });
    await pagination.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/page=1/);
    await expect(page.locator(".qs-results .qs-result")).toHaveCount(3);
    await expect(
      pagination.getByRole("button", { name: "Next", exact: true }),
    ).toBeDisabled();
    await pagination
      .getByRole("button", { name: "Previous", exact: true })
      .click();
    await expect(page.locator(".qs-results .qs-result")).toHaveCount(20);
    await page
      .getByRole("textbox", { name: "Search all learning", exact: true })
      .fill(`absent${tag}`);
    await expect(
      page.getByRole("heading", { name: /^No matches for/ }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "A useful place to start",
        exact: true,
      }),
    ).toBeVisible();
    const contentResponse = await page.request.get(
      "/api/content/dsa-window-sum",
    );
    expect(contentResponse.status()).toBe(200);
    const content = await contentResponse.json();
    await page
      .getByRole("button", { name: "Search all learning", exact: true })
      .click();
    const palette = page.getByRole("dialog", {
      name: "Search Quavik",
      exact: true,
    });
    const query = palette.getByRole("combobox", {
      name: "Search Quavik",
      exact: true,
    });
    await query.fill(content.title);
    const first = palette.getByRole("option").first();
    await expect(first).toHaveAttribute("href", "/content/dsa-window-sum");
    await query.press("Enter");
    await expect(page).toHaveURL(/\/content\/dsa-window-sum$/);
    await expect(
      page.getByRole("dialog", { name: "Search Quavik", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: content.title, exact: true }),
    ).toBeVisible();
  } finally {
    await admin.dispose();
  }
});
