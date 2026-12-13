/** Wire DTOs keep task completion separate from verified learning evidence. */
export type PlannerTaskStatus = "PENDING" | "COMPLETED" | "SKIPPED";
export type PlannerPriority = "LOW" | "NORMAL" | "HIGH";
export type PlannerTaskSource = "CONTENT" | "APTITUDE" | "CUSTOM" | "UNKNOWN";

export interface PlannerDayAvailability {
  /** ISO weekday: Monday=1, Sunday=7. Zero minutes is an unavailable day. */
  day: number;
  minutes: number;
}
export interface PlannerDateOverride {
  date: string;
  minutes: number;
}
export interface PlannerTask {
  id: string;
  contentId: string | null;
  aptitudeSetId: string | null;
  aptitudeSection?: string | null;
  title: string;
  kind: string;
  topic: string;
  available: boolean;
  href: string | null;
  scheduledDate: string | null;
  minutes: number;
  status: PlannerTaskStatus;
  manual: boolean;
  priority: PlannerPriority;
  notes: string;
  editVersion: number;
  /** UTC timestamp; older completed tasks can legitimately have no timestamp. */
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface PlannerSnapshot {
  tasks: PlannerTask[];
  days: string;
  minutesPerDay: number;
  targetDate: string;
  paused: boolean;
  today: string;
  timezone: string;
  goals: string[];
  aptitudeGoals: string[];
  weeklyAvailability: PlannerDayAvailability[];
  overrides: PlannerDateOverride[];
  capacityMinutes: number;
  requiredMinutes: number;
  shortfallMinutes: number;
  preferencesVersion: number;
  /** Compatibility alias; new requests use the plural canonical field. */
  preferenceVersion?: number;
  readiness: { configured: boolean; paused: boolean };
  warnings: string[];
}

/** Editable form values. Server-owned revision/today are supplied at submission. */
export interface PlannerPreferences {
  days: number[];
  minutesPerDay: number;
  targetDate: string;
  goals: string[];
  aptitudeGoals: string[];
  weeklyAvailability: PlannerDayAvailability[];
  overrides: PlannerDateOverride[];
}
export interface PlannerGenerationRequest {
  days: number[];
  minutesPerDay: number;
  targetDate: string;
  goals: string[];
  aptitudeGoals: string[];
  weeklyAvailability: PlannerDayAvailability[];
  expectedPreferencesVersion: number;
  expectedVersion?: number;
  /** Required by the UI when applying a previously reviewed generation. */
  previewFingerprint?: string;
}
export interface PlannerProposedTask {
  contentId: string | null;
  aptitudeSetId: string | null;
  title: string;
  kind: string;
  topic: string;
  minutes: number;
  scheduledDate: string;
  href: string | null;
}
export interface PlannerUnscheduledTask {
  contentId: string | null;
  aptitudeSetId: string | null;
  title: string;
  minutes: number;
  reason: string;
  kind?: string;
  topic?: string;
  taskId?: string;
}
export interface PlannerPreview {
  proposedTasks: PlannerProposedTask[];
  unscheduled: PlannerUnscheduledTask[];
  preserved: {
    total: number;
    completed: number;
    skipped: number;
    manual: number;
  };
  /** Exact existing automatic rows replaced only after the learner applies. */
  replacedTasks?: {
    id: string;
    title: string;
    scheduledDate: string | null;
    minutes: number;
  }[];
  replacedAutomaticCount?: number;
  capacityMinutes: number;
  requiredMinutes: number;
  shortfallMinutes: number;
  warnings: string[];
  previewFingerprint: string;
  today: string;
  timezone: string;
}
export interface PlannerRebalanceMove {
  taskId: string;
  editVersion: number;
  fromDate: string | null;
  toDate: string;
  minutes: number;
  title: string;
}
export interface PlannerRebalancePreview extends PlannerPreview {
  moves: PlannerRebalanceMove[];
}
export interface PlannerFilters {
  q?: string;
  status?: PlannerTaskStatus | "ALL" | "";
  priority?: PlannerPriority | "ALL" | "";
  source?: PlannerTaskSource | "ALL" | "";
}
export type PlannerTouchedPreferences = Partial<
  Record<keyof PlannerPreferences, boolean>
>;
export interface PlannerDayLoad {
  /** False when the date/input/durations cannot be interpreted truthfully. */
  known: boolean;
  taskCount: number;
  plannedMinutes: number;
  pendingMinutes: number;
  completedMinutes: number;
  skippedMinutes: number;
  pendingCount: number;
  completedCount: number;
  skippedCount: number;
  unknownDurationCount: number;
  invalidTaskCount: number;
}
export interface PlannerStatistics {
  known: boolean;
  total: number;
  pending: number;
  completed: number;
  skipped: number;
  backlog: number;
  overdue: number;
  completedThisWeek: number;
  completedThisWeekMinutes: number;
  /** False when a completed task has no usable completion timestamp. */
  completedThisWeekKnown: boolean;
  unknownCompletionDates: number;
  unknownDurationCount: number;
  invalidTaskCount: number;
}
