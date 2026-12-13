import { describe, expect, it } from "vitest";
import {
  agendaBuckets,
  buildGenerationRequest,
  dayCapacity,
  dayLoad,
  filterPlannerTasks,
  hydratePlannerPreferences,
  isCalendarDate,
  plannerStats,
  preferencesFromSnapshot,
  priorityLabel,
  shiftCalendarDate,
  sourceLabel,
  statusLabel,
  taskDestination,
  taskSource,
  weekDates,
} from "./planner-model";
import type { PlannerPreferences, PlannerTask } from "./planner-types";

const today = "2026-11-13";
function task(id: string, patch: Partial<PlannerTask> = {}): PlannerTask {
  return {
    id,
    contentId: "dsa-window-sum",
    aptitudeSetId: null,
    title: "Peak inspection window",
    kind: "DSA",
    topic: "Arrays",
    available: true,
    href: "/content/dsa-window-sum",
    scheduledDate: today,
    minutes: 25,
    status: "PENDING",
    manual: false,
    priority: "NORMAL",
    notes: "",
    editVersion: 1,
    completedAt: null,
    createdAt: "2026-11-12T12:00:00Z",
    updatedAt: "2026-11-12T12:00:00Z",
    ...patch,
  };
}
function preferences(
  patch: Partial<PlannerPreferences> = {},
): PlannerPreferences {
  return {
    days: [1, 3, 5],
    minutesPerDay: 30,
    targetDate: "2026-12-11",
    goals: ["dsa-window-sum"],
    aptitudeGoals: [],
    weeklyAvailability: Array.from({ length: 7 }, (_, i) => ({
      day: i + 1,
      minutes: [1, 3, 5].includes(i + 1) ? 30 : 0,
    })),
    overrides: [],
    ...patch,
  };
}
const context = { today, expectedPreferencesVersion: 3 };

describe("planner calendar dates", () => {
  it("rejects rollover, whitespace, missing padding and timestamps instead of coercing them", () => {
    for (const valid of ["2024-02-29", "2000-02-29", "2026-12-31"])
      expect(isCalendarDate(valid)).toBe(true);
    for (const invalid of [
      "1900-02-29",
      "2026-02-29",
      "2026-04-31",
      "2026-1-01",
      " 2026-11-13",
      "2026-11-13 ",
      "2026-11-13T00:00:00Z",
      "0000-01-01",
      "",
      null,
      20261113,
    ])
      expect(isCalendarDate(invalid)).toBe(false);
  });
  it("aligns Sunday and year-crossing weeks to Monday and includes leap day", () => {
    expect(weekDates("2027-01-03")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(weekDates("2027-01-04")).toEqual([
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
      "2027-01-08",
      "2027-01-09",
      "2027-01-10",
    ]);
    expect(weekDates("2024-02-29")).toEqual([
      "2024-02-26",
      "2024-02-27",
      "2024-02-28",
      "2024-02-29",
      "2024-03-01",
      "2024-03-02",
      "2024-03-03",
    ]);
    expect(weekDates("2026-02-30")).toEqual([]);
  });
  it("shifts date-only values across DST and leap/year boundaries without local-time arithmetic", () => {
    expect(shiftCalendarDate("2026-03-07", 2)).toBe("2026-03-09");
    expect(shiftCalendarDate("2026-10-31", 2)).toBe("2026-11-02");
    expect(shiftCalendarDate("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftCalendarDate("2024-03-01", -1)).toBe("2024-02-29");
    for (const offset of [1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(shiftCalendarDate(today, offset)).toBeNull();
    expect(shiftCalendarDate("2026-02-30", 1)).toBeNull();
  });
});

describe("planner capacity and remaining load", () => {
  it("honours unequal weekdays, a zero override and a positive override on a normally unavailable day", () => {
    const prefs = preferences({
      weeklyAvailability: [
        { day: 1, minutes: 20 },
        { day: 3, minutes: 60 },
      ],
      overrides: [
        { date: "2026-11-09", minutes: 0 },
        { date: "2026-11-12", minutes: 90 },
      ],
    });
    expect(dayCapacity("2026-11-09", prefs)).toBe(0);
    expect(dayCapacity("2026-11-10", prefs)).toBe(0);
    expect(dayCapacity("2026-11-11", prefs)).toBe(60);
    expect(dayCapacity("2026-11-12", prefs)).toBe(90);
    expect(dayCapacity("2026-11-16", prefs)).toBe(20);
  });
  it("supports legacy days while an explicitly supplied empty week remains unavailable", () => {
    expect(
      dayCapacity("2026-11-09", { days: "1,3,5", minutesPerDay: 45 }),
    ).toBe(45);
    expect(
      dayCapacity("2026-11-10", { days: [1, 3, 5], minutesPerDay: 45 }),
    ).toBe(0);
    expect(
      dayCapacity("2026-11-09", {
        days: [1],
        minutesPerDay: 45,
        weeklyAvailability: [],
      }),
    ).toBe(0);
    expect(
      dayCapacity("2026-11-09", { days: "1, 3", minutesPerDay: 45 }),
    ).toBeNull();
  });
  it("returns unknown for malformed budgets or ambiguous duplicate overrides instead of falling back", () => {
    for (const minutes of [-1, 481, 2.5, "30"])
      expect(
        dayCapacity(today, { weeklyAvailability: [{ day: 5, minutes }] }),
      ).toBeNull();
    expect(
      dayCapacity(
        today,
        preferences({
          overrides: [
            { date: today, minutes: 0 },
            { date: today, minutes: 90 },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      dayCapacity(today, {
        weeklyAvailability: [
          { day: 5, minutes: 20 },
          { day: 5, minutes: 30 },
        ],
      }),
    ).toBeNull();
    expect(dayCapacity(" 2026-11-13", preferences())).toBeNull();
    expect(dayCapacity(today, null)).toBeNull();
  });
  it("keeps completed and skipped minutes separate from the pending capacity reservation", () => {
    const tasks = [
      task("pending", { minutes: 30 }),
      task("done", { minutes: 25, status: "COMPLETED" }),
      task("skipped", { minutes: 10, status: "SKIPPED" }),
      task("backlog", { minutes: 40, scheduledDate: null }),
      task("tomorrow", { minutes: 20, scheduledDate: "2026-11-14" }),
    ];
    expect(dayLoad(tasks, today)).toMatchObject({
      known: true,
      taskCount: 3,
      plannedMinutes: 65,
      pendingMinutes: 30,
      completedMinutes: 25,
      skippedMinutes: 10,
      pendingCount: 1,
      completedCount: 1,
      skippedCount: 1,
    });
    const capacity = dayCapacity(
      today,
      preferences({ overrides: [{ date: today, minutes: 60 }] }),
    )!;
    expect(capacity - dayLoad(tasks, today).pendingMinutes).toBe(30);
  });
  it("does not coerce missing/string durations or double-count duplicate task IDs", () => {
    const invalid = { ...task("string-minutes"), minutes: "25" };
    expect(dayLoad([invalid], today)).toMatchObject({
      known: false,
      taskCount: 1,
      pendingCount: 1,
      pendingMinutes: 0,
      unknownDurationCount: 1,
    });
    expect(dayLoad([task("same"), task("same")], today)).toMatchObject({
      known: false,
      taskCount: 1,
      invalidTaskCount: 1,
      pendingMinutes: 25,
    });
    expect(dayLoad(undefined, today)).toMatchObject({
      known: false,
      invalidTaskCount: 1,
    });
    expect(
      dayLoad([task("bad-date", { scheduledDate: "2026-02-30" })], today),
    ).toMatchObject({ known: false, invalidTaskCount: 1, taskCount: 0 });
  });
});

describe("planner source and route provenance", () => {
  it("classifies custom tasks only from explicit null sources and retains unavailable source identity", () => {
    expect(
      taskSource(
        task("custom", {
          contentId: null,
          aptitudeSetId: null,
          kind: "CUSTOM",
        }),
      ),
    ).toBe("CUSTOM");
    expect(taskSource({})).toBe("UNKNOWN");
    expect(taskSource({ contentId: "", aptitudeSetId: null })).toBe("UNKNOWN");
    expect(
      taskSource({ contentId: "dsa-one", aptitudeSetId: "quantitative-one" }),
    ).toBe("UNKNOWN");
    expect(taskSource(task("locked", { available: false }))).toBe("CONTENT");
    expect(sourceLabel(task("locked", { available: false }))).toBe(
      "DSA exercise",
    );
    expect(statusLabel("COMPLETED")).toBe("Completed");
    expect(priorityLabel("HIGH")).toBe("High");
    expect(statusLabel("ACCEPTED")).toBe("Status unavailable");
  });
  it("uses matching available server hrefs and falls back for custom, retired or unavailable content", () => {
    expect(taskDestination(task("content"))).toBe("/content/dsa-window-sum");
    expect(
      taskDestination(
        task("lab", {
          contentId: "the-last-seat",
          kind: "INCIDENT",
          href: "/labs/the-last-seat",
        }),
      ),
    ).toBe("/labs/the-last-seat");
    for (const patch of [
      { available: false },
      { href: null },
      { href: "/content/a-different-id" },
      { kind: "LESSON" },
      { contentId: null, aptitudeSetId: null, kind: "CUSTOM" },
    ])
      expect(taskDestination(task("safe-fallback", patch))).toBe("/planner");
  });
  it("rejects protocol-relative, external, query, fragment, traversal and whitespace destinations", () => {
    for (const href of [
      "https://other.example/content/dsa-window-sum",
      "//other.example/content/dsa-window-sum",
      "javascript:alert(1)",
      "/content/dsa-window-sum?next=evil",
      "/content/dsa-window-sum#notes",
      "/content/%2e%2e",
      "\\content\\dsa-window-sum",
      " /content/dsa-window-sum",
    ])
      expect(taskDestination(task("unsafe", { href }))).toBe("/planner");
  });
  it("validates the aptitude set ID and published section together without inventing a route", () => {
    const aptitude = task("aptitude", {
      contentId: null,
      aptitudeSetId: "quantitative-probability-practice-1",
      aptitudeSection: "QUANTITATIVE",
      kind: "APTITUDE",
      href: "/aptitude/quantitative/sets/quantitative-probability-practice-1",
    });
    expect(taskSource(aptitude)).toBe("APTITUDE");
    expect(taskDestination(aptitude)).toBe(aptitude.href);
    expect(taskDestination({ ...aptitude, aptitudeSection: "LOGICAL" })).toBe(
      "/planner",
    );
    expect(taskDestination({ ...aptitude, aptitudeSection: undefined })).toBe(
      "/planner",
    );
    expect(
      taskDestination({
        ...aptitude,
        href: "/aptitude/quantitative/sets/another-set",
      }),
    ).toBe("/planner");
  });
});

describe("planner filtering and truthful activity", () => {
  it("filters real source/title/topic/notes fields and sorts stably without mutating input", () => {
    const b = task("b", { title: "Same" }),
      a = task("a", { title: "Same" });
    const tasks = Object.freeze([
      Object.freeze(b),
      Object.freeze(a),
      Object.freeze(task("high", { priority: "HIGH" })),
      Object.freeze(
        task("earlier", { scheduledDate: "2026-11-12", priority: "LOW" }),
      ),
      Object.freeze(task("backlog", { scheduledDate: null, priority: "HIGH" })),
    ]);
    expect(filterPlannerTasks(tasks).map((item) => item.id)).toEqual([
      "earlier",
      "high",
      "b",
      "a",
      "backlog",
    ]);
    expect(tasks.map((item) => item.id)).toEqual([
      "b",
      "a",
      "high",
      "earlier",
      "backlog",
    ]);
    expect(
      filterPlannerTasks(tasks, {
        q: " array ",
        priority: "HIGH",
        status: "PENDING",
        source: "CONTENT",
      }).map((item) => item.id),
    ).toEqual(["high", "backlog"]);
    const custom = task("personal", {
      contentId: null,
      aptitudeSetId: null,
      kind: "CUSTOM",
      notes: "Review the cache tradeoff",
    });
    expect(
      filterPlannerTasks([b, custom], { q: "cache", source: "CUSTOM" }),
    ).toEqual([custom]);
  });
  it("never classifies backlog, completed or skipped tasks as overdue pending work", () => {
    const tasks = [
      task("backlog", { scheduledDate: null }),
      task("overdue", { scheduledDate: "2026-11-12" }),
      task("today"),
      task("future", { scheduledDate: "2026-11-14" }),
      task("done", { scheduledDate: "2026-11-01", status: "COMPLETED" }),
      task("skip", { scheduledDate: "2026-11-01", status: "SKIPPED" }),
    ];
    const buckets = agendaBuckets(tasks, today);
    expect(buckets.backlog.map((item) => item.id)).toEqual(["backlog"]);
    expect(buckets.overdue.map((item) => item.id)).toEqual(["overdue"]);
    expect(buckets.today.map((item) => item.id)).toEqual(["today"]);
    expect(buckets.upcoming.map((item) => item.id)).toEqual(["future"]);
    expect(plannerStats(tasks, today, "UTC")).toMatchObject({
      total: 6,
      pending: 4,
      completed: 1,
      skipped: 1,
      backlog: 1,
      overdue: 1,
    });
    expect(agendaBuckets(tasks, " 2026-11-13")).toMatchObject({
      known: false,
      overdue: [],
    });
  });
  it("uses completion timestamps in the profile zone rather than scheduled dates at spring DST/week boundaries", () => {
    const tasks = [
      task("previous-week", {
        status: "COMPLETED",
        scheduledDate: "2026-03-10",
        completedAt: "2026-03-09T03:30:00Z",
        minutes: 30,
      }),
      task("this-week", {
        status: "COMPLETED",
        scheduledDate: "2026-03-01",
        completedAt: "2026-03-09T04:30:00Z",
        minutes: 15,
      }),
      task("old-undated", {
        status: "COMPLETED",
        scheduledDate: "2026-03-09",
        completedAt: null,
      }),
      task("date-not-timestamp", {
        status: "COMPLETED",
        completedAt: "2026-03-09",
      }),
      task("future-completion", {
        status: "COMPLETED",
        completedAt: "2026-03-10T12:00:00Z",
      }),
    ];
    expect(plannerStats(tasks, "2026-03-09", "America/New_York")).toMatchObject(
      {
        known: true,
        completed: 5,
        completedThisWeek: 1,
        completedThisWeekMinutes: 15,
        completedThisWeekKnown: false,
        unknownCompletionDates: 3,
      },
    );
  });
  it("handles repeated fall-DST hours and a non-UTC profile's Monday boundary", () => {
    const fall = [
      task("repeat-one", {
        status: "COMPLETED",
        completedAt: "2026-11-01T05:30:00Z",
      }),
      task("repeat-two", {
        status: "COMPLETED",
        completedAt: "2026-11-01T06:30:00Z",
      }),
      task("monday", {
        status: "COMPLETED",
        completedAt: "2026-11-02T05:30:00Z",
      }),
    ];
    expect(plannerStats(fall, "2026-11-02", "America/New_York")).toMatchObject({
      completedThisWeek: 1,
      completedThisWeekKnown: true,
    });
    const india = [
      task("india-monday", {
        status: "COMPLETED",
        completedAt: "2026-11-15T20:00:00Z",
      }),
    ];
    expect(
      plannerStats(india, "2026-11-16", "Asia/Kolkata").completedThisWeek,
    ).toBe(1);
    expect(plannerStats(india, "2026-11-16", "UTC").completedThisWeek).toBe(0);
  });
  it("marks missing timezone, timestamps and malformed input as unavailable instead of using browser-local dates", () => {
    for (const zone of ["", " UTC ", "Mars/Olympus", undefined])
      expect(
        plannerStats(
          [
            task("done", {
              status: "COMPLETED",
              completedAt: "2026-11-13T12:00:00Z",
            }),
          ],
          today,
          zone as string,
        ),
      ).toMatchObject({
        known: false,
        completedThisWeek: 0,
        completedThisWeekKnown: false,
        unknownCompletionDates: 1,
      });
    expect(plannerStats(undefined, today, "UTC")).toMatchObject({
      known: false,
      total: 0,
      invalidTaskCount: 1,
    });
    expect(
      plannerStats(
        [task("done", { status: "COMPLETED", completedAt: null })],
        today,
        "UTC",
      ),
    ).toMatchObject({
      completed: 1,
      completedThisWeek: 0,
      completedThisWeekKnown: false,
      unknownCompletionDates: 1,
    });
  });
});

describe("planner preferences and request validation", () => {
  it("hydrates saved IDs without a catalogue lookup and defaults dates only from the supplied server day", () => {
    expect(preferencesFromSnapshot(undefined).targetDate).toBe("");
    const value = preferencesFromSnapshot({
      today: "2026-12-15",
      days: "4",
      minutesPerDay: 60,
      goals: ["archived-but-saved-id"],
      aptitudeGoals: ["quantitative-probability-practice-1"],
      overrides: [{ date: "2026-12-17", minutes: 0 }],
    });
    expect(value).toMatchObject({
      days: [4],
      minutesPerDay: 60,
      targetDate: "2027-01-12",
      goals: ["archived-but-saved-id"],
      aptitudeGoals: ["quantitative-probability-practice-1"],
      overrides: [{ date: "2026-12-17", minutes: 0 }],
    });
    expect(dayCapacity("2026-12-17", value)).toBe(0);
    expect(
      preferencesFromSnapshot({ today, targetDate: " 2026-12-01" }).targetDate,
    ).toBe("");
  });
  it("treats saved per-weekday budgets as authoritative, including zero and an explicitly empty week", () => {
    const value = preferencesFromSnapshot({
      today,
      days: "1",
      minutesPerDay: 60,
      weeklyAvailability: [
        { day: 1, minutes: 0 },
        { day: 2, minutes: 25 },
        { day: 6, minutes: 80 },
      ],
    });
    expect(value.days).toEqual([2, 6]);
    expect(value.weeklyAvailability).toHaveLength(7);
    expect(dayCapacity("2026-11-09", value)).toBe(0);
    expect(
      preferencesFromSnapshot({
        today,
        days: "1",
        minutesPerDay: 60,
        weeklyAvailability: [],
      }).days,
    ).toEqual([]);
  });
  it("preserves early minute edits while hydrating untouched Thursday/date/goals and rebuilding a consistent week", () => {
    const current = preferences({ minutesPerDay: 45 });
    const saved = {
      today,
      days: "4",
      minutesPerDay: 60,
      targetDate: "2026-12-30",
      goals: ["sql-quiet-customers"],
    };
    const result = hydratePlannerPreferences(current, saved, {
      minutesPerDay: true,
    });
    expect(result).toMatchObject({
      days: [4],
      minutesPerDay: 45,
      targetDate: "2026-12-30",
      goals: ["sql-quiet-customers"],
    });
    expect(result.weeklyAvailability.filter((day) => day.minutes > 0)).toEqual([
      { day: 4, minutes: 45 },
    ]);
    expect(current.days).toEqual([1, 3, 5]);
  });
  it("preserves explicitly edited weekly budgets and unresolved selected goals instead of overwriting them on hydration", () => {
    const current = preferences({
      goals: ["unavailable-saved-goal"],
      weeklyAvailability: [
        { day: 2, minutes: 10 },
        { day: 6, minutes: 90 },
      ],
    });
    const result = hydratePlannerPreferences(
      current,
      { today, days: "4", minutesPerDay: 60, goals: ["sql-quiet-customers"] },
      { weeklyAvailability: true, goals: true },
    );
    expect(result.days).toEqual([2, 6]);
    expect(result.goals).toEqual(["unavailable-saved-goal"]);
    expect(result.weeklyAvailability.filter((day) => day.minutes > 0)).toEqual([
      { day: 2, minutes: 10 },
      { day: 6, minutes: 90 },
    ]);
  });
  it("preserves an early day/date selection while deriving its budget from the merged minutes", () => {
    const current = preferences({ days: [1, 7], targetDate: "2026-12-02" });
    const result = hydratePlannerPreferences(
      current,
      { today, days: "4", minutesPerDay: 60, targetDate: "2027-01-01" },
      { days: true, targetDate: true },
    );
    expect(result.days).toEqual([1, 7]);
    expect(result.targetDate).toBe("2026-12-02");
    expect(result.weeklyAvailability.filter((day) => day.minutes > 0)).toEqual([
      { day: 1, minutes: 60 },
      { day: 7, minutes: 60 },
    ]);
  });
  it("builds a copied canonical revision request and omits separately persisted overrides", () => {
    const prefs = preferences({
      weeklyAvailability: [
        { day: 2, minutes: 25 },
        { day: 6, minutes: 90 },
      ],
      overrides: [{ date: today, minutes: 0 }],
    });
    const result = buildGenerationRequest(prefs, context);
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error(result.errors.join(", "));
    expect(result.request).toMatchObject({
      days: [2, 6],
      expectedPreferencesVersion: 3,
      goals: ["dsa-window-sum"],
    });
    expect(result.request).not.toHaveProperty("overrides");
    expect(result.request).not.toHaveProperty("expectedVersion");
    result.request.goals.push("another-goal");
    expect(prefs.goals).toEqual(["dsa-window-sum"]);
  });
  it("rejects duplicates, oversized selections and missing generation goals without silently deduplicating", () => {
    expect(
      buildGenerationRequest(
        preferences({ goals: ["dsa-window-sum", "dsa-window-sum"] }),
        context,
      ).ok,
    ).toBe(false);
    expect(
      buildGenerationRequest(
        preferences({
          goals: Array.from({ length: 101 }, (_, i) => `goal-${i}`),
        }),
        context,
      ).ok,
    ).toBe(false);
    expect(
      buildGenerationRequest(
        preferences({ goals: [" dsa-window-sum"] }),
        context,
      ).ok,
    ).toBe(false);
    const empty = preferences({ goals: [], aptitudeGoals: [] });
    expect(buildGenerationRequest(empty, context).ok).toBe(false);
    expect(
      buildGenerationRequest(empty, { ...context, requireGoals: false }).ok,
    ).toBe(true);
  });
  it("validates exact date boundaries through today plus730days and never trims a malformed date", () => {
    expect(
      buildGenerationRequest(preferences({ targetDate: today }), context).ok,
    ).toBe(true);
    expect(
      buildGenerationRequest(preferences({ targetDate: "2028-11-12" }), context)
        .ok,
    ).toBe(true);
    for (const targetDate of [
      "2026-11-12",
      "2028-11-13",
      " 2026-12-01",
      "2026-02-30",
    ])
      expect(
        buildGenerationRequest(preferences({ targetDate }), context).ok,
      ).toBe(false);
  });
  it("rejects invalid budgets and missing/conflicting revisions while preserving the legacy revision alias", () => {
    for (const minutes of [9, 481, 1.5])
      expect(
        buildGenerationRequest(preferences({ minutesPerDay: minutes }), context)
          .ok,
      ).toBe(false);
    expect(
      buildGenerationRequest(
        preferences({
          weeklyAvailability: [
            { day: 2, minutes: 10 },
            { day: 2, minutes: 20 },
          ],
        }),
        context,
      ).ok,
    ).toBe(false);
    expect(buildGenerationRequest(preferences(), { today }).ok).toBe(false);
    expect(
      buildGenerationRequest(preferences(), { ...context, expectedVersion: 4 })
        .ok,
    ).toBe(false);
    expect(
      buildGenerationRequest(preferences(), { today, expectedVersion: 2 }),
    ).toMatchObject({ ok: true, request: { expectedPreferencesVersion: 2 } });
    expect(
      buildGenerationRequest(null as unknown as PlannerPreferences, context).ok,
    ).toBe(false);
  });
});
