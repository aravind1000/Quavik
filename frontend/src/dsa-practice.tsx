import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Code2,
  Database,
  ExternalLink,
  Folder,
  FolderOpen,
  Layers3,
  LockKeyhole,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import { ErrorState, FormError, Loading, useAction, useSession } from "./ui";
import {
  dsaProblemDestination,
  dsaProgressLabel,
  dsaMatchesStatus,
  practiceSubjects,
  type PracticeSubject,
  type DsaFolder,
  type DsaFolderDetail,
  type DsaOverview,
  type DsaProblem,
  type DsaProblemPage,
  type DsaStatus,
} from "./dsa-types";
import { DsaCompanyPanels, DsaProgressPanel } from "./dsa-layout";
import { SqlLearningPackCard } from "./sql-layout";
import "./dsa-practice.css";
import "./dsa-layout.css";
import "./sql-layout.css";

type View = "problems" | "collections" | "companies";
const collectionPageSize = 6;
const progressChoices: [string, string][] = [
  ["", "All progress"],
  ["NOT_STARTED", "Not started"],
  ["SELF_COMPLETED", "Self-marked complete"],
  ["REVIEW", "Needs review"],
  ["VERIFIED", "Verified"],
];
const folderDestination = (folder: DsaFolder, subject: PracticeSubject) =>
  practiceSubjects[subject].basePath +
  (folder.company ? "/companies/" : "/folders/") +
  encodeURIComponent(folder.slug);
const nonnegative = (value: string | null) =>
  /^\d+$/.test(value ?? "") ? Math.min(Number(value), 100_000) : 0;

function Pagination({
  page,
  size,
  total,
  onPage,
  subject,
}: {
  page: number;
  size: number;
  total: number;
  onPage: (page: number) => void;
  subject: PracticeSubject;
}) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <nav className="dsa-pagination" aria-label={subject + " pagination"}>
      <span>
        {total ? page * size + 1 : 0}–{Math.min((page + 1) * size, total)} of{" "}
        {total}
      </span>
      <div>
        <button
          type="button"
          aria-label="Previous page"
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          <ArrowLeft size={13} />
        </button>
        <span>
          Page {Math.min(page + 1, pages)} of {pages}
        </span>
        <button
          type="button"
          aria-label="Next page"
          disabled={page + 1 >= pages}
          onClick={() => onPage(page + 1)}
        >
          <ArrowRight size={13} />
        </button>
      </div>
    </nav>
  );
}

function CollectionCard({
  folder,
  subject,
}: {
  folder: DsaFolder;
  subject: PracticeSubject;
}) {
  const SubjectIcon = subject === "SQL" ? Database : Code2;
  return (
    <article className="dsa-collection-card" aria-label={folder.title}>
      <div className="dsa-collection-art" aria-hidden="true">
        <div />
        <div />
        <span>
          {folder.company ? (
            <Building2 size={28} />
          ) : subject === "SQL" ? (
            <Database size={28} />
          ) : (
            <Layers3 size={28} />
          )}
        </span>
      </div>
      <div className="dsa-collection-copy">
        <div className="dsa-card-tags">
          <span>{folder.company ?? "Practice collection"}</span>
          {folder.illustrative && <span>Illustrative collection</span>}
          {folder.locked && (
            <span>
              <LockKeyhole size={11} />
              Max company practice
            </span>
          )}
        </div>
        <h2>
          <Link to={folderDestination(folder, subject)}>{folder.title}</Link>
        </h2>
        <p>{folder.summary}</p>
        <div className="dsa-collection-meta">
          <span>
            <SubjectIcon size={12} />
            {folder.problemCount}{" "}
            {folder.problemCount === 1 ? "problem" : "problems"}
          </span>
          <span>
            {folder.completedCount === null
              ? "Pass required"
              : `${folder.completedCount} complete`}
          </span>
        </div>
        <Link className="dsa-card-open" to={folderDestination(folder, subject)}>
          {folder.locked ? "View collection" : "Explore collection"}
          <ArrowUpRight size={14} />
        </Link>
      </div>
    </article>
  );
}

function ProblemTable({
  items,
  offset,
  onProgress,
  onBookmark,
  busy,
  subject,
}: {
  items: DsaProblem[];
  offset: number;
  onProgress: (item: DsaProblem, status: DsaStatus) => void;
  onBookmark: (item: DsaProblem) => void;
  busy: boolean;
  subject: PracticeSubject;
}) {
  const { user } = useSession();
  const SubjectIcon = subject === "SQL" ? Database : Code2;
  return (
    <div
      className="dsa-table-scroll"
      role="region"
      aria-label={subject + " problems"}
      tabIndex={0}
    >
      <table className="dsa-problem-table">
        <caption className="sr-only">
          Practice problems. Completion checkboxes record self-reported
          progress; verified acceptance is shown separately.
        </caption>
        <thead>
          <tr>
            <th scope="col">
              <Check size={13} />
              <span className="sr-only">Self-completed</span>
            </th>
            <th scope="col">Problem</th>
            <th scope="col">Difficulty</th>
            <th scope="col">Topic</th>
            <th scope="col">Progress</th>
            <th scope="col">Resources</th>
            <th scope="col">
              <Bookmark size={13} />
              <span className="sr-only">Bookmark</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => {
            const destination = dsaProblemDestination(item);
            const title =
              item.source === "ORIGINAL" ? (
                destination ? (
                  <Link to={destination}>{item.title}</Link>
                ) : (
                  <span>{item.title}</span>
                )
              ) : destination ? (
                <a href={destination} target="_blank" rel="noopener noreferrer">
                  {item.title}
                  <ArrowUpRight size={11} />
                </a>
              ) : (
                <span>{item.title}</span>
              );
            return (
              <tr key={item.id} data-problem-id={item.id}>
                <td>
                  <label className="dsa-completion-control">
                    <input
                      type="checkbox"
                      aria-label={"Mark " + item.title + " self-completed"}
                      title={
                        user
                          ? "Self-reported completion"
                          : "Sign in to save progress"
                      }
                      checked={
                        !item.versionChanged && item.status === "SELF_COMPLETED"
                      }
                      disabled={!user || busy}
                      onChange={(event) =>
                        onProgress(
                          item,
                          event.target.checked
                            ? "SELF_COMPLETED"
                            : "NOT_STARTED",
                        )
                      }
                    />
                  </label>
                </td>
                <td className="dsa-problem-title">
                  <span className="dsa-row-number">{offset + index + 1}.</span>
                  <div>
                    {title}
                    <small>
                      {item.source === "ORIGINAL"
                        ? "Original exercise"
                        : "External · LeetCode"}
                      {item.source === "LEETCODE" && item.externalPremium && (
                        <span
                          className="dsa-external-premium"
                          title="Requires separate LeetCode Premium access. Quavik passes do not unlock third-party content."
                        >
                          <LockKeyhole size={10} aria-hidden="true" />
                          LeetCode Premium
                          <span className="sr-only">
                            Separate third-party access; not included in Quavik
                            passes.
                          </span>
                        </span>
                      )}
                      {item.versionChanged && (
                        <span>Saved mark is from an earlier version</span>
                      )}
                    </small>
                  </div>
                </td>
                <td>
                  <span
                    className={
                      "dsa-difficulty " + item.difficulty.toLowerCase()
                    }
                  >
                    {item.difficulty}
                  </span>
                </td>
                <td>
                  <span className="dsa-topic" title={item.topic}>
                    {item.topic}
                  </span>
                </td>
                <td>
                  {item.verified ? (
                    <span className="dsa-verified">
                      <ShieldCheck size={12} />
                      Verified
                    </span>
                  ) : (
                    <select
                      aria-label={"Progress for " + item.title}
                      value={item.status}
                      disabled={!user || busy}
                      title={dsaProgressLabel(item)}
                      onChange={(event) =>
                        onProgress(item, event.target.value as DsaStatus)
                      }
                    >
                      <option value="NOT_STARTED">Not started</option>
                      <option value="SELF_COMPLETED">Self-marked</option>
                      <option value="REVIEW">Review</option>
                    </select>
                  )}
                </td>
                <td>
                  {destination ? (
                    item.source === "ORIGINAL" ? (
                      <Link
                        className="dsa-resource"
                        aria-label={"Open workspace for " + item.title}
                        to={destination}
                      >
                        <SubjectIcon size={15} />
                        <span>Workspace</span>
                      </Link>
                    ) : (
                      <a
                        className="dsa-resource"
                        aria-label={"Open " + item.title + " on LeetCode"}
                        href={destination}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={14} />
                        <span>LeetCode</span>
                      </a>
                    )
                  ) : (
                    <small className="dsa-muted">Unavailable</small>
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    className={
                      "dsa-bookmark " + (item.bookmarked ? "is-saved" : "")
                    }
                    aria-label={
                      (item.bookmarked ? "Remove bookmark for " : "Bookmark ") +
                      item.title
                    }
                    aria-pressed={item.bookmarked}
                    disabled={!user || busy}
                    onClick={() => onBookmark(item)}
                  >
                    <Bookmark
                      size={14}
                      fill={item.bookmarked ? "currentColor" : "none"}
                    />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function DsaPracticePage({
  subject = "DSA",
}: { subject?: PracticeSubject } = {}) {
  const config = practiceSubjects[subject];
  const namespace = subject.toLowerCase();
  const SubjectIcon = subject === "SQL" ? Database : Code2;
  const { user } = useSession();
  const action = useAction();
  const params = useParams<{ slug: string }>();
  const location = useLocation();
  const [sp, setSp] = useSearchParams();
  const isDsa = subject === "DSA";
  const [showTree, setShowTree] = useState(false);
  const tabsId = useId();
  const view: View = ["collections", "companies"].includes(sp.get("view") ?? "")
    ? (sp.get("view") as View)
    : "problems";
  const slug = params.slug ?? sp.get("folder") ?? "";
  const page = nonnegative(sp.get("page"));
  const size = [10, 20, 50].includes(Number(sp.get("size")))
    ? Number(sp.get("size"))
    : 10;
  const query = sp.get("q") ?? "";
  const topic = sp.get("topic") ?? "",
    difficulty = sp.get("difficulty") ?? "",
    status = sp.get("status") ?? "";
  const overview = useQuery({
    queryKey: [namespace, "overview", user?.id],
    queryFn: () => api<DsaOverview>(config.basePath + "/overview"),
  });
  const summary = overview.data?.folders.find((folder) => folder.slug === slug);
  const locked = Boolean(summary?.locked);
  const accessPending = Boolean(
    slug &&
    (overview.isPending ||
      ((!summary || summary.access === "COMPANY_PASS") && overview.isFetching)),
  );
  const detail = useQuery({
    queryKey: [namespace, "folder", user?.id, slug],
    queryFn: () =>
      api<DsaFolderDetail>(
        config.basePath + "/folders/" + encodeURIComponent(slug),
      ),
    enabled: Boolean(slug && overview.data && !locked && !accessPending),
  });
  const fields = new URLSearchParams({
    q: query,
    topic,
    difficulty,
    status,
    page: String(page),
    size: String(size),
  });
  const problems = useQuery({
    queryKey: [namespace, "problems", user?.id, fields.toString()],
    queryFn: () => api<DsaProblemPage>(config.basePath + "/problems?" + fields),
    enabled: !slug && view === "problems",
  });
  const set = (name: string, value: string, replace = false) => {
    const next = new URLSearchParams(sp);
    if (value) next.set(name, value);
    else next.delete(name);
    if (name !== "page") next.delete("page");
    setSp(next, { replace });
  };
  const clear = () => {
    const next = new URLSearchParams(sp);
    for (const key of ["q", "topic", "difficulty", "status", "section", "page"])
      next.delete(key);
    setSp(next);
  };
  const allFolderItems =
    detail.data?.sections.flatMap((section) => section.problems) ?? [];
  const selectedSection = sp.get("section") ?? "";
  const selectedItems = selectedSection
    ? (detail.data?.sections.find((section) => section.id === selectedSection)
        ?.problems ?? [])
    : allFolderItems;
  const filteredFolder = selectedItems.filter(
    (item) =>
      (!query || item.title.toLowerCase().includes(query.toLowerCase())) &&
      (!topic || item.topic === topic) &&
      (!difficulty || item.difficulty === difficulty) &&
      dsaMatchesStatus(item, status),
  );
  const folderCards = (overview.data?.folders ?? []).filter(
    (folder) =>
      (view === "companies" ? Boolean(folder.company) : !folder.company) &&
      (!query ||
        [folder.title, folder.summary, folder.company ?? ""].some((value) =>
          value.toLowerCase().includes(query.toLowerCase()),
        )),
  );
  const tableMode = Boolean(slug) || view === "problems";
  const total = tableMode
    ? slug
      ? filteredFolder.length
      : (problems.data?.total ?? 0)
    : folderCards.length;
  const pageSize = tableMode ? size : collectionPageSize;
  const lastPage = Math.max(0, Math.ceil(total / pageSize) - 1);
  const loaded = slug
    ? !accessPending && !locked && Boolean(detail.data)
    : view === "problems"
      ? Boolean(problems.data)
      : Boolean(overview.data);
  useEffect(() => {
    if (loaded && page > lastPage) {
      const next = new URLSearchParams(sp);
      if (lastPage) next.set("page", String(lastPage));
      else next.delete("page");
      setSp(next, { replace: true });
    }
  }, [loaded, page, lastPage, sp, setSp]);
  const currentItems = slug
    ? filteredFolder.slice(page * size, (page + 1) * size)
    : (problems.data?.items ?? []);
  const statistics = overview.data?.counts;
  const protectedError =
    detail.error instanceof ApiError &&
    [401, 403].includes(detail.error.status);
  const needsPass = locked || protectedError;
  const busy = action.busy;
  const progress = (problem: DsaProblem, next: DsaStatus) => {
    void action.run(
      config.basePath +
        "/problems/" +
        encodeURIComponent(problem.id) +
        "/progress",
      "POST",
      { status: next },
      next === "SELF_COMPLETED"
        ? "Self-reported completion saved"
        : "Progress saved",
    );
  };
  const bookmark = (problem: DsaProblem) => {
    void action.run(
      config.basePath +
        "/problems/" +
        encodeURIComponent(problem.id) +
        "/bookmark",
      "PUT",
      { bookmarked: !problem.bookmarked },
      problem.bookmarked ? "Bookmark removed" : "Bookmark saved",
    );
  };
  const viewTabs = (
    <div className="dsa-view-tabs" aria-label="Practice views">
      {(
        [
          ["problems", "All problems", SubjectIcon],
          ["collections", "Collections", Layers3],
          ["companies", "Company questions", Building2],
        ] as const
      ).map(([key, label, Icon]) => (
        <button
          key={key}
          type="button"
          className={view === key ? "is-active" : ""}
          aria-pressed={view === key}
          onClick={() => set("view", key)}
        >
          <Icon size={14} />
          {label}
        </button>
      ))}
    </div>
  );
  const collectionTree = (
    <aside
      className="dsa-collection-tree"
      aria-label={subject + " collections"}
    >
      <button
        type="button"
        className="dsa-tree-heading"
        aria-expanded={showTree}
        aria-controls={tabsId + "-tree"}
        onClick={() => setShowTree(!showTree)}
      >
        <span>
          <FolderOpen size={14} />
          Collections
        </span>
        <ChevronDown size={13} />
      </button>
      <nav
        id={tabsId + "-tree"}
        aria-label="Collection navigation"
        hidden={!showTree}
        inert={!showTree || undefined}
      >
        {!isDsa && !slug && viewTabs}
        <Link
          to={config.basePath}
          className={!slug && view === "problems" ? "is-active" : ""}
        >
          <SubjectIcon size={13} />
          All problems<span>{statistics?.total ?? "—"}</span>
        </Link>
        {(overview.data?.folders ?? []).map((folder) => (
          <Link
            key={folder.slug}
            to={folderDestination(folder, subject)}
            className={slug === folder.slug ? "is-active" : ""}
            aria-current={slug === folder.slug ? "page" : undefined}
          >
            <Folder size={13} />
            <span>{folder.title}</span>
            {folder.locked ? (
              <LockKeyhole size={11} />
            ) : (
              <small>{folder.problemCount}</small>
            )}
          </Link>
        ))}
      </nav>
      <div className="dsa-tree-foot">
        <ShieldCheck size={14} />
        <span>Original practice. Clear evidence.</span>
      </div>
    </aside>
  );
  return (
    <div
      className={
        "lr-dsa practice-overview" +
        (isDsa ? " dsa-overview" : " lr-sql sql-overview")
      }
      data-subject={subject}
    >
      <div className="dsa-main-column">
        <div className="dsa-overview-top">
          <header className="dsa-heading">
            <div>
              <span className="dsa-eyebrow">{"Practice / " + subject}</span>
              <h1>{config.title}</h1>
              <p>
                {isDsa
                  ? "Build your problem-solving skills with practice organised by topic and pattern. Work through original exercises, revisit difficult problems, and prepare for your next interview."
                  : "Put your SQL knowledge into practice with joins, aggregation, subqueries, and window functions. Write precise queries, check your reasoning, and prepare for technical interviews."}
              </p>
            </div>
            {isDsa && !slug && viewTabs}
            {isDsa && (
              <Link className="dsa-heading-link" to="/prep">
                Explore the roadmap
                <ArrowUpRight size={14} />
              </Link>
            )}
          </header>
          <DsaProgressPanel
            subject={subject}
            data={overview.data}
            authenticated={Boolean(user)}
          />
        </div>
        <div className="dsa-metric-note">
          <CircleHelp size={13} />
          <span>
            Completion combines current self-marks and verified solutions. Local
            runs do not award verified completion.
          </span>
        </div>
        {overview.isError ? (
          <ErrorState error={overview.error} retry={() => overview.refetch()} />
        ) : (
          <>
            <div className="dsa-main-layout">
              <section className="dsa-content" aria-label="Practice library">
                {slug ? (
                  <div className="dsa-folder-heading">
                    <Link
                      to={
                        config.basePath +
                        "?view=" +
                        (location.pathname.includes("/companies/")
                          ? "companies"
                          : "collections")
                      }
                    >
                      <ArrowLeft size={12} />
                      All collections
                    </Link>
                    <div>
                      <FolderOpen size={22} />
                      <div>
                        <h2>
                          {summary?.title ?? detail.data?.title ?? "Collection"}
                        </h2>
                        <p>{summary?.summary ?? detail.data?.summary}</p>
                      </div>
                      {summary?.company && (
                        <span className="dsa-curated-label">Admin-curated</span>
                      )}
                    </div>
                  </div>
                ) : null}
                {accessPending ? (
                  <Loading />
                ) : needsPass ? (
                  <div className="dsa-upgrade">
                    <span className="dsa-upgrade-icon">
                      <LockKeyhole size={27} />
                    </span>
                    <span className="dsa-eyebrow">QUAVIK MAX</span>
                    <h2>Go deeper with curated company practice.</h2>
                    <p>
                      Quavik Max includes this collection’s problem list.
                      Collection membership and protected resources stay private
                      until access is granted.
                    </p>
                    <Link className="button primary" to="/pricing#company-pass">
                      Explore Max company practice
                      <ArrowUpRight size={14} />
                    </Link>
                    <small>
                      Admin-curated practice does not claim that a company asked
                      these questions.
                    </small>
                  </div>
                ) : (
                  <>
                    <div className="dsa-filters">
                      <label className="dsa-search">
                        <Search size={14} />
                        <input
                          type="search"
                          aria-label={
                            tableMode
                              ? "Search " + subject + " problems"
                              : "Search collections"
                          }
                          placeholder={
                            tableMode
                              ? "Search problem titles"
                              : "Search collections"
                          }
                          value={query}
                          onChange={(event) =>
                            set("q", event.target.value, true)
                          }
                        />
                      </label>
                      {tableMode && (
                        <>
                          <select
                            aria-label="Topic"
                            value={topic}
                            onChange={(event) =>
                              set("topic", event.target.value)
                            }
                          >
                            <option value="">All topics</option>
                            {(overview.data?.filterOptions?.topics ?? []).map(
                              (value) => (
                                <option key={value}>{value}</option>
                              ),
                            )}
                          </select>
                          <select
                            aria-label="Difficulty"
                            value={difficulty}
                            onChange={(event) =>
                              set("difficulty", event.target.value)
                            }
                          >
                            <option value="">All difficulties</option>
                            {(
                              overview.data?.filterOptions?.difficulties ?? [
                                "Easy",
                                "Medium",
                                "Hard",
                              ]
                            ).map((value) => (
                              <option key={value}>{value}</option>
                            ))}
                          </select>
                          <select
                            aria-label="Progress"
                            value={status}
                            onChange={(event) =>
                              set("status", event.target.value)
                            }
                          >
                            {progressChoices.map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </>
                      )}
                      {Boolean(query || topic || difficulty || status) && (
                        <button
                          type="button"
                          className="dsa-clear"
                          onClick={clear}
                        >
                          <X size={12} />
                          Clear filters
                        </button>
                      )}
                    </div>
                    {slug && detail.data && detail.data.sections.length > 1 && (
                      <div
                        className="dsa-section-links"
                        aria-label="Collection sections"
                      >
                        <button
                          type="button"
                          aria-pressed={!selectedSection}
                          onClick={() => set("section", "")}
                        >
                          All sections<span>{allFolderItems.length}</span>
                        </button>
                        {detail.data.sections.map((section) => (
                          <button
                            key={section.id}
                            type="button"
                            aria-pressed={selectedSection === section.id}
                            onClick={() => set("section", section.id)}
                          >
                            {section.title}
                            <span>{section.problems.length}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {(view === "companies" || summary?.company) && (
                      <p className="dsa-curation-note">
                        <Building2 size={13} />
                        These are admin-curated collections, not reports of
                        company interview frequency.
                      </p>
                    )}
                    <FormError message={action.error} />
                    {tableMode ? (
                      <div className="dsa-table-card">
                        <div className="dsa-table-top">
                          <strong>
                            {total} {total === 1 ? "problem" : "problems"}
                          </strong>
                          <span>
                            {user
                              ? "Your private progress"
                              : "Browse freely · save with an account"}
                          </span>
                          <label>
                            Rows
                            <select
                              aria-label="Problems per page"
                              value={size}
                              onChange={(event) =>
                                set("size", event.target.value)
                              }
                            >
                              {[10, 20, 50].map((value) => (
                                <option key={value}>{value}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        {(slug ? detail.isPending : problems.isPending) ? (
                          <Loading />
                        ) : (slug ? detail.isError : problems.isError) ? (
                          <ErrorState
                            error={slug ? detail.error : problems.error}
                            retry={() =>
                              slug ? detail.refetch() : problems.refetch()
                            }
                          />
                        ) : !currentItems.length ? (
                          <div className="dsa-empty">
                            <Search size={25} />
                            <h3>No matching problems</h3>
                            <p>Try another topic or clear your filters.</p>
                            <button type="button" onClick={clear}>
                              Clear filters
                            </button>
                          </div>
                        ) : (
                          <ProblemTable
                            subject={subject}
                            items={currentItems}
                            offset={page * size}
                            onProgress={progress}
                            onBookmark={bookmark}
                            busy={busy}
                          />
                        )}
                        <Pagination
                          subject={subject}
                          page={page}
                          size={size}
                          total={total}
                          onPage={(value) => set("page", String(value))}
                        />
                      </div>
                    ) : overview.isPending ? (
                      <Loading />
                    ) : !folderCards.length ? (
                      <div className="dsa-empty">
                        <Folder size={25} />
                        <h2>No matching collections</h2>
                        <p>
                          Try another search. Only published collections appear
                          here.
                        </p>
                        <button type="button" onClick={clear}>
                          Clear filters
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="dsa-collection-grid">
                          {folderCards
                            .slice(
                              page * collectionPageSize,
                              (page + 1) * collectionPageSize,
                            )
                            .map((folder) => (
                              <CollectionCard
                                key={folder.slug}
                                folder={folder}
                                subject={subject}
                              />
                            ))}
                        </div>
                        <Pagination
                          subject={subject}
                          page={page}
                          size={collectionPageSize}
                          total={folderCards.length}
                          onPage={(value) => set("page", String(value))}
                        />
                      </>
                    )}
                  </>
                )}
              </section>
            </div>
            {overview.data && (
              <div className="dsa-bottom-note">
                <span>
                  <SubjectIcon size={13} />
                  {overview.data.counts.original} original exercises ·{" "}
                  {overview.data.counts.external} external links
                </span>
                <details>
                  <summary>
                    External catalogue availability
                    <ChevronRight size={12} />
                  </summary>
                  <p>{overview.data.source.message}</p>
                  <p>
                    External problem statements and editorial content remain on
                    their attributed source.
                  </p>
                </details>
              </div>
            )}
          </>
        )}
      </div>
      {isDsa && (
        <aside
          className="practice-resource-rail dsa-company-rail"
          aria-label="Company practice"
        >
          <DsaCompanyPanels data={overview.data} pending={overview.isPending} />
          {collectionTree}
        </aside>
      )}
      {!isDsa && (
        <aside
          className="practice-resource-rail sql-practice-rail"
          aria-label="SQL practice resources"
        >
          <SqlLearningPackCard />
          {collectionTree}
        </aside>
      )}
    </div>
  );
}

export function SqlPracticePage() {
  return <DsaPracticePage subject="SQL" />;
}
