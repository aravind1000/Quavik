import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Brain,
  CalendarDays,
  Code2,
  FileText,
  FolderKanban,
  Layers3,
  Shield,
  Timer,
} from "lucide-react";
import type { Content } from "./types";
const views = [
  {
    id: "plan",
    label: "Study plan",
    title: "Open your plan. Know what comes next.",
    description:
      "Choose your days, minutes and goals. See a feasible schedule and its capacity before committing.",
    path: "/planner",
    Icon: CalendarDays,
  },
  {
    id: "curriculum",
    label: "Curriculum",
    title: "Foundations with a clear next step.",
    description:
      "Connect DSA, SQL, design exercises and incident investigations through the original roadmap.",
    path: "/prep",
    Icon: BookOpen,
  },
  {
    id: "practice",
    label: "Practice",
    title: "Understand the pattern behind the answer.",
    description:
      "Use original Java and SQL exercises, reviewed explanations, protected hints and your own saved drafts.",
    path: "/dsa",
    Icon: Code2,
  },
  {
    id: "aptitude",
    label: "Aptitude",
    title: "Reason with numbers, logic and language.",
    description:
      "Try original quantitative, logical and verbal questions with server-graded knowledge checks.",
    path: "/aptitude",
    Icon: Brain,
  },
  {
    id: "workspace",
    label: "Workspace",
    title: "Keep the work that makes it click.",
    description:
      "Private collections and fieldnotes keep your next study session close to the work you saved.",
    path: "/lists",
    Icon: FolderKanban,
  },
  {
    id: "focus",
    label: "Focus",
    title: "Make room for one deliberate session.",
    description:
      "Start, pause and finish a server-measured study session. Retained time is participation, not a skill score.",
    path: "/focus",
    Icon: Timer,
  },
  {
    id: "profile",
    label: "Interview Studio",
    title: "Practise explaining the decisions.",
    description:
      "Join spoken practice, keep a private workspace and review the evidence from your session.",
    path: "/interview",
    Icon: Shield,
  },
];
export function PlatformOverview({ items }: { items: Content[] }) {
  const [selected, setSelected] = useState("plan");
  const view = views.find((item) => item.id === selected)!;
  const lessons = items.filter((item) => item.kind === "DSA").slice(0, 3);
  return (
    <section className="platform-overview rally-section">
      <div className="rally-section-heading">
        <div>
          <div className="eyebrow">PLATFORM OVERVIEW</div>
          <h2>
            One workspace.
            <br />
            Every part of your preparation.
          </h2>
        </div>
        <Link className="button" to="/prep">
          Explore the curriculum <ArrowUpRight size={16} />
        </Link>
      </div>
      <div
        className="platform-tabs"
        role="tablist"
        aria-label="Platform features"
      >
        {views.map((item) => (
          <button
            role="tab"
            id={"feature-tab-" + item.id}
            aria-selected={selected === item.id}
            tabIndex={selected === item.id ? 0 : -1}
            aria-controls="feature-panel"
            key={item.id}
            onClick={() => setSelected(item.id)}
            onKeyDown={(event) => {
              const position = views.findIndex((view) => view.id === item.id);
              const next =
                event.key === "ArrowRight"
                  ? (position + 1) % views.length
                  : event.key === "ArrowLeft"
                    ? (position + views.length - 1) % views.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? views.length - 1
                        : -1;
              if (next < 0) return;
              event.preventDefault();
              setSelected(views[next].id);
              document.getElementById("feature-tab-" + views[next].id)?.focus();
            }}
          >
            <item.Icon size={16} />
            {item.label}
          </button>
        ))}
      </div>
      <div
        className="platform-feature-panel"
        id="feature-panel"
        role="tabpanel"
        aria-labelledby={"feature-tab-" + view.id}
      >
        <div>
          <span className="platform-feature-icon">
            <view.Icon size={30} />
          </span>
          <h3>{view.title}</h3>
          <p>{view.description}</p>
          <Link className="button primary" to={view.path}>
            Open {view.label.toLowerCase()} <ArrowRight size={16} />
          </Link>
        </div>
        <div
          className="platform-preview"
          aria-label="Illustrative feature preview"
        >
          <div className="preview-caption">
            <span />
            Example workspace · not your activity
          </div>
          {selected === "plan" || selected === "curriculum" ? (
            <>
              <div className="preview-week">
                <strong>Your learning week</strong>
                <span>Choose a capacity that fits.</span>
              </div>
              {lessons.map((item, index) => (
                <Link key={item.id} to={"/content/" + item.id}>
                  <span className="preview-task-check" />
                  <div>
                    <strong>{item.title}</strong>
                    <small>
                      Suggested foundation {index + 1} · {item.minutes} min
                    </small>
                  </div>
                  <ArrowUpRight size={14} />
                </Link>
              ))}
              <div className="preview-limit">
                <Layers3 size={14} /> Completed and manual tasks stay yours.
              </div>
            </>
          ) : selected === "workspace" ? (
            <div className="preview-tools">
              {[
                ["Private notes", "/notes", FileText],
                ["Study lists", "/lists", Layers3],
                ["Study map", "/planner", CalendarDays],
                ["Interview Studio", "/interview", Brain],
              ].map(([title, path, Icon]: any) => (
                <Link to={path} key={path}>
                  <Icon size={22} />
                  <strong>{title}</strong>
                  <ArrowUpRight size={14} />
                </Link>
              ))}
            </div>
          ) : (
            <div className="preview-centered">
              <view.Icon size={58} strokeWidth={1} />
              <h4>{view.label}, connected.</h4>
              <p>
                Open the actual workspace to see your saved activity. This
                illustration does not create progress.
              </p>
              <Link to={view.path}>
                Explore this feature <ArrowRight size={15} />
              </Link>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
export function PublicFaq() {
  return (
    <section className="public-faq rally-section">
      <div className="eyebrow">A FEW USEFUL ANSWERS</div>
      <h2>Before you begin.</h2>
      {[
        {
          question: "Can I start without paying?",
          answer:
            "Yes. Browse the roadmap, use the free exercises and explore The Last Seat, the first incident. The remaining incident pack has separate paid access.",
        },
        {
          question: "What does code verification mean here?",
          answer:
            "Only a trusted isolated evaluator can produce a verified coding result. Hosted grading is currently unavailable. Java/SQL drafts and local lab practice remain usable; uploaded local reports are self-reported.",
        },
        {
          question: "Will my study plan fit a full-time job?",
          answer:
            "You choose the available days and minutes. The planner uses known task durations and prerequisites, shows capacity shortfall, and preserves completed and manually changed work.",
        },
        {
          question: "Can I share my learning publicly?",
          answer:
            "Your profile and notes start private. Publishing a profile is optional, and you can make it private again. Community contributions are reviewed before publication.",
        },
        {
          question: "Is this affiliated with another learning platform?",
          answer:
            "This is an independent product with original exercises and fictional incident evidence. External documentation is linked with attribution. There are no hiring guarantees or fabricated member results.",
        },
      ].map((item) => (
        <details key={item.question}>
          <summary>{item.question}</summary>
          <p>{item.answer}</p>
        </details>
      ))}
    </section>
  );
}
