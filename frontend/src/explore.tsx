import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  BookOpen,
  Plus,
  Search,
  Send,
  Shield,
  Trash2,
} from "lucide-react";
import { api } from "./api";
import type { Content, Page, Row } from "./types";
import { rows } from "./types";
import {
  Badge,
  ContentCard,
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  Markdown,
  PageTitle,
  RequireUser,
  useAction,
  useSession,
  useSessionDraft,
  useUnsaved,
} from "./ui";
import "./explore.css";

export { AptitudeWorkflow as AptitudeHub } from "./aptitude-workflow";

export { GlobalSearch } from "./global-search";

export function ResourceLibrary() {
  const { config } = useSession();
  const lessons = useQuery({
    queryKey: ["resource-exercises"],
    queryFn: () => api<Page<Content>>("/catalogue?kind=DSA&size=12"),
  });
  const resources = [
    {
      title: "Java language & platform",
      description:
        "The official Java 21 documentation for language and runtime details.",
      href: "https://docs.oracle.com/en/java/javase/21/",
      source: "Oracle Java documentation",
    },
    {
      title: "Spring reference guides",
      description:
        "Official guides for dependency injection, transactions and Spring application design.",
      href: "https://docs.spring.io/spring-framework/reference/",
      source: "Spring documentation",
    },
    {
      title: "Relational data & SQL",
      description:
        "PostgreSQL documentation for SQL, indexes, transactions and query plans.",
      href: "https://www.postgresql.org/docs/current/",
      source: "PostgreSQL documentation",
    },
    {
      title: "HTTP semantics",
      description:
        "Read the protocol semantics behind methods, status codes and caching.",
      href: "https://www.rfc-editor.org/rfc/rfc9110",
      source: "IETF RFC 9110",
    },
  ];
  return (
    <div className="explore-page">
      <PageTitle
        eyebrow="CURRICULUM & RESOURCES"
        title="A library you can build on."
        description="Original practice alongside attributed primary references. Explore DSA, SQL, design and incident investigations."
      />
      <div className="resource-banner panel">
        <BookOpen size={34} />
        <div>
          <h2>{config?.name} learning paths</h2>
          <p>
            Follow the connected roadmap or explore DSA, SQL, design and
            incident investigations at your own pace.
          </p>
        </div>
        <Link className="button primary" to="/prep">
          Open the curriculum <ArrowRight size={16} />
        </Link>
      </div>
      <div className="subject-tabs">
        <Link to="/dsa">Data structures</Link>
        <Link to="/sql">SQL</Link>
        <Link to="/design">Low-level design</Link>
        <Link to="/aptitude">Aptitude</Link>
      </div>
      <h2 className="results-title">Original practice exercises</h2>
      {lessons.isError ? (
        <ErrorState error={lessons.error} />
      ) : lessons.isPending ? (
        <Loading />
      ) : (
        <div className="card-grid">
          {lessons.data?.items.map((item) => (
            <ContentCard key={item.id} item={item} />
          ))}
        </div>
      )}
      <h2 className="results-title">Go to the source</h2>
      <div className="resource-grid">
        {resources.map((resource) => (
          <a
            className="panel resource-link"
            key={resource.href}
            href={resource.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="eyebrow">{resource.source}</span>
            <h3>
              {resource.title} <ArrowUpRight size={17} />
            </h3>
            <p>{resource.description}</p>
          </a>
        ))}
      </div>
      <p className="small muted">
        External resources belong to their publishers and open on their official
        sites.
      </p>
    </div>
  );
}

export function Milestones() {
  return (
    <RequireUser>
      <MilestonesInner />
    </RequireUser>
  );
}
function MilestonesInner() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["milestones", user?.id],
    queryFn: () => api<Row>("/milestones"),
  });
  return (
    <div className="explore-page">
      <PageTitle
        eyebrow="YOUR LEARNING MILESTONES"
        title="Small actions worth keeping."
        description="Participation based on your retained learning work. Explore the opt-in study leaderboard for Quavik Coins, trophies, and friend challenges."
      />
      <p>
        <Link to="/gamification">
          Open gamification <ArrowRight size={13} />
        </Link>
      </p>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : (
        <>
          <div className="notice">
            <Shield size={22} />
            <p>{q.data.rules}</p>
          </div>
          <div className="milestone-grid">
            {rows(q.data.items).map((item) => (
              <article
                className={
                  "panel milestone-card " + (item.earned ? "earned" : "")
                }
                key={item.id}
              >
                <span className="milestone-symbol">
                  <Award size={30} />
                </span>
                <Badge tone={item.earned ? "green" : ""}>
                  {item.earned ? "Earned" : "In progress"}
                </Badge>
                <h2>{item.title}</h2>
                <p>{item.rule}</p>
                <progress
                  value={Math.min(item.actual, item.required)}
                  max={item.required}
                  aria-label={item.title + " progress"}
                />
                <strong>
                  {item.actual} / {item.required}
                </strong>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function Community() {
  const { id } = useParams();
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const mine = params.get("view") === "mine",
    category = params.get("category") ?? "",
    query = params.get("q") ?? "",
    page = Number(params.get("page") ?? 0);
  const [compose, setCompose] = useState(false);
  const [edit, setEdit] = useState<Row>();
  const q = useQuery({
    queryKey: ["community", user?.id, mine, category, query, page],
    queryFn: () =>
      api<unknown>(
        mine
          ? "/community/mine"
          : "/community/posts?" +
              new URLSearchParams({ category, q: query, page: String(page) }),
      ),
    enabled: !id && (!mine || !!user),
  });
  const detail = useQuery({
    queryKey: ["community-post", user?.id, id],
    queryFn: () => api<Row>("/community/posts/" + id),
    enabled: !!id,
  });
  const action = useAction();
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next);
  };
  if (id)
    return (
      <div className="explore-page">
        <Link className="back-link" to="/community">
          ← Community
        </Link>
        {detail.isPending ? (
          <Loading />
        ) : detail.isError ? (
          <ErrorState error={detail.error} />
        ) : (
          <>
            <PageTitle
              eyebrow={detail.data.category}
              title={detail.data.title}
              description={`By ${detail.data.author} · ${detail.data.status.toLowerCase()}`}
            />
            <article className="panel community-article">
              <Markdown>{detail.data.body}</Markdown>
              {detail.data.company && (
                <Badge>{detail.data.company} · user-submitted experience</Badge>
              )}
              {detail.data.moderationNote && (
                <p className="notice">
                  Review note: {detail.data.moderationNote}
                </p>
              )}
            </article>
            <section className="panel community-replies">
              <h2>Discussion</h2>
              {rows(detail.data.comments).length ? (
                rows(detail.data.comments).map((comment) => (
                  <article className="community-comment" key={comment.id}>
                    <div>
                      <strong>{comment.author}</strong>
                      <Badge>{comment.status}</Badge>
                    </div>
                    <Markdown>{comment.body}</Markdown>
                  </article>
                ))
              ) : (
                <p className="muted">No published comments yet.</p>
              )}
              {user ? (
                <CommunityReply key={user.id + id} postId={id} />
              ) : (
                <Link className="button" to="/login">
                  Sign in to contribute
                </Link>
              )}
            </section>
            {user && detail.data.status === "PUBLISHED" && (
              <details className="panel">
                <summary>Report a concern</summary>
                <form
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const reason = String(
                      new FormData(event.currentTarget).get("reason"),
                    );
                    await action.run(
                      `/community/posts/${id}/reports`,
                      "POST",
                      { reason },
                      "Concern sent to the moderation inbox",
                    );
                  }}
                >
                  <Field label="Reason">
                    <textarea name="reason" required maxLength={1000} />
                  </Field>
                  <button disabled={action.busy}>Send report</button>
                </form>
                <FormError message={action.error} />
              </details>
            )}
          </>
        )}
      </div>
    );
  return (
    <div className="explore-page">
      <PageTitle
        eyebrow="COMMUNITY & INTERVIEW EXPERIENCES"
        title="Learn from the conversation."
        description="Questions, engineering discussions and member-submitted experiences. Posts and comments are reviewed before they appear publicly."
        actions={
          user ? (
            <button
              className="primary"
              onClick={() => {
                setEdit(undefined);
                setCompose(!compose);
              }}
            >
              <Plus size={16} /> Write a post
            </button>
          ) : (
            <Link className="button primary" to="/login">
              Sign in to contribute
            </Link>
          )
        }
      />
      <div className="subject-tabs">
        <button
          className={!mine ? "active" : ""}
          onClick={() => change("view", "")}
        >
          Published posts
        </button>
        {user && (
          <button
            className={mine ? "active" : ""}
            onClick={() => change("view", "mine")}
          >
            My submissions
          </button>
        )}
      </div>
      {compose && user && (
        <CommunityCompose
          key={user.id + ":" + (edit?.id ?? "new")}
          editing={edit}
          onSaved={() => {
            setCompose(false);
            setEdit(undefined);
          }}
        />
      )}
      <div className="filters">
        <label className="search-field">
          <Search size={17} />
          <input
            aria-label="Search community"
            value={query}
            maxLength={100}
            placeholder="Search titles or a member's company label"
            onChange={(event) => change("q", event.target.value)}
          />
        </label>
        <select
          aria-label="Community category"
          value={category}
          onChange={(event) => change("category", event.target.value)}
        >
          <option value="">All categories</option>
          <option value="DISCUSSION">Engineering discussions</option>
          <option value="QUESTION">Questions</option>
          <option value="EXPERIENCE">Interview experiences</option>
        </select>
      </div>
      {mine && !user ? (
        <RequireUser>
          <span />
        </RequireUser>
      ) : q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : rows(q.data).length ? (
        <div className="community-list">
          {rows(q.data)
            .filter(
              (post) =>
                !mine ||
                ((!category || post.category === category) &&
                  (!query ||
                    (post.title + " " + post.company)
                      .toLowerCase()
                      .includes(query.toLowerCase()))),
            )
            .map((post) => (
              <article className="panel community-list-item" key={post.id}>
                <div>
                  <Badge>{post.category}</Badge>
                  {mine && (
                    <Badge
                      tone={post.status === "PUBLISHED" ? "green" : "amber"}
                    >
                      {post.status}
                    </Badge>
                  )}
                </div>
                <Link to={"/community/" + post.id}>
                  <h2>{post.title}</h2>
                </Link>
                <p>
                  {post.company ? post.company + " · " : ""}
                  {post.author ?? "Your submission"}
                  {post.commentCount !== undefined
                    ? ` · ${post.commentCount} published comments`
                    : ""}
                </p>
                {mine && (
                  <div className="form-actions">
                    <button
                      onClick={() => {
                        setEdit(post);
                        setCompose(true);
                      }}
                    >
                      Edit & resubmit
                    </button>
                    <button
                      onClick={() => {
                        if (
                          window.confirm("Delete your post and its discussion?")
                        )
                          void action.run(
                            "/community/posts/" + post.id,
                            "DELETE",
                            undefined,
                            "Post deleted",
                          );
                      }}
                    >
                      <Trash2 size={14} /> Delete
                    </button>
                  </div>
                )}
              </article>
            ))}
        </div>
      ) : (
        <Empty
          title={
            mine
              ? "No submissions yet."
              : "The conversation starts with a useful question."
          }
        >
          There are no fabricated member stories or testimonials. Contribute an
          original question or experience for review.
        </Empty>
      )}
      {!mine && (
        <div className="pagination">
          <button
            disabled={page === 0}
            onClick={() => change("page", String(page - 1))}
          >
            Previous
          </button>
          <span>Page {page + 1}</span>
          <button
            disabled={rows(q.data).length < 20}
            onClick={() => change("page", String(page + 1))}
          >
            Next
          </button>
        </div>
      )}
      <FormError message={action.error} />
    </div>
  );
}
function CommunityCompose({
  editing,
  onSaved,
}: {
  editing?: Row;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useSessionDraft(
    "community:" + (editing?.id ?? "new"),
    {
      title: editing?.title ?? "",
      body: editing?.body ?? "",
      category: editing?.category ?? "QUESTION",
      company: editing?.company ?? "",
    },
  );
  const [consent, setConsent] = useState(false);
  const action = useAction();
  useUnsaved(Boolean(draft.title || draft.body));
  return (
    <form
      className="panel community-compose"
      onSubmit={async (event) => {
        event.preventDefault();
        const response = await action.run<Row>(
          "/community/posts" + (editing ? "/" + editing.id : ""),
          editing ? "PUT" : "POST",
          { ...draft, publicationConsent: consent },
          "Saved for moderation",
        );
        if (response) {
          setDraft({ title: "", body: "", category: "QUESTION", company: "" });
          onSaved();
        }
      }}
    >
      <h2>
        {editing ? "Edit your submission" : "Start a useful conversation"}
      </h2>
      <div className="form-grid">
        <Field label="Post title">
          <input
            required
            minLength={3}
            maxLength={160}
            value={draft.title}
            onChange={(event) =>
              setDraft({ ...draft, title: event.target.value })
            }
          />
        </Field>
        <Field label="Post category">
          <select
            value={draft.category}
            onChange={(event) =>
              setDraft({ ...draft, category: event.target.value })
            }
          >
            <option value="QUESTION">Question</option>
            <option value="DISCUSSION">Engineering discussion</option>
            <option value="EXPERIENCE">Interview experience</option>
          </select>
        </Field>
      </div>
      <Field label="Company label (optional)">
        <input
          maxLength={100}
          value={draft.company}
          onChange={(event) =>
            setDraft({ ...draft, company: event.target.value })
          }
        />
      </Field>
      <Field
        label="Your post"
        hint="Markdown is supported. Keep personal information, employer material and protected solutions out of posts."
      >
        <textarea
          required
          minLength={10}
          maxLength={12000}
          rows={8}
          value={draft.body}
          onChange={(event) => setDraft({ ...draft, body: event.target.value })}
        />
      </Field>
      <label className="consent-field">
        <input
          type="checkbox"
          required
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
        />
        <span>
          I want this contribution to be public with my display name after
          moderation. Editing a published post returns it to review.
        </span>
      </label>
      <div className="form-actions">
        <button className="primary" disabled={action.busy || !consent}>
          <Send size={16} /> Submit for review
        </button>
        <button type="button" onClick={onSaved}>
          Close editor · keep session draft
        </button>
      </div>
      <FormError message={action.error} />
    </form>
  );
}
function CommunityReply({ postId }: { postId: string }) {
  const [body, setBody] = useSessionDraft("community-reply:" + postId, "");
  const action = useAction();
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        const response = await action.run(
          "/community/posts/" + postId + "/comments",
          "POST",
          { body },
          "Comment saved for review",
        );
        if (response) setBody("");
      }}
    >
      <Field
        label="Your comment"
        hint="Comments are public with your display name after review."
      >
        <textarea
          required
          maxLength={4000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      </Field>
      <button className="primary" disabled={action.busy || !body.trim()}>
        Send for review
      </button>
      <FormError message={action.error} />
    </form>
  );
}

export function SupportHub() {
  return (
    <RequireUser>
      <SupportInner />
    </RequireUser>
  );
}
function SupportInner() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["support", user?.id],
    queryFn: () => api<Row[]>("/support/tickets"),
  });
  const [draft, setDraft] = useSessionDraft("support", {
    subject: "",
    message: "",
  });
  const action = useAction();
  useUnsaved(Boolean(draft.subject || draft.message));
  return (
    <div className="explore-page">
      <PageTitle
        eyebrow="HELP & SUPPORT"
        title="Keep the question connected."
        description="Track an application support request and its replies in your account. This inbox does not send external email."
      />
      <div className="support-grid">
        <form
          className="panel"
          onSubmit={async (event) => {
            event.preventDefault();
            const result = await action.run(
              "/support/tickets",
              "POST",
              draft,
              "Support request saved",
            );
            if (result) setDraft({ subject: "", message: "" });
          }}
        >
          <h2>Open a request</h2>
          <Field label="Support subject">
            <input
              required
              minLength={3}
              maxLength={160}
              value={draft.subject}
              onChange={(event) =>
                setDraft({ ...draft, subject: event.target.value })
              }
            />
          </Field>
          <Field
            label="What happened?"
            hint="Include steps and the expected behavior. Never include passwords, tokens or private customer information."
          >
            <textarea
              required
              minLength={10}
              maxLength={5000}
              rows={7}
              value={draft.message}
              onChange={(event) =>
                setDraft({ ...draft, message: event.target.value })
              }
            />
          </Field>
          <button className="primary" disabled={action.busy}>
            Save support request <Send size={15} />
          </button>
          <FormError message={action.error} />
        </form>
        <section className="panel">
          <h2>Your requests</h2>
          {q.isPending ? (
            <Loading />
          ) : q.isError ? (
            <ErrorState error={q.error} />
          ) : q.data?.length ? (
            q.data.map((ticket) => (
              <article className="support-ticket" key={ticket.id}>
                <Badge tone={ticket.status === "RESOLVED" ? "green" : "amber"}>
                  {ticket.status}
                </Badge>
                <h3>{ticket.subject}</h3>
                <p>{ticket.message}</p>
                {ticket.reply && (
                  <div className="support-reply">
                    <strong>Support response</strong>
                    <p>{ticket.reply}</p>
                  </div>
                )}
              </article>
            ))
          ) : (
            <Empty title="No support requests yet." />
          )}
        </section>
      </div>
      <section className="panel faq-panel">
        <h2>Common questions</h2>
        <details>
          <summary>What can I use without paying?</summary>
          <p>
            Browse the roadmap, original free exercises and the first incident.
            A paid Plus or Max membership includes the remaining incidents.
            Earlier pack purchases keep their existing access.
          </p>
        </details>
        <details>
          <summary>Why is hosted code execution unavailable?</summary>
          <p>
            A dedicated isolated evaluator is required. Save your code drafts
            and practise using the versioned local lab projects; uploaded
            reports remain self-reported.
          </p>
        </details>
        <details>
          <summary>How do I export my learning data?</summary>
          <p>
            Open Settings and choose Export learning data. Your private
            workspace and learning records are included.
          </p>
        </details>
      </section>
    </div>
  );
}

export function ModerationDesk() {
  const { user } = useSession();
  const queue = useQuery({
    queryKey: ["moderation", user?.id],
    queryFn: () => api<Row>("/admin/community"),
    enabled: user?.role === "ADMIN",
  });
  const support = useQuery({
    queryKey: ["support-admin", user?.id],
    queryFn: () => api<Row[]>("/admin/support"),
    enabled: user?.role === "ADMIN",
  });
  const action = useAction();
  if (user?.role !== "ADMIN")
    return (
      <RequireUser>
        <div className="panel">
          <Shield />
          <h2>Administrator access required</h2>
        </div>
      </RequireUser>
    );
  return (
    <div className="explore-page">
      <PageTitle
        eyebrow="MODERATION & SUPPORT"
        title="Review before it reaches the community."
        description="All publication and support changes create audit events. Pending posts are visible to their authors and administrators only."
      />
      {queue.isPending ? (
        <Loading />
      ) : queue.isError ? (
        <ErrorState error={queue.error} />
      ) : (
        <>
          {["posts", "comments"].map((type) => (
            <section className="panel moderation-section" key={type}>
              <h2>Pending {type}</h2>
              {rows(queue.data[type]).length ? (
                rows(queue.data[type]).map((item) => (
                  <article key={item.id} className="moderation-item">
                    <h3>{item.title ?? "Comment"}</h3>
                    <span className="small muted">By {item.author}</span>
                    <Markdown>{item.body}</Markdown>
                    <form
                      onSubmit={async (event) => {
                        event.preventDefault();
                        const data = new FormData(event.currentTarget);
                        await action.run(
                          `/admin/community/${item.id}/review`,
                          "POST",
                          {
                            type: type === "posts" ? "POST" : "COMMENT",
                            status: data.get("status"),
                            note: data.get("note"),
                          },
                          "Review recorded",
                        );
                      }}
                    >
                      <div className="form-grid">
                        <Field label="Review outcome">
                          <select name="status">
                            <option value="PUBLISHED">Publish</option>
                            <option value="REJECTED">Reject</option>
                            {type === "posts" && (
                              <option value="ARCHIVED">Archive</option>
                            )}
                          </select>
                        </Field>
                        <Field label="Review note">
                          <input name="note" maxLength={500} />
                        </Field>
                      </div>
                      <button disabled={action.busy}>Apply review</button>
                    </form>
                  </article>
                ))
              ) : (
                <p className="muted small">The queue is clear.</p>
              )}
            </section>
          ))}
          <section className="panel moderation-section">
            <h2>Reported concerns</h2>
            {rows(queue.data.reports).length ? (
              rows(queue.data.reports).map((item) => (
                <article key={item.id}>
                  <Link to={"/community/" + item.postId}>{item.title}</Link>
                  <p>{item.reason}</p>
                  <button
                    onClick={() =>
                      void action.run(
                        `/admin/community/${item.postId}/review`,
                        "POST",
                        {
                          type: "POST",
                          status: "ARCHIVED",
                          note: "Archived after review of a reported concern.",
                        },
                        "Post archived",
                      )
                    }
                  >
                    Archive post
                  </button>
                </article>
              ))
            ) : (
              <p className="muted small">No reported concerns.</p>
            )}
          </section>
        </>
      )}
      <section className="panel moderation-section">
        <h2>Application support inbox</h2>
        {support.isError ? (
          <ErrorState error={support.error} />
        ) : (
          support.data?.map((ticket) => (
            <article className="support-ticket" key={ticket.id}>
              <Badge>{ticket.status}</Badge>
              <h3>{ticket.subject}</h3>
              <p>{ticket.message}</p>
              <form
                onSubmit={async (event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  await action.run(
                    `/admin/support/${ticket.id}`,
                    "PATCH",
                    { status: data.get("status"), reply: data.get("reply") },
                    "Support response saved",
                  );
                }}
              >
                <Field label="Support status">
                  <select name="status" defaultValue={ticket.status}>
                    <option value="OPEN">Open</option>
                    <option value="IN_PROGRESS">In progress</option>
                    <option value="RESOLVED">Resolved</option>
                  </select>
                </Field>
                <Field label="Response">
                  <textarea
                    key={ticket.updatedAt}
                    name="reply"
                    maxLength={5000}
                    defaultValue={ticket.reply}
                  />
                </Field>
                <button disabled={action.busy}>Save response</button>
              </form>
            </article>
          ))
        )}
      </section>
      <FormError message={action.error} />
    </div>
  );
}
