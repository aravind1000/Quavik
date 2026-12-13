import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { editorInput } from "./helpers/editor-input";

test.skip(
  true,
  "Historical legacy interview browser journeys are retired; current routes return a retirement notice. Gemini Studio remains covered by gemini-interview-studio.spec.ts.",
);
test.skip(
  process.env.QUAVIK_INTERVIEW_QA !== "true" ||
    process.env.UI_BASE_URL !== "http://127.0.0.1:4173" ||
    process.env.QA_API_URL !== "http://127.0.0.1:8081",
  "Interview mutations require explicit opt-in to the disposable QA API and preview",
);

test.use({
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
    ],
  },
});
async function disclosure(page: Page, label: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const summary = page
    .locator("summary")
    .filter({ hasText: new RegExp(`^\\s*${escaped}(?:\\s|$)`) });
  await expect(summary).toHaveCount(1);
  const details = summary.locator("..");
  if ((await details.getAttribute("open")) === null) await summary.click();
  await expect(details).toHaveAttribute("open", "");
  return details;
}

test("legacy guided interview preserves draft/logout compatibility and real local camera provenance", async ({
  page,
}) => {
  const config = await page.request.get("/api/config");
  expect(config.status()).toBe(200);
  expect(
    (await config.json()).development,
    "Mutating browser tests require development data",
  ).toBe(true);
  const origin = new URL(config.url()).origin;
  const errors: string[] = [],
    external: string[] = [],
    bodies: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (
      new URL(request.url()).origin !== origin &&
      /^https?:/.test(request.url())
    )
      external.push(request.url());
    if (request.url().includes("/api/")) bodies.push(request.postData() ?? "");
  });
  const email = `interview-${Date.now()}@example.test`,
    password = "InterviewJourney!2026";
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Interview QA");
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
  async function login() {
    await page.goto("/login");
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/dashboard/);
  }
  await login();
  await page.goto("/interview?legacy=1");
  await expect(
    page.getByRole("heading", { name: "Interview Studio", exact: true }),
  ).toBeVisible();
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  const created = await page.request.post("/api/interviews/sessions", {
    headers: { [csrf.headerName]: csrf.token },
    data: {
      title: "Legacy backend conversation QA",
      format: "LEGACY",
      mode: "GUIDED",
      track: "BACKEND",
      maxTurns: 2,
      aiConsent: false,
      cameraTelemetryConsent: true,
    },
  });
  expect(created.status()).toBe(200);
  const legacy = await created.json();
  expect(legacy).toMatchObject({
    format: "LEGACY",
    mode: "GUIDED",
    maxTurns: 2,
  });
  await page.goto("/interview?legacy=1&session=" + legacy.id);
  await expect(page).toHaveURL(/session=/);
  const sessionUrl = page.url(),
    id = new URL(sessionUrl).searchParams.get("session")!;
  const explanation =
    "I would put both database writes in one service transaction and test rollback when the second write fails. External side effects need an outbox or a compensating action.";
  const code =
    "class Interview { /* A scratchpad, not an executed solution. */ }";
  await page
    .getByLabel("Talk through your reasoning", { exact: true })
    .fill(explanation);
  await page.getByRole("tab", { name: "Java scratchpad", exact: true }).click();
  await expect(
    page.locator(".interview-answer-panel .monaco-editor"),
  ).toBeVisible();
  await (
    await editorInput(
      page.locator(".interview-answer-panel"),
      "Interview Java scratchpad",
    )
  ).fill(code);
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(
    page.getByText("Draft saved to your account.", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Account options", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Account options", exact: true })
    .getByRole("button", { name: "Sign out", exact: true })
    .click();
  await page.evaluate(() => sessionStorage.clear());
  await login();
  await page.goto(sessionUrl);
  await expect(
    page.getByLabel("Talk through your reasoning", { exact: true }),
  ).toHaveValue(explanation);
  const saved = await (
    await page.request.get(`/api/interviews/sessions/${id}`)
  ).json();
  expect(saved.draft).toMatchObject({ answer: explanation, code });
  expect(saved.currentQuestion).not.toHaveProperty("modelAnswer");
  await disclosure(page, "Camera & coaching");
  await expect(
    page.getByRole("button", { name: "Enable camera", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: /Enable local face landmarks/ })
    .check();
  await page
    .getByRole("button", { name: "Enable camera", exact: true })
    .click();
  await expect(
    page.getByText(/Camera on · measurements stay on this device/),
  ).toBeVisible({ timeout: 50000 });
  // Chromium's deterministic fake camera contains no human face. Real WASM inference must say so.
  await expect(page.locator(".camera-stat-grid dd").first()).toHaveText(
    "0% of samples",
    { timeout: 15000 },
  );
  expect(
    (await (await page.request.get(`/api/interviews/sessions/${id}`)).json())
      .cameraSummary,
  ).toBeNull();
  await page
    .getByRole("button", { name: "Save aggregate summary", exact: true })
    .click();
  await expect(
    page.getByText("Aggregate camera summary saved.", { exact: true }),
  ).toBeVisible();
  const withCamera = await (
    await page.request.get(`/api/interviews/sessions/${id}`)
  ).json();
  expect(withCamera.cameraSummary.samples).toBeGreaterThan(0);
  expect(withCamera.cameraSummary.facePresentSamples).toBe(0);
  await page.screenshot({
    path: test.info().outputPath("interview-room-desktop.png"),
    animations: "disabled",
    fullPage: false,
  });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await disclosure(page, "Camera & coaching");
  await expect(
    page.getByText(/Camera is off while this interview is paused/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Submit for self-review", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await page
    .getByRole("button", { name: "Submit for self-review", exact: true })
    .click();
  await disclosure(page, "Session record");
  const turn = page.locator(".interview-turn").first();
  await turn.locator(":scope > summary").click();
  await expect(turn).toHaveAttribute("open", "");
  await expect(page.locator(".interview-feedback .eyebrow")).toHaveText(
    "Guided self-review; no automated assessment",
  );
  await expect(
    page.getByLabel("Talk through your reasoning", { exact: true }),
  ).toHaveValue("");
  await page
    .getByLabel("Talk through your reasoning", { exact: true })
    .fill(
      "I would clarify expected load, bound resource use, test failure paths deterministically and describe how the metrics reveal a regression.",
    );
  await page
    .getByRole("button", { name: "Submit for self-review", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Good practice. Now make it stick.",
      exact: true,
    }),
  ).toBeVisible();
  const result = await (
    await page.request.get(`/api/interviews/sessions/${id}`)
  ).json();
  expect(result.status).toBe("COMPLETED");
  expect(result.turnCount).toBe(2);
  expect(
    result.turns.every(
      (turn: { provenance: string; status: string }) =>
        turn.provenance === "GUIDED_SELF_REVIEW" && turn.status === "REVIEWED",
    ),
  ).toBe(true);
  expect(result.turns[0]).toMatchObject({ answer: explanation, code });
  await disclosure(page, "Camera & coaching");
  await page
    .getByRole("button", {
      name: "Remove saved counts & withdraw storage consent",
      exact: true,
    })
    .click();
  await expect(
    page.getByText(
      "Saved camera counts removed and storage consent withdrawn.",
      { exact: true },
    ),
  ).toBeVisible();
  const removed = await (
    await page.request.get(`/api/interviews/sessions/${id}`)
  ).json();
  expect(removed.cameraSummary).toBeNull();
  expect(removed.cameraTelemetryConsent).toBe(false);
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const downloaded = await downloadEvent;
  const exported = JSON.parse(
    await readFile((await downloaded.path())!, "utf8"),
  );
  expect(exported.turns[0].answer).toBe(explanation);
  expect(exported.cameraSummary).toBeNull();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: test.info().outputPath("interview-review-mobile.png"),
    animations: "disabled",
    fullPage: false,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  expect(bodies.join(" ")).not.toMatch(
    /data:image|faceLandmarks|blendshape|videoFrame|imageBitmap/i,
  );
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
  await disclosure(page, "Session options");
  await page
    .getByRole("button", { name: "Delete interview", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm delete", exact: true })
    .click();
  await expect(page).not.toHaveURL(/session=/);
  expect(
    (await page.request.get(`/api/interviews/sessions/${id}`)).status(),
  ).toBe(404);
});
