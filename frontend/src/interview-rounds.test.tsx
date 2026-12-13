import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { RoundRail, RoundReviewHistory, RoundStage } from "./interview-rounds";
import type { Interview } from "./legacy-interview";
import type {
  InterviewRound,
  InterviewSimulation,
  RoundReview,
} from "./interview-rounds-model";
import { SessionContext } from "./ui";
import type { User } from "./types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
const learner: User = {
  id: "round-test-owner",
  displayName: "Practice learner",
  email: "practice@example.test",
  role: "LEARNER",
  timezone: "UTC",
};
const practiceNotice =
  "This is an interview practice simulation. It is not an employer decision or a job offer.";
const warmup =
  "I build fictional backend projects and want to practise explaining invariants.";

function fixture(
  phase: InterviewSimulation["phase"] = "INTRO",
  mode: Interview["mode"] = "GUIDED",
  currentRound = 1,
): Interview {
  const rounds: InterviewRound[] = ["Mira", "Julian", "Avery"].map(
    (name, index) => ({
      number: index + 1,
      id: `round-${index + 1}`,
      personaId:
        index === 0 ? "technical-one" : index === 1 ? "technical-two" : "hr",
      name,
      role: index === 2 ? "People & collaboration" : "Technical interviewer",
      title:
        index === 2
          ? "Collaboration practice"
          : `Technical practice ${index + 1}`,
      introduction: `Hello, I am ${name}. We will discuss synthetic examples in this practice round.`,
      warmupQuestion: "Tell me briefly what you would like to practise.",
      status: index + 1 === currentRound ? phase : "NOT_REACHED",
      firstQuestionPosition: index * 2,
      questionCount: 2,
      answeredCount: phase === "INTRO" ? 0 : 2,
      criteria: [
        {
          id: "invariant",
          title: "Correctness invariant",
          description: "Explain what must remain true after every update.",
          required: true,
        },
        {
          id: "tradeoff",
          title: "Tradeoff reasoning",
          description: "Explain one alternative and its limitation.",
          required: false,
        },
      ],
      review: null,
    }),
  );
  return {
    id: "practice-session",
    title: "Practice only",
    format: "SIMULATION",
    mode,
    track: "MIXED",
    status: phase === "COMPLETED" ? "COMPLETED" : "ACTIVE",
    turnCount: phase === "INTRO" ? 0 : 2,
    maxTurns: 6,
    updatedAt: "2026-11-14T10:00:00Z",
    aiConsent: mode === "AI",
    cameraTelemetryConsent: false,
    draft: { answer: "", code: "" },
    simulation: {
      version: 1,
      editVersion: 7,
      phase,
      currentRound,
      rounds,
      finalOutcome: null,
      notice: practiceNotice,
    },
    turns:
      phase === "INTRO"
        ? []
        : [0, 1].map((offset) => ({
            id: `turn-${offset}`,
            clientRequestId: `original-${offset}`,
            status: "REVIEWED",
            provenance: "SELF_REPORTED",
            question: {
              id: `question-${offset}`,
              position: (currentRound - 1) * 2 + offset,
              topic: offset === 0 ? "Atomic update" : "Retry policy",
              prompt: "Explain this fictional engineering decision.",
              rubric: ["Give concrete evidence."],
            },
            answer: "A fictional submitted explanation.",
            code: "",
            createdAt: "2026-11-14T09:00:00Z",
          })),
  };
}
function review(changes: Partial<RoundReview> = {}): RoundReview {
  return {
    id: "review-one",
    roundNumber: 1,
    status: "REVIEWED",
    provenance: "SELF_REPORTED",
    decision: "NOT_YET_READY",
    summary: "More invariant evidence is needed.",
    reasons: ["The atomic update invariant was not demonstrated."],
    criteria: [
      {
        criterionId: "invariant",
        rating: "NEEDS_WORK",
        evidence: "The answer did not explain the transaction boundary.",
        questionPositions: [0],
      },
    ],
    createdAt: "2026-11-14T10:00:00Z",
    label: "Guided self-review; no verified coding acceptance.",
    ...changes,
  };
}
function callbacks() {
  return { onUpdate: vi.fn(), onBusy: vi.fn(), onDirty: vi.fn() };
}
function stage(interview: Interview, handlers = callbacks(), key = "one") {
  return (
    <SessionContext.Provider value={{ user: learner }}>
      <RoundStage
        key={key}
        interview={interview}
        disabled={false}
        {...handlers}
      />
    </SessionContext.Provider>
  );
}
function writeWarmup() {
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "Tell me briefly what you would like to practise.",
    }),
    { target: { value: warmup } },
  );
}
function fillRubric() {
  for (const name of ["Correctness invariant", "Tradeoff reasoning"]) {
    const group = within(screen.getByRole("group", { name: new RegExp(name) }));
    fireEvent.change(group.getByRole("combobox", { name: "Evidence rating" }), {
      target: { value: "DEMONSTRATED" },
    });
    fireEvent.change(
      group.getByRole("textbox", { name: "Evidence or practice gap" }),
      {
        target: {
          value:
            "The submitted answer names the invariant, one concrete test and a rejected alternative.",
        },
      },
    );
    fireEvent.click(
      group.getByRole("checkbox", { name: /Task 1: Atomic update/ }),
    );
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  request.mockReset();
  sessionStorage.clear();
});
afterEach(cleanup);

describe("round briefing and evidence decisions", () => {
  it("shows the authored greeting, requires a warm-up, and sends acknowledged versioned start once", async () => {
    const interview = fixture(),
      next = fixture("ACTIVE"),
      handlers = callbacks();
    request.mockResolvedValue(next);
    render(stage(interview, handlers));
    expect(screen.getByRole("heading", { name: "Meet Mira" })).toBeVisible();
    expect(screen.getByText(/Hello, I am Mira/)).toBeVisible();
    const start = screen.getByRole("button", { name: "Start round 1" });
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Too short" },
    });
    expect(start).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
    writeWarmup();
    fireEvent.click(start);
    await waitFor(() => expect(handlers.onUpdate).toHaveBeenCalledWith(next));
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/interviews/sessions/practice-session/rounds/1/start",
      "POST",
      {
        acknowledged: true,
        warmupAnswer: warmup,
        expectedVersion: 7,
        clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    );
    expect(handlers.onBusy).toHaveBeenLastCalledWith(false);
    expect(handlers.onDirty).toHaveBeenCalledWith(true);
  });

  it("requires written evidence for every guided rating and answer references for demonstrated criteria", async () => {
    const interview = fixture("ROUND_REVIEW"),
      handlers = callbacks();
    request.mockResolvedValue(fixture("INTRO", "GUIDED", 2));
    render(stage(interview, handlers));
    expect(
      screen.getByText(/not AI validation or verified test results/),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate my self-review" }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Explain each rating");
    expect(request).not.toHaveBeenCalled();
    const invariant = within(
      screen.getByRole("group", { name: /Correctness invariant/ }),
    );
    fireEvent.change(invariant.getByRole("combobox"), {
      target: { value: "DEMONSTRATED" },
    });
    fireEvent.change(invariant.getByRole("textbox"), {
      target: { value: "This answer states a database invariant." },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate my self-review" }),
    );
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(invariant.getByRole("checkbox", { name: /Task 1:/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate my self-review" }),
    );
    expect(request).not.toHaveBeenCalled();
    const optional = within(
      screen.getByRole("group", { name: /Tradeoff reasoning/ }),
    );
    fireEvent.change(optional.getByRole("textbox"), {
      target: {
        value:
          "I did not discuss the rejected alternative; this remains a practice gap.",
      },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate my self-review" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(request.mock.calls[0][2]).toEqual({
      expectedVersion: 7,
      clientRequestId: expect.any(String),
      selfReview: [
        {
          criterionId: "invariant",
          rating: "DEMONSTRATED",
          evidence: "This answer states a database invariant.",
          questionPositions: [0],
        },
        {
          criterionId: "tradeoff",
          rating: "NOT_OBSERVED",
          evidence:
            "I did not discuss the rejected alternative; this remains a practice gap.",
          questionPositions: [],
        },
      ],
    });
    expect(handlers.onDirty).toHaveBeenCalledWith(true);
  });

  it("keeps AI review advisory and never sends locally stored self-ratings to the AI request", async () => {
    sessionStorage.setItem(
      "workspace-draft:round-test-owner:interview:practice-session:round:1:rubric",
      JSON.stringify({
        invariant: {
          criterionId: "invariant",
          rating: "DEMONSTRATED",
          evidence: "A prior guided draft.",
          questionPositions: [0],
        },
      }),
    );
    request.mockResolvedValue(fixture("ROUND_REVIEW", "AI"));
    render(stage(fixture("ROUND_REVIEW", "AI")));
    expect(
      screen.queryByRole("combobox", { name: "Evidence rating" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/cannot award verified coding acceptance/),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate this round with AI" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(request.mock.calls[0]).toEqual([
      "/interviews/sessions/practice-session/rounds/1/review",
      "POST",
      { expectedVersion: 7, clientRequestId: expect.any(String) },
    ]);
    expect(request.mock.calls[0][2]).not.toHaveProperty("selfReview");
  });

  it("shows explicit not-ready reasons and leaves later rounds not reached", () => {
    const interview = fixture("COMPLETED");
    interview.simulation!.finalOutcome = "NOT_YET_READY";
    interview.simulation!.rounds[0].review = review();
    render(
      <>
        <RoundRail simulation={interview.simulation!} />
        {stage(interview)}
      </>,
    );
    expect(
      screen.getByRole("heading", {
        name: "Not selected for the next practice round",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("The atomic update invariant was not demonstrated."),
    ).toBeVisible();
    expect(screen.getAllByText(/Not reached/)).toHaveLength(2);
    expect(screen.getByText("Self-reported", { exact: true })).toBeVisible();
    expect(
      screen.queryByText("Selected in this simulated interview"),
    ).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it("labels the final offer and history as a simulation rather than employment or verification", () => {
    const interview = fixture("COMPLETED", "AI", 3);
    interview.simulation!.finalOutcome = "SIMULATED_OFFER";
    interview.simulation!.rounds = interview.simulation!.rounds.map(
      (round) => ({
        ...round,
        review: review({
          id: `result-${round.number}`,
          roundNumber: round.number,
          decision: "ADVANCE",
          provenance: "AI_ADVISORY",
          label: "AI advisory practice review; not verified coding evidence.",
          reasons: [],
          summary:
            "The submitted practice evidence addressed the required criteria.",
        }),
      }),
    );
    const view = render(stage(interview));
    expect(
      screen.getByRole("heading", {
        name: "Selected in this simulated interview",
      }),
    ).toBeVisible();
    expect(screen.getByText(practiceNotice)).toBeVisible();
    expect(screen.getByText("AI advisory", { exact: true })).toBeVisible();
    view.rerender(<RoundReviewHistory simulation={interview.simulation!} />);
    expect(
      screen.getByRole("region", { name: "Round evaluation history" }),
    ).toBeVisible();
    expect(screen.getAllByText("Advanced in this simulation")).toHaveLength(3);
    expect(screen.getAllByText("AI advisory", { exact: true })).toHaveLength(3);
  });

  it("keeps the decision, reasons and provenance visible while criterion evidence opens only on request", () => {
    const interview = fixture("COMPLETED");
    interview.simulation!.finalOutcome = "NOT_YET_READY";
    interview.simulation!.rounds[0].review = review();
    render(stage(interview));
    expect(
      screen.getByText("More practice needed", { exact: true }),
    ).toBeVisible();
    expect(
      screen.getByText("The atomic update invariant was not demonstrated."),
    ).toBeVisible();
    expect(
      screen.getByText("Guided self-review; no verified coding acceptance."),
    ).toBeVisible();
    const evidence = screen.getByText(
      "The answer did not explain the transaction boundary.",
    );
    expect(evidence).not.toBeVisible();
    fireEvent.click(screen.getByText("Evidence by criterion", { exact: true }));
    expect(evidence).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("compact history retains every result but does not duplicate an expanded final report", () => {
    const interview = fixture("COMPLETED", "GUIDED", 3);
    interview.simulation!.finalOutcome = "SIMULATED_OFFER";
    interview.simulation!.rounds = interview.simulation!.rounds.map(
      (round) => ({
        ...round,
        review: review({
          id: `review-${round.number}`,
          roundNumber: round.number,
          decision: "ADVANCE",
          summary: `Summary for round ${round.number}`,
          criteria: [
            {
              criterionId: "invariant",
              rating: "DEMONSTRATED",
              evidence: `Evidence from round ${round.number}`,
              questionPositions: [round.firstQuestionPosition],
            },
          ],
        }),
      }),
    );
    render(
      <>
        {stage(interview)}
        <RoundReviewHistory simulation={interview.simulation!} compact />
      </>,
    );
    const history = screen.getByRole("region", {
      name: "Round evaluation history",
    });
    const panels = [
      ...history.querySelectorAll<HTMLDetailsElement>(
        "details.round-history-entry",
      ),
    ];
    expect(panels).toHaveLength(3);
    for (const panel of panels) expect(panel.open).toBe(false);
    expect(
      within(history).getAllByText("Advanced in this simulation"),
    ).toHaveLength(3);
    expect(
      within(history).getAllByText("Self-reported", { exact: true }),
    ).toHaveLength(3);
    const first = within(panels[0]);
    expect(first.getByText("Evidence from round 1")).not.toBeVisible();
    fireEvent.click(first.getByText(/Round 1 · Technical practice 1/));
    expect(first.getByText("Summary for round 1")).toBeVisible();
    expect(first.getByText("Evidence from round 1")).toBeVisible();
    expect(panels[1].open).toBe(false);
    expect(panels[2].open).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps full round identity accessible and every guided review input directly available", () => {
    const interview = fixture("ROUND_REVIEW");
    render(
      <>
        <RoundRail simulation={interview.simulation!} />
        {stage(interview)}
      </>,
    );
    const rail = within(
      screen.getByRole("navigation", { name: "Interview rounds" }),
    );
    expect(rail.getByText("Technical 1", { exact: true })).toBeVisible();
    expect(rail.getByText("Technical 2", { exact: true })).toBeVisible();
    expect(rail.getByText("HR", { exact: true })).toBeVisible();
    expect(
      rail.getByRole("group", {
        name: /Round 1: Technical practice 1\. Mira\./,
      }),
    ).toHaveAttribute("title", "Technical practice 1");
    for (const group of screen
      .getAllByRole("group")
      .filter((element) => element.tagName === "FIELDSET")) {
      expect(group.closest("details")).toBeNull();
      expect(
        within(group).getByRole("combobox", { name: "Evidence rating" }),
      ).toBeVisible();
      expect(
        within(group).getByRole("textbox", {
          name: "Evidence or practice gap",
        }),
      ).toBeVisible();
    }
  });

  it("recovers a lost start response through saved state without automatically sending another request", async () => {
    const handlers = callbacks(),
      saved = fixture("ACTIVE");
    request
      .mockRejectedValueOnce(new ApiError("Response was interrupted", 0))
      .mockResolvedValueOnce(saved);
    render(stage(fixture(), handlers));
    writeWarmup();
    fireEvent.click(screen.getByRole("button", { name: "Start round 1" }));
    await waitFor(() => expect(handlers.onUpdate).toHaveBeenCalledWith(saved));
    expect(
      request.mock.calls.map(([path, method]) => [path, method ?? "GET"]),
    ).toEqual([
      ["/interviews/sessions/practice-session/rounds/1/start", "POST"],
      ["/interviews/sessions/practice-session", "GET"],
    ]);
    expect(
      screen.queryByRole("button", { name: "Retry same request" }),
    ).not.toBeInTheDocument();
  });

  it("retains the exact request UUID across a lost response and a component remount", async () => {
    request
      .mockRejectedValueOnce(new ApiError("Connection lost", 0))
      .mockRejectedValueOnce(new ApiError("Cannot check state", 0));
    const view = render(stage(fixture()));
    writeWarmup();
    fireEvent.click(screen.getByRole("button", { name: "Start round 1" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry same request" }),
      ).toBeEnabled(),
    );
    const first = structuredClone(request.mock.calls[0][2]);
    view.unmount();
    render(stage(fixture()));
    expect(request).toHaveBeenCalledTimes(2);
    request.mockResolvedValueOnce(fixture("ACTIVE"));
    fireEvent.click(screen.getByRole("button", { name: "Retry same request" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(request.mock.calls[2][2]).toEqual(first);
    expect(
      screen.queryByRole("button", { name: "Retry same request" }),
    ).not.toBeInTheDocument();
  });

  it("offers explicit guided fallback after AI failure and retains ambiguous fallback retries", async () => {
    const interview = fixture("ROUND_REVIEW", "AI");
    interview.simulation!.rounds[0].review = review({
      status: "PROVIDER_ERROR",
      provenance: "AI_ADVISORY",
      decision: undefined,
      failureCode: "UNAVAILABLE",
      summary: undefined,
      reasons: [],
      criteria: [],
    });
    request
      .mockRejectedValueOnce(new ApiError("Provider fallback response lost", 0))
      .mockResolvedValueOnce(interview);
    render(stage(interview));
    expect(screen.getByText("AI round review did not complete.")).toBeVisible();
    expect(screen.getByText(/No selection result was issued/)).toBeVisible();
    expect(request).not.toHaveBeenCalled();
    fillRubric();
    fireEvent.click(
      screen.getByRole("button", { name: "Evaluate my self-review" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Retry same request" }),
      ).toBeEnabled(),
    );
    const first = structuredClone(request.mock.calls[0][2]);
    expect(request.mock.calls[0][0]).toBe(
      "/interviews/sessions/practice-session/rounds/1/reviews/review-one/self-review",
    );
    expect(first).toHaveProperty("selfReview");
    expect(first).not.toHaveProperty("clientRequestId");
    request.mockResolvedValueOnce(fixture("INTRO", "AI", 2));
    fireEvent.click(screen.getByRole("button", { name: "Retry same request" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(request.mock.calls[2][2]).toEqual(first);
  });

  it("releases busy ownership on round change and ignores the older delayed response", async () => {
    const old = deferred<Interview>(),
      current = deferred<Interview>(),
      handlers = callbacks();
    request
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const view = render(stage(fixture(), handlers, "round-1"));
    writeWarmup();
    fireEvent.click(screen.getByRole("button", { name: "Start round 1" }));
    expect(handlers.onBusy).toHaveBeenLastCalledWith(true);
    view.rerender(stage(fixture("INTRO", "GUIDED", 2), handlers, "round-2"));
    expect(handlers.onBusy).toHaveBeenLastCalledWith(false);
    writeWarmup();
    fireEvent.click(screen.getByRole("button", { name: "Start round 2" }));
    expect(handlers.onBusy).toHaveBeenLastCalledWith(true);
    await act(async () => old.resolve(fixture("ACTIVE")));
    expect(handlers.onUpdate).not.toHaveBeenCalled();
    expect(handlers.onBusy).toHaveBeenLastCalledWith(true);
    const next = fixture("ACTIVE", "GUIDED", 2);
    await act(async () => current.resolve(next));
    expect(handlers.onUpdate).toHaveBeenCalledExactlyOnceWith(next);
    expect(handlers.onBusy).toHaveBeenLastCalledWith(false);
  });
});
