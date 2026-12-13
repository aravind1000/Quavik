import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  LockKeyhole,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  SkipForward,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import {
  PrivateSearchNotice,
  usePrivateSearchTarget,
} from "./private-search-target";
import type { Content, Page } from "./types";
import type { AptitudeCatalogue } from "./aptitude-types";
import { addCalendarDays, localToday } from "./time";
import {
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  RequireUser,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import type {
  PlannerFilters,
  PlannerGenerationRequest,
  PlannerPreferences,
  PlannerPreview,
  PlannerPriority,
  PlannerRebalancePreview,
  PlannerSnapshot,
  PlannerTask,
  PlannerTouchedPreferences,
} from "./planner-types";
import {
  buildGenerationRequest,
  dayCapacity,
  dayLoad,
  filterPlannerTasks,
  hydratePlannerPreferences,
  isCalendarDate,
  plannerStats,
  preferencesFromSnapshot,
  taskDestination,
  taskSource,
  weekDates,
} from "./planner-model";
import "./planner.css";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type PlannerView = "agenda" | "week" | "backlog";
type BulkAction = "COMPLETE" | "SKIP" | "REOPEN" | "RESCHEDULE" | "BACKLOG";
interface PreferenceDraft {
  value: PlannerPreferences;
  touched: PlannerTouchedPreferences;
  baseVersion: number | null;
}
interface TaskDraft {
  source: "CUSTOM" | "CONTENT" | "APTITUDE";
  sourceId: string;
  title: string;
  minutes: number;
  date: string;
  priority: PlannerPriority;
  notes: string;
  expectedVersion?: number;
}
type PreviewState =
  | {
      kind: "generate";
      data: PlannerPreview;
      request: PlannerGenerationRequest;
      stale: boolean;
    }
  | {
      kind: "rebalance";
      data: PlannerRebalancePreview;
      taskIds?: string[];
      stale: boolean;
    };

function defaultPreferences(today: string): PlannerPreferences {
  return {
    days: [1, 3, 5],
    minutesPerDay: 30,
    targetDate: addCalendarDays(today, 28),
    goals: [],
    aptitudeGoals: [],
    overrides: [],
    weeklyAvailability: weekdays.map((_, i) => ({
      day: i + 1,
      minutes: [1, 3, 5].includes(i + 1) ? 30 : 0,
    })),
  };
}
function validDraft(value: unknown): value is PreferenceDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as PreferenceDraft;
  return Boolean(
    draft.value &&
    typeof draft.value.targetDate === "string" &&
    Number.isFinite(draft.value.minutesPerDay) &&
    Array.isArray(draft.value.days) &&
    Array.isArray(draft.value.goals) &&
    Array.isArray(draft.value.aptitudeGoals) &&
    Array.isArray(draft.value.weeklyAvailability) &&
    Array.isArray(draft.value.overrides) &&
    draft.touched &&
    typeof draft.touched === "object",
  );
}
function revision(snapshot?: PlannerSnapshot) {
  const value = snapshot as
    | (PlannerSnapshot & {
        preferencesVersion?: number;
        preferenceVersion?: number;
      })
    | undefined;
  return value?.preferencesVersion ?? value?.preferenceVersion ?? 0;
}
function taskForm(task?: PlannerTask): TaskDraft {
  return task
    ? {
        source: task.aptitudeSetId
          ? "APTITUDE"
          : task.contentId
            ? "CONTENT"
            : "CUSTOM",
        sourceId: task.aptitudeSetId ?? task.contentId ?? "",
        title: task.title,
        minutes: task.minutes,
        date: task.scheduledDate ?? "",
        priority: task.priority,
        notes: task.notes ?? "",
        expectedVersion: task.editVersion,
      }
    : {
        source: "CUSTOM",
        sourceId: "",
        title: "",
        minutes: 30,
        date: "",
        priority: "NORMAL",
        notes: "",
      };
}
function safeTaskDraft(value: unknown, fallback: TaskDraft): TaskDraft {
  if (!value || typeof value !== "object") return fallback;
  const draft = value as TaskDraft;
  return typeof draft.title === "string" &&
    typeof draft.notes === "string" &&
    typeof draft.date === "string" &&
    typeof draft.sourceId === "string" &&
    ["CUSTOM", "CONTENT", "APTITUDE"].includes(draft.source) &&
    ["LOW", "NORMAL", "HIGH"].includes(draft.priority) &&
    Number.isFinite(draft.minutes)
    ? draft
    : fallback;
}
function PlannerDialog({
  open,
  title,
  busy = false,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    if (!open || !ref.current) return;
    const element = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    element
      .querySelector<HTMLElement>("button, input, select, textarea")
      ?.focus({ preventScroll: true });
    return () => {
      element.close();
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      else
        document
          .querySelector<HTMLElement>(
            ".study-planner .pl-header-actions button",
          )
          ?.focus({ preventScroll: true });
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="pl-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (busy || event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = [
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]",
          ),
        ].filter(
          (element) =>
            element.getClientRects().length &&
            !element.matches(":disabled") &&
            !element.closest("[hidden],[inert]"),
        );
        const first = controls[0],
          last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus({ preventScroll: true });
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus({ preventScroll: true });
        }
      }}
    >
      <div className="pl-dialog-heading">
        <h2 id={heading}>{title}</h2>
        <button
          type="button"
          aria-label="Close dialog"
          disabled={busy}
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Planner() {
  const { user } = useSession();
  return (
    <RequireUser>{user && <PlannerWorkspace key={user.id} />}</RequireUser>
  );
}

function PlannerWorkspace() {
  const { user } = useSession();
  const owner = user!.id;
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["planner", owner],
    queryFn: () => api<PlannerSnapshot>("/planner"),
    placeholderData: undefined,
  });
  const catalogue = useInfiniteQuery({
    queryKey: ["planner-catalogue", owner],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<Page<Content & { locked?: boolean }>>(
        `/catalogue?size=100&page=${pageParam}`,
      ),
    getNextPageParam: (last) =>
      (last.page + 1) * last.size < last.total ? last.page + 1 : undefined,
  });
  const aptitude = useQuery({
    queryKey: ["planner-aptitude", owner],
    queryFn: () => api<AptitudeCatalogue>("/aptitude/catalogue"),
  });
  const today = q.data?.today ?? localToday(user!.timezone);
  const timezone = q.data?.timezone ?? user!.timezone;
  const initial: PreferenceDraft = {
    value: defaultPreferences(localToday(user!.timezone)),
    touched: {},
    baseVersion: null,
  };
  const [storedPreferences, setStoredPreferences] =
    useSessionDraft<PreferenceDraft>("planner-preferences-v2", initial);
  const preferences = validDraft(storedPreferences)
    ? storedPreferences
    : initial;
  const prefs = preferences.value;
  const hydrated = useRef(false);
  const [storedTaskDrafts, setTaskDrafts] = useSessionDraft<
    Record<string, TaskDraft>
  >("planner-task-editors", {});
  const taskDrafts =
    storedTaskDrafts &&
    typeof storedTaskDrafts === "object" &&
    !Array.isArray(storedTaskDrafts)
      ? storedTaskDrafts
      : {};
  const [editor, setEditor] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [busy, setBusy] = useState(false);
  const mutationLock = useRef(false);
  const mounted = useRef(true);
  const calendarRequest = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [goalArea, setGoalArea] = useState("DSA");
  const [goalSearch, setGoalSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkAction, setBulkAction] = useState<BulkAction>("COMPLETE");
  const [bulkDate, setBulkDate] = useState("");
  const [overrideDraft, setOverrideDraft] = useSessionDraft<{
    date: string;
    minutes: number;
  }>("planner-date-capacity", { date: "", minutes: 0 });
  const overrideDate =
    typeof overrideDraft?.date === "string" ? overrideDraft.date : "";
  const overrideMinutes = Number.isFinite(overrideDraft?.minutes)
    ? overrideDraft.minutes
    : 0;
  const [params, setParams] = useSearchParams();
  const view: PlannerView = ["week", "backlog"].includes(
    params.get("view") ?? "",
  )
    ? (params.get("view") as PlannerView)
    : "agenda";
  const filters: PlannerFilters = {
    q: params.get("q") ?? "",
    status: (params.get("status") ?? "") as PlannerFilters["status"],
    priority: (params.get("priority") ?? "") as PlannerFilters["priority"],
    source: (params.get("source") ?? "") as PlannerFilters["source"],
  };
  const tasks = Array.isArray(q.data?.tasks) ? q.data.tasks : [];
  const searchTarget = usePrivateSearchTarget(
    "task",
    owner,
    tasks,
    q.data !== undefined && !q.isError,
  );
  const allContent = [
    ...new Map(
      (catalogue.data?.pages.flatMap((page) => page.items) ?? []).map(
        (item) => [item.id, item],
      ),
    ).values(),
  ];
  const aptitudeSets = (aptitude.data?.tracks ?? []).flatMap((track) =>
    track.topics.flatMap((topic) => topic.sets),
  );
  const stats = plannerStats(tasks, today, timezone);
  const filtered = filterPlannerTasks(tasks, filters);
  const requestedWeek = params.get("week");
  const dates = weekDates(
    isCalendarDate(requestedWeek) ? requestedWeek : today,
  );
  const visible = filtered.filter((task) =>
    view === "backlog"
      ? task.scheduledDate === null
      : view === "week"
        ? task.scheduledDate !== null && dates.includes(task.scheduledDate)
        : task.scheduledDate !== null,
  );
  const buckets = [...new Set(visible.map((task) => task.scheduledDate))].sort(
    (a, b) => (a ?? "").localeCompare(b ?? ""),
  );
  const selectedTasks = tasks.filter((task) => selected.includes(task.id));
  const searchTaskOutsideView = tasks.find(
    (task) =>
      task.id === searchTarget.targetId &&
      !visible.some((shown) => shown.id === task.id),
  );
  const savedPreferences = preferencesFromSnapshot(q.data ?? {}, today);
  const activeTask = tasks.find((task) => task.id === editor);
  const activeDraft = editor
    ? safeTaskDraft(taskDrafts[editor], taskForm(activeTask))
    : taskForm();
  const preferencesDirty = Object.values(preferences.touched).some(Boolean);
  const dirty =
    preferencesDirty ||
    Boolean(overrideDate) ||
    Object.entries(taskDrafts).some(([id, draft]) => {
      const baseline = taskForm(tasks.find((task) => task.id === id));
      return (
        JSON.stringify(safeTaskDraft(draft, baseline)) !==
        JSON.stringify(baseline)
      );
    });
  useUnsaved(dirty);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      calendarRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!q.data || hydrated.current) return;
    hydrated.current = true;
    setStoredPreferences((old) => {
      const current = validDraft(old) ? old : initial;
      const value = hydratePlannerPreferences(
        current.value,
        q.data!,
        current.touched,
      );
      if (current.baseVersion === null) {
        const saved = preferencesFromSnapshot(q.data, today);
        if (current.touched.goals)
          value.goals = [...new Set([...saved.goals, ...value.goals])];
        if (current.touched.aptitudeGoals)
          value.aptitudeGoals = [
            ...new Set([...saved.aptitudeGoals, ...value.aptitudeGoals]),
          ];
      }
      return {
        value,
        touched: current.touched,
        baseVersion: Object.values(current.touched).some(Boolean)
          ? (current.baseVersion ?? revision(q.data))
          : revision(q.data),
      };
    });
  }, [q.data, setStoredPreferences]);
  useEffect(() => {
    let previous = today;
    const timer = window.setInterval(() => {
      const next = localToday(timezone);
      if (next !== previous) {
        previous = next;
        void client.invalidateQueries({ queryKey: ["planner", owner] });
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [today, timezone, owner, client]);

  function setParam(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: name === "q" });
  }
  function editPreferences(
    patch: Partial<PlannerPreferences>,
    touched: PlannerTouchedPreferences,
  ) {
    setStoredPreferences((old) => {
      const current = validDraft(old) ? old : initial;
      return {
        ...current,
        value: { ...current.value, ...patch },
        touched: { ...current.touched, ...touched },
      };
    });
    setPreview(null);
    setNotice("");
  }
  async function execute<T>(
    path: string,
    method: string,
    body?: unknown,
    success = "",
  ): Promise<T | undefined> {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<T>(path, method, body);
      if (
        result &&
        typeof result === "object" &&
        "tasks" in result &&
        Array.isArray(result.tasks)
      )
        client.setQueryData(["planner", owner], result);
      else if (
        result &&
        typeof result === "object" &&
        "id" in result &&
        "editVersion" in result
      )
        client.setQueryData<PlannerSnapshot>(["planner", owner], (old) =>
          old
            ? {
                ...old,
                tasks: old.tasks.map((task) =>
                  task.id === result.id
                    ? (result as unknown as PlannerTask)
                    : task,
                ),
              }
            : old,
        );
      if (!path.endsWith("/preview"))
        await Promise.all(
          ["planner", "dashboard", "roadmap", "profile"].map((key) =>
            client.invalidateQueries({ queryKey: [key, owner] }),
          ),
        );
      if (success) setNotice(success);
      return result;
    } catch (failure) {
      const text =
        failure instanceof Error
          ? failure.message
          : "The change could not be saved. Please retry.";
      setError(
        failure instanceof ApiError && failure.status === 409
          ? `${text} Your edits are preserved. ${path.includes("generate") || path.includes("rebalance") ? "Review the latest saved state and create a new preview before applying." : path.includes("preferences") || path.includes("overrides") ? "Reload saved preferences and review your changes before saving again." : "Review the refreshed tasks before retrying; task drafts and your selection are retained."}`
          : text,
      );
      if (failure instanceof ApiError && failure.status === 409)
        setPreview((old) => (old ? { ...old, stale: true } : null));
      if (!path.endsWith("/preview"))
        await client.invalidateQueries({ queryKey: ["planner", owner] });
      return undefined;
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }
  function resetPreferences() {
    if (!q.data) return;
    if (
      preferencesDirty &&
      !window.confirm(
        "Replace the unsaved preference fields with your latest saved preferences? Task editor drafts are kept.",
      )
    )
      return;
    setStoredPreferences({
      value: preferencesFromSnapshot(q.data, today),
      touched: {},
      baseVersion: revision(q.data),
    });
    setPreview(null);
    setError("");
  }
  function generationRequest(requireGoals: boolean) {
    const built = buildGenerationRequest(prefs, {
      today,
      expectedPreferencesVersion: preferences.baseVersion ?? revision(q.data),
      requireGoals,
    });
    if (!built.ok || !built.request) {
      setError(built.errors.join(" "));
      return null;
    }
    return {
      ...built.request,
      expectedPreferencesVersion: preferences.baseVersion ?? revision(q.data),
    };
  }
  async function savePreferences() {
    const request = generationRequest(false);
    if (!request) return;
    const saved = await execute<PlannerSnapshot>(
      "/planner/preferences",
      "PUT",
      request,
      "Preferences saved. Existing tasks were not moved.",
    );
    if (saved)
      setStoredPreferences({
        value: preferencesFromSnapshot(saved, today),
        touched: {},
        baseVersion: revision(saved),
      });
  }
  async function requestPreview(kind: "generate" | "rebalance") {
    if (kind === "generate") {
      const request = generationRequest(true);
      if (!request) return;
      const result = await execute<PlannerPreview>(
        "/planner/preview",
        "POST",
        request,
      );
      if (result?.previewFingerprint)
        setPreview({ kind, data: result, request, stale: false });
    } else {
      const taskIds = selected.length ? selected : undefined;
      const result = await execute<PlannerRebalancePreview>(
        "/planner/rebalance/preview",
        "POST",
        { taskIds },
      );
      if (result?.previewFingerprint)
        setPreview({ kind, data: result, taskIds, stale: false });
    }
  }
  async function applyPreview() {
    if (!preview || preview.stale) return;
    const snapshot = preview;
    const saved = await execute<PlannerSnapshot>(
      snapshot.kind === "generate" ? "/planner/generate" : "/planner/rebalance",
      "POST",
      snapshot.kind === "generate"
        ? {
            ...snapshot.request,
            previewFingerprint: snapshot.data.previewFingerprint,
          }
        : {
            taskIds: snapshot.taskIds,
            previewFingerprint: snapshot.data.previewFingerprint,
          },
      snapshot.kind === "generate"
        ? "Reviewed plan applied."
        : "Reviewed catch-up schedule applied.",
    );
    if (saved) {
      if (snapshot.kind === "generate")
        setStoredPreferences({
          value: preferencesFromSnapshot(saved, today),
          touched: {},
          baseVersion: revision(saved),
        });
      setPreview(null);
      setSelected([]);
    }
  }
  function toggleSelection(id: string) {
    setSelected((old) =>
      old.includes(id)
        ? old.filter((item) => item !== id)
        : old.length < 100
          ? [...old, id]
          : old,
    );
  }
  async function applyBulk() {
    if (!selected.length || selectedTasks.length !== selected.length) {
      setError(
        "Review your selection: one or more tasks are no longer available.",
      );
      return;
    }
    if (bulkAction === "RESCHEDULE" && !bulkDate) {
      setError("Choose a date for the bulk reschedule.");
      return;
    }
    const saved = await execute<PlannerSnapshot>(
      "/planner/bulk",
      "POST",
      {
        taskIds: selected,
        expectedVersions: Object.fromEntries(
          selectedTasks.map((task) => [task.id, task.editVersion]),
        ),
        action: bulkAction,
        ...(bulkAction === "RESCHEDULE" ? { date: bulkDate } : {}),
      },
      "Selected tasks updated.",
    );
    if (saved) setSelected([]);
  }
  function openEditor(task?: PlannerTask) {
    const key = task?.id ?? "new";
    setTaskDrafts((old) => ({
      ...(old && typeof old === "object" ? old : {}),
      [key]: safeTaskDraft(old?.[key], taskForm(task)),
    }));
    setError("");
    setEditor(key);
  }
  function updateTaskDraft(patch: Partial<TaskDraft>) {
    if (!editor) return;
    setTaskDrafts((old) => ({
      ...old,
      [editor]: {
        ...safeTaskDraft(old?.[editor], taskForm(activeTask)),
        ...patch,
      },
    }));
  }
  async function saveTask() {
    if (!editor) return;
    const captured = editor;
    const draft = activeDraft;
    if (
      !Number.isInteger(draft.minutes) ||
      draft.minutes < 1 ||
      draft.minutes > 480
    ) {
      setError("Task duration must be a whole number from 1 to 480 minutes.");
      return;
    }
    if (draft.source === "CUSTOM" && !draft.title.trim()) {
      setError("Give your custom task a title.");
      return;
    }
    if (captured === "new" && draft.source !== "CUSTOM" && !draft.sourceId) {
      setError("Choose a published learning activity for this task.");
      return;
    }
    if (
      captured !== "new" &&
      (!Number.isInteger(draft.expectedVersion) ||
        Number(draft.expectedVersion) < 1)
    ) {
      setError(
        "This draft has no saved task version. Reload the saved task before applying changes; your current draft is preserved.",
      );
      return;
    }
    const body =
      captured === "new"
        ? {
            ...(draft.source === "CUSTOM"
              ? { title: draft.title.trim() }
              : draft.source === "CONTENT"
                ? { contentId: draft.sourceId }
                : { aptitudeSetId: draft.sourceId }),
            minutes: draft.minutes,
            scheduledDate: draft.date || null,
            priority: draft.priority,
            notes: draft.notes,
          }
        : {
            ...(draft.source === "CUSTOM" ? { title: draft.title.trim() } : {}),
            minutes: draft.minutes,
            date: draft.date || null,
            priority: draft.priority,
            notes: draft.notes,
            expectedVersion: draft.expectedVersion,
          };
    const saved = await execute<PlannerSnapshot | PlannerTask>(
      captured === "new"
        ? "/planner/tasks"
        : "/planner/" + encodeURIComponent(captured),
      captured === "new" ? "POST" : "PATCH",
      body,
      captured === "new" ? "Task added." : "Task updated.",
    );
    if (saved) {
      setTaskDrafts((old) => {
        const next = { ...old };
        delete next[captured];
        return next;
      });
      setEditor(null);
    }
  }
  async function saveOverride() {
    if (
      !overrideDate ||
      !Number.isInteger(overrideMinutes) ||
      overrideMinutes < 0 ||
      overrideMinutes > 480
    ) {
      setError("Choose a date and 0 to 480 available minutes.");
      return;
    }
    const submitted = { date: overrideDate, minutes: overrideMinutes };
    const saved = await execute<PlannerSnapshot>(
      "/planner/overrides/" + submitted.date,
      "PUT",
      {
        minutes: submitted.minutes,
        expectedPreferencesVersion: preferences.baseVersion ?? revision(q.data),
      },
      "Date capacity saved. Existing tasks were not moved.",
    );
    if (saved)
      setOverrideDraft((current) =>
        current.date === submitted.date && current.minutes === submitted.minutes
          ? { date: "", minutes: 0 }
          : current,
      );
    if (saved)
      setStoredPreferences((old) => {
        const current = validDraft(old) ? old : initial;
        return {
          ...current,
          value: { ...current.value, overrides: saved.overrides },
          baseVersion: revision(saved),
        };
      });
  }
  async function removeOverride(date: string) {
    const saved = await execute<PlannerSnapshot>(
      `/planner/overrides/${date}?expectedPreferencesVersion=${preferences.baseVersion ?? revision(q.data)}`,
      "DELETE",
      undefined,
      "Date capacity override removed.",
    );
    if (saved)
      setStoredPreferences((old) => {
        const current = validDraft(old) ? old : initial;
        return {
          ...current,
          value: { ...current.value, overrides: saved.overrides },
          baseVersion: revision(saved),
        };
      });
  }
  async function exportCalendar() {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    calendarRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 35000);
    try {
      const response = await fetch("/api/planner/calendar.ics", {
        credentials: "same-origin",
        signal: controller.signal,
      });
      if (!response.ok)
        throw new Error(
          `Calendar export is unavailable (${response.status}). Sign in again or retry.`,
        );
      const text = await response.text();
      if (!mounted.current || controller.signal.aborted) return;
      if (!text.startsWith("BEGIN:VCALENDAR") || text.length > 2_000_000)
        throw new Error("The server returned an invalid calendar export.");
      const url = URL.createObjectURL(
        new Blob([text], { type: "text/calendar;charset=utf-8" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "quavik-study-plan.ics";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Calendar downloaded. Private task notes are excluded.");
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Calendar export failed.",
        );
    } finally {
      window.clearTimeout(timeout);
      if (calendarRequest.current === controller)
        calendarRequest.current = null;
      mutationLock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function renderTask(task: PlannerTask) {
    const href = taskDestination(task);
    return (
      <article
        className={`pl-task is-${task.status.toLowerCase()}`}
        key={task.id}
        aria-label={task.title}
        data-task-id={task.id}
        {...searchTarget.attributes(task.id)}
      >
        <div className="pl-task-top">
          <div className="pl-task-title">
            <input
              type="checkbox"
              aria-label={`Select ${task.title}`}
              checked={selected.includes(task.id)}
              disabled={
                busy || (!selected.includes(task.id) && selected.length >= 100)
              }
              onChange={() => toggleSelection(task.id)}
            />
            <h3>{href ? <Link to={href}>{task.title}</Link> : task.title}</h3>
          </div>
          <span
            className={`small ${task.priority === "HIGH" ? "pl-priority-high" : "muted"}`}
          >
            {task.priority.toLowerCase()}
          </span>
        </div>
        <div className="pl-task-metadata">
          <span>{task.minutes} min</span>
          <span>
            {task.status === "COMPLETED"
              ? "Completed · self-reported"
              : task.status === "SKIPPED"
                ? "Skipped"
                : "Pending"}
          </span>
          <span>{taskSource(task).toLowerCase()}</span>
          {task.kind === "APTITUDE" && task.topic && <span>{task.topic}</span>}
          {task.manual && <span>Manual schedule</span>}
          {task.scheduledDate &&
            task.scheduledDate < today &&
            task.status === "PENDING" && (
              <span className="pl-overdue">Overdue</span>
            )}
          {!task.available && taskSource(task) !== "CUSTOM" && (
            <span>Learning activity unavailable</span>
          )}
        </div>
        {task.notes && (
          <p className="pl-task-note">
            <LockKeyhole size={11} aria-hidden="true" /> {task.notes}
          </p>
        )}
        <div className="pl-task-actions">
          {task.status === "PENDING" ? (
            <>
              <button
                type="button"
                disabled={busy}
                aria-label={`Complete ${task.title}`}
                onClick={() =>
                  void execute(
                    `/planner/${encodeURIComponent(task.id)}`,
                    "PATCH",
                    { status: "COMPLETED", expectedVersion: task.editVersion },
                    "Task completed as self-reported work.",
                  )
                }
              >
                <Check size={13} />
                Complete
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label={`Skip ${task.title}`}
                onClick={() =>
                  void execute(
                    `/planner/${encodeURIComponent(task.id)}`,
                    "PATCH",
                    { status: "SKIPPED", expectedVersion: task.editVersion },
                    "Task skipped.",
                  )
                }
              >
                <SkipForward size={13} />
                Skip
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              aria-label={`Reopen ${task.title}`}
              onClick={() =>
                void execute(
                  `/planner/${encodeURIComponent(task.id)}`,
                  "PATCH",
                  { status: "PENDING", expectedVersion: task.editVersion },
                  "Task reopened.",
                )
              }
            >
              <RotateCcw size={13} />
              Reopen
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            aria-label={`Edit ${task.title}`}
            onClick={() => openEditor(task)}
          >
            <Edit3 size={12} />
            Edit
          </button>
        </div>
      </article>
    );
  }
  function renderDay(date: string | null, compact = false) {
    const load = date ? dayLoad(tasks, date) : undefined;
    const capacity = date ? dayCapacity(date, savedPreferences) : null;
    const over = capacity !== null && load && load.pendingMinutes > capacity;
    const dayTasks = visible.filter((task) => task.scheduledDate === date);
    return (
      <section
        key={date ?? "backlog"}
        className={compact ? "pl-week-day" : "pl-agenda-day"}
        aria-label={date ?? "Backlog tasks"}
      >
        <header className="pl-day-heading">
          <h3>
            {date ?? "Unscheduled backlog"}
            {date === today ? " · Today" : ""}
          </h3>
          {date && load && (
            <span className={over ? "pl-capacity-over" : ""}>
              {load.pendingMinutes} / {capacity ?? "—"} min pending
              {over ? " · over capacity" : ""}
            </span>
          )}
        </header>
        {date && capacity !== null && load && (
          <progress
            className="pl-capacity-track"
            aria-label={`Pending load for ${date}`}
            value={load.pendingMinutes}
            max={Math.max(1, capacity)}
          />
        )}
        <div className="pl-task-list">
          {dayTasks.length ? (
            dayTasks.map(renderTask)
          ) : (
            <p className="pl-help">No matching tasks.</p>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="study-planner">
      <header className="pl-header">
        <div>
          <span className="eyebrow">Your time, deliberately planned</span>
          <h1>Make room for progress.</h1>
          <p>
            Plan learning around your week. Review a proposed schedule before
            applying it. Dates use {timezone}.
          </p>
        </div>
        <div className="pl-header-actions">
          <button
            type="button"
            onClick={() => setSettingsOpen(!settingsOpen)}
            aria-expanded={settingsOpen}
            aria-controls="planner-settings"
          >
            <Settings2 size={14} />
            {settingsOpen ? "Hide preferences" : "Plan preferences"}
          </button>
          <button
            type="button"
            disabled={busy || !q.data}
            onClick={() => openEditor()}
          >
            <Plus size={15} />
            Add task
          </button>
          <button
            type="button"
            disabled={busy || !q.data}
            onClick={() => void exportCalendar()}
          >
            <Download size={14} />
            Export calendar (.ics)
          </button>
        </div>
      </header>
      <div className="pl-metrics" aria-label="Your planner metrics">
        {[
          ["Pending tasks", stats.pending],
          [
            "Completed this week",
            stats.completedThisWeekKnown ? stats.completedThisWeek : "—",
          ],
          ["Overdue tasks", stats.overdue],
          ["Backlog", stats.backlog],
        ].map(([label, value]) => (
          <div className="pl-metric" key={label}>
            <span>{label}</span>
            <strong>{q.data && stats.known ? value : "—"}</strong>
          </div>
        ))}
      </div>
      <p className="pl-help">
        Task completion is self-reported. It does not award verified coding
        acceptance. Completed-this-week uses actual completion timestamps in{" "}
        {timezone}.
      </p>
      {q.data && stats.unknownCompletionDates > 0 && (
        <p className="pl-help">
          Some older completions have no recorded completion date, so a complete
          weekly count is unavailable.
        </p>
      )}
      {notice && (
        <p className="pl-notice" role="status">
          {notice}
        </p>
      )}
      {error && !editor && !preview && <FormError message={error} />}
      {q.isError && (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      )}
      {q.data?.paused && (
        <div className="pl-notice">
          <Pause size={14} /> Your plan is paused. Saved tasks remain available;
          nothing is automatically moved.
        </div>
      )}
      {(q.data?.warnings ?? []).map((warning, i) => (
        <p className="pl-notice is-warning" key={i}>
          {warning}
        </p>
      ))}
      <div
        className="pl-layout"
        style={
          !settingsOpen ? { gridTemplateColumns: "minmax(0,1fr)" } : undefined
        }
      >
        <section className="pl-main" aria-label="Study schedule">
          <div className="pl-panel">
            <div className="pl-toolbar">
              <div className="pl-view-buttons" aria-label="Planner views">
                {(["agenda", "week", "backlog"] as const).map((item) => (
                  <button
                    type="button"
                    key={item}
                    aria-pressed={view === item}
                    onClick={() => setParam("view", item)}
                  >
                    {item[0].toUpperCase() + item.slice(1)}
                  </button>
                ))}
              </div>
              <label className="pl-search">
                <Search size={15} />
                <input
                  type="search"
                  aria-label="Search planner tasks"
                  placeholder="Find a task or private note"
                  value={filters.q}
                  onChange={(event) => setParam("q", event.target.value)}
                />
              </label>
            </div>
            <div className="pl-filters">
              <select
                aria-label="Task status"
                value={filters.status}
                onChange={(event) => setParam("status", event.target.value)}
              >
                <option value="">All statuses</option>
                <option value="PENDING">Pending</option>
                <option value="COMPLETED">Completed</option>
                <option value="SKIPPED">Skipped</option>
              </select>
              <select
                aria-label="Task priority"
                value={filters.priority}
                onChange={(event) => setParam("priority", event.target.value)}
              >
                <option value="">All priorities</option>
                <option value="HIGH">High</option>
                <option value="NORMAL">Normal</option>
                <option value="LOW">Low</option>
              </select>
              <select
                aria-label="Task source"
                value={filters.source}
                onChange={(event) => setParam("source", event.target.value)}
              >
                <option value="">All sources</option>
                <option value="CONTENT">Learning content</option>
                <option value="APTITUDE">Aptitude sets</option>
                <option value="CUSTOM">Custom tasks</option>
              </select>
              {Boolean(
                filters.q ||
                filters.status ||
                filters.priority ||
                filters.source,
              ) && (
                <button
                  type="button"
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    for (const key of ["q", "status", "priority", "source"])
                      next.delete(key);
                    setParams(next);
                  }}
                >
                  Clear task filters
                </button>
              )}
              <button
                type="button"
                disabled={busy || !q.data}
                onClick={() =>
                  void execute(
                    "/planner/pause",
                    "POST",
                    { paused: !q.data?.paused },
                    q.data?.paused ? "Plan resumed." : "Plan paused.",
                  )
                }
              >
                {q.data?.paused ? <Play size={13} /> : <Pause size={13} />}
                {q.data?.paused ? "Resume plan" : "Pause plan"}
              </button>
              <button
                type="button"
                disabled={busy || !q.data}
                onClick={() => void requestPreview("rebalance")}
              >
                <RotateCcw size={13} />
                Preview catch-up
              </button>
            </div>
          </div>
          <div className="pl-bulk" aria-label="Bulk task actions">
            <label>
              <input
                type="checkbox"
                aria-label="Select all visible tasks"
                checked={
                  visible.length > 0 &&
                  visible.every((task) => selected.includes(task.id))
                }
                disabled={busy || !visible.length || visible.length > 100}
                onChange={(event) =>
                  setSelected(
                    event.target.checked ? visible.map((task) => task.id) : [],
                  )
                }
              />{" "}
              {selected.length} selected
            </label>
            <select
              aria-label="Bulk action"
              value={bulkAction}
              onChange={(event) =>
                setBulkAction(event.target.value as BulkAction)
              }
            >
              <option value="COMPLETE">Complete</option>
              <option value="SKIP">Skip</option>
              <option value="REOPEN">Reopen</option>
              <option value="RESCHEDULE">Reschedule</option>
              <option value="BACKLOG">Move to backlog</option>
            </select>
            {bulkAction === "RESCHEDULE" && (
              <input
                type="date"
                aria-label="Bulk reschedule date"
                value={bulkDate}
                onChange={(event) => setBulkDate(event.target.value)}
              />
            )}
            <button
              type="button"
              disabled={busy || !selected.length}
              onClick={() => void applyBulk()}
            >
              Apply bulk action
            </button>
            {selected.length > 0 && (
              <button type="button" onClick={() => setSelected([])}>
                Clear selection
              </button>
            )}
          </div>
          <PrivateSearchNotice target={searchTarget} />
          {searchTaskOutsideView && (
            <section
              aria-label="Requested task outside current view"
              className="pl-panel"
            >
              <h2>Search result</h2>
              <p className="pl-help">
                This task is outside your current filters or dates. Your view
                and manual drafts are unchanged.
              </p>
              {renderTask(searchTaskOutsideView)}
            </section>
          )}
          {q.isPending ? (
            <Loading />
          ) : q.isError && !q.data ? (
            <p className="pl-help">
              Your schedule has not loaded. Retry the request above.
            </p>
          ) : !visible.length && view !== "week" ? (
            <Empty
              title={
                view === "backlog"
                  ? "Your backlog is clear."
                  : "No matching scheduled tasks."
              }
            >
              <p>
                Adjust the filters, add a task, or preview a plan from your
                learning goals.
              </p>
              {view !== "backlog" && (
                <button
                  type="button"
                  onClick={() => setParam("view", "backlog")}
                >
                  Open backlog
                </button>
              )}
            </Empty>
          ) : view === "week" ? (
            <>
              <div className="pl-section-heading">
                <button
                  type="button"
                  aria-label="Previous week"
                  onClick={() =>
                    setParam("week", addCalendarDays(dates[0], -7))
                  }
                >
                  <ChevronLeft size={14} />
                  Previous
                </button>
                <h2>Week of {dates[0]}</h2>
                <button
                  type="button"
                  aria-label="Next week"
                  onClick={() => setParam("week", addCalendarDays(dates[0], 7))}
                >
                  Next
                  <ChevronRight size={14} />
                </button>
              </div>
              <div
                className="pl-week-scroll"
                role="region"
                aria-label="Weekly study schedule"
                tabIndex={0}
              >
                <div className="pl-week-grid">
                  {dates.map((date) => renderDay(date, true))}
                </div>
              </div>
            </>
          ) : (
            <div className="pl-agenda">
              {buckets.map((date) => renderDay(date))}
            </div>
          )}
          <p className="pl-help">
            Daily load includes all pending tasks, even those hidden by filters.
            Open the <Link to="/focus">focus timer</Link> for a separate
            recorded focus session.
          </p>
        </section>
        {settingsOpen && (
          <aside
            className="pl-settings"
            id="planner-settings"
            aria-label="Plan preferences"
          >
            <section className="pl-panel">
              <div className="pl-section-heading">
                <h2>Your week, your pace.</h2>
                <CalendarDays size={17} />
              </div>
              <p className="pl-help">
                Saving preferences does not move tasks. Preview generation or
                catch-up before applying a schedule.
              </p>
              {q.data &&
                preferences.baseVersion !== null &&
                preferences.baseVersion !== revision(q.data) && (
                  <p className="pl-notice" role="status">
                    Saved preferences changed since this draft. Your edits are
                    kept. Reload the saved preferences or review a new preview
                    before applying changes.
                  </p>
                )}
              <form
                className="pl-preferences-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void requestPreview("generate");
                }}
              >
                <fieldset
                  disabled={busy}
                  style={{ border: 0, padding: 0, minWidth: 0 }}
                >
                  <Field label="Available days">
                    <div className="pl-day-picker">
                      {weekdays.map((label, i) => (
                        <button
                          type="button"
                          key={label}
                          aria-pressed={prefs.days.includes(i + 1)}
                          onClick={() => {
                            const days = prefs.days.includes(i + 1)
                              ? prefs.days.filter((day) => day !== i + 1)
                              : [...prefs.days, i + 1].sort();
                            editPreferences(
                              {
                                days,
                                weeklyAvailability: weekdays.map(
                                  (_, index) => ({
                                    day: index + 1,
                                    minutes: days.includes(index + 1)
                                      ? prefs.weeklyAvailability.find(
                                          (item) => item.day === index + 1,
                                        )?.minutes || prefs.minutesPerDay
                                      : 0,
                                  }),
                                ),
                              },
                              { days: true, weeklyAvailability: true },
                            );
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </Field>
                  <Field label="Minutes per available day">
                    <input
                      type="number"
                      min={10}
                      max={480}
                      required
                      value={prefs.minutesPerDay}
                      onChange={(event) => {
                        const minutes = Number(event.target.value);
                        editPreferences(
                          {
                            minutesPerDay: minutes,
                            weeklyAvailability: weekdays.map((_, i) => ({
                              day: i + 1,
                              minutes: prefs.days.includes(i + 1) ? minutes : 0,
                            })),
                          },
                          { minutesPerDay: true },
                        );
                      }}
                    />
                  </Field>
                  <Field label="Target date">
                    <input
                      type="date"
                      required
                      min={today}
                      max={addCalendarDays(today, 730)}
                      value={prefs.targetDate}
                      onChange={(event) =>
                        editPreferences(
                          { targetDate: event.target.value },
                          { targetDate: true },
                        )
                      }
                    />
                  </Field>
                  <details>
                    <summary>Set minutes for each weekday</summary>
                    <div className="pl-weekly-inputs">
                      {weekdays.map((label, i) => (
                        <label key={label}>
                          {label} minutes
                          <input
                            type="number"
                            min={0}
                            max={480}
                            aria-label={label + " available minutes"}
                            value={
                              prefs.weeklyAvailability.find(
                                (item) => item.day === i + 1,
                              )?.minutes ?? 0
                            }
                            onChange={(event) => {
                              const weeklyAvailability = weekdays.map(
                                (_, day) => ({
                                  day: day + 1,
                                  minutes:
                                    day === i
                                      ? Number(event.target.value)
                                      : (prefs.weeklyAvailability.find(
                                          (item) => item.day === day + 1,
                                        )?.minutes ?? 0),
                                }),
                              );
                              editPreferences(
                                {
                                  weeklyAvailability,
                                  days: weeklyAvailability
                                    .filter((item) => item.minutes > 0)
                                    .map((item) => item.day),
                                },
                                { weeklyAvailability: true, days: true },
                              );
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    <p className="pl-help">Zero minutes marks a day off.</p>
                  </details>
                  <Field label="Learning goals">
                    <div className="pl-goal-tabs" aria-label="Goal subjects">
                      {[
                        ["DSA", "DSA"],
                        ["SQL", "SQL"],
                        ["DESIGN", "Design"],
                        ["INCIDENT", "Labs"],
                        ["APTITUDE", "Aptitude"],
                      ].map(([id, label]) => (
                        <button
                          type="button"
                          key={id}
                          aria-pressed={goalArea === id}
                          onClick={() => setGoalArea(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="search"
                      aria-label="Search learning goals"
                      value={goalSearch}
                      placeholder="Find a learning goal"
                      onChange={(event) => setGoalSearch(event.target.value)}
                    />
                    <div className="pl-goals">
                      {(goalArea === "APTITUDE"
                        ? aptitude.isPending
                        : catalogue.isPending) && (
                        <p role="status" className="pl-help">
                          Loading published learning goals…
                        </p>
                      )}
                      {goalArea === "APTITUDE"
                        ? aptitudeSets
                            .filter((set) =>
                              `${set.title} ${set.topicTitle}`
                                .toLowerCase()
                                .includes(goalSearch.toLowerCase()),
                            )
                            .map((set) => (
                              <div key={set.id}>
                                <label>
                                  <input
                                    type="checkbox"
                                    aria-describedby={`planner-goal-topic-${set.id}`}
                                    checked={prefs.aptitudeGoals.includes(
                                      set.id,
                                    )}
                                    onChange={(event) =>
                                      editPreferences(
                                        {
                                          aptitudeGoals: event.target.checked
                                            ? [...prefs.aptitudeGoals, set.id]
                                            : prefs.aptitudeGoals.filter(
                                                (id) => id !== set.id,
                                              ),
                                        },
                                        { aptitudeGoals: true },
                                      )
                                    }
                                  />
                                  <span>
                                    {set.title}
                                    <small>
                                      <span aria-hidden="true">
                                        {set.topicTitle} ·{" "}
                                      </span>
                                      {set.questionCount} questions ·{" "}
                                      {Math.ceil(set.durationSeconds / 60)} min
                                      · {set.mode.toLowerCase()}
                                    </small>
                                  </span>
                                </label>
                                <span
                                  className="sr-only"
                                  id={`planner-goal-topic-${set.id}`}
                                >
                                  Topic: {set.topicTitle}
                                </span>
                              </div>
                            ))
                        : allContent
                            .filter(
                              (item) =>
                                item.kind === goalArea &&
                                `${item.title} ${item.topic}`
                                  .toLowerCase()
                                  .includes(goalSearch.toLowerCase()),
                            )
                            .map((item) => (
                              <label key={item.id}>
                                <input
                                  type="checkbox"
                                  checked={prefs.goals.includes(item.id)}
                                  disabled={item.locked === true}
                                  onChange={(event) =>
                                    editPreferences(
                                      {
                                        goals: event.target.checked
                                          ? [...prefs.goals, item.id]
                                          : prefs.goals.filter(
                                              (id) => id !== item.id,
                                            ),
                                      },
                                      { goals: true },
                                    )
                                  }
                                />
                                <span>
                                  {item.title}
                                  <small>
                                    {item.minutes} min · {item.topic}
                                    {item.locked ? " · Pack required" : ""}
                                  </small>
                                </span>
                              </label>
                            ))}
                    </div>
                  </Field>
                  {catalogue.isError && (
                    <p role="alert">
                      Learning goals could not load. Existing selected IDs are
                      kept.{" "}
                      <button
                        type="button"
                        onClick={() => void catalogue.refetch()}
                      >
                        Retry goals
                      </button>
                    </p>
                  )}
                  {(goalArea === "APTITUDE"
                    ? aptitude.isSuccess &&
                      !aptitudeSets.some((set) =>
                        `${set.title} ${set.topicTitle}`
                          .toLowerCase()
                          .includes(goalSearch.toLowerCase()),
                      )
                    : catalogue.isSuccess &&
                      !allContent.some(
                        (item) =>
                          item.kind === goalArea &&
                          `${item.title} ${item.topic}`
                            .toLowerCase()
                            .includes(goalSearch.toLowerCase()),
                      )) && (
                    <p className="pl-help">
                      No published goals match this subject and search.
                    </p>
                  )}
                  {aptitude.isError && (
                    <p role="alert">
                      Aptitude sets could not load.{" "}
                      <button
                        type="button"
                        onClick={() => void aptitude.refetch()}
                      >
                        Retry aptitude sets
                      </button>
                    </p>
                  )}
                  {catalogue.hasNextPage && (
                    <button
                      type="button"
                      disabled={catalogue.isFetchingNextPage}
                      onClick={() => void catalogue.fetchNextPage()}
                    >
                      {catalogue.isFetchingNextPage
                        ? "Loading more goals…"
                        : "Load more learning goals"}
                    </button>
                  )}
                  <p className="pl-help">
                    {prefs.goals.length + prefs.aptitudeGoals.length} goals
                    selected. Saved goals stay selected across visits.
                  </p>
                  {catalogue.data && (
                    <p className="pl-help">
                      Loaded {allContent.length} of{" "}
                      {catalogue.data.pages[0]?.total ?? 0} published learning
                      activities.
                    </p>
                  )}
                  {prefs.goals
                    .filter((id) => !allContent.some((item) => item.id === id))
                    .map((id) => (
                      <div className="pl-saved-goal" key={id}>
                        <span>
                          Saved goal: {id} (not in the loaded catalogue)
                        </span>
                        <button
                          type="button"
                          aria-label={"Remove saved goal " + id}
                          onClick={() =>
                            editPreferences(
                              {
                                goals: prefs.goals.filter(
                                  (item) => item !== id,
                                ),
                              },
                              { goals: true },
                            )
                          }
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  {prefs.aptitudeGoals
                    .filter(
                      (id) => !aptitudeSets.some((item) => item.id === id),
                    )
                    .map((id) => (
                      <div className="pl-saved-goal" key={id}>
                        <span>Saved aptitude goal: {id}</span>
                        <button
                          type="button"
                          aria-label={"Remove saved aptitude goal " + id}
                          onClick={() =>
                            editPreferences(
                              {
                                aptitudeGoals: prefs.aptitudeGoals.filter(
                                  (item) => item !== id,
                                ),
                              },
                              { aptitudeGoals: true },
                            )
                          }
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                  <div className="pl-settings-actions">
                    <button
                      type="button"
                      disabled={!q.data}
                      onClick={() => void savePreferences()}
                    >
                      Save preferences
                    </button>
                    <button
                      type="submit"
                      className="button primary"
                      disabled={!q.data}
                    >
                      Preview study plan
                      <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={!q.data}
                      onClick={resetPreferences}
                    >
                      Reload saved preferences
                    </button>
                  </div>
                </fieldset>
              </form>
            </section>
            <section className="pl-panel">
              <h2>Days off &amp; date capacity</h2>
              <p className="pl-help">
                Override a single date without moving its tasks. Use zero
                minutes for a day off.
              </p>
              <Field label="Exception date">
                <input
                  type="date"
                  min={today}
                  max={addCalendarDays(today, 730)}
                  value={overrideDate}
                  onChange={(event) =>
                    setOverrideDraft({
                      date: event.target.value,
                      minutes: overrideMinutes,
                    })
                  }
                />
              </Field>
              <Field label="Available minutes on date">
                <input
                  type="number"
                  min={0}
                  max={480}
                  value={overrideMinutes}
                  onChange={(event) =>
                    setOverrideDraft({
                      date: overrideDate,
                      minutes: Number(event.target.value),
                    })
                  }
                />
              </Field>
              <button
                type="button"
                disabled={busy || !q.data}
                onClick={() => void saveOverride()}
              >
                Save date capacity
              </button>
              <ul className="pl-override-list">
                {(q.data?.overrides ?? []).map((item) => (
                  <li key={item.date}>
                    <span>
                      {item.date} ·{" "}
                      {item.minutes ? `${item.minutes} min` : "Day off"}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={"Remove date override " + item.date}
                      onClick={() => void removeOverride(item.date)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </aside>
        )}
      </div>
      <PlannerDialog
        open={editor !== null}
        title={editor === "new" ? "Add a study task" : "Edit study task"}
        busy={busy}
        onClose={() => setEditor(null)}
      >
        {editor && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveTask();
            }}
          >
            <fieldset
              disabled={busy}
              style={{ border: 0, padding: 0, minWidth: 0 }}
            >
              {editor === "new" && (
                <>
                  <Field label="Task type">
                    <select
                      value={activeDraft.source}
                      onChange={(event) =>
                        updateTaskDraft({
                          source: event.target.value as TaskDraft["source"],
                          sourceId: "",
                        })
                      }
                    >
                      <option value="CUSTOM">Custom task</option>
                      <option value="CONTENT">Learning activity</option>
                      <option value="APTITUDE">Aptitude set</option>
                    </select>
                  </Field>
                  {activeDraft.source === "CONTENT" && (
                    <Field label="Learning activity">
                      <select
                        required
                        value={activeDraft.sourceId}
                        onChange={(event) => {
                          const item = allContent.find(
                            (entry) => entry.id === event.target.value,
                          );
                          updateTaskDraft({
                            sourceId: event.target.value,
                            ...(item ? { minutes: item.minutes } : {}),
                          });
                        }}
                      >
                        <option value="">Choose an activity</option>
                        {allContent
                          .filter((item) =>
                            ["DSA", "SQL", "DESIGN", "INCIDENT"].includes(
                              item.kind,
                            ),
                          )
                          .map((item) => (
                            <option
                              key={item.id}
                              value={item.id}
                              disabled={item.locked}
                            >
                              {item.title}
                              {item.locked ? " · Pack required" : ""}
                            </option>
                          ))}
                      </select>
                    </Field>
                  )}
                  {activeDraft.source === "APTITUDE" && (
                    <Field label="Aptitude set">
                      <select
                        required
                        value={activeDraft.sourceId}
                        onChange={(event) => {
                          const item = aptitudeSets.find(
                            (entry) => entry.id === event.target.value,
                          );
                          updateTaskDraft({
                            sourceId: event.target.value,
                            ...(item
                              ? {
                                  minutes: Math.ceil(item.durationSeconds / 60),
                                }
                              : {}),
                          });
                        }}
                      >
                        <option value="">Choose an aptitude set</option>
                        {aptitudeSets.map((set) => (
                          <option key={set.id} value={set.id}>
                            {set.title}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                </>
              )}
              {activeDraft.source === "CUSTOM" ? (
                <Field label="Task title">
                  <input
                    required
                    maxLength={180}
                    value={activeDraft.title}
                    onChange={(event) =>
                      updateTaskDraft({ title: event.target.value })
                    }
                  />
                </Field>
              ) : (
                editor !== "new" && <p>{activeTask?.title}</p>
              )}
              <div className="pl-form-two">
                <Field label="Task minutes">
                  <input
                    type="number"
                    min={1}
                    max={480}
                    required
                    value={activeDraft.minutes}
                    onChange={(event) =>
                      updateTaskDraft({ minutes: Number(event.target.value) })
                    }
                  />
                </Field>
                <Field label="Priority">
                  <select
                    value={activeDraft.priority}
                    onChange={(event) =>
                      updateTaskDraft({
                        priority: event.target.value as PlannerPriority,
                      })
                    }
                  >
                    <option value="LOW">Low</option>
                    <option value="NORMAL">Normal</option>
                    <option value="HIGH">High</option>
                  </select>
                </Field>
              </div>
              <Field
                label="Task date"
                hint="Leave empty to keep the task in your backlog."
              >
                <input
                  type="date"
                  min={addCalendarDays(today, -730)}
                  max={addCalendarDays(today, 730)}
                  value={activeDraft.date}
                  onChange={(event) =>
                    updateTaskDraft({ date: event.target.value })
                  }
                />
              </Field>
              {activeDraft.date && (
                <button
                  type="button"
                  onClick={() => updateTaskDraft({ date: "" })}
                >
                  Move to backlog
                </button>
              )}
              <Field
                label="Private task notes"
                hint="Included in your private planner. Excluded from calendar exports."
              >
                <textarea
                  maxLength={4000}
                  value={activeDraft.notes}
                  onChange={(event) =>
                    updateTaskDraft({ notes: event.target.value })
                  }
                />
              </Field>
              {activeTask &&
                activeDraft.expectedVersion !== activeTask.editVersion && (
                  <p className="pl-notice">
                    The saved task has changed. Your draft is preserved; reload
                    the saved task before saving again.
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            "Replace this task draft with the latest saved task?",
                          )
                        )
                          updateTaskDraft(taskForm(activeTask));
                      }}
                    >
                      Reload saved task
                    </button>
                  </p>
                )}
              {activeDraft.date &&
                (() => {
                  const load = dayLoad(
                    tasks.filter((task) => task.id !== editor),
                    activeDraft.date,
                  );
                  const capacity = dayCapacity(
                    activeDraft.date,
                    savedPreferences,
                  );
                  const total =
                    load.pendingMinutes +
                    (activeTask?.status && activeTask.status !== "PENDING"
                      ? 0
                      : activeDraft.minutes);
                  return capacity !== null && total > capacity ? (
                    <p className="pl-notice">
                      This date would contain {total} pending minutes with{" "}
                      {capacity} available. You can save a manual over-capacity
                      task; it is not a feasible schedule.
                    </p>
                  ) : null;
                })()}
              <FormError message={error} />
              <div className="pl-dialog-actions">
                <button type="button" onClick={() => setEditor(null)}>
                  Keep draft &amp; close
                </button>
                <button className="button primary" type="submit">
                  {busy ? "Saving…" : "Save task"}
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </PlannerDialog>
      <PlannerDialog
        open={preview !== null}
        title={
          preview?.kind === "rebalance"
            ? "Review catch-up schedule"
            : "Review proposed study plan"
        }
        busy={busy}
        onClose={() => setPreview(null)}
      >
        {preview && (
          <>
            <p className="pl-help">
              No tasks have moved. Review the exact proposal, then explicitly
              apply it. Dates use {preview.data.timezone}.
            </p>
            <div className="pl-preview-metrics">
              <div>
                <strong>{preview.data.capacityMinutes} min</strong>
                <span>Available capacity</span>
              </div>
              <div>
                <strong>{preview.data.requiredMinutes} min</strong>
                <span>Required work</span>
              </div>
              <div>
                <strong>{preview.data.shortfallMinutes} min</strong>
                <span>Unscheduled work</span>
              </div>
            </div>
            {preview.data.shortfallMinutes > 0 && (
              <p className="pl-notice">
                Some work cannot be scheduled with these constraints.
                Prerequisite status or daily session fit can leave work
                unscheduled even when total capacity is sufficient. Review the
                reasons below, then adjust goals, available sessions or the
                target date as needed.
              </p>
            )}
            <p className="pl-help">
              Preserved work: {preview.data.preserved?.total ?? 0} tasks ·{" "}
              {preview.data.preserved?.completed ?? 0} completed ·{" "}
              {preview.data.preserved?.skipped ?? 0} skipped ·{" "}
              {preview.data.preserved?.manual ?? 0} manually edited.
            </p>
            {preview.kind === "generate" && (
              <>
                <p className="pl-notice">
                  Applying replaces{" "}
                  {preview.data.replacedAutomaticCount ??
                    "an unspecified number of"}{" "}
                  existing automatic pending tasks with{" "}
                  {preview.data.proposedTasks.length} proposed tasks. Completed,
                  skipped and protected manual work stays intact.
                </p>
                {preview.data.replacedTasks &&
                  preview.data.replacedTasks.length > 0 && (
                    <>
                      <h3>Automatic tasks to replace</h3>
                      <ul className="pl-preview-list">
                        {preview.data.replacedTasks.map((task) => (
                          <li key={task.id}>
                            {task.title}
                            <small>
                              {task.scheduledDate ?? "Backlog"} · {task.minutes}{" "}
                              min
                            </small>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                {(!Array.isArray(preview.data.replacedTasks) ||
                  !Number.isInteger(preview.data.replacedAutomaticCount)) && (
                  <p className="pl-notice">
                    Replacement details are missing. Close this preview and
                    request a fresh one before applying.
                  </p>
                )}
              </>
            )}
            {preview.data.warnings.map((warning, i) => (
              <p className="pl-notice" key={i}>
                {warning}
              </p>
            ))}
            <h3>
              {preview.kind === "rebalance"
                ? "Proposed moves"
                : "Proposed tasks"}
            </h3>
            <ol className="pl-preview-list">
              {preview.kind === "rebalance"
                ? preview.data.moves.map((move) => (
                    <li key={move.taskId}>
                      {move.title}
                      <small>
                        {tasks.find((task) => task.id === move.taskId)?.kind ===
                          "APTITUDE" &&
                        tasks.find((task) => task.id === move.taskId)?.topic
                          ? `${tasks.find((task) => task.id === move.taskId)!.topic} · `
                          : ""}
                        {move.fromDate ?? "Backlog"} → {move.toDate} ·{" "}
                        {move.minutes} min
                      </small>
                    </li>
                  ))
                : preview.data.proposedTasks.map((task, i) => (
                    <li key={`${task.contentId ?? task.aptitudeSetId}-${i}`}>
                      {task.title}
                      <small>
                        {task.kind === "APTITUDE" && task.topic
                          ? `${task.topic} · `
                          : ""}
                        {task.scheduledDate} · {task.minutes} min
                      </small>
                    </li>
                  ))}
            </ol>
            {preview.data.unscheduled.length > 0 && (
              <>
                <h3>Unscheduled work</h3>
                <ul className="pl-preview-list">
                  {preview.data.unscheduled.map((task, i) => (
                    <li key={i}>
                      {task.title}
                      <small>
                        {task.aptitudeSetId && task.topic
                          ? `${task.topic} · `
                          : ""}
                        {task.minutes} min · {task.reason}
                      </small>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <FormError message={error} />
            {preview.stale && (
              <p className="pl-notice" role="status">
                This preview is stale. Close it and request a new preview. Your
                preference edits remain intact.
              </p>
            )}
            <div className="pl-dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPreview(null)}
              >
                Adjust preferences
              </button>
              <button
                type="button"
                className="button primary"
                disabled={
                  busy ||
                  preview.stale ||
                  (preview.kind === "generate" &&
                    (!Array.isArray(preview.data.replacedTasks) ||
                      !Number.isInteger(preview.data.replacedAutomaticCount)))
                }
                onClick={() => void applyPreview()}
              >
                {busy
                  ? "Applying…"
                  : preview.kind === "rebalance"
                    ? "Apply catch-up schedule"
                    : "Apply proposed plan"}
              </button>
            </div>
          </>
        )}
      </PlannerDialog>
    </div>
  );
}
