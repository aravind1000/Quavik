import {
  useEffect,
  useRef,
  useState,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink } from "react-router-dom";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bug,
  ClipboardList,
  Code2,
  Plus,
  Save,
  Search,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import { api } from "./api";
import type { Content, Page } from "./types";
import {
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  RequireUser,
  useAction,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import { learningDateTime } from "./time";
import "./personal-space.css";
import {
  getEditorLanguage,
  languageLabel,
  languages,
  type StoredLanguageId,
} from "./editor-languages";
import {
  createSnippetEditor,
  newJavaProgram,
  normalizeSnippetEditor,
  otherUnsavedSnippetLanguages,
  recordSavedSnippet,
  snippetHasChanges,
  snippetPayload,
  switchSnippetLanguage,
  type SnippetBody,
  type SnippetEditor,
} from "./snippet-drafts";
import { getLanguageStarter } from "./language-templates";
import {
  PrivateSearchNotice,
  usePrivateSearchTarget,
} from "./private-search-target";
const FullCodeEditor = lazy(() =>
  import("./code-workbench").then((module) => ({
    default: module.CodeWorkbench,
  })),
);

type Collection<T> = T[] | { items: T[]; total?: number };
function entries<T>(value: Collection<T> | undefined): T[] {
  return Array.isArray(value) ? value : (value?.items ?? []);
}
type ListItem = {
  contentId: string;
  title?: string;
  kind?: string;
  position?: number;
  available?: boolean;
  reason?: string;
};
type LearningList = {
  id: string;
  title: string;
  description: string;
  items?: ListItem[];
  contentIds?: string[];
  itemCount?: number;
  updatedAt?: string;
};
type Snippet = {
  id: string;
  title: string;
  description?: string;
  language: StoredLanguageId;
  code: string;
  contentId?: string | null;
  tags?: string[];
  updatedAt?: string;
};
type SnippetSummary = Omit<Snippet, "code">;
type Issue = {
  id: string;
  title: string;
  description: string;
  status: "OPEN" | "INVESTIGATING" | "RESOLVED";
  updatedAt?: string;
  rootCause?: string;
  resolution?: string;
  contentId?: string | null;
};
type ListEditor = {
  id?: string;
  title: string;
  description: string;
  contentIds: string[];
  baseline: string;
};
type IssueEditor = {
  id?: string;
  title: string;
  description: string;
  status: Issue["status"];
  rootCause: string;
  resolution: string;
  contentId?: string | null;
  baseline: string;
};
type EditorValue = ListEditor | SnippetEditor | IssueEditor;
function fingerprint(value: EditorValue): string {
  const { baseline: discarded, ...body } = value;
  void discarded;
  return JSON.stringify(body);
}
function editValue<T extends Omit<EditorValue, "baseline">>(
  value: T,
): T & { baseline: string } {
  return { ...value, baseline: JSON.stringify(value) };
}
function changed(value: EditorValue | null): boolean {
  return !!value && fingerprint(value) !== value.baseline;
}
function bodyOf<T extends EditorValue>(value: T): Omit<T, "baseline" | "id"> {
  const { baseline: discarded, id: discardedId, ...body } = value;
  void discarded;
  void discardedId;
  return body;
}
function contentPath(id: string, kind?: string): string {
  return (
    (kind === "INCIDENT" ? "/labs/" : "/content/") + encodeURIComponent(id)
  );
}
const tools = [
  { label: "Lists", path: "/lists", icon: ClipboardList },
  { label: "Focus", path: "/focus", icon: Timer },
];
function SpaceShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="personal-space">
      <header className="ps-heading">
        <div>
          <div className="ps-kicker">PERSONAL WORKSPACE</div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        {actions && <div className="ps-heading-actions">{actions}</div>}
      </header>
      <nav className="ps-tabs" aria-label="Personal workspace tools">
        {tools.map(({ label, path, icon: Icon }) => (
          <NavLink key={path} to={path}>
            <Icon size={16} />
            {label}
          </NavLink>
        ))}
      </nav>
      {children}
    </section>
  );
}
function SearchBox({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="ps-search">
      <Search size={17} />
      <input
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={label}
      />
      {value && (
        <button
          type="button"
          className="icon-button"
          aria-label={"Clear " + label.toLowerCase()}
          onClick={() => onChange("")}
        >
          <X size={14} />
        </button>
      )}
    </label>
  );
}
function EditorHeading({
  title,
  onDiscard,
  dirty,
}: {
  title: string;
  onDiscard: () => void;
  dirty: boolean;
}) {
  return (
    <div className="ps-editor-heading">
      <div>
        <h2>{title}</h2>
        <p>
          {dirty
            ? "Unsaved browser draft. Your edits survive navigation on this device."
            : "Private to your account. Save to keep it between sessions."}
        </p>
      </div>
      <button type="button" onClick={onDiscard}>
        <X size={15} />
        Discard editor
      </button>
    </div>
  );
}
function DeleteControl({
  name,
  busy,
  onDelete,
}: {
  name: string;
  busy: boolean;
  onDelete: () => Promise<unknown>;
}) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <div
      className="ps-delete-confirm"
      role="group"
      aria-label={"Confirm deletion of " + name}
    >
      <span>Delete this saved item?</span>
      <button
        className="ps-danger"
        disabled={busy}
        onClick={async () => {
          await onDelete();
          setConfirm(false);
        }}
      >
        Delete permanently
      </button>
      <button disabled={busy} onClick={() => setConfirm(false)}>
        Keep it
      </button>
    </div>
  ) : (
    <button
      className="icon-button"
      aria-label={"Delete " + name}
      disabled={busy}
      onClick={() => setConfirm(true)}
    >
      <Trash2 size={16} />
    </button>
  );
}

export function ListWorkspace() {
  const { user } = useSession();
  return (
    <RequireUser>
      <ListsInner key={user?.id} />
    </RequireUser>
  );
}
function ListsInner() {
  const { user } = useSession();
  const action = useAction();
  const q = useQuery({
    queryKey: ["workspace", "lists", user?.id],
    queryFn: () => api<Collection<LearningList>>("/workspace/lists"),
  });
  const catalogue = useQuery({
    queryKey: ["catalogue", "list-picker", user?.id],
    queryFn: () => api<Page<Content>>("/catalogue?size=100"),
  });
  const [search, setSearch] = useState("");
  const [pick, setPick] = useState("");
  const [opened, setOpened] = useSessionDraft<string | null>(
    "personal-list-open",
    null,
  );
  const detail = useQuery({
    queryKey: ["workspace", "list-detail", user?.id, opened],
    queryFn: () =>
      api<LearningList>("/workspace/lists/" + encodeURIComponent(opened!)),
    enabled: !!opened,
  });
  const [editor, setEditor] = useSessionDraft<ListEditor | null>(
    "personal-lists-editor",
    null,
  );
  useUnsaved(changed(editor));
  const items = entries(q.data);
  const target = usePrivateSearchTarget(
    "list",
    user?.id,
    items,
    q.data !== undefined && !q.isError,
  );
  const visible = items.filter(
    (item) =>
      item.id === target.targetId ||
      (item.title + " " + item.description)
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const byId = new Map(
    catalogue.data?.items.map((item) => [item.id, item]) ?? [],
  );
  const ids = (item: LearningList) =>
    item.contentIds ?? item.items?.map((value) => value.contentId) ?? [];
  const move = (index: number, direction: number) => {
    if (!editor) return;
    const next = [...editor.contentIds];
    [next[index], next[index + direction]] = [
      next[index + direction],
      next[index],
    ];
    setEditor({ ...editor, contentIds: next });
  };
  return (
    <SpaceShell
      title="List Workspace"
      description="Build private, ordered collections from the learning catalogue. Your lists stay yours."
      actions={
        <button
          className="primary"
          disabled={!!editor || items.length >= 50}
          onClick={() =>
            setEditor(editValue({ title: "", description: "", contentIds: [] }))
          }
        >
          <Plus size={16} />
          Create list
        </button>
      }
    >
      {editor && (
        <section className="ps-editor">
          <EditorHeading
            title={editor.id ? "Edit list" : "Create a learning list"}
            onDiscard={() => setEditor(null)}
            dirty={changed(editor)}
          />
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              const result = await action.run<LearningList>(
                "/workspace/lists" +
                  (editor.id ? "/" + encodeURIComponent(editor.id) : ""),
                editor.id ? "PUT" : "POST",
                bodyOf(editor),
                "Private list saved",
              );
              if (result !== undefined) {
                setOpened(result.id);
                setEditor(null);
              }
            }}
          >
            <div className="ps-form-columns">
              <Field label="List title">
                <input
                  required
                  maxLength={100}
                  value={editor.title}
                  onChange={(event) =>
                    setEditor({ ...editor, title: event.target.value })
                  }
                />
              </Field>
              <Field label="Description">
                <input
                  maxLength={2000}
                  value={editor.description}
                  onChange={(event) =>
                    setEditor({ ...editor, description: event.target.value })
                  }
                />
              </Field>
            </div>
            <div className="ps-item-picker">
              <Field label="Add a learning item">
                <select
                  value={pick}
                  onChange={(event) => setPick(event.target.value)}
                >
                  <option value="">Choose from the catalogue</option>
                  {catalogue.data?.items.map((item) => (
                    <option
                      key={item.id}
                      value={item.id}
                      disabled={editor.contentIds.includes(item.id)}
                    >
                      {item.title}
                      {item.access === "PACK" ? " (pack)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <button
                type="button"
                disabled={
                  !pick ||
                  editor.contentIds.includes(pick) ||
                  editor.contentIds.length >= 200
                }
                onClick={() => {
                  setEditor({
                    ...editor,
                    contentIds: [...editor.contentIds, pick],
                  });
                  setPick("");
                }}
              >
                <Plus size={15} />
                Add item
              </button>
            </div>
            {catalogue.isError && (
              <ErrorState
                error={catalogue.error}
                retry={() => void catalogue.refetch()}
              />
            )}
            <ol
              className="ps-ordered-items"
              aria-label="Ordered learning items"
            >
              {editor.contentIds.map((id, index) => (
                <li key={id}>
                  <span className="ps-item-number">{index + 1}</span>
                  <div>
                    <strong>{byId.get(id)?.title ?? id}</strong>
                    <small>{byId.get(id)?.kind ?? "Content"}</small>
                  </div>
                  <div className="ps-item-controls">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={"Move " + (byId.get(id)?.title ?? id) + " up"}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={
                        "Move " + (byId.get(id)?.title ?? id) + " down"
                      }
                      disabled={index === editor.contentIds.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={"Remove " + (byId.get(id)?.title ?? id)}
                      onClick={() =>
                        setEditor({
                          ...editor,
                          contentIds: editor.contentIds.filter(
                            (value) => value !== id,
                          ),
                        })
                      }
                    >
                      <X size={15} />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            {!editor.contentIds.length && (
              <p className="ps-field-hint">
                The list can start empty. Add items now or return to edit its
                order later.
              </p>
            )}
            <FormError message={action.error} />
            <button className="primary" type="submit" disabled={action.busy}>
              <Save size={15} />
              {action.busy ? "Saving..." : "Save list"}
            </button>
          </form>
        </section>
      )}
      <div className="ps-toolbar">
        <SearchBox
          label="Search your lists"
          value={search}
          onChange={setSearch}
        />
        <span>
          {visible.length} {visible.length === 1 ? "list" : "lists"} in this
          view
        </span>
      </div>
      {!editor && <FormError message={action.error} />}
      <PrivateSearchNotice target={target} />
      {opened && (
        <section className="ps-detail">
          <div className="ps-detail-heading">
            <div>
              <h2>{detail.data?.title ?? "Opening list..."}</h2>
              {detail.data?.description && <p>{detail.data.description}</p>}
            </div>
            <button onClick={() => setOpened(null)}>
              <X size={15} />
              Close list
            </button>
          </div>
          {detail.isPending ? (
            <Loading />
          ) : detail.isError ? (
            <ErrorState
              error={detail.error}
              retry={() => void detail.refetch()}
            />
          ) : (
            <>
              <ol
                className="ps-list-preview"
                aria-label="Saved ordered learning items"
              >
                {ids(detail.data).map((id, index) => {
                  const saved = detail.data.items?.find(
                    (item) => item.contentId === id,
                  );
                  const content = byId.get(id);
                  const title = saved?.title ?? content?.title ?? id;
                  return (
                    <li key={id}>
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      {saved?.available === false ? (
                        <div>
                          <strong>{title}</strong>
                          <small>
                            {saved.reason ??
                              "This content is unavailable. You can keep or remove it from your list."}
                          </small>
                        </div>
                      ) : (
                        <Link
                          to={contentPath(id, saved?.kind ?? content?.kind)}
                        >
                          {title}
                        </Link>
                      )}
                      {saved?.available !== false && <ArrowRight size={13} />}
                    </li>
                  );
                })}
              </ol>
              {!ids(detail.data).length && (
                <p className="ps-field-hint">
                  This list is empty. Add your own learning sequence with Edit
                  list.
                </p>
              )}
              <div className="ps-detail-actions">
                <button
                  disabled={!!editor || action.busy}
                  onClick={() =>
                    setEditor(
                      editValue({
                        id: detail.data.id,
                        title: detail.data.title,
                        description: detail.data.description ?? "",
                        contentIds: ids(detail.data),
                      }),
                    )
                  }
                >
                  Edit list
                </button>
                <span className="ps-field-hint">
                  Unavailable items stay in the list until you explicitly remove
                  them.
                </span>
              </div>
            </>
          )}
        </section>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : visible.length ? (
        <div className="ps-list-grid">
          {visible.map((item) => (
            <article
              className="ps-card ps-list-card"
              key={item.id}
              aria-label={item.title}
              {...target.attributes(item.id)}
            >
              <div className="ps-card-top">
                <span className="ps-card-icon">
                  <ClipboardList size={20} />
                </span>
                <span className="ps-count">
                  {item.itemCount ?? ids(item).length} items
                </span>
              </div>
              <h2>{item.title}</h2>
              {item.description && <p>{item.description}</p>}
              {item.itemCount === 0 && (
                <p className="ps-field-hint">
                  No learning items yet. Edit this list to add your next steps.
                </p>
              )}
              <div className="ps-card-bottom">
                <button
                  disabled={action.busy}
                  onClick={() => setOpened(item.id)}
                >
                  Open list
                </button>
                <DeleteControl
                  name={item.title}
                  busy={action.busy || editor?.id === item.id}
                  onDelete={async () => {
                    const result = await action.run(
                      "/workspace/lists/" + encodeURIComponent(item.id),
                      "DELETE",
                      undefined,
                      "List deleted",
                    );
                    if (result !== undefined && opened === item.id)
                      setOpened(null);
                  }}
                />
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          title={
            search ? "No matching lists." : "Your next path starts with a list."
          }
        >
          Collect useful lessons, exercises and incidents, then arrange them in
          an order that makes sense to you.
        </Empty>
      )}
    </SpaceShell>
  );
}

export function CodeWorkspace() {
  const { user } = useSession();
  return (
    <RequireUser>
      <CodeInner key={user?.id} />
    </RequireUser>
  );
}
function sameSnippetSnapshot(left: SnippetBody, right: SnippetBody) {
  return (
    left.id === right.id &&
    JSON.stringify(snippetPayload({ ...left, baseline: "" })) ===
      JSON.stringify(snippetPayload({ ...right, baseline: "" }))
  );
}
function acknowledgeSnippetSave(
  latest: SnippetEditor,
  submitted: SnippetEditor,
  saved: SnippetBody,
): SnippetEditor {
  const acknowledged = recordSavedSnippet(latest, saved);
  if (latest.language === submitted.language) {
    if (sameSnippetSnapshot(latest, submitted)) return acknowledged;
    return {
      ...latest,
      id: saved.id,
      baseline: acknowledged.baseline,
      buffers: acknowledged.buffers,
    };
  }
  const buffered = latest.buffers?.[submitted.language];
  const baseline = acknowledged.buffers![saved.language]!;
  return {
    ...latest,
    buffers: {
      ...latest.buffers,
      [submitted.language]:
        buffered && !sameSnippetSnapshot(buffered.body, submitted)
          ? {
              body: { ...buffered.body, id: saved.id },
              baseline: baseline.baseline,
            }
          : baseline,
    },
  };
}
function CodeInner() {
  const { user, config } = useSession();
  const snippetForm = useRef<HTMLFormElement>(null);
  const action = useAction();
  const q = useQuery({
    queryKey: ["workspace", "snippets", user?.id],
    queryFn: () => api<Collection<SnippetSummary>>("/workspace/snippets"),
  });
  const [search, setSearch] = useState("");
  const [language, setLanguage] = useState("ALL");
  const draftKey = "workspace-draft:" + user!.id + ":personal-code-editor";
  const [storedEditor, setEditor] = useState<SnippetEditor | null>(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem(draftKey) ?? "null",
      ) as SnippetEditor | null;
    } catch {
      return null;
    }
  });
  const [storageError, setStorageError] = useState("");
  useEffect(() => {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(storedEditor));
      setStorageError("");
    } catch {
      setStorageError(
        "Browser draft storage is unavailable or full. Your source remains in this open editor. Save each language to your account before closing this page.",
      );
    }
  }, [draftKey, storedEditor]);
  const editor = storedEditor ? normalizeSnippetEditor(storedEditor) : null;
  const [saveNotice, setSaveNotice] = useState("");
  const editingSession = useRef(0);
  const saving = useRef(false);
  useUnsaved(snippetHasChanges(editor));
  const target = usePrivateSearchTarget(
    "snippet",
    user?.id,
    entries(q.data),
    q.data !== undefined && !q.isError,
  );
  const visible = entries(q.data).filter(
    (item) =>
      item.id === target.targetId ||
      ((language === "ALL" || item.language === language) &&
        (
          item.title +
          " " +
          (item.description ?? "") +
          " " +
          (item.tags ?? []).join(" ")
        )
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  return (
    <SpaceShell
      title="Code Workspace"
      description={`Write and save private programs in ${languages.length} common languages. Each language keeps its own draft. Runtime availability is shown in the IDE.`}
      actions={
        <button
          className="primary"
          disabled={!!editor || entries(q.data).length >= 200}
          onClick={() => {
            editingSession.current++;
            setSaveNotice("");
            setEditor(
              createSnippetEditor({
                title: "",
                description: "",
                language: "JAVA" as const,
                code: newJavaProgram,
              }),
            );
          }}
        >
          <Plus size={16} />
          New snippet
        </button>
      }
    >
      <PrivateSearchNotice target={target} />
      {editor && (
        <section className="ps-editor">
          <FormError message={storageError} />
          <EditorHeading
            title={editor.id ? "Edit snippet" : "Create a snippet"}
            onDiscard={() => {
              editingSession.current++;
              setEditor(null);
              setSaveNotice("");
            }}
            dirty={snippetHasChanges(editor)}
          />
          <form
            ref={snippetForm}
            onSubmit={async (event) => {
              event.preventDefault();
              if (saving.current) return;
              saving.current = true;
              const submitted = editor;
              const session = editingSession.current;
              try {
                const result = await action.run<Snippet>(
                  "/workspace/snippets" +
                    (submitted.id
                      ? "/" + encodeURIComponent(submitted.id)
                      : ""),
                  submitted.id ? "PUT" : "POST",
                  snippetPayload(submitted),
                  "Private snippet saved",
                );
                if (result === undefined || session !== editingSession.current)
                  return;
                const saved = {
                  ...result,
                  description: result.description ?? "",
                };
                setSaveNotice(
                  "Submitted version saved. Your newer edits remain open.",
                );
                setEditor((current) => {
                  if (!current || session !== editingSession.current)
                    return current;
                  const latest = normalizeSnippetEditor(current);
                  const merged = acknowledgeSnippetSave(
                    latest,
                    submitted,
                    saved,
                  );
                  return latest.language === submitted.language &&
                    !snippetHasChanges(merged)
                    ? null
                    : merged;
                });
              } finally {
                saving.current = false;
              }
            }}
          >
            <div className="ps-form-columns">
              <Field label="Snippet title">
                <input
                  required
                  maxLength={100}
                  value={editor.title}
                  onChange={(event) =>
                    setEditor({ ...editor, title: event.target.value })
                  }
                />
              </Field>
              <Field label="Description">
                <input
                  maxLength={2000}
                  value={editor.description}
                  onChange={(event) =>
                    setEditor({ ...editor, description: event.target.value })
                  }
                />
              </Field>
            </div>
            <p className="small muted">
              Changing language restores its independent draft. Saving a
              different language creates a separate snippet; your saved source
              in other languages remains intact.
            </p>
            {saveNotice && (
              <p className="notice" role="status">
                {otherUnsavedSnippetLanguages(editor).length
                  ? "Current language saved. Other language drafts are still open and have not been overwritten."
                  : saveNotice}
              </p>
            )}
            {otherUnsavedSnippetLanguages(editor).length > 0 && (
              <p className="small muted">
                Other unsaved language drafts:{" "}
                {otherUnsavedSnippetLanguages(editor)
                  .map(languageLabel)
                  .join(", ")}
                . Switch languages to review and save each one.
              </p>
            )}
            <div className="ps-full-editor">
              <Suspense fallback={<Loading />}>
                <FullCodeEditor
                  execution
                  onSave={() => snippetForm.current?.requestSubmit()}
                  saveDisabled={action.busy}
                  workspaceId="private-snippets"
                  onReset={() =>
                    setEditor({
                      ...editor,
                      code: getLanguageStarter(editor.language),
                    })
                  }
                  value={editor.code}
                  language={getEditorLanguage(editor.language)!.id}
                  onLanguageChange={(language) => {
                    setEditor(switchSnippetLanguage(editor, language));
                    setSaveNotice("");
                  }}
                  filename={
                    editor.language === "JAVA"
                      ? (editor.code.match(
                          /\bpublic\s+(?:(?:final|abstract)\s+)?(?:class|record|interface|enum)\s+([A-Za-z_$][\w$]*)/,
                        )?.[1] ?? "Main") + ".java"
                      : getEditorLanguage(editor.language)!.filename
                  }
                  ariaLabel="Snippet code"
                  height="480px"
                  onChange={(value) => setEditor({ ...editor, code: value })}
                  statusText="Save snippet stores private source. It does not run tests or award verified completion."
                />
              </Suspense>
            </div>
            <div className="ps-editor-provenance">
              <span>
                {config?.executionAvailable
                  ? "Trusted exercise submission is separate from this private workspace. Saving a snippet is never verification."
                  : "Hosted verification is unavailable. Editing and saving do not execute code."}
              </span>
              {(["JAVA", "SQL"] as string[]).includes(editor.language) && (
                <Link to={editor.language === "SQL" ? "/sql" : "/dsa"}>
                  Open an exercise <ArrowRight size={14} />
                </Link>
              )}
              <small>
                {editor.code.length.toLocaleString()} / 100,000 characters
              </small>
            </div>
            <FormError
              message={
                editor.code.length > 100000
                  ? "This draft is above 100,000 characters. Shorten it before saving; your current text has been preserved."
                  : action.error
              }
            />
            <button
              className="primary"
              disabled={action.busy || editor.code.length > 100000}
            >
              <Save size={15} />
              {action.busy ? "Saving..." : "Save snippet"}
            </button>
          </form>
        </section>
      )}
      <div className="ps-toolbar">
        <SearchBox
          label="Search your snippets"
          value={search}
          onChange={setSearch}
        />
        <select
          aria-label="Filter snippets by language"
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
        >
          <option value="ALL">All languages</option>
          {languages.map((language) => (
            <option key={language.id} value={language.storageId}>
              {language.label}
            </option>
          ))}
        </select>
        <span>{visible.length} in this view</span>
      </div>
      {!editor && <FormError message={action.error} />}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : visible.length ? (
        <div className="ps-snippet-grid">
          {visible.map((item) => (
            <article
              className="ps-card ps-snippet-card"
              key={item.id}
              aria-label={item.title}
              {...target.attributes(item.id)}
            >
              <div className="ps-card-top">
                <span className="ps-language">
                  <Code2 size={14} />
                  {languageLabel(item.language)}
                </span>
                <small>
                  {item.updatedAt
                    ? learningDateTime(item.updatedAt, user?.timezone)
                    : ""}
                </small>
              </div>
              <h2>{item.title}</h2>
              {item.description && <p>{item.description}</p>}
              <div className="ps-code-preview">
                Private source is loaded only when you open this snippet.
              </div>
              <div className="ps-card-bottom">
                <button
                  disabled={!!editor || action.busy}
                  onClick={async () => {
                    const session = ++editingSession.current;
                    const saved = await action.run<Snippet>(
                      "/workspace/snippets/" + encodeURIComponent(item.id),
                      "GET",
                      undefined,
                      "",
                    );
                    if (saved && session === editingSession.current) {
                      setSaveNotice("");
                      setEditor(
                        createSnippetEditor({
                          id: saved.id,
                          title: saved.title,
                          description: saved.description ?? "",
                          language: saved.language,
                          code: saved.code,
                          contentId: saved.contentId,
                          tags: saved.tags ?? [],
                        }),
                      );
                    }
                  }}
                >
                  Open snippet
                </button>
                <DeleteControl
                  name={item.title}
                  busy={action.busy || editor?.id === item.id}
                  onDelete={() =>
                    action.run(
                      "/workspace/snippets/" + encodeURIComponent(item.id),
                      "DELETE",
                      undefined,
                      "Snippet deleted",
                    )
                  }
                />
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          title={
            search || language !== "ALL"
              ? "No matching snippets."
              : "Keep your next useful idea."
          }
        >
          Save a private source draft. No repository credentials, execution
          result or public sharing is involved.
        </Empty>
      )}
    </SpaceShell>
  );
}

export function BugTracker() {
  const { user } = useSession();
  return (
    <RequireUser>
      <BugsInner key={user?.id} />
    </RequireUser>
  );
}
function BugsInner() {
  const { user } = useSession();
  const action = useAction();
  const q = useQuery({
    queryKey: ["workspace", "bugs", user?.id],
    queryFn: () => api<Collection<Issue>>("/workspace/bugs"),
  });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [editor, setEditor] = useSessionDraft<IssueEditor | null>(
    "personal-bug-editor",
    null,
  );
  useUnsaved(changed(editor));
  const target = usePrivateSearchTarget(
    "bug",
    user?.id,
    entries(q.data),
    q.data !== undefined && !q.isError,
  );
  const visible = entries(q.data).filter(
    (item) =>
      item.id === target.targetId ||
      ((status === "ALL" || item.status === status) &&
        (item.title + " " + item.description)
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  return (
    <SpaceShell
      title="Bug Tracker"
      description="Keep a private trail of symptoms, hypotheses and fixes from your practice."
      actions={
        <button
          className="primary"
          disabled={!!editor || entries(q.data).length >= 200}
          onClick={() =>
            setEditor(
              editValue({
                title: "",
                description: "",
                status: "OPEN" as const,
                rootCause: "",
                resolution: "",
              }),
            )
          }
        >
          <Plus size={16} />
          Track a bug
        </button>
      }
    >
      <PrivateSearchNotice target={target} />
      {editor && (
        <section className="ps-editor">
          <EditorHeading
            title={editor.id ? "Edit investigation" : "Track a bug"}
            onDiscard={() => setEditor(null)}
            dirty={changed(editor)}
          />
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              const result = await action.run<Issue>(
                "/workspace/bugs" +
                  (editor.id ? "/" + encodeURIComponent(editor.id) : ""),
                editor.id ? "PUT" : "POST",
                bodyOf(editor),
                "Private bug record saved",
              );
              if (result !== undefined) setEditor(null);
            }}
          >
            <div className="ps-form-columns">
              <Field label="Bug title">
                <input
                  required
                  maxLength={120}
                  value={editor.title}
                  onChange={(event) =>
                    setEditor({ ...editor, title: event.target.value })
                  }
                />
              </Field>
              <Field label="Investigation status">
                <select
                  value={editor.status}
                  onChange={(event) =>
                    setEditor({
                      ...editor,
                      status: event.target.value as Issue["status"],
                    })
                  }
                >
                  <option value="OPEN">Open</option>
                  <option value="INVESTIGATING">Investigating</option>
                  <option value="RESOLVED">Resolved</option>
                </select>
              </Field>
            </div>
            <Field
              label="Investigation notes"
              hint="Describe the symptom, reproduction, root cause, proposed fix and remaining uncertainty."
            >
              <textarea
                rows={10}
                required
                maxLength={16000}
                value={editor.description}
                onChange={(event) =>
                  setEditor({ ...editor, description: event.target.value })
                }
              />
            </Field>
            <div className="ps-form-columns">
              <Field label="Root cause">
                <textarea
                  rows={5}
                  maxLength={16000}
                  value={editor.rootCause ?? ""}
                  onChange={(event) =>
                    setEditor({ ...editor, rootCause: event.target.value })
                  }
                />
              </Field>
              <Field label="Resolution and limits">
                <textarea
                  rows={5}
                  maxLength={16000}
                  value={editor.resolution ?? ""}
                  onChange={(event) =>
                    setEditor({ ...editor, resolution: event.target.value })
                  }
                />
              </Field>
            </div>
            <FormError message={action.error} />
            <button className="primary" disabled={action.busy}>
              <Save size={15} />
              {action.busy ? "Saving..." : "Save bug record"}
            </button>
          </form>
        </section>
      )}
      <div className="ps-toolbar">
        <SearchBox
          label="Search your bugs"
          value={search}
          onChange={setSearch}
        />
        <select
          aria-label="Filter bugs by status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="ALL">All statuses</option>
          <option value="OPEN">Open</option>
          <option value="INVESTIGATING">Investigating</option>
          <option value="RESOLVED">Resolved</option>
        </select>
        <span>{visible.length} in this view</span>
      </div>
      {!editor && <FormError message={action.error} />}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : visible.length ? (
        <div className="ps-bug-list">
          {visible.map((item) => (
            <article
              className="ps-card ps-bug-card"
              key={item.id}
              aria-label={item.title}
              {...target.attributes(item.id)}
            >
              <div className="ps-bug-heading">
                <span className="ps-card-icon">
                  <Bug size={20} />
                </span>
                <div>
                  <span
                    className={
                      "ps-status ps-status-" + item.status.toLowerCase()
                    }
                  >
                    {item.status.replaceAll("_", " ")}
                  </span>
                  <h2>{item.title}</h2>
                </div>
                <div className="ps-card-actions">
                  <button
                    disabled={!!editor || action.busy}
                    onClick={() =>
                      setEditor(
                        editValue({
                          id: item.id,
                          title: item.title,
                          description: item.description,
                          status: item.status,
                          rootCause: item.rootCause ?? "",
                          resolution: item.resolution ?? "",
                          contentId: item.contentId,
                        }),
                      )
                    }
                  >
                    Edit
                  </button>
                  <DeleteControl
                    name={item.title}
                    busy={action.busy || editor?.id === item.id}
                    onDelete={() =>
                      action.run(
                        "/workspace/bugs/" + encodeURIComponent(item.id),
                        "DELETE",
                        undefined,
                        "Bug record deleted",
                      )
                    }
                  />
                </div>
              </div>
              <p className="ps-bug-description">{item.description}</p>
              {item.rootCause && (
                <div className="ps-bug-finding">
                  <strong>Root cause</strong>
                  <p>{item.rootCause}</p>
                </div>
              )}
              {item.resolution && (
                <div className="ps-bug-finding">
                  <strong>Resolution and limits</strong>
                  <p>{item.resolution}</p>
                </div>
              )}
              <div className="ps-bug-footer">
                <label>
                  Move investigation
                  <select
                    aria-label={"Change status for " + item.title}
                    value={item.status}
                    disabled={action.busy || editor?.id === item.id}
                    onChange={(event) =>
                      void action.run(
                        "/workspace/bugs/" + encodeURIComponent(item.id),
                        "PUT",
                        {
                          title: item.title,
                          description: item.description,
                          status: event.target.value,
                          rootCause: item.rootCause ?? "",
                          resolution: item.resolution ?? "",
                          contentId: item.contentId,
                        },
                        "Investigation status updated",
                      )
                    }
                  >
                    <option value="OPEN">Open</option>
                    <option value="INVESTIGATING">Investigating</option>
                    <option value="RESOLVED">Resolved</option>
                  </select>
                </label>
                <span>
                  {item.updatedAt
                    ? learningDateTime(item.updatedAt, user?.timezone)
                    : ""}
                </span>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty
          title={
            search || status !== "ALL"
              ? "No matching investigations."
              : "Give the next bug a paper trail."
          }
        >
          Track your own learning issues. Statuses are your own records, not an
          automated assessment of a fix.
        </Empty>
      )}
    </SpaceShell>
  );
}

export { FocusSessions } from "./focus-session";
