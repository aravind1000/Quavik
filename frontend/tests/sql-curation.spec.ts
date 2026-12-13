import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { editorInput, expectCode } from "./helpers/editor-input";
import { getLanguageStarter } from "../src/language-templates";
import type {
  DsaFolderDetail,
  DsaOverview,
  DsaProblemPage,
} from "../src/dsa-types";

type Accounts = {
  admin: APIRequestContext;
  learner: APIRequestContext;
  other: APIRequestContext;
};
const password = "SqlCuration!2026";
const test = base.extend<object, { accounts: Accounts }>({
  accounts: [
    async ({ playwright }, use) => {
      expect(process.env.QUAVIK_SQL_QA).toBe("true");
      expect(process.env.UI_BASE_URL).toBe("http://127.0.0.1:4173");
      expect(process.env.QA_API_URL).toBe("http://127.0.0.1:8081");
      const make = () =>
        playwright.request.newContext({ baseURL: "http://127.0.0.1:8081" });
      const admin = await make(),
        learner = await make(),
        other = await make();
      try {
        for (const api of [admin, learner, other]) {
          const response = await api.get("/api/config");
          expect(response.status()).toBe(200);
          expect((await response.json()).development).toBe(true);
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
          const email = `sql-${Date.now()}-${Math.random().toString(36).slice(2, 9)}@example.test`;
          const registered = await mutate(api, "/auth/register", "POST", {
            email,
            password,
            displayName: "Synthetic SQL learner",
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
  const response = await api.get("/api/auth/csrf");
  expect(response.status()).toBe(200);
  const csrf = await response.json();
  return api.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function authenticate(page: Page, api: APIRequestContext) {
  await page.context().clearCookies();
  await page.context().addCookies((await api.storageState()).cookies);
  await page.goto("/sql");
  const identity = await page.request.get("/api/auth/me");
  expect(identity.status()).toBe(200);
  expect((await identity.json()).id).toBe(
    (await (await api.get("/api/auth/me")).json()).id,
  );
}
async function capture(page: Page, name: string) {
  await mkdir("test-results/screenshots/sql-curation", { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `test-results/screenshots/sql-curation/${name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}
async function overview(
  api: APIRequestContext,
  subject: "sql" | "dsa" = "sql",
): Promise<DsaOverview> {
  const response = await api.get(`/api/${subject}/overview`);
  expect(response.status()).toBe(200);
  return response.json();
}
test.use({ actionTimeout: 15000, reducedMotion: "reduce" });

test("public SQL collections, filters and original workspace use real data and an unverified SQL starter", async ({
  page,
}) => {
  const writes: string[] = [],
    errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) => {
    if (["GET", "HEAD", "OPTIONS"].includes(route.request().method()))
      return route.continue();
    writes.push(
      route.request().method() + " " + new URL(route.request().url()).pathname,
    );
    return route.abort();
  });
  await page.goto("/practice/sql");
  await expect(
    page.getByRole("heading", { level: 1, name: "SQL Practice" }),
  ).toBeVisible();
  const data = await overview(page.request),
    dsa = await overview(page.request, "dsa");
  expect(data.counts.original).toBeGreaterThanOrEqual(8);
  expect(data.counts.verified).toBe(0);
  expect(data.product).toMatchObject({
    id: dsa.product.id,
    priceMinor: dsa.product.priceMinor,
    currency: dsa.product.currency,
  });
  const published = (await (
    await page.request.get("/api/sql/problems?size=25")
  ).json()) as DsaProblemPage;
  const selected = published.items.find(
    (item) => item.source === "ORIGINAL" && item.contentId,
  );
  expect(selected).toBeTruthy();
  const free = data.folders.find(
    (folder) => !folder.locked && folder.problemCount > 0,
  );
  expect(free).toBeTruthy();
  await page.goto(`/sql/folders/${free!.slug}`);
  await expect(
    page.getByRole("heading", { level: 2, name: free!.title }),
  ).toBeVisible();
  const details = (await (
    await page.request.get(`/api/sql/folders/${free!.slug}`)
  ).json()) as DsaFolderDetail;
  expect(details.sections.flatMap((section) => section.problems).length).toBe(
    free!.problemCount,
  );
  await page.goto("/sql");
  await page
    .getByRole("searchbox", { name: "Search SQL problems" })
    .fill(selected!.title);
  const row = page.locator(`[data-problem-id="${selected!.id}"]`);
  await expect(row).toBeVisible();
  await expect(row.getByRole("checkbox")).toBeDisabled();
  await page
    .getByRole("searchbox", { name: "Search SQL problems" })
    .fill("no-synthetic-sql-match-17083");
  await expect(page.locator("[data-problem-id]")).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search SQL problems" }).fill("");
  for (const [width, theme] of [
    [1440, "dark"],
    [390, "light"],
    [320, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await expect(
      page.getByRole("region", { name: "SQL problems" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await capture(page, `sql-catalogue-${width}-${theme}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const contentResponse = await page.request.get(
    `/api/content/${selected!.contentId}`,
  );
  expect(contentResponse.status()).toBe(200);
  const content = await contentResponse.json();
  expect(content.kind).toBe("SQL");
  await page.goto(`/content/${selected!.contentId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: content.title }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "The dataset", exact: true }),
  ).toBeVisible();
  const program = page.getByRole("region", { name: "Program IDE" }),
    workbench = program.locator(".code-workbench");
  await expect(
    workbench.locator('.code-editor[data-language="sql"]'),
  ).toBeVisible();
  await expectCode(await editorInput(workbench), getLanguageStarter("sql"));
  await expect(
    workbench.getByRole("button", { name: "Run code", exact: true }),
  ).toBeEnabled();
  await expect(
    workbench.getByRole("button", { name: /Run Samples/ }),
  ).toHaveCount(0);
  await workbench
    .getByRole("button", { name: "Run code", exact: true })
    .click();
  const result = workbench.locator(".local-result");
  await expect(result.locator(".local-result-title strong")).toHaveText(
    "FINISHED",
    { timeout: 30000 },
  );
  await expect(result).toContainText("Hello, world!");
  await expect(result).toContainText("LOCAL_UNVERIFIED");
  await capture(page, "sql-original-workspace");
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test.describe("isolated SQL administration and learning", () => {
  test.skip(
    process.env.QUAVIK_SQL_QA !== "true",
    "Writes require explicit disposable 4173/8081 SQL QA opt-in.",
  );

  test("SQL folder progress and bookmarks persist privately without changing DSA or creating verified evidence", async ({
    page,
    accounts,
  }) => {
    const before = await overview(accounts.learner),
      beforeDsa = await overview(accounts.learner, "dsa");
    const folder = before.folders.find(
      (item) => !item.locked && item.problemCount > 0,
    );
    expect(folder).toBeTruthy();
    const details = (await (
      await accounts.learner.get(`/api/sql/folders/${folder!.slug}`)
    ).json()) as DsaFolderDetail;
    const item = details.sections
      .flatMap((section) => section.problems)
      .find((row) => row.source === "ORIGINAL");
    expect(item).toBeTruthy();
    await authenticate(page, accounts.learner);
    await page.goto(`/sql/folders/${folder!.slug}`);
    const row = page.locator(`[data-problem-id="${item!.id}"]`);
    await row
      .getByRole("checkbox", { name: `Mark ${item!.title} self-completed` })
      .click();
    await expect
      .poll(
        async () =>
          (
            await (
              await accounts.learner.get(`/api/sql/problems/${item!.id}`)
            ).json()
          ).status,
      )
      .toBe("SELF_COMPLETED");
    await row
      .getByRole("button", { name: `Bookmark ${item!.title}`, exact: true })
      .click();
    await page.reload();
    await expect(row.getByRole("checkbox")).toBeChecked();
    await expect(
      row.getByRole("button", { name: `Remove bookmark for ${item!.title}` }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(async () => (await overview(accounts.learner)).counts.selfCompleted)
      .toBe(before.counts.selfCompleted + 1);
    const changed = await overview(accounts.learner);
    expect(changed.counts.verified).toBe(0);
    expect((await overview(accounts.learner, "dsa")).counts).toEqual(
      beforeDsa.counts,
    );
    expect(
      await (await accounts.other.get(`/api/sql/problems/${item!.id}`)).json(),
    ).toMatchObject({
      status: "NOT_STARTED",
      bookmarked: false,
      verified: false,
    });
    expect(
      (await accounts.learner.get(`/api/dsa/problems/${item!.id}`)).status(),
    ).toBe(404);
    expect(
      (
        await mutate(
          accounts.learner,
          `/sql/problems/${item!.id}/progress`,
          "POST",
          { status: "VERIFIED" },
        )
      ).status(),
    ).toBe(400);
    expect(
      (
        await mutate(
          accounts.other,
          `/sql/problems/${item!.id}/progress`,
          "POST",
          { status: "SELF_COMPLETED", accountId: "another-account" },
        )
      ).status(),
    ).toBe(400);
    expect(
      (await accounts.learner.get("/api/admin/sql/problems")).status(),
    ).toBe(403);
    const content = await (
      await accounts.learner.get(`/api/content/${item!.contentId}`)
    ).json();
    expect(content.progress.status).toBe("SELF_COMPLETED");
    await capture(page, "learner-sql-folder-progress");
  });

  test("administrator creates an ordered SQL collection, previews its draft, publishes and archives independently of DSA", async ({
    page,
    accounts,
  }) => {
    const originals = (
      (await (await accounts.admin.get("/api/admin/sql/problems")).json())
        .items as { id: string; title: string; source: string }[]
    )
      .filter((item) => item.source === "ORIGINAL")
      .slice(0, 2);
    expect(originals).toHaveLength(2);
    const suffix = Date.now().toString(),
      slug = "qa-sql-" + suffix,
      title = "QA SQL collection " + suffix;
    await authenticate(page, accounts.admin);
    await page.goto("/admin?section=sql&sqlTab=collections");
    await expect(
      page.getByRole("heading", { level: 1, name: "SQL Studio" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "New collection", exact: true })
      .click();
    const editor = page.getByRole("region", { name: "SQL collection editor" });
    await editor.getByLabel("Collection title", { exact: true }).fill(title);
    await editor.getByLabel("Collection ID", { exact: true }).fill(slug);
    await editor
      .getByLabel("Collection summary", { exact: true })
      .fill(
        "A synthetic QA collection with an explicitly ordered SQL practice path.",
      );
    await editor
      .getByRole("button", { name: "Add section", exact: true })
      .click();
    await editor
      .getByLabel("Section 1 title", { exact: true })
      .fill("SQL foundations");
    await editor
      .getByLabel("Section 1 ID", { exact: true })
      .fill("sql-foundations");
    for (const item of originals) {
      await editor
        .getByLabel("Add problem to section 1", { exact: true })
        .selectOption(item.id);
      await editor
        .getByRole("button", { name: "Add problem", exact: true })
        .click();
    }
    await editor
      .getByRole("button", {
        name: `Move ${originals[1].title} up`,
        exact: true,
      })
      .click();
    await editor
      .getByRole("button", { name: "Save collection draft", exact: true })
      .click();
    await expect(editor.locator(".dsa-edition")).toContainText("Saved edition");
    expect(
      (await accounts.learner.get(`/api/sql/folders/${slug}`)).status(),
    ).toBe(404);
    const draft = await (
      await accounts.admin.get(`/api/admin/sql/folders/${slug}`)
    ).json();
    expect(draft.publication).toBe("DRAFT");
    expect(draft.version).toBe(1);
    await expect(editor.locator(".dsa-edition")).toContainText(
      `v${draft.version}`,
    );
    expect(draft.sections[0].problemIds).toEqual([
      originals[1].id,
      originals[0].id,
    ]);
    await editor
      .getByRole("button", { name: "Preview collection", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("link", { name: "Open original" }),
    ).toHaveCount(2);
    await expect(
      dialog.getByRole("button", { name: "Close collection preview" }),
    ).toBeFocused();
    await capture(page, "admin-sql-collection-preview");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      editor.getByRole("button", { name: "Preview collection", exact: true }),
    ).toBeFocused();
    await editor
      .getByRole("button", { name: "Publish collection", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await accounts.learner.get(`/api/sql/folders/${slug}`)).status(),
      )
      .toBe(200);
    const live = (await (
      await accounts.learner.get(`/api/sql/folders/${slug}`)
    ).json()) as DsaFolderDetail;
    expect(live.sections[0].problems.map((item) => item.id)).toEqual([
      originals[1].id,
      originals[0].id,
    ]);
    expect(
      (await accounts.learner.get(`/api/dsa/folders/${slug}`)).status(),
    ).toBe(404);
    await capture(page, "admin-sql-collection-editor");
    await page.setViewportSize({ width: 390, height: 1000 });
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await capture(page, "admin-sql-collection-mobile");
    await editor
      .getByRole("button", { name: "Archive collection", exact: true })
      .click();
    await expect
      .poll(async () =>
        (await accounts.learner.get(`/api/sql/folders/${slug}`)).status(),
      )
      .toBe(404);
    expect(
      (await accounts.admin.get(`/api/admin/sql/folders/${slug}`)).status(),
    ).toBe(200);
  });

  test("SQL company collections enforce the shared pass while preserving configured prices and unavailable checkout", async ({
    page,
    accounts,
  }) => {
    const sql = await overview(accounts.learner),
      dsa = await overview(accounts.learner, "dsa");
    expect(sql.product).toEqual(dsa.product);
    expect(sql.product.id).toBe("company-pass");
    expect(sql.product.paymentAvailable).toBe(false);
    expect(sql.companyAccess).toBe(false);
    const folder = sql.folders.find((item) => item.access === "COMPANY_PASS");
    expect(folder).toBeTruthy();
    expect(folder!.locked).toBe(true);
    expect(folder!.completedCount).toBeNull();
    for (const path of [
      `/api/sql/folders/${folder!.slug}`,
      `/api/sql/problems?folder=${folder!.slug}`,
      `/api/sql/problems?company=${folder!.slug}`,
    ])
      expect((await accounts.learner.get(path)).status()).toBe(403);
    const previewResponse = await accounts.admin.get(
      `/api/admin/sql/folders/${folder!.slug}/preview`,
    );
    expect(previewResponse.status()).toBe(200);
    const preview = (await previewResponse.json()) as DsaFolderDetail;
    expect(
      preview.sections.flatMap((section) => section.problems).length,
    ).toBeGreaterThan(0);
    for (const problem of preview.sections.flatMap(
      (section) => section.problems,
    )) {
      expect(problem).not.toHaveProperty("solution");
      expect(problem).not.toHaveProperty("referenceCode");
      expect(problem).not.toHaveProperty("evaluationCases");
    }
    await authenticate(page, accounts.learner);
    await page.goto(`/sql/companies/${folder!.slug}`);
    await expect(
      page.getByRole("link", { name: "Explore Max company practice" }),
    ).toBeVisible();
    await expect(page.locator("[data-problem-id]")).toHaveCount(0);
    await capture(page, "sql-company-pass-locked");
    await page
      .getByRole("link", { name: "Explore Max company practice" })
      .click();
    const card = page.locator("#company-pass");
    await expect(card).toContainText(
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: sql.product.currency,
      }).format(sql.product.priceMinor / 100),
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
    expect(
      (await accounts.learner.get(`/api/sql/folders/${folder!.slug}`)).status(),
    ).toBe(403);
    expect((await overview(accounts.learner)).product).toEqual(sql.product);
    await capture(page, "sql-shared-pass-pricing");
  });
});
