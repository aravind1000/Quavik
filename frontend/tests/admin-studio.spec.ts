import {
  test,
  expect,
  type Page,
  type APIRequestContext,
} from "@playwright/test";
import { readFile, unlink } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { editorInput } from "./helpers/editor-input";

test.skip(
  process.env.QUAVIK_ADMIN_QA !== "true",
  "Admin publishing tests require explicit opt-in and a disposable database.",
);
test.use({ actionTimeout: 15000 });
test.beforeEach(async ({ request }) => {
  expect((await (await request.get("/api/config")).json()).development).toBe(
    true,
  );
});
test.afterEach(async () => {
  await unlink(test.info().outputPath("trusted-authored-release.json")).catch(
    (error) => {
      if (error.code !== "ENOENT") throw error;
    },
  );
});

async function login(page: Page) {
  await page.goto("/admin/login");
  await page.getByLabel("Administrator email").fill("admin@quavik.local");
  await page.getByLabel("Administrator password").fill("AdminQuavik!2026");
  await page
    .getByRole("button", { name: "Open publishing studio", exact: true })
    .click();
  await expect(
    page.getByRole("complementary", { name: "Administration navigation" }),
  ).toBeVisible();
  await expect(page.locator("#workspace-navigation")).toHaveCount(0);
}
async function mutate(
  request: APIRequestContext,
  path: string,
  method: string,
  data: unknown,
) {
  const csrf = await (await request.get("/api/auth/csrf")).json();
  return request.fetch("/api" + path, {
    method,
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
}

const reference = String.raw`public class Solution {
  public static String solve(String input) {
    if (input.isBlank()) return "0";
    long sum = 0;
    for (String value : input.trim().split("\\s+")) sum += Long.parseLong(value);
    return Long.toString(sum);
  }
}`;
const cases = [
  { input: "", output: "0" },
  { input: "-4 -9", output: "-13" },
  { input: "1000000000 1000000000 1000000000", output: "3000000000" },
  { input: "1\t2\n3", output: "6" },
  { input: "0 0 0", output: "0" },
];

test("a new DSA question is authored through fields, genuinely compiled from a private release, and published with version safety", async ({
  page,
  request,
}) => {
  test.setTimeout(180000);
  const id = `dsa-studio-sum-${Date.now()}`;
  const title = `Original reserve total ${Date.now()}`;
  await login(page);
  await page.goto("/admin?section=content");
  await page.getByLabel("New content type").selectOption("DSA");
  await page.getByRole("button", { name: "New content", exact: true }).click();
  await page.getByLabel("Content title", { exact: true }).fill(title);
  await page.getByLabel("Stable content ID", { exact: true }).fill(id);
  await page.getByLabel("Topic", { exact: true }).fill("Arrays");
  await page
    .getByLabel("Short summary", { exact: true })
    .fill("Add signed reserve readings using a 64-bit total.");
  await page
    .getByLabel("Problem / incident statement", { exact: true })
    .fill(
      "Return the sum of whitespace-separated signed reserve readings. Empty input returns 0. At most 100000 values; each value has absolute value at most 1000000000. Return a decimal integer string. Input 5 -2 9 produces 12.",
    );
  const editor = page.locator(".studio-code-field").filter({
    has: page.getByRole("heading", {
      name: "Reviewed reference code",
      exact: true,
    }),
  });
  await (await editorInput(editor, "Reviewed reference code")).fill(reference);
  await page
    .getByLabel("Reviewed solution explanation", { exact: true })
    .fill(
      "Parse each signed reading once and accumulate into a long. The running sum equals the sum of all readings seen so far. O(n) time and O(1) auxiliary space.",
    );
  await page.getByRole("button", { name: "Add example", exact: true }).click();
  await page.getByLabel("Example 1 input", { exact: true }).fill("5 -2 9");
  await page.getByLabel("Example 1 output", { exact: true }).fill("12");
  await page
    .getByLabel("Example 1 explanation", { exact: true })
    .fill("5 - 2 + 9 is 12.");
  await page
    .locator("summary")
    .filter({ hasText: "Attributed learning resources" })
    .click();
  await page.getByRole("button", { name: "Add resource", exact: true }).click();
  await page
    .getByLabel("Resource 1 title", { exact: true })
    .fill("Related roadmap");
  await page.getByLabel("Resource 1 URL", { exact: true }).fill("/prep");
  for (const [index, value] of cases.entries()) {
    await page
      .getByRole("button", { name: "Add private evaluation case", exact: true })
      .click();
    await page
      .getByLabel(`Private case ${index + 1} input`, { exact: true })
      .fill(value.input);
    await page
      .getByLabel(`Private case ${index + 1} expected output`, { exact: true })
      .fill(value.output);
  }
  for (const [index, hint] of [
    "Visit every reading once.",
    "Keep a running total.",
    "Use long so three billion is representable.",
  ].entries()) {
    await page.getByRole("button", { name: "Add hint", exact: true }).click();
    await page.getByLabel(`Hints ${index + 1}`, { exact: true }).fill(hint);
  }
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Validate", exact: true }),
  ).toBeEnabled();
  expect((await request.get(`/api/content/${id}`)).status()).toBe(404);
  await page.getByRole("button", { name: "Validate", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Saved draft needs changes" }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export content release", exact: true })
    .click();
  const file = test.info().outputPath("trusted-authored-release.json");
  await (await download).saveAs(file);
  const release = JSON.parse(await readFile(file, "utf8"));
  const seed = JSON.parse(
    await readFile(
      new URL("../../content/catalogue.json", import.meta.url),
      "utf8",
    ),
  );
  // Native compilation is restricted to these reviewed repository fixtures and this literal test source.
  for (const item of release.catalogue.items.filter((value: { kind: string }) =>
    ["DSA", "SQL"].includes(value.kind),
  )) {
    const original = seed.items.find(
      (value: { id: string }) => value.id === item.id,
    );
    expect(item.referenceCode).toBe(original?.referenceCode ?? reference);
  }
  const output = execFileSync(
    process.execPath,
    [resolve("../content/validate.mjs"), "--release", file, "--content", id],
    { cwd: resolve(".."), timeout: 120000, encoding: "utf8" },
  );
  expect(output).toContain("PASS");
  await unlink(file);
  await test.info().attach("reference-compilation", {
    body: output,
    contentType: "text/plain",
  });
  await page.getByRole("checkbox", { name: /I ran the project/ }).check();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect
    .poll(async () => (await request.get(`/api/content/${id}`)).status())
    .toBe(200);
  const publicQuestion = await (await request.get(`/api/content/${id}`)).json();
  expect(publicQuestion.title).toBe(title);
  expect(publicQuestion).not.toHaveProperty("evaluationCases");
  expect(publicQuestion).not.toHaveProperty("referenceCode");
  const guestContext = await page.context().browser()!.newContext();
  const guest = await guestContext.newPage();
  await guest.goto(new URL(`/content/${id}`, page.url()).href);
  await guest
    .getByRole("link", { name: "Related roadmap", exact: true })
    .click();
  await expect(guest).toHaveURL(/\/prep$/);
  await guestContext.close();
  await page
    .getByLabel("Content title", { exact: true })
    .fill(title + " revised");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeEnabled();
  expect((await (await request.get(`/api/content/${id}`)).json()).title).toBe(
    title,
  );
  await page
    .getByRole("button", { name: "View version history", exact: true })
    .click();
  await page.screenshot({
    path: test.info().outputPath("dsa-authoring-and-history.png"),
    fullPage: true,
    animations: "disabled",
  });
});

test("campaign forms publish announcements, offers and future events into their learner placements", async ({
  page,
  request,
}) => {
  await login(page);
  const prefix = "Studio campaign " + Date.now();
  for (const [kind, placement] of [
    ["ANNOUNCEMENT", "BANNER"],
    ["OFFER", "PRICING"],
    ["EVENT", "HOME"],
  ]) {
    await page.goto("/admin?section=campaigns");
    await page
      .getByRole("button", { name: "New campaign", exact: true })
      .click();
    await page.getByLabel("Campaign type", { exact: true }).selectOption(kind);
    await page.getByLabel("Placement", { exact: true }).selectOption(placement);
    await page
      .getByLabel("Campaign title", { exact: true })
      .fill(prefix + kind);
    await page
      .getByLabel("Campaign summary", { exact: true })
      .fill("An original scheduled learning announcement.");
    await page
      .getByLabel("Campaign body (Markdown)", { exact: true })
      .fill(
        "## What to expect\nA fictional demonstration of the publishing workflow.",
      );
    await page
      .getByLabel("Call-to-action label", { exact: true })
      .fill("Explore learning");
    await page.getByLabel("Call-to-action URL", { exact: true }).fill("/prep");
    if (kind === "EVENT") {
      const future = new Date(Date.now() + 86400000);
      const date = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, "0")}-${String(future.getDate()).padStart(2, "0")}T12:00`;
      await page.getByLabel("Event time", { exact: true }).fill(date);
    }
    if (kind === "OFFER")
      await page
        .getByLabel("Offer label", { exact: true })
        .fill("A demonstration offer; checkout price is shown separately.");
    await page
      .getByRole("button", { name: "Save campaign draft", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Publish", exact: true }),
    ).toBeEnabled();
    expect(
      (
        await (
          await request.get("/api/campaigns?placement=" + placement)
        ).json()
      ).some((value: { title: string }) => value.title === prefix + kind),
    ).toBe(false);
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Published", exact: true }),
    ).toBeVisible();
    const target =
      kind === "OFFER"
        ? "/pricing"
        : kind === "EVENT"
          ? "/events"
          : "/dashboard";
    const guest = await page
      .context()
      .browser()!
      .newContext({ viewport: { width: 1440, height: 1000 } });
    const learner = await guest.newPage();
    await learner.goto(new URL(target, page.url()).href);
    await expect(
      learner.getByText(prefix + kind, { exact: true }),
    ).toBeVisible();
    await learner.screenshot({
      path: test.info().outputPath(`published-${kind.toLowerCase()}.png`),
      fullPage: true,
      animations: "disabled",
    });
    await guest.close();
  }
});

test("learner accounts cannot enter the publishing studio or retrieve private authoring exports", async ({
  page,
  request,
}) => {
  await page.goto("/admin/login");
  await page.getByLabel("Administrator email").fill("learner@quavik.local");
  await page.getByLabel("Administrator password").fill("LearnQuavik!2026");
  await page
    .getByRole("button", { name: "Open publishing studio", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("administrator account");
  const response = await mutate(request, "/auth/login", "POST", {
    email: "learner@quavik.local",
    password: "LearnQuavik!2026",
  });
  expect(response.ok()).toBe(true);
  for (const path of [
    "/admin/content",
    "/admin/content-export",
    "/admin/studio/site",
    "/admin/aptitude/questions",
  ])
    expect((await request.get("/api" + path)).status()).toBe(403);
});

test("incident scenario fields reach the private learner preview while the published incident stays unchanged", async ({
  page,
  request,
}) => {
  await login(page);
  await page.goto("/admin?section=content");
  await page.getByLabel("Search content").fill("The Last Seat");
  await page
    .locator(".studio-content-library button")
    .filter({
      has: page.getByRole("heading", { name: "The Last Seat", exact: true }),
    })
    .click();
  const stamp = Date.now();
  const fields = {
    "Fictional support ticket": `Studio ticket ${stamp}: two synthetic bookings reserved the same seat.`,
    "Application overview": `Studio overview ${stamp}: a fictional booking service backed by a transactional store.`,
    "Observed symptom": `Studio symptom ${stamp}: the invariant admits two confirmed reservations.`,
    "Intended baseline failure": `Studio reproduction ${stamp}: controlled concurrent requests expose duplicate reservation.`,
    "Reference guarantee / acceptance criteria": `Studio guarantee ${stamp}: at most one reservation may commit for the seat.`,
  };
  for (const [label, value] of Object.entries(fields))
    await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Publish", exact: true }),
  ).toBeEnabled();
  await page.getByRole("tab", { name: "Learner preview", exact: true }).click();
  for (const value of Object.values(fields))
    await expect(page.getByText(value, { exact: false })).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Fictional support ticket",
      exact: true,
    }),
  ).toHaveCount(1);
  const live = await (await request.get("/api/content/the-last-seat")).json();
  expect(live.version).toBe(1);
  expect(live.ticket).not.toBe(fields["Fictional support ticket"]);
  await page.goto("/labs/the-last-seat");
  for (const value of Object.values(fields))
    await expect(page.getByText(value, { exact: false })).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Fictional support ticket",
      exact: true,
    }),
  ).toHaveCount(1);
  await page.screenshot({
    path: test.info().outputPath("incident-scenario-private-preview.png"),
    fullPage: true,
    animations: "disabled",
  });
});
