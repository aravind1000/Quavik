import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionContext } from "./ui";
import { api, ApiError } from "./api";
import { SessionRoom, LocalQuestionVoice } from "./legacy-interview";

vi.mock("./api", async () => ({
  ...(await vi.importActual("./api")),
  api: vi.fn(),
}));
vi.mock("./interview-camera", () => ({
  InterviewCamera: () => <div>Camera lifecycle tested separately</div>,
}));
const user = {
  id: "interview-owner",
  email: "owner@example.test",
  displayName: "Owner",
  role: "LEARNER",
  timezone: "UTC",
} as const;
const question = {
  id: "question-zero",
  position: 0,
  prompt: "Explain the transaction boundary.",
  topic: "Transactions",
  rubric: ["Discuss rollback"],
  origin: "AUTHORED",
};
function initial() {
  return {
    id: "private-interview",
    title: "Transport test",
    mode: "AI",
    track: "BACKEND",
    status: "ACTIVE",
    turnCount: 0,
    maxTurns: 2,
    aiConsent: true,
    cameraTelemetryConsent: false,
    draft: { answer: "", code: "" },
    currentQuestion: question,
    turns: [],
    updatedAt: new Date().toISOString(),
  } as any;
}
function recorded(body: any, status: string) {
  return {
    id: "turn-one",
    clientRequestId: body.clientRequestId,
    status,
    provenance: "AI_ADVISORY",
    question,
    answer: body.answer,
    code: body.code,
    createdAt: new Date().toISOString(),
    feedback:
      status === "REVIEWED"
        ? {
            label: "AI suggestions: advisory, not test results",
            summary: "Transport fixture, not a live assessment.",
            strengths: [],
            improvements: [],
            nextSteps: [],
          }
        : null,
  };
}
function advance(body: any) {
  return {
    ...initial(),
    turnCount: 1,
    currentQuestion: {
      ...question,
      id: "question-one",
      position: 1,
      prompt: "Now discuss an outbox.",
    },
    turns: [recorded(body, "REVIEWED")],
  };
}
function room() {
  let setServer!: (value: any) => void;
  function Harness() {
    const [session, setSession] = useState(initial());
    setServer = setSession;
    return (
      <MemoryRouter>
        <SessionContext.Provider value={{ user }}>
          <SessionRoom
            interview={session}
            onUpdate={setSession}
            onDeleted={vi.fn()}
          />
        </SessionContext.Provider>
      </MemoryRouter>
    );
  }
  render(<Harness />);
  return { push: (value: any) => act(() => setServer(value)) };
}
beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("question-bound interview submission integrity", () => {
  it("keeps a queued answer immutable and opens an empty draft only after confirmed question advancement", async () => {
    let submitted: any;
    vi.mocked(api).mockImplementation(async (_path, _method, body) => {
      submitted = body;
      return {
        ...initial(),
        draft: { answer: submitted.answer, code: submitted.code },
        turns: [recorded(submitted, "PENDING")],
      };
    });
    const view = room();
    fireEvent.change(screen.getByLabelText("Talk through your reasoning"), {
      target: { value: "The original answer stays with this question." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Get AI feedback" }));
    await screen.findByText("Feedback is being prepared");
    expect(submitted).toMatchObject({
      expectedQuestionId: question.id,
      expectedQuestionPosition: 0,
    });
    expect(screen.getByLabelText("Talk through your reasoning")).toBeDisabled();
    expect(screen.getByLabelText("Talk through your reasoning")).toHaveValue(
      "The original answer stays with this question.",
    );
    view.push(advance(submitted));
    await waitFor(() =>
      expect(
        screen.getByLabelText("Talk through your reasoning"),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Talk through your reasoning")).toHaveValue(
      "",
    );
    expect(screen.getByText("Now discuss an outbox.")).toBeVisible();
    expect(vi.mocked(api).mock.calls).toHaveLength(1);
  });
  it("recovers a committed answer after a lost network response without a second POST", async () => {
    vi.mocked(api)
      .mockRejectedValueOnce(new ApiError("Lost response", 0))
      .mockRejectedValueOnce(new ApiError("Still offline", 0));
    room();
    fireEvent.change(screen.getByLabelText("Talk through your reasoning"), {
      target: { value: "Preserve this uncertain submission." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Get AI feedback" }));
    await waitFor(() => expect(vi.mocked(api).mock.calls).toHaveLength(2));
    expect(screen.getByLabelText("Talk through your reasoning")).toBeDisabled();
    const submitted = vi.mocked(api).mock.calls[0][2];
    vi.mocked(api).mockResolvedValueOnce(advance(submitted));
    fireEvent.click(
      screen.getByRole("button", { name: "Check submission status" }),
    );
    await waitFor(() =>
      expect(
        screen.getByLabelText("Talk through your reasoning"),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Talk through your reasoning")).toHaveValue(
      "",
    );
    expect(
      vi.mocked(api).mock.calls.filter((call) => call[1] === "POST"),
    ).toHaveLength(1);
  });
});

describe("local question narration lifecycle", () => {
  it("stops narration on pause, background, dictation, and unmount; starts only local voices", () => {
    const cancel = vi.fn(),
      speak = vi.fn(),
      stopDictation = vi.fn();
    vi.stubGlobal("speechSynthesis", {
      cancel,
      speak,
      getVoices: () => [{ localService: true, lang: "en-US" }],
    });
    vi.stubGlobal(
      "SpeechSynthesisUtterance",
      class {
        constructor(public text: string) {}
      },
    );
    window.addEventListener("quavik:stop-dictation", stopDictation);
    const view = render(<LocalQuestionVoice enabled text="A local question" />);
    fireEvent.click(
      screen.getByRole("button", { name: "Read question aloud" }),
    );
    expect(speak).toHaveBeenCalledTimes(1);
    expect(stopDictation).toHaveBeenCalledTimes(1);
    act(() =>
      window.dispatchEvent(new CustomEvent("quavik:dictation-started")),
    );
    expect(
      screen.getByRole("button", { name: "Read question aloud" }),
    ).toBeEnabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Read question aloud" }),
    );
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    expect(
      screen.getByRole("button", { name: "Read question aloud" }),
    ).toBeEnabled();
    view.rerender(
      <LocalQuestionVoice enabled={false} text="A local question" />,
    );
    expect(
      screen.getByRole("button", { name: "Read question aloud" }),
    ).toBeDisabled();
    expect(cancel.mock.calls.length).toBeGreaterThan(3);
    view.unmount();
    window.removeEventListener("quavik:stop-dictation", stopDictation);
  });
});
