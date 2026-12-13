export type DsaPublication = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type StudioSubject = "DSA" | "SQL";
const studioConfigs = {
  DSA: {
    subject: "DSA",
    slug: "dsa",
    api: "/admin/dsa",
    namespace: "admin-dsa",
    tabParam: "dsaTab",
  },
  SQL: {
    subject: "SQL",
    slug: "sql",
    api: "/admin/sql",
    namespace: "admin-sql",
    tabParam: "sqlTab",
  },
} as const;
export const studioConfig = (subject: StudioSubject) => studioConfigs[subject];
export type DsaSource = "ORIGINAL" | "LEETCODE";
export interface DsaProblem {
  id: string;
  source: DsaSource;
  contentId?: string | null;
  url?: string | null;
  externalPremium?: boolean;
  title: string;
  topic: string;
  difficulty: "Easy" | "Medium" | "Hard";
  minutes: number;
  version: number;
  liveVersion?: number | null;
  publication: DsaPublication;
  hasUnpublishedChanges?: boolean;
}
export interface DsaSection {
  id: string;
  title: string;
  problemIds: string[];
}
export interface DsaFolder {
  slug: string;
  title: string;
  summary: string;
  company: string | null;
  access: "FREE" | "COMPANY_PASS";
  illustrative: boolean;
  sections: DsaSection[];
  version: number;
  liveVersion?: number | null;
  publication: DsaPublication;
  hasUnpublishedChanges?: boolean;
}
export interface DsaProduct {
  id: string;
  title: string;
  priceMinor: number;
  currency: "USD" | "INR" | "EUR" | "GBP";
  editVersion: number;
  paymentAvailable: boolean;
}
export interface DsaImportItem {
  url: string;
  title: string;
  topic: string;
  difficulty: string;
  minutes: number;
  externalPremium?: boolean;
}
export interface DsaImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  unchanged: number;
  items: {
    id: string;
    title: string;
    action: "CREATED" | "UPDATED" | "UNCHANGED";
  }[];
}
export const emptyProblem = (): DsaProblem => ({
  id: "",
  source: "LEETCODE",
  contentId: "",
  url: "",
  externalPremium: false,
  title: "",
  topic: "",
  difficulty: "Easy",
  minutes: 20,
  version: 0,
  publication: "DRAFT",
});
export const emptyFolder = (): DsaFolder => ({
  slug: "",
  title: "",
  summary: "",
  company: null,
  access: "FREE",
  illustrative: false,
  sections: [],
  version: 0,
  publication: "DRAFT",
});
const stableId = /^[a-z0-9][a-z0-9-]{1,99}$/;
const plain = (value: unknown): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;
const text = (value: unknown, max: number) =>
  typeof value === "string" && value.length <= max;
const optionalText = (value: unknown, max: number) =>
  value == null || text(value, max);
const version = (value: unknown) =>
  Number.isInteger(value) && Number(value) >= 0;
const publication = (value: unknown) =>
  ["DRAFT", "PUBLISHED", "ARCHIVED"].includes(String(value));
// Session drafts may be incomplete, but their structure must be safe to render.
export function validStoredDraft(name: string, value: unknown): boolean {
  if (!plain(value)) return false;
  if (name.startsWith("problem:"))
    return (
      text(value.id, 100) &&
      ["ORIGINAL", "LEETCODE"].includes(String(value.source)) &&
      optionalText(value.contentId, 100) &&
      optionalText(value.url, 2000) &&
      (value.externalPremium === undefined ||
        typeof value.externalPremium === "boolean") &&
      text(value.title, 200) &&
      text(value.topic, 100) &&
      ["Easy", "Medium", "Hard"].includes(String(value.difficulty)) &&
      typeof value.minutes === "number" &&
      Number.isFinite(value.minutes) &&
      version(value.version) &&
      publication(value.publication) &&
      (value.liveVersion == null || version(value.liveVersion))
    );
  if (name.startsWith("folder:"))
    return (
      text(value.slug, 100) &&
      text(value.title, 200) &&
      text(value.summary, 2000) &&
      optionalText(value.company, 100) &&
      ["FREE", "COMPANY_PASS"].includes(String(value.access)) &&
      typeof value.illustrative === "boolean" &&
      version(value.version) &&
      publication(value.publication) &&
      (value.liveVersion == null || version(value.liveVersion)) &&
      Array.isArray(value.sections) &&
      value.sections.length <= 30 &&
      value.sections.every(
        (section) =>
          plain(section) &&
          text(section.id, 100) &&
          text(section.title, 180) &&
          Array.isArray(section.problemIds) &&
          section.problemIds.length <= 500 &&
          section.problemIds.every((id) => text(id, 100)),
      ) &&
      value.sections.reduce(
        (sum, section) => sum + section.problemIds.length,
        0,
      ) <= 500
    );
  if (name === "company-product")
    return (
      value.id === "company-pass" &&
      text(value.title, 180) &&
      typeof value.priceMinor === "number" &&
      Number.isInteger(value.priceMinor) &&
      text(value.price, 30) &&
      ["USD", "INR", "EUR", "GBP"].includes(String(value.currency)) &&
      version(value.editVersion) &&
      typeof value.paymentAvailable === "boolean"
    );
  if (name === "metadata-import")
    return (
      ["JSON", "CSV"].includes(String(value.format)) &&
      text(value.JSON, 500000) &&
      text(value.CSV, 500000)
    );
  return false;
}
export function restoreDraft<T>(
  raw: string | null,
  name: string,
  original: T,
): { draft: T; baseline: T; warning: string } {
  const fallback = {
    draft: structuredClone(original),
    baseline: structuredClone(original),
    warning: "",
  };
  if (raw === null) return fallback;
  try {
    if (
      raw.length > 1048576 ||
      new TextEncoder().encode(raw).byteLength > 1048576
    )
      throw new Error("oversized");
    const parsed: unknown = JSON.parse(raw);
    if (
      !plain(parsed) ||
      !validStoredDraft(name, parsed.draft) ||
      !validStoredDraft(name, parsed.baseline)
    )
      throw new Error("invalid structure");
    const baseline = parsed.baseline as Record<string, unknown>,
      current = original as Record<string, unknown>;
    if (
      ("id" in current && baseline.id !== current.id) ||
      ("slug" in current && baseline.slug !== current.slug)
    )
      throw new Error("different record");
    if (
      Number(current.version) > 0 &&
      (parsed.draft as Record<string, unknown>).id !== baseline.id &&
      name.startsWith("problem:")
    )
      throw new Error("changed stable ID");
    if (
      Number(current.version) > 0 &&
      (parsed.draft as Record<string, unknown>).slug !== baseline.slug &&
      name.startsWith("folder:")
    )
      throw new Error("changed stable ID");
    return {
      draft: parsed.draft as T,
      baseline: parsed.baseline as T,
      warning: "",
    };
  } catch {
    return {
      ...fallback,
      warning:
        "The stored session draft was invalid or too large. The saved server edition is shown; the stored text has not been applied.",
    };
  }
}
export function leetCodeUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ["leetcode.com", "www.leetcode.com"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      /^\/problems\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}
export function problemErrors(
  value: DsaProblem,
  subject: StudioSubject = "DSA",
) {
  const errors: string[] = [];
  if (!stableId.test(value.id))
    errors.push(
      "Problem ID must contain 2–100 lowercase letters, numbers or hyphens.",
    );
  if (!value.title.trim() || value.title.length > 200)
    errors.push("Add a problem title of up to 200 characters.");
  if (!value.topic.trim() || value.topic.length > 100)
    errors.push("Add a topic of up to 100 characters.");
  if (!["Easy", "Medium", "Hard"].includes(value.difficulty))
    errors.push("Choose a supported difficulty.");
  if (
    !Number.isInteger(value.minutes) ||
    value.minutes < 1 ||
    value.minutes > 240
  )
    errors.push("Estimated time must be a whole number from 1 to 240 minutes.");
  if (value.source === "LEETCODE" && !leetCodeUrl(value.url ?? ""))
    errors.push(
      "Use a direct HTTPS LeetCode problem URL without query parameters or fragments.",
    );
  if (value.source === "ORIGINAL" && !stableId.test(value.contentId ?? ""))
    errors.push(`Choose the stable ID of an original ${subject} exercise.`);
  return errors;
}
export function problemBody(value: DsaProblem) {
  return {
    id: value.id,
    source: value.source,
    contentId: value.source === "ORIGINAL" ? value.contentId : null,
    url: value.source === "LEETCODE" ? value.url : null,
    externalPremium:
      value.source === "LEETCODE" && value.externalPremium === true,
    title: value.title.trim(),
    topic: value.topic.trim(),
    difficulty: value.difficulty,
    minutes: value.minutes,
  };
}
export function folderErrors(value: DsaFolder, publishing = true) {
  const errors: string[] = [];
  if (!stableId.test(value.slug))
    errors.push(
      "Collection ID must contain 2–100 lowercase letters, numbers or hyphens.",
    );
  if (!value.title.trim() || value.title.length > 200)
    errors.push("Add a collection title of up to 200 characters.");
  if (!value.summary.trim() || value.summary.length > 2000)
    errors.push("Add a collection summary of up to 2,000 characters.");
  if (publishing && !value.sections.length)
    errors.push("Add at least one section before publishing.");
  if (value.sections.length > 30)
    errors.push("A collection supports up to 30 sections.");
  const sectionIds = new Set<string>(),
    problems = new Set<string>();
  for (const [index, section] of value.sections.entries()) {
    if (!stableId.test(section.id) || sectionIds.has(section.id))
      errors.push(`Section ${index + 1} needs a unique stable ID.`);
    sectionIds.add(section.id);
    if (!section.title.trim())
      errors.push(`Section ${index + 1} needs a title.`);
    for (const id of section.problemIds) {
      if (problems.has(id))
        errors.push(`Problem ${id} appears more than once in this collection.`);
      problems.add(id);
    }
  }
  if (publishing && !problems.size)
    errors.push("Add at least one problem before publishing.");
  if (problems.size > 500)
    errors.push("A collection supports up to 500 problem memberships.");
  if (
    value.company?.trim() &&
    (value.access !== "COMPANY_PASS" || !value.illustrative)
  )
    errors.push(
      "Company-labelled collections require Company pass access and an illustrative-practice acknowledgement.",
    );
  return errors;
}
export function folderBody(value: DsaFolder) {
  return {
    slug: value.slug,
    title: value.title.trim(),
    summary: value.summary.trim(),
    company: value.company?.trim() || null,
    access: value.access,
    illustrative: value.illustrative,
    sections: value.sections.map((section) => ({
      ...section,
      title: section.title.trim(),
      problemIds: [...section.problemIds],
    })),
  };
}
export function move<T>(items: T[], index: number, direction: -1 | 1) {
  const target = index + direction;
  if (
    index < 0 ||
    target < 0 ||
    index >= items.length ||
    target >= items.length
  )
    return items;
  const next = [...items];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
export function addProblems(
  sections: DsaSection[],
  sectionId: string,
  ids: string[],
) {
  const existing = new Set(sections.flatMap((section) => section.problemIds));
  const fresh = [...new Set(ids)].filter((id) => !existing.has(id));
  return sections.map((section) =>
    section.id === sectionId
      ? { ...section, problemIds: [...section.problemIds, ...fresh] }
      : section,
  );
}
export function buildImport(
  text: string,
  format: "JSON" | "CSV",
  dryRun: boolean,
) {
  if (!text.trim()) throw new Error("Paste the metadata you want to import.");
  if (text.length > 500000)
    throw new Error(
      "Split this import into smaller batches of up to 500 metadata rows.",
    );
  if (format === "CSV") return { format, csv: text, dryRun };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      "The JSON could not be read. Check commas, quotes and brackets.",
    );
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? (parsed as { items?: unknown }).items
      : undefined;
  if (!Array.isArray(items) || !items.length || items.length > 500)
    throw new Error(
      "Provide an array of 1–500 metadata rows, or an object with that items array.",
    );
  const keys = new Set([
    "url",
    "title",
    "topic",
    "difficulty",
    "minutes",
    "externalPremium",
  ]);
  for (const [index, item] of items.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item))
      throw new Error(`Row ${index + 1} must be a metadata object.`);
    if (Object.keys(item).some((key) => !keys.has(key)))
      throw new Error(
        `Row ${index + 1} contains unsupported fields. Import only URL, title, topic, difficulty and minutes; no statements, code or solutions.`,
      );
    if (
      item.externalPremium !== undefined &&
      typeof item.externalPremium !== "boolean"
    )
      throw new Error(
        `Row ${index + 1} needs a true or false externalPremium flag.`,
      );
    if (typeof item.url !== "string" || !leetCodeUrl(item.url))
      throw new Error(
        `Row ${index + 1} needs a direct HTTPS LeetCode problem URL.`,
      );
    if (
      typeof item.title !== "string" ||
      !item.title.trim() ||
      typeof item.topic !== "string" ||
      !item.topic.trim()
    )
      throw new Error(`Row ${index + 1} needs a title and topic.`);
    if (
      !["Easy", "Medium", "Hard"].includes(item.difficulty) ||
      !Number.isInteger(item.minutes) ||
      item.minutes < 1 ||
      item.minutes > 240
    )
      throw new Error(
        `Row ${index + 1} needs a supported difficulty and 1–240 whole minutes.`,
      );
  }
  return { format, items: items as DsaImportItem[], dryRun };
}
export function priceMinor(value: string) {
  if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return minor >= 100 && minor <= 1000000 ? minor : null;
}
