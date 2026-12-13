import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Database,
  Eye,
  FileInput,
  FolderPlus,
  FolderTree,
  Globe2,
  Layers3,
  Link2,
  LockKeyhole,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import { AlfaCatalogue } from "./alfa-catalogue";
import {
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  useSession,
  useUnsaved,
} from "./ui";
import {
  addProblems,
  buildImport,
  emptyFolder,
  emptyProblem,
  folderBody,
  folderErrors,
  leetCodeUrl,
  move,
  priceMinor,
  problemBody,
  problemErrors,
  restoreDraft,
  studioConfig,
  type DsaFolder,
  type DsaImportResult,
  type DsaProblem,
  type DsaProduct,
  type DsaSection,
  type StudioSubject,
} from "./admin-dsa-model";
import "./admin-dsa.css";

type Collection<T> = { items: T[] };
const SubjectContext = createContext<StudioSubject>("DSA");
const useSubject = () => studioConfig(useContext(SubjectContext));
const tabs = [
  { id: "problems", label: "Problems", icon: Database },
  { id: "collections", label: "Collections", icon: FolderTree },
  { id: "product", label: "Company pass", icon: Building2 },
  { id: "sources", label: "Import sources", icon: FileInput },
] as const;
type Tab = (typeof tabs)[number]["id"];
function useDsaQuery<T>(name: string, path?: string) {
  const { user } = useSession();
  const config = useSubject();
  return useQuery<T>({
    queryKey: [config.namespace, user?.id, name],
    queryFn: () => api<T>(path ?? config.api + "/" + name),
    enabled: user?.role === "ADMIN",
    retry: false,
  });
}
function useMutation() {
  const client = useQueryClient();
  const config = useSubject();
  const invalidate = (path: string) =>
    path.endsWith("/product")
      ? Promise.all(
          ["admin-dsa", "admin-sql"].map((namespace) =>
            client.invalidateQueries({ queryKey: [namespace] }),
          ),
        )
      : client.invalidateQueries({ queryKey: [config.namespace] });
  const pending = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const run = async <T,>(
    path: string,
    method: string,
    body: unknown,
    message: string,
    saved?: (value: T) => void,
  ) => {
    if (pending.current) return undefined;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<T>(path, method, body);
      saved?.(result);
      await invalidate(path);
      setNotice(message);
      return result;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The request did not complete. Your draft remains open.",
      );
      if (failure instanceof ApiError && failure.status === 409)
        await invalidate(path);
      return undefined;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    notice,
    run,
    clear: () => {
      setError("");
      setNotice("");
    },
  };
}
function useDraft<T>(name: string, original: T) {
  const { user } = useSession();
  const config = useSubject();
  const key = `${config.namespace}:${user?.id ?? "anonymous"}:${name}`;
  const [initial] = useState(() => {
    try {
      return restoreDraft(sessionStorage.getItem(key), name, original);
    } catch {
      return {
        draft: structuredClone(original),
        baseline: structuredClone(original),
        warning:
          "Browser session storage is unavailable. Save before leaving this editor.",
      };
    }
  });
  const [state, setState] = useState<{ draft: T; baseline: T }>(initial);
  const latest = useRef(state);
  latest.current = state;
  const [storageError, setStorageError] = useState(initial.warning);
  const store = (next: { draft: T; baseline: T }) => {
    latest.current = next;
    setState(next);
    try {
      const raw = JSON.stringify(next);
      if (
        raw.length > 1048576 ||
        new TextEncoder().encode(raw).byteLength > 1048576
      )
        throw new Error("draft size");
      sessionStorage.setItem(key, raw);
      setStorageError("");
    } catch {
      setStorageError(
        "This browser could not retain the session draft. Save it before leaving this editor.",
      );
    }
  };
  const set = (value: T | ((previous: T) => T)) =>
    store({
      ...latest.current,
      draft:
        typeof value === "function"
          ? (value as (previous: T) => T)(latest.current.draft)
          : value,
    });
  const reset = (value: T) =>
    store({ draft: structuredClone(value), baseline: structuredClone(value) });
  const clear = () => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      setStorageError(
        "The new-item draft could not be cleared. Check its stable ID before creating another item.",
      );
    }
  };
  return { ...state, set, reset, clear, storageError };
}
function Messages({
  errors = [],
  error,
  notice,
}: {
  errors?: string[];
  error?: string;
  notice?: string;
}) {
  return (
    <>
      <FormError message={error ?? ""} />
      {errors.length > 0 && (
        <div className="dsa-validation" role="alert">
          <strong>Review these fields</strong>
          <ul>
            {errors.map((message, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      {notice && (
        <p className="dsa-notice" role="status">
          <CheckCircle2 size={16} />
          {notice}
        </p>
      )}
    </>
  );
}
function Status({
  value,
}: {
  value: Pick<DsaProblem, "publication" | "version" | "liveVersion">;
}) {
  return (
    <span className={"dsa-status status-" + value.publication.toLowerCase()}>
      {value.publication.toLowerCase()}
      <small>
        v{value.version}
        {value.liveVersion && value.liveVersion !== value.version
          ? ` · live v${value.liveVersion}`
          : ""}
      </small>
    </span>
  );
}
function Edition({
  dirty,
  stale,
  version,
  reload,
}: {
  dirty: boolean;
  stale: boolean;
  version: number;
  reload: () => void;
}) {
  return (
    <>
      <span className={"dsa-edition " + (dirty ? "is-dirty" : "")}>
        <i />
        {dirty
          ? "Unsaved session draft"
          : version
            ? `Saved edition · v${version}`
            : "New draft"}
      </span>
      {stale && (
        <div className="dsa-validation">
          <strong>A newer saved version exists.</strong>
          <p>
            Your edits remain here. Load the latest saved edition before
            applying changes.
          </p>
          <button
            type="button"
            onClick={() => {
              if (
                !dirty ||
                window.confirm(
                  "Replace this local draft with the latest saved edition?",
                )
              )
                reload();
            }}
          >
            <RefreshCw size={14} />
            Reload saved edition
          </button>
        </div>
      )}
    </>
  );
}
function PanelTitle({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="dsa-panel-title">
      <div>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>
      {children}
    </header>
  );
}
function useMerge() {
  const { user } = useSession();
  const config = useSubject();
  const client = useQueryClient();
  return <T extends { id?: string; slug?: string }>(kind: string, value: T) =>
    client.setQueryData<Collection<T>>(
      [config.namespace, user?.id, kind],
      (previous) => ({
        items: [
          ...(previous?.items ?? []).filter(
            (item) => (item.id ?? item.slug) !== (value.id ?? value.slug),
          ),
          value,
        ],
      }),
    );
}

export function AdminDsaStudio() {
  return <AdminSubjectStudio subject="DSA" />;
}
export function AdminSqlStudio() {
  return <AdminSubjectStudio subject="SQL" />;
}
function AdminSubjectStudio({ subject }: { subject: StudioSubject }) {
  const { user } = useSession();
  return (
    <SubjectContext.Provider value={subject}>
      <SubjectStudio key={`${subject}:${user?.id ?? "anonymous"}`} />
    </SubjectContext.Provider>
  );
}
function SubjectStudio() {
  const config = useSubject();
  const [params, setParams] = useSearchParams();
  const active = tabs.some((tab) => tab.id === params.get(config.tabParam))
    ? (params.get(config.tabParam) as Tab)
    : "problems";
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const problems = useDsaQuery<Collection<DsaProblem>>("problems"),
    folders = useDsaQuery<Collection<DsaFolder>>("folders");
  const change = (tab: Tab) => {
    const next = new URLSearchParams(params);
    next.set(config.tabParam, tab);
    setParams(next);
  };
  const items = problems.data?.items ?? [],
    collections = folders.data?.items ?? [];
  return (
    <div className="dsa-studio" data-subject={config.subject}>
      <header className="dsa-hero">
        <div>
          <span className="dsa-eyebrow">
            <Layers3 size={14} />
            LIBRARY OPERATIONS
          </span>
          <h1>{config.subject} Studio</h1>
          <p>
            A thoughtful problem library. Collections with a clear learning
            order.
          </p>
        </div>
        <Link to={"/" + config.slug}>
          <Eye size={16} />
          Open learner catalogue
          <ArrowUpRight size={14} />
        </Link>
      </header>
      <div
        className="dsa-metrics"
        aria-label={config.subject + " administration counts"}
      >
        {[
          ["Problem records", items.length],
          ["Collections", collections.length],
          [
            "Draft editions",
            [...items, ...collections].filter(
              (item) =>
                item.publication === "DRAFT" || item.hasUnpublishedChanges,
            ).length,
          ],
          [
            "Company collections",
            collections.filter((item) => item.company).length,
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div
        className="dsa-tabs"
        role="tablist"
        aria-label={config.subject + " management"}
      >
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={config.slug + "-tab-" + tab.id}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            aria-controls={config.slug + "-panel-" + tab.id}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => change(tab.id)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % tabs.length
                  : event.key === "ArrowLeft"
                    ? (index + tabs.length - 1) % tabs.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? tabs.length - 1
                        : null;
              if (next !== null) {
                event.preventDefault();
                change(tabs[next].id);
                buttons.current[next]?.focus();
              }
            }}
          >
            <tab.icon size={16} />
            {tab.label}
          </button>
        ))}
      </div>
      {problems.isError && (
        <ErrorState error={problems.error} retry={() => problems.refetch()} />
      )}
      {folders.isError && (
        <ErrorState error={folders.error} retry={() => folders.refetch()} />
      )}
      <section
        className="dsa-tabpanel"
        role="tabpanel"
        id={config.slug + "-panel-problems"}
        aria-labelledby={config.slug + "-tab-problems"}
        hidden={active !== "problems"}
      >
        {problems.isPending ? (
          <Loading />
        ) : (
          <ProblemsPanel items={items} folders={collections} />
        )}
      </section>
      <section
        className="dsa-tabpanel"
        role="tabpanel"
        id={config.slug + "-panel-collections"}
        aria-labelledby={config.slug + "-tab-collections"}
        hidden={active !== "collections"}
      >
        {folders.isPending ? (
          <Loading />
        ) : (
          <CollectionsPanel items={collections} problems={items} />
        )}
      </section>
      <section
        className="dsa-tabpanel"
        role="tabpanel"
        id={config.slug + "-panel-product"}
        aria-labelledby={config.slug + "-tab-product"}
        hidden={active !== "product"}
      >
        <CompanyProduct />
      </section>
      <section
        className="dsa-tabpanel"
        role="tabpanel"
        id={config.slug + "-panel-sources"}
        aria-labelledby={config.slug + "-tab-sources"}
        hidden={active !== "sources"}
      >
        <ImportSources />
      </section>
    </div>
  );
}

function ProblemsPanel({
  items,
  folders,
}: {
  items: DsaProblem[];
  folders: DsaFolder[];
}) {
  const config = useSubject();
  const generation = useRef(0),
    editorGeneration = generation.current;
  const [search, setSearch] = useState(""),
    [source, setSource] = useState("ALL"),
    [selected, select] = useState<string | null>(null),
    [creating, setCreating] = useState(false);
  const [checked, setChecked] = useState<string[]>([]),
    [folderId, setFolderId] = useState(""),
    [sectionId, setSectionId] = useState("");
  const action = useMutation(),
    merge = useMerge();
  const visible = items.filter(
    (item) =>
      (source === "ALL" || item.source === source) &&
      `${item.id} ${item.title} ${item.topic}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const item = items.find((row) => row.id === selected),
    folder = folders.find((row) => row.slug === folderId);
  const alreadyIncluded = new Set(
    folder?.sections.flatMap((section) => section.problemIds) ?? [],
  );
  const newMemberships = checked.filter((id) => !alreadyIncluded.has(id));
  return (
    <>
      <PanelTitle
        title="Problem library"
        description="Original exercise references and external problem links. No copied statements or solutions."
      >
        <button
          className="primary"
          type="button"
          onClick={() => {
            generation.current++;
            select(null);
            setCreating(true);
          }}
        >
          <Plus size={15} />
          New problem
        </button>
      </PanelTitle>
      <div className="dsa-toolbar">
        <label className="dsa-search">
          <Search size={16} />
          <input
            type="search"
            aria-label={`Search ${config.subject} problems`}
            placeholder="Search title, ID or topic"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="dsa-filter">
          <span>Source</span>
          <select
            aria-label="Filter problem source"
            value={source}
            onChange={(event) => setSource(event.target.value)}
          >
            <option value="ALL">All sources</option>
            <option value="ORIGINAL">Original exercises</option>
            <option value="LEETCODE">LeetCode links</option>
          </select>
        </label>
        <span className="dsa-count">
          {visible.length} of {items.length} records
        </span>
      </div>
      {checked.length > 0 && (
        <div className="dsa-bulk" aria-label="Selected problem actions">
          <strong>{checked.length} selected</strong>
          <select
            aria-label="Target collection"
            value={folderId}
            onChange={(event) => {
              setFolderId(event.target.value);
              setSectionId("");
            }}
          >
            <option value="">Choose collection</option>
            {folders.map((row) => (
              <option key={row.slug} value={row.slug}>
                {row.title}
              </option>
            ))}
          </select>
          <select
            aria-label="Target collection section"
            value={sectionId}
            onChange={(event) => setSectionId(event.target.value)}
            disabled={!folder}
          >
            <option value="">Choose section</option>
            {folder?.sections.map((section) => (
              <option key={section.id} value={section.id}>
                {section.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={
              action.busy || !folder || !sectionId || !newMemberships.length
            }
            onClick={async () => {
              if (!folder) return;
              const sections = addProblems(folder.sections, sectionId, checked);
              const added =
                sections.flatMap((section) => section.problemIds).length -
                folder.sections.flatMap((section) => section.problemIds).length;
              if (!added) return;
              await action.run<DsaFolder>(
                config.api + "/folders/" + folder.slug,
                "PUT",
                {
                  ...folderBody({ ...folder, sections }),
                  expectedVersion: folder.version,
                },
                `Added ${added} problems to a collection draft. Publish the collection separately.`,
                (value) => {
                  merge("folders", value);
                  setChecked([]);
                },
              );
            }}
          >
            <FolderPlus size={15} />
            Add to collection draft
          </button>
          <button type="button" onClick={() => setChecked([])}>
            Clear selection
          </button>
          {folder && !newMemberships.length && (
            <span>These selected problems are already in this collection.</span>
          )}
        </div>
      )}
      <Messages error={action.error} notice={action.notice} />
      <div className={"dsa-split " + (creating || item ? "has-editor" : "")}>
        <section
          className="dsa-library"
          aria-label={config.subject + " problem library"}
        >
          <header>
            <label className="dsa-check">
              <input
                type="checkbox"
                aria-label="Select all matching problems"
                disabled={!visible.length}
                checked={
                  !!visible.length &&
                  visible.every((row) => checked.includes(row.id))
                }
                onChange={(event) =>
                  setChecked(
                    event.target.checked
                      ? [
                          ...new Set([
                            ...checked,
                            ...visible.map((row) => row.id),
                          ]),
                        ]
                      : checked.filter(
                          (id) => !visible.some((row) => row.id === id),
                        ),
                  )
                }
              />
              <span>Select matching</span>
            </label>
            <span>Latest saved editions</span>
          </header>
          {visible.length ? (
            visible.map((row) => (
              <article
                key={row.id}
                className={
                  "dsa-problem-row " +
                  (row.id === selected && !creating ? "is-selected" : "")
                }
              >
                <input
                  type="checkbox"
                  aria-label={"Select problem " + row.title}
                  checked={checked.includes(row.id)}
                  onChange={(event) =>
                    setChecked(
                      event.target.checked
                        ? [...checked, row.id]
                        : checked.filter((id) => id !== row.id),
                    )
                  }
                />
                <button
                  type="button"
                  className="dsa-record-open"
                  onClick={() => {
                    generation.current++;
                    select(row.id);
                    setCreating(false);
                  }}
                >
                  <span className="dsa-record-title">
                    {row.source === "ORIGINAL" ? (
                      <Database size={15} />
                    ) : (
                      <Link2 size={15} />
                    )}
                    <strong>{row.title}</strong>
                  </span>
                  <span>
                    {row.topic}
                    <i>·</i>
                    {row.difficulty}
                    <i>·</i>
                    {row.minutes} min
                  </span>
                  <small>
                    {row.source === "ORIGINAL"
                      ? "Original exercise"
                      : "External problem metadata"}{" "}
                    · {row.id}
                  </small>
                </button>
                <Status value={row} />
              </article>
            ))
          ) : (
            <Empty title="No matching problem records">
              Change the search or add an original reference or external link.
            </Empty>
          )}
        </section>
        {creating || item ? (
          <ProblemEditor
            key={creating ? "new-problem" : item!.id}
            original={item ?? emptyProblem()}
            saved={(value) => {
              merge("problems", value);
              if (generation.current === editorGeneration) {
                generation.current++;
                select(value.id);
                setCreating(false);
              }
            }}
          />
        ) : (
          <div className="dsa-editor-empty">
            <Database size={35} />
            <h3>A place for the details.</h3>
            <p>Select a problem to edit its metadata or create a new draft.</p>
          </div>
        )}
      </div>
    </>
  );
}

function ProblemEditor({
  original,
  saved,
}: {
  original: DsaProblem;
  saved: (value: DsaProblem) => void;
}) {
  const config = useSubject();
  const state = useDraft("problem:" + (original.id || "new"), original),
    action = useMutation();
  const draft = state.draft,
    errors = problemErrors(draft, config.subject),
    dirty =
      JSON.stringify(problemBody(draft)) !==
      JSON.stringify(problemBody(state.baseline)),
    stale = state.baseline.version !== original.version;
  const [showErrors, setShowErrors] = useState(false),
    [preview, setPreview] = useState(false);
  const catalogue = useDsaQuery<{ items: { id: string; title: string }[] }>(
    "original-catalogue",
    `/catalogue?kind=${config.subject}&size=100`,
  );
  useUnsaved(dirty);
  const field = <K extends keyof DsaProblem>(key: K, value: DsaProblem[K]) =>
    state.set((previous) => ({ ...previous, [key]: value }));
  const accept = (value: DsaProblem) => {
    state.reset(value);
    if (!original.version) state.clear();
    saved(value);
  };
  return (
    <section className="dsa-editor" aria-label="Problem metadata editor">
      <header>
        <div>
          <span className="dsa-eyebrow">
            {original.version ? "VERSIONED METADATA" : "NEW PROBLEM"}
          </span>
          <h3>
            {original.version ? original.title : "Create a problem record"}
          </h3>
        </div>
        <Edition
          dirty={dirty}
          stale={stale}
          version={state.baseline.version}
          reload={() => state.reset(original)}
        />
      </header>
      <Messages
        errors={showErrors ? errors : []}
        error={state.storageError || action.error}
        notice={action.notice}
      />
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setShowErrors(true);
          if (errors.length || stale) return;
          await action.run<DsaProblem>(
            config.api +
              "/problems" +
              (original.version ? "/" + original.id : ""),
            original.version ? "PUT" : "POST",
            {
              ...problemBody(draft),
              ...(original.version
                ? { expectedVersion: state.baseline.version }
                : {}),
            },
            "Metadata saved as a draft edition. Publish it when it is ready.",
            accept,
          );
        }}
      >
        <fieldset disabled={action.busy}>
          <Field label="Problem title">
            <input
              required
              maxLength={200}
              value={draft.title}
              onChange={(event) => field("title", event.target.value)}
            />
          </Field>
          <div className="dsa-form-grid">
            <Field label="Problem ID" hint="Stable links use this ID.">
              <input
                required
                readOnly={!!original.version}
                maxLength={100}
                value={draft.id}
                onChange={(event) => field("id", event.target.value)}
              />
            </Field>
            <Field label="Problem source">
              <select
                value={draft.source}
                onChange={(event) =>
                  state.set((previous) => ({
                    ...previous,
                    source: event.target.value as DsaProblem["source"],
                    externalPremium:
                      event.target.value === "ORIGINAL"
                        ? false
                        : previous.externalPremium,
                  }))
                }
              >
                <option value="LEETCODE">LeetCode link</option>
                <option value="ORIGINAL">Original exercise</option>
              </select>
            </Field>
          </div>
          {draft.source === "LEETCODE" ? (
            <>
              <Field
                label="LeetCode problem URL"
                hint="Only the direct problem link and metadata are stored."
              >
                <input
                  type="url"
                  required
                  value={draft.url ?? ""}
                  maxLength={2000}
                  placeholder="https://leetcode.com/problems/…"
                  onChange={(event) => field("url", event.target.value)}
                />
              </Field>
              <label className="dsa-check dsa-ack">
                <input
                  type="checkbox"
                  aria-label="Requires LeetCode Premium"
                  checked={draft.externalPremium === true}
                  onChange={(event) =>
                    field("externalPremium", event.target.checked)
                  }
                />
                <span>
                  Requires LeetCode Premium
                  <small>
                    A factual external access label. Quavik purchases do not
                    unlock LeetCode content.
                  </small>
                </span>
              </label>
            </>
          ) : (
            <Field
              label="Original content ID"
              hint={`Author the full original ${config.subject} exercise in Learning content, then reference its stable ID here.`}
            >
              <input
                required
                list={config.slug + "-original-items"}
                value={draft.contentId ?? ""}
                onChange={(event) => field("contentId", event.target.value)}
              />
              <datalist id={config.slug + "-original-items"}>
                {catalogue.data?.items.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.title}
                  </option>
                ))}
              </datalist>
            </Field>
          )}
          <Field label="Topic">
            <input
              required
              maxLength={100}
              value={draft.topic}
              onChange={(event) => field("topic", event.target.value)}
            />
          </Field>
          <div className="dsa-form-grid">
            <Field label="Problem difficulty">
              <select
                value={draft.difficulty}
                onChange={(event) =>
                  field(
                    "difficulty",
                    event.target.value as DsaProblem["difficulty"],
                  )
                }
              >
                {["Easy", "Medium", "Hard"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Estimated minutes">
              <input
                type="number"
                min={1}
                max={240}
                required
                value={draft.minutes}
                onChange={(event) =>
                  field("minutes", Number(event.target.value))
                }
              />
            </Field>
          </div>
        </fieldset>
        <div className="dsa-editor-actions">
          <button
            className="primary"
            type="submit"
            disabled={action.busy || stale}
          >
            <Save size={15} />
            Save problem draft
          </button>
          <button type="button" onClick={() => setPreview(!preview)}>
            <Eye size={15} />
            {preview ? "Hide metadata preview" : "Preview metadata"}
          </button>
          <button
            type="button"
            disabled={
              action.busy ||
              dirty ||
              stale ||
              !original.version ||
              !!errors.length
            }
            onClick={() =>
              void action.run<DsaProblem>(
                config.api + "/problems/" + original.id + "/publish",
                "POST",
                { expectedVersion: state.baseline.version },
                "This saved problem edition is published.",
                accept,
              )
            }
          >
            <CheckCircle2 size={15} />
            Publish problem
          </button>
          <button
            type="button"
            disabled={
              action.busy ||
              dirty ||
              stale ||
              !original.version ||
              original.publication === "ARCHIVED"
            }
            onClick={() =>
              void action.run<DsaProblem>(
                config.api + "/problems/" + original.id + "/archive",
                "POST",
                { expectedVersion: state.baseline.version },
                "Problem archived. Historical records are retained.",
                accept,
              )
            }
          >
            <Archive size={15} />
            Archive problem
          </button>
        </div>
        <p className="dsa-help">
          Save before publishing or archiving. Editing a published record
          creates a draft; its live edition stays in place until you publish.
        </p>
      </form>
      {preview && (
        <article className="dsa-metadata-preview">
          <span className="dsa-eyebrow">LOCAL METADATA PREVIEW</span>
          <h4>{draft.title || "Untitled problem"}</h4>
          <p>
            {draft.topic || "Topic not set"} · {draft.difficulty} ·{" "}
            {draft.minutes} min
          </p>
          {draft.source === "LEETCODE" && leetCodeUrl(draft.url ?? "") ? (
            <a href={draft.url!} target="_blank" rel="noopener noreferrer">
              Open external problem
              <ArrowUpRight size={13} />
            </a>
          ) : draft.source === "ORIGINAL" && draft.contentId ? (
            <Link to={"/content/" + encodeURIComponent(draft.contentId)}>
              Open original exercise
              <ArrowUpRight size={13} />
            </Link>
          ) : (
            <p>Add a valid source to preview its link.</p>
          )}
          <small>
            This preview contains metadata only; no external problem statement
            is imported.
          </small>
        </article>
      )}
    </section>
  );
}

function CollectionsPanel({
  items,
  problems,
}: {
  items: DsaFolder[];
  problems: DsaProblem[];
}) {
  const config = useSubject();
  const generation = useRef(0),
    editorGeneration = generation.current;
  const [search, setSearch] = useState(""),
    [access, setAccess] = useState("ALL"),
    [selected, select] = useState<string | null>(null),
    [creating, setCreating] = useState(false);
  const merge = useMerge(),
    item = items.find((row) => row.slug === selected);
  const visible = items.filter(
    (row) =>
      (access === "ALL" || row.access === access) &&
      `${row.title} ${row.slug} ${row.company ?? ""} ${row.summary}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <>
      <PanelTitle
        title="Learning collections"
        description="Build folders with ordered sections. Publishing is deliberate; drafts keep the current learner edition intact."
      >
        <button
          type="button"
          className="primary"
          onClick={() => {
            generation.current++;
            select(null);
            setCreating(true);
          }}
        >
          <FolderPlus size={15} />
          New collection
        </button>
      </PanelTitle>
      <div className="dsa-toolbar">
        <label className="dsa-search">
          <Search size={16} />
          <input
            type="search"
            aria-label={`Search ${config.subject} collections`}
            placeholder="Search collection or company label"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <select
          aria-label="Filter collection access"
          value={access}
          onChange={(event) => setAccess(event.target.value)}
        >
          <option value="ALL">All access</option>
          <option value="FREE">Free</option>
          <option value="COMPANY_PASS">Company pass</option>
        </select>
        <span className="dsa-count">
          {visible.length} of {items.length} collections
        </span>
      </div>
      <div className={"dsa-split " + (creating || item ? "has-editor" : "")}>
        <section
          className="dsa-folder-library"
          aria-label={config.subject + " collection library"}
        >
          {visible.length ? (
            visible.map((row) => (
              <button
                key={row.slug}
                type="button"
                className={
                  "dsa-folder-card " +
                  (selected === row.slug && !creating ? "is-selected" : "")
                }
                onClick={() => {
                  generation.current++;
                  select(row.slug);
                  setCreating(false);
                }}
              >
                <div className="dsa-folder-card-top">
                  <span className="dsa-folder-icon">
                    <FolderTree size={22} />
                  </span>
                  <Status value={row} />
                </div>
                <h3>{row.title}</h3>
                <p>{row.summary}</p>
                <div className="dsa-folder-tags">
                  <span>
                    {row.access === "COMPANY_PASS" ? (
                      <LockKeyhole size={12} />
                    ) : (
                      <Globe2 size={12} />
                    )}
                    {row.access === "COMPANY_PASS" ? "Company pass" : "Free"}
                  </span>
                  {row.company && (
                    <span>
                      <Building2 size={12} />
                      {row.company} · illustrative
                    </span>
                  )}
                </div>
                <footer>
                  {row.sections.length} sections <i>·</i>
                  {
                    new Set(
                      row.sections.flatMap((section) => section.problemIds),
                    ).size
                  }{" "}
                  problems
                  <ArrowUpRight size={14} />
                </footer>
              </button>
            ))
          ) : (
            <Empty title="No matching collections">
              Create a draft folder, then arrange its sections and problems.
            </Empty>
          )}
        </section>
        {creating || item ? (
          <FolderEditor
            key={creating ? "new-folder" : item!.slug}
            original={item ?? emptyFolder()}
            problems={problems}
            saved={(value) => {
              merge("folders", value);
              if (generation.current === editorGeneration) {
                generation.current++;
                select(value.slug);
                setCreating(false);
              }
            }}
          />
        ) : (
          <div className="dsa-editor-empty">
            <FolderTree size={35} />
            <h3>Give practice a shape.</h3>
            <p>
              Select a collection to manage its order, access and publication.
            </p>
          </div>
        )}
      </div>
    </>
  );
}

type FolderPreview = Omit<DsaFolder, "sections"> & {
  sections: { id: string; title: string; problems: DsaProblem[] }[];
};
function FolderEditor({
  original,
  problems,
  saved,
}: {
  original: DsaFolder;
  problems: DsaProblem[];
  saved: (value: DsaFolder) => void;
}) {
  const config = useSubject();
  const state = useDraft("folder:" + (original.slug || "new"), original),
    action = useMutation();
  const draft = state.draft,
    basicErrors = folderErrors(draft, false),
    readiness = folderErrors(draft),
    dirty =
      JSON.stringify(folderBody(draft)) !==
      JSON.stringify(folderBody(state.baseline)),
    stale = state.baseline.version !== original.version;
  const [showErrors, setShowErrors] = useState(false),
    [preview, setPreview] = useState<FolderPreview | null>(null);
  const previewTrigger = useRef<HTMLButtonElement>(null),
    restorePreviewFocus = useRef(false);
  useEffect(() => {
    if (!preview && !action.busy && restorePreviewFocus.current) {
      restorePreviewFocus.current = false;
      previewTrigger.current?.focus();
    }
  }, [preview, action.busy]);
  const lookup = new Map(problems.map((item) => [item.id, item]));
  const unavailable = draft.sections
    .flatMap((section) => section.problemIds)
    .filter((id) => {
      const item = lookup.get(id);
      return (
        !item ||
        item.publication === "ARCHIVED" ||
        (!item.liveVersion && item.publication !== "PUBLISHED")
      );
    });
  useUnsaved(dirty);
  const field = <K extends keyof DsaFolder>(key: K, value: DsaFolder[K]) =>
    state.set((previous) => ({ ...previous, [key]: value }));
  const accept = (value: DsaFolder) => {
    state.reset(value);
    if (!original.version) state.clear();
    saved(value);
  };
  const updateSection = (index: number, next: DsaSection) =>
    field(
      "sections",
      draft.sections.map((section, position) =>
        position === index ? next : section,
      ),
    );
  return (
    <section
      className="dsa-editor"
      aria-label={config.subject + " collection editor"}
    >
      <header>
        <div>
          <span className="dsa-eyebrow">ORDERED LEARNING</span>
          <h3>{original.version ? original.title : "Create a collection"}</h3>
        </div>
        <Edition
          dirty={dirty}
          stale={stale}
          version={state.baseline.version}
          reload={() => state.reset(original)}
        />
      </header>
      <Messages
        errors={showErrors ? basicErrors : []}
        error={state.storageError || action.error}
        notice={action.notice}
      />
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setShowErrors(true);
          if (basicErrors.length || stale) return;
          await action.run<DsaFolder>(
            config.api +
              "/folders" +
              (original.version ? "/" + original.slug : ""),
            original.version ? "PUT" : "POST",
            {
              ...folderBody(draft),
              ...(original.version
                ? { expectedVersion: state.baseline.version }
                : {}),
            },
            "Collection saved as a draft. Its live edition was not replaced.",
            accept,
          );
        }}
      >
        <fieldset disabled={action.busy}>
          <Field label="Collection title">
            <input
              required
              maxLength={200}
              value={draft.title}
              onChange={(event) => field("title", event.target.value)}
            />
          </Field>
          <Field label="Collection ID" hint="Stable URLs use this ID.">
            <input
              required
              readOnly={!!original.version}
              maxLength={100}
              value={draft.slug}
              onChange={(event) => field("slug", event.target.value)}
            />
          </Field>
          <Field label="Collection summary">
            <textarea
              required
              rows={3}
              maxLength={2000}
              value={draft.summary}
              onChange={(event) => field("summary", event.target.value)}
            />
          </Field>
          <div className="dsa-form-grid">
            <Field
              label="Company label"
              hint="Optional. A practice theme, not verified interview provenance."
            >
              <input
                maxLength={100}
                value={draft.company ?? ""}
                onChange={(event) =>
                  state.set((previous) => ({
                    ...previous,
                    company: event.target.value || null,
                    access: event.target.value
                      ? "COMPANY_PASS"
                      : previous.access,
                  }))
                }
              />
            </Field>
            <Field label="Collection access">
              <select
                value={draft.access}
                onChange={(event) =>
                  field("access", event.target.value as DsaFolder["access"])
                }
              >
                <option value="FREE">Free</option>
                <option value="COMPANY_PASS">Company pass</option>
              </select>
            </Field>
          </div>
          {draft.company && (
            <label className="dsa-check dsa-ack">
              <input
                type="checkbox"
                checked={draft.illustrative}
                onChange={(event) =>
                  field("illustrative", event.target.checked)
                }
              />
              <span>
                This is illustrative company-themed practice.
                <small>
                  I am not claiming these problems appeared in a company
                  interview.
                </small>
              </span>
            </label>
          )}
          <div className="dsa-section-heading">
            <div>
              <h4>Sections & problem order</h4>
              <p>
                {draft.sections.length} sections ·{" "}
                {draft.sections.reduce(
                  (sum, section) => sum + section.problemIds.length,
                  0,
                )}{" "}
                memberships
              </p>
            </div>
            <button
              type="button"
              disabled={draft.sections.length >= 30}
              onClick={() => {
                let count = 1;
                while (
                  draft.sections.some(
                    (section) => section.id === "section-" + count,
                  )
                )
                  count++;
                field("sections", [
                  ...draft.sections,
                  { id: "section-" + count, title: "", problemIds: [] },
                ]);
              }}
            >
              <Plus size={14} />
              Add section
            </button>
          </div>
          <div className="dsa-section-list">
            {draft.sections.map((section, index) => (
              <SectionEditor
                key={index}
                section={section}
                index={index}
                allSections={draft.sections}
                problems={problems}
                change={(next) => updateSection(index, next)}
                moveSection={(direction) =>
                  field("sections", move(draft.sections, index, direction))
                }
                removeSection={() =>
                  field(
                    "sections",
                    draft.sections.filter((_, position) => position !== index),
                  )
                }
                moveProblem={(id, target) =>
                  field(
                    "sections",
                    draft.sections.map((row) => ({
                      ...row,
                      problemIds:
                        row.id === target
                          ? [
                              ...row.problemIds.filter((value) => value !== id),
                              id,
                            ]
                          : row.problemIds.filter((value) => value !== id),
                    })),
                  )
                }
              />
            ))}
          </div>
          {!draft.sections.length && (
            <div className="dsa-inline-empty">
              <FolderPlus size={24} />
              <p>
                Add a section, then bring problems into the collection. An empty
                draft can be saved.
              </p>
            </div>
          )}
        </fieldset>
        <div className="dsa-editor-actions">
          <button
            type="submit"
            className="primary"
            disabled={action.busy || stale}
          >
            <Save size={15} />
            Save collection draft
          </button>
          <button
            type="button"
            ref={previewTrigger}
            disabled={action.busy || dirty || stale || !original.version}
            onClick={() =>
              void action.run<FolderPreview>(
                config.api + "/folders/" + original.slug + "/preview",
                "GET",
                undefined,
                "Saved draft preview loaded.",
                setPreview,
              )
            }
          >
            <Eye size={15} />
            Preview collection
          </button>
          <button
            type="button"
            disabled={
              action.busy ||
              dirty ||
              stale ||
              !original.version ||
              !!readiness.length ||
              !!unavailable.length
            }
            onClick={() =>
              void action.run<DsaFolder>(
                config.api + "/folders/" + original.slug + "/publish",
                "POST",
                { expectedVersion: state.baseline.version },
                "This collection edition is now published.",
                accept,
              )
            }
          >
            <CheckCircle2 size={15} />
            Publish collection
          </button>
          <button
            type="button"
            disabled={
              action.busy ||
              dirty ||
              stale ||
              !original.version ||
              original.publication === "ARCHIVED"
            }
            onClick={() =>
              void action.run<DsaFolder>(
                config.api + "/folders/" + original.slug + "/archive",
                "POST",
                { expectedVersion: state.baseline.version },
                "Collection archived. Historical learning records are retained.",
                accept,
              )
            }
          >
            <Archive size={15} />
            Archive collection
          </button>
        </div>
        <div className="dsa-publication-note">
          <ShieldCheck size={16} />
          <div>
            <strong>Publication checks</strong>
            {readiness.length || unavailable.length ? (
              <ul>
                {readiness.map((message) => (
                  <li key={message}>{message}</li>
                ))}
                {!!unavailable.length && (
                  <li>
                    {unavailable.length} referenced problems need a published,
                    available metadata edition.
                  </li>
                )}
              </ul>
            ) : (
              <p>
                Local checks are complete. Publication also validates every
                referenced problem on the server.
              </p>
            )}
            <p>
              Save changes before previewing or publishing. Reordering and
              removing memberships never deletes the underlying problem.
            </p>
          </div>
        </div>
      </form>
      {preview && (
        <CollectionPreview
          value={preview}
          close={() => {
            restorePreviewFocus.current = true;
            setPreview(null);
          }}
        />
      )}
    </section>
  );
}

function SectionEditor({
  section,
  index,
  allSections,
  problems,
  change,
  moveSection,
  removeSection,
  moveProblem,
}: {
  section: DsaSection;
  index: number;
  allSections: DsaSection[];
  problems: DsaProblem[];
  change: (value: DsaSection) => void;
  moveSection: (direction: -1 | 1) => void;
  removeSection: () => void;
  moveProblem: (id: string, target: string) => void;
}) {
  const [search, setSearch] = useState(""),
    [problemId, setProblemId] = useState("");
  const used = new Set(allSections.flatMap((item) => item.problemIds));
  const available = problems.filter(
    (item) =>
      !used.has(item.id) &&
      `${item.title} ${item.id} ${item.topic}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const lookup = new Map(problems.map((item) => [item.id, item]));
  return (
    <section
      className="dsa-section-editor"
      aria-label={`Collection section ${index + 1}`}
    >
      <header>
        <span className="dsa-section-number">
          {String(index + 1).padStart(2, "0")}
        </span>
        <strong>{section.title || "Untitled section"}</strong>
        <div className="dsa-order-actions">
          <button
            type="button"
            aria-label={`Move section ${index + 1} up`}
            disabled={index === 0}
            onClick={() => moveSection(-1)}
          >
            <ArrowUp size={14} />
          </button>
          <button
            type="button"
            aria-label={`Move section ${index + 1} down`}
            disabled={index === allSections.length - 1}
            onClick={() => moveSection(1)}
          >
            <ArrowDown size={14} />
          </button>
          <button
            type="button"
            aria-label={`Remove section ${index + 1}`}
            onClick={removeSection}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </header>
      <div className="dsa-form-grid">
        <Field label={`Section ${index + 1} title`}>
          <input
            value={section.title}
            maxLength={180}
            onChange={(event) =>
              change({ ...section, title: event.target.value })
            }
          />
        </Field>
        <Field label={`Section ${index + 1} ID`}>
          <input
            value={section.id}
            maxLength={100}
            onChange={(event) => change({ ...section, id: event.target.value })}
          />
        </Field>
      </div>
      <ol
        className="dsa-memberships"
        aria-label={`Problems in section ${index + 1}`}
      >
        {section.problemIds.map((id, position) => {
          const problem = lookup.get(id);
          return (
            <li key={id}>
              <div>
                <strong>{problem?.title ?? id}</strong>
                <small>
                  {problem
                    ? `${problem.topic} · ${problem.difficulty}`
                    : "Unavailable metadata. Remove or replace this reference before publishing."}
                </small>
              </div>
              <div className="dsa-order-actions">
                <button
                  type="button"
                  aria-label={`Move ${problem?.title ?? id} up`}
                  disabled={position === 0}
                  onClick={() =>
                    change({
                      ...section,
                      problemIds: move(section.problemIds, position, -1),
                    })
                  }
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${problem?.title ?? id} down`}
                  disabled={position === section.problemIds.length - 1}
                  onClick={() =>
                    change({
                      ...section,
                      problemIds: move(section.problemIds, position, 1),
                    })
                  }
                >
                  <ArrowDown size={13} />
                </button>
                {allSections.length > 1 && (
                  <select
                    aria-label={`Move ${problem?.title ?? id} to section`}
                    value={section.id}
                    onChange={(event) => moveProblem(id, event.target.value)}
                  >
                    {allSections.map((row, at) => (
                      <option key={at} value={row.id}>
                        {row.title || `Section ${at + 1}`}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${problem?.title ?? id} from collection`}
                  onClick={() =>
                    change({
                      ...section,
                      problemIds: section.problemIds.filter(
                        (value) => value !== id,
                      ),
                    })
                  }
                >
                  <X size={13} />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="dsa-add-problem">
        <input
          type="search"
          aria-label={`Search problems for section ${index + 1}`}
          placeholder="Find a problem to add"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setProblemId("");
          }}
        />
        <select
          aria-label={`Add problem to section ${index + 1}`}
          value={problemId}
          onChange={(event) => setProblemId(event.target.value)}
        >
          <option value="">Choose problem</option>
          {available.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title} · {item.topic}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!problemId}
          onClick={() => {
            if (!problemId || used.has(problemId)) return;
            change({
              ...section,
              problemIds: [...section.problemIds, problemId],
            });
            setProblemId("");
          }}
        >
          <Plus size={13} />
          Add problem
        </button>
      </div>
      <p className="dsa-help">
        A problem can appear once in this collection. Draft problem records must
        be published before the collection goes live.
      </p>
    </section>
  );
}

function CollectionPreview({
  value,
  close,
}: {
  value: FolderPreview;
  close: () => void;
}) {
  const config = useSubject();
  const panel = useRef<HTMLDivElement>(null),
    closeButton = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null,
      shell = document.querySelector<HTMLElement>(".admin-studio"),
      inert = shell?.inert,
      overflow = document.body.style.overflow;
    if (shell) shell.inert = true;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key !== "Tab") return;
      const elements = [
        ...(panel.current?.querySelectorAll<HTMLElement>(
          "button,a[href],[tabindex='0']",
        ) ?? []),
      ].filter((element) => element.getClientRects().length);
      const first = elements[0],
        last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = overflow;
      if (shell) shell.inert = inert ?? false;
      previous?.focus();
    };
  }, []);
  return createPortal(
    <div className="dsa-preview-layer">
      <div
        className="dsa-preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={config.slug + "-preview-title"}
        ref={panel}
      >
        <header>
          <div>
            <span className="dsa-eyebrow">
              ADMIN DRAFT PREVIEW · v{value.version}
            </span>
            <h2 id={config.slug + "-preview-title"}>{value.title}</h2>
          </div>
          <button
            type="button"
            aria-label="Close collection preview"
            ref={closeButton}
            onClick={close}
          >
            <X size={18} />
          </button>
        </header>
        <p>{value.summary}</p>
        {value.company && (
          <p className="dsa-preview-company">
            <Building2 size={16} />
            {value.company} · illustrative practice. No verified interview
            provenance is claimed.
          </p>
        )}
        <span className="dsa-preview-access">
          {value.access === "COMPANY_PASS"
            ? "Company pass required for learners"
            : "Free collection"}
        </span>
        {value.sections.map((section, index) => (
          <section key={section.id}>
            <h3>
              <span>{String(index + 1).padStart(2, "0")}</span>
              {section.title}
            </h3>
            <ol>
              {section.problems?.map((problem) => (
                <li key={problem.id}>
                  <div>
                    <strong>{problem.title}</strong>
                    <small>
                      {problem.topic} · {problem.difficulty} · {problem.minutes}{" "}
                      min
                    </small>
                  </div>
                  {problem.source === "ORIGINAL" && problem.contentId ? (
                    <Link
                      to={"/content/" + encodeURIComponent(problem.contentId)}
                      target="_blank"
                    >
                      Open original
                      <ArrowUpRight size={13} />
                    </Link>
                  ) : leetCodeUrl(problem.url ?? "") ? (
                    <a
                      href={problem.url!}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open external
                      <ArrowUpRight size={13} />
                    </a>
                  ) : (
                    <span>Source unavailable</span>
                  )}
                </li>
              ))}
            </ol>
          </section>
        ))}
        <footer>
          Previewing a draft does not publish it or grant learner access.
        </footer>
      </div>
    </div>,
    document.body,
  );
}

function CompanyProduct() {
  const query = useDsaQuery<DsaProduct>("product");
  if (query.isPending) return <Loading />;
  if (query.isError)
    return <ErrorState error={query.error} retry={() => query.refetch()} />;
  if (!query.data || typeof query.data.priceMinor !== "number")
    return (
      <Empty title="Company pass pricing is unavailable">
        Refresh the studio to retrieve the saved product configuration.
      </Empty>
    );
  return <CompanyProductEditor original={query.data} />;
}
function CompanyProductEditor({ original }: { original: DsaProduct }) {
  const config = useSubject();
  const state = useDraft("company-product", {
      ...original,
      price: (original.priceMinor / 100).toFixed(2),
    }),
    action = useMutation();
  const value = state.draft,
    minor = priceMinor(value.price),
    dirty =
      value.title !== state.baseline.title ||
      value.price !== state.baseline.price ||
      value.currency !== state.baseline.currency,
    stale = state.baseline.editVersion !== original.editVersion;
  const [validation, setValidation] = useState("");
  useUnsaved(dirty);
  return (
    <>
      <PanelTitle
        title="Company pass"
        description="One shared pass for company-labelled DSA and SQL practice collections. Pricing is managed on the server."
      />
      <div className="dsa-product-layout">
        <form
          className="dsa-product-form"
          onSubmit={async (event) => {
            event.preventDefault();
            setValidation("");
            if (minor === null || !value.title.trim()) {
              setValidation(
                "Add a product title and a price from 1.00 to 10,000.00 with up to two decimal places.",
              );
              return;
            }
            if (stale) return;
            await action.run<DsaProduct>(
              config.api + "/product",
              "PUT",
              {
                title: value.title.trim(),
                priceMinor: minor,
                currency: value.currency,
                expectedVersion: state.baseline.editVersion,
              },
              "Company pass pricing saved. Checkout availability is unchanged.",
              (saved) =>
                state.reset({
                  ...saved,
                  price: (saved.priceMinor / 100).toFixed(2),
                }),
            );
          }}
        >
          <header>
            <span className="dsa-eyebrow">ONE-TIME PRODUCT</span>
            <h3>Make the offer clear.</h3>
          </header>
          <Messages
            error={validation || state.storageError || action.error}
            notice={action.notice}
          />
          <Edition
            dirty={dirty}
            stale={stale}
            version={state.baseline.editVersion}
            reload={() =>
              state.reset({
                ...original,
                price: (original.priceMinor / 100).toFixed(2),
              })
            }
          />
          <fieldset disabled={action.busy}>
            <Field label="Company pass title">
              <input
                required
                maxLength={180}
                value={value.title}
                onChange={(event) =>
                  state.set({ ...value, title: event.target.value })
                }
              />
            </Field>
            <div className="dsa-form-grid">
              <Field label="One-time price">
                <input
                  required
                  inputMode="decimal"
                  value={value.price}
                  onChange={(event) =>
                    state.set({ ...value, price: event.target.value })
                  }
                />
              </Field>
              <Field label="Company pass currency">
                <select
                  value={value.currency}
                  onChange={(event) =>
                    state.set({
                      ...value,
                      currency: event.target.value as DsaProduct["currency"],
                    })
                  }
                >
                  {["USD", "INR", "EUR", "GBP"].map((currency) => (
                    <option key={currency}>{currency}</option>
                  ))}
                </select>
              </Field>
            </div>
          </fieldset>
          <button
            className="primary"
            type="submit"
            disabled={action.busy || stale}
          >
            <Save size={15} />
            Save company pass
          </button>
          <p className="dsa-help">
            Changing currency does not convert the entered amount. Existing
            orders retain their captured price and currency.
          </p>
        </form>
        <aside className="dsa-product-preview">
          <span className="dsa-product-icon">
            <Building2 size={28} />
          </span>
          <span className="dsa-eyebrow">OFFER PREVIEW</span>
          <h3>{value.title || "Company pass"}</h3>
          <strong className="dsa-product-price">
            {minor === null
              ? "Set a valid price"
              : new Intl.NumberFormat("en-US", {
                  style: "currency",
                  currency: value.currency,
                }).format(minor / 100)}
          </strong>
          <p>One-time access. No recurring subscription.</p>
          <div
            className={
              "dsa-payment-state " +
              (original.paymentAvailable ? "is-available" : "")
            }
          >
            <span />
            {original.paymentAvailable
              ? "Test checkout configured"
              : "Checkout unavailable"}
          </div>
          <p>
            {original.paymentAvailable
              ? "Provider configuration controls checkout. Browser redirects never grant access."
              : "Payment credentials are not configured. Saving a price does not activate checkout or grant access."}
          </p>
          <Link to="/pricing">
            View learner pricing
            <ArrowUpRight size={14} />
          </Link>
        </aside>
      </div>
    </>
  );
}

function ImportSources() {
  const config = useSubject();
  const query = useDsaQuery<{
    status: string;
    message: string;
    manualImportAvailable: boolean;
  }>("source");
  const state = useDraft("metadata-import", {
      format: "JSON" as "JSON" | "CSV",
      JSON: "",
      CSV: "",
    }),
    action = useMutation();
  const [result, setResult] = useState<DsaImportResult | null>(null),
    [stamp, setStamp] = useState(""),
    [validation, setValidation] = useState("");
  const format = state.draft.format,
    text = state.draft[format],
    fingerprint = format + "\0" + text;
  const change = (next: typeof state.draft) => {
    state.set(next);
    setResult(null);
    setValidation("");
    action.clear();
  };
  const request = async (dryRun: boolean) => {
    setValidation("");
    let body;
    try {
      body = buildImport(text, format, dryRun);
    } catch (failure) {
      setValidation(
        failure instanceof Error
          ? failure.message
          : "The import could not be read.",
      );
      return;
    }
    await action.run<DsaImportResult>(
      config.api + "/problems/import",
      "POST",
      body,
      dryRun
        ? "Preview complete. Nothing has been imported."
        : "Metadata import complete. Changed records are drafts; nothing was published automatically.",
      (value) => {
        setResult(value);
        setStamp(fingerprint);
      },
    );
  };
  return (
    <>
      <PanelTitle
        title="Import sources"
        description="Bring metadata you are permitted to use. Review every batch before it reaches the problem library."
      />
      <AlfaCatalogue subject={config.subject} />
      {query.isError && (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      )}
      <div className="dsa-import-layout">
        <section className="dsa-import-form">
          <header>
            <h3>Manual metadata import</h3>
            <span>Up to 500 rows</span>
          </header>
          <div className="dsa-import-format">
            <Field label="Import format">
              <select
                value={format}
                onChange={(event) =>
                  change({
                    ...state.draft,
                    format: event.target.value as "JSON" | "CSV",
                  })
                }
              >
                <option>JSON</option>
                <option>CSV</option>
              </select>
            </Field>
            <p>
              {format === "JSON"
                ? "Paste an array, or an object with an items array."
                : "Use a header row: title,url,topic,difficulty,minutes."}
            </p>
          </div>
          <Field
            label="Problem metadata"
            hint="Only external URL, title, topic, difficulty, minutes and optional externalPremium. Do not paste statements, code, solutions, credentials or private data."
          >
            <textarea
              rows={13}
              maxLength={500000}
              spellCheck={false}
              value={text}
              placeholder={
                format === "JSON"
                  ? "Paste your metadata JSON here"
                  : "title,url,topic,difficulty,minutes"
              }
              onChange={(event) =>
                change({ ...state.draft, [format]: event.target.value })
              }
            />
          </Field>
          <Messages
            error={validation || state.storageError || action.error}
            notice={action.notice}
          />
          <div className="dsa-editor-actions">
            <button
              type="button"
              disabled={
                action.busy ||
                !text.trim() ||
                query.data?.manualImportAvailable !== true
              }
              onClick={() => void request(true)}
            >
              <Eye size={15} />
              Preview import
            </button>
            <button
              type="button"
              className="primary"
              disabled={
                action.busy ||
                !result?.dryRun ||
                stamp !== fingerprint ||
                query.data?.manualImportAvailable !== true
              }
              onClick={() => void request(false)}
            >
              <FileInput size={15} />
              Import metadata
            </button>
          </div>
          <p className="dsa-help">
            Duplicate URLs are matched by their canonical problem identity. The
            server reports created, updated and unchanged records; imports never
            publish automatically.
          </p>
        </section>
        <aside
          className="dsa-import-results"
          aria-label="Import preview and result"
        >
          <header>
            <FileInput size={21} />
            <div>
              <h3>
                {result
                  ? result.dryRun
                    ? "Batch preview"
                    : "Import result"
                  : "Review before importing"}
              </h3>
              <p>
                {result
                  ? result.dryRun
                    ? "Dry run · no records written"
                    : "Applied · changed editions are drafts"
                  : "A successful preview enables the import action."}
              </p>
            </div>
          </header>
          {result ? (
            <>
              <dl>
                <div>
                  <dt>{result.dryRun ? "Would create" : "Created"}</dt>
                  <dd>{result.created}</dd>
                </div>
                <div>
                  <dt>{result.dryRun ? "Would update" : "Updated"}</dt>
                  <dd>{result.updated}</dd>
                </div>
                <div>
                  <dt>Unchanged</dt>
                  <dd>{result.unchanged}</dd>
                </div>
              </dl>
              <ol>
                {result.items.map((item) => (
                  <li key={item.id}>
                    <div>
                      <strong>{item.title}</strong>
                      <small>{item.id}</small>
                    </div>
                    <span>{item.action.toLowerCase()}</span>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <div className="dsa-inline-empty">
              <ShieldCheck size={32} />
              <p>
                Metadata validation runs before writing a batch. Unsupported
                fields and malformed rows are rejected.
              </p>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
