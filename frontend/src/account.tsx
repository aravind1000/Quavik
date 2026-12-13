import { useState, useEffect, lazy, Suspense } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Eye,
  Lock,
  Mail,
  Plus,
  Save,
  Shield,
  Terminal,
} from "lucide-react";
import { api } from "./api";
import { authContinuation, authReturnPath } from "./auth-return";
import type { Row } from "./types";
import { rows } from "./types";
import { PricingPage } from "./pricing";
import {
  Badge,
  Empty,
  ErrorState,
  Field,
  FormError,
  JsonBlock,
  Loading,
  Markdown,
  PageTitle,
  RequireUser,
  SaveButton,
  useAction,
  useSession,
  useSessionDraft,
  useTheme,
} from "./ui";
const ContentCodeEditor = lazy(() =>
  import("./code-workbench").then((module) => ({
    default: module.CodeWorkbench,
  })),
);
export function Auth({ mode }: { mode: string }) {
  const { config } = useSession();
  const [sp] = useSearchParams();
  const next = authReturnPath(sp.get("next"));
  const authLink = (path: string, secureToken?: string) =>
    authContinuation(path, next, secureToken);
  const action = useAction();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [token, setToken] = useState(sp.get("token") ?? "");
  const [done, setDone] = useState(false);
  const [devToken, setDevToken] = useState("");
  const [resendSent, setResendSent] = useState(false);
  useEffect(() => {
    setDone(false);
    setToken(sp.get("token") ?? "");
    setDevToken("");
    setResendSent(false);
    action.clear();
  }, [mode, sp]);
  const meta: Record<string, [string, string]> = {
    login: [
      "Pick up your train of thought.",
      "Sign in to your private learning workspace.",
    ],
    register: [
      "Make curiosity a habit.",
      "Create a free account and start building your own path.",
    ],
    verify: ["One last check.", "Verify your email before signing in."],
    ["forgot-password"]: [
      "Let’s get you back in.",
      "If an account exists, reset instructions will be sent.",
    ],
    ["reset-password"]: [
      "Start with a fresh password.",
      "Reset links expire and can be used only once.",
    ],
  };
  const submit = async () => {
    if (mode === "login") {
      const r = await action.run(
        "/auth/login",
        "POST",
        { email, password },
        "Welcome back",
      );
      if (r !== undefined) nav(next);
    } else if (mode === "register") {
      const r = await action.run(
        "/auth/register",
        "POST",
        {
          email,
          password,
          displayName: name,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        "Account created. Verify your email to continue.",
      );
      if (r !== undefined) {
        setDone(true);
        setDevToken(r.developmentVerificationToken ?? "");
      }
    } else if (mode === "verify") {
      const r = await action.run(
        "/auth/verify",
        "POST",
        { token },
        "Email verified",
      );
      if (r !== undefined) {
        setDone(true);
      }
    } else if (mode === "forgot-password") {
      const r = await action.run(
        "/auth/forgot-password",
        "POST",
        { email },
        "If the address is registered, reset instructions have been sent.",
      );
      if (r !== undefined) {
        setDone(true);
        setDevToken(r.developmentResetToken ?? "");
      }
    } else {
      const r = await action.run(
        "/auth/reset-password",
        "POST",
        { token, password },
        "Password updated",
      );
      if (r !== undefined) setDone(true);
    }
  };
  return (
    <div className="auth-layout">
      <div className="auth-story">
        <div className="eyebrow">
          A LITTLE PRACTICE. A DEEPER UNDERSTANDING.
        </div>
        <h1>
          Your next
          <br />
          “now I get it”
          <br />
          <span>starts here.</span>
        </h1>
        <p>
          Original Java practice, thoughtful roadmaps, and incidents that make
          you ask better questions.
        </p>
        <div className="auth-quote">
          <Terminal size={25} />
          <span>observe → question → reproduce → explain</span>
        </div>
      </div>
      <section className="panel auth-form">
        <div className="icon-tile">
          <Lock size={24} />
        </div>
        <h2>{meta[mode][0]}</h2>
        <p className="muted">{meta[mode][1]}</p>
        {done ? (
          <div className="auth-success">
            <CheckCircle2 size={34} />
            <h3>
              {mode === "register"
                ? "Check your email."
                : mode === "forgot-password"
                  ? "Check your inbox."
                  : "You’re ready."}
            </h3>
            <p>
              {mode === "register"
                ? "Follow the verification link in your email to activate your account."
                : mode === "forgot-password"
                  ? "If an account exists for that address, it will receive a reset link."
                  : "Your change has been saved."}
            </p>
            {config?.development && devToken && (
              <div className="dev-panel">
                <Badge tone="amber">DEVELOPMENT MAIL ADAPTER</Badge>
                <p>This token is shown only by the development backend.</p>
                <Link
                  className="button"
                  to={authLink(
                    mode === "register" ? "/verify" : "/reset-password",
                    devToken,
                  )}
                >
                  Open local {mode === "register" ? "verification" : "reset"}{" "}
                  link <ArrowRight size={14} />
                </Link>
              </div>
            )}
            <Link to={authLink("/login")}>
              Continue to sign in <ArrowRight size={15} />
            </Link>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            {mode === "register" && (
              <Field label="Your name">
                <input
                  required
                  autoComplete="name"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
            )}
            {["login", "register", "forgot-password"].includes(mode) && (
              <Field label="Email address">
                <input
                  required
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
            )}
            {["verify", "reset-password"].includes(mode) && (
              <Field label="Secure token">
                <input
                  required
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </Field>
            )}
            {["login", "register", "reset-password"].includes(mode) && (
              <Field
                label="Password"
                hint={
                  mode === "login"
                    ? undefined
                    : "Use at least 12 characters. Choose a unique password."
                }
              >
                <input
                  required
                  type="password"
                  minLength={mode === "login" ? 1 : 12}
                  maxLength={72}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            )}
            <FormError message={action.error} />
            <SaveButton busy={action.busy}>
              {
                (
                  {
                    login: "Sign in",
                    register: "Create free account",
                    verify: "Verify email",
                    "forgot-password": "Send reset instructions",
                    "reset-password": "Set new password",
                  } as Record<string, string>
                )[mode]
              }
            </SaveButton>
          </form>
        )}
        {mode === "verify" && !done && (
          <details className="resend-panel">
            <summary>Need a new link?</summary>
            <p className="small muted">
              If an unverified account exists, we’ll send a fresh verification
              link. Previous links will stop working.
            </p>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                const response = await action.run(
                  "/auth/resend-verification",
                  "POST",
                  { email },
                  "If an unverified account exists, verification instructions have been sent.",
                );
                if (response !== undefined) {
                  setResendSent(true);
                  setDevToken(response.developmentVerificationToken ?? "");
                }
              }}
            >
              <Field label="Email for a new verification link">
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </Field>
              <SaveButton busy={action.busy}>
                Resend verification instructions
              </SaveButton>
              {resendSent && (
                <p role="status" className="small muted">
                  If an unverified account exists, verification instructions
                  have been sent.
                </p>
              )}
              {config?.development && resendSent && devToken && (
                <div className="dev-panel">
                  <Badge tone="amber">DEVELOPMENT MAIL ADAPTER</Badge>
                  <Link className="button" to={authLink("/verify", devToken)}>
                    Open local verification link <ArrowRight size={14} />
                  </Link>
                </div>
              )}
            </form>
          </details>
        )}
        {mode === "login" && (
          <>
            <Link className="forgot-link" to={authLink("/forgot-password")}>
              Forgot your password?
            </Link>
            <Link className="forgot-link" to={authLink("/verify")}>
              Need to verify your email?
            </Link>
            <div className="auth-footer">
              New here?{" "}
              <Link to={authLink("/register")}>Create a free account</Link>
            </div>
          </>
        )}
        {mode === "register" && (
          <div className="auth-footer">
            Already have an account?{" "}
            <Link to={authLink("/login")}>Sign in</Link>
          </div>
        )}
        <p className="small muted">
          Your profile and learning notes are private by default.
        </p>
      </section>
    </div>
  );
}
export function SettingsPage() {
  return (
    <RequireUser>
      <SettingsInner />
    </RequireUser>
  );
}
function SettingsInner() {
  const { user, config } = useSession();
  const { hash } = useLocation();
  const action = useAction();
  const [name, setName] = useState(user?.displayName ?? "");
  const [timezone, setTimezone] = useState(user?.timezone ?? "UTC");
  const { dark, setDark } = useTheme();
  useEffect(() => {
    const section = hash.slice(1);
    if (
      !["overview", "preferences", "learning-data", "privacy"].includes(section)
    )
      return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(section);
      target?.scrollIntoView({ block: "start", behavior: "instant" });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash]);
  return (
    <>
      <PageTitle
        eyebrow="YOUR WORKSPACE, YOUR CHOICES"
        title="A few personal details."
        description="Keep your profile current and your learning data in your control."
      />
      <div className="settings-grid">
        <section
          className="panel"
          id="overview"
          tabIndex={-1}
          aria-label="Account overview"
          style={{ scrollMarginTop: 88 }}
        >
          <h2>Profile</h2>
          <p className="muted small">Your email: {user?.email}</p>
          <Link className="button" to="/profile">
            Open my profile <ArrowUpRight size={14} />
          </Link>
          <p>
            <Link to="/subscription">Manage membership &amp; renewal</Link>
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void action.run(
                "/profile",
                "PUT",
                { displayName: name, timezone },
                "Profile saved",
              );
            }}
          >
            <Field label="Display name">
              <input
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field
              label="Timezone"
              hint="Plan dates and review boundaries follow this timezone. Activity timestamps are stored in UTC."
            >
              <input
                required
                list="timezones"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              />
              <datalist id="timezones">
                {[
                  "UTC",
                  "Asia/Kolkata",
                  "Europe/London",
                  "America/New_York",
                  "America/Los_Angeles",
                  "Australia/Sydney",
                  Intl.DateTimeFormat().resolvedOptions().timeZone,
                ].map((t, i) => (
                  <option key={i} value={t} />
                ))}
              </datalist>
            </Field>
            <FormError message={action.error} />
            <SaveButton busy={action.busy} />
          </form>
        </section>
        <div>
          <section
            className="panel settings-panel"
            id="preferences"
            tabIndex={-1}
            aria-label="Account preferences"
            style={{ scrollMarginTop: 88 }}
          >
            <h2>Appearance</h2>
            <p>
              Choose the light or dark workspace. This preference stays in this
              browser.
            </p>
            <div className="segmented">
              <button
                className={!dark ? "active" : ""}
                onClick={() => {
                  setDark(false);
                }}
              >
                Light
              </button>
              <button
                className={dark ? "active" : ""}
                onClick={() => {
                  setDark(true);
                }}
              >
                Dark
              </button>
            </div>
          </section>
          <section
            className="panel settings-panel"
            id="learning-data"
            tabIndex={-1}
            aria-label="Your learning data"
            style={{ scrollMarginTop: 88 }}
          >
            <h2>Your learning data</h2>
            <p>
              Export your own notes, plans, attempts and private learning
              records.
            </p>
            <a
              href="/api/export"
              download="learning-data.json"
              className="button"
            >
              <Download size={16} />
              Export my data
            </a>
          </section>
          <section
            className="panel settings-panel"
            id="privacy"
            tabIndex={-1}
            aria-label="Privacy and integrations"
            style={{ scrollMarginTop: 88 }}
          >
            <h2>Privacy & integrations</h2>
            <p>
              AI feedback is disabled. Product events are limited to learning
              actions, hints and pack access. Scenario evidence contains
              synthetic data.
            </p>
            {config?.development && (
              <Link to="/dev/mail">
                <Mail size={15} />
                Open development mail inbox
              </Link>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
export function Pricing() {
  return <PricingPage />;
}
export function DevMail() {
  const { config, user } = useSession();
  const q = useQuery({
    queryKey: ["mail", user?.id],
    queryFn: () => api("/dev/mail"),
    enabled: !!config?.development && !!user,
  });
  return (
    <RequireUser>
      <PageTitle
        eyebrow="DEVELOPMENT ONLY"
        title="Your local mail inbox."
        description="Development messages for your signed-in account. This adapter is unavailable in production."
      />
      {!config?.development ? (
        <Empty title="Development mail is disabled." />
      ) : q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} />
      ) : rows(q.data).length ? (
        <div>
          {rows(q.data).map((m, i) => (
            <article className="panel mail-card" key={m.id ?? i}>
              <h3>{m.subject ?? m.type}</h3>
              <p className="small muted">{m.createdAt}</p>
              <JsonBlock value={m} />
            </article>
          ))}
        </div>
      ) : (
        <Empty title="No messages in this inbox." />
      )}
    </RequireUser>
  );
}
export function Admin() {
  const { user } = useSession();
  return !user ? (
    <RequireUser>
      <span />
    </RequireUser>
  ) : user.role !== "ADMIN" ? (
    <Empty title="Administrator access required.">
      This workspace is restricted to content administrators.
    </Empty>
  ) : (
    <AdminInner />
  );
}
function AdminInner() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["admin", user?.id, "content"],
    queryFn: () => api("/admin/content"),
  });
  const analytics = useQuery({
    queryKey: ["admin", user?.id, "analytics"],
    queryFn: () => api("/admin/analytics"),
  });
  const audit = useQuery({
    queryKey: ["admin", user?.id, "audit"],
    queryFn: () => api("/admin/audit"),
  });
  const action = useAction();
  const [selected, setSelected] = useSessionDraft<Row | null>(
    "admin-selected",
    null,
  );
  const [json, setJson] = useSessionDraft("admin-content", "");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [validation, setValidation] = useState<Row>();
  const [tab, setTab] = useState("content");
  const blank = {
    id: "",
    kind: "DSA",
    title: "",
    topic: "Arrays",
    difficulty: "Easy",
    minutes: 20,
    access: "FREE",
    version: 1,
    summary: "",
    body: "",
    prerequisites: [],
    hints: [],
    starterCode: "",
    solution: "",
    examples: [],
    checks: [],
    status: "DRAFT",
  };
  const edit = (c: Row) => {
    setSelected(c);
    setJson(JSON.stringify(c, null, 2));
    setPreview(false);
    setError("");
    setValidation(undefined);
  };
  const parsed = () => {
    try {
      return JSON.parse(json);
    } catch {
      setError("Content JSON is invalid. Correct it before saving.");
      return null;
    }
  };
  const adminDirty = !!selected && json !== JSON.stringify(selected, null, 2);
  const setPublication = async (verb: string) => {
    if (!selected || adminDirty) return;
    const result = await action.run(
      "/admin/content/" + selected.id + "/" + verb,
      "POST",
      undefined,
      verb === "publish" ? "Content published" : "Content archived",
    );
    if (result) {
      setSelected(result);
      setJson(JSON.stringify(result, null, 2));
    }
  };
  return (
    <>
      <PageTitle
        eyebrow="ORIGINAL CONTENT, CAREFULLY REVIEWED"
        title="The author’s workbench."
        description="Preview, validate, then publish. Content updates create versions; historical learning evidence keeps its original provenance."
        actions={
          <button className="primary" onClick={() => edit({ ...blank })}>
            <Plus size={16} />
            New draft
          </button>
        }
      />
      <div className="tabs">
        <button
          className={tab === "content" ? "active" : ""}
          onClick={() => setTab("content")}
        >
          Content
        </button>
        <button
          className={tab === "pack" ? "active" : ""}
          onClick={() => setTab("pack")}
        >
          Incident pack
        </button>
        <button
          className={tab === "analytics" ? "active" : ""}
          onClick={() => setTab("analytics")}
        >
          Product events
        </button>
        <button
          className={tab === "audit" ? "active" : ""}
          onClick={() => setTab("audit")}
        >
          Audit trail
        </button>
      </div>
      {tab === "content" && (
        <>
          {selected && (
            <section className="panel admin-editor">
              <div className="section-heading compact">
                <div>
                  <Badge>
                    {selected.publication ?? selected.status ?? "DRAFT"}
                  </Badge>
                  <h2>
                    {selected.id ? selected.title : "Create an original item"}
                  </h2>
                </div>
                <button
                  onClick={() => {
                    setPreview(!preview);
                    if (!preview) parsed();
                  }}
                >
                  <Eye size={16} />
                  {preview ? "Edit source" : "Preview"}
                </button>
              </div>
              {preview ? (
                (() => {
                  let item: Row;
                  try {
                    item = JSON.parse(json);
                  } catch {
                    return (
                      <FormError message="Invalid JSON. Return to edit source." />
                    );
                  }
                  return (
                    <article className="admin-preview">
                      <div className="eyebrow">
                        {item.kind} · {item.topic}
                      </div>
                      <h1>{item.title}</h1>
                      <p>{item.summary}</p>
                      <Markdown>{item.body}</Markdown>
                      <h3>Reference solution · administrator preview</h3>
                      <Markdown>{item.solution}</Markdown>
                      {item.checks?.length > 0 && (
                        <JsonBlock value={item.checks} />
                      )}
                    </article>
                  );
                })()
              ) : (
                <Field
                  label="Versioned content JSON"
                  hint="Stable IDs are lowercase slugs. Kind: DSA, SQL, DESIGN or INCIDENT. Drafts are validated before publication."
                >
                  <Suspense fallback={<Loading />}>
                    <ContentCodeEditor
                      ariaLabel="Content JSON"
                      filename={(selected.id || "new-content") + ".json"}
                      language="json"
                      height="540px"
                      value={json}
                      onChange={(value) => {
                        setJson(value);
                        setError("");
                      }}
                      statusText="Local JSON syntax checking. Validate the content before publication."
                    />
                  </Suspense>
                </Field>
              )}
              <FormError message={error || action.error} />
              {validation && <JsonBlock value={validation} />}
              <div className="form-actions">
                <button
                  className="primary"
                  disabled={action.busy}
                  onClick={async () => {
                    const item = parsed();
                    if (!item) return;
                    const r = await action.run(
                      "/admin/content" + (selected.id ? "/" + selected.id : ""),
                      selected.id ? "PUT" : "POST",
                      item,
                      "Draft saved",
                    );
                    if (r) {
                      setSelected(r);
                      setJson(JSON.stringify(r, null, 2));
                    }
                  }}
                >
                  <Save size={15} />
                  Save draft
                </button>
                {selected.id && (
                  <>
                    <button
                      disabled={action.busy || adminDirty}
                      onClick={async () => {
                        const r = await action.run(
                          "/admin/content/" + selected.id + "/validate",
                          "POST",
                          undefined,
                          "Validation completed",
                        );
                        if (r) setValidation(r);
                      }}
                    >
                      Validate saved version
                    </button>
                    <button
                      disabled={action.busy || adminDirty}
                      onClick={() => void setPublication("publish")}
                    >
                      <CheckCircle2 size={15} />
                      Publish
                    </button>
                    <button
                      disabled={action.busy || adminDirty}
                      onClick={() => void setPublication("archive")}
                    >
                      Archive
                    </button>
                  </>
                )}
                <button onClick={() => setSelected(null)}>Close</button>
              </div>
              <p className="small muted">
                {adminDirty
                  ? "You have unsaved edits. Save a new draft version before validation or publication. "
                  : ""}
                Publication is validated by the server. Coding content also
                needs compiled references and representative evaluator tests.
              </p>
            </section>
          )}
          {q.isPending ? (
            <Loading />
          ) : q.isError ? (
            <ErrorState error={q.error} />
          ) : (
            <section className="panel admin-list">
              {rows(q.data).map((c) => (
                <button className="list-row" key={c.id} onClick={() => edit(c)}>
                  <span className="admin-kind">{c.kind}</span>
                  <div>
                    <strong>{c.title}</strong>
                    <small>
                      {c.id} · v{c.version}
                    </small>
                  </div>
                  <Badge>{c.publication ?? c.status ?? "DRAFT"}</Badge>
                  <span>{c.access}</span>
                  <ArrowUpRight size={17} />
                </button>
              ))}
            </section>
          )}
        </>
      )}
      {tab === "analytics" &&
        (analytics.isPending ? (
          <Loading />
        ) : analytics.isError ? (
          <ErrorState error={analytics.error} />
        ) : (
          <section className="panel">
            <h2>Coarse product activity</h2>
            <p className="muted">
              Real persisted events only. Development seed accounts and
              synthetic scenario evidence do not represent customer traction.
            </p>
            <JsonBlock value={analytics.data} />
          </section>
        ))}
      {tab === "pack" && <PackAdmin />}
      {tab === "audit" &&
        (audit.isPending ? (
          <Loading />
        ) : audit.isError ? (
          <ErrorState error={audit.error} />
        ) : (
          <section className="panel">
            <h2>Privileged changes</h2>
            {rows(audit.data).length ? (
              rows(audit.data).map((a, i) => (
                <div className="audit-row" key={a.id ?? i}>
                  <Shield size={16} />
                  <JsonBlock value={a} />
                </div>
              ))
            ) : (
              <Empty title="No privileged changes recorded yet." />
            )}
          </section>
        ))}
    </>
  );
}
function PackAdmin() {
  const { user } = useSession();
  const q = useQuery({
    queryKey: ["admin", user?.id, "pack"],
    queryFn: () => api<Row>("/admin/pack"),
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [edited, setEdited] = useState(false);
  const [result, setResult] = useState<Row>();
  const action = useAction();
  useEffect(() => {
    if (q.data && !edited)
      setSelected(
        rows(q.data.items)
          .filter((item) => item.access === "PACK")
          .map((item) => item.id),
      );
  }, [q.data, edited]);
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  return (
    <section className="panel pack-admin">
      <div className="section-heading compact">
        <div>
          <div className="eyebrow">ONE-TIME ENTITLEMENT</div>
          <h2>{q.data.product.title}</h2>
        </div>
        <Badge>
          {q.data.product.currency} {Number(q.data.product.priceMinor) / 100}
        </Badge>
      </div>
      <p className="muted small">{q.data.pricingConfiguration}</p>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const r = await action.run(
            "/admin/pack",
            "PUT",
            { contentIds: selected },
            "Pack access drafts created",
          );
          if (r) {
            setResult(r);
            setEdited(false);
          }
        }}
      >
        <div className="pack-items">
          {rows(q.data.items).map((item) => (
            <label key={item.id}>
              <input
                type="checkbox"
                disabled={item.id === "the-last-seat"}
                checked={selected.includes(item.id)}
                onChange={(event) => {
                  setEdited(true);
                  setSelected((value) =>
                    event.target.checked
                      ? [...value, item.id]
                      : value.filter((id) => id !== item.id),
                  );
                }}
              />
              <div>
                <strong>{item.title}</strong>
                <small>
                  {item.id === "the-last-seat"
                    ? "Always free"
                    : selected.includes(item.id)
                      ? "Include in paid pack"
                      : "Free access"}{" "}
                  · {item.publication} · v{item.currentVersion}
                </small>
              </div>
            </label>
          ))}
        </div>
        <div className="notice compact">
          <Lock size={17} />
          <span>
            Changing access creates immutable drafts. Preview, validate and
            publish each changed incident explicitly in Content.
          </span>
        </div>
        <SaveButton busy={action.busy}>Create access-change drafts</SaveButton>
        <FormError message={action.error} />
        {result && <JsonBlock value={result} />}
      </form>
    </section>
  );
}
