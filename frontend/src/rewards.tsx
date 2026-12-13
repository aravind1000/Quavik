import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Coins, RefreshCw } from "lucide-react";
import { api } from "./api";
import {
  Empty,
  ErrorState,
  Loading,
  PageTitle,
  RequireUser,
  useSession,
} from "./ui";
import "./rewards.css";

type RewardRules = {
  ruleId: string;
  description: string;
  notes: string[];
  coinsPerActiveDay: number;
  dateBasis: "UTC";
  maxDatesPerSync: number;
  syncCooldownSeconds: number;
};
type Wallet = {
  balance: number;
  earnedCoins?: number;
  spentCoins?: number;
  refundedCoins?: number;
  coinName: string;
  items: {
    id: string;
    rewardDate: string;
    amount: number;
    sourceActivityAt: string;
    awardedAt: string;
    ruleId: string;
  }[];
  total: number;
  page: number;
  size: number;
  rules: RewardRules;
};
type SyncResult = {
  awardedCoins: number;
  awardedDays: number;
  balance: number;
  hasMore: boolean;
  throttled: boolean;
  retryAfterSeconds: number;
  rules: RewardRules;
};
const utcTime = (value: string) =>
  new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value)) + " UTC";

export function RewardsPage() {
  const { user } = useSession();
  return (
    <RequireUser>
      {user && <OwnerWallet key={user.id} ownerId={user.id} />}
    </RequireUser>
  );
}
function OwnerWallet({ ownerId }: { ownerId: string }) {
  const [page, setPage] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [hasMore, setHasMore] = useState(false),
    [cooldown, setCooldown] = useState(0);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["rewards", ownerId, page],
    queryFn: () => api<Wallet>(`/rewards?page=${page}&size=20`),
    retry: false,
  });
  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(
      () => setCooldown(Math.max(0, cooldown - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function sync() {
    if (busy || cooldown) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await api<SyncResult>("/rewards/sync", "POST");
      setHasMore(result.hasMore);
      setCooldown(
        result.throttled
          ? result.retryAfterSeconds
          : result.rules.syncCooldownSeconds,
      );
      setMessage(
        result.throttled
          ? `Your balance is unchanged. You can sync again in ${result.retryAfterSeconds} seconds.`
          : result.awardedDays
            ? `Added ${result.awardedCoins} Quavik Coins for ${result.awardedDays} eligible UTC study ${result.awardedDays === 1 ? "date" : "dates"}.`
            : "You're up to date. No new eligible study dates were found.",
      );
      if (page !== 0) setPage(0);
      await client.invalidateQueries({ queryKey: ["rewards", ownerId] });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Coin sync is unavailable. Please retry.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="qw-page">
      <PageTitle
        eyebrow="YOUR STUDY, RECOGNISED"
        title="Quavik Coins"
        description="Earn points by practising, then use your available coins on published Quavik Goodies. Coins have no cash value."
      />
      <p>
        <Link to="/gamification">
          Leaderboard, trophies & friend challenges <ArrowRight size={13} />
        </Link>
      </p>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <>
          <section className="qw-summary" aria-label="Coin balance">
            <div className="qw-balance">
              <Coins size={27} strokeWidth={1.5} />
              <div>
                <span>Available to spend</span>
                <strong>
                  {query.data.balance.toLocaleString("en-US")}{" "}
                  <small>Quavik Coins</small>
                </strong>
              </div>
            </div>
            <div className="qw-sync">
              <button
                type="button"
                className="button"
                onClick={() => void sync()}
                disabled={busy || cooldown > 0}
              >
                <RefreshCw size={15} className={busy ? "spin" : ""} />
                {busy
                  ? "Syncing…"
                  : cooldown
                    ? `Sync in ${cooldown}s`
                    : "Sync study activity"}
              </button>
              <small>
                One award per eligible UTC date. Historical activity may
                qualify.
              </small>
            </div>
          </section>
          {query.data.earnedCoins !== undefined && (
            <p className="qw-message">
              {query.data.earnedCoins.toLocaleString("en-US")} lifetime coins
              earned · {(query.data.spentCoins ?? 0).toLocaleString("en-US")}{" "}
              redeemed ·{" "}
              {(query.data.refundedCoins ?? 0).toLocaleString("en-US")}{" "}
              refunded. Spending does not change your leaderboard score.{" "}
              <Link to="/goodies">Browse Goodies</Link> ·{" "}
              <Link to="/goodies/orders">My orders</Link>
            </p>
          )}
          {message && (
            <p className="qw-message" role="status">
              {message}
            </p>
          )}
          {error && (
            <p className="qw-error" role="alert">
              {error}
            </p>
          )}
          {hasMore && (
            <p className="qw-message">
              More historical dates remain. Sync again after the cooldown to
              process the next {query.data.rules.maxDatesPerSync} dates.
            </p>
          )}
          <div className="qw-columns">
            <section className="qw-ledger">
              <h2>
                Study awards{" "}
                <span>
                  {query.data.total} {query.data.total === 1 ? "date" : "dates"}
                </span>
              </h2>
              {query.data.items.length ? (
                <>
                  <div className="qw-table-scroll">
                    <table>
                      <caption className="qh-screen-reader">
                        Your Quavik Coin awards, newest study date first
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Study date · UTC</th>
                          <th scope="col">Award</th>
                          <th scope="col">Recorded</th>
                        </tr>
                      </thead>
                      <tbody>
                        {query.data.items.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <strong>{item.rewardDate}</strong>
                              <small title={utcTime(item.sourceActivityAt)}>
                                Eligible study activity
                              </small>
                            </td>
                            <td className="qw-amount">+{item.amount}</td>
                            <td>
                              <time dateTime={item.awardedAt}>
                                {utcTime(item.awardedAt)}
                              </time>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <nav
                    className="qw-pagination"
                    aria-label="Coin history pages"
                  >
                    <button
                      type="button"
                      disabled={page === 0}
                      onClick={() => setPage(page - 1)}
                    >
                      <ArrowLeft size={14} />
                      Previous
                    </button>
                    <span>
                      Page {page + 1} of{" "}
                      {Math.max(
                        1,
                        Math.ceil(query.data.total / query.data.size),
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={
                        (page + 1) * query.data.size >= query.data.total
                      }
                      onClick={() => setPage(page + 1)}
                    >
                      Next
                      <ArrowRight size={14} />
                    </button>
                  </nav>
                </>
              ) : (
                <Empty title="Your first study award is ahead">
                  Complete a learning check, record a practice attempt, or
                  finish an eligible focus session. Saving a draft or opening a
                  page does not earn coins.
                </Empty>
              )}
            </section>
            <aside className="qw-rules">
              <h2>How it works</h2>
              <p>{query.data.rules.description}</p>
              <ul>
                {query.data.rules.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
              <p className="qw-rule-id">Rule: {query.data.rules.ruleId}</p>
              <Link to="/profile">
                View streak and activity
                <ArrowRight size={14} />
              </Link>
              <Link to="/planner">
                Continue your study plan
                <ArrowRight size={14} />
              </Link>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
