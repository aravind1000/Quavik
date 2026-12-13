import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import {
  Check,
  Copy,
  Download,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  RotateCcw,
  Square,
  Terminal,
  Upload,
  X,
} from "lucide-react";
import type { CodeEditorProps } from "./editor";
import { getEditorLanguage, type EditorLanguageId } from "./editor-languages";
import { getLanguageStarter } from "./language-templates";
import { LocalCodeRunner, type LocalRunnerControls } from "./local-code-runner";
import type { Example } from "./types";
import { Loading, useSession } from "./ui";
import "./code-workbench.css";

const SourceEditor = lazy(() =>
  import("./editor").then((module) => ({ default: module.CodeEditor })),
);
export interface CodeWorkbenchProps extends CodeEditorProps {
  execution?: boolean;
  samples?: Example[];
  schema?: string;
  workspaceId?: string;
  unavailableReason?: string;
  maxLength?: number;
  allowScratchTabs?: boolean;
  runLabel?: string;
}
interface ScratchTab {
  id: string;
  label: string;
  language: EditorLanguageId;
  code: string;
  buffers?: Partial<Record<EditorLanguageId, string>>;
}
interface LocalTabs {
  tabs: ScratchTab[];
  active: string;
}
const emptyTabs: LocalTabs = { tabs: [], active: "primary" };
const starter = getLanguageStarter;
function readTabs(key: string): LocalTabs {
  try {
    // Read the same owner's previous brand key only when no Quavik draft exists.
    const raw =
      sessionStorage.getItem(key) ??
      sessionStorage.getItem(key.replace(/^quavik-ide:/, "logicrally-ide:"));
    if (!raw || raw.length > 4000000) return emptyTabs;
    const data = JSON.parse(raw);
    if (!Array.isArray(data.tabs) || data.tabs.length > 4) return emptyTabs;
    const ids = new Set<string>();
    const labels = new Set<string>();
    for (const tab of data.tabs) {
      if (
        typeof tab.id !== "string" ||
        tab.id === "primary" ||
        !/^[a-zA-Z0-9-]{1,64}$/.test(tab.id) ||
        ids.has(tab.id) ||
        typeof tab.label !== "string" ||
        !/^Code [2-9]$/.test(tab.label) ||
        labels.has(tab.label) ||
        !getEditorLanguage(tab.language) ||
        typeof tab.code !== "string" ||
        tab.code.length > 100000
      )
        return emptyTabs;
      ids.add(tab.id);
      labels.add(tab.label);
      if (
        tab.buffers !== undefined &&
        (!tab.buffers ||
          typeof tab.buffers !== "object" ||
          Array.isArray(tab.buffers) ||
          Object.keys(tab.buffers).length > 20 ||
          Object.entries(tab.buffers).some(
            ([language, code]) =>
              !getEditorLanguage(language) ||
              typeof code !== "string" ||
              code.length > 100000,
          ))
      )
        return emptyTabs;
    }
    return {
      tabs: data.tabs,
      active:
        data.active === "primary" || ids.has(data.active)
          ? data.active
          : "primary",
    };
  } catch {
    return emptyTabs;
  }
}
function download(text: string, filename: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CodeWorkbench(props: CodeWorkbenchProps) {
  const { user } = useSession();
  const [expanded, setExpanded] = useState(false);
  const [split, setSplit] = useState(65);
  const [inputSplit, setInputSplit] = useState(46);
  const focusTab = useRef(false);
  const storageKey =
    "quavik-ide:" +
    (user?.id ?? "anon") +
    ":" +
    (props.workspaceId ?? props.ariaLabel ?? props.filename ?? "source");
  // Identity changes are derived before effects, so another account cannot see this tab's source.
  const [stored, setStored] = useState(() => ({
    key: storageKey,
    value: readTabs(storageKey),
  }));
  const local = stored.key === storageKey ? stored.value : readTabs(storageKey);
  const [storageError, setStorageError] = useState("");
  const updateTabs = (value: LocalTabs) =>
    setStored({ key: storageKey, value });
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(local));
      setStorageError("");
    } catch {
      setStorageError(
        "Scratch tabs could not be stored. Download your code before leaving this page.",
      );
    }
  }, [storageKey, local]);
  const tab = local.tabs.find((item) => item.id === local.active);
  const primary = !tab;
  const language = tab?.language ?? props.language ?? "java";
  const code = tab?.code ?? props.value;
  const limit = Math.min(props.maxLength ?? 100000, 100000);
  const [editError, setEditError] = useState("");
  const change = (value: string) => {
    if (props.readOnly) return;
    if (value.length > limit) {
      setEditError(
        "This editor supports up to " +
          limit.toLocaleString() +
          " characters. The oversized edit was not applied.",
      );
      return;
    }
    setEditError("");
    if (tab)
      updateTabs({
        ...local,
        tabs: local.tabs.map((item) =>
          item.id === tab.id ? { ...item, code: value } : item,
        ),
      });
    else props.onChange(value);
  };
  const changeLanguage = tab
    ? (next: EditorLanguageId) =>
        next === tab.language
          ? undefined
          : updateTabs({
              ...local,
              tabs: local.tabs.map((item) =>
                item.id === tab.id
                  ? {
                      ...item,
                      language: next,
                      code: item.buffers?.[next] ?? starter(next),
                      buffers: { ...item.buffers, [item.language]: item.code },
                    }
                  : item,
              ),
            })
    : props.onLanguageChange;
  const canAdd =
    (props.allowScratchTabs ?? props.execution === true) && !props.readOnly;
  const activeSamples = primary ? props.samples : undefined;
  const activeSchema = primary ? props.schema : undefined;
  const runtimeKey = storageKey + ":" + local.active;
  return (
    <LocalCodeRunner
      key={runtimeKey}
      language={language}
      code={code}
      samples={activeSamples}
      schema={activeSchema}
    >
      {(runner) => (
        <WorkbenchView
          {...props}
          runner={runner}
          language={language}
          value={code}
          onChange={change}
          onLanguageChange={changeLanguage}
          filename={
            tab ? getEditorLanguage(language)!.filename : props.filename
          }
          storageError={storageError || editError}
          primary={primary}
          local={local}
          updateTabs={updateTabs}
          canAdd={canAdd}
          samples={activeSamples}
          schema={activeSchema}
          expanded={expanded}
          setExpanded={setExpanded}
          split={split}
          setSplit={setSplit}
          inputSplit={inputSplit}
          setInputSplit={setInputSplit}
          focusTab={focusTab}
        />
      )}
    </LocalCodeRunner>
  );
}

function WorkbenchView(
  props: CodeWorkbenchProps & {
    runner: LocalRunnerControls;
    storageError: string;
    primary: boolean;
    local: LocalTabs;
    updateTabs: (value: LocalTabs) => void;
    canAdd: boolean;
    expanded: boolean;
    setExpanded: Dispatch<SetStateAction<boolean>>;
    split: number;
    setSplit: Dispatch<SetStateAction<number>>;
    inputSplit: number;
    setInputSplit: Dispatch<SetStateAction<number>>;
    focusTab: RefObject<boolean>;
  },
) {
  const {
    runner,
    local,
    updateTabs,
    expanded,
    setExpanded,
    split,
    setSplit,
    inputSplit,
    setInputSplit,
    focusTab,
  } = props;
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const inputFile = useRef<HTMLInputElement>(null);
  const currentInput = useRef(runner.stdin);
  currentInput.current = runner.stdin;
  const [notice, setNotice] = useState("");
  const drag = useRef<"code" | "input" | null>(null);
  const isSample = !!props.samples?.length;
  const executable = props.execution === true && !props.readOnly;
  const runnable = executable && runner.available;
  const reason = !executable
    ? (props.unavailableReason ??
      (props.readOnly
        ? "This reference is read only. Copy or download it to study locally."
        : "This is a source-editing workspace. Save your changes using the page action; no application build or evaluator runs here."))
    : runner.unavailableReason;
  useEffect(() => {
    if (!expanded) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const inert: { element: HTMLElement; value: boolean }[] = [];
    let branch: HTMLElement | null = root.current;
    while (branch?.parentElement) {
      for (const sibling of branch.parentElement.children)
        if (sibling !== branch && sibling instanceof HTMLElement) {
          inert.push({ element: sibling, value: sibling.inert });
          sibling.inert = true;
        }
      branch = branch.parentElement;
      if (branch === document.body) break;
    }
    fullButton.current?.focus();
    const keyboard = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (event.target as HTMLElement)?.closest(".language-selector-panel")
      )
        return;
      if (event.key === "Escape") {
        event.preventDefault();
        setExpanded(false);
      }
      if (event.key !== "Tab") return;
      const elements = [
        ...(root.current?.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex="0"]',
        ) ?? []),
      ].filter(
        (element) =>
          element.tabIndex >= 0 &&
          element.getClientRects().length &&
          !element.closest("[hidden],[inert]"),
      );
      const first = elements[0],
        last = elements.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !root.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !root.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", keyboard);
    return () => {
      document.body.style.overflow = overflow;
      inert.forEach((item) => {
        item.element.inert = item.value;
      });
      document.removeEventListener("keydown", keyboard);
      const restore = fullButton.current ?? previous;
      if (restore?.isConnected) restore.focus();
    };
  }, [expanded]);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Copied to clipboard.");
    } catch {
      setNotice(
        "Clipboard access is unavailable. Select the text and copy it with your keyboard.",
      );
    }
  };
  const output = runner.result
    ? [
        runner.result.status.replaceAll("_", " "),
        runner.result.stdout,
        runner.result.stderr,
        ...(runner.result.samples ?? []).map(
          (sample, index) =>
            "Sample " +
            (index + 1) +
            ": " +
            (sample.passed ? "passed" : "failed") +
            "\nInput: " +
            sample.input +
            "\nExpected: " +
            sample.expected +
            "\nActual: " +
            sample.actual,
        ),
        "LOCAL_UNVERIFIED",
      ]
        .filter(Boolean)
        .join("\n\n")
    : "";
  useEffect(() => {
    if (!focusTab.current) return;
    root.current
      ?.querySelector<HTMLButtonElement>('.cw-code-tab[aria-selected="true"]')
      ?.focus();
    focusTab.current = false;
  }, [local.active, focusTab]);
  const selectTab = (active: string) => {
    focusTab.current = true;
    updateTabs({ ...local, active });
  };
  const keyboardTab = (event: KeyboardEvent, index: number) => {
    const ids = ["primary", ...local.tabs.map((tab) => tab.id)];
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % ids.length
        : event.key === "ArrowLeft"
          ? (index - 1 + ids.length) % ids.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? ids.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    selectTab(ids[next]);
    const buttons =
      root.current?.querySelectorAll<HTMLButtonElement>(".cw-code-tab");
    buttons?.[next]?.focus();
  };
  const tabs = (
    <div className="cw-tabs" role="tablist" aria-label="Code files">
      {[{ id: "primary", label: "Code 1" }, ...local.tabs].map((tab, index) => (
        <div
          className="cw-tab"
          data-active={
            local.active === tab.id || (props.primary && tab.id === "primary")
          }
          key={tab.id}
        >
          <button
            type="button"
            className="cw-code-tab"
            id={id + "-tab-" + tab.id}
            role="tab"
            aria-selected={
              local.active === tab.id || (props.primary && tab.id === "primary")
            }
            aria-controls={id + "-source"}
            tabIndex={local.active === tab.id ? 0 : -1}
            onClick={() => selectTab(tab.id)}
            onKeyDown={(event) => keyboardTab(event, index)}
            title={
              tab.id === "primary"
                ? props.filename
                : "Scratch tab · stored only in this browser tab"
            }
          >
            {tab.label}
          </button>
          {tab.id !== "primary" && (
            <button
              className="cw-close-tab"
              type="button"
              aria-label={"Close " + tab.label}
              onClick={() => {
                if (
                  !window.confirm(
                    "Close " +
                      tab.label +
                      "? Download any code you want to keep first.",
                  )
                )
                  return;
                focusTab.current = true;
                updateTabs({
                  tabs: local.tabs.filter((item) => item.id !== tab.id),
                  active: local.active === tab.id ? "primary" : local.active,
                });
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
      ))}
      {props.canAdd && (
        <button
          type="button"
          className="cw-new-tab"
          aria-label="New code tab"
          disabled={local.tabs.length >= 4 || runner.busy}
          title="New scratch tab · kept only in this browser tab"
          onClick={() => {
            const next = [2, 3, 4, 5, 6].find(
              (number) =>
                !local.tabs.some((tab) => tab.label === "Code " + number),
            )!;
            const tab = {
              id: crypto.randomUUID(),
              label: "Code " + next,
              language: props.language ?? "java",
              code: starter(props.language ?? "java"),
            };
            focusTab.current = true;
            updateTabs({ tabs: [...local.tabs, tab], active: tab.id });
          }}
        >
          <Plus size={17} />
        </button>
      )}
    </div>
  );
  const run = (
    <div className="cw-run-actions">
      {runner.busy && (
        <button
          type="button"
          className="cw-stop"
          aria-label="Stop"
          onClick={runner.cancel}
        >
          <Square size={14} />
          <span>Stop</span>
        </button>
      )}
      <button
        type="button"
        className="cw-run"
        aria-label={props.runLabel ?? "Run code"}
        disabled={!runnable || runner.busy || !props.value.trim()}
        title={
          reason ??
          "Run in a separate local browser environment; results are unverified"
        }
        onClick={runner.run}
      >
        {runner.busy ? (
          <LoaderCircle size={17} className="spin" />
        ) : (
          <Play size={17} fill="currentColor" />
        )}
        <span>
          {runner.busy
            ? runner.phase === "loading"
              ? "Loading…"
              : "Running…"
            : (props.runLabel ?? "Run")}
        </span>
      </button>
    </div>
  );
  const height =
    typeof props.height === "number"
      ? props.height + "px"
      : (props.height ?? "480px");
  const style = {
    "--cw-height": "calc(" + height + " + 130px)",
    "--cw-code": split + "%",
    "--cw-input": inputSplit + "%",
  } as CSSProperties;
  return (
    <div
      className={"code-workbench " + (expanded ? "cw-expanded" : "")}
      style={style}
      ref={root}
      role={expanded ? "dialog" : "region"}
      aria-modal={expanded || undefined}
      aria-label={expanded ? "Full screen code workspace" : "Code workspace"}
    >
      <div className="cw-layout">
        <div
          className="cw-code-pane"
          id={id + "-source"}
          role="tabpanel"
          aria-labelledby={id + "-tab-" + local.active}
        >
          <Suspense fallback={<Loading />}>
            <SourceEditor
              {...props}
              height="100%"
              tabs={tabs}
              headerActions={
                <button
                  type="button"
                  className="cw-fullscreen"
                  ref={fullButton}
                  aria-label={
                    expanded ? "Exit full screen" : "Enter full screen"
                  }
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
              }
              toolbarActions={run}
              onSave={props.primary ? props.onSave : undefined}
              saveDisabled={props.saveDisabled || runner.busy}
              onReset={
                props.primary
                  ? props.onReset
                  : () => props.onChange(starter(props.language ?? "java"))
              }
              onImport={
                !props.readOnly ? (code) => props.onChange(code) : undefined
              }
              statusText={
                props.primary
                  ? props.statusText
                  : "Scratch tab · independent of Code 1, kept only in this browser tab. Download to keep a copy."
              }
            />
          </Suspense>
        </div>
        <div
          className="cw-splitter cw-column-splitter"
          role="separator"
          aria-label="Resize code and input panels"
          aria-orientation="vertical"
          tabIndex={0}
          aria-valuemin={40}
          aria-valuemax={75}
          aria-valuenow={split}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              setSplit((value) =>
                Math.max(
                  40,
                  Math.min(75, value + (event.key === "ArrowRight" ? 3 : -3)),
                ),
              );
            }
          }}
          onPointerDown={(event) => {
            drag.current = "code";
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onPointerMove={(event) => {
            if (drag.current !== "code") return;
            const rect = root.current!.getBoundingClientRect();
            setSplit(
              Math.max(
                40,
                Math.min(75, ((event.clientX - rect.left) / rect.width) * 100),
              ),
            );
          }}
        />
        <div className="cw-io">
          <section className="cw-panel cw-input" aria-label="Input">
            <header>
              <h3>Input</h3>
              <div>
                <button
                  type="button"
                  aria-label="Upload input"
                  title="Upload a text input file"
                  disabled={
                    props.readOnly ||
                    !executable ||
                    runner.normalized === "sql" ||
                    !!props.schema ||
                    isSample
                  }
                  onClick={() => inputFile.current?.click()}
                >
                  <Upload size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Copy input"
                  disabled={
                    !runner.stdin || !executable || runner.normalized === "sql"
                  }
                  onClick={() => void copy(runner.stdin)}
                >
                  <Copy size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Reset input"
                  disabled={
                    !runner.stdin ||
                    props.readOnly ||
                    !executable ||
                    runner.normalized === "sql"
                  }
                  onClick={() => {
                    if (window.confirm("Clear standard input?"))
                      runner.setStdin("");
                  }}
                >
                  <RotateCcw size={16} />
                </button>
              </div>
            </header>
            <input
              type="file"
              accept=".txt,.csv,.in,text/plain"
              aria-label="Input text file"
              hidden
              ref={inputFile}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (
                  !file ||
                  !executable ||
                  props.schema ||
                  isSample ||
                  runner.normalized === "sql"
                )
                  return;
                const baseline = runner.stdin;
                if (file.size > 32768) {
                  setNotice(
                    "Input files must be 32 KiB or smaller. Your input was preserved.",
                  );
                  return;
                }
                try {
                  const text = await file.text();
                  if (currentInput.current !== baseline) {
                    setNotice(
                      "Input changed while the file was loading. Upload again to replace it.",
                    );
                    return;
                  }
                  if (text.includes("\0") || text.length > 32768)
                    throw new Error();
                  runner.setStdin(text);
                  setNotice("Input loaded from " + file.name + ".");
                } catch {
                  setNotice(
                    "This input file could not be read as bounded plain text. Your input was preserved.",
                  );
                }
              }}
            />
            {isSample || props.schema ? (
              <div className="cw-fixtures">
                <p>Visible exercise fixtures</p>
                {(props.samples ?? []).map((sample, index) => (
                  <details key={index}>
                    <summary>Sample {index + 1}</summary>
                    <pre>{sample.input}</pre>
                    <small>Expected</small>
                    <pre>{sample.output}</pre>
                  </details>
                ))}
                {props.schema && (
                  <details>
                    <summary>Synthetic SQL schema</summary>
                    <pre>{props.schema}</pre>
                  </details>
                )}
                <small>
                  Exercise runs use these declared fixtures. Scratch tabs use
                  their own input.
                </small>
              </div>
            ) : (
              <textarea
                aria-label="Local standard input"
                placeholder={
                  runner.normalized === "sql"
                    ? "SQL queries do not use standard input."
                    : "Enter input…"
                }
                value={runner.normalized === "sql" ? "" : runner.stdin}
                maxLength={32768}
                disabled={
                  props.readOnly || !executable || runner.normalized === "sql"
                }
                spellCheck={false}
                onChange={(event) => runner.setStdin(event.target.value)}
              />
            )}
            <details className="cw-runtime-details">
              <summary>
                Runtime details {executable && <span>· Local, unverified</span>}
              </summary>
              <div>
                <p>
                  {reason ??
                    runner.runtimeName +
                      " runs in a separate browser environment with no application session or database connection."}
                </p>
                {executable && runner.normalized === "java" && !isSample && (
                  <label>
                    Java main class
                    <input
                      aria-label="Java main class"
                      value={runner.effectiveMainClass}
                      maxLength={200}
                      onChange={(event) =>
                        runner.setMainClass(event.target.value)
                      }
                    />
                  </label>
                )}
                {executable && runner.normalized === "java" && (
                  <p>
                    Java runtime by{" "}
                    <a
                      href="https://cheerpj.com"
                      target="_blank"
                      rel="noreferrer"
                    >
                      CheerpJ 5.0
                    </a>
                    . Runtime assets download from its official CDN. Additional
                    dependencies and network services are unavailable.
                  </p>
                )}
                {executable && runner.normalized === "sql" && (
                  <p>
                    SQLite practice · PostgreSQL-specific syntax can differ.
                    Exercise queries are read only in a fresh in-memory
                    database. Row order and duplicate values are significant.
                  </p>
                )}
                {executable &&
                  ["javascript", "typescript"].includes(runner.normalized) && (
                    <p>
                      Use console.log, stdin or readline(). Node.js/browser APIs
                      and package imports are unavailable. TypeScript is
                      transpiled; this is not a project type check.
                    </p>
                  )}
                {executable && runner.normalized === "python" && (
                  <p>
                    Python standard library is available; third-party packages
                    are not installed.
                  </p>
                )}
                {executable && (
                  <p>
                    5-second run limit · 32 KiB output · no verified completion.
                    Use Stop to cancel runtime loading or execution.
                  </p>
                )}
              </div>
            </details>
          </section>
          <div
            className="cw-splitter cw-row-splitter"
            role="separator"
            aria-label="Resize input and output panels"
            aria-orientation="horizontal"
            tabIndex={0}
            aria-valuemin={25}
            aria-valuemax={70}
            aria-valuenow={inputSplit}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                setInputSplit((value) =>
                  Math.max(
                    25,
                    Math.min(70, value + (event.key === "ArrowDown" ? 3 : -3)),
                  ),
                );
              }
            }}
            onPointerDown={(event) => {
              drag.current = "input";
              event.currentTarget.setPointerCapture(event.pointerId);
              event.preventDefault();
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onPointerMove={(event) => {
              if (drag.current !== "input") return;
              const rect =
                event.currentTarget.parentElement!.getBoundingClientRect();
              setInputSplit(
                Math.max(
                  25,
                  Math.min(
                    70,
                    ((event.clientY - rect.top) / rect.height) * 100,
                  ),
                ),
              );
            }}
          />
          <section className="cw-panel cw-output" aria-label="Output">
            <header>
              <h3>Output</h3>
              <div>
                <button
                  type="button"
                  aria-label="Download output"
                  disabled={!output}
                  onClick={() => download(output, "quavik-output.txt")}
                >
                  <Download size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Copy output"
                  disabled={!output}
                  onClick={() => void copy(output)}
                >
                  <Copy size={16} />
                </button>
              </div>
            </header>
            {runner.result ? (
              <div
                className={
                  "cw-results local-result " +
                  (["FINISHED", "SAMPLES_PASSED"].includes(runner.result.status)
                    ? "local-success"
                    : "local-failure")
                }
                role="status"
              >
                <div className="cw-result-heading local-result-title">
                  <strong>{runner.result.status.replaceAll("_", " ")}</strong>
                  <span>Local · unverified</span>
                </div>
                {runner.isStale && (
                  <p className="local-stale">
                    Your code or inputs changed after this run. Run again to
                    test the current version.
                  </p>
                )}
                {runner.result.stdout && (
                  <div>
                    <h4 className="cw-log-heading">Output</h4>
                    <pre className="cw-stdout">{runner.result.stdout}</pre>
                  </div>
                )}
                {runner.result.stderr && (
                  <div>
                    <h4 className="cw-log-heading">Details</h4>
                    <pre className="cw-stderr">{runner.result.stderr}</pre>
                  </div>
                )}
                {runner.result.samples?.map((sample, index) => (
                  <details key={index} open={!sample.passed}>
                    <summary>
                      {sample.passed ? <Check size={12} /> : <X size={12} />}{" "}
                      Sample {index + 1}: {sample.passed ? "passed" : "failed"}
                    </summary>
                    <dl>
                      <dt>Input</dt>
                      <dd>
                        <pre>{sample.input}</pre>
                      </dd>
                      <dt>Expected</dt>
                      <dd>
                        <pre>{sample.expected}</pre>
                      </dd>
                      <dt>Actual</dt>
                      <dd>
                        <pre>{sample.actual}</pre>
                      </dd>
                    </dl>
                  </details>
                ))}
                {!runner.result.stdout &&
                  !runner.result.stderr &&
                  !runner.result.samples?.length && (
                    <p>Program finished without output.</p>
                  )}
                <small>
                  LOCAL_UNVERIFIED · Visible practice results never grant
                  acceptance or a verified badge.
                </small>
                {runner.result.durationMs !== undefined && (
                  <small>
                    {runner.result.durationMs} ms including runtime setup
                  </small>
                )}
              </div>
            ) : (
              <div className="cw-output-empty" role="status">
                <span className="cw-terminal">
                  {runner.busy ? (
                    <LoaderCircle size={24} className="spin" />
                  ) : (
                    <Terminal size={24} />
                  )}
                </span>
                <strong>
                  {runner.busy
                    ? runner.phase === "loading"
                      ? "Preparing runtime"
                      : "Running your code"
                    : runnable
                      ? "Ready to Run"
                      : "Source workspace"}
                </strong>
                <p>
                  {runner.busy
                    ? "You can stop the run at any time."
                    : runnable
                      ? "Write your code and click Run to see the output here."
                      : reason}
                </p>
              </div>
            )}
          </section>
        </div>
      </div>
      {props.storageError && (
        <p className="cw-notice" role="alert">
          {props.storageError}
        </p>
      )}
      {notice && (
        <p className="cw-notice" role="status">
          {notice}
          <button
            type="button"
            aria-label="Dismiss editor notice"
            onClick={() => setNotice("")}
          >
            <X size={12} />
          </button>
        </p>
      )}
    </div>
  );
}
