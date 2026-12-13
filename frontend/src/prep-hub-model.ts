import type { Content } from "./types";

export const PREP_AREAS = [
  {
    id: "DSA",
    label: "DSA",
    title: "Data structures & algorithms",
    catalogue: "/dsa",
  },
  { id: "SQL", label: "SQL", title: "SQL reasoning", catalogue: "/sql" },
  {
    id: "DESIGN",
    label: "Low-level design",
    title: "Low-level design",
    catalogue: "/design",
  },
  {
    id: "INCIDENT",
    label: "Incident Labs",
    title: "Incident investigations",
    catalogue: "/labs",
  },
  {
    id: "ALL",
    label: "All subjects",
    title: "Your connected learning route",
    catalogue: "/search",
  },
] as const;
export type PrepArea = (typeof PREP_AREAS)[number]["id"];
export interface PrepProgress {
  status:
    "NOT_STARTED" | "READ" | "SELF_COMPLETED" | "CHECK_PASSED" | "VERIFIED";
  contentVersion: number | null;
  updatedAt: string | null;
  versionChanged: boolean;
  verified: boolean;
}
export interface PrepItem extends Content {
  locked?: boolean;
  progress?: PrepProgress;
}
export interface PrepSection {
  id: string;
  title: string;
  description: string;
  items: PrepItem[];
}
export interface PrepRoadmap {
  id: string;
  title: string;
  description: string;
  editVersion?: number;
  sections: PrepSection[];
  items: PrepItem[];
}
export type EvidenceState =
  | "VERIFIED"
  | "SELF_COMPLETED"
  | "CHECK_PASSED"
  | "READ"
  | "EARLIER_VERSION"
  | "UNVERIFIED"
  | "NOT_STARTED"
  | "UNKNOWN";
export const EVIDENCE_LABELS: Record<EvidenceState, string> = {
  VERIFIED: "Verified",
  SELF_COMPLETED: "Self-marked",
  CHECK_PASSED: "Check passed",
  READ: "Read",
  EARLIER_VERSION: "Earlier version",
  UNVERIFIED: "Unverified record",
  NOT_STARTED: "Not started",
  UNKNOWN: "Progress not loaded",
};
export function prepArea(value: string | null | undefined): PrepArea {
  const candidate = value?.toUpperCase();
  return PREP_AREAS.some((area) => area.id === candidate)
    ? (candidate as PrepArea)
    : "DSA";
}
export function uniqueItems(items: PrepItem[]): PrepItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}
export function learningHref(item: Pick<PrepItem, "id" | "kind">): string {
  return (
    (item.kind === "INCIDENT" ? "/labs/" : "/content/") +
    encodeURIComponent(item.id)
  );
}
export function evidenceState(item: PrepItem): EvidenceState {
  const progress = item.progress;
  if (!progress) return "UNKNOWN";
  // The server's current-version trusted proof is independent of a retained
  // progress row. Raw VERIFIED text is never sufficient verification.
  if (progress.verified === true) return "VERIFIED";
  if (progress.versionChanged === true) return "EARLIER_VERSION";
  if (progress.versionChanged !== false) return "UNKNOWN";
  if (progress.status === "VERIFIED") return "UNVERIFIED";
  if (
    ["SELF_COMPLETED", "CHECK_PASSED", "READ", "NOT_STARTED"].includes(
      progress.status,
    )
  )
    return progress.status as EvidenceState;
  return "UNKNOWN";
}
export function isRecordedComplete(item: PrepItem): boolean {
  return ["VERIFIED", "SELF_COMPLETED", "CHECK_PASSED"].includes(
    evidenceState(item),
  );
}
export function summarizeItems(items: PrepItem[]) {
  const unique = uniqueItems(items);
  const state = unique.map(evidenceState);
  return {
    items: unique.length,
    topics: new Set(unique.map((item) => item.topic).filter(Boolean)).size,
    minutes: unique.reduce(
      (sum, item) =>
        sum +
        (Number.isFinite(item.minutes) && item.minutes > 0 ? item.minutes : 0),
      0,
    ),
    durationKnown: unique.every(
      (item) => Number.isFinite(item.minutes) && item.minutes > 0,
    ),
    progressKnown: state.every((value) => value !== "UNKNOWN"),
    completed: unique.filter(isRecordedComplete).length,
    verified: state.filter((value) => value === "VERIFIED").length,
    selfMarked: state.filter((value) => value === "SELF_COMPLETED").length,
    checked: state.filter((value) => value === "CHECK_PASSED").length,
    read: state.filter((value) => value === "READ").length,
    earlier: state.filter((value) => value === "EARLIER_VERSION").length,
  };
}
export function filterModules(
  sections: PrepSection[],
  area: PrepArea,
  search: string,
): PrepSection[] {
  const needle = search.trim().toLocaleLowerCase();
  return sections.flatMap((section) => {
    let items = uniqueItems(section.items).filter(
      (item) => area === "ALL" || item.kind === area,
    );
    if (
      needle &&
      !`${section.title} ${section.description}`
        .toLocaleLowerCase()
        .includes(needle)
    )
      items = items.filter((item) =>
        `${item.title} ${item.topic}`.toLocaleLowerCase().includes(needle),
      );
    return items.length ? [{ ...section, items }] : [];
  });
}
export function durationLabel(minutes: number, known = true): string {
  if (!known) return "Duration unavailable";
  const hours = Math.floor(minutes / 60),
    remainder = minutes % 60;
  return hours
    ? `${hours} h${remainder ? ` ${remainder} min` : ""}`
    : `${minutes} min`;
}
export function modulePage<T>(items: T[], requested: number, size = 6) {
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(
    totalPages - 1,
    Math.max(0, Number.isFinite(requested) ? Math.floor(requested) : 0),
  );
  return {
    page,
    totalPages,
    items: items.slice(page * size, (page + 1) * size),
  };
}
export function nextActivity(items: PrepItem[]) {
  const accessible = uniqueItems(items).filter(isAccessible);
  const next = accessible.find((item) => !isRecordedComplete(item));
  if (next)
    return {
      item: next,
      label:
        evidenceState(next) === "UNKNOWN"
          ? "Open activity"
          : evidenceState(next) === "READ"
            ? "Resume learning"
            : evidenceState(next) === "EARLIER_VERSION"
              ? "Review updated content"
              : "Start learning",
    };
  return accessible[0]
    ? { item: accessible[0], label: "Review from the beginning" }
    : null;
}
export function isAccessible(item: PrepItem): boolean {
  return item.access === "FREE" ? item.locked !== true : item.locked === false;
}
