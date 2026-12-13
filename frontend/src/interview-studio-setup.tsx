import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  ListChecks,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "./api";
import { ErrorState, Loading, useUnsaved } from "./ui";
import {
  studioRows,
  type CreditQuote,
  type LiveSession,
  type StudioCatalogue,
  type StudioProfile,
  type StudioSetup,
} from "./interview-studio-types";

const initialSetup = (): StudioSetup => ({
  category: "TECH",
  company: "Generic practice",
  role: "Backend developer",
  blueprintId: "",
  experience: "1–3 years",
  difficulty: "INTERMEDIATE",
  targetSkills: [],
  codingLanguage: "java",
  durationMinutes: 15,
  journeyMode: "FULL",
  selectedRound: 0,
  language: "en",
  mode: "SIMULATION",
  profileId: null,
  jobDescription: "",
});
const optionName = (
  value: string | { id?: string; name?: string; label?: string },
) =>
  typeof value === "string"
    ? value
    : (value.label ?? value.name ?? value.id ?? "");
const rolesFor = (
  catalogue: StudioCatalogue,
  category: StudioSetup["category"],
) => {
  const rows = Array.isArray(catalogue.roles)
    ? catalogue.roles
    : catalogue.roles?.[category];
  return (Array.isArray(rows) ? rows : []).map(optionName).filter(Boolean);
};
export function StudioSetupPanel({
  ownerId,
  catalogue,
  onCreated,
  onProfile,
  onHistory,
}: {
  ownerId: string;
  catalogue: StudioCatalogue;
  onCreated: (session: LiveSession) => void;
  onProfile: () => void;
  onHistory: () => void;
}) {
  const first =
    catalogue.blueprints.find((blueprint) => blueprint.category === "TECH") ??
    catalogue.blueprints[0];
  const [setup, setSetup] = useState<StudioSetup>(() => ({
    ...initialSetup(),
    ...(first
      ? {
          category: first.category,
          difficulty: first.level,
          role: rolesFor(catalogue, first.category)[0] ?? initialSetup().role,
          blueprintId: first.id,
          blueprintVersion: first.version,
        }
      : {}),
  }));
  const [skills, setSkills] = useState(""),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [quoting, setQuoting] = useState(false),
    [rejected, setRejected] = useState(false),
    [refreshing, setRefreshing] = useState(false),
    [error, setError] = useState(""),
    [quote, setQuote] = useState<CreditQuote | null>(null);
  const [pending, setPending] = useState<{
    clientRequestId: string;
    aiConsent: true;
    setup: StudioSetup;
  } | null>(null);
  const lock = useRef(false),
    alive = useRef(true);
  const client = useQueryClient();
  const currentDuration = useRef(setup.durationMinutes);
  currentDuration.current = setup.durationMinutes;
  const [savedSignature, setSavedSignature] = useState("");
  const profiles = useQuery({
    queryKey: ["studio-profiles", ownerId],
    queryFn: async () =>
      studioRows(
        await api<{ items: StudioProfile[] }>("/interview-studio/profiles"),
      ),
    retry: false,
  });
  const blueprint = catalogue.blueprints.find(
    (entry) => entry.id === setup.blueprintId,
  );
  const roleOptions = Array.isArray(catalogue.roles)
    ? catalogue.roles
    : catalogue.roles?.[setup.category];
  const formSignature = JSON.stringify({ setup, skills, consent });
  const initialSignature = useRef(formSignature);
  const dirty =
    Boolean(pending) ||
    formSignature !== (savedSignature || initialSignature.current);
  useUnsaved(dirty);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  function change<K extends keyof StudioSetup>(key: K, value: StudioSetup[K]) {
    setSetup((previous) => ({ ...previous, [key]: value }));
    setQuote(null);
  }
  async function checkQuote() {
    if (quoting) return;
    setQuoting(true);
    setError("");
    const minutes = setup.durationMinutes;
    try {
      const result = await api<CreditQuote>(
        "/interview-studio/credits/quote",
        "POST",
        { maxSeconds: minutes * 60 },
      );
      if (alive.current && minutes === currentDuration.current)
        setQuote(result);
    } catch (failure) {
      if (alive.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Credit quote unavailable. No credits have been reserved.",
        );
    } finally {
      if (alive.current) setQuoting(false);
    }
  }
  async function create() {
    if (lock.current || refreshing || !blueprint || !consent) return;
    const targetSkills = skills
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (
      targetSkills.length > 12 ||
      targetSkills.some((entry) => entry.length > 80)
    ) {
      setError("Choose up to12 target skills, each up to80 characters.");
      return;
    }
    const body = pending ?? {
      clientRequestId: crypto.randomUUID(),
      aiConsent: true as const,
      setup: {
        ...setup,
        category: blueprint.category,
        difficulty: blueprint.level,
        targetSkills,
        blueprintVersion: blueprint.version,
      },
    };
    lock.current = true;
    setBusy(true);
    setRejected(false);
    setError("");
    setPending(body);
    try {
      const session = await api<LiveSession>(
        "/interview-studio/sessions",
        "POST",
        body,
      );
      if (alive.current) {
        setPending(null);
        setConsent(false);
        setSavedSignature(JSON.stringify({ setup, skills, consent: false }));
        onCreated(session);
      }
    } catch (failure) {
      if (alive.current) {
        setRejected(
          failure instanceof ApiError &&
            [400, 403, 404, 409].includes(failure.status),
        );
        setError(
          failure instanceof Error
            ? failure.message
            : "Session creation is unconfirmed. Check your saved interviews or retry the same request.",
        );
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function editRejectedSetup() {
    if (!rejected || !pending || busy || refreshing) return;
    setPending(null);
    setRejected(false);
    setQuote(null);
    setError("");
    setRefreshing(true);
    try {
      const latest = await api<StudioCatalogue>("/interview-studio/catalogue");
      if (!Array.isArray(latest.blueprints))
        throw new Error("The updated blueprint catalogue could not be read.");
      if (alive.current)
        client.setQueryData(["studio-catalogue", ownerId], latest);
    } catch (failure) {
      if (alive.current)
        setError(
          (failure instanceof Error
            ? failure.message
            : "Available blueprints could not refresh.") +
            " Your setup fields are preserved; review the selected blueprint before saving again.",
        );
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }
  return (
    <div className="is-setup-layout">
      <section className="is-panel">
        <div className="is-section-heading">
          <div>
            <span className="eyebrow">MAKE IT RELEVANT TO YOU</span>
            <h2>Set up your interview</h2>
          </div>
          <span className="badge">Private practice</span>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <fieldset
            className="is-fields"
            disabled={busy || refreshing || Boolean(pending)}
          >
            <div className="is-fields-two">
              <label className="is-target-field">
                Company context
                <input
                  list="studio-companies"
                  placeholder="Search or type a company"
                  required
                  maxLength={120}
                  value={setup.company}
                  onChange={(event) => change("company", event.target.value)}
                />
                <datalist id="studio-companies">
                  {(catalogue.companies ?? [])
                    .map(optionName)
                    .filter(Boolean)
                    .map((name) => (
                      <option key={name} value={name} />
                    ))}
                </datalist>
              </label>
              <label className="is-target-field">
                Target role
                <input
                  list="studio-roles"
                  placeholder="Search or type a role"
                  required
                  maxLength={120}
                  value={setup.role}
                  onChange={(event) => change("role", event.target.value)}
                />
                <datalist id="studio-roles">
                  {(Array.isArray(roleOptions) ? roleOptions : [])
                    .map(optionName)
                    .filter(Boolean)
                    .map((name) => (
                      <option key={name} value={name} />
                    ))}
                </datalist>
              </label>
              <label>
                Interview category
                <select
                  value={setup.category}
                  onChange={(event) => {
                    const category = event.target
                        .value as StudioSetup["category"],
                      next =
                        catalogue.blueprints.find(
                          (entry) =>
                            entry.category === category &&
                            entry.level === setup.difficulty,
                        ) ??
                        catalogue.blueprints.find(
                          (entry) => entry.category === category,
                        );
                    setSetup((previous) => ({
                      ...previous,
                      category,
                      difficulty: next?.level ?? previous.difficulty,
                      role:
                        rolesFor(catalogue, previous.category).includes(
                          previous.role,
                        ) || previous.role === initialSetup().role
                          ? (rolesFor(catalogue, category)[0] ?? previous.role)
                          : previous.role,
                      blueprintId: next?.id ?? "",
                      blueprintVersion: next?.version,
                      selectedRound: 0,
                    }));
                    setQuote(null);
                  }}
                >
                  {[
                    { id: "TECH", label: "Technical" },
                    { id: "MANAGEMENT", label: "Management" },
                    { id: "GENERAL", label: "General" },
                  ].map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Practice blueprint
                <select
                  required
                  value={setup.blueprintId}
                  onChange={(event) => {
                    const next = catalogue.blueprints.find(
                      (entry) => entry.id === event.target.value,
                    );
                    setSetup((previous) => ({
                      ...previous,
                      blueprintId: event.target.value,
                      blueprintVersion: next?.version,
                      difficulty: next?.level ?? previous.difficulty,
                      selectedRound: 0,
                    }));
                  }}
                >
                  <option value="">Select a published blueprint</option>
                  {catalogue.blueprints
                    .filter((entry) => entry.category === setup.category)
                    .map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title}
                      </option>
                    ))}
                </select>
              </label>

              <label>
                Experience
                <input
                  required
                  maxLength={100}
                  value={setup.experience}
                  onChange={(event) => change("experience", event.target.value)}
                />
              </label>
              <label>
                Difficulty
                <select
                  value={blueprint?.level ?? setup.difficulty}
                  onChange={(event) => {
                    const difficulty = event.target
                        .value as StudioSetup["difficulty"],
                      next = catalogue.blueprints.find(
                        (item) =>
                          item.category === setup.category &&
                          item.level === difficulty,
                      );
                    if (!next) return;
                    setSetup((previous) => ({
                      ...previous,
                      difficulty,
                      blueprintId: next.id,
                      blueprintVersion: next.version,
                      selectedRound: 0,
                    }));
                    setQuote(null);
                  }}
                >
                  {(["BEGINNER", "INTERMEDIATE", "ADVANCED"] as const).map(
                    (value) => (
                      <option
                        key={value}
                        value={value}
                        disabled={
                          !catalogue.blueprints.some(
                            (item) =>
                              item.category === setup.category &&
                              item.level === value,
                          )
                        }
                      >
                        {value[0] + value.slice(1).toLowerCase()}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Coding language
                <select
                  value={setup.codingLanguage}
                  onChange={(event) =>
                    change(
                      "codingLanguage",
                      event.target.value as StudioSetup["codingLanguage"],
                    )
                  }
                >
                  {["java", "python", "javascript", "typescript", "sql"].map(
                    (language) => (
                      <option key={language} value={language}>
                        {
                          {
                            java: "Java",
                            python: "Python",
                            javascript: "JavaScript",
                            typescript: "TypeScript",
                            sql: "SQL",
                          }[language]
                        }
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                Maximum active minutes
                <select
                  value={setup.durationMinutes}
                  onChange={(event) =>
                    change("durationMinutes", Number(event.target.value))
                  }
                >
                  {[15, 30, 45, 60].map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {minutes} minutes
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <details className="is-setup-options">
              <summary>More personalization</summary>
              <div className="is-fields">
                <div className="is-fields-two">
                  <label>
                    Practice format
                    <select
                      value={setup.journeyMode}
                      onChange={(event) =>
                        change(
                          "journeyMode",
                          event.target.value as "FULL" | "ROUND",
                        )
                      }
                    >
                      <option value="FULL">Full interview journey</option>
                      <option value="ROUND">One selected round</option>
                    </select>
                  </label>
                  {setup.journeyMode === "ROUND" && (
                    <label>
                      Selected round
                      <select
                        value={setup.selectedRound}
                        onChange={(event) =>
                          change("selectedRound", Number(event.target.value))
                        }
                      >
                        {blueprint?.rounds.map((round, index) => (
                          <option key={round.position ?? index} value={index}>
                            {round.title}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Interview mode
                    <select
                      value={setup.mode}
                      onChange={(event) =>
                        change(
                          "mode",
                          event.target.value as "SIMULATION" | "COACHING",
                        )
                      }
                    >
                      <option value="SIMULATION">Interview simulation</option>
                      <option value="COACHING">Coaching practice</option>
                    </select>
                  </label>
                  <label>
                    Spoken language
                    <select value="en" disabled>
                      <option value="en">English</option>
                    </select>
                  </label>
                </div>
                <label>
                  Target skills (comma-separated)
                  <input
                    value={skills}
                    maxLength={1600}
                    onChange={(event) => setSkills(event.target.value)}
                    placeholder="Transactions, API design, communication"
                  />
                </label>
                <label>
                  Approved profile
                  <select
                    value={setup.profileId ?? ""}
                    onChange={(event) =>
                      change("profileId", event.target.value || null)
                    }
                  >
                    <option value="">Skip resume / profile</option>
                    {profiles.data?.map((profile) => (
                      <option
                        key={profile.id}
                        value={profile.id}
                        disabled={!profile.approved}
                      >
                        {profile.targetRole || "Practice profile"}
                        {profile.approved
                          ? " · approved"
                          : " · approval required"}
                      </option>
                    ))}
                  </select>
                </label>
                {profiles.isPending && <Loading />}
                {profiles.isError && (
                  <ErrorState error={profiles.error} retry={profiles.refetch} />
                )}
                <button type="button" onClick={onProfile}>
                  Upload or review a profile
                </button>
                <label>
                  Job description (optional)
                  <textarea
                    rows={5}
                    maxLength={10000}
                    value={setup.jobDescription}
                    onChange={(event) =>
                      change("jobDescription", event.target.value)
                    }
                    placeholder="Paste the role's responsibilities and requirements. Avoid secrets or customer information."
                  />
                </label>
              </div>
            </details>
            <label className="is-check">
              <input
                type="checkbox"
                required
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              I opt in to the configured AI processing this interview context
              and my live audio when I join. The next screen requests a required
              camera and microphone check. Camera preview stays on my device;
              appearance and movement are not graded.
            </label>
          </fieldset>
          <p className="is-small">
            Company context customizes original practice. These prompts are not
            official company questions and do not claim affiliation, interview
            frequency or employment outcomes.
          </p>
          {!catalogue.capabilities.liveConfigured && (
            <p className="is-notice">
              {catalogue.capabilities.reason ||
                "Live Gemini interview audio is not configured."}{" "}
              You can save setup and work on your private drafts. Joining is
              unavailable and no live time will be charged.
            </p>
          )}
          {error && (
            <p role="alert" className="is-error">
              {error}
            </p>
          )}
          <div className="is-action-row">
            <button
              type="submit"
              className="primary"
              disabled={busy || refreshing || !blueprint}
            >
              {refreshing
                ? "Refreshing available blueprints…"
                : busy
                  ? "Saving setup…"
                  : pending
                    ? "Retry same setup request"
                    : "Start interview"}
              <ArrowRight size={15} />
            </button>
            {!consent && !pending && (
              <span className="is-small">
                Confirm consent to continue. The next screen checks devices
                locally; no live AI audio or active-time charge starts during
                prejoin.
              </span>
            )}
            {pending && (
              <button type="button" disabled={busy} onClick={onHistory}>
                Check saved interviews
              </button>
            )}
            {pending && rejected && (
              <button
                type="button"
                disabled={busy || refreshing}
                onClick={() => void editRejectedSetup()}
              >
                Edit rejected setup
              </button>
            )}
          </div>
        </form>
      </section>
      <aside className="is-setup-rail">
        <section className="is-panel">
          <h2>
            <ListChecks size={17} /> Your proposed rounds
          </h2>
          {blueprint ? (
            <>
              <h3>{blueprint.title}</h3>
              <p>{blueprint.summary}</p>
              <ol className="is-round-list">
                {blueprint.rounds
                  .filter(
                    (_round, index) =>
                      setup.journeyMode === "FULL" ||
                      index === setup.selectedRound,
                  )
                  .map((round, index) => (
                    <li key={round.position ?? index}>
                      <span>{index + 1}</span>
                      <div>
                        <strong>{round.title}</strong>
                        <small>
                          {round.taskKind.toLowerCase()} · authored target
                          {round.minutes}min
                        </small>
                      </div>
                    </li>
                  ))}
              </ol>
              <p className="is-small">
                {blueprint.sourceLabel || "Original Quavik practice blueprint"}.
                The saved session freezes its blueprint version.
              </p>
            </>
          ) : (
            <p>No published blueprint is available for this category.</p>
          )}
        </section>
        <section className="is-panel">
          <h2>
            <Clock3 size={17} /> Your maximum budget
          </h2>
          <p>
            You authorize at most{" "}
            <strong>{setup.durationMinutes} active minutes</strong>. The server
            reserves and settles each round; the browser cannot report billable
            time.
          </p>
          <button
            type="button"
            disabled={quoting || busy}
            onClick={() => void checkQuote()}
          >
            {quoting ? "Checking budget…" : "Check credit budget"}
          </button>
          {quote && (
            <div className="is-quote" role="status">
              <strong>
                {quote.canReserve ? (
                  <>
                    <CheckCircle2 size={15} /> Budget can be reserved
                  </>
                ) : (
                  "More credit is needed"
                )}
              </strong>
              <p>
                {quote.requiredSeconds}s required · {quote.availableSeconds}s
                available
                {quote.shortfallSeconds > 0
                  ? ` · ${quote.shortfallSeconds}s shortfall`
                  : ""}
              </p>
              <small>This quote is not a reservation or a charge.</small>
            </div>
          )}
          <p className="is-small">
            <ShieldCheck size={13} /> Credits are consumed only under the
            server's active-time policy. Muting is not pausing.
          </p>
        </section>
      </aside>
    </div>
  );
}
