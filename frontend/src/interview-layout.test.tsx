import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router-dom";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { SessionRoom, type Interview } from "./legacy-interview";
import type { StudioWorkspace } from "./interview-workspace";
import type { WhiteboardValue } from "./interview-whiteboard-model";
import { SessionContext } from "./ui";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const cameraLifecycle = vi.hoisted(() => ({
  mount: vi.fn(),
  unmount: vi.fn(),
}));
// Only device/editor engines are replaced. Session layout and private draft state are real.
vi.mock("./interview-camera", () => ({
  InterviewCamera: function CameraBoundary() {
    const [preference, setPreference] = useState("Initial local preference");
    useEffect(() => {
      cameraLifecycle.mount();
      return () => cameraLifecycle.unmount();
    }, []);
    return (
      <label>
        Camera layout preference
        <input
          value={preference}
          onChange={(event) => setPreference(event.target.value)}
        />
      </label>
    );
  },
}));
vi.mock("./interviewer-avatar", () => ({
  InterviewerAvatar: ({ compact }: { compact?: boolean }) => (
    <section
      aria-label="Call tile engine boundary"
      data-compact={compact ? "true" : "false"}
    >
      Original call tile tested separately
    </section>
  ),
}));
vi.mock("./interview-dictation", () => ({
  LocalDictation: () => <span>Dictation engine tested separately</span>,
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
      aria-label="Whiteboard layout notes"
      value={value.notes}
      disabled={disabled}
      onChange={(event) => onChange({ ...value, notes: event.target.value })}
    />
  ),
}));

const user = {
  id: "layout-owner",
  displayName: "Practice learner",
  email: "practice@example.test",
  role: "LEARNER",
  timezone: "UTC",
} as const;
const question = {
  id: "layout-question",
  position: 0,
  prompt: "Explain a fictional transaction boundary.",
  topic: "Transactions",
  rubric: ["State a concrete invariant."],
  origin: "AUTHORED",
};
function workspace(): StudioWorkspace {
  return {
    version: 1,
    whiteboard: { version: 1, notes: "Saved fictional design", objects: [] },
    files: [
      {
        id: "source-one",
        path: "Main.java",
        language: "JAVA",
        content: "class Main {}",
      },
    ],
  };
}
function fixture(): Interview {
  return {
    id: "layout-practice-only",
    title: "Layout practice",
    mode: "GUIDED",
    track: "BACKEND",
    status: "ACTIVE",
    turnCount: 0,
    maxTurns: 6,
    updatedAt: "2026-11-14T10:00:00Z",
    aiConsent: false,
    cameraTelemetryConsent: false,
    currentQuestion: question,
    turns: [],
    draft: { answer: "", code: "" },
    workspace: workspace(),
    clarifications: [],
  };
}
function room(initial = fixture()) {
  function Harness() {
    const [interview, setInterview] = useState(initial);
    return (
      <MemoryRouter>
        <SessionContext.Provider value={{ user }}>
          <SessionRoom
            interview={interview}
            onUpdate={setInterview}
            onDeleted={vi.fn()}
            onWorkspaceSaved={(saved) =>
              setInterview((current) => ({ ...current, workspace: saved }))
            }
          />
        </SessionContext.Provider>
      </MemoryRouter>
    );
  }
  return render(<Harness />);
}
function summary(label: string) {
  return screen
    .getByText(label, { selector: "summary, summary > span" })
    .closest("summary")!;
}
function tab(name: string) {
  return within(
    screen.getByRole("tablist", { name: "Answer workspace" }),
  ).getByRole("tab", { name });
}
beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset();
  cameraLifecycle.mount.mockClear();
  cameraLifecycle.unmount.mockClear();
});
afterEach(cleanup);

describe("compact interview room layout", () => {
  it("uses one linked tabpanel and roving keyboard focus through all real workspace modes", async () => {
    room();
    const tabs = within(
      screen.getByRole("tablist", { name: "Answer workspace" }),
    ).getAllByRole("tab");
    const panel = screen.getByRole("tabpanel", { name: "Your explanation" });
    expect(tabs).toHaveLength(4);
    expect(
      new Set(tabs.map((item) => item.getAttribute("aria-controls"))),
    ).toEqual(new Set([panel.id]));
    expect(tabs.map((item) => item.tabIndex)).toEqual([0, -1, -1, -1]);
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(tab("Java scratchpad")).toHaveFocus();
    expect(tab("Java scratchpad")).toHaveAttribute("aria-selected", "true");
    expect(panel).toHaveAttribute("aria-labelledby", tab("Java scratchpad").id);
    expect(
      await screen.findByRole("textbox", { name: "Interview Java scratchpad" }),
    ).toBeVisible();
    fireEvent.keyDown(tab("Java scratchpad"), { key: "ArrowRight" });
    expect(tab("Whiteboard")).toHaveFocus();
    expect(
      screen.getByRole("textbox", { name: "Whiteboard layout notes" }),
    ).toBeVisible();
    fireEvent.keyDown(tab("Whiteboard"), { key: "End" });
    expect(tab("Codebase")).toHaveFocus();
    expect(
      await screen.findByRole("textbox", {
        name: "Interview source Main.java",
      }),
    ).toBeVisible();
    fireEvent.keyDown(tab("Codebase"), { key: "Home" });
    expect(tab("Your explanation")).toHaveFocus();
    fireEvent.keyDown(tab("Your explanation"), { key: "ArrowLeft" });
    expect(tab("Codebase")).toHaveFocus();
    expect(tabs.filter((item) => item.tabIndex === 0)).toEqual([
      tab("Codebase"),
    ]);
    expect(panel).toHaveAttribute("aria-labelledby", tab("Codebase").id);
    expect(api).not.toHaveBeenCalled();
  });

  it("preserves explanation, scratch source, diagram notes, and file drafts across mode switches", async () => {
    room();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Talk through your reasoning" }),
      {
        target: {
          value: "My fictional invariant explanation is still a draft.",
        },
      },
    );
    fireEvent.click(tab("Java scratchpad"));
    fireEvent.change(
      await screen.findByRole("textbox", { name: "Interview Java scratchpad" }),
      { target: { value: "class DraftScratch {}" } },
    );
    fireEvent.click(tab("Whiteboard"));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Whiteboard layout notes" }),
      { target: { value: "Private diagram draft retained between views." } },
    );
    fireEvent.click(tab("Codebase"));
    fireEvent.change(
      await screen.findByRole("textbox", {
        name: "Interview source Main.java",
      }),
      { target: { value: "class Main { /* unsaved private source */ }" } },
    );
    fireEvent.click(tab("Your explanation"));
    expect(
      screen.getByRole("textbox", { name: "Talk through your reasoning" }),
    ).toHaveValue("My fictional invariant explanation is still a draft.");
    fireEvent.click(tab("Java scratchpad"));
    expect(
      await screen.findByRole("textbox", { name: "Interview Java scratchpad" }),
    ).toHaveValue("class DraftScratch {}");
    fireEvent.click(tab("Whiteboard"));
    expect(
      screen.getByRole("textbox", { name: "Whiteboard layout notes" }),
    ).toHaveValue("Private diagram draft retained between views.");
    fireEvent.click(tab("Codebase"));
    expect(
      await screen.findByRole("textbox", {
        name: "Interview source Main.java",
      }),
    ).toHaveValue("class Main { /* unsaved private source */ }");
    const saved = JSON.parse(
      sessionStorage.getItem(
        "workspace-draft:layout-owner:interview:layout-practice-only:workspace-v1",
      )!,
    );
    expect(saved.value.whiteboard.notes).toBe(
      "Private diagram draft retained between views.",
    );
    expect(saved.value.files[0].content).toBe(
      "class Main { /* unsaved private source */ }",
    );
    expect(api).not.toHaveBeenCalled();
  });

  it("collapses camera, options and records without remounting devices or discarding child state", async () => {
    const interview = fixture();
    interview.turnCount = 1;
    interview.currentQuestion = {
      ...question,
      id: "next-question",
      position: 1,
    };
    interview.turns = [
      {
        id: "saved-turn",
        clientRequestId: "original-request",
        status: "REVIEWED",
        provenance: "SELF_REPORTED",
        question,
        answer: "A preserved fictional submitted explanation.",
        code: "class Submitted {}",
        createdAt: "2026-11-14T09:00:00Z",
      },
    ];
    room(interview);
    await screen.findByRole("region", { name: "Call tile engine boundary" });
    expect(cameraLifecycle.mount).toHaveBeenCalledOnce();
    const cameraSummary = summary("Camera & coaching");
    expect(cameraSummary.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(cameraSummary);
    const preference = screen.getByRole("textbox", {
      name: "Camera layout preference",
    });
    fireEvent.change(preference, {
      target: { value: "Keep my local camera choice" },
    });
    fireEvent.click(cameraSummary);
    expect(preference).not.toBeVisible();
    fireEvent.click(cameraSummary);
    expect(preference).toBeVisible();
    expect(preference).toHaveValue("Keep my local camera choice");
    expect(cameraLifecycle.mount).toHaveBeenCalledOnce();
    expect(cameraLifecycle.unmount).not.toHaveBeenCalled();
    const options = summary("Session options");
    fireEvent.click(options);
    fireEvent.click(screen.getByRole("button", { name: "Delete interview" }));
    fireEvent.click(options);
    fireEvent.click(options);
    expect(
      screen.getByRole("button", { name: "Confirm delete" }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/ }));
    const record = summary("Session record");
    expect(record.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(record);
    fireEvent.click(screen.getByText("Question 1").closest("summary")!);
    const submitted = screen.getByText(
      "A preserved fictional submitted explanation.",
    );
    expect(submitted).toBeVisible();
    fireEvent.click(record);
    expect(submitted).not.toBeVisible();
    fireEvent.click(record);
    expect(submitted).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it("does not render an empty session record or workspace below a fresh round introduction", async () => {
    const interview = fixture();
    interview.format = "SIMULATION";
    interview.currentQuestion = undefined;
    interview.simulation = {
      version: 1,
      editVersion: 1,
      phase: "INTRO",
      currentRound: 1,
      finalOutcome: null,
      notice: "Practice simulation, not an employment decision.",
      rounds: [
        {
          number: 1,
          id: "intro-round",
          personaId: "technical-one",
          name: "Mira",
          role: "Backend interviewer",
          title: "Technical practice",
          introduction: "Hello. Let us practise with fictional examples.",
          warmupQuestion: "What would you like to practise?",
          status: "INTRO",
          firstQuestionPosition: 0,
          questionCount: 2,
          answeredCount: 0,
          criteria: [],
          review: null,
        },
      ],
    };
    room(interview);
    expect(screen.getByRole("heading", { name: "Meet Mira" })).toBeVisible();
    expect(screen.queryByText("Session record")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tablist", { name: "Answer workspace" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Answer and feedback timeline" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("region", { name: "Call tile engine boundary" }),
    ).toHaveAttribute("data-compact", "true");
    expect(api).not.toHaveBeenCalled();
  });
});
