import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Code2,
  Database,
  FlaskConical,
  GraduationCap,
  Info,
  Layers3,
  ListChecks,
  Mic,
  Shield,
} from "lucide-react";
import { api } from "./api";
import type { Content, Page, Row } from "./types";
import { rows } from "./types";
import { Badge, Empty, ErrorState, Loading, useSession } from "./ui";
import { CampaignCards, DailyChallenge } from "./site-content";
import { DashboardPins, DailyPractice } from "./discovery";
import {
  dashboardLearningHref,
  dashboardRecommendation,
  dashboardSubjectCards,
  plannedTaskCards,
  publishedProgressSummary,
} from "./dashboard-model";
import "./dashboard-layout.css";

const subjectIcons = {
  DSA: Code2,
  SQL: Database,
  DESIGN: Layers3,
  INCIDENT: FlaskConical,
};

function ProgressOverview({
  data,
  authenticated,
}: {
  data: Row;
  authenticated: boolean;
}) {
  const summary = publishedProgressSummary(data, authenticated);
  const circumference = 2 * Math.PI * 53;
  return (
    <section
      className="panel dashboard-progress-card"
      aria-labelledby="dashboard-progress-title"
    >
      <div className="section-heading compact dashboard-rail-heading">
        <h2 id="dashboard-progress-title">Learning progress</h2>
        <details className="dashboard-progress-help">
          <summary aria-label="How progress is counted">
            <Info size={15} />
          </summary>
          <p className="small muted">{summary.explanation}</p>
        </details>
      </div>
      <div className="dashboard-progress-overview">
        <div className="dashboard-progress-ring">
          <svg
            viewBox="0 0 128 128"
            role="img"
            aria-label={
              summary.known
                ? `${summary.completed} of ${summary.total} published items have saved completion records`
                : authenticated
                  ? "Progress unavailable"
                  : "Sign in to see your learning progress"
            }
          >
            <circle
              cx="64"
              cy="64"
              r="53"
              fill="none"
              stroke="var(--line)"
              strokeWidth="7"
            />
            {summary.known && (
              <circle
                cx="64"
                cy="64"
                r="53"
                fill="none"
                stroke="var(--success)"
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={
                  circumference * (1 - (summary.percent ?? 0) / 100)
                }
                transform="rotate(-90 64 64)"
              />
            )}
          </svg>
          <div className="dashboard-ring-label">
            <h2>{summary.completed ?? "—"}</h2>
            <span className="small muted">
              {summary.known ? `/ ${summary.total}` : "Your progress"}
            </span>
          </div>
        </div>
        <dl className="dashboard-progress-legend">
          <div>
            <dt>Completed</dt>
            <dd>{summary.completed ?? "—"}</dd>
          </div>
          <div>
            <dt>Remaining</dt>
            <dd>{summary.remaining ?? "—"}</dd>
          </div>
          <div>
            <dt>Topics</dt>
            <dd>{summary.known ? summary.topics.length : "—"}</dd>
          </div>
        </dl>
      </div>
      <p className="small muted dashboard-progress-caption">
        {summary.known
          ? "Saved completion records for published exercises, including self-marks."
          : authenticated
            ? "Your saved progress could not be summarized. Try refreshing the page."
            : "Sign in to see your own activity."}
      </p>

      <Link
        className="dashboard-inline-link"
        to={authenticated ? "/prep" : "/login"}
      >
        {authenticated ? "View your roadmap" : "Sign in to track progress"}
        <ArrowUpRight size={14} />
      </Link>
    </section>
  );
}

function DailyProblem() {
  const query = useQuery({
    queryKey: ["daily-challenge"],
    queryFn: () =>
      api<{ date: string; item: Content | null }>("/daily-challenge"),
    staleTime: 15000,
  });
  if (query.isPending)
    return (
      <section
        className="panel dashboard-daily-loading"
        aria-label="Daily practice"
      >
        <Loading />
      </section>
    );
  if (query.isError)
    return (
      <section className="panel">
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      </section>
    );
  return query.data.item ? <DailyChallenge compact /> : <DailyPractice />;
}

function DailyPlanner({
  data,
  catalogue,
}: {
  data: Row;
  catalogue: Content[];
}) {
  const { user } = useSession();
  const tasks = plannedTaskCards(data.todayTasks, catalogue);
  return (
    <section
      className="panel dashboard-focus-card dashboard-daily-planner"
      aria-labelledby="dashboard-planner-title"
    >
      <div className="section-heading compact dashboard-rail-heading">
        <h2 id="dashboard-planner-title">Daily planner</h2>
        <Link to="/planner" aria-label="Open daily planner">
          <ArrowUpRight size={15} />
        </Link>
      </div>
      {tasks.length ? (
        <ul className="dashboard-today-tasks">
          {tasks.map((task) => (
            <li key={task.id}>
              <Link className="dashboard-task-row" to={task.href}>
                <span className="task-check" aria-hidden="true" />
                <span>
                  <strong>{task.title}</strong>
                  <small>
                    {task.minutes !== null
                      ? `${task.minutes} min`
                      : "Open planner for details"}
                    {!task.contentAvailable && " · Review this task"}
                  </small>
                </span>
                <ChevronRight size={15} />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="focus-empty">
          <span className="focus-empty-icon">
            <ListChecks size={25} />
          </span>
          <h3>{user ? "No tasks for today" : "Make room for practice"}</h3>
          <p>
            {user
              ? "Add a task to your plan and it will appear here."
              : "Sign in to keep a study plan that fits your week."}
          </p>
        </div>
      )}
      <Link className="button dashboard-add-task" to="/planner">
        <CalendarDays size={15} />
        {tasks.length ? "Manage today's tasks" : "Add tasks"}
      </Link>
    </section>
  );
}

export default function Dashboard() {
  const { user } = useSession();
  const query = useQuery({
    queryKey: ["dashboard", user?.id],
    queryFn: () => api<Row>("/dashboard"),
    enabled: !!user,
  });
  const catalogue = useQuery({
    queryKey: ["dashboard-catalogue", user?.id ?? "visitor"],
    queryFn: () => api<Page<Content>>("/catalogue?size=100"),
  });
  if (user && query.isPending) return <Loading />;
  if (user && query.isError)
    return (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  const data = query.data ?? {};
  const items = catalogue.data?.items ?? [];
  const recommendation = dashboardRecommendation(data.nextContent, items, {
    authenticated: !!user,
  });
  const subjectCards = dashboardSubjectCards(catalogue.data);
  const progress = publishedProgressSummary(data, !!user);
  const attempts = rows(data.recentAttempts);

  return (
    <div className="dashboard-page dashboard-layout">
      <div className="dashboard-main-column" id="dashboard-main-column">
        <header className="dashboard-welcome dashboard-greeting">
          <div className="dashboard-welcome-copy">
            <h1>
              {user ? (
                <>
                  Good to see you,{" "}
                  <span>{user.displayName.split(" ")[0]}.</span>
                </>
              ) : (
                <>
                  Make space for <span>better thinking.</span>
                </>
              )}
            </h1>
            <p>A little focused practice. A deeper understanding.</p>
          </div>
        </header>
        <DashboardPins data={data} />
        <section
          className="panel dashboard-planner-banner"
          aria-labelledby="dashboard-plan-heading"
        >
          <div>
            <span className="eyebrow">
              <CalendarDays size={14} /> YOUR STUDY PLANNER
            </span>
            <h2 id="dashboard-plan-heading">
              Know what comes next.
              <br />
              Adjust as your week changes.
            </h2>
          </div>
          <div className="dashboard-planner-actions">
            {user && (
              <span className="small muted">
                {Math.floor((data.focusSecondsToday ?? 0) / 60)} min recorded
                focus today · {user.timezone}
              </span>
            )}
            <Link className="button primary" to="/planner">
              Open your plan <ArrowRight size={16} />
            </Link>
            <Link className="dashboard-inline-link" to="/focus">
              Start a focus session <Clock3 size={14} />
            </Link>
          </div>
        </section>
        <CampaignCards placement="DASHBOARD" />
        <section
          className="dashboard-popular-topics"
          aria-labelledby="dashboard-topics-title"
        >
          <div className="dashboard-layout-section-heading">
            <h2 id="dashboard-topics-title">Explore popular topics</h2>
            <span className="dashboard-heading-rule" aria-hidden="true" />
          </div>
          {catalogue.isError ? (
            <ErrorState
              error={catalogue.error}
              retry={() => void catalogue.refetch()}
            />
          ) : (
            <div className="dashboard-topic-grid">
              {subjectCards.map((subject) => {
                const Icon =
                  subjectIcons[subject.kind as keyof typeof subjectIcons] ??
                  BookOpen;
                return (
                  <article
                    className="panel dashboard-topic-card"
                    key={subject.kind}
                  >
                    <div className="dashboard-topic-title">
                      <span className="subject-shortcut-icon">
                        <Icon size={23} />
                      </span>
                      <h3>{subject.title}</h3>
                    </div>
                    <div className="dashboard-topic-metadata">
                      <span>
                        <BookOpen size={13} />
                        {subject.itemCount === null
                          ? "Loading published topics…"
                          : `${subject.itemCount} ${subject.catalogueComplete ? "published items" : "items shown"}`}
                      </span>
                      <span>
                        <Clock3 size={13} />
                        {subject.durationKnown && subject.minutes !== null
                          ? `${subject.minutes} min estimated`
                          : "Practise at your pace"}
                      </span>
                    </div>
                    <Link className="button" to={subject.href}>
                      Explore <ArrowRight size={14} />
                    </Link>
                  </article>
                );
              })}
            </div>
          )}
        </section>
        <section
          className="dashboard-interview-tools"
          aria-labelledby="dashboard-interview-title"
        >
          <div className="dashboard-layout-section-heading">
            <h2 id="dashboard-interview-title">
              Build your interview practice
            </h2>
            <span className="dashboard-heading-rule" aria-hidden="true" />
          </div>
          <div className="dashboard-tool-grid">
            <article className="panel dashboard-tool-card">
              <div className="dashboard-topic-title">
                <span className="subject-shortcut-icon">
                  <Mic size={23} />
                </span>
                <div>
                  <h3>Interview studio</h3>
                  <p>
                    Practise explaining your approach, then reflect on the
                    tradeoffs.
                  </p>
                </div>
              </div>
              <Link className="button" to="/interview">
                Start an interview <ArrowRight size={14} />
              </Link>
            </article>
            <article className="panel dashboard-tool-card">
              <div className="dashboard-topic-title">
                <span className="subject-shortcut-icon">
                  <FlaskConical size={23} />
                </span>
                <div>
                  <h3>Investigate a real pattern</h3>
                  <p>
                    Follow fictional evidence through The Last Seat incident.
                  </p>
                </div>
              </div>
              <Link className="button" to="/labs/the-last-seat">
                Open the incident <ArrowRight size={14} />
              </Link>
            </article>
          </div>
        </section>
        <section
          className="panel dashboard-next-card dashboard-continue-card"
          aria-labelledby="dashboard-next-title"
        >
          <div>
            <span className="eyebrow">YOUR NEXT GOOD QUESTION</span>
            <h2 id="dashboard-next-title">
              {recommendation?.item.title ??
                (user
                  ? "Choose your next challenge"
                  : "Your next step starts with curiosity.")}
            </h2>
            <p>
              {recommendation?.item.summary ??
                "Explore the roadmap at your own pace. Prerequisites guide the way."}
            </p>
            {recommendation && (
              <div className="next-content-meta">
                <span>{recommendation.item.topic}</span>
                <span>{recommendation.item.minutes} min</span>
                <span>{recommendation.item.kind.toLowerCase()}</span>
              </div>
            )}
          </div>
          <Link className="button primary" to={recommendation?.href ?? "/prep"}>
            {recommendation ? "Continue learning" : "Explore the roadmap"}
            <ArrowRight size={16} />
          </Link>
        </section>
        {!user && (
          <div className="notice dashboard-guest-notice">
            <GraduationCap size={22} />
            <div>
              <strong>A fresh workspace is waiting.</strong>
              <p>
                Sign in to see your actual activity and keep your work between
                visits.
              </p>
            </div>
            <Link className="button primary" to="/register">
              Create account <ArrowRight size={15} />
            </Link>
          </div>
        )}
        <section
          className="dashboard-metrics metrics-grid"
          aria-label="Your actual learning activity"
        >
          {[
            {
              label: "Completed learning items",
              value: data.completed ?? 0,
              detail: "Self-marked, check-passed or verified",
              Icon: Check,
            },
            {
              label: "Verified coding passes",
              value: data.verified ?? 0,
              detail: "Trusted evaluation only",
              Icon: Shield,
            },
            {
              label: "Published topics",
              value: progress.topics.length,
              detail: "Topics in the current learning catalogue",
              Icon: BookOpen,
            },
            {
              label: "Saved notes",
              value: data.notesCount ?? 0,
              detail: "Your private learning notes",
              Icon: Bookmark,
            },
          ].map(({ label, value, detail, Icon }) => (
            <article className="metric" key={label}>
              <div className="metric-top">
                <span>{label}</span>
                <span className="metric-icon">
                  <Icon size={18} />
                </span>
              </div>
              <strong>{user ? value : "—"}</strong>
              <small>{user ? detail : "Sign in to track your activity"}</small>
            </article>
          ))}
        </section>
        {user && progress.topics.length > 0 && (
          <section className="panel topic-progress topic-progress-premium">
            <div className="section-heading compact">
              <h2>Your progress by topic</h2>
              <Link to="/prep">
                View roadmap <ArrowUpRight size={15} />
              </Link>
            </div>
            <div className="topic-progress-grid">
              {progress.topics.map((topic) => (
                <div key={topic.topic}>
                  <div>
                    <span>{topic.topic}</span>
                    <strong>
                      {topic.completed} / {topic.total}
                    </strong>
                  </div>
                  <progress
                    aria-label={`${topic.topic} completion`}
                    value={topic.completed}
                    max={Math.max(1, topic.total)}
                  />
                </div>
              ))}
            </div>
            <p className="small muted">{progress.explanation}</p>
          </section>
        )}
        {user && (
          <div className="dashboard-lower-grid">
            <section className="panel recent dashboard-recent">
              <div className="section-heading compact">
                <h2>Recent attempts</h2>
                <span className="small muted">Your activity only</span>
              </div>
              {attempts.length ? (
                attempts.map((attempt) => {
                  const href = dashboardLearningHref(attempt, items);
                  return (
                    <div
                      className="list-row dashboard-attempt-row"
                      key={attempt.id}
                    >
                      <Code2 size={18} />
                      {href ? (
                        <Link to={href}>
                          {attempt.title ?? attempt.contentId}
                        </Link>
                      ) : (
                        <span>{attempt.title ?? "Archived exercise"}</span>
                      )}
                      <Badge
                        tone={
                          attempt.status === "INFRASTRUCTURE_ERROR"
                            ? "amber"
                            : ""
                        }
                      >
                        {attempt.status}
                      </Badge>
                      <span className="small muted">{attempt.mode}</span>
                    </div>
                  );
                })
              ) : (
                <Empty title="Your first attempt starts a story.">
                  Your actual attempts will appear here.
                </Empty>
              )}
            </section>
          </div>
        )}
      </div>
      <aside
        className="dashboard-right-rail"
        aria-label="Daily learning overview"
      >
        <ProgressOverview data={data} authenticated={!!user} />
        <section className="panel dashboard-labs-promotion">
          <span className="eyebrow">
            <Shield size={13} /> ENGINEERING PRACTICE
          </span>
          <h3>Go beyond a working answer.</h3>
          <p>Investigate an incident. Explain the fix.</p>
          <Link className="button" to="/labs">
            Explore Incident Labs <ArrowUpRight size={14} />
          </Link>
        </section>
        <DailyProblem />
        <DailyPlanner data={data} catalogue={items} />
      </aside>
    </div>
  );
}
