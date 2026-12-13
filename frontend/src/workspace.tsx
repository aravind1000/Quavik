import { learningDate, learningDateTime } from "./time";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  ArrowRight,
  Bookmark,
  Eye,
  FileText,
  Link2,
  Lock,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "./api";
import type { Content, Page, Row } from "./types";
import { rows } from "./types";
import {
  PrivateSearchNotice,
  usePrivateSearchTarget,
} from "./private-search-target";
import {
  Badge,
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  Markdown,
  PageTitle,
  RequireUser,
  SaveButton,
  useAction,
  useSession,
  useSessionDraft,
} from "./ui";
export { Planner } from "./planner";

export function Notes() {
  return (
    <RequireUser>
      <NotesInner />
    </RequireUser>
  );
}
function NotesInner() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["notes", user?.id],
    queryFn: () => api("/notes"),
  });
  const bookmarks = useQuery({
    queryKey: ["bookmarks", user?.id],
    queryFn: () => api("/bookmarks"),
  });
  const catalogue = useQuery({
    queryKey: ["catalogue", "notes", user?.id],
    queryFn: () => api<Page<Content>>("/catalogue?size=100"),
  });
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("notes");
  const [selected, setSelected] = useSessionDraft<Row | null>(
    "notes-editor",
    null,
  );
  const [text, setText] = useSessionDraft("notes-text", "");
  const [contentId, setContentId] = useSessionDraft("notes-content", "");
  const [preview, setPreview] = useState(false);
  const action = useAction();
  const target = usePrivateSearchTarget(
    "note",
    user?.id,
    rows(q.data),
    q.data !== undefined && !q.isError,
  );
  useEffect(() => {
    if (target.targetId) setTab("notes");
  }, [target.targetId]);
  const items = rows(q.data).filter(
    (n) =>
      n.id === target.targetId ||
      (n.text + " " + n.contentId).toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <PageTitle
        eyebrow="YOUR PRIVATE NOTEBOOK"
        title="Keep the useful thoughts."
        description="A question, a connection, an explanation in your own words. Notes are private and tied to stable content IDs."
        actions={
          <button
            className="primary"
            disabled={Boolean(selected)}
            onClick={() => {
              setSelected({});
              setText("");
              setContentId(catalogue.data?.items[0]?.id ?? "");
            }}
          >
            <Plus size={16} />
            New note
          </button>
        }
      />
      <div className="filters">
        <label className="search-field">
          <Search size={16} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search notes"
            placeholder="Search your notes and content IDs…"
          />
        </label>
        <div className="segmented">
          <button
            className={tab === "notes" ? "active" : ""}
            onClick={() => setTab("notes")}
          >
            Notes <Badge>{rows(q.data).length}</Badge>
          </button>
          <button
            className={tab === "bookmarks" ? "active" : ""}
            onClick={() => setTab("bookmarks")}
          >
            Bookmarks <Badge>{rows(bookmarks.data).length}</Badge>
          </button>
        </div>
      </div>
      <PrivateSearchNotice target={target} />
      {selected && (
        <section className="panel note-editor">
          <div className="section-heading compact">
            <h2>{selected.id ? "Edit note" : "Make a note"}</h2>
            <button onClick={() => setPreview(!preview)}>
              <Eye size={16} />
              {preview ? "Edit" : "Preview"}
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await action.run(
                "/notes" + (selected.id ? "/" + selected.id : ""),
                selected.id ? "PUT" : "POST",
                { contentId, text },
                "Private note saved",
              );
              if (r !== undefined) setSelected(null);
            }}
          >
            <Field label="Related learning item">
              <select
                required
                value={contentId}
                onChange={(e) => setContentId(e.target.value)}
              >
                <option value="">Choose content</option>
                {catalogue.data?.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </Field>
            {preview ? (
              <Markdown>{text}</Markdown>
            ) : (
              <Field
                label="Your note"
                hint="Markdown is supported; raw HTML is never rendered."
              >
                <textarea
                  required
                  rows={9}
                  maxLength={20000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </Field>
            )}
            <FormError message={action.error} />
            <div className="form-actions">
              <SaveButton busy={action.busy}>Save private note</SaveButton>
              <button type="button" onClick={() => setSelected(null)}>
                Close editor
              </button>
            </div>
          </form>
        </section>
      )}
      {tab === "notes" ? (
        q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState error={q.error} />
        ) : items.length ? (
          <div className="notes-grid">
            {items.map((n) => (
              <article
                className="panel note-card"
                key={n.id}
                {...target.attributes(n.id)}
              >
                <Link className="eyebrow" to={"/content/" + n.contentId}>
                  {n.contentId?.replaceAll("-", " ")}
                </Link>
                <Markdown>{n.text}</Markdown>
                <div className="card-foot">
                  <span className="small muted">
                    {n.updatedAt
                      ? learningDate(n.updatedAt, user?.timezone)
                      : ""}
                  </span>
                  <div>
                    <button
                      disabled={Boolean(selected) || action.busy}
                      onClick={() => {
                        setSelected(n);
                        setText(n.text);
                        setContentId(n.contentId);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      aria-label="Delete note"
                      onClick={() =>
                        void action.run(
                          "/notes/" + n.id,
                          "DELETE",
                          undefined,
                          "Note deleted",
                        )
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <Empty
            title={
              search
                ? "No matching thoughts yet."
                : "Your notebook starts here."
            }
          >
            Save a note from any lesson or exercise, or create one above.
          </Empty>
        )
      ) : bookmarks.isError ? (
        <ErrorState error={bookmarks.error} />
      ) : (
        <section className="panel">
          {rows(bookmarks.data).length ? (
            rows(bookmarks.data)
              .filter((b) => (b.contentId ?? "").includes(search))
              .map((b) => (
                <div className="list-row" key={b.contentId}>
                  <Bookmark size={19} />
                  <Link to={"/content/" + b.contentId}>
                    {b.title ?? b.contentId.replaceAll("-", " ")}
                  </Link>
                  <button
                    className="icon-button"
                    aria-label="Remove bookmark"
                    onClick={() =>
                      void action.run(
                        "/bookmarks/" + b.contentId,
                        "DELETE",
                        undefined,
                        "Bookmark removed",
                      )
                    }
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))
          ) : (
            <Empty title="Save a place to come back to.">
              Bookmark a lesson or exercise from its workspace.
            </Empty>
          )}
        </section>
      )}
    </>
  );
}
export function Revision() {
  return (
    <RequireUser>
      <RevisionInner />
    </RequireUser>
  );
}
function RevisionInner() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["revision", user?.id],
    queryFn: () => api("/revision"),
  });
  const action = useAction();
  return (
    <>
      <PageTitle
        eyebrow="UNDERSTANDING TAKES ANOTHER LOOK"
        title="Come back a little stronger."
        description="Review items come from failed attempts, your requested reviews and your feedback. The schedule records what changed and why."
      />
      <div className="revision-intro panel">
        <RotateCcw size={29} />
        <div>
          <h3>An interval you can understand.</h3>
          <p>
            Again brings a review closer. Hard keeps the gap modest. Comfortable
            increases the interval. Feedback is self-reported confidence, not a
            verified skill score.
          </p>
        </div>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : rows(q.data).length ? (
        <div className="revision-list">
          {rows(q.data).map((r) => (
            <article className="panel revision-card" key={r.id}>
              <div>
                <Badge tone="amber">{r.reason ?? "REQUESTED REVIEW"}</Badge>
                <Link to={"/content/" + r.contentId}>
                  <h3>{r.title ?? r.contentId.replaceAll("-", " ")}</h3>
                </Link>
                <p className="small muted">
                  Due:{" "}
                  {r.dueAt
                    ? learningDateTime(r.dueAt, user?.timezone)
                    : r.dueDate}{" "}
                  · Interval: {r.intervalDays ?? 1} day(s)
                </p>
                {r.lastRating && <small>Last feedback: {r.lastRating}</small>}
              </div>
              <div className="review-actions">
                <span className="small muted">How did it feel this time?</span>
                <div>
                  {[
                    ["AGAIN", "Again"],
                    ["HARD", "Hard"],
                    ["COMFORTABLE", "Comfortable"],
                  ].map(([rating, label]) => (
                    <button
                      key={rating}
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(
                          "/revision/" + r.id + "/feedback",
                          "POST",
                          { rating },
                          "Revision schedule updated",
                        )
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <Empty title="A clear review queue.">
          Request a review from a lesson or exercise. Failed trusted attempts
          will also add a useful next step.
        </Empty>
      )}
    </>
  );
}
export function Portfolio() {
  return (
    <RequireUser>
      <PortfolioInner />
    </RequireUser>
  );
}
function PortfolioInner() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["portfolio", user?.id],
    queryFn: () => api("/portfolio"),
  });
  const labs = useQuery({
    queryKey: ["catalogue", "portfolio"],
    queryFn: () => api<Page<Content>>("/catalogue?kind=INCIDENT&size=20"),
  });
  const [selected, setSelected] = useSessionDraft<Row | null>(
    "portfolio-editor",
    null,
  );
  const [preview, setPreview] = useState(false);
  const action = useAction();
  return (
    <>
      <PageTitle
        eyebrow="A RECORD OF YOUR REASONING"
        title="Show the work behind the fix."
        description="Case studies begin private. You choose whether to publish a share-safe explanation, including its evidence and limitations."
        actions={
          <button
            className="primary"
            onClick={() => {
              setSelected({
                title: "",
                contentId: labs.data?.items[0]?.id ?? "",
                explanation: "",
                patchSummary: "",
                limitations: "",
              });
              setPreview(false);
            }}
          >
            <Plus size={16} />
            New case study
          </button>
        }
      />
      <div className="notice">
        <Lock size={21} />
        <div>
          <strong>Private by default. Honest about the evidence.</strong>
          <p>
            Published case studies include only your chosen explanation and
            sanitized patch summary. Keep secrets, private notes and protected
            solutions out of these fields.
          </p>
        </div>
      </div>
      {selected && (
        <section className="panel portfolio-editor">
          <div className="section-heading compact">
            <div>
              <Badge>
                {selected.published ? "PUBLISHED" : "PRIVATE DRAFT"}
              </Badge>
              <h2>
                {preview ? "Case study preview" : "Tell the engineering story."}
              </h2>
            </div>
            <button onClick={() => setPreview(!preview)}>
              <Eye size={16} />
              {preview ? "Edit" : "Preview"}
            </button>
          </div>
          {preview ? (
            <div className="portfolio-preview">
              <div className="eyebrow">
                INCIDENT CASE STUDY · {selected.contentId}
              </div>
              <h1>{selected.title || "Untitled case study"}</h1>
              <Badge>{selected.provenance ?? "UNVERIFIED"}</Badge>
              <h3>Explanation</h3>
              <Markdown>{selected.explanation}</Markdown>
              <h3>Patch summary</h3>
              <Markdown>{selected.patchSummary}</Markdown>
              <h3>Limitations</h3>
              <Markdown>{selected.limitations}</Markdown>
              <p className="small muted">
                Preview only. Saving this draft does not publish it.
              </p>
            </div>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const r = await action.run(
                  "/portfolio" + (selected.id ? "/" + selected.id : ""),
                  selected.id ? "PUT" : "POST",
                  selected,
                  "Private case study saved",
                );
                if (r !== undefined) setSelected({ ...selected, ...r });
              }}
            >
              <div className="form-grid">
                <Field label="Case study title">
                  <input
                    required
                    maxLength={160}
                    value={selected.title}
                    onChange={(e) =>
                      setSelected({ ...selected, title: e.target.value })
                    }
                  />
                </Field>
                <Field label="Incident">
                  <select
                    value={selected.contentId}
                    onChange={(e) =>
                      setSelected({ ...selected, contentId: e.target.value })
                    }
                  >
                    {labs.data?.items.map((l) => (
                      <option value={l.id} key={l.id}>
                        {l.title}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {[
                ["explanation", "Root cause, decision and tradeoffs"],
                ["patchSummary", "Share-safe patch summary"],
                ["limitations", "Evidence and limitations"],
              ].map(([key, label]) => (
                <Field label={label} key={key}>
                  <textarea
                    required
                    rows={key === "explanation" ? 7 : 4}
                    maxLength={12000}
                    value={selected[key] ?? ""}
                    onChange={(e) =>
                      setSelected({ ...selected, [key]: e.target.value })
                    }
                  />
                </Field>
              ))}
              <FormError message={action.error} />
              <div className="form-actions">
                <SaveButton busy={action.busy}>Save private draft</SaveButton>
                <button type="button" onClick={() => setSelected(null)}>
                  Close editor
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : rows(q.data).length ? (
        <div className="portfolio-grid">
          {rows(q.data).map((p) => (
            <article className="panel portfolio-card" key={p.id}>
              <div className="card-top">
                <Badge tone={p.published ? "green" : ""}>
                  {p.published ? "PUBLISHED" : "PRIVATE"}
                </Badge>
                <Badge>{p.provenance ?? "UNVERIFIED"}</Badge>
              </div>
              <FileText size={28} />
              <h3>{p.title}</h3>
              <p>{p.contentId?.replaceAll("-", " ")}</p>
              <div className="form-actions">
                <button
                  onClick={() => {
                    setSelected(p);
                    setPreview(true);
                  }}
                >
                  <Eye size={14} />
                  Preview
                </button>
                <button
                  onClick={() => {
                    setSelected(p);
                    setPreview(false);
                  }}
                >
                  Edit
                </button>
                {!p.published ? (
                  <button
                    className="primary"
                    onClick={() =>
                      void action.run(
                        "/portfolio/" + p.id + "/publish",
                        "POST",
                        undefined,
                        "Case study published",
                      )
                    }
                  >
                    Publish
                  </button>
                ) : (
                  <button
                    onClick={() =>
                      void action.run(
                        "/portfolio/" + p.id + "/unpublish",
                        "POST",
                        undefined,
                        "Case study is private",
                      )
                    }
                  >
                    Unpublish
                  </button>
                )}
              </div>
              {p.shareToken && (
                <div className="share-actions">
                  <Link to={"/share/" + p.shareToken}>
                    <Link2 size={13} />
                    Open share
                  </Link>
                  <button
                    onClick={() =>
                      void action.run(
                        "/portfolio/" + p.id + "/revoke",
                        "POST",
                        undefined,
                        "Share link revoked",
                      )
                    }
                  >
                    Revoke link
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <Empty title="Your first investigation can become a story.">
          Start an incident, record your reasoning, then create a private case
          study.
        </Empty>
      )}
    </>
  );
}
export function SharePage() {
  const { token } = useParams();
  const q = useQuery({
    queryKey: ["share", token],
    queryFn: () => api<Row>("/shares/" + encodeURIComponent(token ?? "")),
  });
  return (
    <div className="share-page">
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        <article className="panel portfolio-preview">
          <div className="eyebrow">OPT-IN LEARNING CASE STUDY</div>
          <h1>{q.data.title}</h1>
          <Badge tone="green">{q.data.provenance ?? "UNVERIFIED"}</Badge>
          <p className="muted">{q.data.contentId?.replaceAll("-", " ")}</p>
          <h2>Explanation</h2>
          <Markdown>{q.data.explanation}</Markdown>
          <h2>Patch summary</h2>
          <Markdown>{q.data.patchSummary}</Markdown>
          <h2>Limitations</h2>
          <Markdown>{q.data.limitations}</Markdown>
          <hr />
          <p className="small muted">
            This is a learner’s opt-in case study. Self-reported evidence is not
            trusted test verification, hiring approval or employment
            certification.
          </p>
          <Link to="/labs">
            Explore Incident Labs <ArrowRight size={15} />
          </Link>
        </article>
      )}
    </div>
  );
}
