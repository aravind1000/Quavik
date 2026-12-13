import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Coffee,
  Download,
  Flag,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Square,
  Target,
  Timer,
  Trash2,
} from "lucide-react";
import { api, ApiError } from "./api";
import {
  Empty,
  ErrorState,
  Loading,
  RequireUser,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import { addCalendarDays, learningDateTime } from "./time";
import type { Content, Page } from "./types";
import type {
  FocusCapabilities,
  FocusLocalBreak,
  FocusOutcome,
  FocusPendingStart,
  FocusPreferences,
  FocusRoutine,
  FocusSession,
  FocusSnapshot,
  FocusStartDraft,
  FocusSummary,
} from "./focus-session-types";
import "./focus-session.css";

export function focusDuration(seconds: number) {
  const n = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${n >= 3600 ? String(Math.floor(n / 3600)).padStart(2, "0") + ":" : ""}${String(Math.floor((n % 3600) / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
}
const minutes = (seconds: number) =>
  new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(
    seconds / 60,
  ) + " min";
const completed = (session: FocusSession) =>
  ["COMPLETED", "CANCELLED"].includes(session.status);
const outcomeLabels: Record<FocusOutcome, string> = {
  ACHIEVED: "Intention achieved",
  PARTIAL: "Made progress",
  BLOCKED: "Got blocked",
  NOT_RECORDED: "No outcome recorded",
};
function errorText(
  error: unknown,
  fallback = "This change could not be confirmed. Refresh the saved state before retrying.",
) {
  return error instanceof Error ? error.message : fallback;
}
function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const labelId = useId(),
    hintId = useId();
  return (
    <label className="fl-field">
      <span id={labelId}>{label}</span>
      {Children.map(children, (child) =>
        isValidElement(child) &&
        typeof child.type === "string" &&
        ["input", "select", "textarea"].includes(child.type)
          ? cloneElement(child as ReactElement<Record<string, unknown>>, {
              "aria-labelledby": labelId,
              "aria-describedby": hint ? hintId : undefined,
            })
          : child,
      )}
      {hint && <small id={hintId}>{hint}</small>}
    </label>
  );
}
function initialStart(
  ownerId: string,
  prefs: FocusPreferences,
): FocusStartDraft {
  try {
    const old = JSON.parse(
      sessionStorage.getItem(
        `workspace-draft:${ownerId}:personal-focus-preferences`,
      ) ?? "null",
    );
    if (
      old &&
      typeof old.label === "string" &&
      typeof old.plannedMinutes === "number"
    )
      return {
        label: old.label.slice(0, 120),
        plannedMinutes: old.plannedMinutes,
        contentId: null,
        routineId: null,
      };
  } catch {
    /* A malformed earlier draft does not replace saved server preferences. */
  }
  return {
    label: "",
    plannedMinutes: prefs.defaultMinutes,
    contentId: null,
    routineId: null,
  };
}
function validStart(value: unknown): value is FocusStartDraft {
  if (!value || typeof value !== "object") return false;
  const v = value as FocusStartDraft;
  return (
    typeof v.label === "string" &&
    v.label.length <= 120 &&
    Number.isInteger(v.plannedMinutes) &&
    (v.contentId === null || typeof v.contentId === "string") &&
    (v.routineId === null || typeof v.routineId === "string")
  );
}
function validPending(value: unknown): value is FocusPendingStart {
  if (!value || typeof value !== "object") return false;
  const item = value as FocusPendingStart;
  return (
    typeof item.clientRequestId === "string" &&
    /^[a-f0-9-]{36}$/i.test(item.clientRequestId) &&
    typeof item.label === "string" &&
    item.label.length <= 120 &&
    Number.isInteger(item.plannedMinutes) &&
    item.plannedMinutes >= 5 &&
    item.plannedMinutes <= 120 &&
    (item.contentId === null || typeof item.contentId === "string") &&
    (item.routineId === undefined || typeof item.routineId === "string")
  );
}
function focusContentPath(session: FocusSession): string | null {
  if (!session.contentId) return null;
  const id = encodeURIComponent(session.contentId);
  const href = session.contentHref;
  return href === `/content/${id}` || href === `/labs/${id}` ? href : null;
}
function useDisplayClock(active: FocusSession | null) {
  const [clock, setClock] = useState(() => performance.now());
  const [anchor, setAnchor] = useState({
    id: active?.id,
    status: active?.status,
    elapsed: active?.elapsedSeconds ?? 0,
    at: performance.now(),
  });
  useEffect(() => {
    setAnchor({
      id: active?.id,
      status: active?.status,
      elapsed: active?.elapsedSeconds ?? 0,
      at: performance.now(),
    });
    setClock(performance.now());
  }, [
    active?.id,
    active?.status,
    active?.elapsedSeconds,
    active?.runningSince,
  ]);
  useEffect(() => {
    if (active?.status !== "RUNNING") return;
    const timer = setInterval(() => setClock(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [active?.id, active?.status]);
  return active
    ? active.status === "RUNNING" &&
      anchor.id === active.id &&
      anchor.status === "RUNNING"
      ? anchor.elapsed + Math.max(0, Math.floor((clock - anchor.at) / 1000))
      : active.elapsedSeconds
    : 0;
}

export function FocusSessions() {
  const { user } = useSession();
  return (
    <RequireUser>
      {user && <FocusOwner key={user.id} ownerId={user.id} />}
    </RequireUser>
  );
}
export const FocusLoft = FocusSessions;
export default FocusSessions;
function FocusOwner({ ownerId }: { ownerId: string }) {
  const [params, setParams] = useSearchParams();
  const parsed = Number(params.get("page") ?? 0),
    page = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  const query = new URLSearchParams({ page: String(page), size: "20" });
  for (const key of ["q", "status", "from", "to"]) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const q = useQuery({
    queryKey: ["focus-loft", ownerId, "sessions", "current"],
    queryFn: async () => {
      const snapshot = await api<FocusSnapshot>("/workspace/focus-sessions");
      if (!snapshot?.capabilities || !snapshot.preferences || !snapshot.usage)
        throw new Error(
          "Focus limits and preferences could not be loaded. Refresh to restore your saved timer safely.",
        );
      return snapshot;
    },
    retry: false,
    refetchInterval: (state) => (state.state.data?.active ? 5000 : 30000),
  });
  const history = useQuery({
    queryKey: ["focus-loft", ownerId, "history", query.toString()],
    queryFn: () => api<FocusSnapshot>("/workspace/focus-sessions?" + query),
    retry: false,
  });
  const summary = useQuery({
    queryKey: ["focus-loft", ownerId, "summary", 7],
    queryFn: () => api<FocusSummary>("/workspace/focus-summary?days=7"),
    retry: false,
    refetchInterval: 30000,
  });
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (key === "reset") {
      for (const field of ["q", "status", "from", "to", "page"])
        next.delete(field);
    } else if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: key === "q" });
  }
  return (
    <div className="focus-loft">
      <header className="fl-heading">
        <div>
          <span className="eyebrow">ROOM FOR DELIBERATE PRACTICE</span>
          <h1>Focus Loft</h1>
          <p>A clear intention. A measured session. A useful next step.</p>
        </div>
        <button
          type="button"
          disabled={q.isFetching}
          onClick={() => {
            void q.refetch();
            void summary.refetch();
            void history.refetch();
          }}
        >
          <RefreshCw size={14} />
          {q.isFetching ? "Syncing…" : "Refresh sessions"}
        </button>
      </header>
      {!q.data ? (
        q.isPending ? (
          <Loading />
        ) : (
          <ErrorState error={q.error} retry={q.refetch} />
        )
      ) : (
        <FocusWorkspace
          ownerId={ownerId}
          data={q.data}
          summary={summary.data}
          summaryError={summary.error}
          retrySummary={() => void summary.refetch()}
          params={params}
          onFilter={filter}
          syncError={q.error}
          history={history}
        />
      )}
    </div>
  );
}

function FocusWorkspace({
  ownerId,
  data,
  summary,
  summaryError,
  retrySummary,
  params,
  onFilter,
  syncError,
  history,
}: {
  ownerId: string;
  data: FocusSnapshot;
  summary?: FocusSummary;
  summaryError: unknown;
  retrySummary: () => void;
  params: URLSearchParams;
  onFilter: (key: string, value: string) => void;
  syncError: unknown;
  history: HistoryQuery;
}) {
  const client = useQueryClient(),
    alive = useRef(true),
    lock = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [stored, setStored] = useSessionDraft<FocusStartDraft>(
    "focus-loft-intention",
    initialStart(ownerId, data.preferences),
  );
  const draft = validStart(stored)
    ? stored
    : initialStart(ownerId, data.preferences);
  const [storedPending, setPending] = useSessionDraft<FocusPendingStart | null>(
    "focus-loft-pending-start",
    null,
  );
  const pending = validPending(storedPending) ? storedPending : null;
  const [localBreak, setLocalBreak] = useSessionDraft<FocusLocalBreak | null>(
    "focus-loft-local-break",
    null,
  );
  const [storedNote, setStoredNote] = useSessionDraft<FocusNote>(
    `focus-loft-reflection:${data.active?.id ?? "new"}`,
    {
      outcome: data.active?.outcome ?? "NOT_RECORDED",
      reflection: data.active?.reflection ?? "",
    },
  );
  const note = validNote(storedNote)
    ? storedNote
    : {
        outcome: data.active?.outcome ?? "NOT_RECORDED",
        reflection: data.active?.reflection ?? "",
      };
  const outcome = note.outcome,
    reflection = note.reflection;
  const setOutcome = (outcome: FocusOutcome) =>
    setStoredNote({ ...note, outcome });
  const setReflection = (reflection: string) =>
    setStoredNote({ ...note, reflection });
  const [clock, setClock] = useState(Date.now());
  const active = data.active,
    elapsed = useDisplayClock(active),
    caps = data.capabilities;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useUnsaved(
    Boolean(
      active &&
      (reflection !== (active.reflection ?? "") ||
        outcome !== (active.outcome ?? "NOT_RECORDED")),
    ) || Boolean(pending),
  );
  useEffect(() => {
    if (
      pending?.clientRequestId &&
      data.active?.clientRequestId === pending.clientRequestId
    )
      setPending(null);
  }, [data.active?.clientRequestId, pending, setPending]);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (
      localBreak &&
      (!active ||
        active.id !== localBreak.sessionId ||
        (active.status === "RUNNING" &&
          active.editVersion >= localBreak.focusVersion))
    )
      setLocalBreak(null);
  }, [active?.id, active?.status, localBreak, setLocalBreak]);
  const breakValid = Boolean(
    localBreak &&
    active?.id === localBreak.sessionId &&
    active.status === "PAUSED" &&
    ["RUNNING", "PAUSED"].includes(localBreak.status) &&
    Number.isFinite(localBreak.endAt) &&
    Number.isFinite(localBreak.remainingSeconds) &&
    localBreak.remainingSeconds >= 0 &&
    localBreak.remainingSeconds <= 1800 &&
    Number.isInteger(localBreak.focusVersion) &&
    localBreak.endAt <= clock + 1800000,
  );
  const breakSeconds =
    breakValid && localBreak
      ? localBreak.status === "RUNNING"
        ? Math.min(
            localBreak.remainingSeconds,
            Math.max(0, Math.ceil((localBreak.endAt - clock) / 1000)),
          )
        : localBreak.remainingSeconds
      : 0;
  const [contentQuery, setContentQuery] = useState(""),
    [contentPage, setContentPage] = useState(0);
  const catalogue = useQuery({
    queryKey: ["focus-loft", ownerId, "content", contentQuery, contentPage],
    queryFn: () =>
      api<Page<Content & { locked?: boolean }>>(
        "/catalogue?" +
          new URLSearchParams({
            q: contentQuery,
            page: String(contentPage),
            size: "30",
          }),
      ),
    enabled: !active,
    retry: false,
  });
  const routines = useQuery({
    queryKey: ["focus-loft", ownerId, "routines"],
    queryFn: () =>
      api<{ items: FocusRoutine[]; maxRoutines: number }>(
        "/workspace/focus-routines",
      ),
    retry: false,
  });
  async function mutate<T = FocusSession>(
    path: string,
    method: string,
    body?: unknown,
  ): Promise<T | undefined> {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await api<T>(path, method, body);
      if (!alive.current) return;
      const item = saved as FocusSession;
      if (item?.id && typeof item.status === "string")
        client.setQueriesData<FocusSnapshot>(
          { queryKey: ["focus-loft", ownerId, "sessions"] },
          (old) =>
            old
              ? {
                  ...old,
                  active: completed(item) ? null : item,
                  items: old.items.map((value) =>
                    value.id === item.id ? item : value,
                  ),
                }
              : old,
        );
      await client.invalidateQueries({ queryKey: ["focus-loft", ownerId] });
      return saved;
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
      return undefined;
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function start() {
    if (lock.current || active) return;
    const captured = pending ?? {
      clientRequestId: crypto.randomUUID(),
      label: draft.label.trim(),
      plannedMinutes: draft.plannedMinutes,
      contentId: draft.contentId,
      ...(draft.routineId ? { routineId: draft.routineId } : {}),
    };
    setPending(captured);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await api<FocusSession>(
        "/workspace/focus-sessions",
        "POST",
        captured,
      );
      if (!alive.current) return;
      setPending(null);
      setLocalBreak(null);
      client.setQueriesData<FocusSnapshot>(
        { queryKey: ["focus-loft", ownerId, "sessions"] },
        (old) =>
          old ? { ...old, active: completed(saved) ? null : saved } : old,
      );
      await client.invalidateQueries({ queryKey: ["focus-loft", ownerId] });
      setNotice(
        completed(saved)
          ? "Your earlier start was recovered. This session has already finished; see your focus journal."
          : "Focus timer started. Only the server can record completed active time.",
      );
    } catch (failure) {
      if (alive.current) {
        setError(errorText(failure));
        if (
          failure instanceof ApiError &&
          [400, 403, 404, 409, 429].includes(failure.status)
        )
          setPending(null);
        await client.invalidateQueries({
          queryKey: ["focus-loft", ownerId, "sessions"],
        });
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function act(verb: string) {
    if (!active) return;
    const saved = await mutate<FocusSession>(
      `/workspace/focus-sessions/${encodeURIComponent(active.id)}/${verb}`,
      "POST",
      verb === "complete" ? { outcome, reflection } : undefined,
    );
    if (saved) {
      if (["complete", "cancel", "resume"].includes(verb)) setLocalBreak(null);
      setNotice(
        verb === "complete"
          ? "Measured focus time saved. Your outcome is self-reported."
          : verb === "cancel"
            ? "Session cancelled without completed-time credit."
            : `Timer ${verb === "pause" ? "paused" : "resumed"} on the server.`,
      );
    }
    return saved;
  }
  async function beginBreak() {
    if (!active || active.expired) return;
    const paused = active.status === "PAUSED" ? active : await act("pause");
    if (!paused || paused.status !== "PAUSED") return;
    const seconds = (active.breakMinutes ?? data.preferences.breakMinutes) * 60;
    setLocalBreak({
      sessionId: active.id,
      status: "RUNNING",
      endAt: Date.now() + seconds * 1000,
      remainingSeconds: seconds,
      focusVersion: paused.editVersion,
    });
    setNotice(
      "Local break started after the server confirmed the focus timer is paused. Break time is never credited.",
    );
  }
  const validMinutes =
    Number.isInteger(draft.plannedMinutes) &&
    draft.plannedMinutes >= 5 &&
    draft.plannedMinutes <= caps.maxMinutes;
  const canStart =
    validMinutes &&
    data.usage.remainingStarts > 0 &&
    data.todaySeconds < data.dayLimitSeconds;
  const maxBar = Math.max(
    60,
    ...(summary?.byDay.map((day) => day.creditedSeconds) ?? []),
  );
  return (
    <>
      <div className="fl-plan-strip">
        <span className="badge">{caps.planName}</span>
        <span>
          {data.usage.remainingStarts} of {caps.maxStartsPerDay} starts left
          today
        </span>
        <span>Up to {caps.maxMinutes} minutes per session</span>
        <span>
          {data.localDate} · {data.timezone}
        </span>
      </div>
      {syncError && (
        <p className="fl-warning" role="alert">
          Saved state could not refresh. A running timer may continue on the
          server. Your last confirmed state is shown.
        </p>
      )}
      {error && (
        <p className="fl-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="fl-notice" role="status">
          {notice}
        </p>
      )}
      <div className="fl-grid">
        <section className="fl-timer fl-panel" aria-label="Focus timer">
          <div className="fl-timer-top">
            <span className="eyebrow">
              {active ? "ONE SESSION AT A TIME" : "SET YOUR INTENTION"}
            </span>
            <span
              className={"fl-state " + (active?.status.toLowerCase() ?? "")}
            >
              {active?.status ?? "Ready"}
            </span>
          </div>
          {active ? (
            <>
              <h2>{active.label || "Focused practice"}</h2>
              {focusContentPath(active) && (
                <Link
                  className="fl-content-link"
                  to={focusContentPath(active)!}
                >
                  Open linked learning activity <ArrowRight size={13} />
                </Link>
              )}
              <output
                className="fl-clock"
                aria-label="Elapsed active focus time"
                aria-live="off"
              >
                {focusDuration(elapsed)}
              </output>
              <p className="fl-timer-caption">
                {minutes(Math.max(0, active.plannedMinutes * 60 - elapsed))}{" "}
                remaining of your {active.plannedMinutes}-minute target
              </p>
              <progress
                className="fl-progress"
                aria-label="Progress toward session target"
                max={active.plannedMinutes * 60}
                value={Math.min(elapsed, active.plannedMinutes * 60)}
              />
              {active.expired ? (
                <p className="fl-warning">
                  This session is over 24 hours old. Cancel it before starting
                  again; expired time cannot be credited.
                </p>
              ) : (
                <>
                  <div className="fl-timer-actions">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          active.status === "RUNNING" ? "pause" : "resume",
                        )
                      }
                    >
                      {active.status === "RUNNING" ? (
                        <Pause size={16} />
                      ) : (
                        <Play size={16} />
                      )}{" "}
                      {active.status === "RUNNING"
                        ? "Pause timer"
                        : "Resume timer"}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || elapsed < 1}
                      onClick={() => void act("complete")}
                    >
                      <CheckCircle2 size={16} />
                      Finish and save
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void beginBreak()}
                    >
                      <Coffee size={15} />
                      Take a break
                    </button>
                  </div>
                  <details className="fl-reflection">
                    <summary>Session reflection</summary>
                    <Field label="Session outcome">
                      <select
                        value={outcome}
                        disabled={busy}
                        onChange={(event) =>
                          setOutcome(event.target.value as FocusOutcome)
                        }
                      >
                        {Object.entries(outcomeLabels).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Session reflection">
                      <textarea
                        rows={3}
                        maxLength={2000}
                        value={reflection}
                        disabled={busy}
                        onChange={(event) => setReflection(event.target.value)}
                        placeholder="What moved forward? What will you try next?"
                      />
                    </Field>
                    <small>
                      Saved when you finish. This is your own assessment, not
                      verified mastery.
                    </small>
                  </details>
                </>
              )}
              <button
                type="button"
                className="fl-cancel"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Cancel this session without recording completed focus time?",
                    )
                  )
                    void act("cancel");
                }}
              >
                <Square size={13} />
                Cancel session
              </button>
              {breakValid && localBreak && (
                <section className="fl-break" aria-label="Local break">
                  <div>
                    <Coffee size={18} />
                    <h3>
                      {breakSeconds
                        ? "A little breathing room"
                        : "Break finished"}
                    </h3>
                  </div>
                  <output aria-label="Local break remaining">
                    {focusDuration(breakSeconds)}
                  </output>
                  <p>
                    Device-local break · no recorded focus credit. Resume focus
                    explicitly when ready.
                  </p>
                  <div className="fl-actions">
                    {breakSeconds > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setLocalBreak(
                            localBreak.status === "RUNNING"
                              ? {
                                  ...localBreak,
                                  status: "PAUSED",
                                  remainingSeconds: breakSeconds,
                                }
                              : {
                                  ...localBreak,
                                  status: "RUNNING",
                                  endAt:
                                    Date.now() +
                                    localBreak.remainingSeconds * 1000,
                                },
                          )
                        }
                      >
                        {localBreak.status === "RUNNING"
                          ? "Pause break"
                          : "Resume break"}
                      </button>
                    )}
                    <button type="button" onClick={() => setLocalBreak(null)}>
                      End break
                    </button>
                  </div>
                </section>
              )}
              <p className="fl-small">
                Live display estimates between server syncs. The timer keeps
                running when hidden; pause explicitly before stepping away.
                Finish records measured time capped by your target and daily
                budget.
              </p>
            </>
          ) : (
            <>
              <div className="fl-ready-icon">
                <Timer size={26} />
              </div>
              <h2>A little time. A clear intention.</h2>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void start();
                }}
              >
                <fieldset disabled={busy || Boolean(pending)}>
                  <Field label="Session intention">
                    <input
                      maxLength={120}
                      value={draft.label}
                      placeholder="What will you work on?"
                      onChange={(event) =>
                        setStored({ ...draft, label: event.target.value })
                      }
                    />
                  </Field>
                  <div
                    className="fl-presets"
                    aria-label="Session duration presets"
                  >
                    {[25, 50, 90].map((value) => (
                      <button
                        type="button"
                        key={value}
                        aria-pressed={draft.plannedMinutes === value}
                        disabled={value > caps.maxMinutes}
                        title={
                          value > caps.maxMinutes
                            ? `Your plan allows up to ${caps.maxMinutes} minutes`
                            : undefined
                        }
                        onClick={() =>
                          setStored({
                            ...draft,
                            plannedMinutes: value,
                            routineId: null,
                          })
                        }
                      >
                        {value} min
                      </button>
                    ))}
                  </div>
                  <Field
                    label="Planned minutes"
                    hint={`Choose 5–${caps.maxMinutes} minutes; only actual completed active time is recorded.`}
                  >
                    <input
                      type="number"
                      min={5}
                      max={caps.maxMinutes}
                      required
                      value={draft.plannedMinutes}
                      onChange={(event) =>
                        setStored({
                          ...draft,
                          plannedMinutes: Number(event.target.value),
                          routineId: null,
                        })
                      }
                    />
                  </Field>
                  <details className="fl-link-content">
                    <summary>Link a learning activity</summary>
                    <Field label="Search learning content">
                      <input
                        type="search"
                        value={contentQuery}
                        maxLength={100}
                        onChange={(event) => {
                          setContentQuery(event.target.value);
                          setContentPage(0);
                        }}
                      />
                    </Field>
                    {catalogue.isPending ? (
                      <Loading />
                    ) : catalogue.isError ? (
                      <ErrorState
                        error={catalogue.error}
                        retry={catalogue.refetch}
                      />
                    ) : (
                      <>
                        <Field label="Linked learning activity">
                          <select
                            value={draft.contentId ?? ""}
                            onChange={(event) =>
                              setStored({
                                ...draft,
                                contentId: event.target.value || null,
                              })
                            }
                          >
                            <option value="">Independent practice</option>
                            {catalogue.data.items
                              .filter((item) => item.kind !== "LESSON")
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
                        {catalogue.data.total > catalogue.data.size && (
                          <div className="fl-actions">
                            <button
                              type="button"
                              disabled={!contentPage}
                              onClick={() => setContentPage((page) => page - 1)}
                            >
                              Previous activities
                            </button>
                            <button
                              type="button"
                              disabled={
                                (contentPage + 1) * catalogue.data.size >=
                                catalogue.data.total
                              }
                              onClick={() => setContentPage((page) => page + 1)}
                            >
                              Next activities
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </details>
                </fieldset>
                <button
                  type="submit"
                  className="primary fl-start"
                  disabled={busy || (!pending && !canStart)}
                >
                  <Play size={16} />
                  {busy
                    ? "Starting…"
                    : pending
                      ? "Retry same focus start"
                      : "Start focus session"}
                </button>
              </form>
              {pending && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void client.invalidateQueries({
                      queryKey: ["focus-loft", ownerId, "sessions"],
                    })
                  }
                >
                  Check running session
                </button>
              )}
              {!validMinutes && (
                <p className="fl-warning">
                  Your saved duration exceeds this plan or is invalid. Choose 5–
                  {caps.maxMinutes} minutes.
                </p>
              )}
              {!data.usage.remainingStarts && (
                <p className="fl-warning">
                  You have used today’s session starts. Your limits reset on the
                  next date in {data.timezone}.
                </p>
              )}
              {data.todaySeconds >= data.dayLimitSeconds && (
                <p className="fl-warning">
                  Your daily recording budget has been reached.
                </p>
              )}
            </>
          )}
        </section>
        <aside className="fl-side">
          <section className="fl-panel">
            <div className="fl-section-title">
              <h2>Your daily intention</h2>
              <Target size={18} />
            </div>
            <strong className="fl-goal-value">
              {minutes(data.todaySeconds)}{" "}
              <small>/ {data.preferences.dailyGoalMinutes} min</small>
            </strong>
            <progress
              className="fl-progress"
              aria-label="Recorded time toward daily goal"
              value={Math.min(
                data.todaySeconds,
                data.preferences.dailyGoalMinutes * 60,
              )}
              max={data.preferences.dailyGoalMinutes * 60}
            />
            <p>
              Only completed, server-recorded sessions count toward this goal.
              Running time is shown separately.
            </p>
            <FocusPreferencesForm
              ownerId={ownerId}
              value={data.preferences}
              caps={caps}
            />
          </section>
          <section className="fl-panel">
            <div className="fl-section-title">
              <h2>The last seven days</h2>
              <Clock3 size={17} />
            </div>
            {summary ? (
              <>
                <div className="fl-week-total">
                  <strong>{minutes(summary.totalCreditedSeconds)}</strong>
                  <span>{summary.completedSessions} completed sessions</span>
                </div>
                <figure
                  className="fl-chart"
                  aria-label="Recorded focus over the last seven days"
                >
                  {summary.byDay.map((day) => (
                    <div
                      key={day.date}
                      title={`${day.date}: ${minutes(day.creditedSeconds)}`}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          height: `${(day.creditedSeconds / maxBar) * 86}px`,
                        }}
                      />
                      <span className="fl-sr-only">
                        {day.date}: {minutes(day.creditedSeconds)} recorded;{" "}
                        {day.completedSessions} completed sessions
                      </span>
                      <small>{day.date.slice(5)}</small>
                      <span className="fl-sr-only">
                        {minutes(day.creditedSeconds)}
                      </span>
                    </div>
                  ))}
                  <figcaption>
                    {summary.goalDays} days at your current daily goal ·{" "}
                    {summary.timezone}
                  </figcaption>
                </figure>
              </>
            ) : summaryError ? (
              <ErrorState error={summaryError} retry={retrySummary} />
            ) : (
              <Loading />
            )}
          </section>
          <section className="fl-panel fl-proof">
            <Flag size={18} />
            <h2>Measured time, honest limits.</h2>
            <p>
              A timer cannot prove attention or code correctness. Outcomes and
              reflections are self-reported. Recorded sessions do not award
              verified coding acceptance.
            </p>
            <Link to="/planner">
              Open your study plan <ArrowRight size={13} />
            </Link>
          </section>
        </aside>
      </div>
      <FocusHistory
        ownerId={ownerId}
        data={data}
        params={params}
        onFilter={onFilter}
        query={history}
      />
      <FocusRoutines
        ownerId={ownerId}
        caps={caps}
        query={routines}
        onUse={(routine) => {
          setStored({
            label: routine.name,
            plannedMinutes: routine.plannedMinutes,
            contentId: null,
            routineId: routine.id,
          });
          setNotice(
            `Routine selected: ${routine.name}. Start explicitly when ready.`,
          );
        }}
        current={draft}
        defaultBreak={data.preferences.breakMinutes}
      />
    </>
  );
}

type HistoryQuery = {
  data?: FocusSnapshot;
  isPending: boolean;
  isFetching: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
};
type FocusNote = { outcome: FocusOutcome; reflection: string };
function validNote(value: unknown): value is FocusNote {
  return (
    !!value &&
    typeof value === "object" &&
    Object.hasOwn(outcomeLabels, (value as FocusNote).outcome) &&
    typeof (value as FocusNote).reflection === "string" &&
    (value as FocusNote).reflection.length <= 2000
  );
}
const preferenceSignature = (value: FocusPreferences) =>
  JSON.stringify([
    value.dailyGoalMinutes,
    value.defaultMinutes,
    value.breakMinutes,
  ]);
type PreferenceDraft = FocusPreferences & { baseline: string };
const preferenceDraft = (value: FocusPreferences): PreferenceDraft => ({
  ...value,
  baseline: preferenceSignature(value),
});
function FocusPreferencesForm({
  ownerId,
  value,
  caps,
}: {
  ownerId: string;
  value: FocusPreferences;
  caps: FocusCapabilities;
}) {
  const [stored, setStored] = useSessionDraft<PreferenceDraft>(
    "focus-loft-preferences",
    preferenceDraft(value),
  );
  const valid =
    stored &&
    Number.isInteger(stored.version) &&
    Number.isInteger(stored.dailyGoalMinutes) &&
    Number.isInteger(stored.defaultMinutes) &&
    Number.isInteger(stored.breakMinutes) &&
    typeof stored.baseline === "string";
  const draft = valid ? stored : preferenceDraft(value),
    dirty = preferenceSignature(draft) !== draft.baseline;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  const lock = useRef(false),
    alive = useRef(true),
    client = useQueryClient();
  useUnsaved(dirty);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!dirty && value.version > draft.version)
      setStored(preferenceDraft(value));
  }, [value, dirty, draft.version, setStored]);
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const result = await api<FocusPreferences>(
        "/workspace/focus-preferences",
        "PUT",
        {
          dailyGoalMinutes: draft.dailyGoalMinutes,
          defaultMinutes: draft.defaultMinutes,
          breakMinutes: draft.breakMinutes,
          expectedVersion: draft.version,
        },
      );
      if (!alive.current) return;
      setStored(preferenceDraft(result));
      setSaved(true);
      await client.invalidateQueries({ queryKey: ["focus-loft", ownerId] });
    } catch (failure) {
      if (alive.current)
        setError(
          errorText(failure) + " Your edited preferences are preserved.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function reload() {
    if (
      dirty &&
      !window.confirm(
        "Replace your unsaved preferences with the latest saved version?",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const result = await api<FocusPreferences>(
        "/workspace/focus-preferences",
      );
      if (alive.current) setStored(preferenceDraft(result));
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <details className="fl-settings">
      <summary>Daily goal & timer preferences</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={busy}>
          <Field label="Daily goal minutes">
            <input
              type="number"
              min={5}
              max={480}
              required
              value={draft.dailyGoalMinutes}
              onChange={(event) =>
                setStored({
                  ...draft,
                  dailyGoalMinutes: Number(event.target.value),
                })
              }
            />
          </Field>
          <Field label="Default session minutes">
            <input
              type="number"
              min={5}
              max={caps.maxMinutes}
              required
              value={draft.defaultMinutes}
              onChange={(event) =>
                setStored({
                  ...draft,
                  defaultMinutes: Number(event.target.value),
                })
              }
            />
          </Field>
          <Field label="Break minutes">
            <input
              type="number"
              min={1}
              max={30}
              required
              value={draft.breakMinutes}
              onChange={(event) =>
                setStored({
                  ...draft,
                  breakMinutes: Number(event.target.value),
                })
              }
            />
          </Field>
        </fieldset>
        <div className="fl-actions">
          <button type="submit" disabled={busy || !dirty}>
            <Save size={13} />
            {busy ? "Saving…" : "Save focus preferences"}
          </button>
          <button type="button" disabled={busy} onClick={() => void reload()}>
            Reload saved preferences
          </button>
        </div>
        {error && (
          <p className="fl-error" role="alert">
            {error}
          </p>
        )}
        {saved && (
          <p className="fl-notice" role="status">
            Focus preferences saved.
          </p>
        )}
      </form>
    </details>
  );
}

function ReflectionEditor({
  ownerId,
  session,
}: {
  ownerId: string;
  session: FocusSession;
}) {
  const [stored, setStored] = useSessionDraft<FocusNote>(
    `focus-loft-reflection:${session.id}`,
    {
      outcome: session.outcome ?? "NOT_RECORDED",
      reflection: session.reflection ?? "",
    },
  );
  const note = validNote(stored)
    ? stored
    : {
        outcome: session.outcome ?? "NOT_RECORDED",
        reflection: session.reflection ?? "",
      };
  const [version, setVersion] = useState(session.editVersion),
    [baseline, setBaseline] = useState({
      outcome: session.outcome ?? "NOT_RECORDED",
      reflection: session.reflection ?? "",
    }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const dirty =
    note.outcome !== baseline.outcome ||
    note.reflection !== baseline.reflection;
  useUnsaved(dirty);
  const client = useQueryClient(),
    alive = useRef(true),
    lock = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!dirty && session.editVersion > version) {
      const savedNote = {
        outcome: session.outcome ?? "NOT_RECORDED",
        reflection: session.reflection ?? "",
      };
      setVersion(session.editVersion);
      setBaseline(savedNote);
      setStored(savedNote);
    }
  }, [
    session.editVersion,
    session.outcome,
    session.reflection,
    dirty,
    version,
    setStored,
  ]);
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<FocusSession>(
        `/workspace/focus-sessions/${encodeURIComponent(session.id)}/reflection`,
        "PUT",
        { ...note, expectedVersion: version },
      );
      if (!alive.current) return;
      setVersion(result.editVersion);
      setBaseline({ outcome: result.outcome, reflection: result.reflection });
      setStored({ outcome: result.outcome, reflection: result.reflection });
      await client.invalidateQueries({ queryKey: ["focus-loft", ownerId] });
    } catch (failure) {
      if (alive.current)
        setError(errorText(failure) + " Your reflection draft is preserved.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function reload() {
    if (
      dirty &&
      !window.confirm(
        "Replace this unsaved reflection with the saved server version?",
      )
    )
      return;
    setBusy(true);
    try {
      const result = await api<FocusSession>(
        `/workspace/focus-sessions/${encodeURIComponent(session.id)}`,
      );
      if (!alive.current) return;
      setVersion(result.editVersion);
      setBaseline({ outcome: result.outcome, reflection: result.reflection });
      setStored({ outcome: result.outcome, reflection: result.reflection });
      setError("");
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <details className="fl-history-reflection">
      <summary>
        Edit reflection for {session.label || "Focused practice"}
      </summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={busy}>
          <Field label="Recorded session outcome">
            <select
              value={note.outcome}
              onChange={(event) =>
                setStored({
                  ...note,
                  outcome: event.target.value as FocusOutcome,
                })
              }
            >
              {Object.entries(outcomeLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reflection notes">
            <textarea
              rows={3}
              maxLength={2000}
              value={note.reflection}
              onChange={(event) =>
                setStored({ ...note, reflection: event.target.value })
              }
            />
          </Field>
        </fieldset>
        <div className="fl-actions">
          <button type="submit" disabled={busy || !dirty}>
            Save reflection
          </button>
          <button type="button" disabled={busy} onClick={() => void reload()}>
            Reload saved reflection
          </button>
        </div>
        <small>
          Editing a reflection never changes recorded time. Outcomes are
          self-reported.
        </small>
        {error && (
          <p className="fl-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </details>
  );
}

function FocusHistory({
  ownerId,
  data,
  params,
  onFilter,
  query,
}: {
  ownerId: string;
  data: FocusSnapshot;
  params: URLSearchParams;
  onFilter: (key: string, value: string) => void;
  query: HistoryQuery;
}) {
  const min = addCalendarDays(
      data.localDate,
      -(data.capabilities.historyDays - 1),
    ),
    history = query.data;
  const [exportBusy, setExportBusy] = useState(false),
    [exportError, setExportError] = useState("");
  const exportController = useRef<AbortController | null>(null),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      exportController.current?.abort();
    };
  }, []);
  async function exportCsv() {
    if (exportBusy || !data.capabilities.exportAllowed) return;
    setExportBusy(true);
    setExportError("");
    const controller = new AbortController();
    exportController.current = controller;
    const timeout = setTimeout(() => controller.abort(), 35000);
    try {
      const from = params.get("from") || min,
        to = params.get("to") || data.localDate;
      const response = await fetch(
        "/api/workspace/focus-export.csv?" + new URLSearchParams({ from, to }),
        {
          credentials: "same-origin",
          signal: controller.signal,
          headers: { Accept: "text/csv" },
        },
      );
      if (!response.ok)
        throw new Error(
          response.status === 403
            ? "CSV export requires Focus Plus or Max. Refresh your plan and try again."
            : "The server could not export this history range. Your saved records are unchanged.",
        );
      if (!response.headers.get("content-type")?.includes("text/csv"))
        throw new Error("The export response was not a CSV file.");
      const blob = await response.blob();
      if (blob.size > 8 * 1024 * 1024)
        throw new Error("Choose a smaller date range for this export.");
      if (!alive.current) return;
      const url = URL.createObjectURL(blob),
        anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "quavik-focus-history.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      if (alive.current)
        setExportError(
          errorText(
            failure,
            "The export did not finish. No saved history was changed.",
          ),
        );
    } finally {
      clearTimeout(timeout);
      if (alive.current) setExportBusy(false);
    }
  }
  return (
    <section className="fl-panel fl-history" aria-label="Focus history">
      <div className="fl-section-title">
        <div>
          <h2>Your focus journal</h2>
          <p>
            {data.capabilities.historyDays}-day plan history · private,
            server-recorded sessions
          </p>
        </div>
        {data.capabilities.exportAllowed ? (
          <button
            type="button"
            disabled={exportBusy}
            onClick={() => void exportCsv()}
          >
            <Download size={14} />
            {exportBusy ? "Preparing CSV…" : "Export focus CSV"}
          </button>
        ) : (
          <Link to="/pricing">
            <Download size={14} />
            CSV export with Plus or Max
          </Link>
        )}
      </div>
      {exportError && (
        <p className="fl-error" role="alert">
          {exportError}
        </p>
      )}
      <div className="fl-history-filters">
        <Field label="Search focus history">
          <span className="fl-search">
            <Search size={14} />
            <input
              aria-label="Search focus history"
              type="search"
              maxLength={100}
              value={params.get("q") ?? ""}
              onChange={(event) => onFilter("q", event.target.value)}
            />
          </span>
        </Field>
        <Field label="Session status">
          <select
            value={params.get("status") ?? "ALL"}
            onChange={(event) => onFilter("status", event.target.value)}
          >
            {["ALL", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"].map(
              (value) => (
                <option key={value} value={value}>
                  {value === "ALL" ? "All statuses" : value.toLowerCase()}
                </option>
              ),
            )}
          </select>
        </Field>
        <Field label="History from">
          <input
            type="date"
            min={min}
            max={data.localDate}
            value={params.get("from") || min}
            onChange={(event) => onFilter("from", event.target.value)}
          />
        </Field>
        <Field label="History to">
          <input
            type="date"
            min={min}
            max={data.localDate}
            value={params.get("to") || data.localDate}
            onChange={(event) => onFilter("to", event.target.value)}
          />
        </Field>
        <button type="button" onClick={() => onFilter("reset", "")}>
          Reset history filters
        </button>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : history?.items.length ? (
        <>
          <div className="fl-table-scroll" aria-busy={query.isFetching}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Session</th>
                  <th scope="col">Status</th>
                  <th scope="col">Target</th>
                  <th scope="col">Recorded time</th>
                  <th scope="col">Started</th>
                  <th scope="col">Reflection</th>
                </tr>
              </thead>
              <tbody>
                {history.items.map((session) => (
                  <tr key={session.id}>
                    <td>
                      <strong>{session.label || "Focused practice"}</strong>
                      <small>{session.provenance}</small>
                      {focusContentPath(session) && (
                        <Link to={focusContentPath(session)!}>
                          Open linked learning activity
                        </Link>
                      )}
                    </td>
                    <td>
                      <span
                        className={"fl-state " + session.status.toLowerCase()}
                      >
                        {session.status}
                      </span>
                    </td>
                    <td>{session.plannedMinutes} min</td>
                    <td>
                      {session.status === "COMPLETED"
                        ? focusDuration(session.creditedSeconds)
                        : "Not credited"}
                    </td>
                    <td>
                      {learningDateTime(session.startedAt, data.timezone)}
                    </td>
                    <td>
                      {outcomeLabels[session.outcome] ?? "No outcome recorded"}
                      {session.reflection && <p>{session.reflection}</p>}
                      {completed(session) && (
                        <ReflectionEditor
                          key={session.id}
                          ownerId={ownerId}
                          session={session}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <nav className="fl-pagination" aria-label="Focus history pagination">
            <button
              type="button"
              disabled={!history.page}
              onClick={() =>
                onFilter("page", String(Math.max(0, history.page - 1)))
              }
            >
              <ChevronLeft size={14} />
              Previous page
            </button>
            <span>
              {history.total} sessions · page {history.page + 1} of{" "}
              {Math.max(1, Math.ceil(history.total / history.size))}
            </span>
            <button
              type="button"
              disabled={(history.page + 1) * history.size >= history.total}
              onClick={() => onFilter("page", String(history.page + 1))}
            >
              Next page
              <ChevronRight size={14} />
            </button>
          </nav>
        </>
      ) : (
        <Empty title="No sessions in this view">
          Change your filters, or start a session when you are ready.
        </Empty>
      )}
    </section>
  );
}

type RoutineDraft = {
  id?: string;
  editVersion?: number;
  name: string;
  plannedMinutes: number;
  breakMinutes: number;
  notes: string;
};
function FocusRoutines({
  ownerId,
  caps,
  query,
  onUse,
  current,
  defaultBreak,
}: {
  ownerId: string;
  caps: FocusCapabilities;
  query: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    data?: { items: FocusRoutine[]; maxRoutines: number };
    refetch: () => unknown;
  };
  onUse: (routine: FocusRoutine) => void;
  current: FocusStartDraft;
  defaultBreak: number;
}) {
  const [stored, setStored] = useSessionDraft<RoutineDraft | null>(
      "focus-loft-routine-editor",
      null,
    ),
    [baseline, setBaseline] = useState(""),
    [editorOpen, setEditorOpen] = useState(Boolean(stored)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const draft =
    stored &&
    typeof stored.name === "string" &&
    typeof stored.notes === "string" &&
    Number.isInteger(stored.plannedMinutes) &&
    Number.isInteger(stored.breakMinutes)
      ? stored
      : null;
  const dirty = !!draft && JSON.stringify(draft) !== baseline;
  useUnsaved(dirty);
  const client = useQueryClient(),
    lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  function open(value: RoutineDraft) {
    if (dirty && !window.confirm("Replace the unsaved routine draft?")) return;
    setStored(value);
    setBaseline(JSON.stringify(value));
    setEditorOpen(true);
    setError("");
  }
  async function save() {
    if (!draft || !caps.routinesAllowed || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<FocusRoutine>(
        "/workspace/focus-routines" +
          (draft.id ? `/${encodeURIComponent(draft.id)}` : ""),
        draft.id ? "PUT" : "POST",
        {
          name: draft.name,
          plannedMinutes: draft.plannedMinutes,
          breakMinutes: draft.breakMinutes,
          notes: draft.notes,
          ...(draft.id ? { expectedVersion: draft.editVersion } : {}),
        },
      );
      if (!alive.current) return;
      setStored(result);
      setBaseline(JSON.stringify(result));
      await client.invalidateQueries({
        queryKey: ["focus-loft", ownerId, "routines"],
      });
    } catch (failure) {
      if (alive.current) {
        setError(
          errorText(failure) +
            " Review the saved routine list before repeating an unconfirmed creation.",
        );
        await query.refetch();
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function remove(routine: FocusRoutine) {
    if (
      lock.current ||
      !window.confirm(
        `Delete the saved routine “${routine.name}”? Recorded sessions are retained.`,
      )
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await api(
        `/workspace/focus-routines/${encodeURIComponent(routine.id)}?expectedVersion=${routine.editVersion}`,
        "DELETE",
      );
      if (!alive.current) return;
      if (draft?.id === routine.id) {
        setStored(null);
        setBaseline("");
      }
      await client.invalidateQueries({
        queryKey: ["focus-loft", ownerId, "routines"],
      });
    } catch (failure) {
      if (alive.current) setError(errorText(failure));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const full = (query.data?.items.length ?? 0) >= caps.maxRoutines;
  return (
    <section className="fl-panel fl-routines">
      <div className="fl-section-title">
        <div>
          <h2>Saved routines</h2>
          <p>
            Reusable intentions and timer settings. Starting remains an explicit
            action.
          </p>
        </div>
        {caps.routinesAllowed ? (
          <button
            type="button"
            disabled={busy || full}
            onClick={() =>
              open({
                name: current.label,
                plannedMinutes: Math.min(
                  caps.maxMinutes,
                  Math.max(5, current.plannedMinutes),
                ),
                breakMinutes: defaultBreak,
                notes: "",
              })
            }
          >
            <Plus size={14} />
            New routine
          </button>
        ) : (
          <span className="badge">Focus Max</span>
        )}
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : query.data?.items.length ? (
        <div className="fl-routine-grid">
          {query.data.items.map((routine) => (
            <article key={routine.id}>
              <h3>{routine.name}</h3>
              <span>
                {routine.plannedMinutes} min focus · {routine.breakMinutes} min
                break
              </span>
              {routine.notes && <p>{routine.notes}</p>}
              <div className="fl-actions">
                <button
                  type="button"
                  disabled={!caps.routinesAllowed || busy}
                  onClick={() => onUse(routine)}
                >
                  Use routine
                </button>
                {caps.routinesAllowed && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Edit routine ${routine.name}`}
                      onClick={() => open(routine)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Delete routine ${routine.name}`}
                      onClick={() => void remove(routine)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty title="A repeatable rhythm">
          {caps.routinesAllowed
            ? "Save your first focus routine."
            : "Saved routines are available with Focus Max."}
        </Empty>
      )}
      {full && caps.routinesAllowed && (
        <p className="fl-small">
          Your plan supports up to {caps.maxRoutines} saved routines. Edit or
          remove one before adding another.
        </p>
      )}
      {!caps.routinesAllowed && (
        <p className="fl-small">
          Previously saved routines stay readable.{" "}
          <Link to="/pricing">Explore Focus Max</Link> to create or use
          routines.
        </p>
      )}
      {caps.routinesAllowed && draft && !editorOpen && (
        <button type="button" onClick={() => setEditorOpen(true)}>
          Resume routine draft
        </button>
      )}
      {caps.routinesAllowed && draft && editorOpen && (
        <form
          className="fl-routine-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <h3>{draft.id ? "Edit routine" : "New routine"}</h3>
          <fieldset disabled={busy}>
            <Field label="Routine name">
              <input
                required
                maxLength={80}
                value={draft.name}
                onChange={(event) =>
                  setStored({ ...draft, name: event.target.value })
                }
              />
            </Field>
            <div className="fl-fields-two">
              <Field label="Routine focus minutes">
                <input
                  type="number"
                  min={5}
                  max={caps.maxMinutes}
                  required
                  value={draft.plannedMinutes}
                  onChange={(event) =>
                    setStored({
                      ...draft,
                      plannedMinutes: Number(event.target.value),
                    })
                  }
                />
              </Field>
              <Field label="Routine break minutes">
                <input
                  type="number"
                  min={1}
                  max={30}
                  required
                  value={draft.breakMinutes}
                  onChange={(event) =>
                    setStored({
                      ...draft,
                      breakMinutes: Number(event.target.value),
                    })
                  }
                />
              </Field>
            </div>
            <Field label="Routine notes">
              <textarea
                rows={3}
                maxLength={1000}
                value={draft.notes}
                onChange={(event) =>
                  setStored({ ...draft, notes: event.target.value })
                }
              />
            </Field>
          </fieldset>
          <div className="fl-actions">
            <button
              type="submit"
              disabled={busy || !draft.name.trim() || (!draft.id && full)}
            >
              <Save size={14} />
              {busy ? "Saving routine…" : "Save routine"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditorOpen(false);
              }}
            >
              Close routine editor
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="fl-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
