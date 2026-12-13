import { describe, expect, it } from "vitest";
import {
  CONTENT_KINDS,
  contentErrors,
  localInputToUtc,
  moveItem,
  newContent,
  patchContent,
  publicationReadiness,
  safeAdminUrl,
  utcToLocalInput,
} from "./admin-model";

describe("lossless administration model", () => {
  it("offers active authoring types while retaining historical lesson records", () => {
    expect(CONTENT_KINDS).not.toContain("LESSON");
    expect(newContent().kind).toBe("DSA");
    const legacy = { ...newContent("LESSON"), id: "historical-lesson" };
    expect(patchContent(legacy, { title: "Retained record" }).kind).toBe(
      "LESSON",
    );
  });
  it("creates kind-specific drafts with the complete incident learning sequence", () => {
    for (const kind of CONTENT_KINDS) expect(newContent(kind).kind).toBe(kind);
    expect(newContent("INCIDENT").steps).toHaveLength(9);
    expect(newContent("DSA").referenceValidated).toBe(false);
    expect(newContent("SQL").sqlDDL).toBe("");
  });
  it("preserves unknown nested data and rejects carrying reference attestation across changed evaluation material", () => {
    const original = {
      ...newContent("DSA"),
      starterCode: "old",
      referenceValidated: true,
      futureField: { nested: ["keep", 42] },
      examples: [{ input: "1", output: "1", custom: true }],
    };
    expect(patchContent(original, { title: "New title" }).futureField).toEqual(
      original.futureField,
    );
    expect(
      patchContent(original, { title: "New title" }).referenceValidated,
    ).toBe(true);
    for (const patch of [
      { starterCode: "new" },
      { referenceCode: "new" },
      { examples: [] },
      { evaluationCases: [{ input: "x", output: "y" }] },
      { sqlEvaluatorCases: [] },
      { resultColumns: ["renamed-column"] },
    ])
      expect(patchContent(original, patch).referenceValidated).toBe(false);
    expect(original.referenceValidated).toBe(true);
  });
  it("distinguishes save validation from offline and artifact publication requirements", () => {
    const item = {
      ...newContent("DSA"),
      id: "original-problem",
      title: "Original",
      topic: "Arrays",
      summary: "Original summary",
      body: "Original task",
      solution: "Reviewed explanation",
    };
    expect(contentErrors(item)).toEqual([]);
    expect(publicationReadiness(item)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/reference code/),
        expect.stringMatching(/sample/),
        expect.stringMatching(/offline/),
      ]),
    );
    expect(contentErrors({ ...item, minutes: 1.5 })).toContain(
      "Estimated minutes must be a whole number between 1 and 1440.",
    );
    expect(
      publicationReadiness({ ...item, kind: "INCIDENT" }).some((error) =>
        error.includes("starter and reference bundles"),
      ),
    ).toBe(true);
  });
  it("moves authored rows without mutation or boundary duplication", () => {
    const items = [{ id: 1 }, { id: 2 }, { id: 3 }];
    expect(moveItem(items, 1, -1)).toEqual([items[1], items[0], items[2]]);
    expect(moveItem(items, 0, -1)).toBe(items);
    expect(items.map((item) => item.id)).toEqual([1, 2, 3]);
  });
});

describe("campaign schedule and CTA boundaries", () => {
  it("round trips profile timezone dates across UTC day boundaries", () => {
    const instant = "2026-11-04T10:30:00.000Z";
    expect(utcToLocalInput(instant, "Pacific/Kiritimati")).toBe(
      "2026-11-05T00:30",
    );
    expect(utcToLocalInput(instant, "Pacific/Pago_Pago")).toBe(
      "2026-11-03T23:30",
    );
    expect(localInputToUtc("2026-11-05T00:30", "Pacific/Kiritimati")).toBe(
      instant,
    );
    expect(localInputToUtc("2026-11-03T23:30", "Pacific/Pago_Pago")).toBe(
      instant,
    );
    expect(localInputToUtc("", "UTC")).toBeNull();
  });
  it("rejects nonexistent, ambiguous, and invalid calendar times instead of silently shifting a campaign", () => {
    expect(() =>
      localInputToUtc("2026-03-08T02:30", "America/New_York"),
    ).toThrow(/does not exist/);
    expect(() =>
      localInputToUtc("2026-11-01T01:30", "America/New_York"),
    ).toThrow(/occurs twice/);
    expect(() => localInputToUtc("2026-02-30T10:00", "UTC")).toThrow(
      /does not exist/,
    );
    expect(() => localInputToUtc("bad", "UTC")).toThrow(/complete local date/);
  });
  it.each(["/events", "/events?tag=java", "https://example.org/workshop", ""])(
    "accepts safe CTA %s",
    (value) => {
      expect(safeAdminUrl(value)).toBe(true);
    },
  );
  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "//external.example",
    "https://name:password@example.org",
    "/\\external.example",
    "/%2fexternal.example",
    "/%5cexternal",
    "/%00bad",
    "/bad path",
    " https://example.org",
    "https://example.org\n",
  ])("rejects unsafe CTA %s", (value) => {
    expect(safeAdminUrl(value)).toBe(false);
  });
});
