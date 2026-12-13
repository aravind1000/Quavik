import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "./api";
import { Badge, FormError, Markdown, useSessionDraft } from "./ui";
import type { Interview } from "./legacy-interview";
import {
  activeRound,
  type CriterionReview,
  type InterviewSimulation,
  type InterviewRound,
} from "./interview-rounds-model";
import "./interview-rounds.css";

type Pending = {
  path: string;
  body: unknown;
  round: number;
  kind: "start" | "review" | "guidedReview";
};
const ratingLabels = {
  DEMONSTRATED: "Demonstrated",
  NEEDS_WORK: "Needs work",
  NOT_OBSERVED: "Not observed",
};

export function RoundRail({ simulation }: { simulation: InterviewSimulation }) {
  return (
    <nav className="round-rail" aria-label="Interview rounds">
      {simulation.rounds.map((round) => (
        <div
          key={round.number}
          className={
            round.number === simulation.currentRound
              ? "round-stop current"
              : "round-stop"
          }
          aria-current={
            round.number === simulation.currentRound ? "step" : undefined
          }
          role="group"
          aria-label={`Round ${round.number}: ${round.title}. ${round.name}. ${round.review?.decision === "ADVANCE" ? "Passed in this simulation" : round.review?.decision === "NOT_YET_READY" ? "Needs more practice" : round.number > simulation.currentRound ? "Not reached" : round.status.toLowerCase().replaceAll("_", " ")}`}
          title={round.title}
        >
          <span className="round-number">{round.number}</span>
          <div className="round-stop-copy">
            <strong>
              {round.personaId === "hr" ? "HR" : `Technical ${round.number}`}
            </strong>
            <small>
              <span className="round-interviewer-name">{round.name} · </span>
              {round.review?.decision === "ADVANCE"
                ? "Passed"
                : round.review?.decision === "NOT_YET_READY"
                  ? "Needs practice"
                  : round.number > simulation.currentRound
                    ? "Not reached"
                    : round.status.toLowerCase().replaceAll("_", " ")}
            </small>
          </div>
        </div>
      ))}
    </nav>
  );
}

export function RoundStage({
  interview,
  disabled,
  onUpdate,
  onBusy,
  onDirty,
}: {
  interview: Interview;
  disabled: boolean;
  onUpdate: (value: Interview) => void;
  onBusy: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const sim = interview.simulation!;
  const round = activeRound(sim)!;
  const [warmup, setWarmup] = useSessionDraft(
    `interview:${interview.id}:round:${round.number}:warmup`,
    "",
  );
  const [ratings, setRatings] = useSessionDraft<
    Record<string, CriterionReview>
  >(`interview:${interview.id}:round:${round.number}:rubric`, {});
  const [pending, setPending] = useSessionDraft<Pending | null>(
    `interview:${interview.id}:round:${round.number}:round-request`,
    null,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const mounted = useRef(true),
    locked = useRef(false);
  const busyCallback = useRef(onBusy);
  busyCallback.current = onBusy;
  const review = round.review;
  const providerFailed =
    review && !["PENDING", "REVIEWED"].includes(review.status);
  const guided = interview.mode === "GUIDED" || Boolean(providerFailed);
  const answered = interview.turns.filter(
    (turn) =>
      turn.question.position >= round.firstQuestionPosition &&
      turn.question.position <
        round.firstQuestionPosition + round.questionCount &&
      turn.status === "REVIEWED",
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      busyCallback.current(false);
    };
  }, []);
  useEffect(() => {
    onDirty(
      (sim.phase === "INTRO" && Boolean(warmup.trim())) ||
        (sim.phase === "ROUND_REVIEW" && Object.keys(ratings).length > 0),
    );
    return () => onDirty(false);
  }, [onDirty, sim.phase, warmup, ratings]);
  useEffect(() => {
    if (
      pending &&
      ((pending.kind === "start" && sim.phase !== "INTRO") ||
        (pending.kind === "review" && Boolean(review)) ||
        (pending.kind === "guidedReview" &&
          review?.provenance === "SELF_REPORTED" &&
          review.status === "REVIEWED"))
    )
      setPending(null);
  }, [pending, review, sim.phase]);
  async function refresh() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      const result = await api<Interview>(
        `/interviews/sessions/${interview.id}`,
      );
      if (mounted.current) onUpdate(result);
    } catch (failure) {
      if (mounted.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Unable to check this round. Your draft is kept.",
        );
    } finally {
      locked.current = false;
      if (mounted.current) {
        onBusy(false);
        setBusy(false);
      }
    }
  }
  async function send(request: Pending) {
    if (locked.current || disabled) return;
    locked.current = true;
    setBusy(true);
    onBusy(true);
    setError("");
    setPending(request);
    try {
      const result = await api<Interview>(
        `/interviews/sessions/${interview.id}` + request.path,
        "POST",
        request.body,
      );
      if (!mounted.current) return;
      setPending(null);
      onDirty(false);
      onUpdate(result);
    } catch (failure) {
      if (!mounted.current) return;
      setError(
        failure instanceof Error
          ? failure.message
          : "This request did not complete. Check the saved round before retrying.",
      );
      if (
        failure instanceof ApiError &&
        failure.status >= 400 &&
        failure.status < 500
      )
        setPending(null);
      try {
        const result = await api<Interview>(
          `/interviews/sessions/${interview.id}`,
        );
        if (!mounted.current) return;
        const saved = result.simulation?.rounds.find(
          (item) => item.number === request.round,
        );
        if (
          (request.kind === "start" &&
            (result.simulation?.phase !== "INTRO" ||
              result.simulation?.currentRound !== request.round)) ||
          (request.kind === "review" && saved?.review) ||
          (request.kind === "guidedReview" &&
            saved?.review?.provenance === "SELF_REPORTED" &&
            saved.review.status === "REVIEWED")
        )
          setPending(null);
        onUpdate(result);
      } catch {
        /* Keep the exact request for explicit recovery after a lost response. */
      }
    } finally {
      locked.current = false;
      if (mounted.current) {
        onBusy(false);
        setBusy(false);
      }
    }
  }
  function criterionValue(id: string): CriterionReview {
    return (
      ratings[id] ?? {
        criterionId: id,
        rating: "NOT_OBSERVED",
        evidence: "",
        questionPositions: [],
      }
    );
  }
  function editCriterion(id: string, change: Partial<CriterionReview>) {
    setRatings((old) => ({
      ...old,
      [id]: {
        ...(old[id] ?? {
          criterionId: id,
          rating: "NOT_OBSERVED",
          evidence: "",
          questionPositions: [],
        }),
        ...change,
      },
    }));
  }
  function submitReview() {
    const selfReview = round.criteria.map((criterion) =>
      criterionValue(criterion.id),
    );
    if (
      guided &&
      selfReview.some(
        (item) =>
          !item.evidence.trim() ||
          (item.rating === "DEMONSTRATED" &&
            item.questionPositions.length === 0),
      )
    ) {
      setError(
        "Explain each rating, and link demonstrated skills to at least one submitted answer.",
      );
      return;
    }
    const fallback = interview.mode === "AI" && providerFailed;
    void send({
      round: round.number,
      kind: fallback ? "guidedReview" : "review",
      path: fallback
        ? `/rounds/${round.number}/reviews/${review!.id}/self-review`
        : `/rounds/${round.number}/review`,
      body: {
        expectedVersion: sim.editVersion,
        ...(fallback ? {} : { clientRequestId: crypto.randomUUID() }),
        ...(guided ? { selfReview } : {}),
      },
    });
  }
  if (sim.phase === "ACTIVE") return null;
  return (
    <section
      className={`panel round-stage phase-${sim.phase.toLowerCase().replaceAll("_", "-")}`}
      aria-label="Round briefing and evaluation"
    >
      <div className="round-stage-label">
        <Badge>
          {sim.phase === "COMPLETED"
            ? "Simulation result"
            : `Round ${round.number} of 3`}
        </Badge>
        <span>
          {round.name} · {round.role}
        </span>
      </div>
      {sim.phase === "COMPLETED" ? (
        <>
          <ShieldCheck size={26} aria-hidden="true" />
          <h2>
            {sim.finalOutcome === "SIMULATED_OFFER"
              ? "Selected in this simulated interview"
              : "Not selected for the next practice round"}
          </h2>
          <p>
            {sim.finalOutcome === "SIMULATED_OFFER"
              ? "You met the required criteria in both technical rounds and the HR practice round."
              : `This attempt stopped at round ${round.number}. The review below explains the missing evidence and what to practise next.`}
          </p>
          <p className="round-notice">{sim.notice}</p>
          <RoundResult round={round} />
        </>
      ) : sim.phase === "INTRO" ? (
        <>
          <h2>Meet {round.name}</h2>
          <div className="round-introduction">
            <Markdown>{round.introduction}</Markdown>
          </div>
          {sim.rounds
            .filter((item) => item.number < round.number && item.review)
            .slice(-1)
            .map((item) => (
              <div className="round-previous" key={item.id}>
                <Check size={16} />
                <span>
                  Round {item.number}: advanced to the next round ·{" "}
                  {item.review!.provenance === "SELF_REPORTED"
                    ? "your self-review"
                    : "AI advisory review"}
                </span>
              </div>
            ))}
          <form
            className="round-warmup"
            onSubmit={(event) => {
              event.preventDefault();
              void send({
                path: `/rounds/${round.number}/start`,
                kind: "start",
                round: round.number,
                body: {
                  expectedVersion: sim.editVersion,
                  clientRequestId: crypto.randomUUID(),
                  acknowledged: true,
                  warmupAnswer: warmup.trim(),
                },
              });
            }}
          >
            <label htmlFor={`warmup-${round.number}`}>
              <MessageSquare size={15} />
              {round.warmupQuestion}
            </label>
            <textarea
              id={`warmup-${round.number}`}
              value={warmup}
              maxLength={2000}
              minLength={20}
              required
              disabled={disabled || busy || Boolean(pending)}
              onChange={(event) => setWarmup(event.target.value)}
              placeholder="A short introduction is enough. Use fictional examples and avoid personal or employer data."
            />
            <small>
              This warm-up sets the context. It is separate from the technical
              assessment.
            </small>
            <button
              className="primary"
              disabled={
                disabled ||
                busy ||
                Boolean(pending) ||
                warmup.trim().length < 20
              }
            >
              Start round {round.number}
              <ArrowRight size={15} />
            </button>
          </form>
        </>
      ) : (
        <>
          <h2>Round {round.number} review</h2>
          <p>
            Both tasks are submitted. Review the evidence before the next round.
          </p>
          <p className="round-threshold">
            Advance when every required criterion is demonstrated with evidence.
            Coding tasks need source code; whiteboard tasks need a diagram and
            an explanation. Optional criteria do not block progression.
          </p>
          {review?.status === "PENDING" ? (
            <p role="status">
              The AI provider is evaluating this round. Your submitted work is
              saved.
            </p>
          ) : (
            <>
              {providerFailed && (
                <div className="inline-notice">
                  <strong>AI round review did not complete.</strong>
                  <p>
                    No selection result was issued. You can continue with an
                    explicitly self-reported guided review.
                  </p>
                </div>
              )}
              {guided ? (
                <div className="round-self-review">
                  <div className="round-review-explainer">
                    <Badge>Self-reported review</Badge>
                    <p>
                      Use the rubric honestly. Your ratings determine this
                      guided simulation; they are not AI validation or verified
                      test results.
                    </p>
                  </div>
                  <div className="round-rubric-grid">
                    {round.criteria.map((criterion) => {
                      const value = criterionValue(criterion.id);
                      return (
                        <fieldset
                          key={criterion.id}
                          disabled={disabled || busy || Boolean(pending)}
                        >
                          <legend>
                            {criterion.title}{" "}
                            <small>
                              {criterion.required ? "Required" : "Optional"}
                            </small>
                          </legend>
                          <p>{criterion.description}</p>
                          <label>
                            Evidence rating
                            <select
                              value={value.rating}
                              onChange={(event) =>
                                editCriterion(criterion.id, {
                                  rating: event.target
                                    .value as CriterionReview["rating"],
                                })
                              }
                            >
                              {Object.entries(ratingLabels).map(
                                ([id, title]) => (
                                  <option key={id} value={id}>
                                    {title}
                                  </option>
                                ),
                              )}
                            </select>
                          </label>
                          <label>
                            Evidence or practice gap
                            <textarea
                              maxLength={1500}
                              value={value.evidence}
                              onChange={(event) =>
                                editCriterion(criterion.id, {
                                  evidence: event.target.value,
                                })
                              }
                              placeholder="Point to a concrete example, invariant, test or missing explanation."
                            />
                          </label>
                          <div className="round-evidence-answers">
                            <span>Related submitted answers</span>
                            {answered.map((turn) => (
                              <label className="check-row" key={turn.id}>
                                <input
                                  type="checkbox"
                                  checked={value.questionPositions.includes(
                                    turn.question.position,
                                  )}
                                  onChange={(event) =>
                                    editCriterion(criterion.id, {
                                      questionPositions: event.target.checked
                                        ? [
                                            ...value.questionPositions,
                                            turn.question.position,
                                          ]
                                        : value.questionPositions.filter(
                                            (position) =>
                                              position !==
                                              turn.question.position,
                                          ),
                                    })
                                  }
                                />
                                Task{" "}
                                {turn.question.position -
                                  round.firstQuestionPosition +
                                  1}
                                : {turn.question.topic}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p>
                  The AI review uses your submitted answers, saved code and
                  diagram labels against this round's rubric. It cannot award
                  verified coding acceptance.
                </p>
              )}
              <div className="round-action-footer">
                <small>
                  {guided
                    ? "A practice decision based on your own evidence."
                    : "AI advice remains separate from verified coding results."}
                </small>
                <button
                  type="button"
                  className="primary"
                  disabled={disabled || busy || Boolean(pending)}
                  onClick={submitReview}
                >
                  {guided
                    ? "Evaluate my self-review"
                    : "Evaluate this round with AI"}
                  <ArrowRight size={15} />
                </button>
              </div>
            </>
          )}
        </>
      )}
      <FormError message={error} />
      {pending && (
        <div className="round-recovery" role="status">
          <p>
            The request may have reached the server. Check its saved state
            before retrying.
          </p>
          <button type="button" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw size={14} />
            Check saved round
          </button>
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => void send(pending)}
          >
            Retry same request
          </button>
        </div>
      )}
    </section>
  );
}

function roundDecision(round: InterviewRound) {
  const review = round.review;
  return !review
    ? "Not evaluated"
    : review.decision === "ADVANCE"
      ? "Advanced in this simulation"
      : review.decision === "NOT_YET_READY"
        ? "More practice needed"
        : review.status.toLowerCase().replaceAll("_", " ");
}
function RoundEvidence({ round }: { round: InterviewRound }) {
  const review = round.review;
  if (!review) return null;
  return (
    <div className="round-criterion-list">
      {review.criteria?.map((item) => (
        <div className="round-criterion-result" key={item.criterionId}>
          <strong>
            {round.criteria.find(
              (criterion) => criterion.id === item.criterionId,
            )?.title ?? item.criterionId}
          </strong>
          <span>
            {item.rating ? ratingLabels[item.rating] : "Not evaluated"}
          </span>
          <p>{item.evidence ?? "This review did not produce evidence."}</p>
        </div>
      ))}
    </div>
  );
}
function RoundExplanation({ round }: { round: InterviewRound }) {
  const review = round.review;
  if (!review) return null;
  return (
    <>
      {review.summary && (
        <p className="round-result-summary">{review.summary}</p>
      )}
      {Boolean(review.reasons?.length) && (
        <ul className="round-result-reasons">
          {review.reasons!.map((reason, index) => (
            <li key={index}>{reason}</li>
          ))}
        </ul>
      )}
      <small className="round-result-provenance">{review.label}</small>
    </>
  );
}
function RoundResult({ round }: { round: InterviewRound }) {
  const review = round.review;
  if (!review) return null;
  return (
    <div className="round-result">
      <div className="round-result-heading">
        <h3>
          Round {round.number} · {round.title}
        </h3>
        <Badge>
          {review.provenance === "SELF_REPORTED"
            ? "Self-reported"
            : "AI advisory"}
        </Badge>
      </div>
      <strong className="round-result-decision">{roundDecision(round)}</strong>
      <RoundExplanation round={round} />
      <details className="round-evidence-disclosure">
        <summary>Evidence by criterion</summary>
        <RoundEvidence round={round} />
      </details>
    </div>
  );
}
export function RoundReviewHistory({
  simulation,
  compact = false,
}: {
  simulation: InterviewSimulation;
  compact?: boolean;
}) {
  const reviewed = simulation.rounds.filter(
    (round) => round.review && round.review.status !== "PENDING",
  );
  if (!reviewed.length) return null;
  return (
    <section
      className={`panel round-review-history${compact ? " is-compact" : ""}`}
      aria-label="Round evaluation history"
    >
      <h2>Round-by-round decisions</h2>
      {reviewed.map((round) =>
        compact ? (
          <details className="round-history-entry" key={round.id}>
            <summary>
              <span className="round-history-heading">
                <strong>
                  Round {round.number} · {round.title}
                </strong>
                <small>{roundDecision(round)}</small>
              </span>
              <Badge>
                {round.review!.provenance === "SELF_REPORTED"
                  ? "Self-reported"
                  : "AI advisory"}
              </Badge>
            </summary>
            <div className="round-history-body">
              <RoundExplanation round={round} />
              <RoundEvidence round={round} />
            </div>
          </details>
        ) : (
          <RoundResult key={round.id} round={round} />
        ),
      )}
    </section>
  );
}
