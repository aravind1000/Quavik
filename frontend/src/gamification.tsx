import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Coins,
  Copy,
  Crown,
  ShieldCheck,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import {
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  PageTitle,
  RequireUser,
  useAction,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import type {
  Challenge,
  CreatedInvite,
  FriendRecord,
  GamePage,
  GamificationMe,
  InviteMetadata,
  InvitePreview,
  Leaderboard,
  RankingEntry,
  RankingPeriod,
  RankingScope,
} from "./gamification-types";
import "./gamification.css";

const tabs = [
  "leaderboard",
  "trophies",
  "titles",
  "friends",
  "challenges",
] as const;
type GameTab = (typeof tabs)[number];
const tabLabels: Record<GameTab, string> = {
  leaderboard: "Leaderboard",
  trophies: "Trophies",
  titles: "Titles",
  friends: "Friends",
  challenges: "Challenges",
};
const count = (value: number) => value.toLocaleString("en-US");
export function GamificationPage() {
  const { user } = useSession();
  return (
    <RequireUser>
      {user && <GameWorkspace key={user.id} ownerId={user.id} />}
    </RequireUser>
  );
}
function GameWorkspace({ ownerId }: { ownerId: string }) {
  const [params, setParams] = useSearchParams();
  const tab = tabs.includes(params.get("tab") as GameTab)
    ? (params.get("tab") as GameTab)
    : "leaderboard";
  const me = useQuery({
    queryKey: ["gamification", "me", ownerId],
    queryFn: () => api<GamificationMe>("/gamification/me"),
    retry: false,
  });
  const [inviteResult, setInviteResult] = useState<CreatedInvite | null>(null),
    [inviteCopied, setInviteCopied] = useState(false);
  useUnsaved(Boolean(inviteResult) && !inviteCopied);
  function select(next: GameTab) {
    const changed = new URLSearchParams(params);
    changed.set("tab", next);
    changed.delete("page");
    setParams(changed);
  }
  return (
    <div className="qg-page">
      <PageTitle
        eyebrow="YOUR PRACTICE CIRCLE"
        title="A little friendly momentum."
        description="Recognise real study days, practise together, and keep the evidence honest."
      />
      <nav className="qg-tabs" aria-label="Gamification sections">
        {tabs.map((id, index) => (
          <span key={id}>
            <button
              type="button"
              aria-current={tab === id ? "page" : undefined}
              onClick={() => select(id)}
            >
              {tabLabels[id]}
              {id === "challenges" && Boolean(me.data?.pendingChallenges) && (
                <small>{me.data!.pendingChallenges}</small>
              )}
            </button>
            {index === 0 && (
              <Link to="/rewards">
                Coins <ArrowRight size={12} aria-hidden="true" />
              </Link>
            )}
          </span>
        ))}
      </nav>
      {me.isPending ? (
        <Loading />
      ) : me.isError ? (
        <ErrorState error={me.error} retry={me.refetch} />
      ) : (
        <>
          <div className="qg-summary" aria-label="Your actual learning rewards">
            {[
              ["Lifetime coins", count(me.data.totalCoins)],
              ["This month", count(me.data.monthlyCoins)],
              ["UTC study dates", count(me.data.studyDays)],
              ["Friends", count(me.data.friendCount)],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="qg-layout">
            <section className="qg-content">
              {tab === "leaderboard" ? (
                <Ranking ownerId={ownerId} me={me.data} />
              ) : tab === "trophies" ? (
                <Achievements me={me.data} kind="trophies" />
              ) : tab === "titles" ? (
                <Achievements me={me.data} kind="titles" />
              ) : tab === "friends" ? (
                <FriendsPanel
                  ownerId={ownerId}
                  alias={me.data.preferences.alias}
                  created={inviteResult}
                  setCreated={setInviteResult}
                  copied={inviteCopied}
                  setCopied={setInviteCopied}
                />
              ) : (
                <ChallengesPanel ownerId={ownerId} />
              )}
            </section>
            <aside
              className="qg-side"
              aria-label="Participation and reward history"
            >
              <Participation me={me.data} />
              <RewardHistory ownerId={ownerId} />
              <details className="qg-panel">
                <summary>Scoring & privacy rules</summary>
                <ul>
                  {me.data.rules.map((rule, index) => (
                    <li key={index}>{rule}</li>
                  ))}
                </ul>
              </details>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
function Ranking({ ownerId, me }: { ownerId: string; me: GamificationMe }) {
  const [params, setParams] = useSearchParams();
  const period: RankingPeriod =
    params.get("period") === "ALL_TIME" ? "ALL_TIME" : "MONTH";
  const scope: RankingScope =
    params.get("scope") === "FRIENDS" ? "FRIENDS" : "GLOBAL";
  const page = Math.max(0, Number.parseInt(params.get("page") ?? "0", 10) || 0);
  const query = useQuery({
    queryKey: ["gamification", "ranking", ownerId, period, scope, page],
    queryFn: () =>
      api<Leaderboard>(
        `/gamification/leaderboard?period=${period}&scope=${scope}&page=${page}&size=20`,
      ),
    retry: false,
  });
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    if (key !== "page") next.delete("page");
    setParams(next);
  }
  return (
    <section className="qg-ranking" aria-label="Coin leaderboard">
      <header className="qg-section-heading">
        <div>
          <h2>Consistency, in good company.</h2>
          <p>
            Ranks reflect retained coin-ledger scores, not coding skill or
            verified acceptance.
          </p>
        </div>
        <Trophy size={25} strokeWidth={1.5} aria-hidden="true" />
      </header>
      <div className="qg-filters">
        <Field label="Ranking period">
          <select
            value={period}
            onChange={(event) => filter("period", event.target.value)}
          >
            <option value="MONTH">This month</option>
            <option value="ALL_TIME">All time</option>
          </select>
        </Field>
        <Field label="Ranking circle">
          <select
            value={scope}
            onChange={(event) => filter("scope", event.target.value)}
          >
            <option value="GLOBAL">Global</option>
            <option value="FRIENDS">Friends</option>
          </select>
        </Field>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : (
        <>
          <p className="qg-help">
            {query.data.periodStart
              ? `${query.data.periodStart} to ${query.data.periodEnd}`
              : `All retained dates through ${query.data.periodEnd}`}{" "}
            · UTC. {count(query.data.total)} opted-in participants.
          </p>
          {query.data.top.length ? (
            <div
              className="qg-podium"
              aria-label="Top participating learners"
              style={{
                gridTemplateColumns: `repeat(${Math.min(5, query.data.top.length)}, minmax(0, 1fr))`,
                maxWidth:
                  query.data.top.length === 1
                    ? "160px"
                    : query.data.top.length === 2
                      ? "340px"
                      : undefined,
              }}
            >
              {query.data.top.slice(0, 5).map((entry, index) => (
                <article
                  key={entry.publicId}
                  className={`qg-podium-place${entry.isMe ? " is-you" : ""}`}
                  style={
                    {
                      "--qg-podium-height": `${Math.max(72, 144 - (entry.rank - 1) * 15)}px`,
                      order:
                        query.data.top.length >= 4
                          ? [2, 1, 3, 0, 4][index]
                          : query.data.top.length === 3
                            ? [1, 0, 2][index]
                            : index,
                    } as CSSProperties
                  }
                  aria-label={`Rank ${entry.rank}: ${entry.alias}`}
                >
                  <span className="qg-avatar" aria-hidden="true">
                    {entry.alias.slice(0, 2).toUpperCase()}
                  </span>
                  <strong>{entry.alias}</strong>
                  {entry.title && <small>{entry.title}</small>}
                  <div>
                    <span>#{entry.rank}</span>
                    <b>{count(entry.score)}</b>
                    <small>coins</small>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="A quiet starting line.">
              No opted-in learners are ranked in this circle yet. Participation
              is optional.
            </Empty>
          )}
          {query.data.own ? (
            <div className="qg-own" aria-label="Your pinned ranking">
              <span>You · {query.data.own.alias}</span>
              <strong>#{query.data.own.rank}</strong>
              <span>{count(query.data.own.score)} coins</span>
              <small>{query.data.own.studyDays} UTC study dates</small>
            </div>
          ) : (
            <p className="qg-notice">
              <strong>Unranked.</strong>{" "}
              {me.preferences.optedIn
                ? "No positive-score row is ranked for you in this view yet."
                : "Your alias is private. Opt in explicitly to appear in rankings."}
            </p>
          )}
          {query.data.entries.length > 0 && (
            <div
              className="qg-table-scroll"
              role="region"
              aria-label="Leaderboard table"
              tabIndex={0}
            >
              <table>
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Learner alias</th>
                    <th>Coins</th>
                    <th>Study dates</th>
                  </tr>
                </thead>
                <tbody>
                  {query.data.entries.map((entry) => (
                    <RankingRow key={entry.publicId} entry={entry} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="qg-pagination">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => filter("page", String(page - 1))}
            >
              <ArrowLeft size={13} />
              Previous
            </button>
            <span>Page {query.data.page + 1}</span>
            <button
              type="button"
              disabled={!query.data.hasNext}
              onClick={() => filter("page", String(page + 1))}
            >
              Next
              <ArrowRight size={13} />
            </button>
          </div>
          <details className="qg-panel qg-rule-details">
            <summary>How ranks are calculated</summary>
            <ul>
              {query.data.rules.map((rule, index) => (
                <li key={index}>{rule}</li>
              ))}
            </ul>
            <p>
              Equal scores share a rank. Historical sync uses the UTC study
              date, not the day you pressed Sync. Coins have no cash value.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
function RankingRow({ entry }: { entry: RankingEntry }) {
  return (
    <tr className={entry.isMe ? "is-you" : undefined}>
      <td>#{entry.rank}</td>
      <td>
        <strong>
          {entry.alias}
          {entry.isMe && <small> You</small>}
        </strong>
        {entry.title && <span className="qg-row-title">{entry.title}</span>}
      </td>
      <td>{count(entry.score)}</td>
      <td>{count(entry.studyDays)}</td>
    </tr>
  );
}
function Participation({ me }: { me: GamificationMe }) {
  const action = useAction();
  const [draft, setDraft] = useSessionDraft("gamification-preferences", {
    baseVersion: me.preferences.version as number | null,
    alias: me.preferences.alias,
    optedIn: me.preferences.optedIn,
    equippedTitle: me.preferences.equippedTitle,
  });
  useEffect(() => {
    if (draft.baseVersion === null)
      setDraft((current) =>
        current.baseVersion === null
          ? {
              baseVersion: me.preferences.version,
              alias: current.alias || me.preferences.alias,
              optedIn: current.optedIn || me.preferences.optedIn,
              equippedTitle:
                current.equippedTitle ?? me.preferences.equippedTitle,
            }
          : current,
      );
  }, [draft.baseVersion, me.preferences]);
  const dirty =
    draft.alias !== me.preferences.alias ||
    draft.optedIn !== me.preferences.optedIn ||
    draft.equippedTitle !== me.preferences.equippedTitle;
  useUnsaved(dirty);
  async function save() {
    const captured = draft;
    const saved = await action.run<GamificationMe>(
      "/gamification/preferences",
      "PUT",
      {
        expectedVersion: draft.baseVersion ?? me.preferences.version,
        alias: draft.alias.trim(),
        optedIn: draft.optedIn,
        equippedTitle: draft.equippedTitle,
      },
      "Participation preferences saved",
    );
    if (saved)
      setDraft((current) =>
        JSON.stringify(current) === JSON.stringify(captured)
          ? {
              baseVersion: saved.preferences.version,
              alias: saved.preferences.alias,
              optedIn: saved.preferences.optedIn,
              equippedTitle: saved.preferences.equippedTitle,
            }
          : { ...current, baseVersion: saved.preferences.version },
      );
  }
  return (
    <section
      className="qg-panel qg-participation"
      aria-label="Public participation preferences"
    >
      <div className="qg-section-heading">
        <h2>Your place in the circle</h2>
        <ShieldCheck size={18} aria-hidden="true" />
      </div>
      <p>
        Your profile remains independently controlled. Ranking participation
        publishes only your chosen alias, score and earned title.
      </p>
      {draft.baseVersion !== null &&
        draft.baseVersion !== me.preferences.version && (
          <p className="qg-notice">
            Saved preferences changed. Your draft is kept. Reload before
            submitting another change.
          </p>
        )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={action.busy}>
          <Field
            label="Public alias"
            hint="3–24 lowercase letters, numbers, underscores or hyphens."
          >
            <input
              value={draft.alias}
              minLength={3}
              maxLength={24}
              pattern="[a-z0-9][a-z0-9_-]{2,23}"
              required={draft.optedIn}
              onChange={(event) =>
                setDraft({ ...draft, alias: event.target.value })
              }
              autoComplete="off"
            />
          </Field>
          <label className="qg-check">
            <input
              type="checkbox"
              checked={draft.optedIn}
              onChange={(event) =>
                setDraft({ ...draft, optedIn: event.target.checked })
              }
            />
            Show my alias and score on public leaderboards
          </label>
          <Field label="Equipped title">
            <select
              value={draft.equippedTitle ?? ""}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  equippedTitle: event.target.value || null,
                })
              }
            >
              <option value="">No title</option>
              {me.titles
                .filter((title) => title.earned)
                .map((title) => (
                  <option key={title.id} value={title.id}>
                    {title.label}
                  </option>
                ))}
            </select>
          </Field>
          <FormError message={action.error} />
          <button
            type="submit"
            className="primary"
            disabled={!dirty || action.busy}
          >
            Save participation
          </button>
          {draft.baseVersion !== me.preferences.version && (
            <button
              type="button"
              onClick={() => {
                if (
                  !dirty ||
                  window.confirm(
                    "Replace this participation draft with the saved preferences?",
                  )
                )
                  setDraft({
                    baseVersion: me.preferences.version,
                    ...me.preferences,
                    equippedTitle: me.preferences.equippedTitle,
                  });
              }}
            >
              Reload saved preferences
            </button>
          )}
        </fieldset>
      </form>
    </section>
  );
}
function Achievements({
  me,
  kind,
}: {
  me: GamificationMe;
  kind: "trophies" | "titles";
}) {
  const items = kind === "trophies" ? me.trophies : me.titles;
  return (
    <section
      aria-label={
        kind === "trophies"
          ? "Earned and upcoming trophies"
          : "Earned and upcoming titles"
      }
    >
      <div className="qg-section-heading">
        <div>
          <h2>
            {kind === "trophies"
              ? "A record of showing up."
              : "A title with a little history."}
          </h2>
          <p>
            These milestones use retained eligible UTC study dates. They are not
            skill certifications.
          </p>
        </div>
        {kind === "trophies" ? <Trophy size={24} /> : <Award size={24} />}
      </div>
      <div className="qg-achievements">
        {items.map((item) => (
          <article
            key={item.id}
            className={`qg-panel qg-achievement${item.earned ? " is-earned" : ""}`}
          >
            {kind === "titles" ? (
              <Crown size={28} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <Trophy size={28} strokeWidth={1.5} aria-hidden="true" />
            )}
            <span className="qg-label">
              {item.earned ? "Earned" : "Not earned yet"}
            </span>
            <h3>{item.label}</h3>
            <p>{item.requiredDays} eligible study dates</p>
            {"currentDays" in item && (
              <progress
                max={item.requiredDays}
                value={Math.min(item.currentDays, item.requiredDays)}
                aria-label={`${item.label} progress`}
              />
            )}
            <small>
              {item.earned
                ? "Recorded from your learning ledger."
                : `${Math.min(me.studyDays, item.requiredDays)} of ${item.requiredDays} dates recorded.`}
            </small>
            {"equipped" in item && item.equipped && (
              <strong className="qg-equipped">Equipped</strong>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
function RewardHistory({ ownerId }: { ownerId: string }) {
  const query = useQuery({
    queryKey: ["gamification", "recent-rewards", ownerId],
    queryFn: () =>
      api<{
        balance: number;
        items: { id: string; rewardDate: string; amount: number }[];
      }>("/rewards?page=0&size=5"),
    retry: false,
  });
  return (
    <section className="qg-panel qg-recent" aria-label="Recent coin history">
      <h2>
        <Coins size={17} strokeWidth={1.5} />
        Recent learning points
      </h2>
      {query.isPending ? (
        <p>Loading your ledger…</p>
      ) : query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : query.data.items.length ? (
        <ul>
          {query.data.items.map((item) => (
            <li key={item.id}>
              <time dateTime={item.rewardDate}>{item.rewardDate} UTC</time>
              <strong>+{item.amount}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          No ledger awards yet. Eligible study activity can be synced from your
          wallet.
        </p>
      )}
      <Link to="/rewards">
        Open coin history <ArrowRight size={13} />
      </Link>
    </section>
  );
}

const utc = (value: string) =>
  Number.isNaN(new Date(value).getTime())
    ? "Time unavailable"
    : new Intl.DateTimeFormat("en", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(new Date(value)) + " UTC";
function PageControls({
  page,
  hasNext,
  onPage,
}: {
  page: number;
  hasNext: boolean;
  onPage: (page: number) => void;
}) {
  return (
    <div className="qg-pagination">
      <button
        type="button"
        disabled={page === 0}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </button>
      <span>Page {page + 1}</span>
      <button
        type="button"
        disabled={!hasNext}
        onClick={() => onPage(page + 1)}
      >
        Next
      </button>
    </div>
  );
}
function FriendsPanel({
  ownerId,
  alias,
  created,
  setCreated,
  copied,
  setCopied,
}: {
  ownerId: string;
  alias: string;
  created: CreatedInvite | null;
  setCreated: (value: CreatedInvite | null) => void;
  copied: boolean;
  setCopied: (value: boolean) => void;
}) {
  const [page, setPage] = useState(0),
    [invitePage, setInvitePage] = useState(0),
    [expiry, setExpiry] = useState(7);
  const [copyError, setCopyError] = useState("");
  const action = useAction();
  const friends = useQuery({
    queryKey: ["gamification", "friends", ownerId, page],
    queryFn: () => api<GamePage<FriendRecord>>(`/friends?page=${page}&size=20`),
    retry: false,
  });
  const invites = useQuery({
    queryKey: ["gamification", "invites", ownerId, invitePage],
    queryFn: () =>
      api<GamePage<InviteMetadata>>(
        `/friends/invites?page=${invitePage}&size=20`,
      ),
    retry: false,
  });
  const invitationURL =
    created && /^\/friends\/invite\/[A-Za-z0-9_-]{32,128}$/.test(created.href)
      ? new URL(created.href, window.location.origin).href
      : "";
  return (
    <section aria-label="Your private friend circle">
      <div className="qg-section-heading">
        <div>
          <h2>Good company. No public directory.</h2>
          <p>
            Share a private invitation link yourself. Quavik does not send
            messages or search email addresses.
          </p>
        </div>
        <Users size={24} strokeWidth={1.5} />
      </div>
      <section className="qg-panel qg-invite-create">
        <h3>Invite a friend</h3>
        {!alias && (
          <p className="qg-notice">
            Save an alias in participation preferences first. Public leaderboard
            opt-in is optional.
          </p>
        )}
        <div className="qg-form-row">
          <Field label="Invite link expiry">
            <select
              value={expiry}
              onChange={(event) => setExpiry(Number(event.target.value))}
            >
              <option value={1}>1 day</option>
              <option value={3}>3 days</option>
              <option value={7}>7 days</option>
            </select>
          </Field>
          <button
            type="button"
            className="primary"
            disabled={!alias || action.busy}
            onClick={async () => {
              const result = await action.run<CreatedInvite>(
                "/friends/invites",
                "POST",
                { expiresInDays: expiry },
                "Private invitation created",
              );
              if (result) {
                setCreated(result);
                setCopied(false);
                setCopyError("");
              }
            }}
          >
            Create invitation link
          </button>
        </div>
        {created && (
          <div className="qg-secret-link">
            <strong>Copy this private link now</strong>
            <p>
              The secret link is shown only in this open view. It is not kept in
              browser storage or recoverable from the invitation list.
            </p>
            {invitationURL ? (
              <>
                <label>
                  Private invitation link
                  <input
                    readOnly
                    value={invitationURL}
                    data-sensitive="invite-link"
                    onFocus={(event) => event.target.select()}
                  />
                </label>
                <div className="button-row">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(invitationURL);
                        setCopied(true);
                        setCopyError("");
                      } catch {
                        setCopyError(
                          "Clipboard access is unavailable. Select and copy the private link manually.",
                        );
                      }
                    }}
                  >
                    <Copy size={14} />
                    {copied ? "Invitation link copied" : "Copy invitation link"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        copied ||
                        window.confirm(
                          "Hide this secret link? It cannot be recovered from the list.",
                        )
                      )
                        setCreated(null);
                    }}
                  >
                    <X size={14} />
                    Hide invitation link
                  </button>
                </div>
                <FormError message={copyError} />
              </>
            ) : (
              <p role="alert">
                The server returned an unusable link. Revoke this invitation and
                create another.
              </p>
            )}
            <small>Expires {utc(created.invite.expiresAt)}</small>
          </div>
        )}
      </section>
      <FormError message={action.error} />
      <section
        className="qg-panel qg-friend-list"
        aria-label="Accepted friends"
      >
        <h3>Your friends</h3>
        {friends.isPending ? (
          <Loading />
        ) : friends.isError ? (
          <ErrorState error={friends.error} retry={friends.refetch} />
        ) : friends.data.items.length ? (
          <>
            <ul>
              {friends.data.items.map((item) => (
                <li key={item.id} data-friendship-id={item.id}>
                  <div>
                    <strong>{item.friend.alias}</strong>
                    {item.friend.title && <small>{item.friend.title}</small>}
                    <small>Connected {utc(item.createdAt)}</small>
                  </div>
                  <button
                    type="button"
                    disabled={action.busy}
                    aria-label={`Remove friend ${item.friend.alias}`}
                    onClick={async () => {
                      if (
                        window.confirm(
                          `Remove ${item.friend.alias} from your friend circle? Pending challenges between you will be cancelled; active and historical challenges stay private to their participants.`,
                        )
                      )
                        await action.run(
                          `/friends/${encodeURIComponent(item.id)}`,
                          "DELETE",
                          undefined,
                          "Friend removed",
                        );
                    }}
                  >
                    Remove friend
                  </button>
                </li>
              ))}
            </ul>
            <PageControls
              page={page}
              hasNext={friends.data.hasNext}
              onPage={setPage}
            />
          </>
        ) : (
          <p>
            No accepted friends yet. Sharing a link never connects people
            automatically.
          </p>
        )}
      </section>
      <section
        className="qg-panel qg-invite-list"
        aria-label="Your invitation history"
      >
        <h3>Invitation history</h3>
        {invites.isPending ? (
          <Loading />
        ) : invites.isError ? (
          <ErrorState error={invites.error} retry={invites.refetch} />
        ) : invites.data.items.length ? (
          <>
            <ul>
              {invites.data.items.map((item) => (
                <li key={item.id} data-invite-id={item.id}>
                  <div>
                    <strong>{item.status.toLowerCase()}</strong>
                    <small>Created {utc(item.createdAt)}</small>
                    <small>Expires {utc(item.expiresAt)}</small>
                  </div>
                  {item.status === "PENDING" && (
                    <button
                      type="button"
                      disabled={action.busy}
                      aria-label={`Revoke invitation ${item.id.slice(0, 8)}`}
                      onClick={async () => {
                        if (
                          window.confirm(
                            "Revoke this private invitation link? It will no longer be usable.",
                          )
                        ) {
                          const result = await action.run(
                            `/friends/invites/${encodeURIComponent(item.id)}/revoke`,
                            "POST",
                            {},
                            "Invitation revoked",
                          );
                          if (result && created?.invite.id === item.id)
                            setCreated(null);
                        }
                      }}
                    >
                      Revoke link
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <PageControls
              page={invitePage}
              hasNext={invites.data.hasNext}
              onPage={setInvitePage}
            />
          </>
        ) : (
          <p>No invitation links have been created.</p>
        )}
      </section>
    </section>
  );
}
type ChallengeDraft = {
  friendshipId: string;
  mode: "DUEL" | "COOPERATIVE";
  durationDays: number;
  goalDays: number;
  title: string;
};
type ChallengeRequest = ChallengeDraft & { clientRequestId: string };
const initialChallenge: ChallengeDraft = {
  friendshipId: "",
  mode: "DUEL",
  durationDays: 7,
  goalDays: 3,
  title: "",
};
const challengeRefreshedAt = new Map<string, number>();
function ChallengesPanel({ ownerId }: { ownerId: string }) {
  const [params, setParams] = useSearchParams();
  const filter = ["INCOMING", "ACTIVE", "HISTORY"].includes(
    params.get("challengeFilter") ?? "",
  )
    ? params.get("challengeFilter")!
    : "ALL";
  const page = Math.max(
    0,
    Number.parseInt(params.get("challengePage") ?? "0", 10) || 0,
  );
  const action = useAction(),
    client = useQueryClient();
  const [draft, setDraft] = useSessionDraft<ChallengeDraft>(
    "gamification-challenge-form",
    initialChallenge,
  );
  const [pending, setPending] = useSessionDraft<ChallengeRequest | null>(
    "gamification-challenge-pending",
    null,
  );
  const [creating, setCreating] = useState(false),
    [refreshing, setRefreshing] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const alive = useRef(true),
    locked = useRef(false),
    refreshLock = useRef(false);
  const friends = useInfiniteQuery({
    queryKey: ["gamification", "challenge-friends", ownerId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api<GamePage<FriendRecord>>(`/friends?page=${pageParam}&size=50`),
    getNextPageParam: (last) => (last.hasNext ? last.page + 1 : undefined),
    retry: false,
  });
  const friendItems = friends.data?.pages.flatMap((part) => part.items) ?? [];
  const queryKey = ["gamification", "challenges", ownerId, filter, page];
  const query = useQuery({
    queryKey,
    queryFn: () =>
      api<GamePage<Challenge>>(
        `/challenges?page=${page}&size=10&filter=${filter}`,
      ),
    retry: false,
  });
  const currentItems = useRef<Challenge[]>([]);
  currentItems.current = query.data?.items ?? [];
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useUnsaved(
    Boolean(pending) ||
      JSON.stringify(draft) !== JSON.stringify(initialChallenge),
  );
  async function refreshEligible() {
    if (refreshLock.current || document.hidden) return;
    const eligible = currentItems.current.filter(
      (item) =>
        item.canRefresh &&
        (item.status === "ACTIVE" || !item.settled) &&
        Date.now() -
          (challengeRefreshedAt.get(ownerId + item.id) ?? -Infinity) >=
          30000,
    );
    if (!eligible.length) return;
    refreshLock.current = true;
    setRefreshing(true);
    let updated = false;
    for (const item of eligible) {
      if (!alive.current) break;
      challengeRefreshedAt.set(ownerId + item.id, Date.now());
      try {
        await api(
          `/challenges/${encodeURIComponent(item.id)}/refresh`,
          "POST",
          {},
        );
        updated = true;
      } catch {
        if (alive.current)
          setNotice(
            "Some challenge snapshots could not refresh. Saved progress remains visible; use Refresh progress to retry.",
          );
      }
    }
    if (updated && alive.current)
      await client.invalidateQueries({
        queryKey: ["gamification", "challenges", ownerId],
      });
    refreshLock.current = false;
    if (alive.current) setRefreshing(false);
  }
  useEffect(() => {
    void refreshEligible();
  }, [query.data]);
  useEffect(() => {
    const focus = () => {
      void refreshEligible();
    };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, []);
  async function create() {
    if (locked.current) return;
    const request = pending ?? {
      ...draft,
      title: draft.title.trim(),
      clientRequestId: crypto.randomUUID(),
    };
    if (
      !pending &&
      (!friendItems.some((item) => item.id === draft.friendshipId) ||
        draft.goalDays < 1 ||
        draft.goalDays > draft.durationDays)
    ) {
      setError("Choose a current friend and a goal that fits the duration.");
      return;
    }
    locked.current = true;
    setCreating(true);
    setError("");
    setPending(request);
    try {
      await api<Challenge>("/challenges", "POST", request);
      if (!alive.current) return;
      setPending(null);
      setDraft((current) =>
        JSON.stringify(current) === JSON.stringify(draft)
          ? initialChallenge
          : current,
      );
      setNotice(
        "Challenge invitation sent. Study time starts only after your friend accepts.",
      );
      await client.invalidateQueries();
    } catch (failure) {
      if (!alive.current) return;
      if (
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500
      )
        setPending(null);
      setError(
        failure instanceof Error
          ? failure.message
          : "Challenge request did not complete. The exact request is kept for retry.",
      );
    } finally {
      locked.current = false;
      if (alive.current) setCreating(false);
    }
  }
  function pageFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.set(key, value);
    if (key !== "challengePage") next.delete("challengePage");
    setParams(next);
  }
  return (
    <section aria-label="Private study-day challenges">
      <div className="qg-section-heading">
        <div>
          <h2>A shared reason to return.</h2>
          <p>
            Challenges use actual eligible study dates. They award no bonus
            coins, coding acceptance or paid access.
          </p>
        </div>
        <Award size={24} strokeWidth={1.5} />
      </div>
      <details className="qg-panel qg-challenge-create">
        <summary>Create a study challenge</summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <fieldset disabled={creating || Boolean(pending)}>
            <Field label="Challenge title">
              <input
                maxLength={100}
                value={draft.title}
                onChange={(event) =>
                  setDraft({ ...draft, title: event.target.value })
                }
                placeholder="Optional: a small shared goal"
              />
            </Field>
            <Field label="Challenge friend">
              <select
                required
                value={draft.friendshipId}
                onChange={(event) =>
                  setDraft({ ...draft, friendshipId: event.target.value })
                }
              >
                <option value="">Choose an accepted friend</option>
                {friendItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.friend.alias}
                  </option>
                ))}
              </select>
            </Field>
            {friends.isError && (
              <ErrorState error={friends.error} retry={friends.refetch} />
            )}
            {friends.isPending && <p>Loading your accepted friends…</p>}
            {friends.hasNextPage && (
              <button
                type="button"
                disabled={friends.isFetchingNextPage}
                onClick={() => void friends.fetchNextPage()}
              >
                Load more friends
              </button>
            )}
            <Field label="Challenge mode">
              <select
                value={draft.mode}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    mode: event.target.value as ChallengeDraft["mode"],
                  })
                }
              >
                <option value="DUEL">Friendly duel</option>
                <option value="COOPERATIVE">Together</option>
              </select>
            </Field>
            <div className="qg-form-row">
              <Field label="Duration in days">
                <input
                  type="number"
                  min={1}
                  max={14}
                  required
                  value={draft.durationDays}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      durationDays: Number(event.target.value),
                    })
                  }
                />
              </Field>
              <Field label="Study-day goal">
                <input
                  type="number"
                  min={1}
                  max={draft.durationDays}
                  required
                  value={draft.goalDays}
                  onChange={(event) =>
                    setDraft({ ...draft, goalDays: Number(event.target.value) })
                  }
                />
              </Field>
            </div>
            <p className="qg-help">
              1–14 days. The accepted timestamp starts a fixed UTC window. A
              duel has a goal per person; Together uses the combined count.
              Complete rules are frozen on each challenge.
            </p>
          </fieldset>
          <FormError message={error} />
          {pending && (
            <p className="qg-notice">
              This request may have reached the server. Retry preserves the same
              request ID and submitted goal.
            </p>
          )}
          <button
            className="primary"
            type="submit"
            disabled={
              creating ||
              (!pending &&
                !friendItems.some((item) => item.id === draft.friendshipId))
            }
          >
            {creating
              ? "Sending challenge…"
              : pending
                ? "Retry same challenge request"
                : "Send challenge"}
          </button>
        </form>
      </details>
      {notice && (
        <p className="qg-notice" role="status">
          {notice}
        </p>
      )}
      <FormError message={action.error} />
      <div className="qg-filters">
        <Field label="Challenge view">
          <select
            value={filter}
            onChange={(event) =>
              pageFilter("challengeFilter", event.target.value)
            }
          >
            <option value="ALL">All challenges</option>
            <option value="INCOMING">Incoming</option>
            <option value="ACTIVE">Active</option>
            <option value="HISTORY">History</option>
          </select>
        </Field>
        {refreshing && (
          <p role="status">Refreshing server-recorded study dates…</p>
        )}
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={query.refetch} />
      ) : query.data.items.length ? (
        <>
          <div className="qg-challenges">
            {query.data.items.map((item) => (
              <ChallengeCard
                key={item.id}
                challenge={item}
                busy={action.busy || refreshing}
                onAction={async (kind) => {
                  if (
                    kind === "cancel" &&
                    !window.confirm(
                      "Cancel this study challenge? Its participant-private history will remain.",
                    )
                  )
                    return;
                  await action.run(
                    `/challenges/${encodeURIComponent(item.id)}/${kind}`,
                    "POST",
                    {},
                    "Challenge updated from server state",
                  );
                }}
              />
            ))}
          </div>
          <PageControls
            page={page}
            hasNext={query.data.hasNext}
            onPage={(value) => pageFilter("challengePage", String(value))}
          />
        </>
      ) : (
        <Empty title="No challenges in this view.">
          Invite a friend, then choose a modest study-day goal together.
        </Empty>
      )}
    </section>
  );
}
function ChallengeCard({
  challenge: item,
  busy,
  onAction,
}: {
  challenge: Challenge;
  busy: boolean;
  onAction: (
    kind: "accept" | "decline" | "cancel" | "refresh",
  ) => Promise<void>;
}) {
  return (
    <article
      className="qg-panel qg-challenge"
      aria-label={item.title}
      data-challenge-id={item.id}
    >
      <header>
        <div>
          <span className="qg-label">
            {item.mode === "DUEL" ? "Friendly duel" : "Together"} ·{" "}
            {item.status.toLowerCase()}
          </span>
          <h3>{item.title}</h3>
        </div>
        <span className="qg-challenge-goal">
          {item.goalDays} study dates · {item.durationDays} days
        </span>
      </header>
      <p>
        {item.startedAt
          ? `Started ${utc(item.startedAt)}${item.deadlineAt ? ` · Ends ${utc(item.deadlineAt)}` : ""}`
          : `Not started. Invitation expires ${utc(item.invitationExpiresAt)}. Acceptance starts the clock.`}
      </p>
      <ul className="qg-participants">
        {item.participants.map((person) => (
          <li key={person.publicId}>
            <strong>
              {person.alias}
              {person.isMe ? " (you)" : ""}
            </strong>
            <span>
              {person.studyDays} recorded study{" "}
              {person.studyDays === 1 ? "date" : "dates"}
            </span>
            {person.goalReached && (
              <small>Goal reached in the recorded snapshot</small>
            )}
          </li>
        ))}
      </ul>
      {item.reason && <p className="qg-outcome">{item.reason}</p>}
      {item.status === "DRAW" && (
        <p className="qg-outcome">
          Draw. Neither participant is presented as a winner.
        </p>
      )}
      {!item.settled &&
        !["PENDING", "DECLINED", "CANCELLED"].includes(item.status) && (
          <p className="qg-help">
            The current outcome is a server-derived snapshot; refresh to capture
            or settle it. No early winner is declared.
          </p>
        )}
      {item.progressUpdatedAt && (
        <small className="qg-help">
          Snapshot updated {utc(item.progressUpdatedAt)}
        </small>
      )}
      <div className="button-row">
        {item.canAccept && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void onAction("accept")}
          >
            Accept challenge
          </button>
        )}
        {item.canDecline && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAction("decline")}
          >
            Decline challenge
          </button>
        )}
        {item.canCancel && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAction("cancel")}
          >
            Cancel challenge
          </button>
        )}
        {item.canRefresh && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAction("refresh")}
          >
            Refresh progress
          </button>
        )}
      </div>
      <details>
        <summary>Frozen challenge rules</summary>
        <p>{item.rules.description}</p>
        <ul>
          {item.rules.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
        <small>
          {item.rules.id} · UTC dates · No bonus coins or verified grading
        </small>
      </details>
    </article>
  );
}
export function FriendInvitePage() {
  const { token = "" } = useParams();
  const { user } = useSession();
  const next = encodeURIComponent(
    `/friends/invite/${encodeURIComponent(token)}`,
  );
  if (!user)
    return (
      <section className="qg-page qg-panel qg-invite-preview">
        <h1>A private friend invitation.</h1>
        <p>
          Sign in to preview it. Nobody is connected until you explicitly
          accept.
        </p>
        <div className="button-row">
          <Link className="button primary" to={`/login?next=${next}`}>
            Sign in to preview invitation
          </Link>
          <Link className="button" to={`/register?next=${next}`}>
            Create an account
          </Link>
        </div>
      </section>
    );
  return (
    <RequireUser>
      <InviteOwner
        key={`${user.id}:${token}`}
        ownerId={user.id}
        token={token}
      />
    </RequireUser>
  );
}
function InviteOwner({ ownerId, token }: { ownerId: string; token: string }) {
  const [preview, setPreview] = useState<InvitePreview | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [retry, setRetry] = useState(0),
    [accepted, setAccepted] = useState<FriendRecord | null>(null);
  const action = useAction();
  const me = useQuery({
    queryKey: ["gamification", "me", ownerId],
    queryFn: () => api<GamificationMe>("/gamification/me"),
    retry: false,
  });
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    // Tokens live only in this route and request closure, never in a cache key or storage.
    void api<InvitePreview>("/friends/invites/preview", "POST", { token })
      .then((result) => {
        if (alive) setPreview(result);
      })
      .catch((failure) => {
        if (alive)
          setError(
            failure instanceof ApiError && [400, 404].includes(failure.status)
              ? "This invitation is unavailable, expired, revoked, or already used."
              : "Invitation preview could not load. Reconnect and retry.",
          );
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token, retry]);
  return (
    <section className="qg-page qg-panel qg-invite-preview">
      <Link to="/gamification?tab=friends">Back to your friend circle</Link>
      <h1>A private friend invitation.</h1>
      {loading ? (
        <Loading />
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          <button type="button" onClick={() => setRetry((value) => value + 1)}>
            Retry invitation preview
          </button>
        </>
      ) : (
        preview && (
          <>
            <p>
              <strong>{preview.inviter.alias}</strong> invited you to connect on
              Quavik.
            </p>
            {preview.inviter.title && <p>{preview.inviter.title}</p>}
            <p>
              Expires {utc(preview.expiresAt)}. Accepting shares your saved
              alias with this friend; it does not opt you into public rankings
              or send a message.
            </p>
            {accepted ? (
              <p className="qg-notice" role="status">
                You are now connected with {accepted.friend.alias}.
              </p>
            ) : (
              <>
                {preview.isOwn && (
                  <p className="qg-notice">
                    You created this invitation. It cannot connect you to
                    yourself.
                  </p>
                )}
                {preview.alreadyFriends && (
                  <p className="qg-notice">You are already friends.</p>
                )}
                {preview.reason === "FRIEND_LIMIT" && (
                  <p className="qg-notice">
                    This connection cannot be accepted because a friend limit
                    has been reached.
                  </p>
                )}
                {me.isError && (
                  <ErrorState error={me.error} retry={me.refetch} />
                )}
                {me.data && !me.data.preferences.alias && (
                  <p className="qg-notice">
                    Save a private alias in{" "}
                    <Link to="/gamification?tab=friends">
                      participation preferences
                    </Link>
                    , then return to this invitation. Public leaderboard opt-in
                    is optional.
                  </p>
                )}
                <FormError message={action.error} />
                <button
                  type="button"
                  className="primary"
                  disabled={
                    action.busy ||
                    !preview.canAccept ||
                    !me.data?.preferences.alias
                  }
                  onClick={async () => {
                    const result = await action.run<FriendRecord>(
                      "/friends/invites/accept",
                      "POST",
                      { token },
                      "Friend invitation accepted",
                    );
                    if (result) setAccepted(result);
                  }}
                >
                  Accept invitation
                </button>
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
