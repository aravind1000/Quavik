import { describe, expect, it } from "vitest";
import { FramingCounter } from "./camera-metrics";
describe("local camera framing measurements", () => {
  it("counts face absence, framing and multiple faces without assessing the person", () => {
    const counter = new FramingCounter();
    counter.sample({ faceCount: 0 }, 0);
    counter.sample({ faceCount: 1, centerX: 0.5, centerY: 0.5, width: 0.2 }, 1);
    const result = counter.sample(
      { faceCount: 2, centerX: 0.9, centerY: 0.5, width: 0.2 },
      2,
    );
    expect(result).toEqual({
      samples: 3,
      facePresentSamples: 2,
      multipleFacesSamples: 1,
      awaySamples: 1,
      movementEvents: 1,
      durationSeconds: 2,
    });
    expect(Object.keys(result)).not.toContain("score");
  });
  it("debounces motion and resets comparison after face loss", () => {
    const counter = new FramingCounter();
    counter.sample({ faceCount: 1, centerX: 0.4, width: 0.2 }, 0);
    counter.sample({ faceCount: 1, centerX: 0.6, width: 0.2 }, 1);
    counter.sample({ faceCount: 1, centerX: 0.4, width: 0.2 }, 1.2);
    counter.sample({ faceCount: 0 }, 2);
    expect(
      counter.sample({ faceCount: 1, centerX: 0.9, width: 0.2 }, 3)
        .movementEvents,
    ).toBe(1);
  });
});
