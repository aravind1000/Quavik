import {
  expect,
  test as base,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import type {
  Challenge,
  CreatedInvite,
  FriendRecord,
  GamePage,
  GamificationMe,
  Leaderboard,
} from "../src/gamification-types";

type Account = {
  api: APIRequestContext;
  id: string;
  email: string;
  alias: string;
};
type Accounts = {
  owner: Account;
  friend: Account;
  outsider: Account;
  rankOnly: Account[];
  contentIds: string[];
};
type Access = {
  errors: string[];
  rejected: string[];
  ownerId: string | null;
  writes: boolean;
};
const directory = "test-results/gamification";
const isolated = () =>
  process.env.QUAVIK_GAMIFICATION_QA === "true" &&
  process.env.UI_BASE_URL === "http://127.0.0.1:4173" &&
  process.env.QA_API_URL === "http://127.0.0.1:8081";
const test = base.extend<{ access: Access }, { accounts: Accounts }>({
  access: [
    async ({ page, request }, use) => {
      expect(
        isolated(),
        "Gamification writes require exact disposable QA",
      ).toBe(true);
      const config = await request.get("/api/config");
      expect(config.status()).toBe(200);
      expect(await config.json()).toMatchObject({
        name: "Quavik",
        development: true,
      });
      const access: Access = {
        errors: [],
        rejected: [],
        ownerId: null,
        writes: false,
      };
      page.on("pageerror", (error) => access.errors.push(error.message));
      page.on("response", (response) => {
        if (
          response.status() >= 400 &&
          ["script", "stylesheet", "font", "image"].includes(
            response.request().resourceType(),
          )
        )
          access.errors.push(
            `Asset ${response.status()}: ${new URL(response.url()).pathname}`,
          );
      });
      await page.route("**/api/**", (route) => {
        const request = route.request(),
          url = new URL(request.url());
        if (url.origin !== "http://127.0.0.1:4173") {
          access.rejected.push(`Unexpected API origin ${url.origin}`);
          return route.abort("blockedbyclient");
        }
        if (["GET", "HEAD", "OPTIONS"].includes(request.method()))
          return route.continue();
        if (
          access.ownerId &&
          request.method() === "POST" &&
          url.pathname === "/api/rewards/sync"
        )
          return route.continue();
        if (
          access.ownerId &&
          request.method() === "POST" &&
          url.pathname === "/api/friends/invites/preview"
        )
          return route.continue();
        if (
          access.ownerId &&
          access.writes &&
          ((request.method() === "PUT" &&
            url.pathname === "/api/gamification/preferences") ||
            (request.method() === "POST" &&
              /^\/api\/friends\/invites(?:\/(?:accept|[a-f0-9-]{36}\/revoke))?$/.test(
                url.pathname,
              )) ||
            (request.method() === "DELETE" &&
              /^\/api\/friends\/[a-f0-9-]{36}$/.test(url.pathname)) ||
            (request.method() === "POST" &&
              /^\/api\/challenges(?:\/[a-f0-9-]{36}\/(?:accept|decline|cancel|refresh))?$/.test(
                url.pathname,
              )))
        )
          return route.continue();
        access.rejected.push(`${request.method()} ${url.pathname}`);
        return route.abort("blockedbyclient");
      });
      await use(access);
      expect(access.errors, "Unfiltered JavaScript and asset failures").toEqual(
        [],
      );
      expect(
        access.rejected,
        "Only approved synthetic-account writes are allowed",
      ).toEqual([]);
    },
    { auto: true },
  ],
  accounts: [
    async ({ playwright }, use) => {
      expect(isolated()).toBe(true);
      const contexts: APIRequestContext[] = [],
        accounts: Account[] = [];
      const nonce = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
      try {
        for (const role of [
          "owner",
          "friend",
          "outsider",
          "rankone",
          "ranktwo",
        ]) {
          const api = await playwright.request.newContext({
            baseURL: "http://127.0.0.1:8081",
          });
          contexts.push(api);
          const config = await api.get("/api/config");
          expect(await config.json()).toMatchObject({
            name: "Quavik",
            development: true,
          });
          const email = `gamification-${role}-${nonce}@example.test`,
            password = "GamificationJourney!2026";
          const registration = await mutate(api, "/auth/register", {
            email,
            password,
            displayName: `Synthetic Gamification ${role}`,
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
          accounts.push({
            api,
            id,
            email,
            alias: `qa_${role}_${nonce.slice(-10)}`,
          });
        }
        const catalogue = await accounts[0].api.get(
          "/api/catalogue?kind=DSA&access=FREE&size=100",
        );
        expect(catalogue.status()).toBe(200);
        const contentIds = (
          (await catalogue.json()).items as { id: string }[]
        ).map((item) => item.id);
        expect(contentIds.length).toBeGreaterThanOrEqual(4);
        await use({
          owner: accounts[0],
          friend: accounts[1],
          outsider: accounts[2],
          rankOnly: accounts.slice(3),
          contentIds,
        });
      } finally {
        for (const api of contexts) await api.dispose();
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
  "Requires QUAVIK_GAMIFICATION_QA and exact disposable origins",
);

async function mutate(
  api: APIRequestContext,
  path: string,
  data: unknown = {},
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
async function signIn(page: Page, account: Account, access: Access) {
  expect(isolated()).toBe(true);
  await page.context().addCookies((await account.api.storageState()).cookies);
  const response = await page.request.get("/api/auth/me");
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({
    id: account.id,
    email: account.email,
  });
  access.ownerId = account.id;
}
async function capture(page: Page, name: string) {
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: `${directory}/${name}.png`,
    animations: "disabled",
    fullPage: false,
    mask: [page.locator('[data-sensitive="invite-link"]')],
  });
}
async function contained(locator: Locator, width: number, height: number) {
  const bounds = await locator.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height + 1);
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}

async function me(account: Account): Promise<GamificationMe> {
  const response = await account.api.get("/api/gamification/me");
  expect(response.status()).toBe(200);
  return response.json();
}
async function ranking(
  account: Account,
  period = "MONTH",
  scope = "GLOBAL",
): Promise<Leaderboard> {
  const response = await account.api.get(
    `/api/gamification/leaderboard?period=${period}&scope=${scope}&size=50`,
  );
  expect(response.status()).toBe(200);
  return response.json();
}
async function saveAlias(account: Account, optedIn: boolean) {
  const current = await me(account);
  const response = await mutate(
    account.api,
    "/gamification/preferences",
    {
      expectedVersion: current.preferences.version,
      alias: account.alias,
      optedIn,
      equippedTitle: null,
    },
    "PUT",
  );
  expect(response.status()).toBe(200);
  return response.json() as Promise<GamificationMe>;
}
async function qualify(account: Account, contentId: string) {
  const response = await mutate(account.api, `/progress/${contentId}`, {
    status: "SELF_COMPLETED",
  });
  expect(response.status()).toBe(200);
}
async function getJson<T>(account: Account, path: string): Promise<T> {
  const response = await account.api.get("/api" + path);
  expect(response.status(), path).toBe(200);
  return response.json();
}
async function ensureAlias(account: Account) {
  if (!(await me(account)).preferences.alias) await saveAlias(account, false);
}
async function ensureFriend(owner: Account, friend: Account) {
  await ensureAlias(owner);
  await ensureAlias(friend);
  const current = await getJson<GamePage<FriendRecord>>(
    owner,
    "/friends?size=50",
  );
  const existing = current.items.find(
    (item) => item.friend.alias === friend.alias,
  );
  if (existing) return existing;
  const creation = await mutate(owner.api, "/friends/invites", {
    expiresInDays: 1,
  });
  expect(creation.status()).toBe(200);
  const invitation = (await creation.json()) as CreatedInvite;
  const acceptance = await mutate(friend.api, "/friends/invites/accept", {
    token: invitation.token,
  });
  expect(acceptance.status()).toBe(200);
  const friends = await getJson<GamePage<FriendRecord>>(
    owner,
    "/friends?size=50",
  );
  return friends.items.find((item) => item.friend.alias === friend.alias)!;
}
function challengeCard(page: Page, challenge: Challenge) {
  return page.getByRole("article", { name: challenge.title, exact: true });
}
async function createChallengeInUi(
  page: Page,
  friendship: FriendRecord,
  mode: "DUEL" | "COOPERATIVE",
  title: string,
  goal = 1,
) {
  await page.goto("/gamification?tab=challenges");
  const form = page.locator(".qg-challenge-create");
  await form.locator("summary").click();
  await form
    .getByRole("textbox", { name: "Challenge title", exact: true })
    .fill(title);
  await expect(
    form.getByRole("combobox", { name: "Challenge friend", exact: true }),
  ).toContainText(friendship.friend.alias);
  await form
    .getByRole("combobox", { name: "Challenge friend", exact: true })
    .selectOption(friendship.id);
  await form
    .getByRole("combobox", { name: "Challenge mode", exact: true })
    .selectOption(mode);
  await form
    .getByRole("spinbutton", { name: "Duration in days", exact: true })
    .fill("2");
  await form
    .getByRole("spinbutton", { name: "Study-day goal", exact: true })
    .fill(String(goal));
  const pending = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/challenges",
  );
  await form
    .getByRole("button", { name: "Send challenge", exact: true })
    .click();
  const response = await pending;
  expect(response.status()).toBe(200);
  const record = (await response.json()) as Challenge;
  await expect(challengeCard(page, record)).toBeVisible();
  return {
    record,
    body: response.request().postDataJSON() as Record<string, unknown>,
  };
}
async function createChallenge(
  owner: Account,
  friendship: FriendRecord,
  mode: "DUEL" | "COOPERATIVE",
  title: string,
) {
  const response = await mutate(owner.api, "/challenges", {
    friendshipId: friendship.id,
    mode,
    durationDays: 2,
    goalDays: 1,
    clientRequestId: crypto.randomUUID(),
    title,
  });
  expect(response.status()).toBe(200);
  return response.json() as Promise<Challenge>;
}
function tabs(page: Page) {
  return page.getByRole("navigation", {
    name: "Gamification sections",
    exact: true,
  });
}

test("private participation is explicit, genuine five-coin scores tie and public rows omit identities", async ({
  page,
  request,
  accounts,
  access,
}) => {
  for (const path of [
    "/api/gamification/me",
    "/api/gamification/leaderboard",
    "/api/friends",
    "/api/challenges",
  ])
    expect((await request.get(path)).status(), path).toBe(401);
  for (const account of [accounts.owner, accounts.friend, accounts.outsider]) {
    const initial = await me(account);
    expect(initial.preferences).toMatchObject({
      alias: "",
      optedIn: false,
      version: 0,
      equippedTitle: null,
    });
    expect(initial.globalRank).toBeNull();
    expect(initial.totalCoins).toBe(0);
  }
  await qualify(accounts.friend, accounts.contentIds[0]);
  const synced = await mutate(accounts.friend.api, "/rewards/sync");
  expect(synced.status()).toBe(200);
  expect(await synced.json()).toMatchObject({ balance: 5, awardedCoins: 5 });
  await saveAlias(accounts.friend, true);
  await qualify(accounts.owner, accounts.contentIds[0]);
  await signIn(page, accounts.owner, access);
  access.writes = true;
  await page.goto("/gamification");
  await expect(
    page.getByRole("button", { name: "Quavik coins: 5", exact: true }),
  ).toBeVisible();
  const preferences = page.getByRole("region", {
    name: "Public participation preferences",
    exact: true,
  });
  const consent = preferences.getByRole("checkbox", {
    name: "Show my alias and score on public leaderboards",
    exact: true,
  });
  await expect(consent).not.toBeChecked();
  expect(
    (await ranking(accounts.friend)).entries.some(
      (entry) => entry.alias === accounts.owner.alias,
    ),
  ).toBe(false);
  await preferences
    .getByRole("textbox", { name: "Public alias", exact: true })
    .fill(accounts.owner.alias);
  await consent.check();
  await preferences
    .getByRole("button", { name: "Save participation", exact: true })
    .click();
  await expect
    .poll(async () => (await me(accounts.owner)).preferences.optedIn)
    .toBe(true);
  const board = await ranking(accounts.owner);
  const owner = board.entries.find(
    (entry) => entry.alias === accounts.owner.alias,
  )!;
  const friend = board.entries.find(
    (entry) => entry.alias === accounts.friend.alias,
  )!;
  expect(owner).toMatchObject({ score: 5, studyDays: 1, isMe: true });
  expect(friend).toMatchObject({ score: 5, studyDays: 1, isMe: false });
  expect(owner.rank).toBe(friend.rank);
  expect(board.own).toEqual(owner);
  for (const period of ["MONTH", "ALL_TIME"]) {
    const data = await ranking(accounts.owner, period);
    const serialized = JSON.stringify(data);
    for (const account of [
      accounts.owner,
      accounts.friend,
      accounts.outsider,
    ]) {
      expect(serialized).not.toContain(account.email);
      expect(serialized).not.toContain(account.id);
    }
    expect(
      data.entries.some((entry) => entry.alias === accounts.outsider.alias),
    ).toBe(false);
  }
  await expect(page.locator(".qg-own")).toContainText(accounts.owner.alias);
  await expect(page.locator(".qg-own")).toContainText(`#${owner.rank}`);
  await capture(page, "leaderboard-tied-real-coins-desktop");
  await page
    .getByRole("combobox", { name: "Ranking period", exact: true })
    .selectOption("ALL_TIME");
  await expect(page).toHaveURL(/period=ALL_TIME/);
  await expect(
    page.getByRole("region", { name: "Leaderboard table", exact: true }),
  ).toContainText(accounts.friend.alias);
  await consent.uncheck();
  await preferences
    .getByRole("button", { name: "Save participation", exact: true })
    .click();
  await expect
    .poll(async () =>
      (await ranking(accounts.friend)).entries.some(
        (entry) => entry.alias === accounts.owner.alias,
      ),
    )
    .toBe(false);
  const profile = await (
    await accounts.owner.api.get("/api/profile/me")
  ).json();
  expect(
    profile.profile.isPublic,
    "Leaderboard consent does not publish the profile",
  ).toBe(false);
  await consent.check();
  await preferences
    .getByRole("button", { name: "Save participation", exact: true })
    .click();
  await expect
    .poll(async () => (await me(accounts.owner)).preferences.optedIn)
    .toBe(true);
  await tabs(page)
    .getByRole("button", { name: "Trophies", exact: true })
    .click();
  await expect(
    page.getByRole("region", {
      name: "Earned and upcoming trophies",
      exact: true,
    }),
  ).not.toContainText("Recorded from your learning ledger.");
  expect(
    (await me(accounts.owner)).trophies.every((item) => !item.earned),
  ).toBe(true);
});

test("private invitation requires explicit acceptance, is single-use and can be revoked or removed", async ({
  page,
  accounts,
  access,
}) => {
  await ensureAlias(accounts.owner);
  await ensureAlias(accounts.friend);
  await signIn(page, accounts.owner, access);
  access.writes = true;
  await page.goto("/gamification?tab=friends");
  await expect(
    page.getByRole("heading", {
      name: "Good company. No public directory.",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Invite link expiry", exact: true })
    .selectOption("1");
  const response = page.waitForResponse(
    (item) =>
      item.request().method() === "POST" &&
      new URL(item.url()).pathname === "/api/friends/invites",
  );
  await page
    .getByRole("button", { name: "Create invitation link", exact: true })
    .click();
  const createdResponse = await response;
  expect(createdResponse.status()).toBe(200);
  const created = (await createdResponse.json()) as CreatedInvite;
  expect(typeof created.token).toBe("string");
  const history = await getJson<GamePage<Record<string, unknown>>>(
    accounts.owner,
    "/friends/invites",
  );
  expect(JSON.stringify(history).includes(created.token)).toBe(false);
  expect(
    history.items.every(
      (item) =>
        !Object.keys(item).some((key) => /token|hash|account|email/i.test(key)),
    ),
  ).toBe(true);
  expect(
    (
      await mutate(accounts.owner.api, "/friends/invites/accept", {
        token: created.token,
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await mutate(accounts.owner.api, "/friends/invites/preview", {
        token: created.token,
      })
    ).status(),
  ).toBe(200);
  await capture(page, "owner-created-private-invitation-masked");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Hide invitation link", exact: true })
    .click();
  await signIn(page, accounts.friend, access);
  await page.goto(created.href);
  await expect(
    page.getByRole("heading", {
      name: "A private friend invitation.",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Accept invitation", exact: true }),
  ).toBeEnabled();
  expect(
    (await getJson<GamePage<FriendRecord>>(accounts.friend, "/friends")).total,
  ).toBe(0);
  await capture(page, "recipient-invitation-preview");
  await page
    .getByRole("button", { name: "Accept invitation", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "You are now connected with" }),
  ).toBeVisible();
  const friends = await getJson<GamePage<FriendRecord>>(
    accounts.owner,
    "/friends",
  );
  const friendship = friends.items.find(
    (item) => item.friend.alias === accounts.friend.alias,
  )!;
  expect(friendship).toBeDefined();
  const circle = await ranking(accounts.friend, "MONTH", "FRIENDS");
  expect(
    circle.entries.every((entry) =>
      [accounts.owner.alias, accounts.friend.alias].includes(entry.alias),
    ),
  ).toBe(true);
  if (
    (await me(accounts.friend)).preferences.optedIn &&
    (await me(accounts.owner)).preferences.optedIn
  ) {
    expect(circle.entries.map((entry) => entry.alias).sort()).toEqual(
      [accounts.owner.alias, accounts.friend.alias].sort(),
    );
    await page.goto("/gamification");
    await page
      .getByRole("combobox", { name: "Ranking circle", exact: true })
      .selectOption("FRIENDS");
    await expect(page).toHaveURL(/scope=FRIENDS/);
    await expect(
      page.getByRole("region", { name: "Leaderboard table", exact: true }),
    ).toContainText(accounts.owner.alias);
    await capture(page, "friends-ranking-only-consenting-peers");
  }
  expect(
    (
      await mutate(accounts.friend.api, "/friends/invites/accept", {
        token: created.token,
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await mutate(accounts.outsider.api, "/friends/invites/preview", {
        token: created.token,
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await mutate(
        accounts.outsider.api,
        `/friends/${friendship.id}`,
        undefined,
        "DELETE",
      )
    ).status(),
  ).toBe(404);
  await signIn(page, accounts.owner, access);
  await page.goto("/gamification?tab=friends");
  const secondResponse = page.waitForResponse(
    (item) =>
      item.request().method() === "POST" &&
      new URL(item.url()).pathname === "/api/friends/invites",
  );
  await page
    .getByRole("button", { name: "Create invitation link", exact: true })
    .click();
  const second = (await (await secondResponse).json()) as CreatedInvite;
  expect(
    (
      await mutate(
        accounts.outsider.api,
        `/friends/invites/${second.invite.id}/revoke`,
      )
    ).status(),
  ).toBe(404);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", {
      name: `Revoke invitation ${second.invite.id.slice(0, 8)}`,
      exact: true,
    })
    .click();
  expect(
    (
      await mutate(accounts.friend.api, "/friends/invites/preview", {
        token: second.token,
      })
    ).status(),
  ).toBe(404);
  await expect(page.locator('[data-sensitive="invite-link"]')).toHaveCount(0);
  const accepted = page.getByRole("region", {
    name: "Accepted friends",
    exact: true,
  });
  await expect(accepted).toContainText(accounts.friend.alias);
  await capture(page, "accepted-friend-private-circle");
  page.once("dialog", (dialog) => dialog.accept());
  await accepted
    .getByRole("button", {
      name: `Remove friend ${accounts.friend.alias}`,
      exact: true,
    })
    .click();
  await expect(accepted).toContainText("No accepted friends yet.");
  expect(
    (await getJson<GamePage<FriendRecord>>(accounts.owner, "/friends")).total,
  ).toBe(0);
  expect(
    (await getJson<GamePage<FriendRecord>>(accounts.friend, "/friends")).total,
  ).toBe(0);
});

test("accepted duel counts only new server-held activity and prevents score, ownership and replay attacks", async ({
  page,
  accounts,
  access,
}) => {
  const friendship = await ensureFriend(accounts.owner, accounts.friend);
  await qualify(accounts.owner, accounts.contentIds[0]);
  await qualify(accounts.friend, accounts.contentIds[0]);
  await signIn(page, accounts.owner, access);
  access.writes = true;
  const { record: pending, body } = await createChallengeInUi(
    page,
    friendship,
    "DUEL",
    `QA duel ${Date.now()}`,
  );
  expect(pending).toMatchObject({
    mode: "DUEL",
    status: "PENDING",
    startedAt: null,
    winnerPublicId: null,
  });
  const repeat = await mutate(accounts.owner.api, "/challenges", body);
  expect(repeat.status()).toBe(200);
  expect((await repeat.json()).id).toBe(pending.id);
  for (const [label, invalid] of [
    ["client score", { ...body, score: 999 }],
    ["client winner", { ...body, winnerId: accounts.owner.id }],
    ["duration integer overflow", { ...body, durationDays: 2147483648 }],
    ["duration numeric string", { ...body, durationDays: "2" }],
    ["duration decimal", { ...body, durationDays: 2.5 }],
    ["goal outside bounds", { ...body, goalDays: 15 }],
  ] as const)
    expect(
      (await mutate(accounts.owner.api, "/challenges", invalid)).status(),
      label,
    ).toBe(400);
  expect(
    (
      await accounts.owner.api.post(`/api/challenges/${pending.id}/accept`, {
        data: {},
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await mutate(accounts.owner.api, `/challenges/${pending.id}/accept`)
    ).status(),
  ).toBe(409);
  expect(
    (await accounts.outsider.api.get(`/api/challenges/${pending.id}`)).status(),
  ).toBe(404);
  expect(
    (
      await mutate(accounts.outsider.api, `/challenges/${pending.id}/accept`)
    ).status(),
  ).toBe(404);
  await signIn(page, accounts.friend, access);
  await page.goto("/gamification?tab=challenges");
  await challengeCard(page, pending)
    .getByRole("button", { name: "Accept challenge", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await getJson<Challenge>(accounts.owner, `/challenges/${pending.id}`))
          .status,
    )
    .toBe("ACTIVE");
  const active = await getJson<Challenge>(
    accounts.owner,
    `/challenges/${pending.id}`,
  );
  expect(active.startedAt).not.toBeNull();
  expect(active.participants.map((person) => person.studyDays)).toEqual([0, 0]);
  expect(active.winnerPublicId).toBeNull();
  expect(
    (
      await mutate(accounts.friend.api, `/challenges/${pending.id}/accept`)
    ).status(),
  ).toBe(409);
  const beforeWallet = await getJson<{ balance: number; total: number }>(
    accounts.owner,
    "/rewards",
  );
  await qualify(accounts.owner, accounts.contentIds[1]);
  await challengeCard(page, pending)
    .getByRole("button", { name: "Refresh progress", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await getJson<Challenge>(accounts.owner, `/challenges/${pending.id}`)
        ).participants.find((person) => person.alias === accounts.owner.alias)
          ?.studyDays,
    )
    .toBe(1);
  const ownerOnly = await getJson<Challenge>(
    accounts.owner,
    `/challenges/${pending.id}`,
  );
  expect(
    ownerOnly.participants.find(
      (person) => person.alias === accounts.friend.alias,
    )?.studyDays,
  ).toBe(0);
  expect(ownerOnly).toMatchObject({
    status: "ACTIVE",
    winnerPublicId: null,
    settled: false,
  });
  await qualify(accounts.friend, accounts.contentIds[2]);
  await challengeCard(page, pending)
    .getByRole("button", { name: "Refresh progress", exact: true })
    .click();
  await expect
    .poll(async () =>
      (
        await getJson<Challenge>(accounts.owner, `/challenges/${pending.id}`)
      ).participants.every((person) => person.studyDays === 1),
    )
    .toBe(true);
  const equal = await getJson<Challenge>(
    accounts.owner,
    `/challenges/${pending.id}`,
  );
  expect(equal).toMatchObject({
    status: "ACTIVE",
    winnerPublicId: null,
    settled: false,
  });
  expect(equal.participants.every((person) => person.goalReached)).toBe(true);
  await expect(challengeCard(page, pending)).toContainText(
    "No early winner is declared.",
  );
  await capture(page, "active-duel-real-study-evidence");
  const afterWallet = await getJson<{ balance: number; total: number }>(
    accounts.owner,
    "/rewards",
  );
  expect(afterWallet.balance).toBe(beforeWallet.balance);
  expect(afterWallet.total).toBe(beforeWallet.total);
});

test("together uses combined participant dates while pending challenges can be declined or cancelled", async ({
  page,
  accounts,
  access,
}) => {
  const friendship = await ensureFriend(accounts.owner, accounts.friend);
  await signIn(page, accounts.owner, access);
  access.writes = true;
  const { record: together } = await createChallengeInUi(
    page,
    friendship,
    "COOPERATIVE",
    `QA together ${Date.now()}`,
    2,
  );
  const accepted = await mutate(
    accounts.friend.api,
    `/challenges/${together.id}/accept`,
  );
  expect(accepted.status()).toBe(200);
  expect(
    (await accepted.json()).participants.every(
      (person: { studyDays: number }) => person.studyDays === 0,
    ),
  ).toBe(true);
  await qualify(accounts.owner, accounts.contentIds[3]);
  await qualify(accounts.friend, accounts.contentIds[3]);
  await page.reload();
  await challengeCard(page, together)
    .getByRole("button", { name: "Refresh progress", exact: true })
    .click();
  await expect
    .poll(async () =>
      (
        await getJson<Challenge>(accounts.owner, `/challenges/${together.id}`)
      ).participants.reduce((sum, person) => sum + person.studyDays, 0),
    )
    .toBe(2);
  const snapshot = await getJson<Challenge>(
    accounts.owner,
    `/challenges/${together.id}`,
  );
  expect(snapshot).toMatchObject({
    mode: "COOPERATIVE",
    status: "ACTIVE",
    winnerPublicId: null,
    settled: false,
  });
  expect(snapshot.participants.every((person) => person.goalReached)).toBe(
    true,
  );
  await capture(page, "active-together-shared-goal-no-early-result");
  const cancellation = await createChallenge(
    accounts.owner,
    friendship,
    "DUEL",
    `QA cancel ${Date.now()}`,
  );
  const decline = await createChallenge(
    accounts.owner,
    friendship,
    "DUEL",
    `QA decline ${Date.now()}`,
  );
  await page.reload();
  page.once("dialog", (dialog) => dialog.accept());
  await challengeCard(page, cancellation)
    .getByRole("button", { name: "Cancel challenge", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await getJson<Challenge>(
            accounts.owner,
            `/challenges/${cancellation.id}`,
          )
        ).status,
    )
    .toBe("CANCELLED");
  await signIn(page, accounts.friend, access);
  await page.goto("/gamification?tab=challenges");
  await challengeCard(page, decline)
    .getByRole("button", { name: "Decline challenge", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await getJson<Challenge>(accounts.owner, `/challenges/${decline.id}`))
          .status,
    )
    .toBe("DECLINED");
  expect(
    (
      await mutate(accounts.owner.api, `/challenges/${decline.id}/accept`)
    ).status(),
  ).toBe(409);
  expect(
    (
      await mutate(accounts.outsider.api, `/challenges/${together.id}/refresh`)
    ).status(),
  ).toBe(404);
  const invalidScore = await mutate(
    accounts.friend.api,
    `/challenges/${together.id}/refresh`,
    { score: 999 },
  );
  expect(invalidScore.status()).toBe(400);
  await page
    .getByRole("combobox", { name: "Challenge view", exact: true })
    .selectOption("HISTORY");
  await expect(challengeCard(page, decline)).toContainText("declined");
  await expect(challengeCard(page, cancellation)).toContainText("cancelled");
  await capture(page, "private-challenge-decline-cancel-history");
  expect((await me(accounts.outsider)).totalCoins).toBe(0);
});

test("five explicit aliases appear from genuine one-date ledger awards with equal-height tied podium places", async ({
  page,
  accounts,
  access,
}) => {
  for (const account of [accounts.outsider, ...accounts.rankOnly]) {
    await qualify(account, accounts.contentIds[0]);
    const response = await mutate(account.api, "/rewards/sync");
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({
      balance: 5,
      awardedCoins: 5,
    });
    await saveAlias(account, true);
  }
  const board = await ranking(accounts.owner);
  const aliases = [
    accounts.owner,
    accounts.friend,
    accounts.outsider,
    ...accounts.rankOnly,
  ].map((account) => account.alias);
  const actual = board.entries.filter((entry) => aliases.includes(entry.alias));
  expect(actual).toHaveLength(5);
  expect(
    actual.every((entry) => entry.score === 5 && entry.studyDays === 1),
  ).toBe(true);
  expect(new Set(actual.map((entry) => entry.rank)).size).toBe(1);
  const serialized = JSON.stringify(board);
  for (const account of [
    accounts.owner,
    accounts.friend,
    accounts.outsider,
    ...accounts.rankOnly,
  ]) {
    expect(serialized).not.toContain(account.id);
    expect(serialized).not.toContain(account.email);
  }
  await signIn(page, accounts.owner, access);
  await page.goto("/gamification");
  const podium = page.locator(".qg-podium");
  await expect(podium.getByRole("article")).toHaveCount(5);
  const heights = await podium
    .locator(".qg-podium-place > div")
    .evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().height),
    );
  expect(heights).toHaveLength(5);
  expect(heights.every((height) => height > 0)).toBe(true);
  expect(
    Math.max(...heights) - Math.min(...heights),
    "Equal ranks must not invent different podium performance heights",
  ).toBeLessThanOrEqual(1);
  await capture(page, "five-real-equal-rank-podium");
});

for (const width of [1920, 1440, 390, 320]) {
  for (const theme of ["light", "dark"] as const) {
    test(`leaderboard and coin overview fit ${width}px ${theme}`, async ({
      page,
      accounts,
      access,
    }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript(
        (initialTheme) => localStorage.setItem("learning-theme", initialTheme),
        theme,
      );
      await signIn(page, accounts.outsider, access);
      const status = await me(accounts.outsider);
      await page.goto("/gamification");
      await expect(
        page.getByRole("heading", {
          name: "A little friendly momentum.",
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("region", { name: "Coin leaderboard", exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("region", {
          name: "Public participation preferences",
          exact: true,
        }),
      ).toBeVisible();
      for (const label of [
        "Leaderboard",
        "Trophies",
        "Titles",
        "Friends",
        "Challenges",
      ])
        await expect(
          tabs(page).getByRole("button", { name: label, exact: true }),
        ).toBeVisible();
      await noOverflow(page);
      if (width === 1440 || width === 320)
        await expect(
          page.locator(".qg-podium").getByRole("article"),
        ).toHaveCount(5);
      await capture(page, `leaderboard-${width}-${theme}`);
      const coins = page.getByRole("button", {
        name: `Quavik coins: ${status.totalCoins}`,
        exact: true,
      });
      await expect(coins).toBeVisible();
      await coins.click();
      const popup = page.getByRole("dialog", {
        name: "Your Quavik Coins",
        exact: true,
      });
      await expect(popup).toBeVisible();
      await contained(popup, width, 1000);
      await expect(
        popup.getByRole("button", { name: "Close coin overview", exact: true }),
      ).toBeFocused();
      await capture(page, `coin-overview-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(popup).toHaveCount(0);
      await expect(coins).toBeFocused();
      await tabs(page)
        .getByRole("button", { name: "Friends", exact: true })
        .click();
      await expect(page).toHaveURL(/tab=friends/);
      await expect(
        page.getByRole("region", {
          name: "Your private friend circle",
          exact: true,
        }),
      ).toBeVisible();
      await noOverflow(page);
      await capture(page, `friends-${width}-${theme}`);
      await tabs(page)
        .getByRole("button", { name: "Challenges", exact: true })
        .click();
      await expect(page).toHaveURL(/tab=challenges/);
      await expect(
        page.getByText("Create a study challenge", { exact: true }),
      ).toBeVisible();
      await noOverflow(page);
      await capture(page, `challenges-${width}-${theme}`);
    });
  }
}
