import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { Code2, FileText, PenLine, Save } from "lucide-react";
import { api } from "./api";
import { getLanguageStarter } from "./language-templates";
import {
  emptyWhiteboard,
  exportWhiteboardSvg,
  parseWhiteboard,
  type WhiteboardValue,
} from "./interview-whiteboard-model";
import { Loading, useSessionDraft, useUnsaved } from "./ui";
import type {
  LiveSession,
  StudioArtifact,
  StudioLanguage,
} from "./interview-studio-types";
const CodeWorkbench = lazy(() =>
  import("./code-workbench").then((module) => ({
    default: module.CodeWorkbench,
  })),
);
const Whiteboard = lazy(() =>
  import("./interview-whiteboard").then((module) => ({
    default: module.InterviewWhiteboard,
  })),
);

interface TaskDraft {
  starterTask?: string;
  code: string;
  savedCode: string;
  codeVersion: number;
  board: WhiteboardValue;
  savedBoard: string;
  boardVersion: number;
  explanation: string;
  savedExplanation: string;
}
async function diagramPng(board: WhiteboardValue): Promise<string> {
  const svg = exportWhiteboardSvg(board);
  if (!svg) throw new Error("The diagram could not be rendered.");
  // The original escaped SVG is self-contained. A data URL fits the existing
  // img-src policy without granting blob or remote-image access.
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () =>
      reject(new Error("The diagram image could not load."));
    image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
  const canvas = document.createElement("canvas");
  canvas.width = 900;
  canvas.height = 600;
  const context = canvas.getContext("2d");
  if (!context)
    throw new Error("Diagram image export is unavailable in this browser.");
  context.drawImage(image, 0, 0, 900, 600);
  const png = canvas.toDataURL("image/png");
  if (!png.startsWith("data:image/png;base64,") || png.length > 245760)
    throw new Error(
      "The diagram image exceeds the safe image budget. Simplify it before sharing.",
    );
  return png;
}
const artifactOf = (session: LiveSession, kind: string) =>
  session.artifacts.find(
    (artifact) =>
      artifact.roundId === session.currentRound?.id && artifact.kind === kind,
  );
export function StudioTaskWorkspace({
  session,
  onSession,
  onDirty,
}: {
  session: LiveSession;
  onSession: (session: LiveSession) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const round = session.currentRound;
  if (!round)
    return (
      <section className="is-panel">
        <p>No active round workspace is available.</p>
      </section>
    );
  return (
    <RoundWorkspace
      key={round.id}
      session={session}
      onSession={onSession}
      onDirty={onDirty}
    />
  );
}
function RoundWorkspace({
  session,
  onSession,
  onDirty,
}: {
  session: LiveSession;
  onSession: (session: LiveSession) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const round = session.currentRound!,
    task = round.task;
  const taskKind = round.taskKind === "CODING" ? "CODE" : round.taskKind;
  const codeArtifact = artifactOf(session, "CODE"),
    boardArtifact = artifactOf(session, "WHITEBOARD");
  const language = session.setup.codingLanguage;
  const starterTask = JSON.stringify([
    task?.id,
    round.taskKind,
    task?.starterCode,
  ]);
  const [stored, writeStored] = useSessionDraft<TaskDraft>(
    `studio-task:${session.id}:${round.id}`,
    {
      starterTask,
      code:
        codeArtifact?.content.code ??
        task?.starterCode ??
        getLanguageStarter(language),
      savedCode:
        codeArtifact?.content.code ??
        task?.starterCode ??
        getLanguageStarter(language),
      codeVersion: codeArtifact?.version ?? 0,
      board: parseWhiteboard(boardArtifact?.content.board) ?? emptyWhiteboard(),
      savedBoard: JSON.stringify(
        parseWhiteboard(boardArtifact?.content.board) ?? emptyWhiteboard(),
      ),
      boardVersion: boardArtifact?.version ?? 0,
      explanation: boardArtifact?.content.explanation ?? "",
      savedExplanation: boardArtifact?.content.explanation ?? "",
    },
  );
  const fallback: TaskDraft = {
    starterTask,
    code: task?.starterCode ?? getLanguageStarter(language),
    savedCode: task?.starterCode ?? getLanguageStarter(language),
    codeVersion: codeArtifact?.version ?? 0,
    board: emptyWhiteboard(),
    savedBoard: JSON.stringify(emptyWhiteboard()),
    boardVersion: boardArtifact?.version ?? 0,
    explanation: "",
    savedExplanation: "",
  };
  const draft =
    stored &&
    typeof stored.code === "string" &&
    stored.code.length <= 36000 &&
    typeof stored.savedCode === "string" &&
    Number.isInteger(stored.codeVersion) &&
    Number.isInteger(stored.boardVersion) &&
    parseWhiteboard(stored.board) &&
    typeof stored.savedBoard === "string" &&
    typeof stored.explanation === "string" &&
    stored.explanation.length <= 4000 &&
    typeof stored.savedExplanation === "string"
      ? stored
      : fallback;
  const validStored = draft === stored;
  const setStored = (action: SetStateAction<TaskDraft>) =>
    writeStored((previous) =>
      typeof action === "function"
        ? action(validStored ? previous : draft)
        : action,
    );
  const [view, setView] = useState<"TASK" | "CODE" | "WHITEBOARD">(
      taskKind === "WHITEBOARD" ? "WHITEBOARD" : "TASK",
    ),
    [busy, setBusy] = useState<"CODE" | "WHITEBOARD" | null>(null),
    [blocked, setBlocked] = useState<
      Partial<Record<"CODE" | "WHITEBOARD", boolean>>
    >({}),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const current = useRef(draft),
    alive = useRef(true),
    locks = useRef({ CODE: false, WHITEBOARD: false });
  current.current = draft;
  const lastTaskKind = useRef(taskKind);
  useEffect(() => {
    if (lastTaskKind.current !== taskKind) {
      lastTaskKind.current = taskKind;
      if (taskKind === "CODE" || taskKind === "WHITEBOARD") setView(taskKind);
    }
  }, [taskKind]);
  const codeDirty = draft.code !== draft.savedCode,
    boardDirty =
      JSON.stringify(draft.board) !== draft.savedBoard ||
      draft.explanation !== draft.savedExplanation;
  useEffect(() => {
    if (!codeArtifact && !codeDirty && draft.starterTask !== starterTask)
      setStored((previous) => ({
        ...previous,
        starterTask,
        code: task?.starterCode ?? getLanguageStarter(language),
        savedCode: task?.starterCode ?? getLanguageStarter(language),
      }));
  }, [
    codeArtifact,
    codeDirty,
    draft.starterTask,
    starterTask,
    task?.starterCode,
    language,
    setStored,
  ]);
  const readOnly = [
    "EVALUATING",
    "ROUND_COMPLETE",
    "COMPLETED",
    "ABANDONED",
  ].includes(session.status);
  useUnsaved(codeDirty || boardDirty);
  useEffect(() => {
    onDirty(codeDirty || boardDirty);
    return () => onDirty(false);
  }, [codeDirty, boardDirty, onDirty]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!codeArtifact || codeArtifact.version <= draft.codeVersion) return;
    if (!codeDirty || codeArtifact.content.code === draft.code)
      setStored((previous) => ({
        ...previous,
        code: codeArtifact.content.code ?? "",
        savedCode: codeArtifact.content.code ?? "",
        codeVersion: codeArtifact.version,
      }));
  }, [codeArtifact, codeDirty, draft.code, draft.codeVersion, setStored]);
  useEffect(() => {
    const board = parseWhiteboard(boardArtifact?.content.board);
    if (!boardArtifact || !board || boardArtifact.version <= draft.boardVersion)
      return;
    if (
      !boardDirty ||
      (JSON.stringify(board) === JSON.stringify(draft.board) &&
        (boardArtifact.content.explanation ?? "") === draft.explanation)
    )
      setStored((previous) => ({
        ...previous,
        board,
        savedBoard: JSON.stringify(board),
        boardVersion: boardArtifact.version,
        explanation: boardArtifact.content.explanation ?? "",
        savedExplanation: boardArtifact.content.explanation ?? "",
      }));
  }, [
    boardArtifact,
    boardDirty,
    draft.board,
    draft.explanation,
    draft.boardVersion,
    setStored,
  ]);
  async function save(kind: "CODE" | "WHITEBOARD", withImage = false) {
    if (locks.current[kind] || readOnly) return;
    const snapshot = current.current;
    const expectedVersion =
      kind === "CODE" ? snapshot.codeVersion : snapshot.boardVersion;
    locks.current[kind] = true;
    setBusy(kind);
    setError("");
    setMessage("");
    try {
      const content =
        kind === "CODE"
          ? { language, code: snapshot.code }
          : {
              board: snapshot.board,
              explanation: snapshot.explanation,
              ...(withImage
                ? { pngDataUrl: await diagramPng(snapshot.board) }
                : {}),
            };
      const saved = await api<LiveSession>(
        `/interview-studio/sessions/${encodeURIComponent(session.id)}/artifacts/${kind}`,
        "PUT",
        { expectedVersion, content },
      );
      if (!alive.current) return;
      const artifact = saved.artifacts.find(
        (entry) => entry.roundId === round.id && entry.kind === kind,
      );
      if (!artifact)
        throw new Error(
          "The server did not confirm the saved artifact. Your draft remains available.",
        );
      acknowledge(artifact, snapshot);
      setBlocked((value) => ({ ...value, [kind]: false }));
      onSession(saved);
      setMessage(
        kind === "CODE"
          ? "Code saved privately. Saving code does not run or verify it."
          : withImage
            ? "Diagram image, board and notes saved privately for interviewer review."
            : "Whiteboard and notes saved privately for this round.",
      );
    } catch (failure) {
      if (alive.current) {
        setBlocked((value) => ({ ...value, [kind]: true }));
        setError(
          (failure instanceof Error
            ? failure.message
            : "Workspace save failed.") +
            " Automatic saving is paused for this panel; your draft is preserved.",
        );
      }
    } finally {
      locks.current[kind] = false;
      if (alive.current) setBusy(null);
    }
  }
  function acknowledge(artifact: StudioArtifact, snapshot: TaskDraft) {
    setStored((previous) =>
      artifact.kind === "CODE"
        ? {
            ...previous,
            savedCode: snapshot.code,
            codeVersion: artifact.version,
          }
        : {
            ...previous,
            savedBoard: JSON.stringify(snapshot.board),
            savedExplanation: snapshot.explanation,
            boardVersion: artifact.version,
          },
    );
  }
  const saveCurrent = useRef(save);
  saveCurrent.current = save;
  useEffect(() => {
    if (!codeDirty || readOnly || blocked.CODE || busy) return;
    const timer = setTimeout(() => void saveCurrent.current("CODE"), 1200);
    return () => clearTimeout(timer);
  }, [
    draft.code,
    draft.savedCode,
    draft.codeVersion,
    codeDirty,
    readOnly,
    blocked.CODE,
    busy,
  ]);
  useEffect(() => {
    if (!boardDirty || readOnly || blocked.WHITEBOARD || busy) return;
    const timer = setTimeout(
      () => void saveCurrent.current("WHITEBOARD"),
      1500,
    );
    return () => clearTimeout(timer);
  }, [
    draft.board,
    draft.explanation,
    draft.savedBoard,
    draft.savedExplanation,
    draft.boardVersion,
    boardDirty,
    readOnly,
    blocked.WHITEBOARD,
    busy,
  ]);
  async function reload() {
    if (
      (codeDirty || boardDirty) &&
      !window.confirm(
        "Replace this round's unsaved drafts with the server workspace? Download or copy your work first if you want to keep both.",
      )
    )
      return;
    try {
      const fresh = await api<LiveSession>(
        `/interview-studio/sessions/${encodeURIComponent(session.id)}`,
      );
      const code = artifactOf(fresh, "CODE"),
        board = artifactOf(fresh, "WHITEBOARD"),
        value = parseWhiteboard(board?.content.board) ?? emptyWhiteboard(),
        source =
          code?.content.code ??
          fresh.currentRound?.task?.starterCode ??
          getLanguageStarter(language);
      setStored({
        code: source,
        savedCode: source,
        codeVersion: code?.version ?? 0,
        board: value,
        savedBoard: JSON.stringify(value),
        boardVersion: board?.version ?? 0,
        explanation: board?.content.explanation ?? "",
        savedExplanation: board?.content.explanation ?? "",
      });
      setBlocked({});
      setError("");
      onSession(fresh);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Saved workspace unavailable. Your local draft is unchanged.",
      );
    }
  }
  return (
    <section
      className="is-task-workspace"
      aria-label="Interview task workspace"
    >
      <div
        className="is-workspace-tabs"
        role="tablist"
        aria-label="Interview task panels"
        onKeyDown={(event) => {
          const values = ["TASK", "CODE", "WHITEBOARD"] as const,
            index = values.indexOf(view);
          const next =
            event.key === "ArrowRight"
              ? values[(index + 1) % 3]
              : event.key === "ArrowLeft"
                ? values[(index + 2) % 3]
                : event.key === "Home"
                  ? values[0]
                  : event.key === "End"
                    ? values[2]
                    : null;
          if (next) {
            event.preventDefault();
            setView(next);
            event.currentTarget
              .querySelector<HTMLButtonElement>(`[data-task-tab='${next}']`)
              ?.focus();
          }
        }}
      >
        {[
          { id: "TASK", label: "Question & rubric", icon: FileText },
          { id: "CODE", label: "Code notebook", icon: Code2 },
          { id: "WHITEBOARD", label: "Whiteboard & notes", icon: PenLine },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`studio-tab-${round.id}-${tab.id}`}
            aria-controls={`studio-panel-${round.id}-${tab.id}`}
            aria-selected={view === tab.id}
            tabIndex={view === tab.id ? 0 : -1}
            data-task-tab={tab.id}
            onClick={() => setView(tab.id as typeof view)}
          >
            <tab.icon size={14} />
            {tab.label}
          </button>
        ))}
      </div>
      {["TASK", "CODE", "WHITEBOARD"].map((panel) => (
        <div
          key={panel}
          role="tabpanel"
          id={`studio-panel-${round.id}-${panel}`}
          aria-labelledby={`studio-tab-${round.id}-${panel}`}
          hidden={view !== panel}
          className="is-task-panel"
        >
          {panel === "TASK" ? (
            <>
              <span className="eyebrow">{round.title}</span>
              <h2>{task?.title || "Current interview question"}</h2>
              <p className="is-question-text">
                {typeof round.currentQuestion === "string"
                  ? round.currentQuestion
                  : (round.currentQuestion?.prompt ??
                    round.currentQuestion?.text ??
                    task?.prompt ??
                    task?.statement ??
                    "The interviewer will introduce this round when the live connection is ready.")}
              </p>
              {task?.description && <p>{task.description}</p>}
              <h3>What the interviewer is looking for</h3>
              <ul className="is-rubric-list">
                {round.rubric.map((criterion) => (
                  <li key={criterion.id}>
                    <strong>{criterion.title}</strong>
                    <span>{criterion.description}</span>
                  </li>
                ))}
              </ul>
              <p className="is-small">
                Reference rubrics guide practice. No deterministic design grade
                or employment decision is claimed.
              </p>
            </>
          ) : panel === "CODE" ? (
            <>
              <Suspense fallback={<Loading />}>
                <CodeWorkbench
                  language={language}
                  value={draft.code}
                  onChange={(value) =>
                    setStored((previous) => ({ ...previous, code: value }))
                  }
                  onSave={() => void save("CODE")}
                  saveDisabled={!codeDirty || Boolean(busy) || readOnly}
                  readOnly={readOnly}
                  filename={
                    language === "java"
                      ? "Solution.java"
                      : `interview.${({ python: "py", javascript: "js", typescript: "ts", sql: "sql", java: "java" } as Record<StudioLanguage, string>)[language]}`
                  }
                  ariaLabel="Live interview source code"
                  workspaceId={`live-interview-${session.id}-${round.id}`}
                  height={410}
                  maxLength={36000}
                  allowScratchTabs={false}
                  execution
                  schema={task?.schema}
                  unavailableReason="Task-specific trusted execution is not configured. Local browser runs are unverified program rehearsals and may require a main entrypoint."
                />
              </Suspense>
              <p className="is-small">
                Only the saved source is shared as interview context. A local
                run is not verified acceptance and does not grant an
                achievement.
              </p>
            </>
          ) : (
            <>
              <Suspense fallback={<Loading />}>
                <Whiteboard
                  value={draft.board}
                  revisionKey={draft.boardVersion}
                  onChange={(board) =>
                    setStored((previous) => ({ ...previous, board }))
                  }
                  disabled={readOnly}
                  onError={setError}
                />
              </Suspense>
              <label>
                Private diagram explanation
                <textarea
                  rows={4}
                  maxLength={4000}
                  value={draft.explanation}
                  readOnly={readOnly}
                  onChange={(event) =>
                    setStored((previous) => ({
                      ...previous,
                      explanation: event.target.value,
                    }))
                  }
                />
              </label>
              <p className="is-small">
                Saved diagram shapes, labels and explanation are available as
                context. Camera frames are never used.
              </p>
              <button
                type="button"
                disabled={Boolean(busy) || readOnly}
                onClick={() => void save("WHITEBOARD", true)}
              >
                Save diagram image for review
              </button>
            </>
          )}
        </div>
      ))}
      <div className="is-workspace-save">
        <span role="status">
          {busy
            ? "Saving workspace…"
            : codeDirty || boardDirty
              ? "Unsaved changes are kept in this owner's browser-session draft."
              : "No unsaved workspace edits."}
        </span>
        <div className="is-action-row">
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => void reload()}
          >
            Reload saved workspace
          </button>
          <button
            type="button"
            disabled={
              Boolean(busy) ||
              readOnly ||
              !(view === "CODE" ? codeDirty : boardDirty)
            }
            onClick={() => void save(view === "CODE" ? "CODE" : "WHITEBOARD")}
          >
            <Save size={14} /> Save current panel
          </button>
        </div>
      </div>
      {error && (
        <p className="is-error" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="is-notice" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
