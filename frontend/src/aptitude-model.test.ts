import { describe, expect, it } from "vitest";
import {
  aptitudeBase,
  aptitudeSection,
  aptitudeSetPath,
  questionIndex,
  sessionElapsed,
} from "./aptitude-model";
import type { AptitudeSession } from "./aptitude-types";

describe("aptitude route and clock boundaries", () => {
  it("accepts only the three named sections and encodes stable set and session identifiers", () => {
    expect(aptitudeSection("logical")).toBe("LOGICAL");
    expect(aptitudeSection("all")).toBeUndefined();
    expect(aptitudeSection(undefined)).toBeUndefined();
    expect(aptitudeBase("VERBAL")).toBe("/aptitude/verbal");
    expect(
      aptitudeSetPath(
        { id: "set/one", section: "QUANTITATIVE" },
        "attempt?one",
      ),
    ).toBe("/aptitude/quantitative/sets/set%2Fone?session=attempt%3Fone");
  });
  it("keeps a question URL inside the frozen attempt and rejects fractional or negative indices", () => {
    expect(questionIndex("20", 4)).toBe(3);
    expect(questionIndex("-1", 4)).toBe(0);
    expect(questionIndex("1.5", 4)).toBe(0);
    expect(questionIndex(null, 4)).toBe(0);
  });
  it("advances only an active server clock and clamps backward clock adjustments and expiry", () => {
    const session = {
      status: "ACTIVE",
      elapsedSeconds: 20,
      durationSeconds: 120,
    } as AptitudeSession;
    expect(sessionElapsed(session, 1000, 6500)).toBe(25);
    expect(sessionElapsed(session, 6500, 1000)).toBe(20);
    expect(sessionElapsed(session, 1000, 999999)).toBe(120);
    expect(sessionElapsed({ ...session, status: "PAUSED" }, 1000, 50000)).toBe(
      20,
    );
    expect(
      sessionElapsed({ ...session, status: "COMPLETED" }, 1000, 50000),
    ).toBe(20);
  });
});
