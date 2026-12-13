export const practiceSubjects = {
  DSA: {
    basePath: "/dsa",
    title: "DSA Practice",
    eyebrow: "PRACTICE / DATA STRUCTURES & ALGORITHMS",
  },
  SQL: {
    basePath: "/sql",
    title: "SQL Practice",
    eyebrow: "PRACTICE / STRUCTURED QUERY LANGUAGE",
  },
} as const;
export type PracticeSubject = keyof typeof practiceSubjects;

export type DsaStatus = "NOT_STARTED" | "SELF_COMPLETED" | "REVIEW";
export interface DsaProblem {
  id: string;
  version: number;
  title: string;
  source: "ORIGINAL" | "LEETCODE";
  contentId: string | null;
  url: string | null;
  externalPremium?: boolean;
  topic: string;
  difficulty: string;
  minutes: number;
  status: DsaStatus;
  verified: boolean;
  bookmarked: boolean;
  progressVersion: number | null;
  versionChanged: boolean;
}
export interface DsaFolder {
  id: string;
  slug: string;
  title: string;
  summary: string;
  company: string | null;
  access: "FREE" | "COMPANY_PASS";
  illustrative: boolean;
  version: number;
  locked: boolean;
  problemCount: number;
  completedCount: number | null;
}
export interface DsaFolderDetail extends DsaFolder {
  sections: { id: string; title: string; problems: DsaProblem[] }[];
}
export interface CompanyPassProduct {
  id: string;
  title: string;
  priceMinor: number;
  currency: string;
  editVersion: number;
  paymentAvailable: boolean;
}
export interface DsaOverview {
  folders: DsaFolder[];
  counts: {
    total: number;
    original: number;
    external: number;
    easy: number;
    medium: number;
    hard: number;
    completed: number;
    selfCompleted: number;
    review: number;
    verified: number;
  };
  source: { status: string; message: string };
  product: CompanyPassProduct;
  companyAccess: boolean;
  filterOptions: { topics: string[]; difficulties: string[] };
}
export interface DsaProblemPage {
  items: DsaProblem[];
  total: number;
  page: number;
  size: number;
}

export function dsaProblemDestination(problem: DsaProblem): string | undefined {
  if (problem.source === "ORIGINAL" && problem.contentId)
    return "/content/" + encodeURIComponent(problem.contentId);
  if (problem.source !== "LEETCODE" || !problem.url) return;
  try {
    const url = new URL(problem.url);
    if (
      ["https://leetcode.com", "https://www.leetcode.com"].includes(
        url.origin,
      ) &&
      /^\/problems\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(url.pathname) &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    /* Unusable metadata stays unavailable rather than becoming a destination. */
  }
}
export function dsaProgressLabel(problem: DsaProblem): string {
  if (problem.verified) return "Verified";
  if (problem.versionChanged) return "Earlier version";
  if (problem.status === "SELF_COMPLETED") return "Self-marked";
  if (problem.status === "REVIEW") return "Review";
  return "Not started";
}

export function dsaMatchesStatus(problem: DsaProblem, status: string): boolean {
  if (!status) return true;
  if (status === "VERIFIED") return problem.verified;
  if (status === "NOT_STARTED") {
    const completed =
      problem.verified ||
      (!problem.versionChanged && problem.status === "SELF_COMPLETED");
    return (
      !completed && (problem.status === "NOT_STARTED" || problem.versionChanged)
    );
  }
  return problem.status === status && !problem.versionChanged;
}
