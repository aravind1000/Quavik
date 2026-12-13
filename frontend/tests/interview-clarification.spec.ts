import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { Interview } from "../src/interview";
import type { Clarification } from "../src/interview-conversation";
import { editorInput, expectCode } from "./helpers/editor-input";

type Session = Interview & {
  simulation?: { editVersion: number };
  clarificationUsage?: {
    replyQuestionCount: number;
    attemptQuestionCount: number;
  };
};
type Account = { api: APIRequestContext; id: string };
type Accounts = {
  owner: Account;
  other: Account;
  fixture: APIRequestContext;
  owned: Set<string>;
};
const isolated = () =>
  process.env.QUAVIK_INTERVIEW_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const test = base.extend<object, { accounts: Accounts }>({
  accounts: [
    async ({ playwright }, use) => {
      expect(
        isolated(),
        "Only explicit disposable interview QA may receive writes",
      ).toBe(true);
      const contexts: APIRequestContext[] = [],
        people: Account[] = [];
      try {
        for (const role of ["owner", "other"]) {
          const api = await playwright.request.newContext({
            baseURL: "http://127.0.0.1:8081",
          });
          contexts.push(api);
          expect(await (await api.get("/api/config")).json()).toMatchObject({
            name: "Quavik",
            development: true,
            aiAvailable: true,
            paymentAvailable: false,
          });
          const email = `clarification-${role}-${Date.now()}-${randomUUID().slice(0, 6)}@example.test`,
            password = "ClarificationQa!2026";
          const registration = await mutate(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic clarification ${role}`,
            timezone: "UTC",
          });
          expect(registration.status()).toBe(200);
          const token = (await registration.json())
            .developmentVerificationToken;
          expect(typeof token).toBe("string");
          expect((await mutate(api, "/auth/verify", { token })).status()).toBe(
            200,
          );
          expect(
            (await mutate(api, "/auth/login", { email, password })).status(),
          ).toBe(200);
          const me = await (await api.get("/api/auth/me")).json();
          expect(me.email).toBe(email);
          people.push({ api, id: me.id });
        }
        const fixture = await playwright.request.newContext({
          baseURL: "http://127.0.0.1:5141",
        });
        contexts.push(fixture);
        expect(await (await fixture.get("/qa/health")).json()).toMatchObject({
          qaOnly: true,
          realProvider: false,
          provider: "LOCAL_QUOTA_FAILURE",
        });
        await use({
          owner: people[0],
          other: people[1],
          fixture,
          owned: new Set(),
        });
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    },
    { scope: "worker" },
  ],
});
test.skip(
  true,
  "Historical legacy interview browser journeys are retired; current routes return a retirement notice. Gemini Studio remains covered by gemini-interview-studio.spec.ts.",
);
test.skip(
  !isolated(),
  "Requires QUAVIK_INTERVIEW_QA and exact disposable 4173/8081 origins",
);
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  launchOptions: {
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  },
});
const observations = new WeakMap<
  Page,
  { errors: string[]; denied: string[] }
>();
test.beforeEach(async ({ page, accounts }) => {
  const state = { errors: [] as string[], denied: [] as string[] };
  observations.set(page, state);
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.route("**/*", (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (["data:", "blob:"].includes(url.protocol)) return route.continue();
    if (url.origin !== "http://127.0.0.1:4173") {
      state.denied.push("Unexpected origin " + url.origin);
      return route.abort("blockedbyclient");
    }
    if (
      !url.pathname.startsWith("/api/") ||
      ["GET", "HEAD", "OPTIONS"].includes(request.method())
    )
      return route.continue();
    const id = /^\/api\/interviews\/sessions\/([^/]+)/.exec(url.pathname)?.[1];
    if (url.pathname === "/api/rewards/sync" || (id && accounts.owned.has(id)))
      return route.continue();
    state.denied.push(`${request.method()} ${url.pathname}`);
    return route.abort("blockedbyclient");
  });
  await page
    .context()
    .addCookies((await accounts.owner.api.storageState()).cookies);
  expect((await (await page.request.get("/api/auth/me")).json()).id).toBe(
    accounts.owner.id,
  );
  await page.addInitScript(() =>
    localStorage.setItem("learning-theme", "dark"),
  );
});
test.afterEach(async ({ page }) => {
  expect(observations.get(page)?.errors, "Unfiltered browser errors").toEqual(
    [],
  );
  expect(
    observations.get(page)?.denied,
    "No external AI requests or unrelated writes",
  ).toEqual([]);
});
async function mutate(
  api: APIRequestContext,
  path: string,
  body: unknown = {},
  method = "POST",
) {
  expect(isolated()).toBe(true);
  const csrf = await (await api.get("/api/auth/csrf")).json();
  return api.fetch(`/api${path}`, {
    method,
    data: body,
    headers: { [csrf.headerName]: csrf.token },
  });
}
async function detail(accounts: Accounts, id: string): Promise<Session> {
  const response = await accounts.owner.api.get(
    `/api/interviews/sessions/${id}`,
  );
  expect(response.status()).toBe(200);
  return response.json();
}
async function requests(accounts: Accounts) {
  const response = await accounts.fixture.get("/qa/health");
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ qaOnly: true, realProvider: false });
  expect(Number.isInteger(body.requests)).toBe(true);
  return body.requests as number;
}
async function create(accounts: Accounts, format: "SIMULATION" | "LEGACY") {
  const response = await mutate(accounts.owner.api, "/interviews/sessions", {
    title: `QA local quota ${format.toLowerCase()}`,
    format,
    mode: "AI",
    track: format === "SIMULATION" ? "MIXED" : "DESIGN",
    maxTurns: format === "SIMULATION" ? 6 : 2,
    aiConsent: true,
    cameraTelemetryConsent: false,
  });
  expect(response.status()).toBe(200);
  let value = (await response.json()) as Session;
  accounts.owned.add(value.id);
  if (format === "SIMULATION") {
    const start = await mutate(
      accounts.owner.api,
      `/interviews/sessions/${value.id}/rounds/1/start`,
      {
        expectedVersion: value.simulation!.editVersion,
        clientRequestId: randomUUID(),
        acknowledged: true,
        warmupAnswer:
          "This is a fictional local practice fixture. I explain invariants and test boundaries using only synthetic examples.",
      },
    );
    expect(start.status()).toBe(200);
    value = (await start.json()) as Session;
  }
  expect(value.currentQuestion).toBeTruthy();
  return value;
}
async function enter(page: Page, value: Session) {
  await page.goto(`/interview?legacy=1&session=${value.id}`);
  await expect(
    page.getByRole("heading", { name: value.title, exact: true }),
  ).toBeVisible();
}
function conversation(page: Page) {
  return page.getByRole("region", {
    name: "Interviewer follow-up conversation",
    exact: true,
  });
}
async function shot(page: Page, label: string) {
  await mkdir("test-results/interview-clarification", { recursive: true });
  await conversation(page).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `test-results/interview-clarification/${label}.png`,
    fullPage: false,
  });
}
async function ask(page: Page, id: string, message: string, expected = 503) {
  await conversation(page)
    .getByRole("textbox", { name: "Ask the interviewer", exact: true })
    .fill(message);
  const response = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `/api/interviews/sessions/${id}/clarifications` &&
      response.request().method() === "POST",
  );
  const button = conversation(page).getByRole("button", {
    name: "Ask clarification",
    exact: true,
  });
  await expect(button).toBeEnabled({ timeout: 15000 });
  await button.click();
  const result = await response;
  expect(result.status()).toBe(expected);
  return result;
}

test("real local quota failure is shown from its saved 503 body without GET, preserving drafts and explicit guided recovery", async ({
  page,
  accounts,
}) => {
  const session = await create(accounts, "SIMULATION"),
    before = await requests(accounts),
    q = session.currentQuestion!;
  await enter(page, session);
  const auto = conversation(page).getByRole("checkbox", {
    name: /Let the interviewer probe/,
  });
  await expect(auto).toBeChecked();
  const code =
    "// Fictional unsaved discussion draft\nclass CandidateNotes { long total(long a, long b) { return a + b; } }\n";
  await page.getByRole("tab", { name: "Java scratchpad", exact: true }).click();
  await (
    await editorInput(
      page.locator(".interview-answer-panel"),
      "Interview Java scratchpad",
    )
  ).fill(code);
  await page
    .getByRole("tab", { name: "Your explanation", exact: true })
    .click();
  const reasoning =
    "I would state the nonnegative-input invariant, trace a zero-budget boundary, and compare the optimized window with a small enumeration oracle.";
  await page
    .getByRole("textbox", { name: "Talk through your reasoning", exact: true })
    .fill(reasoning);
  let blockedReads = 0;
  const path = `/api/interviews/sessions/${session.id}`;
  await page.route("http://127.0.0.1:4173" + path, (route) => {
    if (route.request().method() === "GET") {
      blockedReads++;
      return route.abort("blockedbyclient");
    }
    return route.fallback();
  });
  const message =
    "May the input contain zero-cost entries, and should equal-length windows keep the first start position?";
  const failedResponse = await ask(page, session.id, message);
  const body = (await failedResponse.json()) as Session;
  const request = failedResponse.request().postDataJSON() as Record<
    string,
    unknown
  >;
  const failed = body.clarifications!.find(
    (row) => row.clientRequestId === request.clientRequestId,
  )!;
  expect(failed).toMatchObject({
    status: "PROVIDER_ERROR",
    failureCode: "PROVIDER_QUOTA",
    response: null,
    questionId: q.id,
  });
  await expect(
    conversation(page).getByText(
      /AI provider credits or usage limit reached\./,
    ),
  ).toBeVisible();
  await expect(
    conversation(page).getByRole("button", {
      name: "Continue with guided prompts",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    conversation(page).getByRole("button", {
      name: "Retry the same request",
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    conversation(page).getByRole("textbox", {
      name: "Ask the interviewer",
      exact: true,
    }),
  ).toHaveValue(message);
  await expect(
    page.getByRole("textbox", {
      name: "Talk through your reasoning",
      exact: true,
    }),
  ).toHaveValue(reasoning);
  await expect(auto).not.toBeChecked();
  expect(
    blockedReads,
    "Saved 503 detail is enough; no follow-up GET should be required",
  ).toBe(0);
  expect(await requests(accounts)).toBe(before + 1);
  await page.waitForTimeout(1200); // Observe absence of an immediate automatic provider retry.
  expect(await requests(accounts)).toBe(before + 1);
  const replay = await mutate(
    accounts.owner.api,
    `/interviews/sessions/${session.id}/clarifications`,
    request,
  );
  expect(replay.status()).toBe(503);
  expect(
    ((await replay.json()) as Session).clarifications!.filter(
      (row) => row.clientRequestId === request.clientRequestId,
    ),
  ).toHaveLength(1);
  expect(await requests(accounts)).toBe(before + 1);
  const saved = await detail(accounts, session.id);
  expect(saved.turnCount).toBe(0);
  expect(saved.currentQuestion!.id).toBe(q.id);
  expect(saved.clarificationUsage).toMatchObject({
    replyQuestionCount: 0,
    attemptQuestionCount: 1,
  });
  await shot(page, "quota-saved-detail-desktop");
  await page.setViewportSize({ width: 390, height: 1000 });
  await shot(page, "quota-saved-detail-mobile");
  await page.unroute("http://127.0.0.1:4173" + path);
  expect(
    (
      await mutate(
        accounts.other.api,
        `/interviews/sessions/${session.id}/clarifications/${failed.id}/guided`,
      )
    ).status(),
  ).toBe(404);
  const recoverResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `${path}/clarifications/${failed.id}/guided` &&
      response.request().method() === "POST",
  );
  await conversation(page)
    .getByRole("button", { name: "Continue with guided prompts", exact: true })
    .click();
  expect((await recoverResponse).status()).toBe(200);
  const recovered = await detail(accounts, session.id);
  expect(recovered.mode).toBe("GUIDED");
  expect(recovered.turnCount).toBe(0);
  expect(recovered.currentQuestion!.id).toBe(q.id);
  expect(recovered.clarifications).toHaveLength(1);
  expect(recovered.clarifications![0]).toMatchObject({
    id: failed.id,
    status: "REVIEWED",
    provenance: "GUIDED",
  });
  expect(recovered.clarifications![0].response?.question).toBeTruthy();
  expect(await requests(accounts)).toBe(before + 1);
  expect(
    (
      await mutate(
        accounts.owner.api,
        `/interviews/sessions/${session.id}/clarifications/${failed.id}/guided`,
      )
    ).status(),
  ).toBe(200);
  await page.getByRole("tab", { name: "Java scratchpad", exact: true }).click();
  await expectCode(
    await editorInput(
      page.locator(".interview-answer-panel"),
      "Interview Java scratchpad",
    ),
    code,
  );
  await page
    .getByRole("tab", { name: "Your explanation", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", {
      name: "Talk through your reasoning",
      exact: true,
    }),
  ).toHaveValue(reasoning);
  const save = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === `${path}/draft` &&
      response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  expect((await save).status()).toBe(200);
  await page.reload();
  await page
    .getByRole("tab", { name: "Your explanation", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", {
      name: "Talk through your reasoning",
      exact: true,
    }),
  ).toHaveValue(reasoning);
  await expect(
    conversation(page).getByText("Guided rubric prompts", { exact: true }),
  ).toBeVisible();
  await expect(
    conversation(page).getByRole("button", {
      name: "Continue with guided prompts",
      exact: true,
    }),
  ).toHaveCount(0);
  await shot(page, "quota-guided-recovery-mobile");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await shot(page, "quota-guided-recovery-desktop");
});

test("a failed clarification from an earlier question has no recovery action; the current guided question still works without a provider", async ({
  page,
  accounts,
}) => {
  const session = await create(accounts, "LEGACY"),
    q = session.currentQuestion!,
    before = await requests(accounts);
  const payload = {
    clientRequestId: randomUUID(),
    expectedQuestionId: q.id,
    expectedQuestionPosition: q.position,
    kind: "CLARIFY",
    message: "Must correctness hold across more than one application process?",
    answer:
      "I would identify the shared database invariant and contrast it with a JVM-local lock.",
    code: "// Synthetic discussion only",
  };
  const failed = await mutate(
    accounts.owner.api,
    `/interviews/sessions/${session.id}/clarifications`,
    payload,
  );
  expect(failed.status()).toBe(503);
  const row = ((await failed.json()) as Session)
    .clarifications![0] as Clarification;
  expect(row.failureCode).toBe("PROVIDER_QUOTA");
  const answer = await mutate(
    accounts.owner.api,
    `/interviews/sessions/${session.id}/answers`,
    {
      clientRequestId: randomUUID(),
      expectedQuestionId: q.id,
      expectedQuestionPosition: q.position,
      answer: payload.answer,
      code: payload.code,
    },
  );
  expect(answer.status()).toBe(503);
  const turn = ((await answer.json()) as Session).turns[0];
  expect(
    (
      await mutate(
        accounts.owner.api,
        `/interviews/sessions/${session.id}/answers/${turn.id}/self-review`,
      )
    ).status(),
  ).toBe(200);
  const advanced = await detail(accounts, session.id);
  expect(advanced.mode).toBe("GUIDED");
  expect(advanced.turnCount).toBe(1);
  expect(advanced.currentQuestion!.id).not.toBe(q.id);
  expect(
    (
      await mutate(
        accounts.owner.api,
        `/interviews/sessions/${session.id}/clarifications/${row.id}/guided`,
      )
    ).status(),
  ).toBe(409);
  await enter(page, advanced);
  await expect(
    conversation(page).getByRole("button", {
      name: "Continue with guided prompts",
      exact: true,
    }),
  ).toHaveCount(0);
  const response = await ask(
    page,
    session.id,
    "Which changed assumption should I address in this follow-up?",
    200,
  );
  const actualRequest = response.request().postDataJSON() as Record<
    string,
    unknown
  >;
  const guided = await detail(accounts, session.id);
  const current = guided.clarifications!.find(
    (item) => item.clientRequestId === actualRequest.clientRequestId,
  )!;
  expect(current).toMatchObject({
    status: "REVIEWED",
    provenance: "GUIDED",
    questionId: advanced.currentQuestion!.id,
  });
  expect(current.response?.question).toBeTruthy();
  expect(guided.turnCount).toBe(1);
  expect(guided.currentQuestion!.id).toBe(advanced.currentQuestion!.id);
  expect(
    (
      await mutate(
        accounts.owner.api,
        `/interviews/sessions/${session.id}/clarifications`,
        actualRequest,
      )
    ).status(),
  ).toBe(200);
  expect(
    (await detail(accounts, session.id)).clarifications!.filter(
      (item) => item.clientRequestId === actualRequest.clientRequestId,
    ),
  ).toHaveLength(1);
  expect(await requests(accounts)).toBe(before + 2);
  await shot(page, "old-failure-hidden-current-guided-reply");
});
