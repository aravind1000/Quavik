export type AdminRecord = Record<string, any>;
export const CONTENT_KINDS = ["DSA", "SQL", "DESIGN", "INCIDENT"] as const;
// Retain historical records without offering the retired lesson track for authoring.
export type ContentKind = (typeof CONTENT_KINDS)[number] | "LESSON";
export const INCIDENT_STEPS = [
  "Symptom",
  "Evidence",
  "Hypothesis",
  "Reproduction",
  "Fix",
  "Tests",
  "Explanation",
  "Follow-up",
  "Reflection",
];

export function newContent(kind: ContentKind = "DSA"): AdminRecord {
  return {
    id: "",
    kind,
    title: "",
    topic: "",
    difficulty: "Easy",
    minutes: 20,
    version: 1,
    access: "FREE",
    summary: "",
    body: "",
    prerequisites: [],
    hints: [],
    examples: [],
    checks: [],
    resources: [],
    starterCode: "",
    solution: "",
    ...(kind === "DSA"
      ? {
          starterCode:
            'public class Solution {\n    public static String solve(String input) {\n        throw new UnsupportedOperationException("Implement solve");\n    }\n}',
          referenceCode: "",
          referenceValidated: false,
        }
      : {}),
    ...(kind === "SQL"
      ? {
          starterCode: "SELECT -- write your query",
          referenceCode: "",
          schema: "",
          sqlDDL: "",
          sqlSeed: "",
          ordering: "",
          duplicateSemantics: "",
          referenceValidated: false,
        }
      : {}),
    ...(kind === "DESIGN" ? { rubric: [], followUp: "" } : {}),
    ...(kind === "INCIDENT"
      ? {
          steps: INCIDENT_STEPS.map((step) => step + ": "),
          evidence: [],
          allowedFiles: [],
          questions: [],
          rubric: [],
          followUp: "",
          ticket: "",
          overview: "",
          symptom: "",
          baselineFailure: "",
          referenceGuarantee: "",
        }
      : {}),
  };
}

// Patch the original object rather than reconstructing a schema subset. Future
// fields and nested evaluator metadata survive friendly-form edits unchanged.
export function patchContent(
  item: AdminRecord,
  patch: AdminRecord,
): AdminRecord {
  const changedEvaluation = [
    "starterCode",
    "referenceCode",
    "examples",
    "schema",
    "sqlDDL",
    "sqlSeed",
    "evaluationCases",
    "sqlEvaluatorCases",
    "resultColumns",
  ].some(
    (key) =>
      key in patch && JSON.stringify(patch[key]) !== JSON.stringify(item[key]),
  );
  return {
    ...item,
    ...patch,
    ...(changedEvaluation && ["DSA", "SQL"].includes(item.kind)
      ? { referenceValidated: false }
      : {}),
  };
}

export function contentErrors(item: AdminRecord): string[] {
  const errors: string[] = [];
  for (const field of ["id", "title", "topic", "summary", "body"]) {
    if (!String(item[field] ?? "").trim())
      errors.push(
        `${field === "body" ? "Learning content" : field[0].toUpperCase() + field.slice(1)} is required.`,
      );
  }
  if (!/^[a-z0-9][a-z0-9-]{1,99}$/.test(item.id ?? ""))
    errors.push(
      "Use a stable ID with 2–100 lowercase letters, numbers, or hyphens.",
    );
  if (!CONTENT_KINDS.includes(item.kind))
    errors.push("Choose a supported content type.");
  if (
    !Number.isInteger(item.minutes) ||
    item.minutes < 1 ||
    item.minutes > 1440
  )
    errors.push("Estimated minutes must be a whole number between 1 and 1440.");
  if (
    ["DSA", "SQL"].includes(item.kind) &&
    (!String(item.starterCode ?? "").trim() ||
      !String(item.solution ?? "").trim())
  )
    errors.push(
      "Coding drafts need starter code and a reviewed solution explanation.",
    );
  return errors;
}

export function publicationReadiness(item: AdminRecord): string[] {
  const errors = contentErrors(item);
  if (["DSA", "SQL"].includes(item.kind)) {
    if (!String(item.referenceCode ?? "").trim())
      errors.push("Add the reviewed reference code.");
    if (!Array.isArray(item.examples) || !item.examples.length)
      errors.push("Add at least one sample example.");
    if (item.referenceValidated !== true)
      errors.push(
        "Complete the offline reference checks and confirm the review attestation.",
      );
  }
  if (item.kind === "INCIDENT") {
    if ((item.hints ?? []).length < 3)
      errors.push("Add at least three progressive hints.");
    if ((item.steps ?? []).length !== 9)
      errors.push("Keep the nine incident stages.");
    for (const key of ["allowedFiles", "rubric", "questions", "evidence"])
      if (!Array.isArray(item[key]) || !item[key].length)
        errors.push(`Add ${key === "allowedFiles" ? "permitted files" : key}.`);
    if (!String(item.followUp ?? "").trim())
      errors.push("Add the follow-up constraint.");
    if (!String(item.solution ?? "").trim())
      errors.push("Add the reference explanation.");
    errors.push(
      "The server will also verify matching versioned starter and reference bundles.",
    );
  }
  return errors;
}

export function moveItem<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (target < 0 || target >= items.length) return items;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function safeAdminUrl(value: string): boolean {
  if (!value) return true;
  if (
    value.includes("\\") ||
    [...value].some(
      (character) =>
        character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
    )
  )
    return false;
  if (value.startsWith("/") && !value.startsWith("//")) {
    try {
      const decoded = decodeURIComponent(value.split(/[?#]/)[0]);
      return (
        !decoded.startsWith("//") &&
        !decoded.includes("\\") &&
        ![...decoded].some(
          (character) =>
            character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        )
      );
    } catch {
      return false;
    }
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function utcToLocalInput(
  value: string | null | undefined,
  timezone: string,
): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (key: string) => parts.find((part) => part.type === key)?.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export function localInputToUtc(
  value: string,
  timezone: string,
): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) throw new Error("Enter a complete local date and time.");
  const nominal = Date.UTC(
    ...([+match[1], +match[2] - 1, +match[3], +match[4], +match[5]] as [
      number,
      number,
      number,
      number,
      number,
    ]),
  );
  const offsets = new Set<number>();
  for (const hours of [-36, -12, 0, 12, 36]) {
    const sample = nominal + hours * 3600000;
    const local = utcToLocalInput(new Date(sample).toISOString(), timezone);
    const interpreted = Date.parse(local + "Z");
    offsets.add(interpreted - sample);
  }
  const candidates = [...offsets]
    .map((offset) => nominal - offset)
    .filter(
      (candidate) =>
        utcToLocalInput(new Date(candidate).toISOString(), timezone) === value,
    );
  const unique = [...new Set(candidates)];
  if (!unique.length)
    throw new Error(
      "This local time does not exist in the selected timezone. Choose another time.",
    );
  if (unique.length > 1)
    throw new Error(
      "This local time occurs twice when clocks change. Choose an unambiguous time.",
    );
  return new Date(unique[0]).toISOString();
}
