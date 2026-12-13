import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  CalendarDays,
  Code2,
  Database,
  FlaskConical,
  Layers3,
  Pin,
  Plus,
  X,
} from "lucide-react";
import { api } from "./api";
import type { Content, Page, Row } from "./types";
import { localToday } from "./time";
import { Badge, FormError, useAction, useSession } from "./ui";

const subjects = [
  { id: "DSA", title: "DSA practice", path: "/dsa", Icon: Code2 },
  { id: "SQL", title: "SQL practice", path: "/sql", Icon: Database },
  { id: "DESIGN", title: "Low-level design", path: "/design", Icon: Layers3 },
  { id: "INCIDENT", title: "Incident Labs", path: "/labs", Icon: FlaskConical },
];
interface PinsSnapshot {
  subjects: string[];
}

/** Render only saved, available subjects; the picker retains their server order. */
export function PinnedSubjects({
  dashboardReady = true,
}: { dashboardReady?: boolean } = {}) {
  const { user } = useSession();
  const owner = user?.id ?? "visitor";
  const queryKey = ["workspace-pins", owner];
  const query = useQuery({
    queryKey,
    enabled: Boolean(user),
    staleTime: 0,
    refetchOnMount: "always",
    queryFn: async () => {
      const saved = await api<PinsSnapshot>("/workspace/pins");
      if (
        !Array.isArray(saved.subjects) ||
        saved.subjects.some((id) => typeof id !== "string")
      ) {
        throw new Error("Saved subjects could not be read. Please retry.");
      }
      return saved;
    },
  });
  const client = useQueryClient();
  const action = useAction();
  const updating = useRef(false);
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const open = openedFor === owner;
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const hintId = useId();
  const pins = user ? (query.data?.subjects ?? []) : [];
  const ordered = pins.flatMap((id) =>
    subjects.filter((subject) => subject.id === id),
  );
  const canEdit =
    Boolean(user) &&
    dashboardReady &&
    query.isSuccess &&
    !query.isFetching &&
    !action.busy;

  useEffect(() => {
    if (!open || !dialog.current) return;
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    close.current?.focus({ preventScroll: true });
    return () => {
      element.close();
      document.body.style.overflow = previousOverflow;
      if (opener.current?.isConnected)
        opener.current.focus({ preventScroll: true });
    };
  }, [open]);

  async function toggle(id: string) {
    if (!canEdit || updating.current) return;
    updating.current = true;
    try {
      const saved = await action.run<PinsSnapshot>(
        "/workspace/pins",
        "PUT",
        {
          subjects: pins.includes(id)
            ? pins.filter((item) => item !== id)
            : [...pins, id],
        },
        "Subject preferences saved",
      );
      // Only a real server response updates the cache, always under its captured owner.
      if (saved && Array.isArray(saved.subjects))
        client.setQueryData(queryKey, saved);
    } finally {
      updating.current = false;
    }
  }

  return (
    <section className="dashboard-pins" aria-label="Pinned subjects">
      <div className="discovery-heading">
        <h2>Pin your subjects</h2>
        <span>
          {user ? "Saved to your account" : "Sign in to keep your favourites"}
        </span>
      </div>
      {user && query.isPending && (
        <p className="muted" role="status">
          Loading your saved subjects…
        </p>
      )}
      {user && query.isError && (
        <div className="subject-pins-error">
          <p role="alert">
            {query.error instanceof Error
              ? query.error.message
              : "Your saved subjects could not load."}
          </p>
          <button type="button" onClick={() => void query.refetch()}>
            Retry saved subjects
          </button>
        </div>
      )}
      <div className="pinned-subjects">
        {ordered.map(({ id, title, path, Icon }) => (
          <article key={id} className="is-pinned" data-subject-id={id}>
            <Link to={path}>
              <span className="subject-icon">
                <Icon size={23} />
              </span>
              <strong>{title}</strong>
              <ArrowRight size={15} />
            </Link>
            <button
              type="button"
              aria-label={"Unpin " + title}
              aria-pressed="true"
              disabled={!canEdit}
              onClick={() => void toggle(id)}
            >
              <Pin size={14} />
            </button>
          </article>
        ))}
        <button
          ref={opener}
          type="button"
          className="add-subject-tile"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            action.clear();
            setOpenedFor(owner);
          }}
        >
          <Plus size={23} />
          <strong>Add subjects</strong>
        </button>
      </div>
      {!open && <FormError message={action.error} />}
      <dialog
        ref={dialog}
        className="dashboard-subject-dialog"
        aria-labelledby={titleId}
        aria-describedby={hintId}
        onCancel={(event) => {
          event.preventDefault();
          setOpenedFor(null);
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
          )
            setOpenedFor(null);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = [
            ...event.currentTarget.querySelectorAll<HTMLElement>(
              'a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])',
            ),
          ].filter(
            (element) =>
              element.getClientRects().length &&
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
        <div className="subject-picker-heading">
          <h2 id={titleId}>Choose your subjects</h2>
          <button
            ref={close}
            type="button"
            className="icon-button"
            aria-label="Close subject picker"
            onClick={() => setOpenedFor(null)}
          >
            <X size={18} />
          </button>
        </div>
        <p id={hintId} className="muted">
          {user
            ? "Pin subjects for a shortcut on your dashboard. Changes save to your account."
            : "Explore any subject below. Sign in to save pinned subjects to your account."}
        </p>
        {user && query.isPending && (
          <p role="status">Loading saved subjects before editing…</p>
        )}
        {user && query.isError && (
          <p role="alert">
            Saved subjects are unavailable. Close this picker and retry before
            changing pins.
          </p>
        )}
        <div className="subject-picker-options">
          {subjects.map(({ id, title, path, Icon }) => (
            <div
              className={
                "subject-picker-option " +
                (pins.includes(id) ? "is-pinned" : "")
              }
              key={id}
            >
              <Link to={path} onClick={() => setOpenedFor(null)}>
                <Icon size={20} />
                <strong>{title}</strong>
                <ArrowRight size={14} />
              </Link>
              {user && (
                <button
                  type="button"
                  aria-label={(pins.includes(id) ? "Unpin " : "Pin ") + title}
                  aria-pressed={pins.includes(id)}
                  disabled={!canEdit}
                  onClick={() => void toggle(id)}
                >
                  <Pin size={14} />
                  {pins.includes(id) ? "Unpin" : "Pin"}
                </button>
              )}
            </div>
          ))}
        </div>
        <FormError message={action.error} />
        {!user && (
          <Link
            className="button primary"
            to="/login"
            onClick={() => setOpenedFor(null)}
          >
            Sign in to pin subjects <ArrowRight size={15} />
          </Link>
        )}
        <div className="subject-picker-footer">
          <button type="button" onClick={() => setOpenedFor(null)}>
            Done
          </button>
        </div>
      </dialog>
    </section>
  );
}

export function DashboardPins({ data }: { data: Row }) {
  return <PinnedSubjects dashboardReady={Array.isArray(data.pinnedSubjects)} />;
}

export function DailyPractice() {
  const { user } = useSession();
  const catalogue = useQuery({
    queryKey: ["daily-practice-catalogue", user?.id],
    queryFn: () => api<Page<Content>>("/catalogue?kind=DSA&size=100"),
  });
  const day = localToday(user?.timezone ?? "UTC");
  const pool =
    catalogue.data?.items
      .filter((item) => item.access === "FREE")
      .sort((a, b) => a.id.localeCompare(b.id)) ?? [];
  const hash = [...day].reduce(
    (value, char) => (value * 31 + char.charCodeAt(0)) >>> 0,
    0,
  );
  const daily = pool.length ? pool[hash % pool.length] : undefined;
  return (
    <article className="daily-practice panel">
      <div className="eyebrow">
        <Code2 size={14} /> DAILY PRACTICE
      </div>
      <div className="daily-topline">
        <Badge>{day}</Badge>
        <span>Java · free practice</span>
      </div>
      {catalogue.isError ? (
        <p role="alert">
          Today's exercise could not load. Browse DSA to retry.
        </p>
      ) : daily ? (
        <>
          <h2>{daily.title}</h2>
          <p>{daily.summary}</p>
          <Link className="button primary" to={"/content/" + daily.id}>
            Open today's exercise <ArrowRight size={16} />
          </Link>
        </>
      ) : (
        <p className="muted">Loading the published exercise catalogue…</p>
      )}
      <small>
        A deterministic suggestion for your profile date, not a contest or a
        verified result.
      </small>
    </article>
  );
}

export function DailyPlanCard({ data }: { data: Row }) {
  const { user } = useSession();
  return (
    <article className="daily-plan-card panel">
      <div className="eyebrow">
        <CalendarDays size={14} /> PLAN YOUR NEXT SESSION
      </div>
      <h2>Know what today needs.</h2>
      <p>
        Your available time, retained tasks and flexible study plan in one
        place.
      </p>
      {user && (
        <div className="focus-total">
          <strong>{Math.floor((data.focusSecondsToday ?? 0) / 60)} min</strong>
          <span>Recorded focus today · {user.timezone}</span>
        </div>
      )}
      <div className="form-actions">
        <Link className="button primary" to="/planner">
          Open your plan <ArrowRight size={15} />
        </Link>
        <Link className="button" to="/focus">
          Start a focus session
        </Link>
      </div>
    </article>
  );
}

/** Backward-compatible composition while callers adopt the individual sections. */
export function DashboardDiscovery({ data }: { data: Row }) {
  return (
    <section className="dashboard-discovery">
      <DashboardPins data={data} />
      <div className="discovery-two-up">
        <DailyPractice />
        <DailyPlanCard data={data} />
      </div>
    </section>
  );
}
