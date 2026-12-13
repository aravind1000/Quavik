import { describe, expect, it } from "vitest";
import { incidentNarrative } from "./incident-narrative";

describe("editable incident narrative", () => {
  it("replaces legacy mirrored fields without duplicating them or losing setup prose", () => {
    const text = incidentNarrative({
      body: "### Fictional support ticket\nOld ticket.\n\n### Local practice\nRun the local tests.\n\nBaseline: Old failure.\n\n### Explain your fix\nExplain tradeoffs.",
      ticket: "Current ticket.",
      baselineFailure: "Current failure.",
    });
    expect(text).toContain("Current ticket.");
    expect(text.match(/Current ticket\./g)).toHaveLength(1);
    expect(text).not.toContain("Old ticket");
    expect(text).not.toContain("Old failure");
    expect(text).toContain("Baseline: Current failure.");
    expect(text).toContain("Run the local tests.");
    expect(text).toContain("Explain tradeoffs.");
  });
  it("preserves code fences and unmapped authored sections, and appends new fields", () => {
    const body =
      "Intro.\n\n```markdown\n### Application overview\nCode example.\n```\n\n### Constraints\nKeep this.";
    const text = incidentNarrative({ body, overview: "Current application." });
    expect(text).toContain(body);
    expect(text).toContain("### Application overview\nCurrent application.");
  });
  it("preserves legacy-only fields and removes explicitly cleared mirrored sections", () => {
    const body = "### Observed symptom\nOld symptom.\n### Setup\nKeep this.";
    expect(incidentNarrative({ body })).toBe(body);
    expect(incidentNarrative({ body, symptom: "" })).toBe(
      "### Setup\nKeep this.",
    );
  });
});
