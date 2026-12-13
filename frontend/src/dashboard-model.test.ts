import { describe, expect, it } from "vitest";
import {
  dashboardLearningHref,
  dashboardRecommendation,
  dashboardSubjectCards,
  dashboardTopicCards,
  plannedTaskCards,
  publishedProgressSummary,
  auxiliaryPlannerLink,
  type DashboardContent,
} from "./dashboard-model";

function item(
  id: string,
  patch: Partial<DashboardContent> = {},
): DashboardContent {
  return {
    id,
    kind: "DSA",
    title: `Title for ${id}`,
    topic: "Arrays",
    difficulty: "Easy",
    minutes: 20,
    access: "FREE",
    version: 1,
    summary: "Original exercise",
    ...patch,
  };
}

describe("honest published dashboard progress", () => {
  it("sums published-topic records rather than broader private counts or unweighted percentages", () => {
    const summary = publishedProgressSummary(
      {
        completed: 900,
        verified: 800,
        topics: [
          { topic: "Arrays", completed: 1, total: 2 },
          { topic: "SQL", completed: 2, total: 8 },
        ],
      },
      true,
    );
    expect(summary).toMatchObject({
      known: true,
      completed: 3,
      total: 10,
      remaining: 7,
      percent: 30,
      invalid: false,
    });
    expect(summary.topics.map((row) => row.percent)).toEqual([50, 25]);
    expect(summary.explanation).toContain("earlier edition");
    expect(summary.explanation).toContain("not current-edition mastery");
    expect(summary.explanation).toContain("self-marks");
  });

  it("keeps guest, loading and genuine zero activity distinct", () => {
    const privateData = {
      topics: [{ topic: "Arrays", completed: 1, total: 1 }],
    };
    expect(publishedProgressSummary(privateData, false)).toMatchObject({
      known: false,
      completed: null,
      total: null,
      percent: null,
      topics: [],
    });
    expect(publishedProgressSummary(undefined, true)).toMatchObject({
      known: false,
      invalid: false,
    });
    expect(publishedProgressSummary({ topics: [] }, true)).toMatchObject({
      known: true,
      completed: 0,
      total: 0,
      remaining: 0,
      percent: 0,
    });
  });

  it("rejects malformed aggregates instead of making a plausible partial ring", () => {
    const valid = { topic: "Arrays", completed: 1, total: 2 };
    const invalidRows = [
      { ...valid, completed: 3 },
      { ...valid, completed: -1 },
      { ...valid, completed: "1" },
      { ...valid, total: 2.5 },
      { ...valid, total: Number.POSITIVE_INFINITY },
      { ...valid, topic: " " },
      null,
    ];
    for (const row of invalidRows)
      expect(
        publishedProgressSummary({ topics: [valid, row] }, true),
      ).toMatchObject({
        known: false,
        invalid: true,
        percent: null,
        topics: [],
      });
    expect(
      publishedProgressSummary({ topics: [valid, valid] }, true).invalid,
    ).toBe(true);
    expect(
      publishedProgressSummary({ topics: Array(1001).fill(valid) }, true)
        .invalid,
    ).toBe(true);
    expect(
      publishedProgressSummary(
        {
          topics: [
            { topic: "A", completed: 0, total: 600_000 },
            { topic: "B", completed: 0, total: 600_000 },
          ],
        },
        true,
      ).invalid,
    ).toBe(true);
  });
});

describe("published subject and topic metadata", () => {
  it("keeps four actual subject routes and only totals authored durations for a complete catalogue", () => {
    const catalogue = [
      item("dsa-window-sum"),
      item("sql-quiet-customers", { kind: "SQL", topic: "Joins", minutes: 30 }),
      item("design-cache", { kind: "DESIGN", topic: "Design", minutes: 45 }),
      item("the-last-seat", {
        kind: "INCIDENT",
        topic: "Concurrency",
        minutes: 90,
      }),
    ];
    const cards = dashboardSubjectCards({
      items: catalogue,
      total: 4,
      page: 0,
    });
    expect(cards.map(({ kind, href }) => ({ kind, href }))).toEqual([
      { kind: "DSA", href: "/dsa" },
      { kind: "SQL", href: "/sql" },
      { kind: "DESIGN", href: "/design" },
      { kind: "INCIDENT", href: "/labs" },
    ]);
    expect(cards.map(({ itemCount, minutes }) => [itemCount, minutes])).toEqual(
      [
        [1, 20],
        [1, 30],
        [1, 45],
        [1, 90],
      ],
    );
    expect(
      cards.every((card) => card.catalogueComplete && card.durationKnown),
    ).toBe(true);
    expect(cards[0]).not.toHaveProperty("completed");
    expect(cards[0]).not.toHaveProperty("verified");
  });

  it("separates missing, partial, unknown duration and empty subject states", () => {
    expect(dashboardSubjectCards(undefined)[0]).toMatchObject({
      itemCount: null,
      minutes: null,
      catalogueLoaded: false,
      catalogueComplete: false,
    });
    const one = item("dsa-window-sum");
    expect(
      dashboardSubjectCards({ items: [one], total: 20, page: 0 })[0],
    ).toMatchObject({
      itemCount: 1,
      knownMinutes: 20,
      minutes: null,
      catalogueComplete: false,
    });
    expect(dashboardSubjectCards([one])[0].minutes).toBeNull();
    expect(dashboardSubjectCards([one], { catalogueTotal: 1 })[0].minutes).toBe(
      20,
    );
    expect(
      dashboardSubjectCards({ items: [one], total: 1, page: 1 })[0].minutes,
    ).toBeNull();
    expect(
      dashboardSubjectCards([item("dsa-window-sum", { minutes: -1 })], {
        catalogueTotal: 1,
      })[0],
    ).toMatchObject({
      itemCount: 1,
      minutes: null,
      knownMinutes: 0,
      durationKnown: false,
    });
    expect(dashboardSubjectCards([], { catalogueTotal: 0 })[0]).toMatchObject({
      itemCount: 0,
      minutes: 0,
      durationKnown: true,
      catalogueComplete: true,
    });
  });

  it("excludes unpublished, retired and invalid records, deduplicates stable editions and does not overstate full coverage", () => {
    const cards = dashboardSubjectCards({
      items: [
        item("dsa-window-sum", { minutes: 90 }),
        item("dsa-window-sum", { version: 2, minutes: 25 }),
        { ...item("draft-item"), publication: "DRAFT" },
        { ...item("archived-item"), publication: "ARCHIVED" },
        item("lesson-collections", { kind: "LESSON" }),
        item("../unsafe-id"),
      ],
      total: 6,
    });
    expect(cards[0]).toMatchObject({
      itemCount: 1,
      knownMinutes: 25,
      minutes: null,
      catalogueComplete: false,
    });
    expect(cards.slice(1).every((card) => card.itemCount === 0)).toBe(true);
  });

  it("only matches topic progress to a complete corresponding scope", () => {
    const catalogue = [
      item("dsa-window-sum"),
      item("dsa-pair-gap", { minutes: 35 }),
    ];
    const topics = [{ topic: "Arrays", completed: 1, total: 2 }];
    expect(
      dashboardTopicCards(catalogue, topics, {
        authenticated: true,
        catalogueTotal: 2,
      })[0],
    ).toMatchObject({ completed: 1, percent: 50, total: 2, minutes: 55 });
    for (const options of [
      { authenticated: false, catalogueTotal: 2 },
      { authenticated: true, catalogueTotal: 20 },
    ])
      expect(
        dashboardTopicCards(catalogue, topics, options)[0].completed,
      ).toBeNull();
    expect(
      dashboardTopicCards(
        catalogue,
        [{ topic: "Arrays", completed: 1, total: 3 }],
        { authenticated: true, catalogueTotal: 2 },
      )[0].completed,
    ).toBeNull();
  });
});

describe("safe dashboard learning links", () => {
  const catalogue = [
    item("dsa-window-sum"),
    item("the-last-seat", { kind: "INCIDENT" }),
    item("paid-incident", { kind: "INCIDENT", access: "PACK", locked: true }),
    item("unlocked-incident", {
      kind: "INCIDENT",
      access: "PACK",
      locked: false,
    }),
  ];

  it("resolves content IDs using published metadata and respects access instead of guessing from task IDs", () => {
    expect(
      dashboardLearningHref(
        { id: "task-one", contentId: "the-last-seat" },
        catalogue,
      ),
    ).toBe("/labs/the-last-seat");
    expect(dashboardLearningHref("dsa-window-sum", catalogue)).toBe(
      "/content/dsa-window-sum",
    );
    expect(
      dashboardLearningHref(
        { id: "dsa-window-sum", mode: "SUBMIT" },
        catalogue,
      ),
    ).toBeNull();
    expect(
      dashboardLearningHref({ id: "dsa-window-sum", kind: "DSA" }, catalogue),
    ).toBe("/content/dsa-window-sum");
    expect(dashboardLearningHref("paid-incident", catalogue)).toBeNull();
    expect(dashboardLearningHref("unlocked-incident", catalogue)).toBe(
      "/labs/unlocked-incident",
    );
    expect(dashboardLearningHref("missing-or-archived", catalogue)).toBeNull();
    expect(
      dashboardLearningHref("unlocked-incident", [
        item("unlocked-incident", { access: "PACK" }),
      ]),
    ).toBeNull();
  });

  it("keeps real pending plan entries visible while unavailable content returns to the planner", () => {
    const tasks = [
      {
        id: "task-one",
        contentId: "dsa-window-sum",
        title: "Old title",
        status: "PENDING",
        minutes: 30,
      },
      {
        id: "task-two",
        contentId: "paid-incident",
        title: "Paid title",
        status: "PENDING",
        minutes: 90,
      },
      {
        id: "task-three",
        contentId: "archived-item",
        title: "Retained plan title",
        status: "PENDING",
        minutes: -2,
      },
      {
        id: "task-four",
        contentId: "the-last-seat",
        status: "COMPLETED",
        minutes: 90,
      },
      { id: "../unsafe", contentId: "dsa-window-sum", status: "PENDING" },
    ];
    const cards = plannedTaskCards([...tasks, tasks[0]], catalogue);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toMatchObject({
      title: "Title for dsa-window-sum",
      href: "/content/dsa-window-sum",
      minutes: 30,
      contentAvailable: true,
    });
    expect(cards[1]).toMatchObject({
      href: "/planner",
      contentAvailable: false,
    });
    expect(cards[2]).toMatchObject({
      title: "Retained plan title",
      href: "/planner",
      minutes: null,
    });
    expect(plannedTaskCards(null, catalogue)).toEqual([]);
  });

  it("keeps personal and aptitude tasks in today's plan without trusting arbitrary destinations", () => {
    const personal = {
      id: "personal-task",
      contentId: null,
      title: "Review my interview notes",
      kind: "CUSTOM",
      status: "PENDING",
      minutes: 20,
      available: true,
    };
    const aptitude = {
      id: "aptitude-task",
      contentId: null,
      aptitudeSetId: "logical-ordering-practice-1",
      title: "Ordering practice",
      kind: "APTITUDE",
      status: "PENDING",
      minutes: 6,
      available: true,
      href: "/aptitude/logical/sets/logical-ordering-practice-1",
    };
    const cards = plannedTaskCards(
      [
        personal,
        aptitude,
        { ...aptitude, id: "unsafe-task", href: "javascript:alert(1)" },
        { ...aptitude, id: "archived-task", available: false },
      ],
      catalogue,
    );
    expect(cards).toHaveLength(4);
    expect(cards[0]).toMatchObject({
      title: personal.title,
      href: "/planner",
      contentId: null,
      contentAvailable: true,
    });
    expect(cards[1]).toMatchObject({
      href: aptitude.href,
      contentAvailable: true,
    });
    expect(cards[2]).toMatchObject({
      href: "/planner",
      contentAvailable: false,
    });
    expect(cards[3]).toMatchObject({
      href: "/planner",
      contentAvailable: false,
    });
    expect(
      auxiliaryPlannerLink({
        ...aptitude,
        href: "/aptitude/logical/sets/another-set",
      }),
    ).toBeNull();
    expect(
      auxiliaryPlannerLink({
        ...aptitude,
        href: "//example.test/aptitude/logical/sets/logical-ordering-practice-1",
      }),
    ).toBeNull();
  });

  it("honours the server roadmap recommendation even when that item is not on the catalogue page", () => {
    const next = item("dsa-pair-gap");
    expect(
      dashboardRecommendation(next, catalogue, { authenticated: true }),
    ).toMatchObject({
      item: { id: "dsa-pair-gap" },
      href: "/content/dsa-pair-gap",
      source: "roadmap",
    });
    expect(
      dashboardRecommendation(null, catalogue, { authenticated: true }),
    ).toBeNull();
    expect(
      dashboardRecommendation(
        item("paid-next", { access: "PACK", locked: false }),
        catalogue,
        { authenticated: true },
      ),
    ).toBeNull();
    expect(
      dashboardRecommendation({ ...next, publication: "DRAFT" }, catalogue, {
        authenticated: true,
      }),
    ).toBeNull();
  });

  it("uses a free catalogue item for guests and strips protected or personal fields from card metadata", () => {
    const privateCandidate = {
      ...item("dsa-window-sum"),
      referenceCode: "hidden source",
      solution: "hidden solution",
      accountId: "private-owner",
      hints: ["protected hint"],
      body: "not card metadata",
    };
    const result = dashboardRecommendation(
      item("private-next"),
      [
        item("paid-incident", { access: "PACK", locked: false }),
        privateCandidate,
      ],
      { authenticated: false },
    );
    expect(result).toMatchObject({
      item: { id: "dsa-window-sum" },
      source: "catalogue",
    });
    for (const field of [
      "referenceCode",
      "solution",
      "accountId",
      "hints",
      "body",
    ])
      expect(result?.item).not.toHaveProperty(field);
    expect(
      dashboardRecommendation(null, [], { authenticated: false }),
    ).toBeNull();
  });
});
