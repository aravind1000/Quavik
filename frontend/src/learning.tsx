import { learningDateTime } from "./time";
import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  CheckCircle2,
  ChevronRight,
  Code2,
  Download,
  FileCode2,
  FlaskConical,
  Lightbulb,
  Lock,
  Play,
  Save,
  Search,
  Send,
  ShieldAlert,
} from "lucide-react";
import { api } from "./api";
import { SiteLink } from "./site-content";
import { incidentNarrative } from "./incident-narrative";
import { PrepHubPage } from "./prep-hub";
import { ProgramPractice } from "./program-practice";
import type { Content, Page, Row } from "./types";
import { rows, readable } from "./types";
import {
  Badge,
  ContentCard,
  Empty,
  ErrorState,
  Field,
  FormError,
  JsonBlock,
  Loading,
  Markdown,
  PageTitle,
  RequireUser,
  useAction,
  useSession,
  useUnsaved,
  useSessionDraft,
} from "./ui";
const CodeEditor = lazy(() =>
  import("./code-workbench").then((m) => ({ default: m.CodeWorkbench })),
);
function ContentResources({ resources }: { resources: Content["resources"] }) {
  const links = Array.isArray(resources)
    ? resources.filter(
        (item) =>
          typeof item?.title === "string" && typeof item.url === "string",
      )
    : [];
  return links.length ? (
    <section
      className="content-resources"
      aria-label="Related learning resources"
    >
      <h3>Related resources</h3>
      <ul>
        {links.map((item, index) => (
          <li key={index}>
            <SiteLink url={item.url}>
              {item.title} <ArrowUpRight size={13} />
            </SiteLink>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}
const labels: Record<string, [string, string, string]> = {
  DSA: [
    "Practice with purpose.",
    "Original problems, focused on the reasoning behind your solution.",
    "DSA EXERCISES",
  ],
  SQL: [
    "Make the data tell its story.",
    "Synthetic datasets. Clear result semantics. Queries you can explain.",
    "SQL EXERCISES",
  ],
  LESSON: [
    "Build your backend instincts.",
    "Short original lessons that connect Java fundamentals to real engineering decisions.",
    "JAVA & BACKEND",
  ],
  DESIGN: [
    "Design for the constraints.",
    "Work through requirements, make tradeoffs, and review your reasoning.",
    "LOW-LEVEL DESIGN",
  ],
  INCIDENT: [
    "Welcome to the Incident Room.",
    "Investigate fictional incidents. Reproduce the bug. Build a fix that holds up.",
    "LOGIC MEETS REALITY",
  ],
};
export function Catalogue({ kind }: { kind: string }) {
  const { user } = useSession();
  const [sp, setSp] = useSearchParams();
  const page = Number(sp.get("page") ?? 0);
  const q = useQuery({
    queryKey: ["catalogue", user?.id, kind, sp.toString()],
    queryFn: () =>
      api<Page<Content>>(
        "/catalogue?" +
          new URLSearchParams({ kind, size: "12", ...Object.fromEntries(sp) }),
      ),
  });
  const set = (key: string, value: string) => {
    const n = new URLSearchParams(sp);
    if (value) n.set(key, value);
    else n.delete(key);
    if (key !== "page") n.delete("page");
    setSp(n, { replace: true });
  };
  const meta = labels[kind];
  return (
    <>
      <PageTitle eyebrow={meta[2]} title={meta[0]} description={meta[1]} />
      {kind === "INCIDENT" && (
        <div className="notice scenario-notice">
          <FlaskConical size={26} />
          <div>
            <strong>Fictional evidence. Practical engineering.</strong>
            <p>
              All tickets, logs and metrics are authored scenario evidence. Work
              locally; hosted verification requires an isolated worker.
            </p>
          </div>
          <Badge tone="green">5 original incidents</Badge>
        </div>
      )}
      <div className="filters">
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label="Search catalogue"
            placeholder="Find something worth solving…"
            value={sp.get("q") ?? ""}
            onChange={(e) => set("q", e.target.value)}
          />
        </label>
        <select
          aria-label="Difficulty"
          value={sp.get("difficulty") ?? ""}
          onChange={(e) => set("difficulty", e.target.value)}
        >
          <option value="">All difficulties</option>
          {["Easy", "Medium", "Hard"].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <select
          aria-label="Access"
          value={sp.get("access") ?? ""}
          onChange={(e) => set("access", e.target.value)}
        >
          <option value="">All access</option>
          <option value="FREE">Free</option>
          <option value="PACK">Incident pack</option>
        </select>
        <input
          className="topic-filter"
          aria-label="Topic"
          placeholder="Filter topic"
          value={sp.get("topic") ?? ""}
          onChange={(e) => set("topic", e.target.value)}
        />
        <select
          aria-label="Completion status"
          value={sp.get("status") ?? ""}
          onChange={(e) => set("status", e.target.value)}
        >
          <option value="">All statuses</option>
          <option value="NOT_STARTED">Not started</option>
          <option value="SELF_COMPLETED">Self-completed</option>
          <option value="VERIFIED">Verified</option>
        </select>
      </div>
      <div className="catalogue-meta">
        <span>
          {q.data?.total ?? "—"}{" "}
          {kind === "INCIDENT" ? "incidents" : "learning items"}
        </span>
        <span>Original content · Java focused</span>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : q.data.items.length ? (
        <div className={kind === "LESSON" ? "lesson-grid" : "card-grid"}>
          {q.data.items.map((item, i) => (
            <ContentCard key={item.id} item={item} index={page * 12 + i} />
          ))}
        </div>
      ) : (
        <Empty title="No matches yet.">
          Try a different search or clear a filter.
        </Empty>
      )}
      {(q.data?.total ?? 0) > 12 && (
        <div className="pagination">
          <button
            disabled={page === 0}
            onClick={() => set("page", String(page - 1))}
          >
            Previous
          </button>
          <span>
            Page {page + 1} of {Math.ceil((q.data?.total ?? 0) / 12)}
          </span>
          <button
            disabled={(page + 1) * 12 >= (q.data?.total ?? 0)}
            onClick={() => set("page", String(page + 1))}
          >
            Next
          </button>
        </div>
      )}
    </>
  );
}
export function PrepHub() {
  return <PrepHubPage />;
}

export function ContentPage() {
  const { user } = useSession();
  const { id = "" } = useParams();
  const q = useQuery({
    queryKey: ["content", user?.id, id],
    queryFn: () => api<Content>("/content/" + id),
  });
  if (q.isPending) return <Loading />;
  if (q.isError)
    return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  return <LearningDetail key={id + ":" + (user?.id ?? "anon")} item={q.data} />;
}
function LearningDetail({ item }: { item: Content }) {
  const { user, config } = useSession();
  const action = useAction();
  const [tab, setTab] = useState("Description");
  const draftKey = "code:" + (user?.id ?? "anon") + ":" + item.id;
  const [initialSessionCode] = useState(() => sessionStorage.getItem(draftKey));
  const lessonExample =
    item.kind === "LESSON"
      ? item.body?.match(/```java\s*\n([\s\S]*?)```/)?.[1]?.trimEnd()
      : undefined;
  const [lessonEditorOpen, setLessonEditorOpen] = useState(false);
  const [edited, setEdited] = useState(false);
  const [code, setCode] = useState(
    () => initialSessionCode ?? item.starterCode ?? lessonExample ?? "",
  );
  const [savedCode, setSavedCode] = useState(code);
  const [note, setNote] = useSessionDraft("content-note:" + item.id, "");
  const [answers, setAnswers] = useState<number[]>([]);
  const [check, setCheck] = useState<Row>();
  const [solution, setSolution] = useState("");
  const [referenceCode, setReferenceCode] = useState("");
  const [hints, setHints] = useState<Record<number, string>>({});
  const designKey = "design:" + (user?.id ?? "anon") + ":" + item.id;
  const [initialSessionDesign] = useState(() =>
    sessionStorage.getItem(designKey),
  );
  const [designEdited, setDesignEdited] = useState(false);
  const [design, setDesign] = useState(initialSessionDesign ?? "");
  const [savedDesign, setSavedDesign] = useState(design);
  const draft = useQuery({
    queryKey: ["drafts", user?.id, item.id],
    queryFn: () => api<Row>("/drafts/" + item.id),
    enabled: !!user,
  });
  const attempts = useQuery({
    queryKey: ["attempts", user?.id, item.id],
    queryFn: () => api("/attempts?contentId=" + item.id),
    enabled: !!user,
    refetchInterval: (q) =>
      rows(q.state.data).some((a) => ["QUEUED", "RUNNING"].includes(a.status))
        ? 2000
        : false,
  });
  useEffect(() => {
    if (draft.data && initialSessionCode === null && !edited) {
      const restored = draft.data.updatedAt
        ? draft.data.code
        : (item.starterCode ?? lessonExample ?? draft.data.code);
      setCode(restored);
      setSavedCode(restored);
    }
  }, [draft.data, initialSessionCode, edited, item.starterCode, lessonExample]);
  useEffect(() => {
    sessionStorage.setItem(draftKey, code);
  }, [code, draftKey]);
  useEffect(() => {
    if (
      item.kind === "DESIGN" &&
      draft.data &&
      initialSessionDesign === null &&
      !designEdited
    ) {
      setDesign(draft.data.code ?? "");
      setSavedDesign(draft.data.code ?? "");
    }
  }, [item.kind, draft.data, initialSessionDesign, designEdited]);
  useEffect(() => {
    if (item.kind === "DESIGN") sessionStorage.setItem(designKey, design);
  }, [designKey, design, item.kind]);
  useUnsaved(
    item.kind === "DESIGN" ? design !== savedDesign : code !== savedCode,
  );
  const coding = item.kind === "DSA" || item.kind === "SQL";
  const submit = async (mode: string) => {
    await action.run(
      "/attempts",
      "POST",
      { contentId: item.id, mode, code },
      mode === "SAMPLES" ? "Sample run requested" : "Submission requested",
    );
    setTab("Submissions");
  };
  return (
    <>
      <div className="breadcrumbs">
        <Link to="/prep">Prep Hub</Link>
        <ChevronRight size={13} />
        <Link
          to={
            "/" +
            (
              {
                DSA: "dsa",
                SQL: "sql",
                LESSON: "prep",
                DESIGN: "design",
              } as Record<string, string>
            )[item.kind]
          }
        >
          {item.topic}
        </Link>
        <ChevronRight size={13} />
        <span>{item.title}</span>
      </div>
      <PageTitle
        eyebrow={`${item.kind === "LESSON" ? "LESSON" : item.kind === "DESIGN" ? "DESIGN EXERCISE" : item.kind + " EXERCISE"} / VERSION ${item.version}`}
        title={item.title}
        description={item.summary}
        actions={
          <>
            <Badge tone="green">{item.difficulty}</Badge>
            <span className="muted small">{item.minutes} min</span>
            <button
              aria-label="Bookmark this content"
              onClick={() =>
                void action.run(
                  "/bookmarks",
                  "POST",
                  { contentId: item.id },
                  "Bookmark saved",
                )
              }
              disabled={!user || action.busy}
            >
              <Bookmark size={17} />
            </button>
          </>
        }
      />
      <div
        className={"learning-workspace " + (!coding ? "reading-workspace" : "")}
      >
        <section className="panel problem-panel">
          {draft.data?.versionChanged && (
            <div className="draft-version">
              Your saved draft belongs to version {draft.data.contentVersion}.
              This page shows version {item.version}. Your draft has been
              preserved; review the updated statement before submitting again.
            </div>
          )}
          <div className="tabs" role="tablist" aria-label="Exercise panels">
            {["Description", "Hints", "Notes", "Solution", "Submissions"].map(
              (t) => (
                <button
                  key={t}
                  role="tab"
                  id={"exercise-tab-" + t}
                  aria-controls="exercise-panel"
                  tabIndex={tab === t ? 0 : -1}
                  aria-selected={tab === t}
                  onClick={() => setTab(t)}
                  onKeyDown={(event) => {
                    const tabs = [
                      "Description",
                      "Hints",
                      "Notes",
                      "Solution",
                      "Submissions",
                    ];
                    let next = tabs.indexOf(tab);
                    if (event.key === "ArrowRight")
                      next = (next + 1) % tabs.length;
                    else if (event.key === "ArrowLeft")
                      next = (next + tabs.length - 1) % tabs.length;
                    else if (event.key === "Home") next = 0;
                    else if (event.key === "End") next = tabs.length - 1;
                    else return;
                    event.preventDefault();
                    setTab(tabs[next]);
                    document
                      .getElementById("exercise-tab-" + tabs[next])
                      ?.focus();
                  }}
                >
                  {t}
                </button>
              ),
            )}
          </div>
          <div
            className="problem-body"
            id="exercise-panel"
            role="tabpanel"
            aria-labelledby={"exercise-tab-" + tab}
          >
            {tab === "Description" && (
              <>
                {item.prerequisites?.length ? (
                  <div className="prerequisite">
                    <BookOpen size={16} />
                    <span>
                      Recommended first:{" "}
                      {item.prerequisites.map((p, i) => (
                        <span key={p}>
                          {i > 0 ? ", " : ""}
                          <Link to={"/content/" + p}>
                            {p.replaceAll("-", " ")}
                          </Link>
                        </span>
                      ))}
                    </span>
                  </div>
                ) : null}
                <Markdown>{item.body}</Markdown>
                <ContentResources resources={item.resources} />
                {item.constraints && (
                  <>
                    <h3>Constraints</h3>
                    <JsonBlock value={item.constraints} />
                  </>
                )}
                {Boolean(item.schema || item.schemaDescription) && (
                  <>
                    <h3>The dataset</h3>
                    <JsonBlock value={item.schema ?? item.schemaDescription} />
                    {item.seedRows && <JsonBlock value={item.seedRows} />}
                    <p className="small muted">
                      Ordering: {readable(item.ordering)}
                      <br />
                      Duplicates: {readable(item.duplicateSemantics)}
                    </p>
                  </>
                )}
                {item.examples?.map((e, i) => (
                  <div className="example" key={i}>
                    <h4>Example {i + 1}</h4>
                    <span className="small muted">INPUT</span>
                    <pre>{e.input}</pre>
                    <span className="small muted">EXPECTED OUTPUT</span>
                    <pre>{e.output}</pre>
                    {e.explanation && <p>{e.explanation}</p>}
                  </div>
                ))}
                {item.rubric && (
                  <>
                    <h3>Self-review rubric</h3>
                    <JsonBlock value={item.rubric} />
                    <p className="small muted">
                      This rubric supports reflection. Design answers do not
                      receive deterministic grades.
                    </p>
                  </>
                )}
                {item.checks?.length ? (
                  <section className="knowledge-check">
                    <h3>Check your understanding</h3>
                    {item.checks.map((c, i) => (
                      <fieldset key={i}>
                        <legend>{c.question}</legend>
                        {c.options.map((o, j) => (
                          <label key={j}>
                            <input
                              type="radio"
                              name={"check" + i}
                              checked={answers[i] === j}
                              onChange={() =>
                                setAnswers((a) => {
                                  const n = [...a];
                                  n[i] = j;
                                  return n;
                                })
                              }
                            />
                            {o}
                          </label>
                        ))}
                      </fieldset>
                    ))}
                    <button
                      disabled={
                        !user ||
                        answers.filter((a) => a !== undefined).length <
                          item.checks.length ||
                        action.busy
                      }
                      onClick={async () => {
                        const r = await action.run(
                          "/content/" + item.id + "/check",
                          "POST",
                          { answers },
                          "Knowledge check recorded",
                        );
                        if (r) setCheck(r);
                      }}
                    >
                      Check answers
                    </button>
                    {check && <JsonBlock value={check} />}
                  </section>
                ) : null}
                {user && (
                  <div className="completion-actions">
                    <button
                      onClick={() =>
                        void action.run(
                          "/progress/" + item.id,
                          "POST",
                          { status: "READ" },
                          "Recorded as read",
                        )
                      }
                    >
                      <BookOpen size={15} />
                      Mark as read
                    </button>
                    <button
                      onClick={() =>
                        void action.run(
                          "/progress/" + item.id,
                          "POST",
                          { status: "SELF_COMPLETED" },
                          "Self-completion recorded",
                        )
                      }
                    >
                      <CheckCircle2 size={15} />
                      Self-mark complete
                    </button>
                    <Link className="button" to="/planner">
                      Plan another practice
                    </Link>
                    <small>
                      These actions do not create a verified coding pass.
                    </small>
                  </div>
                )}
              </>
            )}
            {tab === "Hints" && (
              <>
                <h3>A nudge, when you need one.</h3>
                <p className="muted">
                  Reveal hints one at a time. Using a hint is part of learning.
                </p>
                {Array.from({ length: item.hintCount ?? 0 }, (_, i) => (
                  <div className="hint" key={i}>
                    <button
                      onClick={async () => {
                        const r = await action.run(
                          "/content/" + item.id + "/hints/" + i,
                          "GET",
                          undefined,
                          "",
                        );
                        if (r) setHints((v) => ({ ...v, [i]: r.hint }));
                      }}
                    >
                      <Lightbulb size={16} />
                      Hint {i + 1}
                      {hints[i] !== undefined ? " · revealed" : ""}
                    </button>
                    {hints[i] !== undefined && <Markdown>{hints[i]}</Markdown>}
                  </div>
                ))}
              </>
            )}
            {tab === "Notes" && (
              <RequireUser>
                <Field label="Your private note">
                  <textarea
                    rows={10}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="What clicked? What would you explain differently next time?"
                  />
                </Field>
                <button
                  className="primary"
                  disabled={!note.trim() || action.busy}
                  onClick={() =>
                    void action.run(
                      "/notes",
                      "POST",
                      { contentId: item.id, text: note },
                      "Private note saved",
                    )
                  }
                >
                  <Save size={16} />
                  Save note
                </button>
                <p className="small muted">
                  All saved notes are searchable in{" "}
                  <Link to="/notes">Notes & bookmarks</Link>.
                </p>
              </RequireUser>
            )}
            {tab === "Solution" && (
              <>
                <h3>Review after you’ve tried.</h3>
                <p className="muted">
                  A reference is one well-reasoned approach. Compare its
                  assumptions with yours.
                </p>
                {solution ? (
                  <Markdown>{solution}</Markdown>
                ) : (
                  <button
                    onClick={async () => {
                      const r = await action.run(
                        "/content/" + item.id + "/solution",
                        "GET",
                        undefined,
                        "",
                      );
                      if (r) {
                        setSolution(
                          typeof r === "string"
                            ? r
                            : (r.solution ?? readable(r)),
                        );
                        setReferenceCode(
                          typeof r === "object" ? (r.referenceCode ?? "") : "",
                        );
                      }
                    }}
                  >
                    <Lock size={16} />
                    Open reviewed solution
                  </button>
                )}
                {referenceCode && (
                  <section className="reviewed-source">
                    <h3>
                      Reviewed {item.kind === "SQL" ? "SQL" : "Java"} reference
                    </h3>
                    <p className="small muted">
                      Read-only reference code. Opening a solution does not
                      record an accepted submission or a verified pass.
                    </p>
                    <pre
                      className="evidence-block"
                      aria-label="Reviewed reference source"
                    >
                      <code>{referenceCode}</code>
                    </pre>
                  </section>
                )}
              </>
            )}
            {tab === "Submissions" && (
              <RequireUser>
                <h3>Your attempts</h3>
                {attempts.isPending ? (
                  <Loading />
                ) : attempts.isError ? (
                  <ErrorState error={attempts.error} />
                ) : rows(attempts.data).length ? (
                  rows(attempts.data).map((a) => (
                    <div className="attempt" key={a.id}>
                      <div>
                        <Badge
                          tone={
                            a.status === "ACCEPTED"
                              ? "green"
                              : a.status === "INFRASTRUCTURE_ERROR"
                                ? "amber"
                                : ""
                          }
                        >
                          {a.status}
                        </Badge>
                        <span className="small muted">
                          {a.mode} · {a.provenance ?? "UNVERIFIED"}
                        </span>
                      </div>
                      <small>
                        {a.createdAt
                          ? learningDateTime(a.createdAt, user?.timezone)
                          : ""}
                      </small>
                      {a.message && <p>{a.message}</p>}
                      {a.output && <pre>{String(a.output).slice(0, 8000)}</pre>}
                    </div>
                  ))
                ) : (
                  <Empty title="No attempts yet.">
                    Samples and submissions appear separately here. Only trusted
                    evaluation can verify a pass.
                  </Empty>
                )}
              </RequireUser>
            )}
          </div>
        </section>
        {coding ? (
          <section className="editor-column">
            <ProgramPractice
              key={item.id + ":" + (user?.id ?? "anon")}
              item={item}
            />
            <details className="exercise-answer">
              <summary>Exercise answer and submissions</summary>
              <p className="small muted">
                Your existing exercise source is preserved here. Java exercises
                use the Solution.solve contract; the program IDE above uses
                complete programs.
              </p>
              <Suspense fallback={<Loading />}>
                <CodeEditor
                  workspaceId={"exercise:" + item.id + ":" + item.version}
                  onReset={() => {
                    setEdited(true);
                    setCode(String(item.starterCode ?? ""));
                  }}
                  execution={!config?.executionAvailable}
                  runLabel="Check examples"
                  allowScratchTabs={false}
                  samples={item.examples}
                  schema={
                    item.kind === "SQL" ? String(item.schema ?? "") : undefined
                  }
                  onSave={
                    !user
                      ? undefined
                      : async () => {
                          const r = await action.run(
                            "/drafts/" + item.id,
                            "PUT",
                            { code },
                            "Draft saved to your account",
                          );
                          if (r !== undefined) setSavedCode(code);
                        }
                  }
                  saveDisabled={action.busy}
                  value={code}
                  onChange={(value) => {
                    setEdited(true);
                    setCode(value);
                  }}
                  language={item.kind === "SQL" ? "sql" : "java"}
                  filename={item.kind === "SQL" ? "query.sql" : "Solution.java"}
                  height="500px"
                />
              </Suspense>
              <div className="execution-note">
                <ShieldAlert size={19} />
                <div>
                  <strong>
                    {config?.executionAvailable
                      ? "Isolated execution configured"
                      : "Local practice and verified submissions are separate"}
                  </strong>
                  <p>
                    {config?.executionAvailable
                      ? "Example checks give feedback. Submit uses trusted, server-held tests."
                      : "Check the visible examples locally here. Verified submissions require a connected isolated evaluator."}
                  </p>
                </div>
              </div>
              <div className="editor-actions">
                <button
                  disabled={!user || action.busy}
                  onClick={async () => {
                    const r = await action.run(
                      "/drafts/" + item.id,
                      "PUT",
                      { code },
                      "Draft saved to your account",
                    );
                    if (r !== undefined) setSavedCode(code);
                  }}
                >
                  <Save size={15} />
                  Save exercise answer
                </button>
                <div>
                  {config?.executionAvailable && (
                    <button
                      disabled={!user || action.busy}
                      onClick={() => void submit("SAMPLES")}
                    >
                      <Play size={15} />
                      Check examples
                    </button>
                  )}
                  <button
                    className="primary"
                    disabled={
                      !user || action.busy || !config?.executionAvailable
                    }
                    title={
                      !config?.executionAvailable
                        ? "Verified submissions require a connected isolated evaluator. Local example checks are available here."
                        : undefined
                    }
                    onClick={() => void submit("SUBMIT")}
                  >
                    <Send size={15} />
                    Submit
                  </button>
                </div>
              </div>
              {!user && (
                <p className="small muted">
                  Your current edit stays in this browser session.{" "}
                  <Link to="/login">Sign in</Link> to save it to your account.
                </p>
              )}
              <FormError message={action.error} />
              <div className="panel test-semantics">
                <h3>What counts as evidence?</h3>
                <p>
                  Accepted means trusted evaluator tests passed for this content
                  version. Sample runs, local reports and reading a solution
                  never count as verified completion.
                </p>
                {item.kind === "SQL" && (
                  <p>
                    SQL evaluation requires a disposable database with read-only
                    access, bounded execution and no application database
                    connectivity.
                  </p>
                )}
              </div>
            </details>
          </section>
        ) : item.kind === "DESIGN" ? (
          <section className="panel design-answer">
            <h3>Your design, in your words.</h3>
            <p className="muted small">
              Use text or Mermaid syntax. Diagrams are stored as source; no
              executable HTML is rendered.
            </p>
            <Suspense fallback={<Loading />}>
              <CodeEditor
                workspaceId={"design:" + item.id}
                unavailableReason="Design answers are Markdown or Mermaid source. Use the self-review rubric; there is no deterministic design execution or grading."
                language="markdown"
                filename="design.md"
                ariaLabel="Design answer"
                height="480px"
                value={design}
                onChange={(value) => {
                  setDesignEdited(true);
                  setDesign(value);
                }}
                statusText="Private text or Mermaid source. Use Save private answer to persist your work."
              />
            </Suspense>
            <button
              className="primary"
              disabled={!user || action.busy}
              onClick={async () => {
                const result = await action.run(
                  "/drafts/" + item.id,
                  "PUT",
                  { code: design },
                  "Private design answer saved",
                );
                if (result !== undefined) setSavedDesign(design);
              }}
            >
              <Save size={15} />
              Save private answer
            </button>
          </section>
        ) : (
          <aside className="panel lesson-aside">
            <BookOpen size={28} />
            <h3>Read. Question. Connect.</h3>
            <p>
              Use the knowledge check to test your understanding, then bring the
              idea into an exercise or incident.
            </p>
            {lessonExample && (
              <button
                type="button"
                onClick={() => setLessonEditorOpen(!lessonEditorOpen)}
              >
                <Code2 size={15} />
                {lessonEditorOpen
                  ? "Hide Java scratchpad"
                  : "Open Java scratchpad"}
              </button>
            )}
            <Link to="/prep">
              Back to the roadmap <ArrowRight size={16} />
            </Link>
          </aside>
        )}
      </div>
      {item.kind === "LESSON" && lessonExample && lessonEditorOpen && (
        <section
          className="panel lesson-practice-workspace"
          aria-label="Lesson Java scratchpad"
        >
          <div className="section-heading compact">
            <div>
              <div className="eyebrow">EXPLORE THE EXAMPLE</div>
              <h2>Your Java scratchpad</h2>
            </div>
          </div>
          <p className="small muted">
            Start with the lesson fragment and explore alternatives. Supporting
            classes, a build, and local tests may be required to run it. Editing
            or saving does not count as verified completion.
          </p>
          <Suspense fallback={<Loading />}>
            <CodeEditor
              workspaceId={"lesson:" + item.id}
              unavailableReason="This lesson contains a Java fragment, not a standalone program. Supporting classes and dependencies may be required. Run the complete project locally."
              value={code}
              onChange={(next) => {
                setEdited(true);
                setCode(next);
              }}
              language="java"
              filename="LessonNotes.java"
              ariaLabel="Lesson Java source"
              height="400px"
            />
          </Suspense>
          <div className="form-actions">
            <button
              type="button"
              className="primary"
              disabled={!user || action.busy}
              onClick={async () => {
                const result = await action.run(
                  "/drafts/" + item.id,
                  "PUT",
                  { code },
                  "Private lesson draft saved",
                );
                if (result !== undefined) setSavedCode(code);
              }}
            >
              <Save size={15} />
              Save lesson draft
            </button>
          </div>
          <FormError message={action.error} />
        </section>
      )}
    </>
  );
}
interface LabStarterSource {
  contentId: string;
  version: number;
  files: { path: string; language: "java"; code: string }[];
  permittedFiles: string[];
  executionAvailable: boolean;
}
function IncidentSourceEditor({ item }: { item: Content }) {
  const { user } = useSession();
  const action = useAction();
  const source = useQuery({
    queryKey: ["lab-source", user?.id, item.id, item.version],
    queryFn: () =>
      api<LabStarterSource>("/labs/" + item.id + "/starter-source"),
  });
  const draft = useQuery({
    queryKey: ["drafts", user?.id, item.id],
    queryFn: () => api<Row>("/drafts/" + item.id),
    enabled: !!user,
  });
  const [buffer, setBuffer] = useSessionDraft<{
    code: string;
    version: number;
  } | null>("lab-source:" + item.id, null);
  const file = source.data?.files[0];
  const savedCode = draft.data?.updatedAt
    ? String(draft.data.code)
    : (file?.code ?? "");
  const code = buffer?.code ?? savedCode;
  useUnsaved(buffer !== null && code !== savedCode);
  if (source.isPending || (user && draft.isPending)) return <Loading />;
  if (source.isError)
    return (
      <ErrorState error={source.error} retry={() => void source.refetch()} />
    );
  if (draft.isError)
    return (
      <ErrorState error={draft.error} retry={() => void draft.refetch()} />
    );
  if (!file)
    return (
      <Empty title="No browser-editable source is available.">
        Download the starter project to practise locally.
      </Empty>
    );
  return (
    <section
      className="lab-source-workspace"
      aria-label="Permitted source workspace"
    >
      <div className="lab-source-heading">
        <div>
          <FileCode2 size={17} />
          <strong>Permitted source</strong>
        </div>
        <Badge>VERSION {source.data.version}</Badge>
      </div>
      <div className="lab-source-file" title={file.path}>
        <FileCode2 size={15} />
        <span>{file.path}</span>
        <small>editable</small>
      </div>
      {(draft.data?.versionChanged ||
        (buffer && buffer.version !== source.data.version)) && (
        <div className="draft-version">
          Your saved source belongs to an earlier content version. It has been
          preserved. Compare it with the current downloaded starter before
          saving or testing.
        </div>
      )}
      <Suspense fallback={<Loading />}>
        <CodeEditor
          workspaceId={"lab:" + item.id + ":" + source.data.version}
          unavailableReason="This Spring lab requires its versioned project, dependencies, and acceptance tests. Download the starter and run those tests locally; editing this file does not verify a fix."
          value={code}
          onChange={(next) =>
            setBuffer({ code: next, version: source.data.version })
          }
          filename={file.path.split("/").at(-1)}
          language="java"
          ariaLabel="Permitted Java source"
          height="480px"
          statusText="Only this permitted source file is editable. Evaluator tests remain outside this workspace."
        />
      </Suspense>
      <div className="lab-source-actions">
        <button
          type="button"
          className="primary"
          disabled={!user || action.busy || code.length > 100000}
          onClick={async () => {
            const saved = await action.run<Row>(
              "/drafts/" + item.id,
              "PUT",
              { code },
              "Private source draft saved",
            );
            if (saved !== undefined) setBuffer(null);
          }}
        >
          <Save size={15} />
          Save code draft
        </button>
        <a
          className="button"
          href={"/api/labs/" + item.id + "/download?variant=starter"}
        >
          <Download size={15} />
          Local starter project
        </a>
      </div>
      <p className="small muted">
        {user
          ? "Source is private to your account. Saving code does not run the application or tests."
          : "Your edits stay in this browser session. Sign in to save a private account draft."}{" "}
        Hosted verification is unavailable. Run the maintained tests in the
        downloaded project; uploaded results remain SELF_REPORTED.
      </p>
      <FormError
        message={
          code.length > 100000
            ? "Source exceeds 100,000 characters. Shorten it before saving; your edits have been preserved."
            : action.error
        }
      />
    </section>
  );
}
const incidentSteps = [
  "Symptom",
  "Evidence",
  "Hypothesis",
  "Reproduction",
  "Fix",
  "Tests",
  "Explanation",
  "Follow-up",
  "Reflection",
];
export function IncidentRoom() {
  const { user } = useSession();
  const { id = "" } = useParams();
  const q = useQuery({
    queryKey: ["content", user?.id, id],
    queryFn: () => api<Content>("/content/" + id),
  });
  if (q.isPending) return <Loading />;
  if (q.isError)
    return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  return <IncidentDetail key={id + ":" + (user?.id ?? "anon")} item={q.data} />;
}
function IncidentDetail({ item }: { item: Content }) {
  const { user, config } = useSession();
  const action = useAction();
  const labKey = "lab:" + (user?.id ?? "anon") + ":" + item.id;
  const progressHydrated = useRef(false);
  const [progress, setProgress] = useState<Row>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(labKey) ?? "{}");
    } catch {
      return {};
    }
  });
  const [step, setStep] = useState(Number(progress.step ?? 0));
  const stepSelected = useRef(false);
  const selectStep = (next: number) => {
    stepSelected.current = true;
    setStep(next);
  };
  const [dirty, setDirty] = useState(false);
  const [hints, setHints] = useState<Record<number, string>>({});
  const [report, setReport] = useState("");
  const [solution, setSolution] = useState("");
  const p = useQuery({
    queryKey: ["lab", user?.id, item.id],
    queryFn: () => api<Row>("/labs/" + item.id + "/progress"),
    enabled: !!user,
  });
  const attempts = useQuery({
    queryKey: ["attempts", user?.id, item.id],
    queryFn: () => api("/attempts?contentId=" + item.id),
    enabled: !!user,
  });
  const hasPracticeReport = rows(attempts.data).some(
    (attempt) =>
      attempt.provenance === "SELF_REPORTED" ||
      (attempt.provenance === "VERIFIED" &&
        attempt.mode === "SUBMIT" &&
        attempt.status === "ACCEPTED"),
  );
  useEffect(() => {
    if (p.data && !progressHydrated.current) {
      if (!sessionStorage.getItem(labKey)) {
        setProgress(p.data);
        if (!stepSelected.current) setStep(Number(p.data.step ?? 0));
      }
      progressHydrated.current = true;
    }
  }, [p.data, labKey]);
  const change = (key: string, value: string) => {
    setProgress((v) => {
      const next = { ...v, [key]: value, step };
      sessionStorage.setItem(labKey, JSON.stringify(next));
      return next;
    });
    setDirty(true);
  };
  useUnsaved(dirty);
  const save = async () => {
    if (!user) {
      sessionStorage.setItem(labKey, JSON.stringify({ ...progress, step }));
      setDirty(false);
      return;
    }
    const r = await action.run(
      "/labs/" + item.id + "/progress",
      "PUT",
      { ...progress, step },
      "Investigation saved",
    );
    if (r !== undefined) {
      setDirty(false);
      sessionStorage.removeItem(labKey);
    }
  };
  return (
    <>
      <div className="breadcrumbs">
        <Link to="/labs">Incident Labs</Link>
        <ChevronRight size={13} />
        <span>{item.title}</span>
      </div>
      <PageTitle
        eyebrow={`INCIDENT ROOM / VERSION ${item.version}`}
        title={item.title}
        description={item.summary}
        actions={
          <>
            <Badge tone="amber">SCENARIO EVIDENCE</Badge>
            <button
              className="primary"
              disabled={action.busy}
              onClick={() => void save()}
            >
              <Save size={15} />
              {user ? "Save investigation" : "Save for this session"}
            </button>
          </>
        }
      />
      {!user && (
        <div className="notice">
          <FlaskConical size={24} />
          <div>
            <strong>
              Explore freely. Your investigation stays in this browser session.
            </strong>
            <p>
              Create an account, return here, and choose “Attach session
              progress” to keep your notes.
            </p>
          </div>
          <Link className="button" to="/register">
            Create account
          </Link>
        </div>
      )}
      {user && sessionStorage.getItem("lab:anon:" + item.id) && (
        <div className="notice">
          <span>
            Your session investigation is ready to attach to this account.
          </span>
          <button
            onClick={async () => {
              const anonymous = JSON.parse(
                sessionStorage.getItem("lab:anon:" + item.id) ?? "{}",
              );
              const r = await action.run(
                "/labs/" + item.id + "/progress",
                "PUT",
                anonymous,
                "Session investigation attached",
              );
              if (r !== undefined) {
                setProgress(r);
                sessionStorage.removeItem("lab:anon:" + item.id);
              }
            }}
          >
            Attach session progress
          </button>
        </div>
      )}
      <div className="incident-layout">
        <aside className="incident-stepper">
          <div className="eyebrow">THE INVESTIGATION</div>
          {incidentSteps.map((s, i) => (
            <button
              key={s}
              className={step === i ? "active" : ""}
              onClick={() => selectStep(i)}
            >
              <span>{String(i + 1).padStart(2, "0")}</span>
              <div>
                {s}
                <small>
                  {
                    [
                      "Understand the impact",
                      "Follow the clues",
                      "State what you think",
                      "Make it fail reliably",
                      "Change with intent",
                      "Prove the behavior",
                      "Defend your choices",
                      "Add a new constraint",
                      "Keep what you learned",
                    ][i]
                  }
                </small>
              </div>
              {step === i && <ChevronRight size={15} />}
            </button>
          ))}
          <div className="stepper-note">
            <Lock size={16} />
            <p>
              Private by default.
              <br />
              Publish only what you choose.
            </p>
          </div>
        </aside>
        <div className="incident-main">
          <section className="panel incident-evidence">
            <div className="section-heading compact">
              <div className="eyebrow">
                {String(step + 1).padStart(2, "0")} /{" "}
                {incidentSteps[step].toUpperCase()}
              </div>
              <Badge>{item.topic}</Badge>
            </div>
            {step === 0 && (
              <>
                <Markdown>{incidentNarrative(item)}</Markdown>
                <ContentResources resources={item.resources} />
                <div className="notice">
                  <ShieldAlert size={20} />
                  <p>
                    This is an authored fictional support case. The evidence
                    below is static scenario material, not live production
                    telemetry.
                  </p>
                </div>
                <button
                  className="primary"
                  onClick={() => {
                    selectStep(1);
                    if (user)
                      void action.run(
                        "/labs/" + item.id + "/progress",
                        "PUT",
                        { ...progress, step: 1 },
                        "Investigation started",
                      );
                  }}
                >
                  Inspect the evidence <ArrowRight size={15} />
                </button>
              </>
            )}
            {step === 1 && (
              <>
                <h2>Start with what you can observe.</h2>
                {Array.isArray(item.evidence) ? (
                  item.evidence.map((entry: Row, index: number) => (
                    <article className="evidence-card" key={index}>
                      <h3>{entry.label}</h3>
                      <pre className="evidence-block">{entry.text}</pre>
                    </article>
                  ))
                ) : (
                  <JsonBlock value={item.evidence} />
                )}
                <div className="evidence-label">
                  SYNTHETIC SCENARIO EVIDENCE · SAFE FICTIONAL DATA
                </div>
              </>
            )}
            {step === 2 && (
              <>
                <h2>What explains the evidence?</h2>
                <p>
                  A useful hypothesis makes a prediction you can test. Keep your
                  first idea; update it as you learn.
                </p>
                <Field label="Hypothesis notebook">
                  <textarea
                    rows={10}
                    value={progress.hypothesis ?? ""}
                    onChange={(e) => change("hypothesis", e.target.value)}
                    placeholder="I suspect… because… If this is true, I should observe…"
                  />
                </Field>
              </>
            )}
            {step === 3 && (
              <>
                <h2>Make the failure repeatable.</h2>
                <p>
                  Download the versioned starter, read its README and run the
                  stated baseline test. A useful reproduction fails because of
                  the intended bug.
                </p>
                <a
                  className="button primary"
                  href={"/api/labs/" + item.id + "/download?variant=starter"}
                >
                  <Download size={16} />
                  Download starter project
                </a>
                <h3>Permitted changes</h3>
                <JsonBlock value={item.allowedFiles} />
                <h3>Investigation checklist</h3>
                <JsonBlock value={item.steps} />
                <Field label="Reproduction notes">
                  <textarea
                    rows={5}
                    value={progress.reproduction ?? ""}
                    onChange={(e) => change("reproduction", e.target.value)}
                  />
                </Field>
              </>
            )}
            {step === 4 && (
              <>
                <h2>A small change. A clear guarantee.</h2>
                <p>
                  Edit the permitted Java source here, then test your fix in the
                  downloaded project. Keep the evaluator tests untouched.
                </p>
                <IncidentSourceEditor
                  key={item.id + ":" + (user?.id ?? "anon")}
                  item={item}
                />
                <Field label="Fix notes">
                  <textarea
                    rows={6}
                    value={progress.fix ?? ""}
                    onChange={(e) => change("fix", e.target.value)}
                  />
                </Field>
                <button
                  onClick={async () => {
                    const r = await action.run(
                      "/content/" + item.id + "/solution",
                      "GET",
                      undefined,
                      "",
                    );
                    if (r) setSolution(r.solution ?? readable(r));
                  }}
                >
                  <BookOpen size={16} />
                  Review reference approach
                </button>
                {solution && (
                  <>
                    <Markdown>{solution}</Markdown>
                    <a
                      className="button"
                      href={
                        "/api/labs/" + item.id + "/download?variant=reference"
                      }
                    >
                      <Download size={16} />
                      Download reviewed reference project
                    </a>
                    <p className="small muted">
                      Reference material contains the maintained fix. Compare it
                      with your approach after local practice.
                    </p>
                  </>
                )}
              </>
            )}
            {step === 5 && (
              <>
                <h2>Separate a report from a verification.</h2>
                <div className="verification-paths">
                  <div>
                    <Badge>LOCAL PRACTICE</Badge>
                    <h3>Self-reported results</h3>
                    <p>
                      Run the tests locally and record a bounded text report.
                      This cannot create a verified badge.
                    </p>
                    <Field label="Local test report">
                      <textarea
                        rows={6}
                        maxLength={8000}
                        value={report}
                        onChange={(e) => setReport(e.target.value)}
                        placeholder="Command, environment, outcome and limitations…"
                      />
                    </Field>
                    <button
                      disabled={!user || !report.trim() || action.busy}
                      onClick={() =>
                        void action.run(
                          "/attempts",
                          "POST",
                          { contentId: item.id, mode: "SELF_REPORT", report },
                          "Local report saved as SELF_REPORTED",
                        )
                      }
                    >
                      Save self-reported result
                    </button>
                  </div>
                  <div>
                    <Badge tone="amber">TRUSTED VERIFICATION</Badge>
                    <h3>
                      {config?.executionAvailable
                        ? "Isolated evaluation"
                        : "Worker unavailable"}
                    </h3>
                    <p>
                      {config?.executionAvailable
                        ? "The configured worker evaluates permitted source changes against immutable tests."
                        : "Trusted source verification requires the isolated runner deployment. Local reports remain self-reported; no test success is inferred."}
                    </p>
                    <ShieldAlert size={32} />
                  </div>
                </div>
                {rows(attempts.data).map((a) => (
                  <div className="list-row" key={a.id}>
                    <Badge>{a.status}</Badge>
                    <span>{a.provenance ?? a.mode}</span>
                    <small>{a.message}</small>
                  </div>
                ))}
              </>
            )}
            {step === 6 && (
              <>
                <h2>Explain the decision, not just the diff.</h2>
                {[
                  ["rootCause", "Root cause"],
                  ["chosenFix", "Chosen fix"],
                  ["rejectedAlternative", "Rejected alternative and tradeoff"],
                  ["monitoring", "Proposed monitoring"],
                ].map(([key, label]) => (
                  <Field label={label} key={key}>
                    <textarea
                      rows={4}
                      value={progress[key] ?? ""}
                      onChange={(e) => change(key, e.target.value)}
                    />
                  </Field>
                ))}
                <Link to="/interview" className="button">
                  Practise explaining your work <ArrowUpRight size={16} />
                </Link>
                <p className="small muted">
                  A self-reported explanation is learning evidence, not
                  employment certification.
                </p>
                <section
                  className="incident-review"
                  aria-labelledby="incident-review-heading"
                >
                  <h3 id="incident-review-heading">Interview reflection</h3>
                  {hasPracticeReport ? (
                    <>
                      <Badge>SUBJECTIVE SELF-REVIEW</Badge>
                      <p className="small muted">
                        Use these authored questions after fixing the bug
                        locally. Your local report remains SELF_REPORTED; it
                        does not verify a passing fix. This rubric supports your
                        reasoning and produces no automated grade. Test facts
                        remain separate in Tests.
                      </p>
                      <h4>Interview questions</h4>
                      <ol>
                        {item.questions?.map((question) => (
                          <li key={question}>{question}</li>
                        ))}
                      </ol>
                      <h4>Self-review rubric</h4>
                      <ul>
                        {Array.isArray(item.rubric) &&
                          item.rubric
                            .filter(
                              (criterion) => typeof criterion === "string",
                            )
                            .map((criterion) => (
                              <li key={criterion}>{criterion}</li>
                            ))}
                      </ul>
                    </>
                  ) : (
                    <p className="small muted">
                      Record a local practice report in Tests to open the
                      authored interview questions and self-review rubric. Local
                      reports remain SELF_REPORTED and cannot create a verified
                      achievement.
                    </p>
                  )}
                </section>
              </>
            )}
            {step === 7 &&
              (p.data?.followUpUnlocked ? (
                <>
                  <h2>Now change the constraint.</h2>
                  <JsonBlock value={item.followUp} />
                  <p className="small muted">
                    Keep your first solution. The follow-up is a separate
                    reflection and must not overwrite your original explanation.
                    Try it after you have reproduced and fixed the baseline
                    locally.
                  </p>
                  <Field label="Follow-up approach">
                    <textarea
                      rows={9}
                      value={progress.followUp ?? ""}
                      onChange={(e) => change("followUp", e.target.value)}
                    />
                  </Field>
                </>
              ) : (
                <div className="state">
                  <Lock size={28} />
                  <h3>Build on your first solution.</h3>
                  <p>
                    Save a local practice report and explain the root cause and
                    chosen fix before starting the follow-up. Local reports
                    remain SELF_REPORTED.
                  </p>
                  <button onClick={() => selectStep(5)}>
                    Record local results
                  </button>
                </div>
              ))}
            {step === 8 && (
              <>
                <h2>Carry the insight forward.</h2>
                <Field label="What changed in your thinking?">
                  <textarea
                    rows={9}
                    value={progress.reflection ?? ""}
                    onChange={(e) => change("reflection", e.target.value)}
                    placeholder="What would you spot earlier next time? What remains uncertain?"
                  />
                </Field>
                <Link className="button" to="/planner">
                  Plan another practice
                </Link>
              </>
            )}
            <FormError message={action.error} />
          </section>
          <div className="incident-footer">
            <button disabled={step === 0} onClick={() => selectStep(step - 1)}>
              Previous step
            </button>
            <span className="small muted">
              {dirty
                ? "Unsaved changes · save before leaving"
                : "Progress saved on request"}
            </span>
            <button
              className="primary"
              disabled={step === 8}
              onClick={() => selectStep(step + 1)}
            >
              Next step <ArrowRight size={15} />
            </button>
          </div>
        </div>
        <aside className="incident-hints panel">
          <Lightbulb size={23} />
          <h3>One clue at a time.</h3>
          <p>
            Start with a hypothesis. Use a hint when it helps you move forward.
          </p>
          {Array.from({ length: item.hintCount ?? 0 }, (_, i) => (
            <div className="hint" key={i}>
              <button
                disabled={i > 0 && hints[i - 1] === undefined}
                onClick={async () => {
                  const r = await action.run(
                    user
                      ? "/labs/" + item.id + "/hints/" + i
                      : "/content/" + item.id + "/hints/" + i,
                    user ? "POST" : "GET",
                    undefined,
                    "Hint revealed",
                  );
                  if (r) setHints((v) => ({ ...v, [i]: r.hint }));
                }}
              >
                <Lightbulb size={14} />
                Hint {i + 1}
                {hints[i] !== undefined && <CheckCircle2 size={13} />}
              </button>
              {hints[i] !== undefined && <Markdown>{hints[i]}</Markdown>}
            </div>
          ))}
          <div className="small muted">
            Hints used are recorded in your account when signed in.
          </div>
          <hr />
          <FileCode2 size={22} />
          <h4>Local setup</h4>
          <p className="small">
            Use the starter README for Java 21, build commands and fixture
            requirements.
          </p>
          <a href={"/api/labs/" + item.id + "/download?variant=starter"}>
            Starter download <Download size={14} />
          </a>
        </aside>
      </div>
    </>
  );
}
