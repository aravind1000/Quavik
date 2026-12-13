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
import { api, ApiError } from "./api";
import { SessionContext } from "./ui";
import {
  InterviewWorkspace,
  validStudioWorkspace,
  type StudioWorkspace,
} from "./interview-workspace";
import {
  InterviewConversation,
  type Clarification,
} from "./interview-conversation";
import type { Interview } from "./legacy-interview";
import type { WhiteboardValue } from "./interview-whiteboard-model";

vi.mock("./api", async () => ({
  ...(await vi.importActual("./api")),
  api: vi.fn(),
}));
// Transport-only fixtures: the real drawing/editor engines have independent tests.
vi.mock("./interview-whiteboard", () => ({
  InterviewWhiteboard: ({
    value,
    onChange,
    disabled,
  }: {
    value: WhiteboardValue;
    onChange: (value: WhiteboardValue) => void;
    disabled?: boolean;
  }) => (
    <textarea
      aria-label="Transport whiteboard notes"
      value={value.notes}
      disabled={disabled}
      onChange={(event) => onChange({ ...value, notes: event.target.value })}
    />
  ),
}));
vi.mock("./code-workbench", () => ({
  CodeWorkbench: ({
    value,
    onChange,
    ariaLabel,
    readOnly,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
    readOnly?: boolean;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const user = {
  id: "enhancement-owner",
  email: "owner@example.test",
  displayName: "Owner",
  role: "LEARNER",
  timezone: "UTC",
} as const;
const question = {
  id: "question-zero",
  position: 0,
  prompt: "Explain the shared booking invariant.",
  topic: "Concurrency",
  rubric: ["State the database invariant"],
  origin: "AUTHORED",
};
function workspace(version = 0, notes = ""): StudioWorkspace {
  return {
    version,
    whiteboard: { version: 1, notes, objects: [] },
    files: [],
    updatedAt: "2026-11-14T00:00:00Z",
  };
}
function interview(patch: Partial<Interview> = {}): Interview {
  return {
    id: "private-enhanced-interview",
    title: "Transport-only interview",
    mode: "GUIDED",
    track: "JAVA",
    status: "ACTIVE",
    maxTurns: 8,
    turnCount: 0,
    aiConsent: false,
    cameraTelemetryConsent: false,
    draft: { answer: "", code: "" },
    currentQuestion: question,
    turns: [],
    clarifications: [],
    workspace: workspace(),
    updatedAt: "2026-11-14T00:00:00Z",
    ...patch,
  };
}
type Request = {
  clientRequestId: string;
  expectedQuestionId: string;
  expectedQuestionPosition: number;
  kind: "NUDGE" | "CLARIFY";
  message: string;
  answer: string;
  code: string;
};
function event(
  request: Partial<Request> = {},
  patch: Partial<Clarification> = {},
): Clarification {
  return {
    id: crypto.randomUUID(),
    position: 0,
    questionPosition: 0,
    questionId: question.id,
    clientRequestId: request.clientRequestId ?? crypto.randomUUID(),
    kind: request.kind ?? "CLARIFY",
    status: "REVIEWED",
    provenance: "GUIDED",
    response: {
      message: "Guided transport fixture.",
      question: "Which invariant would you test?",
      focusPoints: ["Shared state"],
      label: "Guided rubric prompt; no automated assessment",
    },
    workspaceVersion: 0,
    createdAt: "2026-11-14T00:00:00Z",
    ...patch,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}
function room(initial = workspace()) {
  const onSaved = vi.fn(),
    onDirty = vi.fn();
  function Harness() {
    const [server, setServer] = useState(initial);
    return (
      <MemoryRouter>
        <SessionContext.Provider value={{ user }}>
          <InterviewWorkspace
            sessionId="private-workspace"
            initial={server}
            view="whiteboard"
            visible
            readOnly={false}
            onView={vi.fn()}
            onDirtyChange={onDirty}
            onSaved={(value) => {
              onSaved(value);
              setServer(value);
            }}
          />
        </SessionContext.Provider>
      </MemoryRouter>
    );
  }
  render(<Harness />);
  return { onSaved, onDirty };
}
function conversation(
  initial = interview(),
  initialAnswer = "Current unsaved reasoning",
  initialCode = "// current private code",
) {
  const onSpeak = vi.fn(),
    onUpdate = vi.fn(),
    onBusy = vi.fn();
  let push!: (value: Interview) => void;
  let drafts!: (value: { answer: string; code: string }) => void;
  function Harness() {
    const [current, setCurrent] = useState(initial);
    const [draft, setDraft] = useState({
      answer: initialAnswer,
      code: initialCode,
    });
    push = setCurrent;
    drafts = setDraft;
    return (
      <MemoryRouter>
        <SessionContext.Provider value={{ user }}>
          <InterviewConversation
            interview={current}
            answer={draft.answer}
            code={draft.code}
            disabled={false}
            speaking={false}
            workspaceDirty={false}
            onBusy={onBusy}
            onSpeak={onSpeak}
            onUpdate={(value) => {
              onUpdate(value);
              setCurrent(value);
            }}
          />
        </SessionContext.Provider>
      </MemoryRouter>
    );
  }
  render(<Harness />);
  return {
    onSpeak,
    onUpdate,
    onBusy,
    push: (value: Interview) => act(() => push(value)),
    drafts: (answer: string, code: string) =>
      act(() => drafts({ answer, code })),
  };
}
beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("private interview workspace transport", () => {
  it("submits one captured snapshot while retaining newer edits for the next CAS save", async () => {
    const saved = deferred<StudioWorkspace>();
    vi.mocked(api).mockReturnValueOnce(saved.promise);
    const view = room();
    const notes = screen.getByLabelText("Transport whiteboard notes");
    fireEvent.change(notes, {
      target: { value: "Snapshot sent to the server" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save workspace" }));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api).mock.calls[0]).toEqual([
      "/interviews/sessions/private-workspace/workspace",
      "PUT",
      {
        expectedVersion: 0,
        whiteboard: {
          version: 1,
          notes: "Snapshot sent to the server",
          objects: [],
        },
        files: [],
      },
    ]);
    fireEvent.change(notes, {
      target: { value: "Newer edits while the save is pending" },
    });
    await act(async () =>
      saved.resolve(workspace(1, "Snapshot sent to the server")),
    );
    expect(notes).toHaveValue("Newer edits while the save is pending");
    expect(view.onSaved).toHaveBeenCalledWith(
      workspace(1, "Snapshot sent to the server"),
    );
    expect(view.onDirty).toHaveBeenLastCalledWith(true);
    vi.mocked(api).mockResolvedValueOnce(
      workspace(2, "Newer edits while the save is pending"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save workspace" }));
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api).mock.calls[1][2]).toMatchObject({
      expectedVersion: 1,
      whiteboard: { notes: "Newer edits while the save is pending" },
    });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save workspace" }),
      ).toBeDisabled(),
    );
  });

  it("retains a conflicting diagram until an explicitly confirmed server reload", async () => {
    vi.mocked(api).mockRejectedValueOnce(
      new ApiError("Workspace changed", 409),
    );
    room();
    const notes = screen.getByLabelText("Transport whiteboard notes");
    fireEvent.change(notes, { target: { value: "Keep this local design" } });
    fireEvent.click(screen.getByRole("button", { name: "Save workspace" }));
    const reload = await screen.findByRole("button", {
      name: "Reload saved workspace",
    });
    expect(notes).toHaveValue("Keep this local design");
    expect(
      screen.getByRole("button", { name: "Save workspace" }),
    ).toBeDisabled();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(reload);
    expect(api).toHaveBeenCalledTimes(1);
    expect(notes).toHaveValue("Keep this local design");
    confirm.mockReturnValue(true);
    vi.mocked(api).mockResolvedValueOnce(
      workspace(3, "Canonical server design"),
    );
    fireEvent.click(reload);
    await waitFor(() => expect(notes).toHaveValue("Canonical server design"));
    expect(vi.mocked(api).mock.calls[1]).toEqual([
      "/interviews/sessions/private-workspace/workspace",
    ]);
  });

  it("freezes editing after reload confirmation until the delayed canonical response arrives", async () => {
    const canonical = deferred<StudioWorkspace>();
    vi.mocked(api)
      .mockRejectedValueOnce(new ApiError("Workspace changed", 409))
      .mockReturnValueOnce(canonical.promise);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    room();
    const notes = screen.getByLabelText("Transport whiteboard notes");
    fireEvent.change(notes, {
      target: { value: "Confirmed local draft to replace" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save workspace" }));
    const reload = await screen.findByRole("button", {
      name: "Reload saved workspace",
    });
    expect(notes).toBeEnabled();
    fireEvent.click(reload);
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(notes).toBeDisabled();
    expect(reload).toBeDisabled();
    // A late input event must not write a new local draft while reload owns the snapshot.
    fireEvent.change(notes, {
      target: { value: "This edit must not be accepted" },
    });
    const local = JSON.parse(
      sessionStorage.getItem(
        "workspace-draft:enhancement-owner:interview:private-workspace:workspace-v1",
      )!,
    );
    expect(local.value.whiteboard.notes).toBe(
      "Confirmed local draft to replace",
    );
    await act(async () =>
      canonical.resolve(workspace(2, "Canonical saved notes")),
    );
    expect(notes).toBeEnabled();
    expect(notes).toHaveValue("Canonical saved notes");
    fireEvent.change(notes, {
      target: { value: "New work after reload completed" },
    });
    expect(notes).toHaveValue("New work after reload completed");
    expect(
      screen.getByRole("button", { name: "Save workspace" }),
    ).toBeEnabled();
  });

  it("matches backend relative-path and case-insensitive uniqueness rules", () => {
    const file = {
      id: "file",
      path: "src/Service.java",
      language: "JAVA",
      content: "",
    };
    expect(validStudioWorkspace({ ...workspace(), files: [file] })).toBe(true);
    for (const path of [
      "src/foo.bar/Service.java",
      "Main.test.java",
      ".hidden",
      "../Service.java",
      "/Service.java",
      "src\\Service.java",
      "https://host/Service.java",
    ])
      expect(
        validStudioWorkspace({ ...workspace(), files: [{ ...file, path }] }),
        path,
      ).toBe(false);
    expect(
      validStudioWorkspace({
        ...workspace(),
        files: [file, { ...file, id: "different", path: "SRC/service.java" }],
      }),
    ).toBe(false);
    expect(
      validStudioWorkspace({
        ...workspace(),
        files: [{ ...file, content: "x".repeat(12001) }],
      }),
    ).toBe(false);
  });
});

describe("interviewer clarification integrity", () => {
  it("retains earlier saved messages when failed attempts take the history beyond sixteen events", () => {
    const events = Array.from({ length: 17 }, (_, index) => {
      const reviewed = index % 2 === 0,
        position = Math.floor(index / 3);
      return event(
        {},
        {
          id: `retained-${index}`,
          position,
          questionPosition: position,
          questionId: `question-${position}`,
          status: reviewed ? "REVIEWED" : "PROVIDER_ERROR",
          provenance: reviewed ? "GUIDED" : "AI_ADVISORY",
          response: reviewed
            ? {
                message: `Saved clarification ${index + 1}`,
                question: "Which invariant would you test?",
                focusPoints: ["Shared state"],
                label: "Guided rubric prompt",
              }
            : null,
        },
      );
    });
    conversation(
      interview({
        turnCount: 5,
        currentQuestion: { ...question, id: "question-5", position: 5 },
        clarifications: events,
      }),
    );
    expect(screen.getByText("Saved clarification 1")).toBeVisible();
    expect(screen.getByText("Saved clarification 17")).toBeVisible();
    expect(
      document.querySelectorAll(".studio-probe-history > li"),
    ).toHaveLength(17);
    expect(api).not.toHaveBeenCalled();
  });
  it.each([400, 409, 429])(
    "unlocks a confirmed rejected %i request while retaining the learner's question",
    async (status) => {
      vi.mocked(api)
        .mockRejectedValueOnce(new ApiError("Request was rejected", status))
        .mockResolvedValueOnce(interview());
      conversation();
      const field = screen.getByLabelText("Ask the interviewer");
      fireEvent.change(field, {
        target: {
          value: "Should the database invariant span service instances?",
        },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Ask clarification" }),
      );
      await screen.findByText("Request was rejected");
      await waitFor(() => expect(field).toBeEnabled());
      expect(field).toHaveValue(
        "Should the database invariant span service instances?",
      );
      expect(
        screen.queryByRole("button", { name: "Retry the same request" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Ask clarification" }),
      ).toBeEnabled();
      expect(api).toHaveBeenCalledTimes(2);
    },
  );

  it("preserves ambiguous network requests and retries the exact UUID and original draft only explicitly", async () => {
    vi.mocked(api)
      .mockRejectedValueOnce(new ApiError("Lost response", 0))
      .mockRejectedValueOnce(new ApiError("Offline", 0));
    const view = conversation();
    const field = screen.getByLabelText("Ask the interviewer");
    fireEvent.change(field, {
      target: { value: "What failure should I reason about first?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask clarification" }));
    await screen.findByRole("button", { name: "Check interviewer reply" });
    await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    expect(field).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ask clarification" }),
    ).toBeDisabled();
    const original = structuredClone(
      vi.mocked(api).mock.calls[0][2],
    ) as Request;
    expect(original.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
    view.drafts(
      "A newer answer must not replace an uncertain request",
      "// newer code",
    );
    vi.mocked(api).mockResolvedValueOnce(interview());
    fireEvent.click(
      screen.getByRole("button", { name: "Check interviewer reply" }),
    );
    const retry = await screen.findByRole("button", {
      name: "Retry the same request",
    });
    await waitFor(() => expect(retry).toBeEnabled());
    vi.mocked(api).mockResolvedValueOnce(
      interview({ clarifications: [event(original)] }),
    );
    fireEvent.click(retry);
    await waitFor(() => expect(api).toHaveBeenCalledTimes(4));
    expect(vi.mocked(api).mock.calls[3]).toEqual([
      "/interviews/sessions/private-enhanced-interview/clarifications",
      "POST",
      original,
    ]);
    await waitFor(() => expect(field).toBeEnabled());
    expect(view.onSpeak).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(api).mock.calls.filter((call) => call[1] === "POST"),
    ).toHaveLength(2);
  });

  it("uses the exact current question and unsaved answer/code context without camera or fabricated grading", async () => {
    vi.mocked(api).mockImplementation(async (_path, _method, body) =>
      interview({ clarifications: [event(body as Request)] }),
    );
    const view = conversation(
      interview({ currentQuestion: { ...question, origin: "AI_ADVISORY" } }),
    );
    expect(screen.getByText("Guided rubric prompts")).toBeVisible();
    expect(screen.queryByText("Authored prompts")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
      target: { value: "Should I assume two service instances?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask clarification" }));
    await screen.findByText("Which invariant would you test?");
    const request = vi.mocked(api).mock.calls[0][2] as Request;
    expect(Object.keys(request).sort()).toEqual(
      [
        "clientRequestId",
        "expectedQuestionId",
        "expectedQuestionPosition",
        "kind",
        "message",
        "answer",
        "code",
      ].sort(),
    );
    expect(request).toMatchObject({
      expectedQuestionId: question.id,
      expectedQuestionPosition: 0,
      answer: "Current unsaved reasoning",
      code: "// current private code",
      kind: "CLARIFY",
    });
    expect(view.onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ turnCount: 0, currentQuestion: question }),
    );
    expect(
      screen.getByText(/Guided probes use the frozen question rubric/),
    ).toBeVisible();
    expect(screen.getByText(/Guided · reviewed/)).toBeVisible();
    expect(screen.getByLabelText("Ask the interviewer")).toHaveValue("");
  });

  it.each(["question", "session"])(
    "disables new manual and automatic requests at the %s limit",
    (limit) => {
      vi.useFakeTimers();
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      const count = limit === "question" ? 3 : 16;
      const events = Array.from({ length: count }, (_, index) =>
        event(
          {},
          {
            questionId: limit === "question" ? question.id : "earlier-question",
            questionPosition: limit === "question" ? 0 : 1,
            position: limit === "question" ? 0 : 1,
            id: "event-" + index,
          },
        ),
      );
      conversation(interview({ clarifications: events }), "x".repeat(100));
      fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
        target: { value: "Another question" },
      });
      expect(
        screen.getByRole("button", { name: "Ask clarification" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Ask a probing question" }),
      ).toBeDisabled();
      const automatic = screen.getByRole("checkbox", {
        name: /Let the interviewer probe/,
      });
      fireEvent.click(automatic);
      expect(automatic).toBeChecked();
      act(() => vi.advanceTimersByTime(96000));
      expect(api).not.toHaveBeenCalled();
    },
  );

  it("does not send another request when a server-pending clarification is recovered without local tab state", () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    conversation(
      interview({
        clarifications: [event({}, { status: "PENDING", response: null })],
      }),
      "x".repeat(100),
    );
    fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
      target: { value: "Do not overlap an existing request" },
    });
    expect(
      screen.getByRole("button", { name: "Ask clarification" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ask a probing question" }),
    ).toBeDisabled();
    const automatic = screen.getByRole("checkbox", {
      name: /Let the interviewer probe/,
    });
    fireEvent.click(automatic);
    expect(automatic).toBeChecked();
    act(() => vi.advanceTimersByTime(96000));
    expect(api).not.toHaveBeenCalled();
  });

  it("keeps genuine provider failure separate and uses an explicit guided fallback without resending text", async () => {
    let sent!: Request;
    vi.mocked(api)
      .mockImplementationOnce(async (_path, _method, body) => {
        sent = body as Request;
        throw new ApiError("AI unavailable; request saved", 503);
      })
      .mockImplementationOnce(async () =>
        interview({
          mode: "AI",
          aiConsent: true,
          clarifications: [
            event(sent, {
              id: "failed-probe",
              status: "PROVIDER_ERROR",
              provenance: "AI_ADVISORY",
              response: null,
              failureCode: "UNAVAILABLE",
            }),
          ],
        }),
      );
    conversation(interview({ mode: "AI", aiConsent: true }));
    fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
      target: { value: "Help clarify the consistency requirement" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask clarification" }));
    const recovery = await screen.findByRole("button", {
      name: "Continue with guided prompts",
    });
    expect(
      screen.getByText(
        "No AI reply was completed. Your answer and workspace are preserved.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("Which invariant would you test?"),
    ).not.toBeInTheDocument();
    vi.mocked(api).mockResolvedValueOnce(
      interview({ clarifications: [event(sent, { id: "failed-probe" })] }),
    );
    fireEvent.click(recovery);
    await screen.findByText("Which invariant would you test?");
    expect(vi.mocked(api).mock.calls[2]).toEqual([
      "/interviews/sessions/private-enhanced-interview/clarifications/failed-probe/guided",
      "POST",
    ]);
    expect(
      vi
        .mocked(api)
        .mock.calls.filter(
          (call) => call[0].endsWith("/clarifications") && call[1] === "POST",
        ),
    ).toHaveLength(1);
  });
  it("uses the saved503 clarification immediately when recovery GET is unavailable and explains provider quota without inventing a reply", async () => {
    vi.mocked(api).mockImplementation(async (_path, _method, body) => {
      const sent = body as Request;
      const saved = interview({
        mode: "AI",
        aiConsent: true,
        clarifications: [
          event(sent, {
            id: "saved-quota-failure",
            status: "PROVIDER_ERROR",
            provenance: "AI_ADVISORY",
            response: null,
            failureCode: "PROVIDER_QUOTA",
          }),
        ],
      });
      throw new ApiError(
        "The AI reply could not be completed. Request saved.",
        503,
        saved,
      );
    });
    const view = conversation(interview({ mode: "AI", aiConsent: true }));
    fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
      target: { value: "Can I assume a shared database?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask clarification" }));
    expect(
      await screen.findByText(
        /The owner must check Gemini API billing and usage limits/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/Repeating this question will not fix it/),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Continue with guided prompts" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Retry the same request" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Ask the interviewer")).toHaveValue(
      "Can I assume a shared database?",
    );
    expect(view.onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "private-enhanced-interview",
        clarifications: expect.arrayContaining([
          expect.objectContaining({ id: "saved-quota-failure" }),
        ]),
      }),
    );
    expect(view.onSpeak).not.toHaveBeenCalled();
    expect(api).toHaveBeenCalledTimes(1);
  });
  it.each(["different-session", "different-request", "malformed-history"])(
    "rejects %s error details and falls back to a safe server read",
    async (kind) => {
      vi.mocked(api)
        .mockImplementationOnce(async (_path, _method, body) => {
          const sent = body as Request;
          const candidate: unknown = interview({
            mode: "AI",
            aiConsent: true,
            clarifications: [
              event(sent, {
                status: "PROVIDER_ERROR",
                provenance: "AI_ADVISORY",
                response: null,
                failureCode: "PROVIDER_QUOTA",
              }),
            ],
          });
          if (kind === "different-session")
            (candidate as Interview).id = "another-private-session";
          if (kind === "different-request")
            (candidate as Interview).clarifications![0].clientRequestId =
              "not-the-sent-request";
          if (kind === "malformed-history")
            (candidate as { clarifications: unknown }).clarifications = [
              { clientRequestId: sent.clientRequestId },
            ];
          throw new ApiError("Saved status must be checked.", 503, candidate);
        })
        .mockResolvedValueOnce(interview({ mode: "AI", aiConsent: true }));
      const view = conversation(interview({ mode: "AI", aiConsent: true }));
      fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
        target: { value: "Which invariant is in scope?" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Ask clarification" }),
      );
      await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
      expect(vi.mocked(api).mock.calls[1]).toEqual([
        "/interviews/sessions/private-enhanced-interview",
      ]);
      expect(view.onUpdate).not.toHaveBeenCalledWith(
        expect.objectContaining({ id: "another-private-session" }),
      );
      expect(
        screen.queryByText(/Gemini API billing and usage limits/),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Retry the same request" }),
      ).toBeEnabled();
    },
  );
  it("does not expose guided actions for historical questions or paused sessions, and never prints unknown provider detail", () => {
    const failed = event(
      {},
      {
        status: "PROVIDER_ERROR",
        provenance: "AI_ADVISORY",
        response: null,
        failureCode: "PRIVATE_UNTRUSTED_PROVIDER_DETAIL",
      },
    );
    const view = conversation(
      interview({
        mode: "AI",
        aiConsent: true,
        clarifications: [
          failed,
          event(
            {},
            {
              ...failed,
              id: "old-failure",
              questionId: "old-question",
              questionPosition: 1,
              position: 1,
              failureCode: "constructor",
            },
          ),
        ],
      }),
    );
    expect(
      screen.getAllByRole("button", { name: "Continue with guided prompts" }),
    ).toHaveLength(1);
    expect(
      screen.queryByText("PRIVATE_UNTRUSTED_PROVIDER_DETAIL"),
    ).not.toBeInTheDocument();
    view.push(
      interview({ mode: "AI", status: "PAUSED", clarifications: [failed] }),
    );
    expect(
      screen.queryByRole("button", { name: "Continue with guided prompts" }),
    ).not.toBeInTheDocument();
  });
  it("releases reply slots after failures while enforcing the separate saved-attempt limit", () => {
    const failures = Array.from({ length: 3 }, (_, index) =>
      event(
        {},
        {
          id: "failure-" + index,
          status: "PROVIDER_ERROR",
          provenance: "AI_ADVISORY",
          response: null,
          failureCode: "UNAVAILABLE",
        },
      ),
    );
    const view = conversation(
      interview({ mode: "AI", aiConsent: true, clarifications: failures }),
    );
    fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
      target: { value: "A new question after the provider is fixed" },
    });
    expect(
      screen.getByRole("button", { name: "Ask clarification" }),
    ).toBeEnabled();
    expect(
      screen.queryByText(/has used its 3 reply slots/),
    ).not.toBeInTheDocument();
    view.push(
      interview({
        mode: "AI",
        aiConsent: true,
        clarifications: [
          ...failures,
          ...failures.map((item, index) => ({
            ...item,
            id: "extra-failure-" + index,
          })),
        ],
      }),
    );
    expect(
      screen.getByRole("button", { name: "Ask clarification" }),
    ).toBeDisabled();
    expect(screen.getByText(/question request-attempt limit/)).toBeVisible();
  });
  it.each(["PROVIDER_QUOTA", "UNAVAILABLE"])(
    "uses authoritative usage metadata and a failed-request cooldown without automatic retries for %s",
    (failureCode) => {
      vi.useFakeTimers();
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      const saved = Object.assign(
        interview({
          format: "SIMULATION",
          mode: "AI",
          aiConsent: true,
          clarifications: [
            event(
              {},
              {
                status: "PROVIDER_ERROR",
                provenance: "AI_ADVISORY",
                response: null,
                failureCode,
              },
            ),
          ],
        }),
        {
          clarificationUsage: {
            replyQuestionLimit: 3,
            replySessionLimit: 16,
            attemptQuestionLimit: 6,
            attemptSessionLimit: 32,
            replyQuestionCount: 0,
            replySessionCount: 0,
            attemptQuestionCount: 1,
            attemptSessionCount: 1,
            cooldownSeconds: 10,
            cooldownUntil: new Date(Date.now() + 10000).toISOString(),
          },
        },
      );
      const view = conversation(saved, "x".repeat(100));
      fireEvent.change(screen.getByLabelText("Ask the interviewer"), {
        target: { value: "Preserved question" },
      });
      expect(
        screen.getByRole("checkbox", { name: /Let the interviewer probe/ }),
      ).not.toBeChecked();
      expect(
        screen.getByRole("button", { name: "Ask clarification" }),
      ).toBeDisabled();
      expect(
        screen.getByText(/no retry will be sent automatically/),
      ).toBeVisible();
      act(() => vi.advanceTimersByTime(96000));
      expect(api).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Ask clarification" }),
      ).toBeEnabled();
      view.push(
        Object.assign({}, saved, {
          clarificationUsage: {
            ...saved.clarificationUsage,
            attemptSessionCount: 32,
            cooldownUntil: null,
          },
        }),
      );
      expect(
        screen.getByRole("button", { name: "Ask clarification" }),
      ).toBeDisabled();
      expect(screen.getByText(/session request-attempt limit/)).toBeVisible();
    },
  );
});
