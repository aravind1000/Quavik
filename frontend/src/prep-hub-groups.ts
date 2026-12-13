import {
  summarizeItems,
  uniqueItems,
  type PrepSection,
} from "./prep-hub-model";

export type PrepHubGroupId = "foundations" | "patterns" | "interview";
export interface PrepHubGroup {
  id: PrepHubGroupId;
  title: string;
  description: string;
  layout: "single" | "grid";
  sections: PrepSection[];
  summary: ReturnType<typeof summarizeItems>;
}

function hasFoundationDifficulty(section: PrepSection | undefined): boolean {
  const items = uniqueItems(section?.items ?? []);
  return (
    items.length > 0 &&
    items.every((item) => ["Easy", "Medium"].includes(item.difficulty)) &&
    items.filter((item) => item.difficulty === "Easy").length > items.length / 2
  );
}

/**
 * Group already-filtered, already-paginated modules without selecting new items.
 * Slots refer to the whole authored roadmap, so a later module does not become
 * a foundation merely because it is the first search result or page item.
 */
export function prepHubGroups(
  visibleSections: PrepSection[],
  authoredSections: PrepSection[],
): PrepHubGroup[] {
  const authored = authoredSections.filter(
    (section) => section.items.length > 0,
  );
  const slots = new Map<string, number>();
  authored.forEach((section, index) => {
    if (!slots.has(section.id)) slots.set(section.id, index);
  });
  const definitions = {
    foundations: {
      id: "foundations" as const,
      title: hasFoundationDifficulty(authored[0])
        ? "Start with foundations"
        : "Start your learning path",
      description: "Begin with the first module in the authored roadmap.",
      layout: "single" as const,
    },
    patterns: {
      id: "patterns" as const,
      title: authored[1]?.items.every((item) => item.kind === "DSA")
        ? "Build problem-solving patterns"
        : "Build the next layer",
      description: "Continue with the next module in the authored roadmap.",
      layout: "single" as const,
    },
    interview: {
      id: "interview" as const,
      title: "Interview practice",
      description: "Explore the remaining modules in their authored order.",
      layout: "grid" as const,
    },
  };
  const groups = new Map<PrepHubGroupId, PrepSection[]>();
  for (const section of visibleSections) {
    if (!section.items.length) continue;
    const slot = slots.get(section.id);
    const id =
      slot === 0 ? "foundations" : slot === 1 ? "patterns" : "interview";
    const sections = groups.get(id);
    if (sections) sections.push(section);
    else groups.set(id, [section]);
  }
  return [...groups].map(([id, sections]) => ({
    ...definitions[id],
    sections,
    summary: summarizeItems(sections.flatMap((section) => section.items)),
  }));
}
