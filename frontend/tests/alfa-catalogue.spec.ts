import { expect, test, type APIRequestContext } from "@playwright/test";
import { mkdir } from "node:fs/promises";

test.describe("isolated Alfa metadata synchronization", () => {
  test.skip(
    process.env.QUAVIK_ALFA_QA !== "true",
    "Requires the explicit loopback QA source and disposable database.",
  );
  test("admin sync stages every page, imports cross-page DSA selections and SQL drafts, then explicitly publishes", async ({
    page,
    playwright,
  }) => {
    expect(process.env.UI_BASE_URL).toBe("http://127.0.0.1:4173");
    expect(process.env.QA_API_URL).toBe("http://127.0.0.1:8081");
    const admin = await playwright.request.newContext({
      baseURL: process.env.QA_API_URL,
    });
    async function write(api: APIRequestContext, path: string, data: unknown) {
      const csrf = await (await api.get("/api/auth/csrf")).json();
      return api.post("/api" + path, {
        data,
        headers: { [csrf.headerName]: csrf.token },
      });
    }
    try {
      expect((await (await admin.get("/api/config")).json()).development).toBe(
        true,
      );
      expect(
        (
          await write(admin, "/auth/login", {
            email: "admin@quavik.local",
            password: "AdminQuavik!2026",
          })
        ).status(),
      ).toBe(200);
      const status = await (
        await admin.get("/api/admin/problem-sources/alfa/status")
      ).json();
      expect(status.baseUrl).toBe("http://127.0.0.1:5139");
      expect(status.run).toBeNull();
      expect(
        (
          await page.request.get(
            "/api/admin/problem-sources/alfa/problems?subject=SQL",
          )
        ).status(),
      ).toBe(401);
      await page.context().addCookies((await admin.storageState()).cookies);
      await page.goto("/admin?section=dsa&dsaTab=sources");
      await page
        .getByRole("button", { name: "Sync Alfa catalogue", exact: true })
        .click();
      await expect
        .poll(
          async () =>
            (
              await (
                await admin.get("/api/admin/problem-sources/alfa/status")
              ).json()
            ).run?.state,
          { timeout: 30000 },
        )
        .toBe("COMPLETE");
      await page
        .getByRole("button", { name: "Refresh sync status", exact: true })
        .click();
      await expect(
        page.getByRole("heading", {
          name: "31 records fetched of 31",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Staged Alfa problems" }),
      ).toBeVisible();
      const staged = await (
        await admin.get(
          "/api/admin/problem-sources/alfa/problems?subject=DSA&size=100",
        )
      ).json();
      expect(staged.total).toBe(28);
      expect(
        (await (await admin.get("/api/dsa/problems?q=Synthetic%20DSA")).json())
          .total,
      ).toBe(0);
      await page
        .getByRole("checkbox", {
          name: "Select staged Synthetic DSA source fixture 01",
          exact: true,
        })
        .check();
      await page
        .getByRole("button", { name: "Next staged page", exact: true })
        .click();
      await page
        .getByRole("checkbox", {
          name: "Select staged Synthetic DSA source fixture 28",
          exact: true,
        })
        .check();
      await expect(
        page.getByRole("button", {
          name: "Import selected as drafts",
          exact: true,
        }),
      ).toBeEnabled();
      const imported = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/admin/problem-sources/alfa/import") &&
          r.request().method() === "POST",
      );
      await page
        .getByRole("button", { name: "Import selected as drafts", exact: true })
        .click();
      expect(await (await imported).json()).toMatchObject({
        created: 2,
        updated: 0,
      });
      expect(
        (
          await page.request.get("/api/dsa/problems/leetcode-qa-alfa-dsa-01")
        ).status(),
      ).toBe(404);
      const draft = await (
        await admin.get("/api/admin/dsa/problems/leetcode-qa-alfa-dsa-01")
      ).json();
      expect(draft).toMatchObject({
        publication: "DRAFT",
        source: "LEETCODE",
        externalPremium: true,
      });
      expect(
        (
          await write(
            admin,
            "/admin/dsa/problems/leetcode-qa-alfa-dsa-01/publish",
            { expectedVersion: draft.version },
          )
        ).status(),
      ).toBe(200);
      const published = await (
        await page.request.get("/api/dsa/problems/leetcode-qa-alfa-dsa-01")
      ).json();
      expect(published.url).toBe(
        "https://leetcode.com/problems/qa-alfa-dsa-01/",
      );
      expect(published.externalPremium).toBe(true);
      await page.goto("/admin?section=sql&sqlTab=sources");
      await expect(
        page.getByRole("heading", {
          name: "Browse staged SQL problems",
          exact: true,
        }),
      ).toBeVisible();
      await page
        .getByRole("checkbox", {
          name: "Select staged Synthetic SQL source fixture 1",
          exact: true,
        })
        .check();
      const sqlImport = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/admin/problem-sources/alfa/import") &&
          r.request().method() === "POST",
      );
      await page
        .getByRole("button", { name: "Import selected as drafts", exact: true })
        .click();
      expect(await (await sqlImport).json()).toMatchObject({ created: 1 });
      expect(
        (
          await (
            await admin.get("/api/admin/sql/problems/leetcode-qa-alfa-sql-1")
          ).json()
        ).publication,
      ).toBe("DRAFT");
      expect(
        (
          await page.request.get("/api/sql/problems/leetcode-qa-alfa-sql-1")
        ).status(),
      ).toBe(404);
      expect(
        (
          await admin.get("/api/admin/dsa/problems/leetcode-qa-alfa-sql-1")
        ).status(),
      ).toBe(404);
      await mkdir("test-results/screenshots/sql-alfa", { recursive: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: "test-results/screenshots/sql-alfa/alfa-admin-desktop.png",
        fullPage: true,
        animations: "disabled",
      });
      await page.setViewportSize({ width: 390, height: 900 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        )
        .toBeLessThanOrEqual(1);
      await page.screenshot({
        path: "test-results/screenshots/sql-alfa/alfa-admin-mobile.png",
        fullPage: true,
        animations: "disabled",
      });
      await page.goto("/dsa?q=Synthetic%20DSA%20source%20fixture%2001");
      await expect(
        page.locator('[data-problem-id="leetcode-qa-alfa-dsa-01"]'),
      ).toContainText("LeetCode Premium");
    } finally {
      await admin.dispose();
    }
  });
});
