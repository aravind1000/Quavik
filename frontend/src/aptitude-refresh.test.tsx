import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AptitudeWorkflow } from "./aptitude-workflow";
import { SessionContext } from "./ui";
import { api, ApiError } from "./api";
import type {
  AptitudeSession,
  AptitudeSetDetail,
  AptitudeSetOverviewViewProps,
  AptitudeWorkspaceViewProps,
} from "./aptitude-types";
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
// Small test controls isolate persistence races; browser tests cover the actual views.
vi.mock("./aptitude-views", () => ({
  AptitudeCatalogueView: () => <div>Topic catalogue</div>,
  AptitudeSetOverviewView: (p: AptitudeSetOverviewViewProps) => (
    <div>
      <button disabled={p.busy} onClick={p.onStart}>
        Start practising
      </button>
      <p role="alert">{p.error}</p>
    </div>
  ),
  AptitudeWorkspaceView: (p: AptitudeWorkspaceViewProps) => (
    <div>
      <h1>{p.session.questions[0].title}</h1>
      <label>
        <input
          type="radio"
          checked={p.session.questions[0].selected === 0}
          disabled={p.busy}
          onChange={() => p.onSelect(0)}
        />
        A stable guarantee
      </label>
      <button disabled={p.busy} onClick={() => p.onSelect(0)}>
        Save choice again
      </button>
      <button disabled={p.busy} onClick={p.onCheck}>
        Check answer
      </button>
      <p role="alert">{p.error}</p>
      {p.session.questions[0].feedback && (
        <p>Correct reasoning. {p.session.questions[0].feedback.explanation}</p>
      )}
      <span>SERVER KNOWLEDGE CHECK ? NOT CODING VERIFICATION</span>
    </div>
  ),
}));
const question = {
  id: "refresh-question",
  version: 1,
  title: "A stable question",
  section: "LOGICAL" as const,
  topic: "Reasoning",
  difficulty: "Easy",
  prompt: "Choose the invariant.",
  options: ["A stable guarantee", "A random delay"],
  minutes: 2,
};
const set: AptitudeSetDetail = {
  id: "logic-practice-1",
  version: 1,
  title: "Set 1",
  description: "An original reasoning set.",
  section: "LOGICAL",
  topicId: "reasoning",
  topicTitle: "Reasoning",
  mode: "PRACTICE",
  questionCount: 1,
  questionIds: [question.id],
  durationSeconds: 120,
  reusesQuestionPool: false,
  progress: null,
  questions: [question],
};
const initial: AptitudeSession = {
  id: "refresh-attempt",
  setId: set.id,
  setVersion: 1,
  title: set.title,
  section: "LOGICAL",
  topicId: "reasoning",
  mode: "PRACTICE",
  status: "ACTIVE",
  elapsedSeconds: 0,
  remainingSeconds: 120,
  durationSeconds: 120,
  timedOut: false,
  createdAt: "2026-11-13T10:00:00Z",
  completedAt: null,
  questions: [{ ...question, selected: null, checked: false }],
  answeredCount: 0,
  checkedCount: 0,
  result: null,
  provenance: "SERVER_KNOWLEDGE_CHECK",
  verifiedCoding: false,
};
const clients: QueryClient[] = [];
function mount(
  path = "/aptitude/logical/sets/logic-practice-1?session=refresh-attempt",
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(client);
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <SessionContext.Provider
          value={{
            user: {
              id: "refresh-learner",
              email: "refresh@example.test",
              displayName: "Learner",
              timezone: "UTC",
              role: "LEARNER",
            },
          }}
        >
          <Routes>
            <Route
              path="/aptitude/:section/sets/:setId"
              element={<AptitudeWorkflow />}
            />
          </Routes>
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
}
afterEach(() => {
  cleanup();
  for (const c of clients.splice(0)) c.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});
it("retains server-recorded feedback when the next session refresh is rate-limited", async () => {
  let state = structuredClone(initial),
    recorded = false;
  vi.mocked(api).mockImplementation(async (path, method) => {
    if (path.startsWith("/aptitude/sets/")) return set;
    if (method === "PUT") {
      state = {
        ...state,
        questions: [{ ...state.questions[0], selected: 0 }],
        answeredCount: 1,
      };
      return state;
    }
    if (method === "POST") {
      recorded = true;
      state = {
        ...state,
        questions: [
          {
            ...state.questions[0],
            checked: true,
            feedback: {
              correct: true,
              answer: 0,
              explanation: "The guarantee remains true.",
            },
          },
        ],
        checkedCount: 1,
      };
      return state;
    }
    if (recorded)
      throw new ApiError("Too many requests. Try again in a minute.", 429);
    return state;
  });
  const { client } = mount();
  fireEvent.click(
    await screen.findByRole("radio", { name: "A stable guarantee" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Check answer" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Check answer" }));
  expect(await screen.findByText(/Correct reasoning/)).toBeVisible();
  await client.invalidateQueries({ queryKey: ["aptitude-session"] });
  expect(
    await screen.findByText(
      /Your last loaded questions and recorded results remain visible/,
    ),
  ).toBeVisible();
  expect(screen.getByText(/The guarantee remains true/)).toBeVisible();
  expect(screen.getByText(/NOT CODING VERIFICATION/)).toBeVisible();
});
it("preserves a failed answer save on this device and saves the same choice on retry", async () => {
  let fails = true;
  vi.mocked(api).mockImplementation(async (path, method) => {
    if (path.startsWith("/aptitude/sets/")) return set;
    if (method === "PUT") {
      if (fails) throw new ApiError("Connection interrupted", 0);
      return {
        ...initial,
        answeredCount: 1,
        questions: [{ ...initial.questions[0], selected: 0 }],
      };
    }
    return initial;
  });
  const first = mount();
  fireEvent.click(
    await screen.findByRole("radio", { name: "A stable guarantee" }),
  );
  expect(
    await screen.findByText(/not saved to your account yet/),
  ).toBeVisible();
  expect(screen.getByRole("radio")).toBeChecked();
  first.unmount();
  fails = false;
  mount();
  expect(await screen.findByRole("radio")).toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Save choice again" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Check answer" })).toBeEnabled(),
  );
  await waitFor(() =>
    expect(
      sessionStorage.getItem(
        "workspace-draft:refresh-learner:aptitude-answers:refresh-attempt",
      ),
    ).toBe("{}"),
  );
  expect(
    screen.queryByText(/not saved to your account yet/),
  ).not.toBeInTheDocument();
});
it("reuses the start identifier after a lost response instead of duplicating attempts", async () => {
  let starts = 0;
  vi.mocked(api).mockImplementation(async (path, method) => {
    if (path.startsWith("/aptitude/sets/")) return set;
    if (method === "POST") {
      starts++;
      if (starts === 1) throw new ApiError("Connection interrupted", 0);
      return initial;
    }
    return initial;
  });
  mount("/aptitude/logical/sets/logic-practice-1");
  fireEvent.click(
    await screen.findByRole("button", { name: "Start practising" }),
  );
  await screen.findByText("Connection interrupted");
  fireEvent.click(screen.getByRole("button", { name: "Start practising" }));
  await screen.findByRole("radio");
  const bodies = vi
    .mocked(api)
    .mock.calls.filter((c) => c[0] === "/aptitude/sessions" && c[1] === "POST")
    .map((c) => c[2]);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0]).toMatchObject({
    setId: set.id,
    clientRequestId: expect.any(String),
  });
});
