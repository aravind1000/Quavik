import { useEffect, useRef, useState } from "react";
import { MessageCircle, Sparkles } from "lucide-react";
import { api, ApiError } from "./api";
import { FormError, useSessionDraft } from "./ui";
import type { Interview } from "./legacy-interview";

export type Clarification = {
  id: string;
  position: number;
  clientRequestId: string;
  kind: "NUDGE" | "CLARIFY";
  questionId?: string;
  questionPosition?: number;
  status: string;
  provenance: string;
  response?: {
    message: string;
    question: string;
    focusPoints: string[];
    label: string;
  } | null;
  failureCode?: string;
  workspaceVersion: number;
  createdAt: string;
  finishedAt?: string | null;
};
export type ClarificationUsage = {
  replyQuestionLimit: number;
  replySessionLimit: number;
  attemptQuestionLimit: number;
  attemptSessionLimit: number;
  replyQuestionCount: number;
  replySessionCount: number;
  attemptQuestionCount: number;
  attemptSessionCount: number;
  cooldownSeconds: number;
  cooldownUntil: string | null;
};
const failedStates = new Set(["PROVIDER_ERROR", "REFUSED", "INTERRUPTED"]);
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const stringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");
function sameQuestion(item: Clarification, interview: Interview) {
  const question = interview.currentQuestion;
  return Boolean(
    question &&
    (item.questionId
      ? item.questionId === question.id
      : (item.questionPosition ?? item.position) === question.position),
  );
}
function validUsage(value: unknown): value is ClarificationUsage {
  if (!object(value)) return false;
  return (
    [
      "replyQuestionLimit",
      "replySessionLimit",
      "attemptQuestionLimit",
      "attemptSessionLimit",
    ].every(
      (key) =>
        Number.isInteger(value[key]) &&
        Number(value[key]) > 0 &&
        Number(value[key]) <= 100,
    ) &&
    [
      "replyQuestionCount",
      "replySessionCount",
      "attemptQuestionCount",
      "attemptSessionCount",
      "cooldownSeconds",
    ].every((key) => Number.isInteger(value[key]) && Number(value[key]) >= 0) &&
    (value.cooldownUntil === null ||
      (typeof value.cooldownUntil === "string" &&
        Number.isFinite(Date.parse(value.cooldownUntil))))
  );
}
function usageFor(interview: Interview): ClarificationUsage {
  const provided = interview.clarificationUsage;
  if (validUsage(provided)) return provided;
  const rows = interview.clarifications ?? [],
    currentRows = rows.filter((item) => sameQuestion(item, interview));
  const replies = (items: Clarification[]) =>
    items.filter((item) => ["REVIEWED", "PENDING"].includes(item.status))
      .length;
  const failedAt = rows
    .filter((item) => failedStates.has(item.status) && item.finishedAt)
    .map((item) => Date.parse(item.finishedAt!))
    .filter(Number.isFinite);
  return {
    replyQuestionLimit: 3,
    replySessionLimit: 16,
    attemptQuestionLimit: 6,
    attemptSessionLimit: 32,
    replyQuestionCount: replies(currentRows),
    replySessionCount: replies(rows),
    attemptQuestionCount: currentRows.length,
    attemptSessionCount: rows.length,
    cooldownSeconds: 10,
    cooldownUntil: failedAt.length
      ? new Date(Math.max(...failedAt) + 10000).toISOString()
      : null,
  };
}
function validClarification(value: unknown): value is Clarification {
  if (
    !object(value) ||
    typeof value.id !== "string" ||
    typeof value.clientRequestId !== "string" ||
    !["NUDGE", "CLARIFY"].includes(String(value.kind)) ||
    !["PENDING", "REVIEWED", ...failedStates].includes(String(value.status)) ||
    !["AI_ADVISORY", "GUIDED"].includes(String(value.provenance)) ||
    !Number.isInteger(value.position) ||
    typeof value.questionId !== "string" ||
    typeof value.createdAt !== "string"
  )
    return false;
  if (value.response == null) return true;
  return (
    object(value.response) &&
    typeof value.response.message === "string" &&
    typeof value.response.question === "string" &&
    typeof value.response.label === "string" &&
    stringList(value.response.focusPoints)
  );
}
function savedFailure(
  value: unknown,
  latest: Interview,
  request: Request,
): Interview | undefined {
  if (
    !object(value) ||
    value.id !== latest.id ||
    value.mode !== latest.mode ||
    value.status !== latest.status ||
    value.turnCount !== latest.turnCount ||
    typeof value.title !== "string" ||
    typeof value.track !== "string" ||
    typeof value.updatedAt !== "string" ||
    !Number.isFinite(Date.parse(value.updatedAt)) ||
    !object(value.draft) ||
    typeof value.draft.answer !== "string" ||
    typeof value.draft.code !== "string" ||
    !Array.isArray(value.turns) ||
    !Array.isArray(value.clarifications) ||
    value.clarifications.length > 64 ||
    !value.clarifications.every(validClarification)
  )
    return;
  if (
    !object(value.currentQuestion) ||
    value.currentQuestion.id !== request.expectedQuestionId ||
    value.currentQuestion.position !== request.expectedQuestionPosition ||
    latest.currentQuestion?.id !== request.expectedQuestionId
  )
    return;
  const match = value.clarifications.find(
    (item) => item.clientRequestId === request.clientRequestId,
  );
  if (
    !match ||
    match.questionId !== request.expectedQuestionId ||
    (match.questionPosition ?? match.position) !==
      request.expectedQuestionPosition ||
    !failedStates.has(match.status)
  )
    return;
  if (Date.parse(value.updatedAt) < Date.parse(latest.updatedAt)) return;
  // Clarification updates cannot replace a newer unsaved answer, workspace or question.
  return {
    ...latest,
    updatedAt: value.updatedAt,
    clarifications: value.clarifications,
    ...(validUsage(value.clarificationUsage)
      ? { clarificationUsage: value.clarificationUsage }
      : {}),
  };
}
const failureGuidance: Record<string, string> = {
  PROVIDER_AUTH:
    "The AI provider did not accept the server credentials. The owner must check the configured API credentials. Your draft is saved; guided prompts remain available.",
  PROVIDER_RATE_LIMIT:
    "The AI provider's request rate limit was reached. Automatic probes are off. Your saved context is unchanged; guided prompts remain available.",
  PROVIDER_QUOTA:
    "AI provider credits or usage limit reached. The owner must check Gemini API billing and usage limits. Repeating this question will not fix it. Your draft is saved; guided prompts remain available.",
  PROVIDER_MODEL:
    "The configured AI model is unavailable to the provider account. The owner must check the model name and access. Guided prompts remain available.",
  PROVIDER_CONFIGURATION:
    "The AI provider rejected the request configuration. The owner must check the server integration. Guided prompts remain available.",
  PROVIDER_TIMEOUT:
    "The AI provider did not finish within the time limit. No reply was fabricated. Your saved context is preserved; guided prompts remain available.",
  UNAVAILABLE:
    "The AI provider was unavailable. No reply was fabricated. Your saved context is preserved; guided prompts remain available.",
  REFUSED:
    "The AI provider declined this request. No assessment was invented. You can continue with the visible rubric or guided prompts.",
  INTERRUPTED:
    "The AI reply was interrupted. Your request context is saved; guided prompts remain available.",
  INCOMPLETE:
    "The AI provider did not finish a complete reply. Your saved context is unchanged; guided prompts remain available.",
  INVALID_RESPONSE:
    "The AI provider returned a reply that could not be used safely. The owner can check the integration. No assessment was invented; guided prompts remain available.",
};
const guidanceFor = (code: unknown) =>
  typeof code === "string" && Object.hasOwn(failureGuidance, code)
    ? failureGuidance[code]
    : undefined;
type Request = {
  clientRequestId: string;
  expectedQuestionId: string;
  expectedQuestionPosition: number;
  kind: "NUDGE" | "CLARIFY";
  message: string;
  answer: string;
  code: string;
};
export function InterviewConversation({
  interview,
  answer,
  code,
  disabled,
  speaking,
  workspaceDirty,
  onUpdate,
  onBusy,
  onSpeak,
}: {
  interview: Interview;
  answer: string;
  code: string;
  disabled: boolean;
  speaking: boolean;
  workspaceDirty: boolean;
  onUpdate: (value: Interview) => void;
  onBusy: (value: boolean) => void;
  onSpeak: (id: string, text: string) => void;
}) {
  const [message, setMessage] = useSessionDraft(
    `interview:${interview.id}:interviewer-message`,
    "",
  );
  const [pending, setPending] = useSessionDraft<Request | null>(
    `interview:${interview.id}:clarification-pending`,
    null,
  );
  const [automatic, setAutomatic] = useState(
    interview.format === "SIMULATION" &&
      !(interview.clarifications ?? []).some((item) =>
        failedStates.has(item.status),
      ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const alive = useRef(true),
    locked = useRef(false),
    lastEdit = useRef(Date.now()),
    lastProbe = useRef(Date.now());
  const busyCallback = useRef(onBusy);
  busyCallback.current = onBusy;
  const observations = useRef({
    interview,
    answer,
    code,
    disabled,
    speaking,
    workspaceDirty,
    automatic,
  });
  observations.current = {
    interview,
    answer,
    code,
    disabled,
    speaking,
    workspaceDirty,
    automatic,
  };
  const prefix = `/interviews/sessions/${interview.id}`;
  const events = interview.clarifications ?? [];
  const usage = usageFor(interview);
  const atReplyLimit =
    usage.replySessionCount >= usage.replySessionLimit ||
    usage.replyQuestionCount >= usage.replyQuestionLimit;
  const atAttemptLimit =
    usage.attemptSessionCount >= usage.attemptSessionLimit ||
    usage.attemptQuestionCount >= usage.attemptQuestionLimit;
  const atLimit = atReplyLimit || atAttemptLimit;
  const cooldown = usage.cooldownUntil
    ? Math.max(0, Math.ceil((Date.parse(usage.cooldownUntil) - now) / 1000))
    : 0;
  const serverPending = events.some((item) => item.status === "PENDING");
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      busyCallback.current(false);
    };
  }, []);
  useEffect(() => {
    lastEdit.current = Date.now();
  }, [answer, code, interview.workspace?.version]);
  useEffect(() => {
    if (!usage.cooldownUntil || Date.parse(usage.cooldownUntil) <= Date.now())
      return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      const instant = Date.now();
      setNow(instant);
      if (instant >= Date.parse(usage.cooldownUntil!))
        window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [usage.cooldownUntil]);
  useEffect(() => {
    if (
      pending &&
      events.some(
        (item) =>
          item.clientRequestId === pending.clientRequestId &&
          item.status !== "PENDING",
      )
    )
      setPending(null);
  }, [events, pending]);
  function accept(result: Interview, request?: Request) {
    onUpdate(result);
    const reply = result.clarifications?.find(
      (item) => item.clientRequestId === (request ?? pending)?.clientRequestId,
    );
    if (reply && reply.status !== "PENDING") setPending(null);
    if (reply?.status === "REVIEWED" && reply.response) {
      onSpeak(
        reply.id,
        [reply.response.message, reply.response.question]
          .filter(Boolean)
          .join(" "),
      );
      if (request?.kind === "CLARIFY")
        setMessage((current) => (current === request.message ? "" : current));
    }
  }
  async function send(kind: "NUDGE" | "CLARIFY", captured?: Request) {
    const latest = observations.current;
    const question = latest.interview.currentQuestion;
    const latestEvents = latest.interview.clarifications ?? [];
    const limits = usageFor(latest.interview);
    if (
      locked.current ||
      latest.disabled ||
      latest.workspaceDirty ||
      latest.interview.status !== "ACTIVE" ||
      !question ||
      latestEvents.some((item) => item.status === "PENDING") ||
      (!captured &&
        (limits.replySessionCount >= limits.replySessionLimit ||
          limits.replyQuestionCount >= limits.replyQuestionLimit ||
          limits.attemptSessionCount >= limits.attemptSessionLimit ||
          limits.attemptQuestionCount >= limits.attemptQuestionLimit ||
          Boolean(
            limits.cooldownUntil &&
            Date.parse(limits.cooldownUntil) > Date.now(),
          )))
    )
      return;
    const request: Request = captured ?? {
      clientRequestId: crypto.randomUUID(),
      expectedQuestionId: question.id,
      expectedQuestionPosition: question.position,
      kind,
      message:
        kind === "NUDGE"
          ? "Ask one short probing follow-up about my current reasoning. Help me explain an assumption, boundary case or tradeoff without giving away a complete solution."
          : message.trim(),
      answer: latest.answer,
      code: latest.code,
    };
    if (!request.message) {
      setError("Write a question for the interviewer first.");
      return;
    }
    setPending(request);
    setError("");
    setBusy(true);
    onBusy(true);
    locked.current = true;
    lastProbe.current = Date.now();
    try {
      const result = await api<Interview>(
        prefix + "/clarifications",
        "POST",
        request,
      );
      if (alive.current) accept(result, request);
    } catch (failure) {
      if (!alive.current) return;
      setAutomatic(false);
      if (
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500
      )
        setPending(null);
      setError(
        failure instanceof Error
          ? failure.message
          : "The interviewer reply did not complete. Your request is kept.",
      );
      const recovered =
        failure instanceof ApiError && failure.status === 503
          ? savedFailure(
              failure.details,
              observations.current.interview,
              request,
            )
          : undefined;
      if (recovered) {
        accept(recovered, request);
        return;
      }
      try {
        const fresh = await api<Interview>(prefix);
        if (alive.current) accept(fresh, request);
      } catch {
        /* Keep the exact request for explicit recovery. */
      }
    } finally {
      locked.current = false;
      if (alive.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = observations.current,
        question = current.interview.currentQuestion;
      const limits = usageFor(current.interview);
      const workspace = current.interview.workspace;
      const savedContextLength =
        (workspace?.whiteboard.notes.length ?? 0) +
        (workspace?.whiteboard.objects.reduce(
          (sum, object) =>
            sum + (object.type === "text" ? object.text.length : 0),
          0,
        ) ?? 0) +
        (workspace?.files.reduce((sum, file) => sum + file.content.length, 0) ??
          0);
      if (
        current.automatic &&
        !document.hidden &&
        !current.disabled &&
        !current.speaking &&
        !current.workspaceDirty &&
        !pending &&
        !locked.current &&
        question &&
        limits.replyQuestionCount < limits.replyQuestionLimit &&
        limits.replySessionCount < limits.replySessionLimit &&
        limits.attemptQuestionCount < limits.attemptQuestionLimit &&
        limits.attemptSessionCount < limits.attemptSessionLimit &&
        (!limits.cooldownUntil ||
          Date.parse(limits.cooldownUntil) <= Date.now()) &&
        (current.answer + current.code).trim().length + savedContextLength >=
          80 &&
        Date.now() - lastEdit.current >= 8000 &&
        Date.now() - lastProbe.current >= 90000
      )
        void send("NUDGE");
    }, 3000);
    return () => window.clearInterval(timer);
  }, [pending]);
  async function check() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    onBusy(true);
    try {
      const result = await api<Interview>(prefix);
      if (alive.current) {
        accept(result);
        setError("");
      }
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Reply status unavailable.",
        );
    } finally {
      locked.current = false;
      if (alive.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  return (
    <section
      className="panel studio-conversation"
      aria-label="Interviewer follow-up conversation"
    >
      <header>
        <h3>
          <MessageCircle size={16} /> Talk with the interviewer
        </h3>
        <span className="badge">
          {interview.mode === "AI" ? "AI advisory" : "Guided rubric prompts"}
        </span>
      </header>
      <p>
        Clarify a requirement or ask for a probing follow-up before submitting
        your answer. Your current answer is kept.
      </p>
      <label htmlFor={`interviewer-message-${interview.id}`}>
        Ask the interviewer
      </label>
      <textarea
        id={`interviewer-message-${interview.id}`}
        value={typeof message === "string" ? message : ""}
        maxLength={2000}
        disabled={
          disabled ||
          interview.status !== "ACTIVE" ||
          busy ||
          Boolean(pending) ||
          serverPending ||
          atLimit
        }
        onChange={(event) => setMessage(event.target.value)}
        placeholder="For this design, should I assume multiple application instances?"
      />
      <div className="button-row">
        <button
          type="button"
          disabled={
            disabled ||
            busy ||
            Boolean(pending) ||
            serverPending ||
            atLimit ||
            cooldown > 0 ||
            interview.status !== "ACTIVE" ||
            workspaceDirty ||
            !message.trim()
          }
          onClick={() => void send("CLARIFY")}
        >
          Ask clarification
        </button>
        <button
          type="button"
          disabled={
            disabled ||
            busy ||
            Boolean(pending) ||
            workspaceDirty ||
            serverPending ||
            atLimit ||
            cooldown > 0 ||
            interview.status !== "ACTIVE"
          }
          onClick={() => void send("NUDGE")}
        >
          <Sparkles size={14} />
          Ask a probing question
        </button>
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={automatic}
          disabled={disabled && !automatic}
          onChange={(event) => {
            setAutomatic(event.target.checked);
            lastProbe.current = Date.now();
          }}
        />
        Let the interviewer probe during a pause in my answer
      </label>
      {atLimit && (
        <p role="status" className="muted small">
          {atAttemptLimit
            ? `The ${usage.attemptSessionCount >= usage.attemptSessionLimit ? "session" : "question"} request-attempt limit has been reached. Failed requests stay recorded. Continue with the visible rubric or a current guided recovery.`
            : usage.replySessionCount >= usage.replySessionLimit
              ? `This session has used its ${usage.replySessionLimit} reply slots.`
              : `This question has used its ${usage.replyQuestionLimit} reply slots. Submit your answer to continue.`}
        </p>
      )}
      <p className="muted small">
        Up to {usage.replyQuestionLimit} reply slots per question and{" "}
        {usage.replySessionLimit} per session. Pending requests reserve a slot;
        failed AI requests do not consume reply slots. At most{" "}
        {usage.attemptQuestionLimit} request attempts per question and{" "}
        {usage.attemptSessionLimit} per session are saved. Optional automatic
        probes wait at least 90 seconds and 8 seconds without typing.{" "}
        {interview.mode === "AI"
          ? "This sends your current draft and last saved workspace to the configured AI provider."
          : "Guided probes use the frozen question rubric. Its origin is preserved in your interview history."}
      </p>
      {cooldown > 0 && (
        <p role="status" className="muted small">
          A failed request is saved. New requests are paused for {cooldown}s; no
          retry will be sent automatically.
        </p>
      )}
      {workspaceDirty && (
        <p className="inline-notice">
          Save your whiteboard and files before asking so the interviewer uses
          the version you reviewed.
        </p>
      )}
      <FormError message={error} />
      {pending && (
        <div className="inline-notice">
          <p>
            Your exact request is preserved.{" "}
            {busy
              ? "The interviewer is preparing a reply."
              : "Check its status before sending anything again."}
          </p>
          <button type="button" disabled={busy} onClick={() => void check()}>
            Check interviewer reply
          </button>
          {!busy &&
            !events.some(
              (item) => item.clientRequestId === pending.clientRequestId,
            ) && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void send(pending.kind, pending)}
              >
                Retry the same request
              </button>
            )}
        </div>
      )}
      <ol className="studio-probe-history">
        {events.slice(-usage.attemptSessionLimit).map((item) => (
          <li key={item.id}>
            <strong>
              {item.kind === "NUDGE" ? "Interviewer probe" : "Clarification"}
            </strong>
            <span className="badge">
              {item.provenance === "AI_ADVISORY" ? "AI advisory" : "Guided"} ·{" "}
              {item.status.toLowerCase()}
            </span>
            {item.response ? (
              <>
                <p>{item.response.message}</p>
                <p>
                  <strong>{item.response.question}</strong>
                </p>
                <ul>
                  {item.response.focusPoints.map((point, i) => (
                    <li key={i}>{point}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p>
                {item.status === "PENDING"
                  ? "Reply pending. No assessment has been invented."
                  : "No AI reply was completed. Your answer and workspace are preserved."}
              </p>
            )}
            {failedStates.has(item.status) && guidanceFor(item.failureCode) && (
              <p className="inline-notice">{guidanceFor(item.failureCode)}</p>
            )}
            {failedStates.has(item.status) &&
              interview.status === "ACTIVE" &&
              sameQuestion(item, interview) && (
                <button
                  type="button"
                  disabled={busy || disabled}
                  onClick={async () => {
                    if (locked.current) return;
                    locked.current = true;
                    setBusy(true);
                    onBusy(true);
                    try {
                      const result = await api<Interview>(
                        `${prefix}/clarifications/${item.id}/guided`,
                        "POST",
                      );
                      if (alive.current) {
                        accept(result, {
                          clientRequestId: item.clientRequestId,
                        } as Request);
                        setError("");
                      }
                    } catch (failure) {
                      if (alive.current)
                        setError(
                          failure instanceof Error
                            ? failure.message
                            : "Could not continue with guided prompts.",
                        );
                    } finally {
                      locked.current = false;
                      if (alive.current) {
                        setBusy(false);
                        onBusy(false);
                      }
                    }
                  }}
                >
                  Continue with guided prompts
                </button>
              )}
          </li>
        ))}
      </ol>
    </section>
  );
}
