import {
  expect,
  test as base,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type {
  LiveSession,
  StudioCreditWallet,
} from "../src/interview-studio-types";
import { editorInput, expectCode } from "./helpers/editor-input";

const UI = "http://127.0.0.1:4173";
const API = "http://127.0.0.1:8081";
const FIXTURE = "http://127.0.0.1:5142";
const enabled = () =>
  process.env.QUAVIK_GEMINI_STUDIO_QA === "true" &&
  process.env.UI_BASE_URL === UI &&
  process.env.QA_API_URL === API;
type Person = { api: APIRequestContext; id: string; email: string };
type Fixtures = {
  owner: Person;
  profile: Person;
  other: Person;
  fresh: Person;
  edge: Person;
  admin: Person;
  fixture: APIRequestContext;
};
const test = base.extend<object, { people: Fixtures }>({
  people: [
    async ({ playwright }, use) => {
      expect(
        enabled(),
        "Only explicit isolated Gemini Studio QA permits writes",
      ).toBe(true);
      const contexts: APIRequestContext[] = [];
      const people: Person[] = [];
      try {
        const fixture = await playwright.request.newContext({
          baseURL: FIXTURE,
        });
        contexts.push(fixture);
        expect(await (await fixture.get("/qa/health")).json()).toMatchObject({
          qaOnly: true,
          realProvider: false,
        });
        for (const name of ["owner", "profile", "other", "fresh", "edge"]) {
          const api = await playwright.request.newContext({ baseURL: API });
          contexts.push(api);
          expect(await (await api.get("/api/config")).json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
          const email = `gemini-studio-${name}-${Date.now()}-${randomUUID().slice(0, 6)}@example.test`;
          const password = "SyntheticStudio!2026";
          const registration = await write(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic studio ${name}`,
            timezone: "UTC",
          });
          expect(registration.status()).toBe(200);
          const token = (await registration.json())
            .developmentVerificationToken;
          expect(typeof token).toBe("string");
          expect((await write(api, "/auth/verify", { token })).status()).toBe(
            200,
          );
          expect(
            (await write(api, "/auth/login", { email, password })).status(),
          ).toBe(200);
          const me = await (await api.get("/api/auth/me")).json();
          expect(me.email).toBe(email);
          if (name !== "fresh")
            expect(
              (await write(api, "/interview-studio/credits/sync")).status(),
            ).toBe(200);
          people.push({ api, id: me.id, email });
        }
        const adminApi = await playwright.request.newContext({ baseURL: API });
        contexts.push(adminApi);
        expect(
          (
            await write(adminApi, "/auth/login", {
              email: "admin@quavik.local",
              password: "AdminQuavik!2026",
            })
          ).status(),
        ).toBe(200);
        const admin = await (await adminApi.get("/api/auth/me")).json();
        expect(admin.role).toBe("ADMIN");
        await use({
          owner: people[0],
          profile: people[1],
          other: people[2],
          fresh: people[3],
          edge: people[4],
          admin: { api: adminApi, id: admin.id, email: admin.email },
          fixture,
        });
      } finally {
        await Promise.all(contexts.map((context) => context.dispose()));
      }
    },
    { scope: "worker" },
  ],
});
test.skip(
  !enabled(),
  "Requires QUAVIK_GEMINI_STUDIO_QA=true and disposable 4173/8081 origins",
);
test.use({
  actionTimeout: 15000,
  navigationTimeout: 15000,
  reducedMotion: "reduce",
  permissions: ["microphone", "camera"],
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  },
});
const observations = new WeakMap<
  Page,
  {
    errors: string[];
    denied: string[];
    sockets: number;
    heartbeats: number;
    joiningHeartbeats: number;
    relayErrors: string[];
  }
>();
test.beforeEach(async ({ page, people }) => {
  const log = {
    errors: [] as string[],
    denied: [] as string[],
    sockets: 0,
    heartbeats: 0,
    joiningHeartbeats: 0,
    relayErrors: [] as string[],
  };
  observations.set(page, log);
  page.on("pageerror", (error) => log.errors.push(error.message));
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).pathname !== "/api/interview-studio/live") return;
    log.sockets++;
    let ready = false;
    socket.on("framereceived", (frame) => {
      if (typeof frame.payload !== "string") return;
      try {
        const message = JSON.parse(frame.payload);
        if (message.type === "ready") ready = true;
        if (message.type === "error" && typeof message.code === "string")
          log.relayErrors.push(message.code);
      } catch {
        /* App validation reports malformed messages separately. */
      }
    });
    socket.on("framesent", (frame) => {
      if (typeof frame.payload !== "string") return;
      try {
        if (JSON.parse(frame.payload).type === "heartbeat") {
          log.heartbeats++;
          if (!ready) log.joiningHeartbeats++;
        }
      } catch {
        /* Only count parsed protocol metadata; never persist audio or tickets. */
      }
    });
  });
  await page.route("**/*", (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (["data:", "blob:"].includes(url.protocol)) return route.continue();
    if (
      url.origin !== UI &&
      !/^http:\/\/[a-z0-9-]+\.practice\.localhost:5174$/.test(url.origin)
    ) {
      log.denied.push(`Unexpected origin ${url.origin}`);
      return route.abort("blockedbyclient");
    }
    if (
      url.origin !== UI ||
      !url.pathname.startsWith("/api/") ||
      ["GET", "HEAD", "OPTIONS"].includes(req.method())
    )
      return route.continue();
    if (
      url.pathname === "/api/rewards/sync" ||
      url.pathname.startsWith("/api/interview-studio/") ||
      url.pathname.startsWith("/api/admin/interview-studio/")
    )
      return route.continue();
    log.denied.push(`${req.method()} ${url.pathname}`);
    return route.abort("blockedbyclient");
  });
  await signIn(page, people.owner);
  await page.addInitScript(() =>
    localStorage.setItem("learning-theme", "dark"),
  );
  // TEST ONLY native fake-device instrumentation, never an application-state hook.
  await page.addInitScript(() => {
    const capture = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    const media = {
      requests: [] as { audio: boolean; video: boolean }[],
      streams: [] as MediaStream[],
      stop: (kind: string) => {
        for (const stream of media.streams)
          for (const track of stream.getTracks())
            if (track.kind === kind) track.stop();
      },
    };
    (window as unknown as { __quavikMediaQa: typeof media }).__quavikMediaQa =
      media;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true,
      value: async (constraints: MediaStreamConstraints) => {
        media.requests.push({
          audio: Boolean(constraints.audio),
          video: Boolean(constraints.video),
        });
        for (const kind of ["audio", "video"] as const) {
          if (!constraints[kind]) continue;
          const permission = await navigator.permissions.query({
            name: (kind === "audio"
              ? "microphone"
              : "camera") as PermissionName,
          });
          if (permission.state === "denied")
            throw new DOMException(
              "TEST ONLY: native browser media permission is denied",
              "NotAllowedError",
            );
        }
        const stream = await capture(constraints);
        media.streams.push(stream);
        return stream;
      },
    });
  });
});
test.afterEach(async ({ page }, info) => {
  expect(observations.get(page)?.errors, "Unfiltered browser errors").toEqual(
    [],
  );
  expect(
    observations.get(page)?.denied,
    "No external AI or unrelated browser writes",
  ).toEqual([]);
  await info.attach("provider-boundary", {
    body: JSON.stringify({
      provider: "TEST_ONLY_GEMINI_FIXTURE",
      realGeminiVerified: false,
      realASRVerified: false,
      hardwareMicrophoneVerified: false,
      hardwareCameraVerified: false,
      mediaSource: "CHROMIUM_NATIVE_FAKE_DEVICE",
      permissionFailureFixture:
        "NOT_ALLOWED_ONLY_WHEN_REAL_PERMISSION_STATE_IS_DENIED",
    }),
    contentType: "application/json",
  });
});
async function write(
  api: APIRequestContext,
  path: string,
  body: unknown = {},
  method = "POST",
) {
  expect(enabled()).toBe(true);
  const csrf = await (await api.get("/api/auth/csrf")).json();
  return api.fetch(`/api${path}`, {
    method,
    headers: { [csrf.headerName]: csrf.token },
    data: body,
  });
}
async function signIn(page: Page, person: Person) {
  await page.context().clearCookies();
  await page.context().addCookies((await person.api.storageState()).cookies);
  expect((await (await page.request.get(`${UI}/api/auth/me`)).json()).id).toBe(
    person.id,
  );
}
async function session(person: Person, id: string): Promise<LiveSession> {
  const response = await person.api.get(`/api/interview-studio/sessions/${id}`);
  expect(response.status()).toBe(200);
  return response.json();
}
async function wallet(person: Person): Promise<StudioCreditWallet> {
  const response = await person.api.get("/api/interview-studio/credits");
  expect(response.status()).toBe(200);
  return response.json();
}
async function fixture(people: Fixtures) {
  return (await people.fixture.get("/qa/health")).json();
}
async function setOpenDelay(people: Fixtures, milliseconds: number) {
  expect(enabled()).toBe(true);
  const response = await people.fixture.post("/qa/open-delay", {
    headers: { "X-Quavik-Test-Only": "true" },
    data: { milliseconds },
  });
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ openDelayMs: milliseconds });
}
async function setSyntheticTurns(
  people: Fixtures,
  roundId: string,
  answers: string[],
) {
  expect(enabled()).toBe(true);
  const response = await people.fixture.post("/qa/turns", {
    headers: { "X-Quavik-Test-Only": "true" },
    data: { roundId, answers },
  });
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({
    qaOnly: true,
    realASR: false,
    configured: true,
  });
}
async function shot(page: Page, name: string) {
  await mkdir("test-results/gemini-interview-studio", { recursive: true });
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    )
    .toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `test-results/gemini-interview-studio/${name}.png`,
    fullPage: false,
  });
}
async function requiredDevices(page: Page) {
  const check = page.getByRole("region", {
    name: "Camera and microphone check",
    exact: true,
  });
  await expect(check).toBeVisible();
  await expect(check.getByText("Camera ready", { exact: true })).toBeVisible();
  await expect(
    check.getByText("Microphone ready", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      check
        .locator("video")
        .evaluate((video) => (video as HTMLVideoElement).videoWidth),
    )
    .toBeGreaterThan(0);
  const requests = await page.evaluate(
    () =>
      (
        window as unknown as {
          __quavikMediaQa: { requests: { audio: boolean; video: boolean }[] };
        }
      ).__quavikMediaQa.requests,
  );
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((request) => request.audio && request.video)).toBe(
    true,
  );
}
async function joinWithDevices(page: Page) {
  await requiredDevices(page);
  const join = page.getByRole("button", {
    name: /^Join (interview|& use free credits)$/,
  });
  await expect(join).toHaveCount(1);
  await expect(join).toBeEnabled();
  await join.click();
}
async function finishAnswer(page: Page) {
  const controls = page
    .locator("details")
    .filter({ has: page.getByText("More controls", { exact: true }) });
  if (
    !(await controls.evaluate(
      (element) => (element as HTMLDetailsElement).open,
    ))
  )
    await controls.locator("summary").click();
  await page
    .getByRole("button", { name: "Finish answer", exact: true })
    .click();
  if (
    await controls.evaluate((element) => (element as HTMLDetailsElement).open)
  )
    await controls.locator("summary").click();
}

async function openSavedWorkspace(page: Page) {
  await page
    .getByRole("button", {
      name: "Review saved workspace without joining",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("region", { name: "Interview task workspace", exact: true }),
  ).toBeVisible();
}
async function createUI(page: Page, title: string, profileId = "") {
  await page.goto("/interview");
  await expect(
    page.getByRole("heading", { name: "Set up your interview", exact: true }),
  ).toBeVisible();
  const options = page
    .locator("details")
    .filter({ has: page.getByText("More personalization", { exact: true }) });
  if (await options.count()) {
    if (
      !(await options.evaluate(
        (element) => (element as HTMLDetailsElement).open,
      ))
    )
      await options.locator("summary").click();
  }
  await page
    .getByRole("combobox", { name: "Difficulty", exact: true })
    .selectOption("BEGINNER");
  await page
    .getByRole("combobox", { name: "Practice blueprint", exact: true })
    .selectOption("backend-foundations");
  await page
    .getByRole("combobox", { name: "Company context", exact: true })
    .fill("Original synthetic practice company");
  await page
    .getByRole("combobox", { name: "Target role", exact: true })
    .fill(title);
  await page
    .getByRole("combobox", { name: "Coding language", exact: true })
    .selectOption("javascript");
  await page
    .getByRole("combobox", { name: "Maximum active minutes", exact: true })
    .selectOption("15");
  await page
    .getByRole("combobox", { name: "Practice format", exact: true })
    .selectOption("ROUND");
  await page
    .getByRole("combobox", { name: "Selected round", exact: true })
    .selectOption("0");
  await page
    .getByRole("combobox", { name: "Approved profile", exact: true })
    .selectOption(profileId);
  await page
    .getByRole("checkbox", { name: /I opt in to the configured AI processing/ })
    .check();
  const response = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/api/interview-studio/sessions",
  );
  await page
    .getByRole("button", { name: "Start interview", exact: true })
    .click();
  const result = await response;
  expect(result.status()).toBe(200);
  const value = (await result.json()) as LiveSession;
  expect(value.status).toBe("READY");
  expect(value.rounds).toHaveLength(1);
  await expect(
    page.getByRole("region", { name: "Camera and microphone check" }),
  ).toBeVisible();
  return value;
}
function syntheticPdf() {
  const text =
    "BT /F1 12 Tf 40 700 Td (Skills: Java, SQL) Tj 0 -20 Td (Summary) Tj 0 -20 Td (Original synthetic backend practice profile.) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "ascii");
}

test("automatic required camera and microphone checks lead to one Join with a real first welcome claim and slow handshake", async ({
  page,
  people,
}, info) => {
  await signIn(page, people.fresh);
  const untouched = await wallet(people.fresh);
  expect(untouched.availableSeconds).toBe(0);
  expect(untouched.totalGrantedSeconds).toBe(0);
  expect(untouched.canClaimWelcome).toBe(true);
  const grants: string[] = [];
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      new URL(r.url()).pathname === "/api/interview-studio/credits/sync"
    )
      grants.push(r.postData() ?? "");
  });
  await setOpenDelay(people, 6000);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/interview");
    await page
      .getByRole("checkbox", {
        name: /I opt in to the configured AI processing/,
      })
      .check();
    const creating = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === "/api/interview-studio/sessions",
    );
    await page
      .getByRole("button", { name: "Start interview", exact: true })
      .click();
    const response = await creating;
    expect(response.status()).toBe(200);
    const prepared = (await response.json()) as LiveSession;
    expect(prepared.setup.difficulty).toBe(prepared.blueprint.level);
    await requiredDevices(page);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __quavikMediaQa: { requests: unknown[] } })
            .__quavikMediaQa.requests.length,
      ),
    ).toBe(1);
    expect((await wallet(people.fresh)).totalGrantedSeconds).toBe(0);
    expect(grants).toHaveLength(0);
    expect(observations.get(page)!.sockets).toBe(0);
    const refused = await write(
      people.fresh.api,
      `/interview-studio/sessions/${prepared.id}/actions`,
      {
        clientRequestId: randomUUID(),
        version: prepared.version,
        action: "join",
        data: {
          authorizedMaxSeconds: prepared.currentRound!.maxSeconds,
          deviceCheck: { version: 1, cameraReady: true, microphoneReady: true },
        },
      },
    );
    expect(refused.status()).toBe(409);
    expect(await refused.json()).toMatchObject({
      message: "Insufficient interview credits for this round",
    });
    expect((await session(people.fresh, prepared.id)).status).toBe("READY");
    expect((await wallet(people.fresh)).heldSeconds).toBe(0);
    const join = page.getByRole("button", {
      name: "Join & use free credits",
      exact: true,
    });
    await expect(join).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Continue to lobby", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Check microphone", exact: true }),
    ).toHaveCount(0);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await shot(page, `automatic-prejoin-${width}-dark`);
      await expect(join).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const before = await fixture(people);
    await join.click();
    await expect.poll(async () => (await fixture(people)).pendingOpens).toBe(1);
    const [joining, pendingWallet] = await Promise.all([
      session(people.fresh, prepared.id),
      wallet(people.fresh),
    ]);
    expect(joining.status).toBe("JOINING");
    expect(joining.currentRound?.activeSeconds).toBe(0);
    expect(pendingWallet.totalSpentSeconds).toBe(0);
    await expect
      .poll(() => observations.get(page)!.joiningHeartbeats, { timeout: 10000 })
      .toBeGreaterThan(0);
    await expect
      .poll(async () => (await session(people.fresh, prepared.id)).status, {
        timeout: 15000,
      })
      .toBe("IN_PROGRESS");
    await expect
      .poll(async () => (await fixture(people)).audioFrames)
      .toBeGreaterThan(before.audioFrames);
    expect(
      (await fixture(people)).diagramFrames,
      "The local camera preview sends no image frames to the synthetic provider",
    ).toBe(before.diagramFrames);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __quavikMediaQa: { requests: unknown[] } })
            .__quavikMediaQa.requests.length,
      ),
    ).toBe(1);
    expect(grants).toHaveLength(1);
    expect(JSON.parse(grants[0] || "{}")).toEqual({});
    const funded = await wallet(people.fresh);
    expect(funded.totalGrantedSeconds).toBe(funded.policy.welcomeCredits * 60);
    expect(funded.policy.welcomeCredits).toBe(30);
    expect(funded.lots.filter((lot) => lot.source === "WELCOME")).toHaveLength(
      1,
    );
    expect(observations.get(page)!.relayErrors).toEqual([]);
    await shot(page, "one-join-live-desktop-dark");
    await finishAnswer(page);
    await expect
      .poll(async () => (await fixture(people)).audioEnds)
      .toBeGreaterThan(before.audioEnds);
    await page
      .getByRole("button", { name: "Pause interview", exact: true })
      .click();
    await expect
      .poll(async () => (await session(people.fresh, prepared.id)).status)
      .toBe("PAUSED");
    const spent = (await wallet(people.fresh)).totalSpentSeconds;
    await page.waitForTimeout(1200);
    expect((await wallet(people.fresh)).totalSpentSeconds).toBe(spent);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const fixture = (
            window as unknown as { __quavikMediaQa: { streams: MediaStream[] } }
          ).__quavikMediaQa;
          return fixture.streams.every((s) =>
            s.getTracks().every((t) => t.readyState === "ended"),
          );
        }),
      )
      .toBe(true);
    await info.attach("slow-one-join-proof", {
      body: JSON.stringify({
        provider: "SYNTHETIC",
        nativeFakeDevices: true,
        handshakeDelayMs: 6000,
        joinClicks: 1,
        welcomeClaims: grants.length,
        realASR: false,
      }),
      contentType: "application/json",
    });
  } finally {
    await setOpenDelay(people, 0);
  }
});

test("private PDF approval and denied required microphone preserve READY setup and media-free drafts without a charge", async ({
  page,
  people,
}) => {
  await signIn(page, people.profile);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/interview?studio=profile");
  await page.getByLabel("Resume file", { exact: true }).setInputFiles({
    name: "synthetic-studio-profile.pdf",
    mimeType: "application/pdf",
    buffer: syntheticPdf(),
  });
  await page
    .getByRole("button", { name: "Upload private resume", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await people.profile.api.get("/api/interview-studio/resumes")
          ).json()
        ).items[0]?.status,
    )
    .toBe("REVIEW_REQUIRED");
  const upload = (
    await (await people.profile.api.get("/api/interview-studio/resumes")).json()
  ).items[0];
  expect(upload.extractedText).toContain(
    "Original synthetic backend practice profile.",
  );
  expect(
    (
      await people.other.api.get(`/api/interview-studio/resumes/${upload.id}`)
    ).status(),
  ).toBe(404);
  await page
    .getByRole("button", { name: "Review extracted profile", exact: true })
    .click();
  const form = page.locator(".is-profile-editor");
  await expect(
    form.getByRole("spinbutton", { name: "Years of experience", exact: true }),
  ).toHaveValue("");
  await form
    .getByRole("textbox", { name: "Target role", exact: true })
    .fill("Synthetic API engineer");
  await form
    .getByRole("checkbox", { name: /I have reviewed every fact above/ })
    .check();
  await form.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await (
            await people.profile.api.get(
              `/api/interview-studio/profiles/${upload.profileId}`,
            )
          ).json()
        ).approved,
    )
    .toBe(true);
  await shot(page, "approved-private-profile-mobile-dark");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator(".lr-header-theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await shot(page, "approved-private-profile-desktop-light");
  await page.setViewportSize({ width: 390, height: 900 });
  const before = await wallet(people.profile);
  const cdp = await page.context().newCDPSession(page);
  const { targetInfo } = await cdp.send("Target.getTargetInfo");
  expect(targetInfo.browserContextId).toBeTruthy();
  await cdp.send("Browser.setPermission", {
    permission: { name: "microphone" },
    setting: "denied",
    origin: UI,
    browserContextId: targetInfo.browserContextId,
  });
  const prepared = await createUI(
    page,
    "Profile-backed practice",
    upload.profileId,
  );
  expect(
    await page.evaluate(
      async () =>
        (
          await navigator.permissions.query({
            name: "microphone" as PermissionName,
          })
        ).state,
    ),
  ).toBe("denied");
  await expect(
    page
      .getByRole("region", { name: "Camera and microphone check", exact: true })
      .getByRole("alert"),
  ).toContainText("Camera or microphone permission was denied.");
  await expect(
    page.getByRole("button", { name: "Join interview", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", {
      name: "Use typing accommodation instead",
      exact: true,
    }),
  ).toHaveCount(0);
  const saved = await session(people.profile, prepared.id);
  expect(saved.status).toBe("READY");
  expect(saved.setup.typingAccommodation).not.toBe(true);
  expect(
    (
      saved.setup as unknown as {
        approvedProfileSnapshot: { targetRole: string };
      }
    ).approvedProfileSnapshot.targetRole,
  ).toBe("Synthetic API engineer");
  expect((await wallet(people.profile)).totalSpentSeconds).toBe(
    before.totalSpentSeconds,
  );
  expect(observations.get(page)!.sockets).toBe(0);
  await shot(page, "required-microphone-denied-mobile-dark");
  await openSavedWorkspace(page);
  await expect(
    page.getByRole("region", { name: "Interview task workspace", exact: true }),
  ).toBeVisible();
  await shot(page, "denied-media-saved-workspace-mobile-dark");
  await cdp.send("Browser.setPermission", {
    permission: { name: "microphone" },
    setting: "granted",
    origin: UI,
    browserContextId: targetInfo.browserContextId,
  });
  await cdp.detach();
});

test("real WebSocket PCM, saved code and diagram, pause/reload and idempotent evidence report", async ({
  page,
  people,
}) => {
  test.setTimeout(180000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  const prepared = await createUI(page, "Synthetic voice practice");
  const initialWallet = await wallet(people.owner),
    initialFixture = await fixture(people);
  await joinWithDevices(page);
  await expect
    .poll(async () => (await session(people.owner, prepared.id)).status)
    .toBe("IN_PROGRESS");
  const avatar = page.locator(".is-live-avatar canvas[data-renderer='webgl2']");
  await expect(avatar).toBeVisible();
  const avatarBox = await avatar.boundingBox();
  expect(avatarBox?.width).toBeGreaterThan(100);
  expect(avatarBox?.height).toBeGreaterThan(100);
  await expect
    .poll(async () => (await fixture(people)).audioFrames)
    .toBeGreaterThan(initialFixture.audioFrames);
  expect(observations.get(page)!.sockets).toBeGreaterThan(0);
  await expect
    .poll(async () =>
      (await session(people.owner, prepared.id)).events.some(
        (e) => e.role === "LEARNER" && e.text.length > 10,
      ),
    )
    .toBe(true);
  await page
    .getByRole("button", { name: "Interrupt & speak", exact: true })
    .click();
  const moreControls = page
    .locator("details")
    .filter({ has: page.getByText("More controls", { exact: true }) });
  await moreControls.locator("summary").click();
  await page
    .getByRole("button", { name: "Repeat question", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Thinking time", exact: true })
    .click();
  await moreControls.locator("summary").click();
  await expect
    .poll(async () => (await fixture(people)).repeatCommands)
    .toBeGreaterThan(initialFixture.repeatCommands);
  await expect
    .poll(async () => (await fixture(people)).thinkingCommands)
    .toBeGreaterThan(initialFixture.thinkingCommands);
  await shot(page, "live-pcm-desktop-dark");
  await page.getByRole("tab", { name: "Code notebook", exact: true }).click();
  const source = "console.log(42);\n",
    work = page.getByRole("region", {
      name: "Interview task workspace",
      exact: true,
    });
  const input = await editorInput(work, "Live interview source code");
  await input.fill(source);
  await expect
    .poll(
      async () =>
        (await session(people.owner, prepared.id)).artifacts.find(
          (a) => a.kind === "CODE",
        )?.content.code,
    )
    .toBe(source);
  await work.getByRole("button", { name: "Run code", exact: true }).click();
  await expect(work.locator(".local-result")).toContainText("FINISHED");
  await expect(work.locator(".cw-stdout")).toContainText("42");
  await expect(work.locator(".local-result")).toContainText(/unverified/i);
  await shot(page, "local-unverified-code-desktop-dark");
  await page
    .getByRole("tab", { name: "Whiteboard & notes", exact: true })
    .click();
  const board = page.getByRole("region", {
    name: "Interview whiteboard",
    exact: true,
  });
  await board.getByRole("button", { name: "Text", exact: true }).click();
  await board.getByText("Keyboard drawing controls", { exact: true }).click();
  await board
    .getByRole("textbox", { name: "Text label", exact: true })
    .fill("Client -> bounded queue -> worker");
  await board.getByRole("button", { name: "Add text", exact: true }).click();
  await work
    .getByRole("textbox", { name: "Private diagram explanation", exact: true })
    .fill(
      "A bounded queue applies backpressure; retries keep the same operation identifier.",
    );
  await expect
    .poll(
      async () =>
        (await session(people.owner, prepared.id)).artifacts.find(
          (a) => a.kind === "WHITEBOARD",
        )?.content.board?.objects.length,
    )
    .toBe(1);
  await work
    .getByRole("button", { name: "Save diagram image for review", exact: true })
    .click();
  await expect
    .poll(async () =>
      (
        (await session(people.owner, prepared.id)).artifacts.find(
          (a) => a.kind === "WHITEBOARD",
        )?.content as unknown as { pngDataUrl?: string }
      )?.pngDataUrl?.startsWith("data:image/png;base64,"),
    )
    .toBe(true);
  await page
    .getByRole("button", { name: "Discuss saved work", exact: true })
    .click();
  await expect
    .poll(async () => (await fixture(people)).diagramFrames)
    .toBeGreaterThan(initialFixture.diagramFrames);
  await expect
    .poll(async () =>
      (await session(people.owner, prepared.id)).events.some(
        (e) =>
          e.role === "INTERVIEWER" && e.text.includes("saved queue boundary"),
      ),
    )
    .toBe(true);
  await shot(page, "saved-whiteboard-desktop-dark");
  await page
    .getByRole("button", { name: "Pause interview", exact: true })
    .click();
  await expect
    .poll(async () => (await session(people.owner, prepared.id)).status)
    .toBe("PAUSED");
  const paused = await session(people.owner, prepared.id),
    pausedWallet = await wallet(people.owner);
  const stoppedFrames = (await fixture(people)).audioFrames;
  await page.waitForTimeout(1600);
  expect(
    (await session(people.owner, prepared.id)).currentRound?.activeSeconds,
  ).toBe(paused.currentRound?.activeSeconds);
  expect((await wallet(people.owner)).totalSpentSeconds).toBe(
    pausedWallet.totalSpentSeconds,
  );
  expect((await fixture(people)).audioFrames).toBe(stoppedFrames);
  await page.reload();
  await expect
    .poll(async () => (await session(people.owner, prepared.id)).status)
    .toBe("PAUSED");
  await openSavedWorkspace(page);
  await page.getByRole("tab", { name: "Code notebook", exact: true }).click();
  await expectCode(
    await editorInput(
      page.getByRole("region", {
        name: "Interview task workspace",
        exact: true,
      }),
      "Live interview source code",
    ),
    source,
  );
  expect((await wallet(people.owner)).totalGrantedSeconds).toBe(
    initialWallet.totalGrantedSeconds,
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Submit saved round", exact: true })
    .click();
  await expect
    .poll(async () => (await session(people.owner, prepared.id)).status, {
      timeout: 30000,
    })
    .toBe("COMPLETED");
  const reviewed = await session(people.owner, prepared.id);
  expect(reviewed.currentRound?.evaluation).toMatchObject({
    available: true,
    provenance: "GEMINI_ADVISORY",
    evidenceStatus: "REVIEWED",
  });
  expect(reviewed.currentRound?.evaluation?.score).not.toBeNull();
  await expect
    .poll(async () => (await fixture(people)).diagramEvaluations)
    .toBeGreaterThan(initialFixture.diagramEvaluations);
  const balanceBeforeReport = await wallet(people.owner);
  await page
    .getByRole("button", { name: "Review interview report", exact: true })
    .click();
  await page
    .getByRole("button", {
      name: "Generate saved-evidence report",
      exact: true,
    })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await people.owner.api.get(
              `/api/interview-studio/sessions/${prepared.id}/report`,
            )
          ).json()
        ).status,
    )
    .toBe("COMPLETED");
  await page
    .getByRole("button", { name: "Check report status", exact: true })
    .click();
  const report = await (
    await people.owner.api.get(
      `/api/interview-studio/sessions/${prepared.id}/report`,
    )
  ).json();
  expect(report.result.rounds).toHaveLength(1);
  expect(report.result).toMatchObject({
    outcome: "ADVANCE",
    scopeLabel: "Selected-round practice",
  });
  expect(
    (
      await people.other.api.get(`/api/interview-studio/reports/${report.id}`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await people.other.api.get(
        `/api/interview-studio/reports/${report.id}/export`,
      )
    ).status(),
  ).toBe(404);
  expect((await wallet(people.owner)).totalSpentSeconds).toBe(
    balanceBeforeReport.totalSpentSeconds,
  );
  const same = await write(
    people.owner.api,
    `/interview-studio/sessions/${prepared.id}/report/jobs`,
    { clientRequestId: randomUUID() },
  );
  expect(same.status()).toBe(202);
  expect((await same.json()).id).toBe(report.id);
  const pendingDownload = page.waitForEvent("download");
  await page
    .getByRole("link", { name: "Export private report", exact: true })
    .click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toMatch(/^quavik-interview-report-/);
  const stream = await download.createReadStream();
  expect(stream).not.toBeNull();
  const chunks: Buffer[] = [];
  let downloadedBytes = 0;
  for await (const chunk of stream!) {
    const bytes = Buffer.from(chunk);
    downloadedBytes += bytes.length;
    expect(downloadedBytes).toBeLessThan(1_048_576);
    chunks.push(bytes);
  }
  const exported = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  expect(exported).toMatchObject({
    privateExport: true,
    report: { result: { scopeLabel: "Selected-round practice" } },
  });
  expect(JSON.stringify(exported.evidenceSnapshot.artifacts)).toContain(
    "console.log(42)",
  );
  expect(JSON.stringify(exported)).not.toMatch(
    /"(?:provider_?handle|lease_?token|api_?key|live_?tickets|sessionResumptionHandle)"\s*:/i,
  );
  await shot(page, "saved-evidence-report-desktop-dark");
  await page.locator(".lr-header-theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.setViewportSize({ width: 390, height: 900 });
  await shot(page, "saved-evidence-report-mobile-light");
});

test("owner, CSRF, credit and stale setup guards remain server authoritative", async ({
  people,
}) => {
  const created = await write(people.other.api, "/interview-studio/sessions", {
    clientRequestId: randomUUID(),
    setup: {
      category: "TECH",
      blueprintId: "backend-foundations",
      durationMinutes: 15,
      journeyMode: "ROUND",
      selectedRound: 0,
    },
    aiConsent: true,
  });
  expect(created.status()).toBe(200);
  const own = (await created.json()) as LiveSession;
  expect(
    (
      await people.owner.api.get(`/api/interview-studio/sessions/${own.id}`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await write(
        people.owner.api,
        `/interview-studio/sessions/${own.id}/actions`,
        {
          clientRequestId: randomUUID(),
          version: own.version,
          action: "ready",
          data: {
            deviceCheck: {
              version: 1,
              cameraReady: true,
              microphoneReady: true,
            },
          },
        },
      )
    ).status(),
  ).toBe(404);
  expect(
    (
      await people.other.api.post(
        `/api/interview-studio/sessions/${own.id}/actions`,
        {
          data: {
            clientRequestId: randomUUID(),
            version: own.version,
            action: "ready",
            data: {
              deviceCheck: {
                version: 1,
                cameraReady: true,
                microphoneReady: true,
              },
            },
          },
        },
      )
    ).status(),
  ).toBe(403);
  const ready = await write(
    people.other.api,
    `/interview-studio/sessions/${own.id}/actions`,
    {
      clientRequestId: randomUUID(),
      version: own.version,
      action: "ready",
      data: {
        deviceCheck: { version: 1, cameraReady: true, microphoneReady: true },
      },
    },
  );
  expect(ready.status()).toBe(200);
  const stale = await write(
    people.other.api,
    `/interview-studio/sessions/${own.id}/actions`,
    {
      clientRequestId: randomUUID(),
      version: own.version,
      action: "ready",
      data: {
        deviceCheck: { version: 1, cameraReady: true, microphoneReady: true },
      },
    },
  );
  expect(stale.status()).toBe(409);
  const before = await wallet(people.other);
  expect(
    (
      await write(people.other.api, "/interview-studio/credits/promo", {
        code: "DOES-NOT-EXIST-SYNTHETIC",
      })
    ).status(),
  ).toBeGreaterThanOrEqual(400);
  expect(
    (
      await write(people.other.api, "/interview-studio/credits/quote", {
        maxSeconds: 2147483648,
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await write(people.other.api, "/interview-studio/credits/quote", {
        maxSeconds: "900",
      })
    ).status(),
  ).toBe(400);
  expect(
    (await write(people.other.api, "/interview-studio/credits/sync")).status(),
  ).toBe(200);
  expect((await wallet(people.other)).totalGrantedSeconds).toBe(
    before.totalGrantedSeconds,
  );
  expect(
    (
      await people.other.api.get("/api/admin/interview-studio/blueprints")
    ).status(),
  ).toBe(403);
});

test("admin versioned blueprint publication changes new catalogue without rewriting old snapshots", async ({
  page,
  people,
}) => {
  const catalogue = await (
    await people.admin.api.get("/api/interview-studio/catalogue")
  ).json();
  const original = catalogue.blueprints.find(
    (b: { id: string }) => b.id === "backend-foundations",
  );
  const id = `synthetic-studio-${randomUUID().slice(0, 8)}`;
  const originalTitle = `Synthetic reviewed blueprint ${id}`;
  const updatedTitle = `Synthetic edition two ${id}`;
  const body = { ...original, id, title: originalTitle };
  for (const key of ["version", "publication", "liveVersion"]) delete body[key];
  const created = await write(
    people.admin.api,
    "/admin/interview-studio/blueprints",
    body,
  );
  expect(created.status()).toBe(200);
  expect(
    (
      await write(
        people.admin.api,
        `/admin/interview-studio/blueprints/${id}/publish`,
        { expectedVersion: 1 },
      )
    ).status(),
  ).toBe(200);
  const snapshotResponse = await write(
    people.other.api,
    "/interview-studio/sessions",
    {
      clientRequestId: randomUUID(),
      setup: {
        category: "TECH",
        blueprintId: id,
        blueprintVersion: 1,
        durationMinutes: 15,
        journeyMode: "ROUND",
        selectedRound: 0,
      },
      aiConsent: true,
    },
  );
  expect(snapshotResponse.status()).toBe(200);
  const frozenSession = (await snapshotResponse.json()) as LiveSession;
  await signIn(page, people.admin);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/admin?section=interview-studio");
  await page.getByRole("button", { name: originalTitle, exact: true }).click();
  await page
    .getByRole("textbox", { name: "Blueprint title", exact: true })
    .fill(updatedTitle);
  await page
    .getByRole("button", { name: "Save blueprint draft", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await people.admin.api.get(
              `/api/admin/interview-studio/blueprints/${id}`,
            )
          ).json()
        ).version,
    )
    .toBe(2);
  await shot(page, "admin-blueprint-desktop-dark");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Publish blueprint", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await people.other.api.get(`/api/interview-studio/blueprints/${id}`)
          ).json()
        ).title,
    )
    .toBe(updatedTitle);
  expect(
    (await session(people.other, frozenSession.id)).blueprint,
  ).toMatchObject({ version: 1, title: originalTitle });
  const stale = await write(
    people.admin.api,
    `/admin/interview-studio/blueprints/${id}/publish`,
    { expectedVersion: 1 },
  );
  expect(stale.status()).toBe(409);
  await page.reload();
  await page.getByRole("button", { name: updatedTitle, exact: true }).click();
  await page
    .getByRole("button", { name: "Use light theme", exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.setViewportSize({ width: 320, height: 900 });
  await shot(page, "admin-blueprint-mobile-light");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Archive blueprint", exact: true })
    .click();
  await expect
    .poll(async () =>
      (
        await people.other.api.get(`/api/interview-studio/blueprints/${id}`)
      ).status(),
    )
    .toBe(404);
});

// These scripted words are fixture inputs. The real AudioWorklet/WS/server path
// persists them; this deliberately does not claim actual ASR or model reasoning.
test("selected company and role plus four distinct synthetic answers ground accepted warmup, main and three probes", async ({
  page,
  people,
}) => {
  await signIn(page, people.edge);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const prepared = await createUI(page, "Copper Finch backend engineer");
  const answers = [
    "My fictional Copper Finch project used an idempotency key and a unique database constraint for reservations.",
    "A duplicate request must reuse its original operation identifier so a timeout cannot create a second booking.",
    "I would compare the stored request payload before replaying a prior response to reject conflicting retries.",
    "A bounded retry budget with backoff protects the database during contention while preserving the seat invariant.",
  ];
  await setSyntheticTurns(people, prepared.currentRound!.id, answers);
  const before = await fixture(people);
  await joinWithDevices(page);
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("IN_PROGRESS");
  await expect
    .poll(
      async () =>
        (await session(people.edge, prepared.id)).events.filter(
          (e) => e.kind === "TOOL_ACCEPTED" && e.text === "askQuestion",
        ).length,
    )
    .toBe(1);
  const warmup = String(
    (await session(people.edge, prepared.id)).currentRound?.currentQuestion,
  );
  expect(warmup).toContain("Original synthetic practice company");
  expect(warmup).toContain("Copper Finch backend engineer");
  let frameCount = (await fixture(people)).audioFrames;
  for (const [index, answer] of answers.entries()) {
    await expect
      .poll(async () => (await fixture(people)).audioFrames)
      .toBeGreaterThan(frameCount + 3);
    await finishAnswer(page);
    await expect
      .poll(async () => (await fixture(people)).scriptedTurns)
      .toBe(before.scriptedTurns + index + 1);
    await expect
      .poll(async () =>
        (await session(people.edge, prepared.id)).events.some(
          (e) => e.role === "LEARNER" && e.text.includes(answer),
        ),
      )
      .toBe(true);
    await expect
      .poll(async () =>
        String(
          (await session(people.edge, prepared.id)).currentRound
            ?.currentQuestion,
        ),
      )
      .toContain(answer.slice(0, 140));
    const current = await session(people.edge, prepared.id);
    expect(String(current.currentRound?.currentQuestion)).toContain(
      "Copper Finch backend engineer",
    );
    expect(String(current.currentRound?.currentQuestion)).toContain(
      "Original synthetic practice company",
    );
    expect(
      current.events.filter(
        (e) => e.kind === "TOOL_ACCEPTED" && e.text === "askQuestion",
      ),
    ).toHaveLength(index + 2);
    frameCount = (await fixture(people)).audioFrames;
  }
  expect(observations.get(page)!.relayErrors).toEqual([]);
  expect((await fixture(people)).toolResponses).toBeGreaterThan(
    before.toolResponses,
  );
  await shot(page, "answer-grounded-four-turns-desktop-dark");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "End interview", exact: true })
    .click();
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("ABANDONED");
});

test("stopping the native fake camera pauses billing and explicit device rejoin retains the current question and code", async ({
  page,
  people,
}) => {
  await signIn(page, people.edge);
  await page.setViewportSize({ width: 390, height: 900 });
  const prepared = await createUI(page, "Device recovery practice");
  await joinWithDevices(page);
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("IN_PROGRESS");
  await expect
    .poll(
      async () =>
        (await session(people.edge, prepared.id)).events.filter(
          (e) => e.kind === "TOOL_ACCEPTED" && e.text === "askQuestion",
        ).length,
    )
    .toBe(2);
  await page.getByRole("tab", { name: "Code notebook", exact: true }).click();
  const source = "console.log('device recovery draft');\n";
  const work = page.getByRole("region", {
    name: "Interview task workspace",
    exact: true,
  });
  await (await editorInput(work, "Live interview source code")).fill(source);
  await expect
    .poll(
      async () =>
        (await session(people.edge, prepared.id)).artifacts.find(
          (a) => a.kind === "CODE",
        )?.content.code,
    )
    .toBe(source);
  const before = await session(people.edge, prepared.id),
    opened = observations.get(page)!.sockets;
  await page.evaluate(() =>
    (
      window as unknown as { __quavikMediaQa: { stop: (kind: string) => void } }
    ).__quavikMediaQa.stop("video"),
  );
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("PAUSED");
  const paused = await session(people.edge, prepared.id),
    balance = await wallet(people.edge),
    frames = (await fixture(people)).audioFrames;
  await page.waitForTimeout(1400);
  expect((await fixture(people)).audioFrames).toBe(frames);
  expect((await wallet(people.edge)).totalSpentSeconds).toBe(
    balance.totalSpentSeconds,
  );
  expect(observations.get(page)!.sockets).toBe(opened);
  expect(paused.artifacts.find((a) => a.kind === "CODE")?.content.code).toBe(
    source,
  );
  await shot(page, "required-camera-ended-paused-mobile-dark");
  await page
    .getByRole("button", { name: "Retry camera & microphone", exact: true })
    .click();
  await joinWithDevices(page);
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("IN_PROGRESS");
  const resumed = await session(people.edge, prepared.id);
  expect(resumed.currentRound?.currentQuestion).toEqual(
    before.currentRound?.currentQuestion,
  );
  expect(
    resumed.events.filter(
      (e) => e.kind === "TOOL_ACCEPTED" && e.text === "askQuestion",
    ),
  ).toHaveLength(2);
  expect(resumed.artifacts.find((a) => a.kind === "CODE")?.content.code).toBe(
    source,
  );
  await page
    .getByRole("button", { name: "Pause interview", exact: true })
    .click();
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("PAUSED");
  await page.reload();
  await openSavedWorkspace(page);
  await page.getByRole("tab", { name: "Code notebook", exact: true }).click();
  await expectCode(
    await editorInput(
      page.getByRole("region", {
        name: "Interview task workspace",
        exact: true,
      }),
      "Live interview source code",
    ),
    source,
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "End interview", exact: true })
    .click();
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("ABANDONED");
});

test("an interviewer warmup without learner evidence produces an unassessed practice result", async ({
  page,
  people,
}) => {
  await signIn(page, people.edge);
  const response = await write(people.edge.api, "/interview-studio/sessions", {
    clientRequestId: randomUUID(),
    aiConsent: true,
    setup: {
      category: "TECH",
      blueprintId: "backend-foundations",
      durationMinutes: 5,
      journeyMode: "ROUND",
      selectedRound: 0,
      codingLanguage: "javascript",
    },
  });
  expect(response.status()).toBe(200);
  const prepared = (await response.json()) as LiveSession;
  await setSyntheticTurns(people, prepared.currentRound!.id, [
    "This synthetic answer is intentionally never spoken or submitted during this case.",
  ]);
  await page.goto(`/interview?session=${prepared.id}`);
  await joinWithDevices(page);
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("IN_PROGRESS");
  await page
    .getByRole("button", { name: "Pause interview", exact: true })
    .click();
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("PAUSED");
  const paused = await session(people.edge, prepared.id);
  expect(
    paused.events.filter((event) => event.role === "LEARNER"),
  ).toHaveLength(0);
  expect(paused.artifacts).toHaveLength(0);
  const before = (await fixture(people)).evaluations;
  const submitted = await write(
    people.edge.api,
    `/interview-studio/sessions/${prepared.id}/actions`,
    {
      clientRequestId: randomUUID(),
      version: paused.version,
      action: "complete_round",
      data: { confirmed: true },
    },
  );
  expect(submitted.status()).toBe(200);
  await expect
    .poll(async () => (await session(people.edge, prepared.id)).status)
    .toBe("COMPLETED");
  const result = (await session(people.edge, prepared.id)).currentRound!
    .evaluation;
  expect(result).toMatchObject({
    available: true,
    outcome: "INSUFFICIENT_EVIDENCE",
    score: null,
    evidenceStatus: "UNASSESSED",
    provenance: "DETERMINISTIC_EVIDENCE",
  });
  expect((await fixture(people)).evaluations).toBe(before);
});

test("all four studio views preserve Paper and Night layouts and show actual experimental credit packs", async ({
  page,
  people,
}) => {
  const grantedBefore = (await wallet(people.owner)).totalGrantedSeconds;
  expect((await wallet(people.owner)).secondsPerCredit).toBe(60);
  const response = await people.owner.api.get(
    "/api/interview-studio/credits/packs",
  );
  expect(response.status()).toBe(200);
  const packs = (await response.json()).items as {
    id: string;
    title: string;
    creditSeconds: number;
    credits: number;
    priceMinor: number;
    currency: string;
    mode: string;
    enabled: boolean;
  }[];
  expect(
    packs
      .filter((p) => p.enabled)
      .map((p) => ({
        id: p.id,
        seconds: p.creditSeconds,
        price: p.priceMinor,
      })),
  ).toEqual([
    { id: "practice-30-test", seconds: 1800, price: 17900 },
    { id: "practice-90-test", seconds: 5400, price: 44900 },
    { id: "practice-240-test", seconds: 14400, price: 99900 },
  ]);
  for (const width of [1440, 390])
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript(
        (mode) => localStorage.setItem("learning-theme", mode),
        theme,
      );
      await page.goto("/interview");
      const nav = page.getByRole("navigation", {
        name: "Interview studio views",
        exact: true,
      });
      for (const view of [
        { id: "setup", name: "New interview" },
        { id: "profile", name: /My profile/ },
        { id: "credits", name: "Interview credits" },
        { id: "history", name: "History & reports" },
      ]) {
        await nav
          .getByRole("button", {
            name: view.name,
            exact: typeof view.name === "string",
          })
          .click();
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expect(
          nav.getByRole("button", {
            name: view.name,
            exact: typeof view.name === "string",
          }),
        ).toHaveAttribute("aria-pressed", "true");
        if (view.id === "credits")
          for (const pack of packs.filter((p) => p.enabled)) {
            const card = page.getByRole("article", {
              name: pack.title,
              exact: true,
            });
            await expect(card).toContainText(String(pack.credits));
            await expect(
              card.locator(".is-credit-offer-price strong"),
            ).toHaveText(
              new Intl.NumberFormat("en-IN", {
                style: "currency",
                currency: pack.currency,
                maximumFractionDigits: 0,
              }).format(pack.priceMinor / 100),
            );
            await expect(card).toContainText("Purchased credits do not expire");
          }
        await shot(page, `studio-${view.id}-${width}-${theme}`);
      }
    }
  const account = page.getByRole("button", {
    name: "Account options",
    exact: true,
  });
  if (!(await account.isVisible()))
    await page
      .getByRole("button", { name: /^(Show|Open) navigation$/ })
      .click();
  await account.click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  const creditsLink = page.getByRole("link", {
    name: "AI credits",
    exact: true,
  });
  await expect(creditsLink).toHaveAttribute(
    "href",
    "/interview?studio=credits",
  );
  await creditsLink.click();
  await expect(page).toHaveURL(`${UI}/interview?studio=credits`);
  await expect(
    page.getByRole("heading", { name: "Interview credits", exact: true }),
  ).toBeVisible();
  expect((await wallet(people.owner)).totalGrantedSeconds).toBe(grantedBefore);
});

test("logging out revokes the real active WebSocket and preserves private work for reauthentication", async ({
  page,
  people,
}) => {
  test.setTimeout(90000);
  const response = await write(people.owner.api, "/interview-studio/sessions", {
    clientRequestId: randomUUID(),
    aiConsent: true,
    setup: {
      category: "TECH",
      blueprintId: "backend-foundations",
      durationMinutes: 5,
      journeyMode: "ROUND",
      selectedRound: 0,
      codingLanguage: "javascript",
    },
  });
  expect(response.status()).toBe(200);
  const prepared = (await response.json()) as LiveSession;
  const retainedCode = "console.log('private retained workspace');\n";
  expect(
    (
      await write(
        people.owner.api,
        `/interview-studio/sessions/${prepared.id}/artifacts/CODE`,
        {
          expectedVersion: 0,
          content: { language: "javascript", code: retainedCode },
        },
        "PUT",
      )
    ).status(),
  ).toBe(200);
  await page.goto(`/interview?session=${prepared.id}`);
  const before = await fixture(people);
  await joinWithDevices(page);
  await expect
    .poll(async () => (await fixture(people)).audioFrames)
    .toBeGreaterThan(before.audioFrames);
  expect((await write(people.owner.api, "/auth/logout")).status()).toBe(200);
  await expect
    .poll(async () => (await fixture(people)).closed)
    .toBeGreaterThan(before.closed);
  await expect(
    page
      .locator(".is-error")
      .filter({ hasText: "Your sign-in session expired" }),
  ).toBeVisible();
  await page.waitForTimeout(1200);
  const stopped = (await fixture(people)).audioFrames;
  await page.waitForTimeout(1000);
  expect((await fixture(people)).audioFrames).toBe(stopped);
  expect(
    (
      await people.owner.api.get(
        `/api/interview-studio/sessions/${prepared.id}`,
      )
    ).status(),
  ).toBe(401);
  expect(
    (
      await people.owner.api.get(
        `/api/interview-studio/sessions/${prepared.id}/report`,
      )
    ).status(),
  ).toBe(401);
  await shot(page, "revoked-active-websocket-desktop-dark");
  expect(
    (
      await write(people.owner.api, "/auth/login", {
        email: people.owner.email,
        password: "SyntheticStudio!2026",
      })
    ).status(),
  ).toBe(200);
  await signIn(page, people.owner);
  await page.goto(`/interview?session=${prepared.id}`);
  await openSavedWorkspace(page);
  await page.getByRole("tab", { name: "Code notebook", exact: true }).click();
  await expectCode(
    await editorInput(
      page.getByRole("region", {
        name: "Interview task workspace",
        exact: true,
      }),
      "Live interview source code",
    ),
    retainedCode,
  );
  const restored = await session(people.owner, prepared.id);
  expect(restored.artifacts.find((a) => a.kind === "CODE")?.content.code).toBe(
    retainedCode,
  );
  expect(["PAUSED", "RECOVERABLE_ERROR", "RECONNECTING"]).toContain(
    restored.status,
  );
});
