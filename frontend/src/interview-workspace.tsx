import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Code2, Download, Plus, Save, Trash2, PencilRuler } from "lucide-react";
import { api, ApiError } from "./api";
import { Loading, FormError, useSessionDraft } from "./ui";
import { InterviewWhiteboard } from "./interview-whiteboard";
import {
  emptyWhiteboard,
  parseWhiteboard,
  type WhiteboardValue,
} from "./interview-whiteboard-model";
import "./interview-workspace.css";
import { getLanguageStarter } from "./language-templates";
import type { EditorLanguageId } from "./editor-languages";

const Editor = lazy(() =>
  import("./code-workbench").then((module) => ({
    default: module.CodeWorkbench,
  })),
);
export type StudioFile = {
  id: string;
  path: string;
  language: string;
  content: string;
};
export type StudioWorkspace = {
  version: number;
  whiteboard: WhiteboardValue;
  files: StudioFile[];
  updatedAt?: string;
};
type Draft = { baseVersion: number; value: StudioWorkspace };
const languages: Record<string, string> = {
  JAVA: "Java",
  PYTHON: "Python",
  JAVASCRIPT: "JavaScript",
  TYPESCRIPT: "TypeScript",
  CPP: "C++",
  SQL: "SQL",
  PLAINTEXT: "Plain text",
};
const modes: Record<string, EditorLanguageId> = {
  JAVA: "java",
  PYTHON: "python",
  JAVASCRIPT: "javascript",
  TYPESCRIPT: "typescript",
  CPP: "cpp",
  SQL: "sql",
  PLAINTEXT: "plaintext",
};
const defaultPaths: Record<string, string> = {
  JAVA: "Main.java",
  PYTHON: "main.py",
  JAVASCRIPT: "main.js",
  TYPESCRIPT: "main.ts",
  CPP: "main.cpp",
  SQL: "query.sql",
  PLAINTEXT: "notes.txt",
};
const signature = (value: StudioWorkspace) =>
  JSON.stringify({ whiteboard: value.whiteboard, files: value.files });
export function validStudioWorkspace(value: unknown): value is StudioWorkspace {
  if (!value || typeof value !== "object") return false;
  const row = value as StudioWorkspace;
  if (
    !Number.isInteger(row.version) ||
    row.version < 0 ||
    !parseWhiteboard(row.whiteboard) ||
    !Array.isArray(row.files) ||
    row.files.length > 8
  )
    return false;
  const paths = new Set<string>(),
    ids = new Set<string>();
  let size = 0;
  return row.files.every((file) => {
    if (
      !file ||
      typeof file.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(file.id) ||
      ids.has(file.id) ||
      typeof file.path !== "string" ||
      file.path.length > 160 ||
      !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*(?:\.[A-Za-z0-9]{1,12})?$/.test(
        file.path,
      ) ||
      file.path.split("/").some((part) => part === "." || part === "..") ||
      paths.has(file.path.toLowerCase()) ||
      !Object.hasOwn(languages, file.language) ||
      typeof file.content !== "string" ||
      file.content.length > 12000
    )
      return false;
    paths.add(file.path.toLowerCase());
    ids.add(file.id);
    size += file.content.length;
    return size <= 36000;
  });
}
function download(value: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function InterviewWorkspace({
  sessionId,
  initial,
  view,
  visible,
  readOnly,
  busy: externalBusy,
  onView,
  onDirtyChange,
  onSaved,
  showModeSwitch = true,
}: {
  sessionId: string;
  initial?: StudioWorkspace;
  view: "whiteboard" | "files";
  visible: boolean;
  readOnly: boolean;
  busy?: boolean;
  onView: (view: "whiteboard" | "files") => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (workspace: StudioWorkspace) => void;
  showModeSwitch?: boolean;
}) {
  const fallback: StudioWorkspace = validStudioWorkspace(initial)
    ? initial
    : { version: 0, whiteboard: emptyWhiteboard(), files: [] };
  const [stored, setStored] = useSessionDraft<Draft>(
    `interview:${sessionId}:workspace-v1`,
    { baseVersion: fallback.version, value: fallback },
  );
  const draft =
    stored &&
    Number.isInteger(stored.baseVersion) &&
    validStudioWorkspace(stored.value)
      ? stored
      : { baseVersion: fallback.version, value: fallback };
  const [saved, setSaved] = useState(fallback);
  const [selected, setSelected] = useState(draft.value.files[0]?.id ?? "");
  const [path, setPath] = useState("Main.java");
  const [language, setLanguage] = useState("JAVA");
  const [busy, setBusy] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const alive = useRef(true);
  const pending = useRef(false);
  const dirty = signature(draft.value) !== signature(saved);
  const disabled = readOnly || Boolean(externalBusy) || reloading;
  const current =
    draft.value.files.find((file) => file.id === selected) ??
    draft.value.files[0];
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    if (
      pending.current ||
      !validStudioWorkspace(initial) ||
      initial.version === saved.version
    )
      return;
    if (dirty) {
      setConflict(true);
      return;
    }
    setSaved(initial);
    setStored({ baseVersion: initial.version, value: initial });
  }, [initial, busy]);
  function edit(next: StudioWorkspace) {
    if (disabled) return;
    if (!validStudioWorkspace(next)) {
      setError(
        "Keep at most 8 safe relative file paths, 12,000 characters per file and 36,000 characters in total.",
      );
      return;
    }
    setStored((old) => ({ baseVersion: old.baseVersion, value: next }));
    setNotice("");
    setError("");
  }
  async function save() {
    if (pending.current || disabled || conflict) return;
    const captured = { ...draft, value: structuredClone(draft.value) };
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api<StudioWorkspace>(
        `/interviews/sessions/${sessionId}/workspace`,
        "PUT",
        {
          expectedVersion: captured.baseVersion,
          whiteboard: captured.value.whiteboard,
          files: captured.value.files,
        },
      );
      if (!validStudioWorkspace(result))
        throw new Error(
          "The workspace response was invalid. Your local draft is kept.",
        );
      if (!alive.current) return;
      setSaved(result);
      setConflict(false);
      setStored((old) => ({
        baseVersion: result.version,
        value:
          signature(old.value) === signature(captured.value)
            ? result
            : { ...old.value, version: result.version },
      }));
      onSaved(result);
      setNotice("Whiteboard and files saved to your account.");
    } catch (failure) {
      if (!alive.current) return;
      if (failure instanceof ApiError && failure.status === 409)
        setConflict(true);
      setError(
        failure instanceof Error
          ? failure.message
          : "Workspace save failed. Your draft is kept.",
      );
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function reload() {
    if (
      pending.current ||
      (dirty &&
        !window.confirm(
          "Reload the saved workspace? Download your local draft first if you want to keep both versions.",
        ))
    )
      return;
    pending.current = true;
    setBusy(true);
    setReloading(true);
    try {
      const result = await api<StudioWorkspace>(
        `/interviews/sessions/${sessionId}/workspace`,
      );
      if (!validStudioWorkspace(result))
        throw new Error("Invalid workspace response.");
      if (!alive.current) return;
      setSaved(result);
      setStored({ baseVersion: result.version, value: result });
      setConflict(false);
      setError("");
      onSaved(result);
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not reload workspace.",
        );
    } finally {
      pending.current = false;
      if (alive.current) {
        setBusy(false);
        setReloading(false);
      }
    }
  }
  return (
    <section
      className="studio-workspace panel"
      hidden={!visible}
      aria-label="Interview whiteboard and codebase"
    >
      <header className="studio-workspace-heading">
        <div>
          <h3>Working room</h3>
          <p>Explain a design, sketch a flow, or work through source files.</p>
        </div>
        <div className="button-row">
          <button
            type="button"
            onClick={() =>
              download(draft.value, "quavik-interview-workspace.json")
            }
          >
            <Download size={14} /> Download workspace
          </button>
          <button
            type="button"
            disabled={!dirty || busy || disabled || conflict}
            onClick={() => void save()}
          >
            <Save size={14} />
            {busy ? "Saving workspace…" : "Save workspace"}
          </button>
        </div>
      </header>
      {showModeSwitch && (
        <div className="studio-workspace-modes">
          <button
            type="button"
            aria-pressed={view === "whiteboard"}
            onClick={() => onView("whiteboard")}
          >
            <PencilRuler size={14} />
            Whiteboard
          </button>
          <button
            type="button"
            aria-pressed={view === "files"}
            onClick={() => onView("files")}
          >
            <Code2 size={14} />
            Codebase
          </button>
        </div>
      )}
      <p className="studio-workspace-status" role="status">
        {notice
          ? notice + (dirty ? " Newer edits are still unsaved." : "")
          : dirty
            ? "Unsaved workspace · a draft is kept in this browser tab"
            : saved.version === 0
              ? "Empty workspace · save your first diagram or file"
              : `Saved workspace · version ${saved.version}`}
      </p>
      <FormError message={error} />
      {conflict && (
        <div className="inline-notice">
          <p>
            The saved workspace changed. Your local edits are preserved.
            Download them before reloading.
          </p>
          <button type="button" disabled={busy} onClick={() => void reload()}>
            Reload saved workspace
          </button>
        </div>
      )}
      {view === "whiteboard" ? (
        <InterviewWhiteboard
          value={draft.value.whiteboard}
          onChange={(whiteboard) => edit({ ...draft.value, whiteboard })}
          disabled={disabled}
          revisionKey={`${sessionId}:${draft.baseVersion}`}
          onError={setError}
        />
      ) : (
        <div className="studio-files-layout">
          <aside
            className="studio-file-tree"
            aria-label="Interview source files"
          >
            <h4>
              Source files <small>{draft.value.files.length}/8</small>
            </h4>
            {draft.value.files.map((file) => (
              <button
                key={file.id}
                type="button"
                aria-pressed={current?.id === file.id}
                onClick={() => setSelected(file.id)}
                title={file.path}
              >
                {file.path}
              </button>
            ))}
            {!readOnly && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const file = {
                    id: crypto.randomUUID(),
                    path: path.trim(),
                    language,
                    content: getLanguageStarter(modes[language]),
                  };
                  const next = {
                    ...draft.value,
                    files: [...draft.value.files, file],
                  };
                  if (!validStudioWorkspace(next)) {
                    setError(
                      "Choose a unique safe relative path and keep at most 8 files.",
                    );
                    return;
                  }
                  edit(next);
                  setSelected(file.id);
                }}
              >
                <label>
                  New file path
                  <input
                    value={path}
                    maxLength={160}
                    disabled={disabled || busy}
                    onChange={(event) => setPath(event.target.value)}
                  />
                </label>
                <label>
                  File language
                  <select
                    value={language}
                    disabled={disabled || busy}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (path === defaultPaths[language])
                        setPath(defaultPaths[next]);
                      setLanguage(next);
                    }}
                  >
                    {Object.entries(languages).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={disabled || busy || draft.value.files.length >= 8}
                >
                  <Plus size={13} />
                  Add file
                </button>
              </form>
            )}
          </aside>
          <div className="studio-file-editor">
            {current ? (
              <>
                <div className="studio-file-heading">
                  <strong>{current.path}</strong>
                  <span>{languages[current.language]}</span>
                  {!readOnly && (
                    <button
                      type="button"
                      disabled={disabled || busy}
                      aria-label={`Delete ${current.path}`}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Remove ${current.path} from this workspace draft? Save the workspace to apply the removal.`,
                          )
                        )
                          edit({
                            ...draft.value,
                            files: draft.value.files.filter(
                              (file) => file.id !== current.id,
                            ),
                          });
                      }}
                    >
                      <Trash2 size={13} />
                      Delete file
                    </button>
                  )}
                </div>
                <Suspense fallback={<Loading />}>
                  <Editor
                    key={current.id}
                    workspaceId={`interview:${sessionId}:file:${current.id}`}
                    value={current.content}
                    onChange={(content) =>
                      edit({
                        ...draft.value,
                        files: draft.value.files.map((file) =>
                          file.id === current.id ? { ...file, content } : file,
                        ),
                      })
                    }
                    language={modes[current.language]}
                    filename={current.path}
                    ariaLabel={`Interview source ${current.path}`}
                    height="380px"
                    readOnly={disabled}
                    maxLength={12000}
                    allowScratchTabs={false}
                    execution={current.language !== "PLAINTEXT"}
                    runLabel="Run current file"
                    statusText="Local, unverified practice. Source files are saved together; the runner executes only this file, not a repository build."
                  />
                </Suspense>
              </>
            ) : (
              <p className="studio-empty-files">
                Add a file to start coding. Your source files are private and
                saved with this interview workspace.
              </p>
            )}
          </div>
        </div>
      )}
      <p className="muted small">
        Save workspace before requesting feedback to include this version. In AI
        mode, saved diagram structure, labels, notes and source excerpts are
        shared with the AI provider. Diagrams and local runs do not award
        verified coding acceptance.
      </p>
    </section>
  );
}
