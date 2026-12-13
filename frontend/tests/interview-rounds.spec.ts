import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import type { Interview } from "../src/interview";
import type {
  InterviewRound,
  InterviewSimulation,
} from "../src/interview-rounds-model";
import type { StudioWorkspace } from "../src/interview-workspace";
import { editorInput } from "./helpers/editor-input";

type Session = Interview & {
  simulation: InterviewSimulation;
  workspace: StudioWorkspace;
};
type Account = { api: APIRequestContext; id: string };
type Accounts = { owner: Account; other: Account; owned: Set<string> };
const isolatedQa = () =>
  process.env.QUAVIK_INTERVIEW_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const directory = "test-results/interview-rounds";
const test = base.extend<object, { accounts: Accounts }>({
  accounts: [
    async ({ playwright }, use) => {
      expect(
        isolatedQa(),
        "Only exact disposable QA may receive interview mutations",
      ).toBe(true);
      const contexts: APIRequestContext[] = [],
        owners: Account[] = [];
      const ui = await playwright.request.newContext({
        baseURL: "http://127.0.0.1:4173",
      });
      contexts.push(ui);
      try {
        for (const label of ["owner", "other"]) {
          const api = await playwright.request.newContext({
            baseURL: "http://127.0.0.1:8081",
          });
          contexts.push(api);
          for (const context of [api, ui]) {
            const response = await context.get("/api/config");
            expect(response.status()).toBe(200);
            expect(await response.json()).toMatchObject({
              name: "Quavik",
              development: true,
            });
          }
          const email = `rounds-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`,
            password = "RoundWorkflow!2026";
          const registration = await mutate(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic rounds ${label}`,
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
          const identity = await api.get("/api/auth/me");
          expect(identity.status()).toBe(200);
          owners.push({ api, id: (await identity.json()).id });
        }
        await use({ owner: owners[0], other: owners[1], owned: new Set() });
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
  !isolatedQa(),
  "Requires QUAVIK_INTERVIEW_QA and exact disposable 4173/8081 URLs",
);
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
  launchOptions: {
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  },
});
const observed = new WeakMap<
  Page,
  { errors: string[]; writes: string[]; external: string[] }
>();
test.beforeEach(async ({ page, request, accounts }) => {
  const config = await request.get("/api/config");
  expect(config.status()).toBe(200);
  expect(await config.json()).toMatchObject({
    name: "Quavik",
    development: true,
  });
  const state = {
    errors: [] as string[],
    writes: [] as string[],
    external: [] as string[],
  };
  observed.set(page, state);
  page.on("pageerror", (error) => state.errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      /^https?:$/.test(url.protocol) &&
      url.origin !== "http://127.0.0.1:4173"
    )
      state.external.push(url.origin + url.pathname);
  });
  await page.route("**/api/**", (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
      return route.continue();
    const id = url.pathname.match(/^\/api\/interviews\/sessions\/([^/]+)/)?.[1];
    if (
      isolatedQa() &&
      url.origin === "http://127.0.0.1:4173" &&
      (url.pathname === "/api/interviews/sessions" ||
        (id && accounts.owned.has(id)))
    )
      return route.continue();
    state.writes.push(`${request.method()} ${url.pathname}`);
    return route.abort("blockedbyclient");
  });
  await page
    .context()
    .addCookies((await accounts.owner.api.storageState()).cookies);
  expect((await (await page.request.get("/api/auth/me")).json()).id).toBe(
    accounts.owner.id,
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem("learning-theme"))
      localStorage.setItem("learning-theme", "light");
  });
});
test.afterEach(async ({ page }) => {
  expect(
    observed.get(page)?.writes,
    "No writes beyond owned synthetic simulation sessions",
  ).toEqual([]);
  expect(observed.get(page)?.errors, "Unfiltered application errors").toEqual(
    [],
  );
  expect(
    observed.get(page)?.external,
    "No external interviewer, model or code execution traffic",
  ).toEqual([]);
});
async function mutate(
  api: APIRequestContext,
  path: string,
  data: unknown,
  method = "POST",
) {
  expect(isolatedQa()).toBe(true);
  const response = await api.get("/api/auth/csrf");
  expect(response.status()).toBe(200);
  const csrf = await response.json();
  return api.fetch("/api" + path, {
    method,
    data,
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
async function create(accounts: Accounts, title: string): Promise<Session> {
  const response = await mutate(accounts.owner.api, "/interviews/sessions", {
    title,
    format: "SIMULATION",
    mode: "GUIDED",
    track: "MIXED",
    maxTurns: 6,
    aiConsent: false,
    cameraTelemetryConsent: false,
  });
  expect(response.status()).toBe(200);
  const value = (await response.json()) as Session;
  accounts.owned.add(value.id);
  return value;
}
async function write(
  page: Page,
  action: () => Promise<unknown>,
  path: string,
): Promise<Response> {
  const pending = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api" + path &&
      response.request().method() === "POST",
  );
  await action();
  const response = await pending;
  expect(response.status()).toBe(200);
  return response;
}
const briefing = (page: Page) =>
  page.getByRole("region", {
    name: "Round briefing and evaluation",
    exact: true,
  });
function current(value: Session): InterviewRound {
  const round = value.simulation.rounds.find(
    (item) => item.number === value.simulation.currentRound,
  );
  expect(round).toBeTruthy();
  return round!;
}
async function persona(page: Page, round: InterviewRound) {
  const avatar = page.getByRole("region", {
    name: "Speaking interviewer",
    exact: true,
  });
  await expect(avatar).toHaveAttribute("data-persona", round.personaId);
  await expect(
    avatar.getByRole("heading", { name: round.name, exact: true }),
  ).toBeVisible();
  await avatar.scrollIntoViewIfNeeded();
  const canvas = avatar.locator('canvas[data-renderer="webgl2"]');
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await expect(canvas).toHaveAttribute("data-persona", round.personaId);
  await expect(canvas).toHaveAttribute("data-framing", "head-and-chest");
  expect(
    await canvas.evaluate((node) => {
      const gl = (node as HTMLCanvasElement).getContext("webgl2");
      return Boolean(
        gl && gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0,
      );
    }),
  ).toBe(true);
  await expect(avatar).toHaveCount(1);
  const scene = await avatar.locator(".ia-scene").boundingBox();
  expect(scene).not.toBeNull();
  expect(scene!.height).toBeGreaterThan(0);
  expect(scene!.height).toBeLessThanOrEqual(200);
}
async function disclosure(scope: Page | Locator, label: string) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const summary = scope
    .locator("summary")
    .filter({ hasText: new RegExp(`^\\s*${escaped}(?:\\s|$)`) });
  await expect(summary).toHaveCount(1);
  const details = summary.locator("..");
  if ((await details.getAttribute("open")) === null) await summary.click();
  await expect(details).toHaveAttribute("open", "");
  return details;
}
async function shots(page: Page, label: string, region: Locator) {
  await mkdir(directory, { recursive: true });
  for (const [width, theme] of [
    [1920, "light"],
    [390, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: 1080 });
    if ((await page.locator("html").getAttribute("data-theme")) !== theme) {
      const headerTheme = page.locator(".lr-header-theme");
      if (await headerTheme.isVisible()) await headerTheme.click();
      else {
        const opener = page.getByRole("button", {
          name: "Open navigation",
          exact: true,
        });
        if (await opener.isVisible()) await opener.click();
        const trigger = page.getByRole("button", {
          name: "Account options",
          exact: true,
        });
        if ((await trigger.getAttribute("aria-expanded")) !== "true")
          await trigger.click();
        const account = page.getByRole("region", {
          name: "Account options",
          exact: true,
        });
        const control = account.getByRole("switch", {
          name: "Dark theme",
          exact: true,
        });
        await expect(control).toBeVisible();
        await control.click();
        await expect(control).toHaveAttribute(
          "aria-checked",
          String(theme === "dark"),
        );
        await page.keyboard.press("Escape");
        await expect(account).toBeHidden();
        const drawer = page.getByRole("dialog", {
          name: "Workspace navigation",
          exact: true,
        });
        if (await drawer.isVisible()) {
          await page.keyboard.press("Escape");
          await expect(drawer).toBeHidden();
        }
      }
    }
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const rail = page.getByRole("complementary", {
      name: "Interview call controls",
      exact: true,
    });
    await expect(
      page.getByRole("region", { name: "Speaking interviewer", exact: true }),
    ).toHaveCount(1);
    const scene = await rail.locator(".ia-scene").boundingBox();
    expect(scene).not.toBeNull();
    expect(scene!.height).toBeLessThanOrEqual(200);
    if (width < 700) {
      const callBox = await rail.boundingBox(),
        stageBox = await region.boundingBox();
      expect(callBox).not.toBeNull();
      expect(stageBox).not.toBeNull();
      expect(callBox!.y + callBox!.height).toBeLessThanOrEqual(stageBox!.y + 1);
    } else
      expect(
        await rail.evaluate((node) => getComputedStyle(node).position),
      ).toBe("sticky");
    await region.scrollIntoViewIfNeeded();
    if (width < 700) await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `${directory}/${label}-${width}-${theme}.png`,
      fullPage: false,
      animations: "disabled",
    });
  }
}
async function startRound(page: Page, accounts: Accounts, value: Session) {
  const round = current(value),
    stage = briefing(page);
  await expect(
    stage.getByRole("heading", { name: "Meet " + round.name, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", {
      name: "Talk through your reasoning",
      exact: true,
    }),
  ).toHaveCount(0);
  await stage
    .getByRole("textbox")
    .fill(
      "Fictional practice: I build small backend components, explain explicit invariants and use deterministic tests to check failure boundaries.",
    );
  await write(
    page,
    () =>
      stage
        .getByRole("button", {
          name: `Start round ${round.number}`,
          exact: true,
        })
        .click(),
    `/interviews/sessions/${value.id}/rounds/${round.number}/start`,
  );
  const result = await detail(accounts, value.id);
  expect(result.simulation.phase).toBe("ACTIVE");
  expect(result.currentQuestion).toBeTruthy();
  return result;
}
const batchSource = `import java.util.*;
public class Main {
  public static long[] longestBatch(int[] costs,long budget) {
    int left=0,start=-1,length=0; long sum=0,total=0;
    for(int right=0;right<costs.length;right++) {
      sum+=costs[right]; while(left<=right&&sum>budget)sum-=costs[left++];
      if(right-left+1>length){start=left;length=right-left+1;total=sum;}
    }
    return new long[]{start,length,total};
  }
  public static void main(String[] args) {
    Scanner in=new Scanner(System.in);int n=in.nextInt();long budget=in.nextLong();
    int[] costs=new int[n];for(int i=0;i<n;i++)costs[i]=in.nextInt();
    long[] result=longestBatch(costs,budget);System.out.println(result[0]+" "+result[1]+" "+result[2]);
  }
}`;
const retrySource = `import java.util.*;
public class Main {
  public static String run(String outcomes,int maxAttempts) {
    for(int calls=1;calls<=maxAttempts;calls++) {
      char outcome=outcomes.charAt(Math.min(calls-1,outcomes.length()-1));
      if(outcome=='S')return "SUCCEEDED "+calls;
      if(outcome=='P')return "FAILED_PERMANENT "+calls;
    }
    return "FAILED_TRANSIENT "+maxAttempts;
  }
  public static void main(String[] args){Scanner in=new Scanner(System.in);int limit=in.nextInt();System.out.println(run(in.next(),limit));}
}`;
async function submit(
  page: Page,
  accounts: Accounts,
  value: Session,
  answer: string,
  code?: string,
) {
  const question = value.currentQuestion!;
  expect(question.task).not.toHaveProperty("referenceCode");
  if (code !== undefined) {
    await page
      .getByRole("tab", { name: "Java scratchpad", exact: true })
      .click();
    await (
      await editorInput(
        page.locator(".interview-answer-panel"),
        "Interview Java scratchpad",
      )
    ).fill(code);
  }
  await page
    .getByRole("tab", { name: "Your explanation", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Talk through your reasoning", exact: true })
    .fill(answer);
  await write(
    page,
    () =>
      page
        .getByRole("button", { name: "Submit task for review", exact: true })
        .click(),
    `/interviews/sessions/${value.id}/answers`,
  );
  const result = await detail(accounts, value.id);
  expect(result.turnCount).toBe(value.turnCount + 1);
  expect(result.turns.at(-1)!.provenance).toBe("GUIDED_SELF_REVIEW");
  return result;
}
async function diagram(
  page: Page,
  accounts: Accounts,
  value: Session,
  notes: string,
  gesture: boolean,
) {
  await page.getByRole("tab", { name: "Whiteboard", exact: true }).click();
  const room = page.getByRole("region", {
    name: "Interview whiteboard and codebase",
    exact: true,
  });
  await room.getByRole("button", { name: "Rectangle", exact: true }).click();
  const canvas = room.getByRole("img", {
    name: "Interview diagram canvas",
    exact: true,
  });
  if (gesture) {
    await canvas.scrollIntoViewIfNeeded();
    await expect(canvas).toBeInViewport({ ratio: 0.9 });
    const box = (await canvas.boundingBox())!;
    const start = { x: box.x + box.width * 0.1, y: box.y + box.height * 0.1 },
      end = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.35 };
    for (const point of [start, end])
      expect(
        await canvas.evaluate((node, p) => {
          const hit = document.elementFromPoint(p.x, p.y);
          return hit === node || (hit !== null && node.contains(hit));
        }, point),
      ).toBe(true);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 6 });
    await page.mouse.up();
    await expect(canvas.locator("g[data-object-id] rect")).toHaveCount(1);
  } else {
    page.once("dialog", (dialog) => dialog.accept());
    await room
      .getByRole("button", { name: "Clear diagram", exact: true })
      .click();
    await room.getByText("Keyboard drawing controls", { exact: true }).click();
    await room
      .getByRole("button", { name: "Add rectangle", exact: true })
      .click();
    await room.getByLabel("Object x", { exact: true }).fill("500");
    await room
      .getByRole("button", { name: "Add rectangle", exact: true })
      .click();
    await room.getByRole("button", { name: "Arrow", exact: true }).click();
    await room.getByLabel("Object x", { exact: true }).fill("320");
    await room.getByLabel("Object y", { exact: true }).fill("140");
    await room.getByLabel("Arrow end x", { exact: true }).fill("500");
    await room.getByLabel("Arrow end y", { exact: true }).fill("140");
    await room.getByRole("button", { name: "Add arrow", exact: true }).click();
    await room.getByRole("button", { name: "Text", exact: true }).click();
    await room.getByLabel("Object x", { exact: true }).fill("100");
    await room.getByLabel("Object y", { exact: true }).fill("130");
    await room
      .getByRole("textbox", { name: "Text label", exact: true })
      .fill("API");
    await room.getByRole("button", { name: "Add text", exact: true }).click();
    await room.getByLabel("Object x", { exact: true }).fill("520");
    await room
      .getByRole("textbox", { name: "Text label", exact: true })
      .fill("Tenant jobs DB");
    await room.getByRole("button", { name: "Add text", exact: true }).click();
  }
  await room
    .getByRole("textbox", { name: "Diagram notes", exact: true })
    .fill(notes);
  const pending = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
        `/api/interviews/sessions/${value.id}/workspace` &&
      response.request().method() === "PUT",
  );
  await room
    .getByRole("button", { name: "Save workspace", exact: true })
    .click();
  expect((await pending).status()).toBe(200);
  await expect(
    room.getByText("Whiteboard and files saved to your account.", {
      exact: true,
    }),
  ).toBeVisible();
  const saved = await detail(accounts, value.id);
  expect(saved.workspace.whiteboard.notes).toBe(notes);
  expect(saved.workspace.whiteboard.objects.length).toBeGreaterThan(0);
  return saved;
}
async function review(
  page: Page,
  accounts: Accounts,
  value: Session,
  pass: boolean,
) {
  const round = current(value),
    stage = briefing(page);
  await expect(
    stage.getByRole("heading", {
      name: `Round ${round.number} review`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(stage).toContainText(
    "not AI validation or verified test results",
  );
  for (const criterion of round.criteria) {
    const name = criterion.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      group = stage.getByRole("group", { name: new RegExp(name) });
    const demonstrated = pass && criterion.required;
    await group
      .getByRole("combobox", { name: "Evidence rating", exact: true })
      .selectOption(demonstrated ? "DEMONSTRATED" : "NEEDS_WORK");
    await group
      .getByRole("textbox", { name: "Evidence or practice gap", exact: true })
      .fill(
        demonstrated
          ? `The submitted tasks explicitly discuss ${criterion.title.toLowerCase()}. The answers include the concrete invariant, trace, boundary or communication plan requested by this criterion. This is my own practice evidence, not a verified test result.`
          : `I need more practice evidence for ${criterion.title.toLowerCase()}; this rating records a gap rather than claiming demonstrated correctness.`,
      );
    if (demonstrated)
      for (const checkbox of await group.getByRole("checkbox").all())
        await checkbox.check();
  }
  await shots(page, `round-${round.number}-self-review`, stage);
  await write(
    page,
    () =>
      stage
        .getByRole("button", { name: "Evaluate my self-review", exact: true })
        .click(),
    `/interviews/sessions/${value.id}/rounds/${round.number}/review`,
  );
  const result = await detail(accounts, value.id),
    saved = result.simulation.rounds.find(
      (item) => item.number === round.number,
    )!.review!;
  expect(saved.provenance).toBe("SELF_REPORTED");
  expect(saved.decision).toBe(pass ? "ADVANCE" : "NOT_YET_READY");
  for (const item of saved.criteria.filter(
    (item) => item.rating === "DEMONSTRATED",
  ))
    expect(item.questionPositions).toEqual([
      round.firstQuestionPosition,
      round.firstQuestionPosition + 1,
    ]);
  return result;
}

test("three guided rounds begin with introductions and evidence reviews, preserve code and diagrams, and end in a clearly simulated offer", async ({
  page,
  accounts,
}) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/interview?legacy=1");
  const config = await (
    await accounts.owner.api.get("/api/interviews/config")
  ).json();
  expect(config.simulationAvailable).toBe(true);
  expect(config.aiAvailable).toBe(false);
  await expect(
    page
      .getByRole("combobox", { name: "Experience", exact: true })
      .locator('option[value="AI"]'),
  ).toBeDisabled();
  await page
    .getByLabel("Session name", { exact: true })
    .fill("QA three-round guided simulation");
  const created = await write(
    page,
    () =>
      page
        .getByRole("button", { name: "Start interview", exact: true })
        .click(),
    "/interviews/sessions",
  );
  let value = (await created.json()) as Session;
  accounts.owned.add(value.id);
  expect(value).toMatchObject({
    format: "SIMULATION",
    maxTurns: 6,
    turnCount: 0,
    currentQuestion: null,
    simulation: { phase: "INTRO", currentRound: 1 },
  });
  await persona(page, current(value));
  await shots(page, "round-1-mira-introduction", briefing(page));
  value = await startRound(page, accounts, value);
  expect(value.currentQuestion!.taskKind).toBe("CODE");
  value = await submit(
    page,
    accounts,
    value,
    "The nonnegative window shrinks only while its long sum exceeds the budget. Each index enters and leaves once, giving O(n) time and O(1) extra space. For costs 1,2,0,4,1,5,0,2 and budget8 I get start0,length5,total8. Empty input returns-1,0,0; zero costs fit budget0. I retain the first equal-length answer and use long for sums. An O(n²) enumeration is a simpler independent oracle; negative costs invalidate this shrinking argument.",
    batchSource,
  );
  expect(value.currentQuestion!.taskKind).toBe("WHITEBOARD");
  value = await diagram(
    page,
    accounts,
    value,
    "Capacity2. Returns: true,true,false,A,true,B,B,C,EMPTY. States: [A];[A,B];[A,B];[B];[B,C];[B,C];[C];[];[]. Failed offer and peek leave state unchanged. Head points to oldest; 0<=size<=2. A ring buffer uses (head+size)%capacity; ArrayDeque needs an explicit capacity check. Multiple producers need atomic check-and-insert.",
    true,
  );
  value = await submit(
    page,
    accounts,
    value,
    "The saved queue rectangle and notes show all nine return values and states. A rejected offer leaves [A,B] unchanged; peek returns B without removal. Final poll is EMPTY. The ring-buffer invariant is bounded size with oldest-at-head; an ArrayDeque wrapper is another valid representation but constructor capacity is not a hard limit.",
  );
  expect(value.simulation.phase).toBe("ROUND_REVIEW");
  value = await review(page, accounts, value, true);
  expect(value.simulation).toMatchObject({ phase: "INTRO", currentRound: 2 });
  expect(value.currentQuestion).toBeNull();
  await persona(page, current(value));
  await shots(page, "round-2-julian-introduction", briefing(page));
  value = await startRound(page, accounts, value);
  expect(value.currentQuestion!.taskKind).toBe("WHITEBOARD");
  value = await diagram(
    page,
    accounts,
    value,
    "API -> tenant-scoped jobs table -> leased worker -> stable job-version artifact. UNIQUE(tenant,key) plus request fingerprint; mismatched body conflicts. State QUEUED/RUNNING/SUCCEEDED/EXHAUSTED, claim-token CAS and expiring leases. A crash after artifact creation may duplicate work but stable publication key prevents different final reports. Reads/artifacts enforce tenant ownership. Test simultaneous duplicate creates and controlled lease expiry; monitor stale lease age and exhausted attempts. Outbox+dispatcher is a valid more complex alternative.",
    false,
  );
  value = await submit(
    page,
    accounts,
    value,
    "My saved diagram and notes identify the API, durable tenant/job boundary and worker ownership. I would claim a row transactionally and finish with its claim token. The fingerprint detects same-key different-body requests. A controlled crash after artifact creation and a lease-expiry test exercise duplicate physical work; stable publication prevents duplicate public artifacts. This is not exactly-once execution or a production isolation proof.",
  );
  expect(value.currentQuestion!.taskKind).toBe("CODE");
  value = await submit(
    page,
    accounts,
    value,
    "Updating status does not stop the loop. I return immediately for S or P and count the initial call in the limit. TTS with limit4 succeeds after3; PSS stops permanently after1; TS with limit1 remains transient after1. Repeating a final T never exceeds maxAttempts. An equivalent break/state-machine is valid but has more state; three outer calls with four inner attempts can produce12 downstream calls. A real adaptation needs one retry owner, deadline and attempts-per-request monitoring.",
    retrySource,
  );
  value = await review(page, accounts, value, true);
  expect(value.simulation).toMatchObject({ phase: "INTRO", currentRound: 3 });
  expect(value.currentQuestion).toBeNull();
  await persona(page, current(value));
  await shots(page, "round-3-avery-introduction", briefing(page));
  value = await startRound(page, accounts, value);
  expect(value.currentQuestion!.taskKind).toBe("TEXT");
  value = await submit(
    page,
    accounts,
    value,
    "In this fictional review, I would ask whether correctness across two instances is required. We share the goal of reserving each seat once. I would own a timeboxed two-instance regression against a shared synthetic database, compare local locking and a database invariant, and write the result plus remaining uncertainty in the review. Any temporary mitigation needs an owner, deployment limit and removal condition. Next time I would state the deployment assumption earlier; I do not infer the teammate's motives.",
  );
  value = await submit(
    page,
    accounts,
    value,
    "The requests total115min,25more than90. I propose30min investigation,25min blocking review,20min reduced demo,15min communication/buffer, subject to the demo owner's agreement. Investigation is not a guaranteed mitigation. At15min, if a specialist is unavailable, I would preserve evidence, ask for an escalation owner and agreed update time, assess a safe containment, and replan the remaining75min rather than promise all scopes. I would not assume someone else's capacity or silently extend the deadline.",
  );
  value = await review(page, accounts, value, true);
  expect(value.status).toBe("COMPLETED");
  expect(value.turnCount).toBe(6);
  expect(value.currentQuestion).toBeNull();
  expect(value.simulation).toMatchObject({
    phase: "COMPLETED",
    finalOutcome: "SIMULATED_OFFER",
  });
  const final = briefing(page);
  await expect(
    final.getByRole("heading", {
      name: "Selected in this simulated interview",
      exact: true,
    }),
  ).toBeVisible();
  await expect(final).toContainText("not an employer decision");
  expect(
    value.simulation.rounds.every(
      (round) => round.review?.provenance === "SELF_REPORTED",
    ),
  ).toBe(true);
  expect(
    value.turns.every((turn) => turn.provenance === "GUIDED_SELF_REVIEW"),
  ).toBe(true);
  expect(value.turns[0].code).toBe(batchSource);
  expect(value.turns[3].code).toBe(retrySource);
  await shots(page, "simulated-offer-self-reported", final);
  await page.reload();
  await expect(
    briefing(page).getByRole("heading", {
      name: "Selected in this simulated interview",
      exact: true,
    }),
  ).toBeVisible();
  expect((await detail(accounts, value.id)).workspace).toEqual(value.workspace);
  const record = page.locator("details.interview-record");
  await expect(record).not.toHaveAttribute("open", "");
  await disclosure(page, "Session record");
  const history = page.getByRole("region", {
    name: "Round evaluation history",
    exact: true,
  });
  await expect(history).toBeVisible();
  const firstHistory = history.locator("details.round-history-entry").first();
  await expect(firstHistory).not.toHaveAttribute("open", "");
  await firstHistory.locator(":scope > summary").click();
  await expect(firstHistory.locator(".round-result-provenance")).toHaveText(
    value.simulation.rounds[0].review!.label,
  );
  const savedWork = await disclosure(record, "Saved code and whiteboard");
  await savedWork
    .getByRole("button", { name: "Whiteboard", exact: true })
    .click();
  await expect(
    savedWork.getByRole("img", {
      name: "Interview diagram canvas",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    savedWork.getByRole("textbox", { name: "Diagram notes", exact: true }),
  ).toHaveValue(value.workspace.whiteboard.notes);
  await expect(
    savedWork.getByRole("textbox", { name: "Diagram notes", exact: true }),
  ).toBeDisabled();
  await savedWork
    .getByRole("button", { name: "Codebase", exact: true })
    .click();
  await expect(
    savedWork.getByRole("button", { name: "Codebase", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("an explicit first-round evidence gap ends the simulation with reasons and cannot unlock the next interviewer", async ({
  page,
  accounts,
}) => {
  test.setTimeout(120000);
  let value = await create(accounts, "QA explicit practice gap");
  await page.goto("/interview?legacy=1&session=" + value.id);
  value = await startRound(page, accounts, value);
  value = await submit(
    page,
    accounts,
    value,
    "I have not completed the implementation or boundary traces yet. The starter is incomplete and I need further practice on the contract and long arithmetic; I am recording that gap, not claiming correctness.",
  );
  value = await submit(
    page,
    accounts,
    value,
    "I have not supplied the requested queue diagram or a complete nine-operation trace. I can state FIFO, but I need to make full and empty cases explicit before claiming this skill.",
  );
  value = await review(page, accounts, value, false);
  expect(value.simulation).toMatchObject({
    phase: "COMPLETED",
    currentRound: 1,
    finalOutcome: "NOT_YET_READY",
  });
  expect(value.currentQuestion).toBeNull();
  const result = briefing(page);
  await expect(
    result.getByRole("heading", {
      name: "Not selected for the next practice round",
      exact: true,
    }),
  ).toBeVisible();
  await expect(result).toContainText("More practice evidence is needed for");
  await expect(result).toContainText("requires a saved diagram");
  const next = await mutate(
    accounts.owner.api,
    `/interviews/sessions/${value.id}/rounds/2/start`,
    {
      expectedVersion: value.simulation.editVersion,
      clientRequestId: crypto.randomUUID(),
      acknowledged: true,
      warmupAnswer: "This request must not bypass the previous failed review.",
    },
  );
  expect(next.status()).toBe(409);
  expect((await detail(accounts, value.id)).simulation).toEqual(
    value.simulation,
  );
  await shots(page, "first-round-needs-evidence", result);
});

test("owner, acknowledgement, active-round and review guards reject direct skip attempts without exposing future tasks", async ({
  accounts,
}) => {
  const value = await create(accounts, "QA simulation ownership guards"),
    path = `/interviews/sessions/${value.id}`;
  expect(value.currentQuestion).toBeNull();
  expect(JSON.stringify(value)).not.toContain('"referenceCode"');
  expect((await accounts.other.api.get("/api" + path)).status()).toBe(404);
  const body = {
    expectedVersion: value.simulation.editVersion,
    clientRequestId: crypto.randomUUID(),
    acknowledged: true,
    warmupAnswer:
      "A fictional professional warm-up with no personal or employer data.",
  };
  expect(
    (await mutate(accounts.other.api, path + "/rounds/1/start", body)).status(),
  ).toBe(404);
  expect(
    (await mutate(accounts.owner.api, path + "/rounds/2/start", body)).status(),
  ).toBe(409);
  expect(
    (
      await mutate(accounts.owner.api, path + "/rounds/1/start", {
        ...body,
        acknowledged: false,
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await mutate(accounts.owner.api, path + "/rounds/1/review", {
        expectedVersion: value.simulation.editVersion,
        clientRequestId: crypto.randomUUID(),
        selfReview: [],
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await mutate(accounts.owner.api, path + "/answers", {
        clientRequestId: crypto.randomUUID(),
        expectedQuestionId: "technical-one-budget-window",
        expectedQuestionPosition: 0,
        answer: "This answer must not bypass the introduction and warm-up.",
        code: "",
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await accounts.owner.api.post("/api" + path + "/rounds/1/start", {
        data: body,
      })
    ).status(),
  ).toBe(403);
  expect((await detail(accounts, value.id)).simulation).toEqual(
    value.simulation,
  );
});
