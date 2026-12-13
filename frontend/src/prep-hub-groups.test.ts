import { describe, expect, it } from "vitest";
import { prepHubGroups } from "./prep-hub-groups";
import {
  filterModules,
  modulePage,
  type PrepItem,
  type PrepSection,
} from "./prep-hub-model";

function item(id: string, patch: Partial<PrepItem> = {}): PrepItem {
  return {
    id,
    kind: "DSA",
    title: id,
    topic: "Arrays",
    difficulty: "Easy",
    minutes: 20,
    version: 1,
    summary: "Original activity",
    access: "FREE",
    locked: false,
    progress: {
      status: "NOT_STARTED",
      contentVersion: null,
      updatedAt: null,
      versionChanged: false,
      verified: false,
    },
    ...patch,
  };
}
function section(id: string, items: PrepItem[]): PrepSection {
  return { id, title: `Module ${id}`, description: `Authored ${id}`, items };
}
function route(): PrepSection[] {
  return [
    section("foundations", [
      item("dsa-window"),
      item("dsa-pair", { difficulty: "Medium" }),
      item("dsa-repeat"),
    ]),
    section("search", [
      item("dsa-search", { difficulty: "Medium", topic: "Binary search" }),
    ]),
    section("graphs", [item("dsa-graph", { topic: "Graphs" })]),
    section("sql", [item("sql-joins", { kind: "SQL", topic: "Joins" })]),
    section("investigations", [
      item("lab-seat", {
        kind: "INCIDENT",
        topic: "Concurrency",
        difficulty: "Hard",
      }),
    ]),
  ];
}

describe("authored Prep Hub catalogue grouping", () => {
  it("places actual modules into two introductory rows and the remaining grid without fabricating cards", () => {
    const authored = route();
    const groups = prepHubGroups(authored, authored);
    expect(
      groups.map(({ id, title, layout }) => ({ id, title, layout })),
    ).toEqual([
      { id: "foundations", title: "Start with foundations", layout: "single" },
      {
        id: "patterns",
        title: "Build problem-solving patterns",
        layout: "single",
      },
      { id: "interview", title: "Interview practice", layout: "grid" },
    ]);
    expect(groups.map((group) => group.sections.length)).toEqual([1, 1, 3]);
    expect(groups.flatMap((group) => group.sections)).toEqual(authored);
    expect(groups[0].sections[0]).toBe(authored[0]);
    expect(groups[0].summary.items).toBe(3);
    expect(groups[2].summary.items).toBe(3);
    expect(groups[2].summary.minutes).toBe(60);
  });

  it("does not relabel a SQL-only selection or a late search result as beginner foundations", () => {
    const authored = route();
    const sql = prepHubGroups(filterModules(authored, "SQL", ""), authored);
    expect(sql).toHaveLength(1);
    expect(sql[0]).toMatchObject({ id: "interview", layout: "grid" });
    expect(sql[0].sections.map((module) => module.id)).toEqual(["sql"]);
    const search = prepHubGroups(
      filterModules(authored, "ALL", "Binary search"),
      authored,
    );
    expect(search[0].id).toBe("patterns");
    expect(search[0].summary.items).toBe(1);
    expect(
      search
        .flatMap((group) => group.sections.flatMap((module) => module.items))
        .map((entry) => entry.id),
    ).toEqual(["dsa-search"]);
  });

  it("groups only the caller's existing page and never pulls hidden modules onto it", () => {
    const authored = route();
    const filtered = filterModules(authored, "ALL", "");
    const second = modulePage(filtered, 1, 2);
    const groups = prepHubGroups(second.items, authored);
    expect(second.page).toBe(1);
    expect(second.totalPages).toBe(3);
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe("interview");
    expect(
      groups.flatMap((group) => group.sections.map((module) => module.id)),
    ).toEqual(["graphs", "sql"]);
    expect(groups[0].summary.items).toBe(2);
    expect(
      prepHubGroups(modulePage(filtered, 2, 2).items, authored)[0].sections[0]
        .id,
    ).toBe("investigations");
  });

  it("follows administrator ordering and never calls a hard-first route beginner foundations", () => {
    const authored = route();
    const reordered = [
      authored[4],
      authored[3],
      authored[0],
      authored[1],
      authored[2],
    ];
    const groups = prepHubGroups(reordered, reordered);
    expect(groups[0]).toMatchObject({ title: "Start your learning path" });
    expect(groups[0].sections[0].id).toBe("investigations");
    expect(groups[1]).toMatchObject({ title: "Build the next layer" });
    expect(groups[1].sections[0].id).toBe("sql");
    expect(groups.flatMap((group) => group.sections)).toEqual(reordered);
    expect(
      groups.flatMap((group) => group.sections.map((module) => module.id)),
    ).toEqual(["investigations", "sql", "foundations", "search", "graphs"]);
  });

  it("uses current-version evidence and does not convert reading, stale self-marks or raw VERIFIED text into completion", () => {
    const entries = [
      item("read", {
        progress: {
          status: "READ",
          contentVersion: 1,
          updatedAt: null,
          versionChanged: false,
          verified: false,
        },
      }),
      item("stale", {
        version: 2,
        progress: {
          status: "SELF_COMPLETED",
          contentVersion: 1,
          updatedAt: null,
          versionChanged: true,
          verified: false,
        },
      }),
      item("unsupported-verified", {
        progress: {
          status: "VERIFIED",
          contentVersion: 1,
          updatedAt: null,
          versionChanged: false,
          verified: false,
        },
      }),
      item("self", {
        progress: {
          status: "SELF_COMPLETED",
          contentVersion: 1,
          updatedAt: null,
          versionChanged: false,
          verified: false,
        },
      }),
      item("checked", {
        progress: {
          status: "CHECK_PASSED",
          contentVersion: 1,
          updatedAt: null,
          versionChanged: false,
          verified: false,
        },
      }),
      item("trusted", {
        progress: {
          status: "READ",
          contentVersion: 1,
          updatedAt: null,
          versionChanged: true,
          verified: true,
        },
      }),
    ];
    const authored = [section("actual", entries)];
    expect(prepHubGroups(authored, authored)[0].summary).toMatchObject({
      items: 6,
      completed: 3,
      verified: 1,
      selfMarked: 1,
      checked: 1,
      read: 1,
      earlier: 1,
      progressKnown: true,
    });
  });

  it("deduplicates aggregate evidence without modifying section membership or manufacturing duration", () => {
    const shared = item("shared");
    const authored = [
      section("intro", [item("intro-item")]),
      section("next", [item("next-item")]),
      section("third", [shared]),
      section("fourth", [
        shared,
        item("unknown-duration", { minutes: Number.NaN, progress: undefined }),
      ]),
    ];
    const groups = prepHubGroups(authored, authored);
    expect(groups[2].sections[0].items[0]).toBe(shared);
    expect(groups[2].sections[1].items[0]).toBe(shared);
    expect(groups[2].summary).toMatchObject({
      items: 2,
      minutes: 20,
      durationKnown: false,
      progressKnown: false,
      completed: 0,
    });
  });

  it("omits empty rows and accepts a temporarily unknown authored module without hiding its real activities", () => {
    const empty = section("empty", []);
    expect(prepHubGroups([], route())).toEqual([]);
    expect(prepHubGroups([empty], [empty])).toEqual([]);
    const actual = section("actual", [item("actual-item")]);
    expect(prepHubGroups([actual], [empty, actual])[0].id).toBe("foundations");
    expect(prepHubGroups([actual], [])[0]).toMatchObject({
      id: "interview",
      summary: { items: 1 },
    });
    expect(prepHubGroups([actual], [])[0].sections[0]).toBe(actual);
  });
});
