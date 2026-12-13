export type RoundCriterion = {
  id: string;
  title: string;
  description: string;
  required: boolean;
};
export type CriterionReview = {
  criterionId: string;
  rating: "DEMONSTRATED" | "NEEDS_WORK" | "NOT_OBSERVED";
  evidence: string;
  questionPositions: number[];
};
export type RoundReview = {
  id: string;
  roundNumber: number;
  status: string;
  provenance: "AI_ADVISORY" | "SELF_REPORTED";
  summary?: string;
  decision?: "ADVANCE" | "NOT_YET_READY";
  criteria: (Omit<CriterionReview, "rating" | "evidence"> & {
    rating: CriterionReview["rating"] | null;
    evidence: string | null;
  })[];
  failureCode?: string;
  createdAt: string;
  finishedAt?: string;
  label: string;
  reasons?: string[];
};
export type InterviewRound = {
  number: number;
  id: string;
  personaId: "technical-one" | "technical-two" | "hr";
  name: string;
  role: string;
  title: string;
  introduction: string;
  warmupQuestion: string;
  status: string;
  firstQuestionPosition: number;
  questionCount: number;
  answeredCount: number;
  criteria: RoundCriterion[];
  review: RoundReview | null;
};
export type InterviewSimulation = {
  version: number;
  editVersion: number;
  phase: "INTRO" | "ACTIVE" | "ROUND_REVIEW" | "COMPLETED";
  currentRound: number;
  rounds: InterviewRound[];
  finalOutcome: "SIMULATED_OFFER" | "NOT_YET_READY" | null;
  notice: string;
};
export function activeRound(simulation: InterviewSimulation) {
  return simulation.rounds.find(
    (round) => round.number === simulation.currentRound,
  );
}
export function simulationCaption(simulation: InterviewSimulation) {
  const round = activeRound(simulation);
  if (!round) return simulation.notice;
  if (simulation.phase === "INTRO") {
    const previous = simulation.rounds.find(
      (item) => item.number === round.number - 1,
    );
    const transition =
      previous?.review?.decision === "ADVANCE"
        ? `You advanced from round ${previous.number} in this simulation, based on ${previous.review.provenance === "SELF_REPORTED" ? "your self-reported rubric review" : "the AI advisory rubric review"}. ${previous.review.summary ?? ""}\n\n`
        : "";
    return `${transition}${round.introduction}\n\n${round.warmupQuestion}`;
  }
  if (simulation.phase === "ROUND_REVIEW")
    return `Thank you for working through ${round.title}. Let's review the evidence from your answers, code and whiteboard before deciding the next practice step.`;
  if (simulation.phase === "COMPLETED")
    return `${simulation.finalOutcome === "SIMULATED_OFFER" ? "You passed all three rounds in this simulated interview." : "This simulated interview stops here. Some required skills need more evidence before the next round."} ${round.review?.provenance === "SELF_REPORTED" ? "This outcome is based on your self-reported rubric reviews." : "This is an AI advisory practice outcome."} ${round.review?.summary ?? ""} ${(round.review?.reasons ?? []).join(" ")} ${simulation.notice}`;
  return "";
}
