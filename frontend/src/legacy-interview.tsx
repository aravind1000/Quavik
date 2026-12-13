import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Clock3,
  Code2,
  Download,
  MessageSquare,
  Pause,
  Play,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "./api";
import {
  Badge,
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  Markdown,
  PageTitle,
  RequireUser,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import { InterviewCamera } from "./interview-camera";
import { LocalDictation } from "./interview-dictation";
import type { CameraSummary, FrameMeasurement } from "./camera-metrics";
import {
  InterviewWorkspace,
  type StudioWorkspace,
} from "./interview-workspace";
import {
  InterviewConversation,
  type Clarification,
  type ClarificationUsage,
} from "./interview-conversation";
import "./interview.css";
import { RoundRail, RoundStage, RoundReviewHistory } from "./interview-rounds";
import {
  activeRound,
  simulationCaption,
  type InterviewSimulation,
} from "./interview-rounds-model";
import "./interview-room-layout.css";

const CodeEditor = lazy(() =>
  import("./code-workbench").then((module) => ({
    default: module.CodeWorkbench,
  })),
);
const InterviewerAvatar = lazy(() =>
  import("./interviewer-avatar").then((module) => ({
    default: module.InterviewerAvatar,
  })),
);
type Track = "JAVA" | "BACKEND" | "DESIGN" | "BEHAVIORAL" | "MIXED";
type Config = {
  simulationAvailable?: boolean;
  aiAvailable: boolean;
  reason: string;
  maxTurns: number;
  tracks: Track[];
  notice: string;
  model: string;
};
type Question = {
  taskKind?: "TEXT" | "CODE" | "WHITEBOARD";
  task?: {
    kind: string;
    title: string;
    starterCode: string;
    examples: { input: string; output: string; explanation: string }[];
    responseExpectations: string[];
  };
  id: string;
  position: number;
  topic: string;
  prompt: string;
  rubric: string[];
  modelAnswer?: string;
  origin?: string;
};
type Feedback = {
  summary: string;
  strengths: string[];
  improvements: string[];
  nextSteps: string[];
  label: string;
};
type Turn = {
  id: string;
  clientRequestId: string;
  status: string;
  provenance: string;
  question: Question;
  answer: string;
  code: string;
  feedback?: Feedback;
  failureCode?: string;
  createdAt: string;
};
type Summary = {
  id: string;
  title: string;
  mode: "GUIDED" | "AI";
  track: Track;
  status: string;
  turnCount: number;
  maxTurns: number;
  updatedAt: string;
};
export type Interview = Summary & {
  format?: "LEGACY" | "SIMULATION";
  simulation?: InterviewSimulation;
  aiConsent: boolean;
  cameraTelemetryConsent: boolean;
  draft: { answer: string; code: string };
  currentQuestion?: Question;
  turns: Turn[];
  cameraSummary?: CameraSummary;
  workspace?: StudioWorkspace;
  clarifications?: Clarification[];
  clarificationUsage?: ClarificationUsage;
};
type Submission = {
  clientRequestId: string;
  expectedQuestionId: string;
  expectedQuestionPosition: number;
  answer: string;
  code: string;
  notSent?: boolean;
};
const trackNames: Record<Track, string> = {
  JAVA: "Java fundamentals",
  BACKEND: "Backend engineering",
  DESIGN: "System & low-level design",
  BEHAVIORAL: "Engineering stories",
  MIXED: "Mixed interview",
};
const statusName = (value: string) => value.toLowerCase().replaceAll("_", " ");

const SpokenInterviewStudio = lazy(() => import("./interview-studio"));
export function InterviewStudio() {
  const [params] = useSearchParams();
  if (params.get("legacy") !== "1")
    return (
      <Suspense fallback={<Loading />}>
        <SpokenInterviewStudio />
      </Suspense>
    );
  return (
    <RequireUser>
      <InterviewHome />
    </RequireUser>
  );
}

function InterviewHome() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const selected = params.get("session");
  const config = useQuery({
    queryKey: ["interview-config", user?.id],
    queryFn: () => api<Config>("/interviews/config"),
  });
  const sessions = useQuery({
    queryKey: ["interviews", user?.id],
    queryFn: () =>
      api<{ items: Summary[]; total: number }>("/interviews/sessions?size=50"),
  });
  const detail = useQuery({
    queryKey: ["interview", user?.id, selected],
    queryFn: () => api<Interview>(`/interviews/sessions/${selected}`),
    enabled: !!selected,
    refetchInterval: (query) =>
      query.state.data?.turns.some((turn) => turn.status === "PENDING") ||
      query.state.data?.clarifications?.some(
        (item) => item.status === "PENDING",
      ) ||
      query.state.data?.simulation?.rounds.some(
        (round) => round.review?.status === "PENDING",
      )
        ? 3000
        : false,
  });
  const qc = useQueryClient();
  function update(data: Interview) {
    qc.setQueryData(["interview", user?.id, data.id], data);
    void qc.invalidateQueries({ queryKey: ["interviews", user?.id] });
  }
  const open = (id?: string) =>
    setParams(id ? { legacy: "1", session: id } : { legacy: "1" });
  if (config.isLoading) return <Loading />;
  if (config.error)
    return <ErrorState error={config.error} retry={config.refetch} />;
  if (!config.data) return null;
  return (
    <div className={`interview-page${selected ? " is-session" : ""}`}>
      <PageTitle
        eyebrow={selected ? undefined : "PRACTISE THE CONVERSATION"}
        title="Interview Studio"
        description={
          selected
            ? undefined
            : "Think aloud. Explain your decisions. Leave with a clearer next step."
        }
        actions={
          <Badge tone="blue">
            <ShieldCheck size={13} /> Private by default
          </Badge>
        }
      />
      {selected ? (
        <>
          <button className="text-button" type="button" onClick={() => open()}>
            <ArrowLeft size={15} /> All interviews
          </button>
          {detail.isLoading ? (
            <Loading />
          ) : detail.error ? (
            <ErrorState error={detail.error} retry={detail.refetch} />
          ) : (
            detail.data && (
              <SessionRoom
                key={detail.data.id}
                interview={detail.data}
                onUpdate={update}
                onWorkspaceSaved={(workspace) => {
                  qc.setQueryData<Interview>(
                    ["interview", user?.id, detail.data!.id],
                    (current) =>
                      current &&
                      (!current.workspace ||
                        current.workspace.version <= workspace.version)
                        ? { ...current, workspace }
                        : current,
                  );
                }}
                onDeleted={() => {
                  open();
                  void sessions.refetch();
                }}
              />
            )
          )}
        </>
      ) : (
        <>
          <div className="interview-intro-grid">
            <section className="interview-hero panel">
              <div className="interview-hero-icon">
                <MessageSquare size={28} />
              </div>
              <span className="eyebrow">YOUR NEXT INTERVIEW STARTS HERE</span>
              <h2>Three rounds. One complete interview.</h2>
              <p>
                Meet your interviewer before the questions begin. Write code,
                sketch your logic, and discuss tradeoffs across two technical
                rounds and one HR practice round. Each round ends with a clear
                review before you move forward.
              </p>
              <div className="interview-feature-list">
                <span>
                  <Check size={15} /> Whiteboard, source files and saved
                  sessions
                </span>
                <span>
                  <Check size={15} /> Adaptive AI follow-ups when configured
                </span>
                <span>
                  <Check size={15} /> Optional on-device camera coaching
                </span>
              </div>
              {!config.data.aiAvailable && (
                <details className="round-ai-setup">
                  <summary>Set up the AI interviewer</summary>
                  <ol>
                    <li>
                      Configure your own Gemini API key locally in the project’s{" "}
                      <code>.env.local</code> as{" "}
                      <code>GEMINI_API_KEY=your-key</code>. Keep keys out of
                      chat and source control.
                    </li>
                    <li>
                      Restart the backend with <code>run.cmd backend</code>, or
                      restart both services with <code>run.cmd</code>.
                    </li>
                    <li>
                      Refresh this page. AI mode requires a valid provider
                      account, available quota and a reachable API.
                    </li>
                  </ol>
                  <p>
                    The three-round guided flow works without a provider. Its
                    evaluations are explicitly self-reported.
                  </p>
                </details>
              )}
              <div
                className={
                  "interview-availability " +
                  (config.data.aiAvailable ? "ready" : "")
                }
              >
                <Bot size={18} />
                <div>
                  <strong>
                    {config.data.aiAvailable
                      ? "AI provider is configured"
                      : "Guided practice is ready"}
                  </strong>
                  <p>
                    {config.data.aiAvailable
                      ? "AI feedback is advisory and grounded in the question rubric. You control what is shared."
                      : config.data.reason ||
                        "AI interviews need a configured provider. Guided practice uses original questions and self-review."}
                  </p>
                </div>
              </div>
            </section>
            <NewInterview
              config={config.data}
              onCreated={(data) => {
                update(data);
                open(data.id);
              }}
            />
          </div>
          <div className="interview-section-title">
            <h2>Your interview history</h2>
            <span className="muted">Private answers · no public scores</span>
          </div>
          {sessions.isLoading ? (
            <Loading />
          ) : sessions.error ? (
            <ErrorState error={sessions.error} retry={sessions.refetch} />
          ) : !sessions.data?.items.length ? (
            <div className="panel">
              <Empty title="Your first conversation is waiting">
                Choose a focus and start a short practice interview.
              </Empty>
            </div>
          ) : (
            <div className="interview-session-list">
              {sessions.data.items.map((item) => (
                <button
                  className="panel interview-session-row"
                  type="button"
                  key={item.id}
                  onClick={() => open(item.id)}
                >
                  <span className="session-type-icon">
                    {item.mode === "AI" ? (
                      <Bot size={20} />
                    ) : (
                      <MessageSquare size={20} />
                    )}
                  </span>
                  <span className="session-main">
                    <strong>{item.title}</strong>
                    <small>
                      {trackNames[item.track]} ·{" "}
                      {item.mode === "AI"
                        ? "AI advisory"
                        : "Guided self-review"}{" "}
                      · {item.turnCount}/{item.maxTurns} answers
                    </small>
                  </span>
                  <span className="badge">{statusName(item.status)}</span>
                  <ArrowRight size={17} />
                </button>
              ))}
            </div>
          )}
          {(sessions.data?.total ?? 0) > 50 && (
            <p className="muted">
              Showing your 50 most recently updated sessions.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function NewInterview({
  config,
  onCreated,
}: {
  config: Config;
  onCreated: (session: Interview) => void;
}) {
  const [title, setTitle] = useState("");
  const [track, setTrack] = useState<Track>("MIXED");
  const [mode, setMode] = useState<"GUIDED" | "AI">("GUIDED");
  const [maxTurns, setMaxTurns] = useState(4);
  const [aiConsent, setAiConsent] = useState(false);
  const [cameraConsent, setCameraConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const simulation = Boolean(config.simulationAvailable);
  return (
    <form
      className="panel new-interview"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError("");
        try {
          onCreated(
            await api<Interview>("/interviews/sessions", "POST", {
              title: title.trim() || undefined,
              mode,
              track,
              maxTurns,
              ...(simulation
                ? { format: "SIMULATION", track: "MIXED", maxTurns: 6 }
                : {}),
              aiConsent: mode === "AI" && aiConsent,
              cameraTelemetryConsent: cameraConsent,
            }),
          );
        } catch (e) {
          setError(
            e instanceof Error ? e.message : "Could not start this interview.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="interview-section-title">
        <h2>Set up your session</h2>
        <span className="badge blue">
          {simulation ? "3 rounds · 6 tasks" : "1–8 questions"}
        </span>
      </div>
      <Field label="Session name" hint="Optional. Only you can see it.">
        <input
          maxLength={100}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Backend round practice"
        />
      </Field>
      {simulation ? (
        <div className="round-route-copy">
          <strong>Technical → technical → HR practice</strong>Every round starts
          with an introduction and warm-up. Progression uses an explicit rubric
          and saved task evidence. The final result belongs to this simulation.
        </div>
      ) : (
        <Field label="Interview focus">
          <select
            value={track}
            onChange={(e) => setTrack(e.target.value as Track)}
          >
            {config.tracks.map((item) => (
              <option value={item} key={item}>
                {trackNames[item]}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="interview-form-pair">
        <Field label="Experience">
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as "GUIDED" | "AI")}
          >
            <option value="GUIDED">Guided self-review</option>
            <option value="AI" disabled={!config.aiAvailable}>
              AI interviewer{!config.aiAvailable ? " · unavailable" : ""}
            </option>
          </select>
        </Field>
        {!simulation && (
          <Field label="Questions">
            <select
              value={maxTurns}
              onChange={(e) => setMaxTurns(Number(e.target.value))}
            >
              {Array.from(
                { length: Math.min(8, config.maxTurns) },
                (_, index) => (
                  <option key={index} value={index + 1}>
                    {index + 1}
                  </option>
                ),
              )}
            </select>
          </Field>
        )}
      </div>
      {mode === "AI" && (
        <label className="check-row interview-consent">
          <input
            type="checkbox"
            required
            checked={aiConsent}
            onChange={(e) => setAiConsent(e.target.checked)}
          />
          I agree to send my typed answers, code, saved diagram structure,
          labels and notes, and recent interview conversation to Gemini for
          advisory feedback. Video and movement measurements are excluded. I
          will avoid personal or employer data.
        </label>
      )}
      <label className="check-row">
        <input
          type="checkbox"
          checked={cameraConsent}
          onChange={(e) => setCameraConsent(e.target.checked)}
        />
        Allow saving camera aggregate counts when I choose Save summary. Camera
        itself is optional and starts only on request.
      </label>
      <FormError message={error} />
      <button
        className="primary"
        type="submit"
        disabled={busy || (mode === "AI" && !aiConsent)}
      >
        {busy ? (
          "Starting…"
        ) : (
          <>
            <Play size={15} /> Start interview
          </>
        )}
      </button>
      <p className="muted interview-fine-print">
        Guided mode reveals an authored discussion after you answer. It does not
        automatically grade you. AI suggestions are separate from verified
        coding tests.
      </p>
    </form>
  );
}

export function SessionRoom({
  interview,
  onUpdate,
  onDeleted,
  onWorkspaceSaved,
}: {
  interview: Interview;
  onUpdate: (session: Interview) => void;
  onDeleted: () => void;
  onWorkspaceSaved?: (workspace: StudioWorkspace) => void;
}) {
  const { user } = useSession();
  const question = interview.currentQuestion;
  const simulation = interview.simulation;
  const round = simulation ? activeRound(simulation) : undefined;
  const roundStage = simulation && simulation.phase !== "ACTIVE";
  const [draft, setDraft] = useSessionDraft(
    `interview:${interview.id}:question:${question?.position ?? interview.turnCount}:${question?.id ?? "complete"}`,
    interview.draft ?? { answer: "", code: "" },
  );
  const [submission, setSubmission] = useSessionDraft<Submission | null>(
    `interview:${interview.id}:pending`,
    null,
  );
  const [tab, setTab] = useState<"answer" | "code" | "whiteboard" | "files">(
    "answer",
  );
  const [workspaceDirty, setWorkspaceDirty] = useState(false);
  const [conversationBusy, setConversationBusy] = useState(false);
  const [roundBusy, setRoundBusy] = useState(false);
  const [roundDirty, setRoundDirty] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [spoken, setSpoken] = useState<{
    id: string;
    questionId?: string;
    text: string;
  } | null>(null);
  const [cameraCue, setCameraCue] = useState("");
  const [cameraOn, setCameraOn] = useState(false);
  const workspacePanelId = useId();
  const workspaceContent = useRef<HTMLDivElement>(null);
  const [speakCameraCues, setSpeakCameraCues] = useState(false);
  const cameraState = useRef({ absent: 0, lastCue: 0, movements: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [deletePrompt, setDeletePrompt] = useState(false);
  const [recoveryChecked, setRecoveryChecked] = useState(false);
  const active = interview.status === "ACTIVE";
  const completed = interview.status === "COMPLETED";
  const dirty =
    draft.answer !== (interview.draft?.answer ?? "") ||
    draft.code !== (interview.draft?.code ?? "");
  useUnsaved((dirty || workspaceDirty || roundDirty) && !completed);
  const pendingTurn = interview.turns.find(
    (turn) => turn.status !== "REVIEWED",
  );
  const clarificationPending =
    interview.clarifications?.some((item) => item.status === "PENDING") ??
    false;
  const blocked =
    busy ||
    conversationBusy ||
    roundBusy ||
    clarificationPending ||
    !!pendingTurn ||
    !!submission;
  const enhanced = Boolean(interview.workspace);
  const voiceText = roundStage
    ? simulationCaption(simulation)
    : spoken && spoken.questionId === question?.id
      ? spoken.text
      : (question?.prompt ??
        "This practice session is complete. Review the conversation and choose one improvement for your next round.");
  const voiceTurn = roundStage
    ? `round-${simulation.currentRound}-${simulation.phase}-${simulation.editVersion}`
    : spoken && spoken.questionId === question?.id
      ? spoken.id
      : (question?.id ?? "complete");
  const openedTask = useRef("");
  useEffect(() => {
    if (!question || openedTask.current === question.id) return;
    openedTask.current = question.id;
    if (question.taskKind === "WHITEBOARD") setTab("whiteboard");
    if (question.taskKind === "CODE") {
      setTab("code");
      const starter = question.task?.starterCode;
      if (starter)
        setDraft((previous) =>
          previous.code ? previous : { ...previous, code: starter },
        );
    }
  }, [question, setDraft]);
  function observeCamera(frame: FrameMeasurement, summary: CameraSummary) {
    const state = cameraState.current;
    state.absent = frame.faceCount === 0 ? state.absent + 1 : 0;
    const movement = summary.movementEvents > state.movements;
    state.movements = summary.movementEvents;
    const text =
      frame.faceCount > 1
        ? "More than one face is in the camera preview. You can adjust the framing."
        : state.absent >= 8
          ? "A face is not visible in your camera preview. Check your framing or continue without video."
          : frame.faceCount === 1 &&
              ((frame.centerX ?? 0.5) < 0.25 ||
                (frame.centerX ?? 0.5) > 0.75 ||
                (frame.centerY ?? 0.5) < 0.2 ||
                (frame.centerY ?? 0.5) > 0.8)
            ? "Your face is outside the center of the camera preview."
            : movement
              ? "Head or camera movement was detected. Take a moment to settle your framing if needed."
              : "";
    if (!text || Date.now() - state.lastCue < 30000) return;
    state.lastCue = Date.now();
    setCameraCue(text);
    if (speakCameraCues && !speaking && active)
      setSpoken({ id: `camera-${Date.now()}`, questionId: question?.id, text });
  }
  const prefix = `/interviews/sessions/${interview.id}`;
  function savedWorkspace(workspace: StudioWorkspace) {
    if (onWorkspaceSaved) onWorkspaceSaved(workspace);
    else
      void api<Interview>(prefix)
        .then(onUpdate)
        .catch(() =>
          setError(
            "Workspace saved; refresh the session to load its latest state.",
          ),
        );
  }
  useEffect(() => {
    if (
      submission &&
      interview.turns.some(
        (turn) =>
          turn.clientRequestId === submission.clientRequestId &&
          turn.status === "REVIEWED",
      )
    )
      setSubmission(null);
  }, [interview, submission]);

  function reconcile(
    result: Interview,
    candidate: Submission | null,
    checkedServer = false,
  ) {
    if (!candidate) return;
    const recorded = result.turns.find(
      (turn) => turn.clientRequestId === candidate.clientRequestId,
    );
    if (recorded?.status === "REVIEWED") setSubmission(null);
    else if (
      !recorded &&
      checkedServer &&
      result.currentQuestion?.id === candidate.expectedQuestionId &&
      result.currentQuestion.position === candidate.expectedQuestionPosition
    )
      setSubmission(null);
    else if (!recorded && checkedServer) setRecoveryChecked(true);
  }
  async function checkSubmission() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<Interview>(prefix);
      onUpdate(result);
      reconcile(result, submission, true);
      setMessage(
        "Server status checked. A recorded submission is never retried automatically.",
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Submission status is still unavailable. Your answer is preserved in this tab.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function action(
    path: string,
    body?: unknown,
    method = "POST",
    clearDraft = false,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const candidate = path === "/answers" ? (body as Submission) : submission;
    try {
      const result = await api<Interview>(prefix + path, method, body);
      onUpdate(result);
      reconcile(result, candidate);
      if (
        clearDraft &&
        (result.status === "COMPLETED" ||
          result.currentQuestion?.position !== question?.position ||
          result.currentQuestion?.id !== question?.id)
      ) {
        setDraft(result.draft ?? { answer: "", code: "" });
      }
      setMessage(
        path === "/draft"
          ? "Draft saved to your account."
          : path === "/camera-summary"
            ? method === "DELETE"
              ? "Saved camera counts removed and storage consent withdrawn."
              : "Aggregate camera summary saved."
            : "Interview updated.",
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The request did not complete. Your draft remains available.",
      );
      // Even a lost network response may hide a committed submission. Reconcile
      // with the server before another answer can be edited or submitted.
      try {
        const result = await api<Interview>(prefix);
        onUpdate(result);
        if (
          path === "/draft" &&
          question &&
          (result.currentQuestion?.id !== question.id ||
            result.currentQuestion?.position !== question.position)
        ) {
          setSubmission({
            ...draft,
            clientRequestId: crypto.randomUUID(),
            expectedQuestionId: question.id,
            expectedQuestionPosition: question.position,
            notSent: true,
          });
          setRecoveryChecked(true);
        } else reconcile(result, candidate, true);
      } catch {
        /* Preserve the immutable local request until explicit recovery. */
      }
    } finally {
      setBusy(false);
    }
  }
  function exportInterview() {
    const blob = new Blob([JSON.stringify(interview, null, 2)], {
      type: "application/json",
    });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = `quavik-interview-${interview.id}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div className="interview-session-shell">
      <section className="panel interview-session-bar">
        <div>
          <span className="eyebrow">{trackNames[interview.track]}</span>
          <h2>{interview.title}</h2>
          <div className="interview-badges">
            <Badge tone="blue">
              {interview.mode === "AI" ? "AI advisory" : "Guided self-review"}
            </Badge>
            <Badge>{statusName(interview.status)}</Badge>
            <span className="muted">
              {interview.turnCount} of {interview.maxTurns} answers
            </span>
          </div>
        </div>
        <div className="button-row">
          <button type="button" onClick={exportInterview}>
            <Download size={15} /> Export
          </button>
          {!completed && (
            <>
              <button
                type="button"
                disabled={blocked}
                onClick={() => action(active ? "/pause" : "/resume")}
              >
                {active ? <Pause size={15} /> : <Play size={15} />}
                {active ? "Pause" : "Resume"}
              </button>
              {!simulation && (
                <button
                  type="button"
                  disabled={blocked || interview.turnCount === 0}
                  onClick={() =>
                    dirty || workspaceDirty
                      ? setError(
                          "Save or submit your current draft before finishing this session.",
                        )
                      : action("/complete")
                  }
                >
                  <Check size={15} /> Finish
                </button>
              )}
            </>
          )}
        </div>
      </section>
      {simulation && <RoundRail simulation={simulation} />}
      <div
        className="interview-progress"
        role="progressbar"
        aria-label="Interview answers reviewed"
        aria-valuenow={interview.turnCount}
        aria-valuemin={0}
        aria-valuemax={interview.maxTurns}
      >
        <span
          style={{
            width: `${(interview.turnCount / interview.maxTurns) * 100}%`,
          }}
        />
      </div>
      <FormError message={error} />
      {message && (
        <p className="inline-notice" role="status">
          {message}
        </p>
      )}
      {submission && !pendingTurn && (
        <section className="panel interview-recovery" role="status">
          <h2>
            {submission.notSent
              ? "Recover your earlier draft"
              : "Confirm your last submission"}
          </h2>
          <p>
            Your answer and code are preserved in this tab. Check the server
            before editing or submitting another answer.
          </p>
          <div className="button-row">
            <button type="button" disabled={busy} onClick={checkSubmission}>
              Check submission status
            </button>
            {recoveryChecked && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const href = URL.createObjectURL(
                      new Blob([JSON.stringify(submission, null, 2)], {
                        type: "application/json",
                      }),
                    );
                    const anchor = document.createElement("a");
                    anchor.href = href;
                    anchor.download = "quavik-recovered-answer.json";
                    anchor.click();
                    setTimeout(() => URL.revokeObjectURL(href), 1000);
                  }}
                >
                  Download recovered answer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSubmission(null);
                    setRecoveryChecked(false);
                  }}
                >
                  Clear local submission recovery
                </button>
              </>
            )}
          </div>
          {recoveryChecked && (
            <p>
              The question changed without a matching submission. Download your
              recovered answer before clearing it. No additional answer was
              sent.
            </p>
          )}
        </section>
      )}
      <div className="interview-room-grid">
        <div className="interview-main-column">
          {roundStage ? (
            <RoundStage
              key={`${interview.id}:${simulation.currentRound}`}
              interview={interview}
              disabled={
                !active ||
                busy ||
                conversationBusy ||
                workspaceDirty ||
                clarificationPending ||
                Boolean(pendingTurn) ||
                Boolean(submission)
              }
              onUpdate={onUpdate}
              onBusy={setRoundBusy}
              onDirty={setRoundDirty}
            />
          ) : completed ? (
            <section className="panel interview-complete">
              <div className="interview-hero-icon">
                <Check size={28} />
              </div>
              <h2>Good practice. Now make it stick.</h2>
              <p>
                You completed {interview.turnCount} answer
                {interview.turnCount === 1 ? "" : "s"}. Revisit the discussion
                below, choose one improvement, and schedule the next practice.
              </p>
              <div className="button-row">
                <Link className="button primary" to="/planner">
                  <Plus size={15} /> Plan your next session
                </Link>
                <Link className="button" to="/revision">
                  Open revision
                </Link>
              </div>
              <p className="muted">
                Session completion records practice, not verified technical
                acceptance or hiring readiness.
              </p>
            </section>
          ) : question ? (
            <section className="panel interviewer-question">
              <div className="interview-section-title">
                <span className="interviewer-identity">
                  <span>
                    <Bot size={20} />
                  </span>
                  <strong>
                    {interview.mode === "AI"
                      ? round
                        ? `${round.name} · AI interviewer`
                        : "AI interviewer"
                      : round
                        ? `${round.name} · guided interviewer`
                        : "Practice interviewer"}
                  </strong>
                </span>
                <Badge>{question.topic}</Badge>
              </div>
              <p className="eyebrow">
                QUESTION {Math.min(interview.maxTurns, interview.turnCount + 1)}{" "}
                / {interview.maxTurns}
              </p>
              <Markdown>{question.prompt}</Markdown>
              {question.task && (
                <details className="round-task-brief">
                  <summary>
                    {question.taskKind === "CODE"
                      ? "Coding task"
                      : question.taskKind === "WHITEBOARD"
                        ? "Whiteboard task"
                        : "Discussion task"}{" "}
                    · What to submit
                  </summary>
                  <ul>
                    {question.task.responseExpectations.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                  {question.task.examples.map((example, index) => (
                    <div key={index}>
                      <strong>Example {index + 1}</strong>
                      <pre>{`Input: ${example.input}\nExpected: ${example.output}`}</pre>
                      <p>{example.explanation}</p>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setTab(
                        question.taskKind === "WHITEBOARD"
                          ? "whiteboard"
                          : question.taskKind === "CODE"
                            ? "code"
                            : "answer",
                      );
                      workspaceContent.current?.scrollIntoView?.({
                        behavior: "auto",
                        block: "start",
                      });
                      workspaceContent.current?.focus({ preventScroll: true });
                    }}
                  >
                    {question.taskKind === "WHITEBOARD"
                      ? "Open whiteboard"
                      : question.taskKind === "CODE"
                        ? "Open code editor"
                        : "Write my response"}
                    <ArrowRight size={13} />
                  </button>
                </details>
              )}
              {!enhanced && (
                <LocalQuestionVoice
                  text={question.prompt}
                  enabled={active && !busy && !submission && !pendingTurn}
                />
              )}
              <details className="interview-rubric">
                <summary>
                  What a strong answer should cover <ChevronDown size={15} />
                </summary>
                <ul>
                  {question.rubric.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              </details>
            </section>
          ) : (
            <div className="panel">
              <p>
                The session has no pending question. Review your previous
                answers below.
              </p>
            </div>
          )}
          {!completed && !roundStage && (
            <section className="panel interview-answer-panel">
              <div
                className="interview-editor-tabs"
                role="tablist"
                aria-label="Answer workspace"
                onKeyDown={(event) => {
                  const modes = enhanced
                    ? (["answer", "code", "whiteboard", "files"] as const)
                    : (["answer", "code"] as const);
                  const index = modes.findIndex((mode) => mode === tab);
                  let next: number;
                  if (event.key === "ArrowRight")
                    next = (index + 1) % modes.length;
                  else if (event.key === "ArrowLeft")
                    next = (index + modes.length - 1) % modes.length;
                  else if (event.key === "Home") next = 0;
                  else if (event.key === "End") next = modes.length - 1;
                  else return;
                  event.preventDefault();
                  setTab(modes[next]);
                  document
                    .getElementById(`${workspacePanelId}-${modes[next]}`)
                    ?.focus();
                }}
              >
                <button
                  type="button"
                  role="tab"
                  id={`${workspacePanelId}-answer`}
                  aria-controls={workspacePanelId}
                  tabIndex={tab === "answer" ? 0 : -1}
                  aria-selected={tab === "answer"}
                  onClick={() => setTab("answer")}
                >
                  <MessageSquare size={16} /> Your explanation
                </button>
                <button
                  type="button"
                  role="tab"
                  id={`${workspacePanelId}-code`}
                  aria-controls={workspacePanelId}
                  tabIndex={tab === "code" ? 0 : -1}
                  aria-selected={tab === "code"}
                  onClick={() => setTab("code")}
                >
                  <Code2 size={16} /> Java scratchpad
                </button>
                {enhanced && (
                  <>
                    <button
                      type="button"
                      role="tab"
                      id={`${workspacePanelId}-whiteboard`}
                      aria-controls={workspacePanelId}
                      tabIndex={tab === "whiteboard" ? 0 : -1}
                      aria-selected={tab === "whiteboard"}
                      onClick={() => setTab("whiteboard")}
                    >
                      Whiteboard
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id={`${workspacePanelId}-files`}
                      aria-controls={workspacePanelId}
                      tabIndex={tab === "files" ? 0 : -1}
                      aria-selected={tab === "files"}
                      onClick={() => setTab("files")}
                    >
                      Codebase
                    </button>
                  </>
                )}
              </div>
              <div
                id={workspacePanelId}
                role="tabpanel"
                aria-labelledby={`${workspacePanelId}-${tab}`}
                tabIndex={0}
                ref={workspaceContent}
                className="interview-workspace-content"
              >
                {tab === "answer" ? (
                  <div className="interview-answer-input">
                    <label htmlFor="interview-answer">
                      Talk through your reasoning
                    </label>
                    <textarea
                      id="interview-answer"
                      value={draft.answer}
                      maxLength={6000}
                      disabled={blocked}
                      onChange={(e) => {
                        setDraft({ ...draft, answer: e.target.value });
                      }}
                      placeholder="State your assumptions, explain your approach, and discuss the tradeoffs. Specific examples help."
                    />
                    <small>
                      {draft.answer.length.toLocaleString()} / 6,000 characters
                      · You can edit before submitting.
                    </small>
                    <LocalDictation
                      enabled={active && !blocked}
                      remaining={6000 - draft.answer.length}
                      onAppend={(transcript) => {
                        setDraft((previous) => ({
                          ...previous,
                          answer: (
                            previous.answer +
                            (previous.answer ? " " : "") +
                            transcript
                          ).slice(0, 6000),
                        }));
                      }}
                    />
                  </div>
                ) : tab === "code" ? (
                  <Suspense fallback={<Loading />}>
                    <CodeEditor
                      workspaceId={
                        "interview:" + interview.id + ":" + question?.id
                      }
                      maxLength={12000}
                      unavailableReason="Interview scratchpad source is saved with your answer. Explain and review your approach with the interviewer; this panel does not execute or verify it."
                      execution={Boolean(simulation)}
                      runLabel="Run current file"
                      value={draft.code}
                      onChange={(code) => {
                        if (code.length > 12000) {
                          setError(
                            "The interview scratchpad supports up to 12,000 characters. The oversized edit was not saved.",
                          );
                          return;
                        }
                        setDraft({ ...draft, code });
                      }}
                      language="java"
                      filename={simulation ? "Main.java" : "Interview.java"}
                      ariaLabel="Interview Java scratchpad"
                      height="360px"
                      readOnly={blocked}
                      statusText={
                        simulation
                          ? "Local, unverified execution of this file. Submit your explanation and code for the round review; local output does not prove acceptance."
                          : "Scratchpad only · no code is executed or marked as passed."
                      }
                    />
                  </Suspense>
                ) : null}
                {enhanced && (
                  <InterviewWorkspace
                    sessionId={interview.id}
                    initial={interview.workspace}
                    view={tab === "whiteboard" ? "whiteboard" : "files"}
                    visible={tab === "whiteboard" || tab === "files"}
                    readOnly={completed}
                    showModeSwitch={false}
                    busy={blocked}
                    onView={setTab}
                    onDirtyChange={setWorkspaceDirty}
                    onSaved={savedWorkspace}
                  />
                )}
              </div>
              <div className="interview-answer-actions">
                <span className="muted">
                  {workspaceDirty
                    ? "Save workspace before requesting review"
                    : dirty
                      ? "Draft in this browser tab · save to sync"
                      : "Draft saved to your account"}
                </span>
                <div className="button-row">
                  <button
                    type="button"
                    disabled={blocked || !dirty}
                    onClick={() =>
                      question &&
                      action(
                        "/draft",
                        {
                          ...draft,
                          expectedQuestionId: question.id,
                          expectedQuestionPosition: question.position,
                        },
                        "PUT",
                      )
                    }
                  >
                    <Save size={15} /> Save draft
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={
                      !active ||
                      blocked ||
                      workspaceDirty ||
                      !question ||
                      !draft.answer.trim()
                    }
                    onClick={() => {
                      if (!question) return;
                      const attempt: Submission = {
                        ...draft,
                        clientRequestId: crypto.randomUUID(),
                        expectedQuestionId: question.id,
                        expectedQuestionPosition: question.position,
                      };
                      setSubmission(attempt);
                      setRecoveryChecked(false);
                      void action("/answers", attempt, "POST", true);
                    }}
                  >
                    {busy ? (
                      "Working…"
                    ) : (
                      <>
                        {simulation
                          ? "Submit task for review"
                          : interview.mode === "AI"
                            ? "Get AI feedback"
                            : "Submit for self-review"}
                        <ArrowRight size={15} />
                      </>
                    )}
                  </button>
                </div>
              </div>
              {!active && (
                <p className="inline-notice">
                  This session is paused. Resume when you are ready to answer.
                </p>
              )}
              {pendingTurn && (
                <div className="interview-recovery">
                  <h3>
                    {pendingTurn.status === "PENDING"
                      ? "Feedback is being prepared"
                      : "AI feedback did not complete"}
                  </h3>
                  <p>
                    Your submitted answer is preserved. No test result or
                    assessment was invented. You can continue with rubric-based
                    self-review.
                  </p>
                  <button
                    type="button"
                    disabled={busy || pendingTurn.status === "PENDING"}
                    onClick={() =>
                      action(
                        `/answers/${pendingTurn.id}/self-review`,
                        undefined,
                        "POST",
                        true,
                      )
                    }
                  >
                    Continue with guided self-review
                  </button>
                </div>
              )}
            </section>
          )}
          {enhanced && !completed && !roundStage && (
            <InterviewConversation
              interview={interview}
              answer={draft.answer}
              code={draft.code}
              disabled={
                !active || busy || Boolean(pendingTurn) || Boolean(submission)
              }
              speaking={speaking}
              workspaceDirty={workspaceDirty}
              onUpdate={onUpdate}
              onBusy={setConversationBusy}
              onSpeak={(id, text) =>
                setSpoken({ id, text, questionId: question?.id })
              }
            />
          )}
          {(interview.turns.length > 0 || completed) && (
            <details className="panel interview-record">
              <summary>
                <span>Session record</span>{" "}
                <span className="muted">
                  {interview.turnCount} saved answers · reviews & work
                </span>
                <ChevronDown size={15} />
              </summary>
              <div className="interview-record-body">
                {simulation && (
                  <RoundReviewHistory simulation={simulation} compact />
                )}
                {enhanced &&
                  completed &&
                  interview.workspace &&
                  (interview.workspace.files.length > 0 ||
                    interview.workspace.whiteboard.objects.length > 0 ||
                    Boolean(interview.workspace.whiteboard.notes.trim())) && (
                    <details className="interview-saved-work">
                      <summary>Saved code and whiteboard</summary>
                      <InterviewWorkspace
                        sessionId={interview.id}
                        initial={interview.workspace}
                        view={tab === "whiteboard" ? "whiteboard" : "files"}
                        visible
                        readOnly
                        showModeSwitch
                        busy={blocked}
                        onView={setTab}
                        onDirtyChange={setWorkspaceDirty}
                        onSaved={savedWorkspace}
                      />
                    </details>
                  )}
                <section
                  className="interview-timeline"
                  aria-label="Answer and feedback timeline"
                >
                  <div className="interview-section-title">
                    <h2>Conversation & review</h2>
                    <span className="muted">Your evidence timeline</span>
                  </div>
                  {[...interview.turns].reverse().map((turn) => (
                    <TurnReview key={turn.id} turn={turn} expanded={false} />
                  ))}
                </section>
              </div>
            </details>
          )}
        </div>
        <aside
          className="interview-side-column"
          aria-label="Interview call controls"
        >
          {enhanced && (
            <Suspense fallback={<Loading />}>
              <InterviewerAvatar
                key={`${user?.id}:${interview.id}`}
                text={voiceText}
                compact
                personaId={round?.personaId}
                turnId={voiceTurn}
                paused={
                  simulation
                    ? interview.status === "PAUSED"
                    : !active || completed
                }
                active={Boolean(simulation) || !completed}
                onSpeakingChange={setSpeaking}
              />
            </Suspense>
          )}
          <details
            className="panel interview-tools"
            open={cameraOn || undefined}
          >
            <summary>
              <span>Camera & coaching</span>{" "}
              <Badge>{cameraOn ? "Camera on" : "Optional"}</Badge>
              <ChevronDown size={15} />
            </summary>
            <div className="interview-tools-body">
              {enhanced && (
                <section className="panel studio-presence">
                  <h3>Local camera cues</h3>
                  <p role="status">
                    {cameraCue ||
                      "Optional camera framing and head-movement cues appear here when you enable your camera."}
                  </p>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={speakCameraCues}
                      disabled={!active}
                      onChange={(event) =>
                        setSpeakCameraCues(event.target.checked)
                      }
                    />
                    Speak camera framing cues
                  </label>
                  <small>
                    These observations stay on your device and are separate from
                    answer feedback. They do not measure attention, emotion,
                    honesty or hiring suitability.
                  </small>
                </section>
              )}
              <InterviewCamera
                key={interview.id}
                enabled={active}
                canSave={interview.cameraTelemetryConsent}
                initial={interview.cameraSummary}
                onSave={(summary) => action("/camera-summary", summary)}
                onWithdraw={() =>
                  action("/camera-summary", undefined, "DELETE")
                }
                busy={busy}
                onObservation={observeCamera}
                onActiveChange={(cameraActive) => {
                  setCameraOn(cameraActive);
                  if (!cameraActive) {
                    setCameraCue("");
                    cameraState.current.absent = 0;
                  }
                }}
              />
              <section className="panel interview-room-guide">
                <h2>
                  <Sparkles size={17} /> Make your reasoning visible
                </h2>
                <ol>
                  <li>Clarify the requirements and assumptions.</li>
                  <li>Explain a concrete approach and example.</li>
                  <li>Discuss failure modes and tradeoffs.</li>
                  <li>Describe how you would test it.</li>
                </ol>
                <p className="muted">
                  AI suggestions can be wrong. Coding acceptance requires the
                  separate trusted evaluator. Camera measurements never affect
                  answer feedback.
                </p>
              </section>
            </div>
          </details>
          <details className="panel interview-tools">
            <summary>
              <span>Session options</span>
              <ChevronDown size={15} />
            </summary>
            <div className="interview-tools-body">
              <section className="panel interview-danger">
                <h2>Manage this session</h2>
                {deletePrompt ? (
                  <>
                    <p>
                      Delete this private session, answers and saved camera
                      counts? This cannot be undone.
                    </p>
                    <div className="button-row">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await api(prefix, "DELETE");
                            onDeleted();
                          } catch (e) {
                            setError(
                              e instanceof Error
                                ? e.message
                                : "Could not delete session.",
                            );
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Trash2 size={14} /> Confirm delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletePrompt(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </>
                ) : (
                  <button type="button" onClick={() => setDeletePrompt(true)}>
                    <Trash2 size={14} /> Delete interview
                  </button>
                )}
              </section>
            </div>
          </details>
        </aside>
      </div>
    </div>
  );
}

function TurnReview({ turn, expanded }: { turn: Turn; expanded: boolean }) {
  return (
    <details className="panel interview-turn" open={expanded}>
      <summary>
        <span>
          <Badge>Question {turn.question.position + 1}</Badge>
          <strong>{turn.question.topic}</strong>
          <small>
            {turn.provenance === "AI_ADVISORY"
              ? "AI advisory feedback"
              : turn.status === "REVIEWED"
                ? "Guided self-review"
                : statusName(turn.status)}
          </small>
        </span>
        <ChevronDown size={17} />
      </summary>
      <div className="interview-turn-body">
        <Markdown>{turn.question.prompt}</Markdown>
        <h3>Your answer</h3>
        <p className="interview-saved-answer">{turn.answer}</p>
        {turn.code && (
          <details>
            <summary>View submitted Java scratchpad</summary>
            <pre className="evidence-block">{turn.code}</pre>
          </details>
        )}
        {turn.feedback ? (
          <div className="interview-feedback">
            <span className="eyebrow">{turn.feedback.label}</span>
            <Markdown>{turn.feedback.summary}</Markdown>
            {[
              ["Strengths", turn.feedback.strengths],
              ["Improve next", turn.feedback.improvements],
              ["Next steps", turn.feedback.nextSteps],
            ].map(
              ([label, values]) =>
                (values as string[]).length > 0 && (
                  <div key={label as string}>
                    <h3>{label as string}</h3>
                    <ul>
                      {(values as string[]).map((item, index) => (
                        <li key={index}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ),
            )}
          </div>
        ) : (
          <p className="inline-notice">
            No feedback is available for this answer. Status:{" "}
            {statusName(turn.status)}.
          </p>
        )}
        {turn.question.modelAnswer && (
          <details className="interview-reference">
            <summary>
              {turn.question.origin === "AI_ADVISORY"
                ? "AI-generated example discussion · advisory"
                : "Authored reference discussion"}
            </summary>
            <Markdown>{turn.question.modelAnswer}</Markdown>
            <p className="muted">
              One possible approach. Other answers may be valid when their
              assumptions and tradeoffs are explained.
            </p>
          </details>
        )}
        <p className="muted">
          <Clock3 size={12} /> Submitted{" "}
          {new Date(turn.createdAt).toLocaleString()}
        </p>
      </div>
    </details>
  );
}

export function LocalQuestionVoice({
  text,
  enabled,
}: {
  text: string;
  enabled: boolean;
}) {
  const [speaking, setSpeaking] = useState(false);
  const [notice, setNotice] = useState("");
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  function stop() {
    if (current.current) current.current.onend = current.current.onerror = null;
    current.current = null;
    window.speechSynthesis?.cancel();
    setSpeaking(false);
  }
  useEffect(() => {
    stop();
  }, [text, enabled]);
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("quavik:dictation-started", stop);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("quavik:dictation-started", stop);
      document.removeEventListener("visibilitychange", hidden);
      if (current.current)
        current.current.onend = current.current.onerror = null;
      window.speechSynthesis?.cancel();
    };
  }, []);
  function read() {
    if (!enabled || document.hidden) return;
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      setNotice(
        "Local speech is unavailable in this browser. The full question is shown above.",
      );
      return;
    }
    const voice = window.speechSynthesis
      .getVoices()
      .find((item) => item.localService && item.lang.startsWith("en"));
    if (!voice) {
      setNotice(
        "No local English voice is installed. The question remains available as text.",
      );
      return;
    }
    window.dispatchEvent(new Event("quavik:stop-dictation"));
    stop();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.rate = 0.96;
    current.current = utterance;
    utterance.onend = utterance.onerror = () => {
      if (current.current === utterance) {
        current.current = null;
        setSpeaking(false);
      }
    };
    setSpeaking(true);
    setNotice("Computer-generated voice · local device speech.");
    window.speechSynthesis.speak(utterance);
  }
  return (
    <div className="interview-voice">
      <button
        className="text-button"
        type="button"
        disabled={!enabled}
        onClick={() => (speaking ? stop() : read())}
      >
        {speaking ? <VolumeX size={15} /> : <Volume2 size={15} />}
        {speaking ? "Stop reading" : "Read question aloud"}
      </button>
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}
