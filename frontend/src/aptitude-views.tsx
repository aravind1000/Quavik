import { useId } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileQuestion,
  Flag,
  Layers3,
  LockKeyhole,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { FormError, Markdown } from "./ui";
import {
  aptitudeSections,
  type AptitudeCatalogueViewProps,
  type AptitudeContextNavigationProps,
  type AptitudeSet,
  type AptitudeSetOverviewViewProps,
  type AptitudeSessionQuestion,
  type AptitudeWorkspaceViewProps,
} from "./aptitude-types";
import "./aptitude-workflow.css";

function minutes(seconds: number) {
  return Math.ceil(Math.max(0, seconds) / 60);
}
function clock(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return [
    Math.floor(value / 3600),
    Math.floor((value % 3600) / 60),
    value % 60,
  ].map((part) => String(part).padStart(2, "0"));
}
function SetButtons({
  sets,
  onOpen,
}: {
  sets: AptitudeSet[];
  onOpen: (set: AptitudeSet) => void;
}) {
  return sets.length ? (
    <div className="aw-set-buttons">
      {sets.map((set, index) => (
        <button
          type="button"
          key={set.id}
          aria-label={`Open ${set.title}`}
          title={`${set.title} · ${set.questionCount} questions`}
          onClick={() => onOpen(set)}
        >
          {index + 1}
          {set.progress?.completedAttempts ? (
            <Check size={11} aria-hidden="true" />
          ) : null}
        </button>
      ))}
    </div>
  ) : (
    <span className="aw-muted">None published</span>
  );
}

export function AptitudeCatalogueView({
  track,
  mode,
  query,
  authenticated,
  dailyTasks,
  plannerState = "ready",
  onMode,
  onSearch,
  onOpenSet,
  onOpenResource,
}: AptitudeCatalogueViewProps) {
  const titleId = useId();
  const completed = authenticated ? track.completedCount : null;
  return (
    <div className="aptitude-workflow aw-catalogue">
      <div className="aw-catalogue-layout">
        <section className="aw-catalogue-main" aria-labelledby={titleId}>
          <header className="aw-page-heading">
            <div className="aw-catalogue-intro">
              <span className="aw-eyebrow">Practice / {track.title}</span>
              <h1 id={titleId}>{track.title}</h1>
              <p>{track.description}</p>
            </div>
            <div
              className="aw-track-progress"
              aria-label="Aptitude question progress"
            >
              <span className="aw-progress-label">Your progress</span>
              <div className="aw-progress-total">
                <strong>{completed ?? "—"}</strong>
                <span> / {track.questionCount}</span>
              </div>
              {completed !== null && (
                <progress
                  aria-label="Recorded question completion"
                  value={completed}
                  max={Math.max(1, track.questionCount)}
                />
              )}
              <small>
                Unique questions answered correctly at the current version.
                Knowledge checks are separate from verified coding completion.
              </small>
              {completed === null && (
                <Link to="/login">Sign in to track progress</Link>
              )}
            </div>
          </header>
          <div className="aw-catalogue-toolbar">
            {authenticated && (
              <Link
                className="aw-text-link"
                to={`/aptitude/${track.section.toLowerCase()}?history=1`}
              >
                Your attempts
              </Link>
            )}
            <div className="aw-mode-buttons" aria-label="Aptitude views">
              {(
                [
                  ["resources", "Cheat sheet", BookOpen],
                  ["practice", "Practice", Layers3],
                  ["mocks", "Mocks", Clock3],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => onMode(id)}
                >
                  <Icon size={14} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
            <label className="aw-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search aptitude topics"
                placeholder="Find a topic"
                value={query}
                maxLength={100}
                onChange={(event) => onSearch(event.target.value)}
              />
            </label>
          </div>
          <p className="aw-mode-description">
            {mode === "resources"
              ? "Review an authored resource, then put the idea into practice."
              : mode === "practice"
                ? "Choose a practice set for feedback after each answer you check."
                : "Choose a mock test. Answers and solutions appear after submission."}
          </p>
          <div
            className="aw-topic-table-scroll"
            role="region"
            aria-label="Aptitude topics and sets"
            tabIndex={0}
          >
            <table className={`aw-topic-table mode-${mode}`}>
              <caption className="sr-only">
                Published topics with their actual resources, practice sets and
                mock tests.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Topic</th>
                  <th scope="col">Resources</th>
                  <th scope="col">Practice sets</th>
                  <th scope="col">Mock tests</th>
                </tr>
              </thead>
              <tbody>
                {track.topics.map((topic, index) => (
                  <tr key={topic.id}>
                    <th scope="row">
                      <div className="aw-topic-label">
                        <span className="aw-topic-number">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <div>
                          <strong>{topic.title}</strong>
                          <small>
                            {topic.questionCount}{" "}
                            {topic.questionCount === 1
                              ? "question"
                              : "questions"}
                            {authenticated && topic.completedCount !== null
                              ? ` · ${topic.completedCount} completed`
                              : ""}
                          </small>
                        </div>
                      </div>
                    </th>
                    <td>
                      {topic.resourceMarkdown.trim() ? (
                        <button
                          className="aw-resource-button"
                          type="button"
                          aria-label={`Resources for ${topic.title}`}
                          onClick={() => onOpenResource(topic)}
                        >
                          <BookOpen size={17} aria-hidden="true" />
                          <span className="sr-only">Read resource</span>
                        </button>
                      ) : (
                        <span className="aw-muted">Not published</span>
                      )}
                    </td>
                    <td>
                      <SetButtons
                        sets={topic.sets.filter(
                          (set) => set.mode === "PRACTICE",
                        )}
                        onOpen={onOpenSet}
                      />
                    </td>
                    <td>
                      <SetButtons
                        sets={topic.sets.filter((set) => set.mode === "MOCK")}
                        onOpen={onOpenSet}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!track.topics.length && (
              <div className="aw-empty">
                <Search size={23} aria-hidden="true" />
                <h2>No topics match this search.</h2>
                <p>Try another topic or clear the search.</p>
                {query && (
                  <button type="button" onClick={() => onSearch("")}>
                    Clear topic search
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
        <aside
          className="aw-catalogue-rail"
          aria-label="Aptitude study resources"
        >
          <section className="aw-panel aw-pack-card">
            <span className="aw-eyebrow">
              <ShieldCheck size={13} aria-hidden="true" /> Engineering practice
            </span>
            <h2>Put your reasoning to work.</h2>
            <p>
              Investigate fictional incidents and explain the tradeoffs behind a
              fix.
            </p>
            <Link className="button" to="/pricing">
              Explore learning packs
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          </section>
          <section
            className="aw-panel aw-planner-card"
            aria-labelledby="aw-planner-title"
          >
            <div className="aw-panel-heading">
              <CalendarDays size={17} aria-hidden="true" />
              <h2 id="aw-planner-title">Daily planner</h2>
            </div>
            {!authenticated ? (
              <>
                <p>Keep your scheduled learning and available time together.</p>
                <Link className="button primary" to="/login">
                  Sign in to plan
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </>
            ) : plannerState === "loading" ? (
              <p role="status">Loading today’s plan…</p>
            ) : plannerState === "unavailable" ? (
              <>
                <p>Today’s plan is unavailable.</p>
                <Link className="button" to="/planner">
                  Open planner
                </Link>
              </>
            ) : dailyTasks.length ? (
              <>
                <ul>
                  {dailyTasks.map((task) => (
                    <li key={task.id}>
                      <span
                        className={
                          task.completed ? "aw-task-done" : "aw-task-pending"
                        }
                      >
                        {task.completed ? (
                          <Check size={12} aria-hidden="true" />
                        ) : null}
                      </span>
                      <Link to={task.href}>{task.title}</Link>
                      <span className="sr-only">
                        {task.completed ? "Completed" : "Pending"}
                      </span>
                    </li>
                  ))}
                </ul>
                <Link className="aw-text-link" to="/planner">
                  Open your plan
                  <ArrowUpRight size={13} aria-hidden="true" />
                </Link>
              </>
            ) : (
              <>
                <p>No tasks scheduled for today.</p>
                <Link className="button" to="/planner">
                  Build your plan
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </>
            )}
          </section>
          <section className="aw-panel aw-resource-note">
            <BookOpen size={18} aria-hidden="true" />
            <h2>Read, reason, revisit.</h2>
            <p>
              Every topic links to its authored learning resource. Solutions
              explain an answer after the appropriate check.
            </p>
            <small>No video is required to complete these activities.</small>
          </section>
        </aside>
      </div>
    </div>
  );
}

export function AptitudeContextNavigation({
  section,
  topic,
  sets,
  currentSetId,
  onBack,
  onOpenSet,
  onOpenResource,
}: AptitudeContextNavigationProps) {
  const label =
    aptitudeSections.find((item) => item.id === section)?.label ?? "Aptitude";
  return (
    <nav
      className="aptitude-context-navigation"
      aria-label="Aptitude topic navigation"
    >
      <button className="aw-context-back" type="button" onClick={onBack}>
        <ArrowLeft size={15} aria-hidden="true" />
        Back to topics
      </button>
      <div className="aw-context-heading">
        <span>{label}</span>
        <h2>{topic?.title ?? "Topic practice"}</h2>
      </div>
      <button
        type="button"
        className="aw-context-resource"
        onClick={onOpenResource}
        disabled={!topic?.resourceMarkdown.trim()}
      >
        <BookOpen size={15} aria-hidden="true" />
        Resources
        <ArrowUpRight size={12} aria-hidden="true" />
      </button>
      {(
        [
          ["PRACTICE", "Practice sets"],
          ["MOCK", "Mock tests"],
        ] as const
      ).map(([mode, title]) => (
        <section className="aw-context-group" key={mode}>
          <h3>{title}</h3>
          {sets.some((set) => set.mode === mode) ? (
            <ul>
              {sets
                .filter((set) => set.mode === mode)
                .map((set) => (
                  <li key={set.id}>
                    <button
                      type="button"
                      aria-current={
                        set.id === currentSetId ? "page" : undefined
                      }
                      onClick={() => onOpenSet(set)}
                    >
                      <FileQuestion size={14} aria-hidden="true" />
                      <span>
                        {set.title}
                        <small>{set.questionCount} questions</small>
                      </span>
                      {set.progress?.completedAttempts ? (
                        <Check size={12} aria-hidden="true" />
                      ) : null}
                    </button>
                  </li>
                ))}
            </ul>
          ) : (
            <p>No published {title.toLowerCase()}.</p>
          )}
        </section>
      ))}
    </nav>
  );
}

export function AptitudeSetOverviewView({
  set,
  authenticated,
  busy,
  error,
  onStart,
  onResume,
}: AptitudeSetOverviewViewProps) {
  const isMock = set.mode === "MOCK";
  return (
    <div className="aptitude-workflow aw-set-overview">
      <header className="aw-page-heading">
        <span className="aw-eyebrow">
          {set.topicTitle} / {isMock ? "Mock test" : "Practice set"}
        </span>
        <h1>{set.title}</h1>
        <p>{set.description}</p>
      </header>
      <section
        className="aw-panel aw-set-introduction"
        aria-label="Set overview"
      >
        <div className="aw-set-intro-copy">
          <span className="aw-set-symbol">
            <FileQuestion size={29} strokeWidth={1.5} aria-hidden="true" />
          </span>
          <div>
            <h2>
              {isMock
                ? "A focused test of your reasoning."
                : "Make room for a little practice."}
            </h2>
            <p>
              {isMock
                ? "Work through the questions at your own pace within the active time limit. Submit to see your result and solutions."
                : "Choose an answer, check your reasoning, and study the explanation before moving on."}
            </p>
          </div>
        </div>
        <div className="aw-set-start">
          {authenticated ? (
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={onResume ?? onStart}
            >
              {busy
                ? "Opening attempt…"
                : onResume
                  ? "Resume test"
                  : isMock
                    ? "Start mock"
                    : "Start practising"}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          ) : (
            <Link className="button primary" to="/login">
              Sign in to start
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
          <span>
            Your results are knowledge checks, not coding verification.
          </span>
        </div>
        <FormError message={error ?? ""} />
      </section>
      <div className="aw-set-facts" aria-label="Set facts">
        <section className="aw-panel">
          <FileQuestion size={18} aria-hidden="true" />
          <strong>{set.questionCount}</strong>
          <h2>Questions</h2>
          <p>From the authored topic pool.</p>
        </section>
        <section className="aw-panel">
          <Clock3 size={18} aria-hidden="true" />
          <strong>{minutes(set.durationSeconds)} min</strong>
          <h2>Active time limit</h2>
          <p>The clock stops while paused.</p>
        </section>
        <section className="aw-panel">
          <BookOpen size={18} aria-hidden="true" />
          <strong>{isMock ? "After submission" : "After each check"}</strong>
          <h2>Answers &amp; solutions</h2>
          <p>
            {isMock
              ? "Feedback stays hidden until you submit."
              : "Checking an answer locks that choice."}
          </p>
        </section>
      </div>
      <section className="aw-panel aw-instructions">
        <h2>Before you begin</h2>
        <ol>
          <li>
            Choose one answer for each question. You can navigate between
            questions.
          </li>
          <li>
            {isMock
              ? "Your choices are saved without revealing correctness. Submit the test to see feedback."
              : "Use Check answer when you are ready. A checked answer cannot be changed in this attempt."}
          </li>
          <li>
            Active time continues between visits. Pause explicitly before
            leaving to stop the clock, then resume before changing answers or
            submitting.
          </li>
          <li>
            The active time limit is {minutes(set.durationSeconds)} minutes.
            Your test submits when it is reached.
          </li>
          <li>
            You may submit with unanswered questions; they are recorded as
            unanswered.
          </li>
          <li>
            Retakes create a separate attempt and preserve earlier results.
          </li>
        </ol>
        {set.reusesQuestionPool && (
          <p className="aw-pool-note">
            <Layers3 size={15} aria-hidden="true" />
            This set reuses the topic’s authored question pool. A new attempt
            does not add new unique questions.
          </p>
        )}
      </section>
    </div>
  );
}

function questionState(question: AptitudeSessionQuestion, reveal: boolean) {
  if (reveal && question.feedback)
    return question.selected === null
      ? "Not answered"
      : question.feedback.correct
        ? "Correct"
        : "Incorrect";
  return question.selected === null ? "Not answered" : "Answered";
}

export function AptitudeWorkspaceView({
  session,
  currentIndex,
  elapsedSeconds,
  busy,
  error,
  onSelect,
  onCheck,
  onNavigate,
  onPause,
  onResume,
  onRetake,
  onSubmit,
}: AptitudeWorkspaceViewProps) {
  const guidanceId = useId();
  const index = Number.isInteger(currentIndex)
    ? Math.max(0, Math.min(currentIndex, session.questions.length - 1))
    : 0;
  const question = session.questions[index];
  const complete = session.status === "COMPLETED";
  const paused = session.status === "PAUSED";
  const isMock = session.mode === "MOCK";
  const feedback =
    question && (!isMock || complete) ? question.feedback : undefined;
  const answerLocked = busy || paused || complete || Boolean(question?.checked);
  const time = clock(elapsedSeconds);
  const remaining = clock(
    Math.max(0, session.durationSeconds - elapsedSeconds),
  );
  const reveal = !isMock || complete;
  return (
    <div className="aptitude-workflow aw-workspace">
      <p className="aw-evidence-note">
        Set edition {session.setVersion}. Question versions and recorded answers
        are retained with this attempt.
      </p>
      <div className="aw-workspace-layout">
        <div className="aw-question-column">
          {complete && session.result && (
            <section
              className="aw-panel aw-test-results"
              aria-label="Test results"
            >
              <div>
                <span className="aw-eyebrow">Attempt completed</span>
                <h1>Your test result</h1>
                <p>
                  Server-graded knowledge check · not verified coding
                  acceptance.
                </p>
              </div>
              <strong className="aw-result-score">
                {session.result.correct}
                <span> / {session.result.total}</span>
              </strong>
              <dl>
                <div>
                  <dt>Correct</dt>
                  <dd>{session.result.correct}</dd>
                </div>
                <div>
                  <dt>Incorrect</dt>
                  <dd>
                    {Math.max(
                      0,
                      session.result.total -
                        session.result.correct -
                        session.result.unanswered,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Unanswered</dt>
                  <dd>{session.result.unanswered}</dd>
                </div>
              </dl>
            </section>
          )}
          <section
            className="aw-panel aw-question-card"
            aria-label="Current aptitude question"
          >
            {question ? (
              <>
                <header className="aw-question-meta">
                  <span>
                    Question {index + 1} of {session.questions.length}
                  </span>
                  <span>
                    {isMock ? "Mock test" : "Practice"} · {question.difficulty}
                  </span>
                </header>
                <h2 className="aw-question-heading" tabIndex={-1}>
                  {question.title}
                </h2>
                <Markdown>{question.prompt}</Markdown>
                <fieldset
                  className="aw-answer-options"
                  aria-describedby={guidanceId}
                  disabled={answerLocked}
                >
                  <legend>Choose one answer</legend>
                  {question.options.map((option, optionIndex) => {
                    const chosen = question.selected === optionIndex;
                    const correct = feedback?.answer === optionIndex;
                    const incorrect = Boolean(
                      feedback && chosen && !feedback.correct,
                    );
                    return (
                      <label
                        key={optionIndex}
                        className={`aw-answer-row${chosen ? " is-chosen" : ""}${correct ? " is-correct" : ""}${incorrect ? " is-incorrect" : ""}`}
                      >
                        <input
                          type="radio"
                          name={`answer-${session.id}-${question.id}`}
                          checked={chosen}
                          onChange={() => onSelect(optionIndex)}
                        />
                        <span className="aw-answer-letter">
                          {String.fromCharCode(65 + optionIndex)}
                        </span>
                        <span className="aw-answer-text">{option}</span>
                        {correct ? (
                          <span className="aw-answer-outcome">
                            <CheckCircle2 size={16} aria-hidden="true" />
                            Correct answer
                          </span>
                        ) : incorrect ? (
                          <span className="aw-answer-outcome">
                            <X size={16} aria-hidden="true" />
                            Incorrect answer
                          </span>
                        ) : chosen ? (
                          <span className="aw-answer-outcome">Selected</span>
                        ) : null}
                      </label>
                    );
                  })}
                </fieldset>
                <p className="aw-answer-guidance" id={guidanceId}>
                  {busy
                    ? "Updating this attempt…"
                    : error
                      ? "Resolve the displayed error before relying on your latest change being saved."
                      : paused
                        ? "This test is paused. Resume to change or check an answer."
                        : complete
                          ? "This attempt is complete. You can review its answers and solutions."
                          : question.selected === null
                            ? "Choose one answer before checking this question."
                            : question.checked
                              ? "This answer is locked after checking. You can still review the explanation."
                              : isMock
                                ? "Your answer is saved without revealing feedback until submission."
                                : "Your choice is saved. Check answer when you are ready to see feedback."}
                </p>
                {feedback && (
                  <p
                    className={`aw-feedback ${feedback.correct ? "is-correct" : "is-incorrect"}`}
                    role="status"
                  >
                    {feedback.correct ? (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    ) : (
                      <X size={16} aria-hidden="true" />
                    )}
                    {question.selected === null
                      ? "No answer was submitted for this question."
                      : feedback.correct
                        ? "Correct. Review the reasoning below."
                        : "That answer was incorrect. Review the reasoning below."}
                  </p>
                )}
                {feedback?.explanation.trim() && (
                  <details className="aw-solution">
                    <summary>
                      <BookOpen size={15} aria-hidden="true" />
                      Detailed solution
                      <ChevronDown size={15} aria-hidden="true" />
                    </summary>
                    <Markdown>{feedback.explanation}</Markdown>
                  </details>
                )}
              </>
            ) : (
              <div className="aw-empty">
                <h2>No questions are available in this attempt.</h2>
                <p>Return to the topic and open a published set.</p>
              </div>
            )}
            <FormError message={error ?? ""} />
            <div className="aw-workspace-actions">
              <div>
                <button
                  type="button"
                  disabled={busy || index === 0}
                  onClick={() => onNavigate(index - 1)}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={busy || index >= session.questions.length - 1}
                  onClick={() => onNavigate(index + 1)}
                >
                  Next
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>
              <div>
                {!complete && !isMock && (
                  <button
                    className="button primary"
                    type="button"
                    disabled={
                      busy ||
                      paused ||
                      !question ||
                      question.selected === null ||
                      question.checked
                    }
                    onClick={onCheck}
                  >
                    Check answer
                    <Check size={14} aria-hidden="true" />
                  </button>
                )}
                {!complete && (
                  <button
                    type="button"
                    disabled={busy || paused || !question}
                    onClick={onSubmit}
                  >
                    <Flag size={14} aria-hidden="true" />
                    Submit test
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
        <aside
          className="aw-attempt-rail"
          aria-label="Test timer and navigation"
        >
          <section className="aw-panel aw-timer-card">
            <h2>Elapsed time</h2>
            <div
              className="aw-clock"
              role="timer"
              aria-live="off"
              aria-label={`Elapsed ${time[0]} hours ${time[1]} minutes ${time[2]} seconds`}
            >
              {time.map((part, i) => (
                <div key={i}>
                  <strong>{part}</strong>
                  <small>{["HOURS", "MINUTES", "SECONDS"][i]}</small>
                </div>
              ))}
            </div>
            <p className="aw-time-limit">
              Active time limit: {minutes(session.durationSeconds)} min
              <br />
              <span>
                {remaining.join(":")} remaining
                {paused ? " · paused" : complete ? " · completed" : ""}
              </span>
            </p>
            <div className="aw-timer-actions">
              {complete ? (
                <button type="button" disabled={busy} onClick={onRetake}>
                  <RotateCcw size={14} aria-hidden="true" />
                  Retake test
                </button>
              ) : paused ? (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy}
                  onClick={onResume}
                >
                  <Play size={14} aria-hidden="true" />
                  Resume test
                </button>
              ) : (
                <button type="button" disabled={busy} onClick={onPause}>
                  <Pause size={14} aria-hidden="true" />
                  Pause test
                </button>
              )}
            </div>
          </section>
          <section
            className="aw-panel aw-question-palette"
            aria-labelledby="aw-palette-title"
          >
            <h2 id="aw-palette-title">Question palette</h2>
            <div className="aw-palette-buttons">
              {session.questions.map((item, itemIndex) => {
                const state = questionState(item, reveal);
                return (
                  <button
                    type="button"
                    key={item.id}
                    aria-label={`Question ${itemIndex + 1}: ${state}`}
                    aria-current={itemIndex === index ? "step" : undefined}
                    className={`state-${state.toLowerCase().replaceAll(" ", "-")}`}
                    disabled={busy}
                    onClick={() => onNavigate(itemIndex)}
                  >
                    {itemIndex + 1}
                  </button>
                );
              })}
            </div>
            <ul className="aw-palette-legend">
              {["Not answered", "Answered", "Correct", "Incorrect"].map(
                (state) => (
                  <li key={state}>
                    <span
                      className={`state-${state.toLowerCase().replaceAll(" ", "-")}`}
                    />
                    {state}
                  </li>
                ),
              )}
            </ul>
            <p>
              {session.answeredCount} of {session.questions.length} answered
              {!isMock ? ` · ${session.checkedCount} checked` : ""}
            </p>
          </section>
          <p className="aw-evidence-note">
            <LockKeyhole size={13} aria-hidden="true" />
            Answers and timing belong to this saved attempt. Local progress is
            not a verified coding result.
          </p>
        </aside>
      </div>
    </div>
  );
}
