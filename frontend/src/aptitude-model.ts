import type {
  AptitudeSection,
  AptitudeSession,
  AptitudeSet,
} from "./aptitude-types";

export function aptitudeBase(section: AptitudeSection) {
  return "/aptitude/" + section.toLowerCase();
}
export function aptitudeSetPath(
  set: Pick<AptitudeSet, "id" | "section">,
  session?: string,
) {
  return (
    aptitudeBase(set.section) +
    "/sets/" +
    encodeURIComponent(set.id) +
    (session ? "?session=" + encodeURIComponent(session) : "")
  );
}
export function aptitudeSection(
  value: string | undefined,
): AptitudeSection | undefined {
  const section = value?.toUpperCase();
  return section === "QUANTITATIVE" ||
    section === "LOGICAL" ||
    section === "VERBAL"
    ? section
    : undefined;
}
export function sessionElapsed(
  session: AptitudeSession,
  updatedAt: number,
  now: number,
) {
  const increment =
    session.status === "ACTIVE"
      ? Math.max(0, Math.floor((now - updatedAt) / 1000))
      : 0;
  return Math.min(
    session.durationSeconds,
    Math.max(0, session.elapsedSeconds + increment),
  );
}
export function questionIndex(value: string | null, count: number) {
  const index = value && /^\d+$/.test(value) ? Number(value) : 0;
  return Math.max(0, Math.min(count - 1, index));
}
