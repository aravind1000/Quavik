import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";

const password = "DsaCuration!2026";
type Accounts = {
  admin: APIRequestContext;
  learner: APIRequestContext;
  other: APIRequestContext;
};
const test = base.extend<object, { accounts: Accounts }>({
  accounts: [
    async ({ playwright }, use) => {
      expect(process.env.QUAVIK_DSA_QA).toBe("true");
      expect(process.env.UI_BASE_URL).toBe("http://127.0.0.1:4173");
      expect(process.env.QA_API_URL).toBe("http://127.0.0.1:8081");
      const make = () =>
        playwright.request.newContext({ baseURL: "http://127.0.0.1:8081" });
      const admin = await make(),
        learner = await make(),
        other = await make();
      try {
        for (const api of [admin, learner, other]) {
          const config = await api.get("/api/config");
          expect(config.ok()).toBe(true);
          expect((await config.json()).development).toBe(true);
        }
        expect(
          (
            await mutate(admin, "/auth/login", "POST", {
              email: "admin@quavik.local",
              password: "AdminQuavik!2026",
            })
          ).status(),
        ).toBe(200);
        for (const api of [learner, other]) {
          const email = `dsa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
          const registered = await mutate(api, "/auth/register", "POST", {
            email,
            password,
            displayName: "Synthetic DSA learner",
            timezone: "Asia/Kolkata",
          });
          expect(registered.status()).toBe(200);
          const token = (await registered.json()).developmentVerificationToken;
          expect(typeof token).toBe("string");
          expect(
            (await mutate(api, "/auth/verify", "POST", { token })).status(),
          ).toBe(200);
          expect(
            (
              await mutate(api, "/auth/login", "POST", { email, password })
            ).status(),
          ).toBe(200);
        }
        await use({ admin, learner, other });
      } finally {
        await Promise.all([
          admin.dispose(),
          learner.dispose(),
          other.dispose(),
        ]);
      }
    },
    { scope: "worker" },
  ],
});
async function mutate(
  api: APIRequestContext,
  path: string,
  method: string,
  data?: unknown,
) {
  const csrfResponse = await api.get("/api/auth/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function authenticate(page: Page, api: APIRequestContext) {
  await page.context().addCookies((await api.storageState()).cookies);
  await page.goto("/dsa");
  expect((await page.request.get("/api/auth/me")).status()).toBe(200);
}
async function capture(page: Page, name: string) {
  await mkdir("test-results/screenshots/dsa-curation", { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `test-results/screenshots/dsa-curation/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}
test.use({ actionTimeout: 15000, reducedMotion: "reduce" });

test("public DSA discovery uses real filters, accessible compact layouts, and a protected company collection", async ({
  page,
}) => {
  const writes: string[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) => {
    if (["GET", "HEAD", "OPTIONS"].includes(route.request().method()))
      return route.continue();
    writes.push(route.request().method());
    return route.abort();
  });
  await page.goto("/practice/dsa");
  await expect(
    page.getByRole("heading", { level: 1, name: "DSA Practice" }),
  ).toBeVisible();
  const overview = await (await page.request.get("/api/dsa/overview")).json();
  expect(overview.counts.total).toBeGreaterThanOrEqual(20);
  expect(overview.counts.verified).toBe(0);
  await expect(
    page.getByRole("link", { name: "Java & backend", exact: true }),
  ).toHaveCount(0);
  const firstPage = await (
    await page.request.get("/api/dsa/problems?size=25")
  ).json();
  const selected = firstPage.items.find(
    (item: { source: string }) => item.source === "ORIGINAL",
  );
  await page
    .getByRole("searchbox", { name: "Search DSA problems" })
    .fill(selected.title);
  await expect(
    page.locator(`[data-problem-id="${selected.id}"]`),
  ).toBeVisible();
  await page
    .getByRole("searchbox", { name: "Search DSA problems" })
    .fill("no-synthetic-match-582091");
  await expect(page.locator("[data-problem-id]")).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search DSA problems" }).fill("");
  for (const [width, theme] of [
    [1440, "dark"],
    [390, "dark"],
    [390, "light"],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(
      (value) => (document.documentElement.dataset.theme = value),
      theme,
    );
    await expect(
      page.getByRole("region", { name: "DSA problems" }),
    ).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await capture(page, `dsa-${width}-${theme}`);
  }
  const paid = overview.folders.find(
    (folder: { locked: boolean }) => folder.locked,
  );
  expect(paid).toBeTruthy();
  expect(paid.completedCount).toBeNull();
  expect(
    (await page.request.get(`/api/dsa/folders/${paid.slug}`)).status(),
  ).toBe(403);
  expect(
    (await page.request.get(`/api/dsa/problems?folder=${paid.slug}`)).status(),
  ).toBe(403);
  expect(
    (await page.request.get(`/api/dsa/problems?company=${paid.slug}`)).status(),
  ).toBe(403);
  await page.goto(`/dsa/companies/${paid.slug}`);
  await expect(
    page.getByRole("link", { name: "Explore Max company practice" }),
  ).toBeVisible();
  await expect(page.locator("[data-problem-id]")).toHaveCount(0);
  await capture(page, "company-pass-locked-mobile");
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test.describe("isolated DSA administration and learning", () => {
  test.skip(
    process.env.QUAVIK_DSA_QA !== "true",
    "Writes require explicit disposable 4173/8081 QA opt-in.",
  );

  test("progress and bookmarks survive reopening while another learner and forged verification stay isolated", async ({
    page,
    accounts,
  }) => {
    const problems = await (
      await accounts.learner.get("/api/dsa/problems?size=25")
    ).json();
    const item = problems.items.find(
      (row: { id: string }) => row.id === "dsa-window-sum",
    );
    expect(item).toBeTruthy();
    await authenticate(page, accounts.learner);
    await page
      .getByRole("searchbox", { name: "Search DSA problems" })
      .fill(item.title);
    const row = page.locator(`[data-problem-id="${item.id}"]`);
    await row
      .getByRole("checkbox", { name: `Mark ${item.title} self-completed` })
      .click();
    await expect
      .poll(
        async () =>
          (
            await (
              await accounts.learner.get(`/api/dsa/problems/${item.id}`)
            ).json()
          ).status,
      )
      .toBe("SELF_COMPLETED");
    await row
      .getByRole("button", { name: `Bookmark ${item.title}`, exact: true })
      .click();
    await page.reload();
    await expect(row.getByRole("checkbox")).toBeChecked();
    await expect(
      row.getByRole("button", { name: `Remove bookmark for ${item.title}` }),
    ).toHaveAttribute("aria-pressed", "true");
    const other = await (
      await accounts.other.get(`/api/dsa/problems/${item.id}`)
    ).json();
    expect(other).toMatchObject({
      status: "NOT_STARTED",
      bookmarked: false,
      verified: false,
    });
    expect(
      (
        await mutate(
          accounts.learner,
          `/dsa/problems/${item.id}/progress`,
          "POST",
          { status: "VERIFIED" },
        )
      ).status(),
    ).toBe(400);
    expect(
      (
        await mutate(
          accounts.other,
          `/dsa/problems/${item.id}/progress`,
          "POST",
          { status: "SELF_COMPLETED", accountId: "another-account" },
        )
      ).status(),
    ).toBe(400);
    expect(
      (await accounts.learner.get("/api/admin/dsa/problems")).status(),
    ).toBe(403);
    const content = await (
      await accounts.learner.get(`/api/content/${item.contentId}`)
    ).json();
    expect(content.progress.status).toBe("SELF_COMPLETED");
    await capture(page, "learner-persisted-progress");
  });

  test("administrator previews and imports metadata, arranges a collection, publishes it, and archives it", async ({
    page,
    accounts,
  }) => {
    const suffix = Date.now().toString();
    const imported = await mutate(
      accounts.admin,
      "/admin/dsa/problems/import",
      "POST",
      {
        format: "JSON",
        dryRun: true,
        items: [
          {
            url: "https://leetcode.com/problems/two-sum/",
            title: "Two Sum external reference",
            topic: "Hashing",
            difficulty: "Easy",
            minutes: 20,
          },
        ],
      },
    );
    expect(imported.status()).toBe(200);
    const before = await (
      await accounts.admin.get("/api/admin/dsa/problems")
    ).json();
    const write = await mutate(
      accounts.admin,
      "/admin/dsa/problems/import",
      "POST",
      {
        format: "JSON",
        dryRun: false,
        items: [
          {
            url: "https://leetcode.com/problems/two-sum/",
            title: "Two Sum external reference",
            topic: "Hashing",
            difficulty: "Easy",
            minutes: 20,
          },
        ],
      },
    );
    expect(write.status()).toBe(200);
    const result = await write.json();
    const importedId = result.items[0].id;
    const record = await (
      await accounts.admin.get(`/api/admin/dsa/problems/${importedId}`)
    ).json();
    expect(record.source).toBe("LEETCODE");
    expect(record).not.toHaveProperty("body");
    expect(record).not.toHaveProperty("solution");
    expect(
      (
        await mutate(
          accounts.admin,
          `/admin/dsa/problems/${importedId}/publish`,
          "POST",
          { expectedVersion: record.version },
        )
      ).status(),
    ).toBe(200);
    const originals = before.items
      .filter((item: { source: string }) => item.source === "ORIGINAL")
      .slice(0, 2);
    const slug = "qa-interview-" + suffix,
      title = "QA interview collection " + suffix;
    const created = await mutate(accounts.admin, "/admin/dsa/folders", "POST", {
      slug,
      title,
      summary: "An original synthetic QA learning order.",
      company: null,
      access: "FREE",
      illustrative: false,
      sections: [
        {
          id: "foundations",
          title: "Foundations",
          problemIds: originals.map((item: { id: string }) => item.id),
        },
        {
          id: "external-reference",
          title: "External practice",
          problemIds: [importedId],
        },
      ],
    });
    expect(created.status()).toBe(200);
    expect(
      (await accounts.learner.get(`/api/dsa/folders/${slug}`)).status(),
    ).toBe(404);
    await authenticate(page, accounts.admin);
    await page.goto("/admin?section=dsa&dsaTab=collections");
    await page
      .getByRole("button")
      .filter({ has: page.getByText(title, { exact: true }) })
      .click();
    const editor = page.getByRole("region", { name: "DSA collection editor" });
    await editor
      .getByRole("button", {
        name: `Move ${originals[1].title} up`,
        exact: true,
      })
      .click();
    await editor
      .getByRole("button", { name: "Save collection draft", exact: true })
      .click();
    await expect(editor).toContainText("Collection saved as a draft");
    const saved = await (
      await accounts.admin.get(`/api/admin/dsa/folders/${slug}`)
    ).json();
    expect(saved.sections[0].problemIds).toEqual([
      originals[1].id,
      originals[0].id,
    ]);
    await editor
      .getByRole("button", { name: "Preview collection", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await capture(page, "admin-collection-preview");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await editor
      .getByRole("button", { name: "Publish collection", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await accounts.learner.get(`/api/dsa/folders/${slug}`)).status(),
      )
      .toBe(200);
    const publicVersion = await (
      await accounts.learner.get(`/api/dsa/folders/${slug}`)
    ).json();
    expect(
      publicVersion.sections[0].problems.map((item: { id: string }) => item.id),
    ).toEqual([originals[1].id, originals[0].id]);
    expect(publicVersion.sections[1].problems[0]).toMatchObject({
      source: "LEETCODE",
      url: "https://leetcode.com/problems/two-sum/",
    });
    await capture(page, "admin-collection-editor");
    await page.setViewportSize({ width: 390, height: 900 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await capture(page, "admin-collection-mobile");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await editor
      .getByRole("button", { name: "Archive collection", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await accounts.learner.get(`/api/dsa/folders/${slug}`)).status(),
      )
      .toBe(404);
    await page
      .getByRole("tab", { name: "Import sources", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Alfa problem catalogue",
        exact: true,
      }),
    ).toBeVisible();
    await page.getByLabel("Problem metadata", { exact: true }).fill(
      JSON.stringify([
        {
          url: "https://leetcode.com/problems/valid-parentheses/",
          title: "Delimiter balance reference",
          topic: "Stacks",
          difficulty: "Easy",
          minutes: 20,
        },
      ]),
    );
    let pendingImport = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/admin/dsa/problems/import" &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Preview import", exact: true })
      .click();
    expect((await (await pendingImport).json()).dryRun).toBe(true);
    pendingImport = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/admin/dsa/problems/import" &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Import metadata", exact: true })
      .click();
    expect((await (await pendingImport).json()).dryRun).toBe(false);
    await expect(
      page.getByRole("status").filter({ hasText: "Metadata import complete" }),
    ).toBeVisible();
    await capture(page, "admin-metadata-import");
    await page.setViewportSize({ width: 390, height: 900 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await capture(page, "admin-metadata-import-mobile");
  });

  test("company price changes reach learners while checkout unavailability and direct API gates stay honest", async ({
    page,
    accounts,
  }) => {
    await authenticate(page, accounts.admin);
    await page.goto("/admin?section=dsa&dsaTab=product");
    const incident = (await (await accounts.admin.get("/api/config")).json())
      .price;
    await page.getByLabel("One-time price", { exact: true }).fill("14.99");
    await page
      .getByLabel("Company pass currency", { exact: true })
      .selectOption("INR");
    await page
      .getByRole("button", { name: "Save company pass", exact: true })
      .click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Company pass pricing saved" }),
    ).toBeVisible();
    const overview = await (
      await accounts.learner.get("/api/dsa/overview")
    ).json();
    expect(overview.product).toMatchObject({
      priceMinor: 1499,
      currency: "INR",
      paymentAvailable: false,
    });
    expect((await (await accounts.admin.get("/api/config")).json()).price).toBe(
      incident,
    );
    await capture(page, "admin-company-pricing");
    await page.context().clearCookies();
    await authenticate(page, accounts.learner);
    await page.goto("/pricing?checkout=returned#company-pass");
    const card = page.locator("#company-pass");
    await expect(card).toContainText(
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "INR",
      }).format(14.99),
    );
    expect(
      (
        await mutate(accounts.learner, "/billing/checkout", "POST", {
          productId: "company-pass",
          clientRequestId: crypto.randomUUID(),
        })
      ).status(),
    ).toBe(503);
    const entitlements = await (
      await accounts.learner.get("/api/billing/entitlements")
    ).json();
    expect(
      entitlements.some(
        (item: { productId: string; active: boolean }) =>
          item.productId === "company-pass" && item.active,
      ),
    ).toBe(false);
    const folder = overview.folders.find(
      (item: { access: string }) => item.access === "COMPANY_PASS",
    );
    expect(
      (await accounts.learner.get(`/api/dsa/folders/${folder.slug}`)).status(),
    ).toBe(403);
    await capture(page, "company-pass-pricing");
  });
});
