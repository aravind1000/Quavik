import type { Content } from "./types";

export type DashboardKind = "DSA" | "SQL" | "DESIGN" | "INCIDENT";
export interface DashboardContent extends Content {
  locked?: boolean;
}
export interface DashboardTopicProgress {
  topic: string;
  completed: number;
  total: number;
  percent: number;
}
export interface DashboardProgressSummary {
  known: boolean;
  completed: number | null;
  total: number | null;
  remaining: number | null;
  percent: number | null;
  topics: DashboardTopicProgress[];
  invalid: boolean;
  explanation: string;
}
export interface DashboardCatalogueOptions {
  catalogueTotal?: number;
}
export interface DashboardSubjectCard {
  kind: DashboardKind;
  title: string;
  href: string;
  itemCount: number | null;
  knownMinutes: number;
  minutes: number | null;
  durationKnown: boolean;
  catalogueLoaded: boolean;
  catalogueComplete: boolean;
}
export interface DashboardTaskCard {
  id: string;
  contentId: string | null;
  title: string;
  minutes: number | null;
  status: "PENDING";
  href: string;
  contentAvailable: boolean;
}
export interface DashboardTopicCard {
  topic: string;
  total: number;
  completed: number | null;
  percent: number | null;
  minutes: number | null;
  knownMinutes: number;
  durationKnown: boolean;
  catalogueComplete: boolean;
  href: string;
}
export interface DashboardRecommendation {
  item: DashboardContent;
  href: string;
  source: "roadmap" | "catalogue";
  label: string;
}

const MAX_COUNT = 1_000_000;
const MAX_ROWS = 1000;
const kinds = new Set<string>(["DSA", "SQL", "DESIGN", "INCIDENT"]);
const stableId = /^[a-z0-9][a-z0-9-]{1,99}$/;
const subjects: Pick<DashboardSubjectCard, "kind" | "title" | "href">[] = [
  { kind: "DSA", title: "DSA exercises", href: "/dsa" },
  { kind: "SQL", title: "SQL exercises", href: "/sql" },
  { kind: "DESIGN", title: "Low-level design", href: "/design" },
  { kind: "INCIDENT", title: "Incident Labs", href: "/labs" },
];

export const PUBLISHED_PROGRESS_EXPLANATION =
  "Completion records for published learning items, excluding the retired lesson track. " +
  "Counts include self-marks, passed checks and recorded verified statuses. " +
  "Retained records may refer to an earlier edition; this total is not current-edition mastery " +
  "or an independently verified coding-pass count.";

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function count(value: unknown): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_COUNT
    ? value
    : null;
}
function duration(value: unknown): number | null {
  const number = count(value);
  return number !== null && number >= 1 && number <= 1440 ? number : null;
}
function text(value: unknown, max: number): string | null {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= max
    ? value
    : null;
}
function percentage(completed: number, total: number): number {
  return total > 0
    ? Math.min(100, Math.max(0, Math.round((completed / total) * 100)))
    : 0;
}
function unknownProgress(invalid = false): DashboardProgressSummary {
  return {
    known: false,
    completed: null,
    total: null,
    remaining: null,
    percent: null,
    topics: [],
    invalid,
    explanation: PUBLISHED_PROGRESS_EXPLANATION,
  };
}

/** Mirrors /dashboard's published-topic scope, not its broader top-level row counts. */
export function publishedProgressSummary(
  data: unknown,
  authenticated: boolean,
): DashboardProgressSummary {
  if (!authenticated) return unknownProgress();
  const input = record(data)?.topics;
  if (!Array.isArray(input)) return unknownProgress(input !== undefined);
  if (input.length > MAX_ROWS) return unknownProgress(true);
  const topics: DashboardTopicProgress[] = [];
  const seen = new Set<string>();
  let total = 0,
    completed = 0;
  for (const value of input) {
    const row = record(value);
    const topic = text(row?.topic, 80);
    const rowTotal = count(row?.total),
      rowCompleted = count(row?.completed);
    // Bad or duplicated aggregates make the whole ring unknown, rather than
    // inventing a plausible percentage from a partial or clamped numerator.
    if (
      !topic ||
      seen.has(topic) ||
      rowTotal === null ||
      rowCompleted === null ||
      rowCompleted > rowTotal
    )
      return unknownProgress(true);
    seen.add(topic);
    total += rowTotal;
    completed += rowCompleted;
    if (total > MAX_COUNT) return unknownProgress(true);
    topics.push({
      topic,
      total: rowTotal,
      completed: rowCompleted,
      percent: percentage(rowCompleted, rowTotal),
    });
  }
  return {
    known: true,
    completed,
    total,
    remaining: total - completed,
    percent: percentage(completed, total),
    topics,
    invalid: false,
    explanation: PUBLISHED_PROGRESS_EXPLANATION,
  };
}

function content(value: unknown): DashboardContent | null {
  const row = record(value);
  if (
    !row ||
    typeof row.id !== "string" ||
    !stableId.test(row.id) ||
    typeof row.kind !== "string" ||
    !kinds.has(row.kind) ||
    (row.publication !== undefined && row.publication !== "PUBLISHED") ||
    !text(row.title, 180) ||
    !text(row.topic, 80) ||
    !["FREE", "PACK"].includes(String(row.access)) ||
    count(row.version) === null ||
    row.version === 0
  )
    return null;
  // This projection intentionally excludes body, protected source and private
  // learner fields even when a caller supplies more than catalogue metadata.
  return {
    id: row.id,
    kind: row.kind,
    title: row.title as string,
    topic: row.topic as string,
    difficulty: typeof row.difficulty === "string" ? row.difficulty : "",
    minutes: typeof row.minutes === "number" ? row.minutes : Number.NaN,
    access: row.access as string,
    version: row.version as number,
    summary: typeof row.summary === "string" ? row.summary : "",
    ...(typeof row.locked === "boolean" ? { locked: row.locked } : {}),
  };
}

function catalogueContext(
  input: unknown,
  options: DashboardCatalogueOptions = {},
) {
  const envelope = record(input);
  const source = Array.isArray(input) ? input : envelope?.items;
  const loaded = Array.isArray(source);
  const raw: unknown[] = loaded ? source : [];
  const byId = new Map<string, DashboardContent>();
  for (const value of raw.slice(0, MAX_ROWS)) {
    const item = content(value);
    if (!item) continue;
    const previous = byId.get(item.id);
    if (!previous || item.version > previous.version) byId.set(item.id, item);
  }
  const items = [...byId.values()];
  const total = count(options.catalogueTotal ?? envelope?.total);
  const complete =
    loaded &&
    total !== null &&
    total === items.length &&
    raw.length === items.length &&
    (envelope?.page === undefined || envelope.page === 0);
  return { items, byId, loaded, complete };
}

function href(item: DashboardContent): string {
  return (
    (item.kind === "INCIDENT" ? "/labs/" : "/content/") +
    encodeURIComponent(item.id)
  );
}
function accessible(item: DashboardContent): boolean {
  return item.access === "FREE" ? item.locked !== true : item.locked === false;
}

/** Resolve stable content IDs from published metadata; never route using a task/attempt ID. */
export function dashboardLearningHref(
  reference: unknown,
  catalogue: unknown,
): string | null {
  const row = record(reference);
  const id =
    typeof reference === "string"
      ? reference
      : typeof row?.contentId === "string"
        ? row.contentId
        : typeof row?.kind === "string" && typeof row.id === "string"
          ? row.id
          : null;
  const item = id ? catalogueContext(catalogue).byId.get(id) : undefined;
  return item && accessible(item) ? href(item) : null;
}

export function plannedTaskCards(
  tasks: unknown,
  catalogue: unknown,
): DashboardTaskCard[] {
  if (!Array.isArray(tasks)) return [];
  const { byId } = catalogueContext(catalogue);
  const seen = new Set<string>();
  return tasks.slice(0, MAX_ROWS).flatMap((value) => {
    const task = record(value);
    if (
      !task ||
      typeof task.id !== "string" ||
      !stableId.test(task.id) ||
      seen.has(task.id) ||
      task.status !== "PENDING"
    )
      return [];
    const contentId =
      typeof task.contentId === "string" && stableId.test(task.contentId)
        ? task.contentId
        : null;
    const auxiliary =
      (task.kind === "CUSTOM" && text(task.title, 180)) ||
      (task.kind === "APTITUDE" &&
        typeof task.aptitudeSetId === "string" &&
        stableId.test(task.aptitudeSetId));
    if (!contentId && !auxiliary) return [];
    seen.add(task.id);
    const item = contentId ? byId.get(contentId) : undefined;
    const additionalHref = auxiliaryPlannerLink(task);
    const available = task.available !== false && !!item && accessible(item);
    return [
      {
        id: task.id,
        contentId,
        title: item?.title ?? text(task.title, 180) ?? "Saved plan item",
        minutes: duration(task.minutes),
        status: "PENDING" as const,
        href: available ? href(item!) : (additionalHref ?? "/planner"),
        contentAvailable: available || additionalHref !== null,
      },
    ];
  });
}

/** New planner sources use explicit availability and known internal routes. */
export function auxiliaryPlannerLink(value: unknown): string | null {
  const task = record(value);
  if (!task || task.available !== true) return null;
  if (
    task.kind === "CUSTOM" &&
    task.contentId == null &&
    task.aptitudeSetId == null &&
    text(task.title, 180)
  )
    return "/planner";
  if (
    task.kind !== "APTITUDE" ||
    typeof task.aptitudeSetId !== "string" ||
    !stableId.test(task.aptitudeSetId) ||
    typeof task.href !== "string"
  )
    return null;
  const route =
    /^\/aptitude\/(quantitative|logical|verbal)\/sets\/([a-z0-9][a-z0-9-]{1,99})$/.exec(
      task.href,
    );
  return route && route[2] === task.aptitudeSetId ? task.href : null;
}

export function dashboardSubjectCards(
  catalogue: unknown,
  options: DashboardCatalogueOptions = {},
): DashboardSubjectCard[] {
  const context = catalogueContext(catalogue, options);
  return subjects.map((subject) => {
    const items = context.items.filter((item) => item.kind === subject.kind);
    const knownMinutes = items.reduce(
      (sum, item) => sum + (duration(item.minutes) ?? 0),
      0,
    );
    const durationKnown =
      context.complete &&
      items.every((item) => duration(item.minutes) !== null);
    return {
      ...subject,
      itemCount: context.loaded ? items.length : null,
      knownMinutes,
      minutes: durationKnown ? knownMinutes : null,
      durationKnown,
      catalogueLoaded: context.loaded,
      catalogueComplete: context.complete,
    };
  });
}

export function dashboardTopicCards(
  catalogue: unknown,
  topics: unknown,
  options: DashboardCatalogueOptions & { authenticated: boolean },
): DashboardTopicCard[] {
  const context = catalogueContext(catalogue, options);
  const progress = publishedProgressSummary({ topics }, options.authenticated);
  const progressByTopic = new Map(
    progress.topics.map((row) => [row.topic, row]),
  );
  const grouped = new Map<string, DashboardContent[]>();
  for (const item of context.items)
    grouped.set(item.topic, [...(grouped.get(item.topic) ?? []), item]);
  return [...grouped.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([topic, items]) => {
      const row = progressByTopic.get(topic);
      const progressKnown =
        progress.known && context.complete && row?.total === items.length;
      const knownMinutes = items.reduce(
        (sum, item) => sum + (duration(item.minutes) ?? 0),
        0,
      );
      const durationKnown =
        context.complete &&
        items.every((item) => duration(item.minutes) !== null);
      const first = items.find(accessible);
      return {
        topic,
        total: items.length,
        completed: progressKnown ? row.completed : null,
        percent: progressKnown ? row.percent : null,
        minutes: durationKnown ? knownMinutes : null,
        knownMinutes,
        durationKnown,
        catalogueComplete: context.complete,
        href: first ? href(first) : "/pricing",
      };
    });
}

export function dashboardRecommendation(
  nextContent: unknown,
  catalogue: unknown,
  { authenticated }: { authenticated: boolean },
): DashboardRecommendation | null {
  const candidate = authenticated
    ? content(nextContent)
    : catalogueContext(catalogue).items.find(
        (item) => item.access === "FREE" && accessible(item),
      );
  if (!candidate || candidate.access !== "FREE" || !accessible(candidate))
    return null;
  return {
    item: candidate,
    href: href(candidate),
    source: authenticated ? "roadmap" : "catalogue",
    label: authenticated ? "Recommended next" : "Start exploring",
  };
}
