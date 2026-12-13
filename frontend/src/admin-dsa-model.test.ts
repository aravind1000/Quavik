import { describe, expect, it } from "vitest";
import {
  addProblems,
  buildImport,
  emptyFolder,
  emptyProblem,
  folderBody,
  folderErrors,
  leetCodeUrl,
  move,
  priceMinor,
  problemBody,
  problemErrors,
  restoreDraft,
  studioConfig,
} from "./admin-dsa-model";

const metadata = {
  url: "https://leetcode.com/problems/two-sum/",
  title: "External link",
  topic: "Hashing",
  difficulty: "Easy" as const,
  minutes: 20,
};
describe("DSA metadata and collection authoring", () => {
  it("accepts only direct external problem links and source-specific metadata", () => {
    for (const value of [
      "http://leetcode.com/problems/two-sum",
      "https://leetcode.com.evil.test/problems/two-sum",
      "https://person@leetcode.com/problems/two-sum",
      "https://leetcode.com/problems/two-sum?token=private",
      "https://leetcode.com/problems/two-sum#solution",
      "https://leetcode.com/problemset/",
    ])
      expect(leetCodeUrl(value)).toBe(false);
    const problem = {
      ...emptyProblem(),
      ...metadata,
      id: "external-link",
      source: "LEETCODE" as const,
      contentId: "old-original",
      version: 7,
      publication: "PUBLISHED" as const,
    };
    expect(problemErrors(problem)).toEqual([]);
    expect(problemBody(problem)).toEqual({
      id: "external-link",
      source: "LEETCODE",
      contentId: null,
      externalPremium: false,
      ...metadata,
    });
    expect(
      problemBody({
        ...problem,
        source: "ORIGINAL",
        contentId: "dsa-window-sum",
      }),
    ).toMatchObject({ contentId: "dsa-window-sum", url: null });
    expect(problemErrors({ ...problem, minutes: 1.5 }).join(" ")).toContain(
      "whole number",
    );
  });
  it("validates metadata imports before requesting a dry run and excludes copied content", () => {
    expect(
      buildImport(JSON.stringify({ items: [metadata] }), "JSON", true),
    ).toEqual({ format: "JSON", items: [metadata], dryRun: true });
    for (const row of [
      { ...metadata, solution: "protected" },
      { ...metadata, body: "copied statement" },
      { ...metadata, code: "class Solution {}" },
      { ...metadata, minutes: 241 },
      { ...metadata, difficulty: "Expert" },
      { ...metadata, externalPremium: "true" },
      { ...metadata, url: "https://evil.test/" },
    ])
      expect(() => buildImport(JSON.stringify([row]), "JSON", true)).toThrow();
    for (const text of [
      "null",
      "[",
      "[]",
      JSON.stringify(Array.from({ length: 501 }, () => metadata)),
    ])
      expect(() => buildImport(text, "JSON", true)).toThrow();
    const csv =
      'title,url,topic,difficulty,minutes\n"A, B",https://leetcode.com/problems/two-sum/,Arrays,Easy,20';
    expect(buildImport(csv, "CSV", false)).toEqual({
      format: "CSV",
      csv,
      dryRun: false,
    });
  });
  it("keeps SQL and DSA storage/API identities separate and normalizes external premium metadata", () => {
    expect(studioConfig("SQL")).toEqual({
      subject: "SQL",
      slug: "sql",
      api: "/admin/sql",
      namespace: "admin-sql",
      tabParam: "sqlTab",
    });
    expect(studioConfig("DSA").namespace).toBe("admin-dsa");
    const premium = {
      ...emptyProblem(),
      ...metadata,
      id: "premium-link",
      externalPremium: true,
    };
    expect(problemBody(premium).externalPremium).toBe(true);
    expect(
      problemBody({
        ...premium,
        source: "ORIGINAL",
        contentId: "sql-delivery-lines",
      }),
    ).toMatchObject({ externalPremium: false, url: null });
    expect(
      buildImport(
        JSON.stringify([{ ...metadata, externalPremium: true }]),
        "JSON",
        true,
      ),
    ).toMatchObject({ items: [{ externalPremium: true }] });
    expect(
      problemErrors(
        {
          ...emptyProblem(),
          id: "missing-sql",
          source: "ORIGINAL",
          title: "SQL",
          topic: "Joins",
        },
        "SQL",
      ).join(" "),
    ).toContain("original SQL exercise");
  });
  it("preserves explicit collection order and deduplicates additions across every section", () => {
    const sections = [
      { id: "arrays", title: "Arrays", problemIds: ["one", "two"] },
      { id: "graphs", title: "Graphs", problemIds: ["three"] },
    ];
    const next = addProblems(sections, "graphs", [
      "one",
      "two",
      "four",
      "four",
      "five",
    ]);
    expect(next[1].problemIds).toEqual(["three", "four", "five"]);
    expect(sections[1].problemIds).toEqual(["three"]);
    expect(move(next, 1, -1).map((section) => section.id)).toEqual([
      "graphs",
      "arrays",
    ]);
    expect(move(sections, 0, -1)).toBe(sections);
    expect(move(["one", "two", "three"], 1, 1)).toEqual([
      "one",
      "three",
      "two",
    ]);
  });
  it("allows empty drafts but requires membership and honest company access at publication", () => {
    const folder = {
      ...emptyFolder(),
      slug: "arrays-path",
      title: "Arrays path",
      summary: "An ordered practice collection.",
    };
    expect(folderErrors(folder, false)).toEqual([]);
    expect(folderErrors(folder)).toHaveLength(2);
    const company = {
      ...folder,
      company: "Fictional Co",
      sections: [{ id: "first", title: "First", problemIds: ["one"] }],
    };
    expect(folderErrors(company).join(" ")).toContain("illustrative-practice");
    expect(
      folderErrors({ ...company, access: "COMPANY_PASS", illustrative: true }),
    ).toEqual([]);
    expect(
      folderErrors({
        ...company,
        sections: [{ id: "first", title: "First", problemIds: ["one", "one"] }],
      }).join(" "),
    ).toContain("more than once");
    expect(
      folderBody({ ...folder, company: "   ", version: 9 }),
    ).not.toHaveProperty("version");
  });
  it("converts decimal prices exactly and rejects fractional minor units or numeric notation", () => {
    expect(priceMinor("19.99")).toBe(1999);
    expect(priceMinor("1.01")).toBe(101);
    expect(priceMinor("10000.00")).toBe(1000000);
    for (const value of [
      "0.99",
      "10000.01",
      "19.999",
      "1e3",
      "-19",
      "NaN",
      "19.",
      " 19.99",
      "",
    ])
      expect(priceMinor(value)).toBeNull();
  });
  it("recovers valid account-session drafts and rejects malformed, wrong-record or oversized storage", () => {
    const original = {
      ...emptyProblem(),
      ...metadata,
      id: "external-link",
      version: 2,
    };
    const draft = { ...original, title: "Unsaved title" };
    expect(
      restoreDraft(
        JSON.stringify({ draft, baseline: original }),
        "problem:external-link",
        original,
      ),
    ).toEqual({ draft, baseline: original, warning: "" });
    for (const raw of [
      "{",
      JSON.stringify({ draft: { title: "bad" }, baseline: original }),
      JSON.stringify({ draft: { ...draft, id: "wrong" }, baseline: original }),
      JSON.stringify({ draft, baseline: { ...original, id: "other" } }),
      JSON.stringify({
        draft: { ...draft, title: ["wrong type"] },
        baseline: original,
      }),
      " ".repeat(1048577),
    ]) {
      const restored = restoreDraft(raw, "problem:external-link", original);
      expect(restored.draft).toEqual(original);
      expect(restored.warning).toContain("invalid or too large");
    }
    const folder = emptyFolder();
    expect(
      restoreDraft(
        JSON.stringify({
          draft: {
            ...folder,
            sections: [{ id: "x", title: "X", problemIds: null }],
          },
          baseline: folder,
        }),
        "folder:new",
        folder,
      ).warning,
    ).toContain("invalid");
    expect(restoreDraft(null, "problem:external-link", original).warning).toBe(
      "",
    );
  });
});
