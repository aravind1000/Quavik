import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowRight,
  Coins,
  Crown,
  Gift,
  RefreshCw,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { api } from "./api";
import type { GamificationMe, Leaderboard } from "./gamification-types";
import "./coin-overview.css";

type Overview = Pick<
  GamificationMe,
  | "totalCoins"
  | "availableCoins"
  | "monthlyCoins"
  | "studyDays"
  | "monthlyStudyDays"
  | "globalRank"
  | "friendsRank"
  | "preferences"
  | "friendCount"
  | "pendingChallenges"
>;
type Board = Pick<
  Leaderboard,
  "top" | "own" | "total" | "periodStart" | "periodEnd"
>;

export function CoinOverview({
  ownerId,
  label,
  title,
  children,
  closeSignal,
  onOpen,
}: {
  ownerId: string;
  label: string;
  title: string;
  children: ReactNode;
  closeSignal: boolean;
  onOpen: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLElement>(null),
    closer = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState({
    left: 12,
    top: 64,
    width: 420,
    maxHeight: 700,
  });
  const location = useLocation(),
    id = useId();
  const overview = useQuery({
    queryKey: ["coin-overview", ownerId],
    queryFn: () => api<Overview>("/gamification/me"),
    enabled: open,
    staleTime: 15000,
    retry: false,
  });
  const board = useQuery({
    queryKey: ["coin-leaders", ownerId],
    queryFn: () =>
      api<Board>(
        "/gamification/leaderboard?period=MONTH&scope=GLOBAL&page=0&size=5",
      ),
    enabled: open,
    staleTime: 15000,
    retry: false,
  });
  useEffect(() => setOpen(false), [location.pathname, location.search]);
  useEffect(() => {
    if (closeSignal) setOpen(false);
  }, [closeSignal]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const bounds = trigger.current!.getBoundingClientRect();
      const width = Math.min(420, window.innerWidth - 24),
        top = Math.max(12, bounds.bottom + 8);
      setPosition({
        left: Math.max(
          12,
          Math.min(window.innerWidth - width - 12, bounds.right - width + 12),
        ),
        top,
        width,
        maxHeight: Math.max(120, window.innerHeight - top - 12),
      });
    };
    place();
    closer.current?.focus();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }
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
  const data = overview.data;
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="hs-indicator hs-coins"
        aria-label={label}
        title={title}
        aria-describedby={`${id}-help`}
        aria-controls={`${id}-panel`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen();
          setOpen(!open);
        }}
      >
        {children}
      </button>
      <span id={`${id}-help`} className="hs-sr-only">
        Learning points; no cash value.
      </span>
      {open &&
        createPortal(
          <section
            ref={panel}
            id={`${id}-panel`}
            className="quavik-coin-panel"
            role="dialog"
            aria-modal="false"
            aria-labelledby={`${id}-title`}
            style={position}
          >
            <header>
              <h2 id={`${id}-title`}>Your Quavik Coins</h2>
              <button
                ref={closer}
                type="button"
                className="qco-close"
                aria-label="Close coin overview"
                onClick={close}
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </header>
            {overview.isPending ? (
              <p className="qco-state" role="status">
                Loading your saved coins…
              </p>
            ) : overview.isError ? (
              <div className="qco-state" role="alert">
                <p>Coin overview could not load.</p>
                <button type="button" onClick={() => void overview.refetch()}>
                  <RefreshCw size={13} />
                  Retry coin overview
                </button>
              </div>
            ) : (
              data && (
                <>
                  <div className="qco-total">
                    <span className="qco-coin-illustration" aria-hidden="true">
                      <Coins size={37} strokeWidth={1.5} />
                    </span>
                    <div>
                      <span>Available coins</span>
                      <strong>
                        {typeof data.availableCoins === "number"
                          ? data.availableCoins.toLocaleString("en-US")
                          : "—"}
                        <Coins size={15} strokeWidth={1.5} />
                      </strong>
                    </div>
                  </div>
                  <dl className="qco-metrics">
                    <div>
                      <dt>Earned this month</dt>
                      <dd>{data.monthlyCoins.toLocaleString("en-US")}</dd>
                    </div>
                    <div>
                      <dt>Global rank</dt>
                      <dd>
                        {data.globalRank
                          ? `#${data.globalRank.toLocaleString("en-US")}`
                          : "Unranked"}
                      </dd>
                    </div>
                    <div>
                      <dt>Friends rank</dt>
                      <dd>
                        {data.friendsRank
                          ? `#${data.friendsRank.toLocaleString("en-US")}`
                          : "Unranked"}
                      </dd>
                    </div>
                  </dl>
                  <Link className="qco-friends" to="/goodies" onClick={close}>
                    <Gift size={16} strokeWidth={1.5} />
                    <span>
                      Explore Quavik Goodies
                      <small>
                        Use your available coins on published rewards
                      </small>
                    </span>
                    <ArrowRight size={14} />
                  </Link>
                  <div className="qco-section-title">
                    <h3>Study awards</h3>
                    <Link to="/rewards" onClick={close}>
                      Earning history
                      <ArrowRight size={12} />
                    </Link>
                  </div>
                  <div className="qco-breakdown">
                    <div>
                      <Coins size={16} />
                      <span>
                        <strong>
                          {data.studyDays}{" "}
                          {data.studyDays === 1 ? "date" : "dates"}
                        </strong>
                        <small>All rewarded study days</small>
                      </span>
                    </div>
                    <div>
                      <Trophy size={16} />
                      <span>
                        <strong>
                          {data.monthlyStudyDays}{" "}
                          {data.monthlyStudyDays === 1 ? "date" : "dates"}
                        </strong>
                        <small>This UTC month</small>
                      </span>
                    </div>
                  </div>
                  <div className="qco-section-title">
                    <h3>This month’s leaderboard</h3>
                    <Link to="/gamification" onClick={close}>
                      View all
                      <ArrowRight size={12} />
                    </Link>
                  </div>
                  {board.isPending ? (
                    <p className="qco-state" role="status">
                      Loading rankings…
                    </p>
                  ) : board.isError ? (
                    <div className="qco-state">
                      <p>Rankings are temporarily unavailable.</p>
                      <button
                        type="button"
                        onClick={() => void board.refetch()}
                      >
                        Retry rankings
                      </button>
                    </div>
                  ) : board.data?.top.length ? (
                    <ol
                      className="qco-podium"
                      aria-label="Top learners this month"
                    >
                      {board.data.top.slice(0, 3).map((entry, index) => (
                        <li
                          key={entry.publicId}
                          className={`qco-place qco-place-${index} qco-rank-${entry.rank}`}
                        >
                          <span className="qco-alias-avatar" aria-hidden="true">
                            {entry.alias.slice(0, 2).toUpperCase()}
                          </span>
                          <strong>{entry.alias}</strong>
                          <small>{entry.score} coins</small>
                          <div
                            style={{
                              height:
                                entry.rank === 1
                                  ? 75
                                  : entry.rank === 2
                                    ? 52
                                    : 42,
                            }}
                          >
                            <Crown size={14} strokeWidth={1.5} />
                            <span>#{entry.rank}</span>
                          </div>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <div className="qco-empty">
                      <Trophy size={23} strokeWidth={1.5} />
                      <p>No learners have joined this month’s board yet.</p>
                    </div>
                  )}
                  <div className="qco-own">
                    <span>
                      {data.preferences.optedIn
                        ? data.preferences.alias
                        : "Your ranking is private"}
                    </span>
                    <strong>{data.monthlyCoins} coins</strong>
                    <small>
                      {data.preferences.optedIn
                        ? "Equal scores share a rank. This is a study consistency board."
                        : "Choose a public alias and opt in to appear on the leaderboard."}
                    </small>
                  </div>
                  <Link
                    className="qco-friends"
                    to="/gamification?tab=challenges"
                    onClick={close}
                  >
                    <Users size={16} strokeWidth={1.5} />
                    <span>
                      Challenge a friend
                      <small>
                        {data.pendingChallenges
                          ? `${data.pendingChallenges} pending challenges`
                          : "A little friendly accountability"}
                      </small>
                    </span>
                    <ArrowRight size={14} />
                  </Link>
                </>
              )
            )}
            <footer>
              <p>
                5 coins per eligible UTC study date. Rankings use lifetime
                earnings; spending on Goodies does not lower your rank.
              </p>
              <Link to="/gamification" onClick={close}>
                Leaderboard & rules
                <ArrowRight size={13} />
              </Link>
              <Link to="/rewards" onClick={close}>
                View rewards
                <ArrowRight size={13} />
              </Link>
            </footer>
          </section>,
          document.body,
        )}
    </>
  );
}
