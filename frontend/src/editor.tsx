import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import {
  AlignLeft,
  Braces,
  Copy,
  Download,
  FileCode2,
  Minus,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import { useTheme } from "./ui";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "../node_modules/monaco-editor/esm/vs/editor/editor.api.js";
// Register core services before the first editor; JSON otherwise loads them too late.
import "monaco-editor/internal/common/workers.js";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import {
  ensureEditorLanguage,
  getEditorLanguage,
  type EditorLanguageId,
} from "./editor-languages";
import { LanguageSelector } from "./language-selector";
import "./editor-workbench-base.css";

(self as any).MonacoEnvironment = {
  getWorker: (_moduleId: string, label: string) =>
    label === "json" ? new JsonWorker() : new EditorWorker(),
};
loader.config({ monaco });

export interface CodeEditorProps {
  value: string;
  onChange: (code: string) => void;
  language?: EditorLanguageId;
  onLanguageChange?: (language: EditorLanguageId) => void;
  filename?: string;
  ariaLabel?: string;
  height?: string | number;
  readOnly?: boolean;
  statusText?: string;
  tabs?: ReactNode;
  headerActions?: ReactNode;
  toolbarActions?: ReactNode;
  footerActions?: ReactNode;
  onSave?: () => void;
  saveDisabled?: boolean;
  onReset?: () => void;
  onImport?: (code: string, filename: string) => void;
  hideFileActions?: boolean;
}
const filenames = {
  java: "Solution.java",
  sql: "query.sql",
  json: "content.json",
  markdown: "design.md",
};
const maxImportBytes = 100_000;

export function CodeEditor({
  value,
  onChange,
  language = "java",
  onLanguageChange,
  filename,
  ariaLabel = "Source code",
  height = "440px",
  readOnly = false,
  statusText = "Choose Save to persist your draft. Editing does not execute code.",
  tabs,
  headerActions,
  toolbarActions,
  footerActions,
  onSave,
  saveDisabled = false,
  onReset,
  onImport,
  hideFileActions = false,
}: CodeEditorProps) {
  const [loadedLanguage, setLoadedLanguage] = useState("");
  const [loadError, setLoadError] = useState("");
  const usePlainEditor = Boolean(loadError);
  const [notice, setNotice] = useState("");
  const [toolError, setToolError] = useState("");
  const [fontSize, setFontSize] = useState(12);
  const [wrap, setWrap] = useState(true);
  const [lineNumbers, setLineNumbers] = useState(true);
  const [cursor, setCursor] = useState({ lineNumber: 1, column: 1 });
  const [formatSupported, setFormatSupported] = useState(false);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const cursorSubscription = useRef<{ dispose: () => void } | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const latest = useRef({ value, language, readOnly, filename });
  latest.current = { value, language, readOnly, filename };
  const mounted = useRef(true);
  const { dark } = useTheme();
  const helpId = useId();
  const metadata = getEditorLanguage(language)!;
  const displayFilename =
    filename ??
    filenames[language as keyof typeof filenames] ??
    metadata.filename;
  const spaces = language === "json" ? 2 : 4;
  const lines = value.split(/\r\n|\r|\n/).length;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cursorSubscription.current?.dispose();
      editorRef.current = null;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setLoadError("");
    setFormatSupported(false);
    ensureEditorLanguage(language).then(
      () => {
        if (current) setLoadedLanguage(language);
      },
      () => {
        if (current)
          setLoadError(
            "Syntax highlighting could not load. Your source is preserved in a plain text fallback.",
          );
      },
    );
    return () => {
      current = false;
    };
  }, [language]);

  useEffect(() => {
    if (usePlainEditor || readOnly || loadedLanguage !== language) return;
    let timer: ReturnType<typeof setTimeout>;
    let checks = 0;
    const checkFormatter = () => {
      const supported =
        editorRef.current
          ?.getAction("editor.action.formatDocument")
          ?.isSupported() ?? false;
      setFormatSupported(supported);
      checks += 1;
      // Monaco may register a formatter after its language model is mounted.
      // Probe briefly, rather than claiming support or polling indefinitely.
      if (!supported && checks < 40) timer = setTimeout(checkFormatter, 250);
    };
    timer = setTimeout(checkFormatter, 250);
    return () => clearTimeout(timer);
  }, [usePlainEditor, readOnly, loadedLanguage, language]);

  const feedback = (message: string, error = false) => {
    if (!mounted.current) return;
    setNotice(error ? "" : message);
    setToolError(error ? message : "");
  };
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("Clipboard access unavailable");
      await navigator.clipboard.writeText(value);
      feedback("Source copied to clipboard.");
    } catch {
      feedback(
        "Clipboard access is unavailable. Select your source and copy it using your keyboard.",
        true,
      );
    }
  };
  const download = () => {
    const safeFilename =
      displayFilename
        .split(/[\\/]/)
        .pop()
        ?.replace(/[^a-zA-Z0-9._-]/g, "_")
        .slice(0, 120) || "source.txt";
    const url = URL.createObjectURL(
      new Blob([value], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = safeFilename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    feedback("Source downloaded to your device.");
  };
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !onImport || readOnly) return;
    if (file.size > maxImportBytes) {
      feedback("Choose a text source file of 100 KB or less.", true);
      return;
    }
    const snapshot = latest.current;
    try {
      const source = await file.text();
      if (!mounted.current) return;
      if (
        latest.current.readOnly ||
        latest.current.language !== snapshot.language ||
        latest.current.filename !== snapshot.filename ||
        latest.current.value !== snapshot.value
      ) {
        feedback(
          "Your source changed while the file was loading. Import again to replace the current source.",
          true,
        );
        return;
      }
      if (source.includes("\0")) {
        feedback(
          "Choose a plain text source file. Binary files are not supported.",
          true,
        );
        return;
      }
      if (
        snapshot.value &&
        !window.confirm(
          "Replace the current source with this file? Unsaved changes will be replaced.",
        )
      )
        return;
      onImport(source, file.name);
      feedback("File imported locally. Save to persist your changes.");
    } catch {
      feedback(
        "The file could not be read. Your source has been preserved.",
        true,
      );
    }
  };
  const format = async () => {
    if (readOnly || usePlainEditor) return;
    const action = editorRef.current?.getAction("editor.action.formatDocument");
    if (!action?.isSupported()) {
      feedback("A formatter is not available for this language.", true);
      return;
    }
    try {
      await action.run();
      feedback("Document formatted locally. Save to persist your changes.");
    } catch {
      feedback("Formatting failed. Your source remains in the editor.", true);
    }
  };

  return (
    <div
      data-language={language}
      data-editor-theme={dark ? "dark" : "light"}
      className={
        "code-editor enterprise-editor editor-workbench-base " +
        (readOnly ? "readonly-editor" : "")
      }
      style={height === "100%" ? { height: "100%" } : undefined}
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "s" &&
          onSave &&
          !readOnly
        ) {
          event.preventDefault();
          if (!saveDisabled) onSave();
        }
      }}
    >
      <div className="ewb-tabs-row">
        <div className="ewb-tabs">
          {tabs ?? (
            <span className="editor-file ewb-file-tab" title={displayFilename}>
              <FileCode2 size={13} aria-hidden="true" />
              <span>{displayFilename}</span>
              {readOnly && <small>Read only</small>}
            </span>
          )}
        </div>
        {headerActions && (
          <div className="ewb-header-actions">{headerActions}</div>
        )}
      </div>
      <div className="editor-toolbar ewb-toolbar">
        <div className="ewb-language-tools">
          {onLanguageChange && !readOnly ? (
            <LanguageSelector value={language} onChange={onLanguageChange} />
          ) : (
            <span className="ewb-language">
              <Braces size={13} aria-hidden="true" />
              {metadata.label}
            </span>
          )}
          {!hideFileActions && (
            <div
              className="ewb-file-actions"
              role="group"
              aria-label="Source file tools"
            >
              {!readOnly && (
                <button
                  type="button"
                  className="ewb-tool"
                  aria-label="Format document"
                  title={
                    usePlainEditor
                      ? "Formatting requires Monaco"
                      : formatSupported
                        ? "Format document"
                        : "No formatter is available for this language"
                  }
                  disabled={usePlainEditor || !formatSupported}
                  onClick={format}
                >
                  <AlignLeft size={13} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="ewb-tool"
                aria-label="Copy source"
                title="Copy source"
                onClick={copy}
              >
                <Copy size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ewb-tool"
                aria-label="Download source"
                title="Download source"
                onClick={download}
              >
                <Download size={13} aria-hidden="true" />
              </button>
              {onImport && !readOnly && (
                <>
                  <button
                    type="button"
                    className="ewb-tool"
                    aria-label="Import source file"
                    title="Import a text source file (maximum 100 KB)"
                    onClick={() => importInput.current?.click()}
                  >
                    <Upload size={13} aria-hidden="true" />
                  </button>
                  <input
                    ref={importInput}
                    type="file"
                    className="ewb-file-input"
                    aria-label="Import source file"
                    tabIndex={-1}
                    onChange={importFile}
                  />
                </>
              )}
              {onReset && !readOnly && (
                <button
                  type="button"
                  className="ewb-tool"
                  aria-label="Reset source"
                  title="Reset source"
                  onClick={() => {
                    if (
                      window.confirm(
                        "Reset this source? Unsaved changes will be replaced.",
                      )
                    )
                      onReset();
                  }}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                </button>
              )}
              {onSave && !readOnly && (
                <button
                  type="button"
                  className="ewb-tool"
                  aria-label="Save source"
                  title="Save source (Ctrl or Command + S)"
                  disabled={saveDisabled}
                  onClick={onSave}
                >
                  <Save size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
        <div className="ewb-view-tools">
          <details className="ewb-settings">
            <summary
              className="ewb-tool"
              aria-label="Editor settings"
              title="Editor settings"
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
            </summary>
            <div className="ewb-settings-panel">
              <div className="ewb-font-setting">
                <span>Font size</span>
                <button
                  type="button"
                  className="ewb-tool"
                  aria-label="Decrease editor font size"
                  disabled={fontSize <= 11}
                  onClick={() => setFontSize((size) => size - 1)}
                >
                  <Minus size={13} />
                </button>
                <output aria-label="Editor font size">{fontSize}px</output>
                <button
                  type="button"
                  className="ewb-tool"
                  aria-label="Increase editor font size"
                  disabled={fontSize >= 20}
                  onClick={() => setFontSize((size) => size + 1)}
                >
                  <Plus size={13} />
                </button>
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={wrap}
                  onChange={(event) => setWrap(event.target.checked)}
                />
                Wrap long lines
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={lineNumbers}
                  onChange={(event) => setLineNumbers(event.target.checked)}
                />
                Show line numbers
              </label>
            </div>
          </details>
        </div>
        {toolbarActions && (
          <div className="ewb-toolbar-actions">{toolbarActions}</div>
        )}
      </div>
      <div className="ewb-editor-body">
        {usePlainEditor ? (
          <textarea
            aria-label={ariaLabel}
            aria-describedby={helpId}
            readOnly={readOnly}
            spellCheck={false}
            className="code-textarea"
            autoCapitalize="off"
            autoComplete="off"
            wrap={wrap ? "soft" : "off"}
            style={{
              height,
              minHeight: height === "100%" ? 0 : 220,
              fontSize,
              tabSize: spaces,
            }}
            value={value}
            onChange={(event) => {
              if (!readOnly) onChange(event.target.value);
            }}
            onSelect={(event) => {
              const beforeCursor = event.currentTarget.value.slice(
                0,
                event.currentTarget.selectionStart,
              );
              const rows = beforeCursor.split(/\r\n|\r|\n/);
              setCursor({
                lineNumber: rows.length,
                column: rows[rows.length - 1].length + 1,
              });
            }}
          />
        ) : loadedLanguage !== language ? (
          <div className="editor-loading state" role="status">
            Loading the local language module.
          </div>
        ) : (
          <Editor
            height={height}
            language={language}
            value={value}
            onChange={(source) => {
              if (!readOnly) onChange(source ?? "");
            }}
            beforeMount={(instance) => {
              instance.editor.defineTheme("quavik-workbench-dark", {
                base: "vs-dark",
                inherit: true,
                rules: [
                  {
                    token: "comment",
                    foreground: "A39D8F",
                    fontStyle: "italic",
                  },
                  { token: "keyword", foreground: "B4C0FF" },
                  { token: "string", foreground: "A9CAAA" },
                  { token: "number", foreground: "D9BE98" },
                ],
                colors: {
                  "editor.background": "#1B1A17",
                  "editor.foreground": "#EDE8DB",
                  "editorGutter.background": "#1B1A17",
                  "editorLineNumber.foreground": "#A39D8F",
                  "editorLineNumber.activeForeground": "#EDE8DB",
                  "editor.lineHighlightBackground": "#24231F",
                  "editor.selectionBackground": "#625434",
                  "editor.inactiveSelectionBackground": "#363326",
                  "editorCursor.foreground": "#FF7A59",
                  "editorIndentGuide.background1": "#38352E",
                  "editorIndentGuide.activeBackground1": "#6B665C",
                },
              });
              instance.editor.defineTheme("quavik-workbench-light", {
                base: "vs",
                inherit: true,
                rules: [
                  {
                    token: "comment",
                    foreground: "6B665C",
                    fontStyle: "italic",
                  },
                  { token: "keyword", foreground: "2B4BFF" },
                  { token: "string", foreground: "2F6B4F" },
                  { token: "number", foreground: "735943" },
                ],
                colors: {
                  "editor.background": "#FFFDF8",
                  "editor.foreground": "#1B1A17",
                  "editorGutter.background": "#FFFDF8",
                  "editorLineNumber.foreground": "#6B665C",
                  "editorLineNumber.activeForeground": "#1B1A17",
                  "editor.lineHighlightBackground": "#F6F1E7",
                  "editor.selectionBackground": "#FFD84D66",
                  "editor.inactiveSelectionBackground": "#E3DCCB80",
                  "editorCursor.foreground": "#F2542D",
                  "editorIndentGuide.background1": "#E3DCCB",
                  "editorIndentGuide.activeBackground1": "#A39D8F",
                },
              });
            }}
            onMount={(instance) => {
              editorRef.current = instance;
              cursorSubscription.current?.dispose();
              cursorSubscription.current = instance.onDidChangeCursorPosition(
                (event) => setCursor(event.position),
              );
              setCursor(instance.getPosition() ?? { lineNumber: 1, column: 1 });
              setFormatSupported(
                instance
                  .getAction("editor.action.formatDocument")
                  ?.isSupported() ?? false,
              );
            }}
            theme={dark ? "quavik-workbench-dark" : "quavik-workbench-light"}
            loading={
              <div className="editor-loading state" role="status">
                Starting the local editor.
              </div>
            }
            options={{
              fontSize,
              fontFamily:
                '"JetBrains Mono Variable", "JetBrains Mono", Consolas, monospace',
              fontLigatures: true,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              padding: { top: 14, bottom: 14 },
              automaticLayout: true,
              tabSize: spaces,
              wordWrap: wrap ? "on" : "off",
              ariaLabel,
              readOnly,
              lineNumbers: lineNumbers ? "on" : "off",
              lineNumbersMinChars: 3,
              renderLineHighlight: "line",
              bracketPairColorization: { enabled: true },
              stickyScroll: { enabled: false },
            }}
          />
        )}
      </div>
      <div className="editor-status ewb-status">
        <div className="ewb-status-metadata">
          <span>UTF-8</span>
          <span>Spaces: {spaces}</span>
          <span aria-label="Cursor position">
            Ln {cursor.lineNumber}, Col {cursor.column}
          </span>
          <span>
            {lines} {lines === 1 ? "line" : "lines"}
          </span>
        </div>
        {footerActions && (
          <div className="ewb-footer-actions">{footerActions}</div>
        )}
      </div>
      <div className="ewb-help" id={helpId}>
        {readOnly ? "Reference source. No changes are saved." : statusText}
      </div>
      {loadError && (
        <div className="ewb-feedback is-error" role="alert">
          {loadError}
        </div>
      )}
      {(notice || toolError) && (
        <div
          className={"ewb-feedback " + (toolError ? "is-error" : "")}
          role={toolError ? "alert" : "status"}
        >
          {toolError || notice}
        </div>
      )}
    </div>
  );
}
