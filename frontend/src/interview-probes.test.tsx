import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { InterviewConversation } from "./interview-conversation";
import type { Interview } from "./legacy-interview";
import type { StudioWorkspace } from "./interview-workspace";
import { SessionContext } from "./ui";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const request = vi.mocked(api);
const question = {
  id: "practice-question",
  position: 0,
  topic: "Consistency",
  prompt: "Discuss the fictional reservation invariant.",
  rubric: ["Explain one atomic update."],
  origin: "AUTHORED",
};
function fixture(
  workspace: StudioWorkspace,
  format: Interview["format"] = "SIMULATION",
): Interview {
  return {
    id: "probe-practice-only",
    title: "Practice probe fixture",
    format,
    mode: "GUIDED",
    track: "DESIGN",
    status: "ACTIVE",
    turnCount: 0,
    maxTurns: 6,
    updatedAt: "2026-11-14T10:00:00Z",
    aiConsent: false,
    cameraTelemetryConsent: false,
    draft: { answer: "", code: "" },
    turns: [],
    currentQuestion: question,
    clarifications: [],
    workspace,
  };
}
const baseWorkspace = (): StudioWorkspace => ({
  version: 1,
  whiteboard: { version: 1, objects: [], notes: "" },
  files: [],
});
function controls() {
  return { onUpdate: vi.fn(), onBusy: vi.fn(), onSpeak: vi.fn() };
}
function view(
  interview: Interview,
  handlers = controls(),
  gates = { disabled: false, speaking: false, workspaceDirty: false },
) {
  return (
    <SessionContext.Provider
      value={{
        user: {
          id: "probe-owner",
          displayName: "Practice learner",
          email: "practice@example.test",
          role: "LEARNER",
          timezone: "UTC",
        },
      }}
    >
      <InterviewConversation
        interview={interview}
        answer=""
        code=""
        {...gates}
        {...handlers}
      />
    </SessionContext.Provider>
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}
async function complete(
  result: ReturnType<typeof deferred<Interview>>,
  interview: Interview,
) {
  const body = request.mock.calls.at(-1)?.[2] as { clientRequestId: string };
  await act(async () =>
    result.resolve({
      ...interview,
      clarifications: [
        {
          id: "authored-probe",
          position: 0,
          clientRequestId: body.clientRequestId,
          questionId: question.id,
          questionPosition: 0,
          kind: "NUDGE",
          status: "REVIEWED",
          provenance: "GUIDED",
          workspaceVersion: interview.workspace!.version,
          createdAt: "2026-11-14T10:02:00Z",
          response: {
            message: "Consider the shared invariant.",
            question: "Which boundary case would you test?",
            focusPoints: ["Atomicity"],
            label:
              "Authored guided prompt; no AI assessment or verified execution.",
          },
        },
      ],
    }),
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-14T10:00:00Z"));
  request.mockReset();
  sessionStorage.clear();
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("automatic practice probes", () => {
  it("defaults simulation probes on, waits 90 seconds, and restarts the eight-second idle window after a saved source version", async () => {
    const first = fixture({
      ...baseWorkspace(),
      files: [
        {
          id: "source",
          path: "Reservation.java",
          language: "JAVA",
          content:
            "// A fictional atomic reservation implementation and a bounded retry policy are discussed here.",
        },
      ],
    });
    const handlers = controls(),
      response = deferred<Interview>();
    request.mockReturnValueOnce(response.promise);
    const page = render(view(first, handlers));
    expect(
      screen.getByRole("checkbox", {
        name: "Let the interviewer probe during a pause in my answer",
      }),
    ).toBeChecked();
    await advance(89000);
    expect(request).not.toHaveBeenCalled();
    const saved = { ...first, workspace: { ...first.workspace!, version: 2 } };
    page.rerender(view(saved, handlers));
    await advance(7000);
    expect(request).not.toHaveBeenCalled();
    await advance(3000);
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]).toEqual([
      "/interviews/sessions/probe-practice-only/clarifications",
      "POST",
      expect.objectContaining({
        expectedQuestionId: question.id,
        expectedQuestionPosition: 0,
        kind: "NUDGE",
        answer: "",
        code: "",
        clientRequestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    ]);
    await complete(response, saved);
    expect(handlers.onSpeak).toHaveBeenCalledExactlyOnceWith(
      "authored-probe",
      "Consider the shared invariant. Which boundary case would you test?",
    );
    expect(handlers.onBusy).toHaveBeenLastCalledWith(false);
    expect(screen.getByText("Guided rubric prompts")).toBeVisible();
  });

  it("uses saved diagram labels alone but never probes unsaved work, a paused session, or an actively speaking interviewer", async () => {
    const interview = fixture({
      ...baseWorkspace(),
      whiteboard: {
        version: 1,
        notes: "",
        objects: [
          {
            id: "explanation",
            type: "text",
            color: "ink",
            x: 20,
            y: 20,
            fontSize: 24,
            text: "The fictional booking service applies one atomic update before publishing an event to the outbox.",
          },
        ],
      },
    });
    const handlers = controls(),
      response = deferred<Interview>();
    request.mockReturnValueOnce(response.promise);
    const page = render(
      view(interview, handlers, {
        disabled: false,
        speaking: false,
        workspaceDirty: true,
      }),
    );
    await advance(99000);
    expect(request).not.toHaveBeenCalled();
    page.rerender(
      view({ ...interview, status: "PAUSED" }, handlers, {
        disabled: true,
        speaking: false,
        workspaceDirty: false,
      }),
    );
    await advance(99000);
    expect(request).not.toHaveBeenCalled();
    page.rerender(
      view(interview, handlers, {
        disabled: false,
        speaking: true,
        workspaceDirty: false,
      }),
    );
    await advance(99000);
    expect(request).not.toHaveBeenCalled();
    page.rerender(view(interview, handlers));
    await advance(3000);
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][2]).toMatchObject({
      answer: "",
      code: "",
      kind: "NUDGE",
    });
    await complete(response, interview);
    expect(handlers.onSpeak).toHaveBeenCalledOnce();
  });

  it("keeps legacy interviews opt-in and starts their 90-second cadence only after explicit selection", async () => {
    const interview = fixture(
      {
        ...baseWorkspace(),
        whiteboard: {
          version: 1,
          objects: [],
          notes:
            "A fictional consistency constraint and its recovery boundary are described without customer or employer data.",
        },
      },
      "LEGACY",
    );
    const response = deferred<Interview>();
    request.mockReturnValueOnce(response.promise);
    render(view(interview));
    const automatic = screen.getByRole("checkbox", {
      name: "Let the interviewer probe during a pause in my answer",
    });
    expect(automatic).not.toBeChecked();
    await advance(180000);
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(automatic);
    expect(automatic).toBeChecked();
    await advance(89000);
    expect(request).not.toHaveBeenCalled();
    await advance(1000);
    expect(request).toHaveBeenCalledOnce();
    await complete(response, interview);
  });
});
