import { useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Database,
  Globe2,
  LoaderCircle,
  LockKeyhole,
  Play,
  RefreshCw,
  Search,
  Square,
  X,
} from "lucide-react";
import { api } from "./api";
import { learningDateTime } from "./time";
import { ErrorState, FormError, Loading, useSession } from "./ui";
import type { PracticeSubject } from "./dsa-types";
import "./alfa-catalogue.css";

export interface AlfaRun {
  id: string;
  state: "QUEUED" | "RUNNING" | "WAITING" | "FAILED" | "COMPLETE" | "CANCELLED";
  fetched: number;
  expectedTotal: number | null;
  cursor: number;
  pageSize: number;
  attempts: number;
  message: string;
  nextAttemptAt: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
}
export interface AlfaStatus {
  provider: string;
  baseUrl: string;
  sourceUrl: string;
  canSync: boolean;
  catalogue: {
    total: number;
    DSA: number;
    SQL: number;
    premium: number;
    updatedAt: string | null;
  };
  run: AlfaRun | null;
}
export interface AlfaProblem {
  id: string;
  externalId: string;
  title: string;
  slug: string;
  url: string;
  difficulty: string;
  topic: string;
  tags: { slug: string; name: string }[];
  subject: PracticeSubject;
  externalPremium: boolean;
  syncedAt: string;
  selectedInLibrary: boolean;
  libraryId: string | null;
}
interface AlfaPage {
  items: AlfaProblem[];
  total: number;
  page: number;
  size: number;
}
interface ImportResult {
  created: number;
  updated: number;
  unchanged: number;
  dryRun: false;
  items: { id: string; title: string; action: string }[];
}
interface BrowserState {
  scope: string;
  query: string;
  difficulty: string;
  premium: "all" | "free" | "premium";
  page: number;
  selected: string[];
}
const initial = (scope: string): BrowserState => ({
  scope,
  query: "",
  difficulty: "",
  premium: "all",
  page: 0,
  selected: [],
});
const activeStates = new Set(["QUEUED", "RUNNING", "WAITING"]);
const prefix = "/admin/problem-sources/alfa";
function safeLink(value: string, hosts?: string[]) {
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (!hosts || hosts.includes(url.hostname))
    )
      return url.href;
  } catch {
    /* Source metadata must never become an executable URL. */
  }
}

export function AlfaCatalogue({ subject }: { subject: PracticeSubject }) {
  const { user } = useSession();
  const authorized = user?.role === "ADMIN";
  const client = useQueryClient();
  const scope = (user?.id ?? "anonymous") + ":" + subject;
  const [stored, setStored] = useState(() => initial(scope));
  const state = stored.scope === scope ? stored : initial(scope);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const inFlight = useRef(false),
    mounted = useRef(true);
  const [clock, setClock] = useState(Date.now());
  const labelId = useId();
  const update = (patch: Partial<BrowserState>) =>
    setStored((previous) => ({
      ...(previous.scope === scope ? previous : initial(scope)),
      ...patch,
      scope,
    }));
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const status = useQuery<AlfaStatus>({
    queryKey: ["alfa-catalogue", user?.id, "status"],
    queryFn: () => api(prefix + "/status"),
    enabled: authorized,
    retry: false,
    refetchInterval: (query) =>
      query.state.error
        ? false
        : query.state.data?.run && activeStates.has(query.state.data.run.state)
          ? 3000
          : false,
  });
  const filters = new URLSearchParams({
    subject,
    q: state.query,
    difficulty: state.difficulty,
    premium: state.premium,
    page: String(state.page),
    size: "25",
  });
  const problems = useQuery<AlfaPage>({
    queryKey: ["alfa-catalogue", user?.id, subject, filters.toString()],
    queryFn: () => api(prefix + "/problems?" + filters),
    enabled: authorized,
    retry: false,
  });
  const catalogueRevision = status.data
    ? `${status.data.catalogue.total}:${status.data.catalogue.updatedAt ?? ""}`
    : "";
  useEffect(() => {
    if (catalogueRevision)
      void client.invalidateQueries({
        queryKey: ["alfa-catalogue", user?.id, subject],
      });
  }, [catalogueRevision, client, user?.id, subject]);
  const run = status.data?.run;
  const active = Boolean(run && activeStates.has(run.state));
  const retryAt = run?.nextAttemptAt ? Date.parse(run.nextAttemptAt) : 0;
  const waitingForRetry = Number.isFinite(retryAt) && retryAt > clock;
  useEffect(() => {
    setClock(Date.now());
    if (!retryAt || retryAt <= Date.now()) return;
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.min(retryAt - Date.now() + 50, 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [retryAt]);
  const total = problems.data?.total ?? 0,
    pages = Math.max(1, Math.ceil(total / 25));
  useEffect(() => {
    if (problems.data && state.page >= pages) update({ page: pages - 1 });
  }, [problems.data, state.page, pages, scope]);
  const rows = problems.data?.items ?? [];
  const available = rows.filter((row) => !row.selectedInLibrary);
  const allVisible =
    available.length > 0 &&
    available.every((row) => state.selected.includes(row.id));
  const choose = (ids: string[], checked: boolean) => {
    const selected = checked
      ? [...new Set([...state.selected, ...ids])]
      : state.selected.filter((id) => !ids.includes(id));
    if (selected.length > 100) {
      setError("Select up to 100 staged problems for each draft import.");
      return;
    }
    setError("");
    update({ selected });
  };
  const mutate = async (
    path: string,
    body: unknown,
    message: string,
    after?: (value: unknown) => string | void,
  ) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const ownerScope = scope;
    try {
      const value = await api(path, "POST", body);
      let completedMessage = message;
      if (mounted.current && currentScope.current === ownerScope)
        completedMessage = after?.(value) || message;
      await client.invalidateQueries({
        queryKey: ["alfa-catalogue", user?.id],
      });
      await client.invalidateQueries({
        queryKey: [subject === "SQL" ? "admin-sql" : "admin-dsa"],
      });
      if (mounted.current && currentScope.current === ownerScope)
        setNotice(completedMessage);
    } catch (failure) {
      if (mounted.current && currentScope.current === ownerScope)
        setError(
          failure instanceof Error
            ? failure.message
            : "The request failed. Existing staged records and your selection were preserved.",
        );
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const importSelection = () => {
    const ids = [...state.selected];
    if (!ids.length || ids.length > 100) return;
    void mutate(
      prefix + "/import",
      { subject, ids },
      "Selected metadata was processed. Review the resulting library drafts before publishing.",
      (value) => {
        const result = value as ImportResult;
        setStored((previous) =>
          previous.scope === scope
            ? {
                ...previous,
                selected: previous.selected.filter((id) => !ids.includes(id)),
              }
            : previous,
        );
        return `${result.created} draft records created; ${result.unchanged} already in the library. Nothing was published automatically.`;
      },
    );
  };
  if (!authorized) return null;
  const sourceUrl = status.data?.sourceUrl
    ? safeLink(status.data.sourceUrl, ["github.com"])
    : undefined;
  const resume = run && (run.state === "FAILED" || run.state === "CANCELLED");
  return (
    <section className="alfa-catalogue" aria-labelledby={labelId}>
      <header className="alfa-heading">
        <div>
          <span className="alfa-eyebrow">
            <Globe2 size={12} />
            EXTERNAL METADATA SOURCE
          </span>
          <h2 id={labelId}>Alfa problem catalogue</h2>
          <p>
            Stage the source catalogue, then import reviewed {subject}{" "}
            selections as library drafts.
          </p>
        </div>
        {sourceUrl && (
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
            Source project
            <ArrowUpRight size={13} />
          </a>
        )}
      </header>
      {status.isPending ? (
        <Loading />
      ) : status.isError ? (
        <ErrorState error={status.error} retry={() => status.refetch()} />
      ) : (
        <>
          <div className="alfa-metrics" aria-label="Staged catalogue counts">
            {[
              ["Staged records", status.data.catalogue.total],
              ["DSA", status.data.catalogue.DSA],
              ["SQL", status.data.catalogue.SQL],
              ["LeetCode Premium", status.data.catalogue.premium],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <div className="alfa-sync">
            <div className="alfa-sync-copy">
              <span className={"alfa-run-state " + (active ? "is-active" : "")}>
                <i />
                {run
                  ? run.state.toLowerCase().replaceAll("_", " ")
                  : "Not started"}
              </span>
              <h3>
                {run
                  ? `${run.fetched.toLocaleString()} records fetched${run.expectedTotal === null ? "" : ` of ${run.expectedTotal.toLocaleString()}`}`
                  : "Build a staged catalogue"}
              </h3>
              <p>
                {run?.message ||
                  "Sync metadata from the configured public Alfa source. Statements, editorials and solution code are not imported."}
              </p>
              {run?.nextAttemptAt && (
                <small>
                  {run.state === "WAITING"
                    ? "Automatic retry after "
                    : "Retry available after "}
                  {learningDateTime(run.nextAttemptAt, user?.timezone)}
                </small>
              )}
              {run?.expectedTotal !== null &&
                run?.expectedTotal !== undefined &&
                run.expectedTotal > 0 && (
                  <progress
                    aria-label="Catalogue fetch progress"
                    value={Math.min(run.fetched, run.expectedTotal)}
                    max={run.expectedTotal}
                  />
                )}
            </div>
            <div className="alfa-sync-actions">
              <button
                type="button"
                disabled={busy || !status.data.canSync}
                onClick={() =>
                  void mutate(
                    prefix + "/sync",
                    run ? { restart: true } : {},
                    "Catalogue sync requested. Follow its recorded status below.",
                  )
                }
              >
                <RefreshCw size={14} />
                {run ? "Refresh staged catalogue" : "Sync Alfa catalogue"}
              </button>
              {resume && (
                <button
                  type="button"
                  disabled={busy || waitingForRetry}
                  onClick={() =>
                    void mutate(
                      prefix +
                        "/sync/" +
                        encodeURIComponent(run.id) +
                        "/resume",
                      {},
                      "Sync resume requested.",
                    )
                  }
                >
                  <Play size={13} />
                  Resume sync
                </button>
              )}
              {active && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void mutate(
                      prefix +
                        "/sync/" +
                        encodeURIComponent(run!.id) +
                        "/cancel",
                      {},
                      "Sync cancellation requested. Previously staged records are retained.",
                    )
                  }
                >
                  <Square size={12} />
                  Cancel sync
                </button>
              )}
              <button
                type="button"
                className="alfa-refresh-status"
                disabled={status.isFetching}
                onClick={() => status.refetch()}
              >
                Refresh sync status
              </button>
            </div>
          </div>
          <p className="alfa-source-note">
            {status.data.catalogue.updatedAt
              ? "Latest staged update: " +
                learningDateTime(
                  status.data.catalogue.updatedAt,
                  user?.timezone,
                ) +
                ". "
              : "No completed staged update yet. "}
            Staging never publishes learner content. A failed or cancelled sync
            keeps previously staged records.
          </p>
        </>
      )}
      <div className="alfa-library-heading">
        <div>
          <h3>Browse staged {subject} problems</h3>
          <p>
            Only selected rows become your drafts. LeetCode Premium requires
            separate third-party access.
          </p>
        </div>
        <span>{total.toLocaleString()} matching records</span>
      </div>
      <div className="alfa-filters">
        <label>
          <Search size={14} />
          <input
            type="search"
            aria-label="Search staged problems"
            value={state.query}
            placeholder="Search problem titles"
            onChange={(event) => update({ query: event.target.value, page: 0 })}
          />
        </label>
        <select
          aria-label="Staged difficulty"
          value={state.difficulty}
          onChange={(event) =>
            update({ difficulty: event.target.value, page: 0 })
          }
        >
          <option value="">All difficulties</option>
          {["Easy", "Medium", "Hard"].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <select
          aria-label="Staged access"
          value={state.premium}
          onChange={(event) =>
            update({
              premium: event.target.value as BrowserState["premium"],
              page: 0,
            })
          }
        >
          <option value="all">All LeetCode access</option>
          <option value="free">Free on LeetCode</option>
          <option value="premium">LeetCode Premium</option>
        </select>
        {Boolean(
          state.query || state.difficulty || state.premium !== "all",
        ) && (
          <button
            type="button"
            onClick={() =>
              update({ query: "", difficulty: "", premium: "all", page: 0 })
            }
          >
            <X size={12} />
            Clear filters
          </button>
        )}
      </div>
      <div className="alfa-selection">
        <span>
          <strong>{state.selected.length}</strong> selected across pages ·
          maximum 100
        </span>
        <div>
          {state.selected.length > 0 && (
            <button type="button" onClick={() => update({ selected: [] })}>
              Clear staged selection
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={busy || !state.selected.length}
            onClick={importSelection}
          >
            {busy ? (
              <LoaderCircle className="spin" size={14} />
            ) : (
              <ArrowDownToLine size={14} />
            )}
            Import selected as drafts
          </button>
        </div>
      </div>
      <FormError message={error} />
      {notice && (
        <p className="alfa-notice" role="status">
          {notice}
        </p>
      )}
      {problems.isPending ? (
        <Loading />
      ) : problems.isError ? (
        <ErrorState error={problems.error} retry={() => problems.refetch()} />
      ) : (
        <div
          className="alfa-table-scroll"
          role="region"
          aria-label="Staged Alfa problems"
          tabIndex={0}
        >
          <table>
            <caption className="sr-only">
              Staged external problem metadata. Importing creates administrator
              drafts, not published exercises.
            </caption>
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    aria-label="Select this page of staged problems"
                    disabled={!available.length}
                    checked={allVisible}
                    onChange={(event) =>
                      choose(
                        available.map((row) => row.id),
                        event.target.checked,
                      )
                    }
                  />
                </th>
                <th>Problem</th>
                <th>Difficulty</th>
                <th>Topic</th>
                <th>Source access</th>
                <th>Library</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={"Select staged " + row.title}
                      disabled={
                        row.selectedInLibrary ||
                        (!state.selected.includes(row.id) &&
                          state.selected.length >= 100)
                      }
                      checked={state.selected.includes(row.id)}
                      onChange={(event) =>
                        choose([row.id], event.target.checked)
                      }
                    />
                  </td>
                  <td>
                    <strong>{row.title}</strong>
                    <small>
                      {row.externalId} · {row.slug}
                    </small>
                    {safeLink(row.url, [
                      "leetcode.com",
                      "www.leetcode.com",
                    ]) && (
                      <a
                        href={row.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open on LeetCode
                        <ArrowUpRight size={11} />
                      </a>
                    )}
                  </td>
                  <td>
                    <span
                      className={
                        "alfa-difficulty " + row.difficulty.toLowerCase()
                      }
                    >
                      {row.difficulty}
                    </span>
                  </td>
                  <td>
                    {row.topic ||
                      row.tags.map((tag) => tag.name).join(", ") ||
                      "Uncategorized"}
                  </td>
                  <td>
                    {row.externalPremium ? (
                      <span
                        className="alfa-premium"
                        title="Requires separate LeetCode Premium access; Quavik passes do not unlock it."
                      >
                        <LockKeyhole size={11} />
                        LeetCode Premium
                      </span>
                    ) : (
                      <span>Free on LeetCode</span>
                    )}
                  </td>
                  <td>
                    {row.selectedInLibrary ? (
                      <span className="alfa-in-library">In library</span>
                    ) : (
                      <span>Not imported</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <div className="alfa-empty">
              <Database size={26} />
              <h4>No staged problems match</h4>
              <p>
                Change filters, or sync the catalogue to stage available
                metadata.
              </p>
            </div>
          )}
        </div>
      )}
      <nav className="alfa-pagination" aria-label="Staged catalogue pagination">
        <span>
          {total ? state.page * 25 + 1 : 0}–
          {Math.min((state.page + 1) * 25, total)} of {total.toLocaleString()}
        </span>
        <div>
          <button
            type="button"
            aria-label="Previous staged page"
            disabled={state.page === 0}
            onClick={() => update({ page: state.page - 1 })}
          >
            <ArrowLeft size={13} />
          </button>
          <span>
            Page {state.page + 1} of {pages}
          </span>
          <button
            type="button"
            aria-label="Next staged page"
            disabled={state.page + 1 >= pages}
            onClick={() => update({ page: state.page + 1 })}
          >
            <ArrowRight size={13} />
          </button>
        </div>
      </nav>
      <div className="alfa-footnote">
        <p>
          Imported metadata must be reviewed and published in the problem
          library. No external problem text, tests or solutions are copied into
          the learner workspace.
        </p>
        <Link
          to={
            "/admin?section=" +
            subject.toLowerCase() +
            "&" +
            (subject === "SQL" ? "sqlTab" : "dsaTab") +
            "=problems"
          }
        >
          Review {subject} library drafts
          <ArrowUpRight size={12} />
        </Link>
      </div>
    </section>
  );
}
