import { describe, expect, it } from "vitest";
import { companyRailPage, dsaProgressSummary } from "./dsa-layout-model";
import type { DsaFolder, DsaOverview } from "./dsa-types";

function folder(id: string, patch: Partial<DsaFolder> = {}): DsaFolder {
  return {
    id,
    slug: id,
    title: `Collection ${id}`,
    summary: "Authored practice",
    company: "Northstar Engineering",
    access: "COMPANY_PASS",
    illustrative: true,
    version: 1,
    locked: true,
    problemCount: 3,
    completedCount: null,
    ...patch,
  };
}
function counts(
  patch: Partial<DsaOverview["counts"]> = {},
): DsaOverview["counts"] {
  return {
    total: 20,
    original: 20,
    external: 0,
    easy: 10,
    medium: 8,
    hard: 2,
    completed: 7,
    selfCompleted: 5,
    verified: 4,
    review: 6,
    ...patch,
  };
}

describe("actual company collection rail", () => {
  it("groups normalized company names in authored order without summing overlapping problem counts", () => {
    const first = folder("first", { problemCount: 20 });
    const second = folder("second", {
      company: "  NORTHSTAR   Engineering ",
      problemCount: 20,
      illustrative: false,
      locked: false,
    });
    const third = folder("third", {
      company: "Orchid Systems",
      illustrative: false,
    });
    const result = companyRailPage([
      first,
      third,
      second,
      first,
      folder("general", { company: null, access: "FREE" }),
      folder("blank", { company: "  " }),
    ]);
    expect(result.items.map((company) => company.name)).toEqual([
      "Northstar Engineering",
      "Orchid Systems",
    ]);
    expect(result.items[0]).toMatchObject({
      collectionCount: 2,
      lockedCollectionCount: 1,
      illustrative: "SOME",
      href: null,
    });
    expect(result.items[0].folders.map((entry) => entry.id)).toEqual([
      "first",
      "second",
    ]);
    expect(result.items[0]).not.toHaveProperty("problemCount");
    expect(result.items[0]).not.toHaveProperty("completedCount");
    expect(result.items[1]).toMatchObject({
      collectionCount: 1,
      illustrative: "NONE",
      href: "/dsa/companies/third",
    });
  });

  it("keeps real folder destinations and illustrative provenance for both subjects", () => {
    const original = folder("sql-version", { slug: "sql-foundations" });
    expect(
      companyRailPage([original], { subject: "SQL" }).items[0],
    ).toMatchObject({
      illustrative: "ALL",
      href: "/sql/companies/sql-foundations",
    });
    expect(
      companyRailPage([folder("punctuation", { slug: "source/path?part" })])
        .items[0].href,
    ).toBe("/dsa/companies/source%2Fpath%3Fpart");
    expect(original).not.toHaveProperty("href");
  });

  it("searches names and authored metadata before paging while preserving complete company collection counts", () => {
    const authored = [
      folder("one", { title: "Hashing curriculum" }),
      folder("two", { company: "Orchid Systems", title: "Graphs" }),
      folder("three", { title: "Arrays" }),
    ];
    const result = companyRailPage(authored, {
      query: "  HASHING  ",
      page: 8,
      size: 1,
    });
    expect(result).toMatchObject({ total: 1, totalPages: 1, page: 0, size: 1 });
    expect(result.items[0].collectionCount).toBe(2);
    expect(result.items[0].folders.map((entry) => entry.id)).toEqual([
      "one",
      "three",
    ]);
    expect(companyRailPage(authored, { query: "ORCHID" }).items[0].name).toBe(
      "Orchid Systems",
    );
    expect(
      companyRailPage(authored, { query: "unpublished company" }).items,
    ).toEqual([]);
  });

  it("bounds page controls, defaults to twelve companies, and distinguishes loading from a real empty rail", () => {
    const authored = Array.from({ length: 55 }, (_, index) =>
      folder(`collection-${index}`, { company: `Company ${index}` }),
    );
    expect(companyRailPage(authored)).toMatchObject({
      total: 55,
      page: 0,
      size: 12,
      totalPages: 5,
    });
    expect(companyRailPage(authored, { page: 1 }).items[0].name).toBe(
      "Company 12",
    );
    expect(companyRailPage(authored, { page: 100, size: 100 })).toMatchObject({
      page: 1,
      size: 50,
      totalPages: 2,
    });
    expect(companyRailPage(authored, { page: -1, size: 0 })).toMatchObject({
      page: 0,
      size: 1,
    });
    expect(
      companyRailPage(authored, {
        page: Number.NaN,
        size: Number.POSITIVE_INFINITY,
      }),
    ).toMatchObject({ page: 0, size: 12 });
    expect(companyRailPage(undefined)).toMatchObject({
      loaded: false,
      items: [],
      total: 0,
    });
    expect(companyRailPage([])).toMatchObject({
      loaded: true,
      items: [],
      total: 0,
    });
  });
});

describe("current library progress provenance", () => {
  it("uses the server completion union instead of adding overlapping self-marked and verified counts", () => {
    const result = dsaProgressSummary(counts(), true);
    expect(result).toMatchObject({
      known: true,
      invalid: false,
      total: 20,
      completed: 7,
      remaining: 13,
      fraction: 0.35,
      percent: 35,
      selfCompleted: 5,
      verified: 4,
      review: 6,
    });
    expect(result.explanation).toContain("may overlap");
    expect(result.explanation).toContain("earlier version");
    expect(result).not.toHaveProperty("easyCompleted");
    expect(result).not.toHaveProperty("mediumCompleted");
    expect(result).not.toHaveProperty("hardCompleted");
  });

  it("does not borrow another account's progress for a guest or invent progress before loading", () => {
    expect(dsaProgressSummary(counts(), false)).toMatchObject({
      known: false,
      invalid: false,
      total: 20,
      completed: null,
      remaining: null,
      fraction: null,
      percent: null,
      selfCompleted: null,
      verified: null,
      review: null,
    });
    expect(dsaProgressSummary(undefined, true)).toMatchObject({
      known: false,
      invalid: false,
      total: null,
      completed: null,
    });
    expect(
      dsaProgressSummary(
        counts({
          total: 0,
          completed: 0,
          selfCompleted: 0,
          verified: 0,
          review: 0,
        }),
        true,
      ),
    ).toMatchObject({
      known: true,
      total: 0,
      completed: 0,
      remaining: 0,
      fraction: 0,
      percent: 0,
    });
  });

  it("makes malformed counts unknown rather than drawing a believable invalid ring", () => {
    for (const patch of [
      { total: -1 },
      { total: Number.POSITIVE_INFINITY },
      { completed: 21 },
      { completed: -1 },
      { completed: 1.5 },
      { selfCompleted: 21 },
      { verified: Number.NaN },
      { review: -1 },
      { review: 21 },
      { completed: 3 },
      { completed: 10 },
    ])
      expect(dsaProgressSummary(counts(patch), true)).toMatchObject({
        known: false,
        invalid: true,
        completed: null,
        fraction: null,
        percent: null,
      });
  });

  it("bounds valid fractions from empty through fully complete without treating review as an exclusive status", () => {
    expect(
      dsaProgressSummary(
        counts({ completed: 20, selfCompleted: 20, verified: 20, review: 20 }),
        true,
      ),
    ).toMatchObject({
      known: true,
      completed: 20,
      remaining: 0,
      fraction: 1,
      percent: 100,
      review: 20,
    });
    expect(
      dsaProgressSummary(
        counts({ completed: 0, selfCompleted: 0, verified: 0, review: 20 }),
        true,
      ),
    ).toMatchObject({
      known: true,
      completed: 0,
      remaining: 20,
      fraction: 0,
      percent: 0,
      review: 20,
    });
  });
});
