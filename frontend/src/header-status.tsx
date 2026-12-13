import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { ArrowUpRight, Flame, RefreshCw, Sparkles, X } from "lucide-react";
import { api } from "./api";
import { useSession } from "./ui";
import { CoinOverview } from "./coin-overview";
import "./header-status.css";

export interface HeaderSummary {
  coinBalance: number;
  coinName: "Quavik Coins";
  streak: {
    currentStreak: number;
    longestStreak: number;
    activeToday: boolean;
    today: string;
    timezone: string;
    rules: string[];
  };
  plan: { label: string; productIds: string[] };
  rewards: {
    ruleId: string;
    coinsPerActiveDay: number;
    dateBasis: "UTC";
    requiresSync: boolean;
    description: string;
  };
}
const automaticSyncAt = new Map<string, number>();
const refreshWindow = 60000;
async function fetchSummary(): Promise<HeaderSummary> {
  const value = await api<HeaderSummary>("/header/mine");
  if (
    !value ||
    !Number.isSafeInteger(value.coinBalance) ||
    value.coinBalance < 0 ||
    !value.streak ||
    !Number.isSafeInteger(value.streak.currentStreak) ||
    value.streak.currentStreak < 0 ||
    !Number.isSafeInteger(value.streak.longestStreak) ||
    value.streak.longestStreak < 0 ||
    typeof value.streak.activeToday !== "boolean" ||
    typeof value.streak.timezone !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.streak.today) ||
    !Array.isArray(value.streak.rules) ||
    value.streak.rules.some((rule) => typeof rule !== "string") ||
    !value.plan ||
    typeof value.plan.label !== "string" ||
    !Array.isArray(value.plan.productIds) ||
    value.plan.productIds.some((id) => typeof id !== "string")
  )
    throw new Error("Learning status is unavailable. Please retry.");
  return value;
}
function shortCount(value: number) {
  return value < 10000
    ? value.toLocaleString("en-US")
    : new Intl.NumberFormat("en-US", {
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(value);
}
function CoinMark() {
  return (
    <svg
      className="hs-coin-mark"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4L12 2.8Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M15.4 8.6a4.6 4.6 0 1 0 .1 6.7M12 12l4.5 4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function HeaderStatus({
  planId,
}: { planId?: "free" | "quavik-plus" | "quavik-max" } = {}) {
  const { user } = useSession();
  return user ? (
    <OwnerHeaderStatus key={user.id} ownerId={user.id} planId={planId} />
  ) : null;
}
function OwnerHeaderStatus({
  ownerId,
  planId,
}: {
  ownerId: string;
  planId?: "free" | "quavik-plus" | "quavik-max";
}) {
  const client = useQueryClient();
  const location = useLocation();
  const queryKey = ["header-status", ownerId];
  const query = useQuery({
    queryKey,
    queryFn: fetchSummary,
    // The controller coalesces navigation, invalidation and activity notifications.
    enabled: false,
    retry: false,
  });
  const [syncError, setSyncError] = useState(false);
  const requestRefresh = useRef<
    (options?: { immediate?: boolean; readOnly?: boolean }) => void
  >(() => {});
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({
    left: 12,
    top: 64,
    width: 288,
    maxHeight: 450,
  });
  const wrapper = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLElement>(null),
    closeButton = useRef<HTMLButtonElement>(null);
  const panelId = useId(),
    titleId = useId();
  const previousPath = useRef(location.pathname);
  const context = `${location.pathname}${location.search}${location.hash}`;
  useEffect(() => {
    setOpen(false);
  }, [context]);
  useEffect(() => {
    let alive = true,
      busy = false,
      queued = false,
      pendingFinancialRead = false;
    let delayed: ReturnType<typeof setTimeout> | undefined;
    const key = ["header-status", ownerId];
    function schedule() {
      if (delayed || !alive) return;
      const delay = Math.max(
        1,
        refreshWindow -
          (Date.now() - (automaticSyncAt.get(ownerId) ?? -Infinity)),
      );
      delayed = setTimeout(() => {
        delayed = undefined;
        void refresh();
      }, delay);
    }
    async function refresh(
      options: {
        immediate?: boolean;
        readOnly?: boolean;
        committedChange?: boolean;
      } = {},
    ) {
      if (!alive || document.hidden) return;
      if (busy) {
        if (!options.readOnly) queued = true;
        if (options.committedChange) pendingFinancialRead = true;
        return;
      }
      const now = Date.now(),
        last = automaticSyncAt.get(ownerId);
      const canSync =
        !options.readOnly &&
        (last === undefined || now - last >= refreshWindow);
      if (!options.readOnly && !canSync) schedule();
      const cached = client.getQueryState<HeaderSummary>(key);
      if (
        !canSync &&
        !options.immediate &&
        cached?.data &&
        now - cached.dataUpdatedAt < refreshWindow
      )
        return;
      busy = true;
      if (canSync) {
        clearTimeout(delayed);
        delayed = undefined;
        automaticSyncAt.set(ownerId, now);
        if (automaticSyncAt.size > 100)
          for (const [id, timestamp] of automaticSyncAt)
            if (now - timestamp > 600000) automaticSyncAt.delete(id);
        try {
          // A bounded POST awards only server-eligible dates; GET never grants coins.
          await api("/rewards/sync", "POST", {});
          if (alive) setSyncError(false);
        } catch {
          if (alive) setSyncError(true);
        }
      }
      try {
        if (alive)
          await client.fetchQuery({
            queryKey: key,
            queryFn: fetchSummary,
            staleTime: 0,
            retry: false,
          });
      } catch {
        /* Query state supplies the visible unavailable state. */
      } finally {
        busy = false;
        if (pendingFinancialRead && alive) {
          pendingFinancialRead = false;
          void refresh({ readOnly: true, immediate: true });
        }
        if (queued && alive) {
          queued = false;
          schedule();
        }
      }
    }
    requestRefresh.current = (options) => {
      void refresh(options);
    };
    const focus = () => {
      void refresh();
    };
    const activity = (event: Event) => {
      const path = (event as CustomEvent<{ path?: string }>).detail?.path;
      const financialChange =
        path?.startsWith("/goodies/") || path?.startsWith("/billing/");
      // Wallet sync may refresh the read model, but must never cause a POST loop.
      void refresh(
        path?.startsWith("/rewards/") || financialChange
          ? {
              readOnly: true,
              immediate: true,
              committedChange: Boolean(financialChange),
            }
          : {},
      );
    };
    const interval = setInterval(() => {
      if (!delayed) void refresh({ readOnly: true });
    }, refreshWindow);
    window.addEventListener("focus", focus);
    window.addEventListener("quavik:learning-activity", activity);
    void refresh({ immediate: true });
    return () => {
      alive = false;
      clearTimeout(delayed);
      clearInterval(interval);
      requestRefresh.current = () => {};
      window.removeEventListener("focus", focus);
      window.removeEventListener("quavik:learning-activity", activity);
    };
  }, [client, ownerId]);
  useEffect(() => {
    if (previousPath.current === location.pathname) return;
    previousPath.current = location.pathname;
    requestRefresh.current();
  }, [location.pathname]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const bounds = trigger.current?.getBoundingClientRect();
      if (!bounds) return;
      const width = Math.min(300, window.innerWidth - 24),
        top = Math.max(12, bounds.bottom + 8);
      setPosition({
        left: Math.max(
          12,
          Math.min(window.innerWidth - width - 12, bounds.right - width),
        ),
        top,
        width,
        maxHeight: Math.max(120, window.innerHeight - top - 12),
      });
    };
    place();
    closeButton.current?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !wrapper.current?.contains(event.target) &&
        !panel.current?.contains(event.target)
      )
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const unavailable = Boolean(query.error),
    data = unavailable ? undefined : query.data;
  const balance = data ? shortCount(data.coinBalance) : "—",
    days = data ? shortCount(data.streak.currentStreak) : "—";
  const stateLabel = unavailable ? "unavailable" : "loading";
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  const statusPanel = open && (
    <section
      ref={panel}
      id={panelId}
      className="quavik-streak-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      style={position}
    >
      <header>
        <h2 id={titleId}>Your practice streak</h2>
        <button
          ref={closeButton}
          type="button"
          className="hs-close"
          onClick={close}
          aria-label="Close streak details"
        >
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </header>
      {data ? (
        <>
          <dl className="hs-streak-metrics">
            <div>
              <dt>Current streak</dt>
              <dd>
                {data.streak.currentStreak.toLocaleString()}{" "}
                <small>
                  {data.streak.currentStreak === 1 ? "day" : "days"}
                </small>
              </dd>
            </div>
            <div>
              <dt>Longest streak</dt>
              <dd>
                {data.streak.longestStreak.toLocaleString()}{" "}
                <small>
                  {data.streak.longestStreak === 1 ? "day" : "days"}
                </small>
              </dd>
            </div>
          </dl>
          <p className="hs-today">
            {data.streak.activeToday
              ? "Activity recorded today."
              : "No qualifying activity recorded today."}
          </p>
          <p className="hs-calendar">
            <time dateTime={data.streak.today}>{data.streak.today}</time> ·{" "}
            {data.streak.timezone}
          </p>
          <h3>How this is counted</h3>
          <ul>
            {data.streak.rules.map((rule, index) => (
              <li key={index}>{rule}</li>
            ))}
          </ul>
          <p className="hs-dates-note">
            Streak dates use your profile timezone. Coin rewards use UTC
            activity dates. Coins are learning points with no cash value.
          </p>
          {syncError && (
            <p className="hs-sync-notice" role="status">
              Coin sync could not complete. The displayed balance is saved data.
              Sync retries when you return or record activity, at most once per
              minute. Open rewards to sync manually.
            </p>
          )}
        </>
      ) : (
        <div className="hs-unavailable" role="status">
          <p>
            {unavailable
              ? "Your learning status could not load. Your activity has not been replaced with zero."
              : "Loading your saved activity…"}
          </p>
          {unavailable && (
            <button
              type="button"
              disabled={query.isFetching}
              onClick={() => requestRefresh.current({ immediate: true })}
            >
              <RefreshCw size={13} aria-hidden="true" /> Retry learning status
            </button>
          )}
        </div>
      )}
      <footer>
        <Link to="/profile" onClick={() => setOpen(false)}>
          View profile
        </Link>
        <Link to="/planner" onClick={() => setOpen(false)}>
          Open planner
        </Link>
      </footer>
    </section>
  );
  return (
    <div
      className="quavik-header-status"
      ref={wrapper}
      aria-label="Your learning status"
      aria-busy={query.isFetching || undefined}
    >
      <CoinOverview
        ownerId={ownerId}
        closeSignal={open}
        onOpen={() => setOpen(false)}
        title={
          data
            ? `${data.coinBalance.toLocaleString()} Quavik Coins · Learning points; no cash value`
            : `Quavik Coins ${stateLabel} · Open coin overview`
        }
        label={`Quavik coins: ${data ? data.coinBalance : stateLabel}`}
      >
        <CoinMark />
        <span>{balance}</span>
      </CoinOverview>
      <button
        ref={trigger}
        type="button"
        className="hs-indicator hs-streak"
        aria-label={`Current streak: ${data ? `${data.streak.currentStreak} ${data.streak.currentStreak === 1 ? "day" : "days"}` : stateLabel}`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
        title="Practice streak details"
      >
        <Flame size={17} strokeWidth={1.5} aria-hidden="true" />
        <span>{days}</span>
      </button>
      {(unavailable || syncError) && (
        <button
          type="button"
          className="hs-retry"
          aria-label="Retry learning status"
          title={
            syncError
              ? "Coin sync could not complete. Retry learning status or open rewards."
              : "Learning status unavailable. Retry"
          }
          disabled={query.isFetching}
          onClick={() => requestRefresh.current({ immediate: true })}
        >
          <RefreshCw size={12} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
      <Link
        to="/pricing"
        className="lr-pack-link hs-plan-link"
        title={
          planId === "quavik-max"
            ? "Quavik Max"
            : (data?.plan?.label ?? "Explore learning plans")
        }
      >
        <Sparkles
          className="hs-plan-symbol"
          size={14}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        {planId === "quavik-max"
          ? "Your plan"
          : data?.plan && Array.isArray(data.plan.productIds)
            ? data.plan.productIds.length
              ? "Access"
              : "Upgrade"
            : "Plans"}
        <ArrowUpRight size={12} strokeWidth={1.5} aria-hidden="true" />
      </Link>
      {statusPanel && createPortal(statusPanel, document.body)}
    </div>
  );
}
