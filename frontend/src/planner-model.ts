import { addCalendarDays, localToday } from "./time";
import type {
  PlannerDayAvailability,
  PlannerDayLoad,
  PlannerFilters,
  PlannerGenerationRequest,
  PlannerPreferences,
  PlannerPriority,
  PlannerStatistics,
  PlannerTask,
  PlannerTaskSource,
  PlannerTaskStatus,
  PlannerTouchedPreferences,
} from "./planner-types";

const statuses = ["PENDING", "COMPLETED", "SKIPPED"] as const;
const priorities = ["HIGH", "NORMAL", "LOW"] as const;
const sources = ["CONTENT", "APTITUDE", "CUSTOM", "UNKNOWN"] as const;
const stableId = /^[a-z0-9][a-z0-9-]{0,199}$/;
const MAX_TASKS = 10000;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max;
const taskMinutes = (value: unknown) => integer(value, 1, 480);
const budgetMinutes = (value: unknown) => integer(value, 0, 480);
const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : "";
const validId = (value: unknown): value is string =>
  typeof value === "string" && stableId.test(value);

/** Reject whitespace and impossible dates instead of JavaScript's date rollover. */
export function isCalendarDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith("0000-")
  )
    return false;
  const parsed = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}
export function shiftCalendarDate(date: string, days: number): string | null {
  if (
    !isCalendarDate(date) ||
    !Number.isSafeInteger(days) ||
    Math.abs(days) > 3660000
  )
    return null;
  try {
    const result = addCalendarDays(date, days);
    return isCalendarDate(result) ? result : null;
  } catch {
    return null;
  }
}
export const shiftDate = shiftCalendarDate;
export function weekDates(date: string): string[] {
  if (!isCalendarDate(date)) return [];
  const day = new Date(date + "T12:00:00Z").getUTCDay() || 7;
  const monday = shiftCalendarDate(date, 1 - day);
  if (!monday) return [];
  const dates = Array.from({ length: 7 }, (_, i) =>
    shiftCalendarDate(monday, i),
  );
  return dates.every((item): item is string => item !== null) ? dates : [];
}

function daysFrom(value: unknown): number[] | null {
  const values =
    typeof value === "string" ? (value === "" ? [] : value.split(",")) : value;
  if (!Array.isArray(values) || values.length > 7) return null;
  const days = values.map((day) =>
    typeof day === "string" && /^[1-7]$/.test(day) ? Number(day) : day,
  );
  return days.every((day): day is number => integer(day, 1, 7)) &&
    new Set(days).size === days.length
    ? [...days].sort((a, b) => a - b)
    : null;
}
function weeklyFrom(value: unknown): PlannerDayAvailability[] | null {
  if (!Array.isArray(value) || value.length > 7) return null;
  const values = new Map<number, number>();
  for (const row of value) {
    const entry = object(row);
    if (
      !entry ||
      !integer(entry.day, 1, 7) ||
      !budgetMinutes(entry.minutes) ||
      values.has(entry.day)
    )
      return null;
    values.set(entry.day, entry.minutes);
  }
  return Array.from({ length: 7 }, (_, i) => ({
    day: i + 1,
    minutes: values.get(i + 1) ?? 0,
  }));
}
const uniformWeek = (
  days: number[],
  minutes: number,
): PlannerDayAvailability[] =>
  Array.from({ length: 7 }, (_, i) => ({
    day: i + 1,
    minutes: days.includes(i + 1) ? minutes : 0,
  }));

/** A zero override is deliberate unavailability, never a truthy-fallback case. */
export function dayCapacity(date: string, preferences: unknown): number | null {
  const input = object(preferences);
  if (!isCalendarDate(date) || !input) return null;
  if (input.overrides !== undefined) {
    if (!Array.isArray(input.overrides) || input.overrides.length > 1000)
      return null;
    const seen = new Set<string>();
    let override: number | undefined;
    for (const value of input.overrides) {
      const row = object(value);
      if (
        !row ||
        !isCalendarDate(row.date) ||
        !budgetMinutes(row.minutes) ||
        seen.has(row.date)
      )
        return null;
      seen.add(row.date);
      if (row.date === date) override = row.minutes;
    }
    if (override !== undefined) return override;
  }
  const day = new Date(date + "T12:00:00Z").getUTCDay() || 7;
  if (input.weeklyAvailability !== undefined) {
    const week = weeklyFrom(input.weeklyAvailability);
    return week ? week[day - 1].minutes : null;
  }
  const days = daysFrom(input.days);
  return days && integer(input.minutesPerDay, 10, 480)
    ? days.includes(day)
      ? input.minutesPerDay
      : 0
    : null;
}

function inspectTasks(input: unknown) {
  if (!Array.isArray(input)) return { tasks: [] as PlannerTask[], invalid: 1 };
  const tasks: PlannerTask[] = [],
    seen = new Set<string>();
  let invalid = Math.max(0, input.length - MAX_TASKS);
  for (const value of input.slice(0, MAX_TASKS)) {
    const row = object(value);
    if (
      !row ||
      !validId(row.id) ||
      seen.has(row.id) ||
      !statuses.includes(row.status as PlannerTaskStatus) ||
      !(row.scheduledDate === null || isCalendarDate(row.scheduledDate))
    ) {
      invalid++;
      continue;
    }
    seen.add(row.id);
    tasks.push(value as PlannerTask);
  }
  return { tasks, invalid };
}
export function taskSource(task: unknown): PlannerTaskSource {
  const row = object(task);
  if (!row) return "UNKNOWN";
  const content = row.contentId,
    aptitude = row.aptitudeSetId;
  if (content === null && aptitude === null) return "CUSTOM";
  if (validId(content) && aptitude == null) return "CONTENT";
  if (validId(aptitude) && content == null) return "APTITUDE";
  return "UNKNOWN";
}
/** Only an available server-supplied route matching its source ID can be opened. */
export function taskDestination(task: unknown): string {
  const row = object(task);
  if (!row || row.available !== true || typeof row.href !== "string")
    return "/planner";
  const source = taskSource(task);
  if (source === "CONTENT") {
    const prefix =
      row.kind === "INCIDENT"
        ? "/labs/"
        : ["DSA", "SQL", "DESIGN"].includes(String(row.kind))
          ? "/content/"
          : null;
    return prefix && row.href === prefix + row.contentId
      ? row.href
      : "/planner";
  }
  if (source === "APTITUDE" && row.kind === "APTITUDE") {
    for (const section of ["quantitative", "logical", "verbal"]) {
      if (row.aptitudeSection !== section.toUpperCase()) continue;
      if (row.href === `/aptitude/${section}/sets/${row.aptitudeSetId}`)
        return row.href;
    }
  }
  return "/planner";
}
export function sourceLabel(task: unknown): string {
  const source = taskSource(task),
    kind = object(task)?.kind;
  if (source === "APTITUDE") return "Aptitude set";
  if (source === "CUSTOM") return "Personal task";
  if (source === "CONTENT")
    return (
      (
        {
          DSA: "DSA exercise",
          SQL: "SQL exercise",
          DESIGN: "Design exercise",
          INCIDENT: "Incident lab",
        } as Record<string, string>
      )[String(kind)] ?? "Learning item"
    );
  return "Source unavailable";
}
export const statusLabel = (value: unknown): string =>
  (
    ({
      PENDING: "Pending",
      COMPLETED: "Completed",
      SKIPPED: "Skipped",
    }) as Record<string, string>
  )[String(value)] ?? "Status unavailable";
export const priorityLabel = (value: unknown): string =>
  (({ LOW: "Low", NORMAL: "Normal", HIGH: "High" }) as Record<string, string>)[
    String(value)
  ] ?? "Priority unavailable";

export function filterPlannerTasks(
  input: unknown,
  filters: PlannerFilters = {},
): PlannerTask[] {
  if (
    filters.status &&
    filters.status !== "ALL" &&
    !statuses.includes(filters.status)
  )
    return [];
  if (
    filters.priority &&
    filters.priority !== "ALL" &&
    !priorities.includes(filters.priority)
  )
    return [];
  if (
    filters.source &&
    filters.source !== "ALL" &&
    !sources.includes(filters.source)
  )
    return [];
  const needle = text(filters.q, 200).trim().toLocaleLowerCase("en");
  return inspectTasks(input)
    .tasks.map((task, index) => ({ task, index }))
    .filter(
      ({ task }) =>
        (!filters.status ||
          filters.status === "ALL" ||
          task.status === filters.status) &&
        (!filters.priority ||
          filters.priority === "ALL" ||
          task.priority === filters.priority) &&
        (!filters.source ||
          filters.source === "ALL" ||
          taskSource(task) === filters.source) &&
        (!needle ||
          [
            text(task.title, 180),
            text(task.topic, 80),
            text(task.notes, 4000),
            sourceLabel(task),
          ]
            .join(" ")
            .toLocaleLowerCase("en")
            .includes(needle)),
    )
    .sort((a, b) => {
      const date = (a.task.scheduledDate ?? "9999-99-99").localeCompare(
        b.task.scheduledDate ?? "9999-99-99",
      );
      const priority = (value: unknown) => {
        const index = priorities.indexOf(value as PlannerPriority);
        return index < 0 ? priorities.length : index;
      };
      return (
        date ||
        priority(a.task.priority) - priority(b.task.priority) ||
        statuses.indexOf(a.task.status) - statuses.indexOf(b.task.status) ||
        text(a.task.title, 180).localeCompare(text(b.task.title, 180), "en", {
          sensitivity: "base",
        }) ||
        a.index - b.index
      );
    })
    .map(({ task }) => task);
}

export function dayLoad(input: unknown, date: string): PlannerDayLoad {
  const inspected = inspectTasks(input),
    valid = isCalendarDate(date);
  const result: PlannerDayLoad = {
    known: valid && inspected.invalid === 0,
    taskCount: 0,
    plannedMinutes: 0,
    pendingMinutes: 0,
    completedMinutes: 0,
    skippedMinutes: 0,
    pendingCount: 0,
    completedCount: 0,
    skippedCount: 0,
    unknownDurationCount: 0,
    invalidTaskCount: inspected.invalid,
  };
  if (!valid) return result;
  for (const task of inspected.tasks.filter(
    (task) => task.scheduledDate === date,
  )) {
    result.taskCount++;
    const key =
      task.status === "PENDING"
        ? "pending"
        : task.status === "COMPLETED"
          ? "completed"
          : "skipped";
    result[`${key}Count`]++;
    if (!taskMinutes(task.minutes)) {
      result.unknownDurationCount++;
      result.known = false;
      continue;
    }
    result.plannedMinutes += task.minutes;
    result[`${key}Minutes`] += task.minutes;
  }
  return result;
}
export function agendaBuckets(input: unknown, serverToday: string) {
  const inspected = inspectTasks(input),
    dateKnown = isCalendarDate(serverToday);
  const tasks = filterPlannerTasks(inspected.tasks);
  const pending = tasks.filter((task) => task.status === "PENDING");
  return {
    known: dateKnown && inspected.invalid === 0,
    invalidTaskCount: inspected.invalid,
    dated: tasks.filter((task) => task.scheduledDate !== null),
    backlog: pending.filter((task) => task.scheduledDate === null),
    overdue: dateKnown
      ? pending.filter(
          (task) =>
            task.scheduledDate !== null && task.scheduledDate < serverToday,
        )
      : [],
    today: dateKnown
      ? pending.filter((task) => task.scheduledDate === serverToday)
      : [],
    upcoming: dateKnown
      ? pending.filter(
          (task) =>
            task.scheduledDate !== null && task.scheduledDate > serverToday,
        )
      : [],
    completed: tasks.filter((task) => task.status === "COMPLETED"),
    skipped: tasks.filter((task) => task.status === "SKIPPED"),
  };
}
function completionDate(value: unknown, timezone: string): string | null {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|\+00:00)$/.test(
      value,
    ) ||
    !isCalendarDate(value.slice(0, 10))
  )
    return null;
  const timestamp = new Date(value);
  if (!Number.isFinite(timestamp.getTime())) return null;
  try {
    return localToday(timezone, timestamp);
  } catch {
    return null;
  }
}
export function plannerStats(
  input: unknown,
  serverToday: string,
  timezone: string,
): PlannerStatistics {
  const inspected = inspectTasks(input),
    buckets = agendaBuckets(inspected.tasks, serverToday),
    week = weekDates(serverToday);
  let validZone =
    typeof timezone === "string" &&
    timezone.length > 0 &&
    timezone.length <= 100 &&
    timezone === timezone.trim();
  if (validZone)
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone }).format(new Date(0));
    } catch {
      validZone = false;
    }
  const result: PlannerStatistics = {
    known: inspected.invalid === 0 && week.length === 7 && validZone,
    total: inspected.tasks.length,
    pending: inspected.tasks.filter((task) => task.status === "PENDING").length,
    completed: buckets.completed.length,
    skipped: buckets.skipped.length,
    backlog: buckets.backlog.length,
    overdue: buckets.overdue.length,
    completedThisWeek: 0,
    completedThisWeekMinutes: 0,
    completedThisWeekKnown: true,
    unknownCompletionDates: 0,
    unknownDurationCount: 0,
    invalidTaskCount: inspected.invalid,
  };
  for (const task of inspected.tasks)
    if (!taskMinutes(task.minutes)) {
      result.unknownDurationCount++;
      result.known = false;
    }
  for (const task of buckets.completed) {
    const date = validZone ? completionDate(task.completedAt, timezone) : null;
    if (!date || week.length !== 7 || date > serverToday) {
      result.unknownCompletionDates++;
      continue;
    }
    if (date >= week[0] && date <= week[6]) {
      result.completedThisWeek++;
      if (taskMinutes(task.minutes))
        result.completedThisWeekMinutes += task.minutes;
    }
  }
  result.completedThisWeekKnown =
    result.known && result.unknownCompletionDates === 0;
  return result;
}

function goalIds(value: unknown): string[] {
  return Array.isArray(value) && value.length <= 100 && value.every(validId)
    ? [...value]
    : [];
}
export function preferencesFromSnapshot(
  snapshot: unknown,
  fallbackToday?: string,
): PlannerPreferences {
  const input = object(snapshot) ?? {};
  const today = isCalendarDate(input.today)
    ? input.today
    : isCalendarDate(fallbackToday)
      ? fallbackToday
      : null;
  const minutes = integer(input.minutesPerDay, 10, 480)
    ? input.minutesPerDay
    : 30;
  const days = daysFrom(input.days) ?? [1, 3, 5];
  const weekly =
    input.weeklyAvailability !== undefined
      ? weeklyFrom(input.weeklyAvailability)
      : null;
  const availability = weekly ?? uniformWeek(days, minutes);
  const overrides =
    Array.isArray(input.overrides) && input.overrides.length <= 1000
      ? input.overrides.flatMap((value) => {
          const row = object(value);
          return row && isCalendarDate(row.date) && budgetMinutes(row.minutes)
            ? [{ date: row.date, minutes: row.minutes }]
            : [];
        })
      : [];
  return {
    days: availability.filter((day) => day.minutes > 0).map((day) => day.day),
    minutesPerDay: minutes,
    targetDate:
      input.targetDate === undefined || input.targetDate === null
        ? today
          ? (shiftCalendarDate(today, 28) ?? "")
          : ""
        : isCalendarDate(input.targetDate)
          ? input.targetDate
          : "",
    goals: goalIds(input.goals),
    aptitudeGoals: goalIds(input.aptitudeGoals),
    weeklyAvailability: availability.map((day) => ({ ...day })),
    overrides,
  };
}
export function hydratePlannerPreferences(
  current: PlannerPreferences,
  snapshot: unknown,
  touched: PlannerTouchedPreferences = {},
): PlannerPreferences {
  const saved = preferencesFromSnapshot(snapshot);
  const merged = structuredClone(current);
  for (const key of Object.keys(saved) as (keyof PlannerPreferences)[])
    if (!touched[key])
      Object.assign(merged, { [key]: structuredClone(saved[key]) });
  if (touched.weeklyAvailability) {
    const weekly = weeklyFrom(current.weeklyAvailability);
    if (weekly) {
      merged.weeklyAvailability = weekly;
      merged.days = weekly
        .filter((day) => day.minutes > 0)
        .map((day) => day.day);
    }
  } else if (touched.days || touched.minutesPerDay)
    merged.weeklyAvailability = uniformWeek(merged.days, merged.minutesPerDay);
  else
    merged.days = merged.weeklyAvailability
      .filter((day) => day.minutes > 0)
      .map((day) => day.day);
  return merged;
}

export interface PlannerRequestContext {
  today: string;
  expectedPreferencesVersion?: number;
  /** Old caller alias; conflicts are rejected instead of choosing a revision. */
  expectedVersion?: number;
  requireGoals?: boolean;
}
export type PlannerRequestResult =
  | { ok: true; request: PlannerGenerationRequest; errors: [] }
  | { ok: false; request: null; errors: string[] };
/** Validate inputs only. Feasibility and preserved tasks come from server preview. */
export function buildGenerationRequest(
  preferences: PlannerPreferences,
  context: PlannerRequestContext,
): PlannerRequestResult {
  if (!object(preferences) || !object(context))
    return {
      ok: false,
      request: null,
      errors: ["Planning preferences and server date context are required."],
    };
  const errors: string[] = [];
  const days = daysFrom(preferences.days),
    weekly = weeklyFrom(preferences.weeklyAvailability);
  if (!days)
    errors.push("Choose distinct weekdays from Monday through Sunday.");
  if (!weekly)
    errors.push("Provide distinct weekly budgets from 0 to 480 minutes.");
  if (!integer(preferences.minutesPerDay, 10, 480))
    errors.push("Daily minutes must be an integer from 10 to 480.");
  const latest = isCalendarDate(context.today)
    ? shiftCalendarDate(context.today, 730)
    : null;
  if (!latest) errors.push("The server's planning date is unavailable.");
  if (
    !isCalendarDate(preferences.targetDate) ||
    (latest &&
      (preferences.targetDate < context.today ||
        preferences.targetDate > latest))
  )
    errors.push("Choose a target date from today through the next 730 days.");
  const goals = preferences.goals,
    aptitude = preferences.aptitudeGoals;
  if (
    !Array.isArray(goals) ||
    !Array.isArray(aptitude) ||
    goals.length + aptitude.length > 100 ||
    ![goals, aptitude].every(
      (ids) => ids.every(validId) && new Set(ids).size === ids.length,
    )
  )
    errors.push(
      "Choose at most 100 valid, distinct goals across the two catalogues.",
    );
  else if (
    context.requireGoals !== false &&
    goals.length + aptitude.length === 0
  )
    errors.push(
      "Choose at least one learning or aptitude goal before generating tasks.",
    );
  const version = context.expectedPreferencesVersion ?? context.expectedVersion;
  if (
    !integer(version, 0, Number.MAX_SAFE_INTEGER) ||
    (context.expectedPreferencesVersion !== undefined &&
      context.expectedVersion !== undefined &&
      context.expectedPreferencesVersion !== context.expectedVersion)
  )
    errors.push(
      "Reload saved preferences before submitting an unknown or conflicting version.",
    );
  if (
    errors.length ||
    !weekly ||
    !days ||
    !integer(version, 0, Number.MAX_SAFE_INTEGER)
  )
    return { ok: false, request: null, errors };
  return {
    ok: true,
    errors: [],
    request: {
      days: weekly.filter((day) => day.minutes > 0).map((day) => day.day),
      minutesPerDay: preferences.minutesPerDay,
      targetDate: preferences.targetDate,
      goals: [...goals],
      aptitudeGoals: [...aptitude],
      weeklyAvailability: weekly,
      expectedPreferencesVersion: version,
    },
  };
}
