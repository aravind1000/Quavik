import {
  practiceSubjects,
  type DsaFolder,
  type DsaOverview,
  type PracticeSubject,
} from "./dsa-types";

export interface CompanyRailFolder extends DsaFolder {
  href: string;
}
export interface CompanyRailSummary {
  id: string;
  name: string;
  folders: CompanyRailFolder[];
  collectionCount: number;
  lockedCollectionCount: number;
  illustrative: "ALL" | "SOME" | "NONE";
  href: string | null;
}
export interface CompanyRailOptions {
  query?: string;
  page?: number;
  size?: number;
  subject?: PracticeSubject;
}
export interface CompanyRailPage {
  loaded: boolean;
  items: CompanyRailSummary[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
}
export interface DsaProgressSummary {
  known: boolean;
  invalid: boolean;
  total: number | null;
  completed: number | null;
  remaining: number | null;
  fraction: number | null;
  percent: number | null;
  selfCompleted: number | null;
  verified: number | null;
  review: number | null;
  explanation: string;
}

const normalized = (value: string) =>
  value.normalize("NFKC").trim().replace(/\s+/g, " ");
const searchKey = (value: string) => normalized(value).toLowerCase();

/** Company counts are collections, not unique problems across overlapping folders. */
export function companyRailPage(
  folders: readonly DsaFolder[] | undefined,
  { query = "", page = 0, size = 12, subject = "DSA" }: CompanyRailOptions = {},
): CompanyRailPage {
  const groups = new Map<string, CompanyRailFolder[]>();
  const names = new Map<string, string>();
  const seen = new Set<string>();
  for (const folder of folders ?? []) {
    const name = folder.company ? normalized(folder.company) : "";
    if (!name || seen.has(folder.id)) continue;
    seen.add(folder.id);
    const id = searchKey(name);
    const entry = {
      ...folder,
      href:
        practiceSubjects[subject].basePath +
        "/companies/" +
        encodeURIComponent(folder.slug),
    };
    if (!groups.has(id)) {
      names.set(id, name);
      groups.set(id, []);
    }
    groups.get(id)!.push(entry);
  }
  const needle = searchKey(query);
  const summaries: CompanyRailSummary[] = [...groups].flatMap(
    ([id, entries]) => {
      const name = names.get(id)!;
      if (
        needle &&
        ![
          name,
          ...entries.flatMap((folder) => [folder.title, folder.summary]),
        ].some((value) => searchKey(value).includes(needle))
      )
        return [];
      const illustrative = entries.filter(
        (folder) => folder.illustrative,
      ).length;
      return [
        {
          id,
          name,
          folders: entries,
          collectionCount: entries.length,
          lockedCollectionCount: entries.filter((folder) => folder.locked)
            .length,
          illustrative:
            illustrative === entries.length
              ? "ALL"
              : illustrative
                ? "SOME"
                : "NONE",
          href: entries.length === 1 ? entries[0].href : null,
        },
      ];
    },
  );
  const boundedSize = Number.isFinite(size)
    ? Math.min(50, Math.max(1, Math.floor(size)))
    : 12;
  const totalPages = Math.max(1, Math.ceil(summaries.length / boundedSize));
  const boundedPage = Number.isFinite(page)
    ? Math.min(totalPages - 1, Math.max(0, Math.floor(page)))
    : 0;
  return {
    loaded: folders !== undefined,
    total: summaries.length,
    page: boundedPage,
    size: boundedSize,
    totalPages,
    items: summaries.slice(
      boundedPage * boundedSize,
      (boundedPage + 1) * boundedSize,
    ),
  };
}

const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Uses the server's unique completion union; self-marks and verification may overlap. */
export function dsaProgressSummary(
  counts: DsaOverview["counts"] | undefined,
  authenticated: boolean,
): DsaProgressSummary {
  const total = count(counts?.total) ? counts.total : null;
  const unknown = (invalid: boolean): DsaProgressSummary => ({
    known: false,
    invalid,
    total,
    completed: null,
    remaining: null,
    fraction: null,
    percent: null,
    selfCompleted: null,
    verified: null,
    review: null,
    explanation:
      "Completion combines current self-marks and trusted verified solutions, which may overlap. " +
      "Review records are independent and may refer to an earlier version. Local runs do not award verification.",
  });
  if (!counts) return unknown(false);
  if (total === null) return unknown(true);
  if (!authenticated) return unknown(false);
  const { completed, selfCompleted, verified, review } = counts;
  if (
    ![completed, selfCompleted, verified, review].every(
      (value) => count(value) && value <= total,
    ) ||
    Math.max(selfCompleted, verified) > completed ||
    completed > selfCompleted + verified
  )
    return unknown(true);
  const fraction = total ? Math.min(1, Math.max(0, completed / total)) : 0;
  return {
    ...unknown(false),
    known: true,
    completed,
    remaining: total - completed,
    fraction,
    percent: Math.round(fraction * 100),
    selfCompleted,
    verified,
    review,
  };
}
