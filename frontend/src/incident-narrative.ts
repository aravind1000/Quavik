type IncidentNarrative = {
  body?: string;
  ticket?: string;
  overview?: string;
  symptom?: string;
  baselineFailure?: string;
  referenceGuarantee?: string;
};

// Older releases mirrored scenario fields in the introduction. Keep authored
// setup prose, but use the editable structured fields as the current values.
export function incidentNarrative(item: IncidentNarrative): string {
  const sections = [
    {
      key: "ticket",
      title: "Fictional support ticket",
      aliases: ["fictional support ticket"],
    },
    {
      key: "overview",
      title: "Application overview",
      aliases: ["application overview"],
    },
    {
      key: "symptom",
      title: "Observed symptom",
      aliases: ["observed symptom"],
    },
    {
      key: "referenceGuarantee",
      title: "Fix acceptance criteria",
      aliases: ["objective acceptance criteria", "fix acceptance criteria"],
    },
    {
      key: "baselineFailure",
      title: "Reproduction target",
      aliases: ["reproduction target", "intended baseline failure"],
    },
  ] as const;
  const lines = (item.body ?? "").split(/\r?\n/);
  let fence: { char: string; length: number } | null = null;
  const parsed = lines.map((line) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    const inside = !!fence;
    if (marker) {
      if (!fence) fence = { char: marker[1][0], length: marker[1].length };
      else if (fence.char === marker[1][0] && marker[1].length >= fence.length)
        fence = null;
    }
    const heading =
      !inside && !marker
        ? line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
        : null;
    return {
      line,
      inside: inside || !!marker,
      level: heading?.[1].length ?? 0,
      title: heading?.[2].toLowerCase(),
    };
  });
  const used = new Set<string>();
  const output: string[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const current = parsed[i];
    const section = sections.find((entry) =>
      (entry.aliases as readonly string[]).includes(current.title ?? ""),
    );
    if (section && item[section.key] !== undefined) {
      if (!used.has(section.key) && item[section.key]?.trim())
        output.push(
          `${"#".repeat(current.level)} ${section.title}`,
          item[section.key]!,
          "",
        );
      used.add(section.key);
      while (
        i + 1 < parsed.length &&
        !(parsed[i + 1].level && parsed[i + 1].level <= current.level)
      )
        i++;
    } else if (
      !current.inside &&
      /^Baseline:\s/.test(current.line) &&
      item.baselineFailure !== undefined
    ) {
      if (!used.has("baselineFailure") && item.baselineFailure.trim())
        output.push(`Baseline: ${item.baselineFailure}`, "");
      used.add("baselineFailure");
      while (
        i + 1 < parsed.length &&
        parsed[i + 1].line.trim() &&
        !parsed[i + 1].level
      )
        i++;
    } else output.push(current.line);
  }
  for (const section of sections) {
    if (!used.has(section.key) && item[section.key]?.trim())
      output.push("", `### ${section.title}`, item[section.key]!);
  }
  return output.join("\n");
}
