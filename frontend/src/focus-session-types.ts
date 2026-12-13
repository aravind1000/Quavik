export type FocusStatus = "RUNNING" | "PAUSED" | "COMPLETED" | "CANCELLED";
export type FocusOutcome = "ACHIEVED" | "PARTIAL" | "BLOCKED" | "NOT_RECORDED";
export interface FocusSession {
  clientRequestId?: string | null;
  routineId?: string | null;
  routineName?: string | null;
  breakMinutes?: number;
  id: string;
  label: string;
  contentId: string | null;
  contentHref?: string | null;
  contentKind?: string | null;
  status: FocusStatus;
  plannedMinutes: number;
  startedAt: string;
  runningSince: string | null;
  pausedAt: string | null;
  finishedAt: string | null;
  elapsedSeconds: number;
  creditedSeconds: number;
  timezone: string;
  studyDate: string;
  expired: boolean;
  provenance: "RECORDED_TIMER";
  limitPlanId: string;
  maxMinutesAtStart: number;
  startsPerDayAtStart: number;
  editVersion: number;
  outcome: FocusOutcome;
  reflection: string;
}
export interface FocusCapabilities {
  planId: string;
  planName: string;
  maxStartsPerDay: number;
  maxMinutes: number;
  historyDays: number;
  exportAllowed: boolean;
  routinesAllowed: boolean;
  maxRoutines: number;
  dailyLimitSeconds: number;
}
export interface FocusPreferences {
  version: number;
  dailyGoalMinutes: number;
  defaultMinutes: number;
  breakMinutes: number;
  updatedAt: string | null;
}
export interface FocusSnapshot {
  items: FocusSession[];
  active: FocusSession | null;
  todaySeconds: number;
  dayLimitSeconds: number;
  timezone: string;
  localDate: string;
  page: number;
  size: number;
  total: number;
  from: string;
  to: string;
  preferences: FocusPreferences;
  capabilities: FocusCapabilities;
  usage: { startsToday: number; remainingStarts: number };
}
export interface FocusSummary {
  days: number;
  from: string;
  to: string;
  timezone: string;
  localDate: string;
  totalCreditedSeconds: number;
  completedSessions: number;
  startedSessions: number;
  goalDays: number;
  dailyGoalMinutes: number;
  byDay: {
    date: string;
    creditedSeconds: number;
    completedSessions: number;
    starts: number;
  }[];
  provenance: "RECORDED_TIMER";
}
export interface FocusRoutine {
  id: string;
  name: string;
  plannedMinutes: number;
  breakMinutes: number;
  notes: string;
  editVersion: number;
  createdAt: string;
  updatedAt: string;
}
export interface FocusStartDraft {
  label: string;
  plannedMinutes: number;
  contentId: string | null;
  routineId: string | null;
}
export interface FocusPendingStart {
  clientRequestId: string;
  label: string;
  plannedMinutes: number;
  contentId: string | null;
  routineId?: string;
}
export interface FocusLocalBreak {
  focusVersion: number;
  sessionId: string;
  status: "RUNNING" | "PAUSED";
  endAt: number;
  remainingSeconds: number;
}
