import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  Copy,
  ExternalLink,
  Eye,
  Code2,
  Globe2,
  LockKeyhole,
  MapPin,
  Pencil,
  Save,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import {
  Field,
  FormError,
  Loading,
  useAction,
  useSession,
  useUnsaved,
} from "./ui";
import { learningDateTime } from "./time";
import "./profile.css";

export const PROFILE_COLORS = [
  "BLUE",
  "VIOLET",
  "TEAL",
  "AMBER",
  "CORAL",
  "SLATE",
] as const;
type AvatarColor = (typeof PROFILE_COLORS)[number];
export interface ProfileFields {
  displayName: string;
  handle: string;
  headline: string;
  bio: string;
  location: string;
  githubUrl: string;
  linkedinUrl: string;
  websiteUrl: string;
  avatarColor: AvatarColor;
  joinedAt?: string;
  isPublic: boolean;
  showStats: boolean;
  showActivity: boolean;
  timezone?: string;
  version?: number;
}
interface ProgressRow {
  total: number;
  completed: number;
  verified: number;
  selfCompleted: number;
  knowledgeChecks: number;
  attempted: number;
}
interface ProfileStats {
  scope: "LIFETIME";
  breakdownScope?: string;
  verified: { dsa: number; sql: number; labs: number; total: number };
  selfCompleted: number;
  knowledgeChecks: number;
  read: number;
  submittedAttempts: number;
  sampleRuns: number;
  selfReportedLabReports: number;
  focusSeconds: number;
  byKind: (ProgressRow & { kind: string })[];
  byDifficulty: (ProgressRow & { difficulty: string })[];
  byTopic: (ProgressRow & { topic: string })[];
  rules: string[];
}
export interface ProfileActivity {
  year: number;
  timezone: string;
  today: string;
  days: { date: string; count: number }[];
  activeDays: number;
  totalActivities: number;
  currentStreak: number;
  longestStreak: number;
  rules: string[];
}
export interface ProfileEnvelope {
  isOwner: boolean;
  preview?: boolean;
  profile: ProfileFields;
  selectedYear: number;
  stats?: ProfileStats;
  activity?: ProfileActivity;
  availableYears?: number[];
  recentActivity?: {
    date: string;
    occurredAt: string;
    type: string;
    label: string;
    contentId?: string;
    title?: string;
    kind?: string;
    provenance?: string;
  }[];
  caseStudies: {
    title: string;
    url: string;
    provenance: string;
    updatedAt: string;
    incidentTitle: string;
  }[];
  rules: string[];
}
type EditableProfile = Omit<ProfileFields, "version" | "joinedAt"> & {
  timezone: string;
};
function editFields(profile: ProfileFields, timezone: string): EditableProfile {
  return {
    displayName: profile.displayName,
    handle: profile.handle ?? "",
    headline: profile.headline ?? "",
    bio: profile.bio ?? "",
    location: profile.location ?? "",
    timezone: profile.timezone ?? timezone,
    githubUrl: profile.githubUrl ?? "",
    linkedinUrl: profile.linkedinUrl ?? "",
    websiteUrl: profile.websiteUrl ?? "",
    avatarColor: PROFILE_COLORS.includes(profile.avatarColor)
      ? profile.avatarColor
      : "BLUE",
    isPublic: profile.isPublic === true,
    showStats: profile.showStats === true,
    showActivity: profile.showActivity === true,
  };
}
function initials(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => Array.from(part)[0] ?? "")
      .join("")
      .toUpperCase() || "L"
  );
}
function count(value: number) {
  return Number.isFinite(value) ? value.toLocaleString() : "—";
}
function focusDuration(seconds: number) {
  return seconds < 60
    ? `${count(seconds)}s`
    : `${count(Math.floor(seconds / 60))}m`;
}
export function safeProfileLink(value: string): string | undefined {
  if (
    !value ||
    value.includes("\\") ||
    [...value].some(
      (character) =>
        character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
    )
  )
    return;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      hostname !== "localhost" &&
      !hostname.endsWith(".") &&
      !hostname.endsWith(".localhost") &&
      !hostname.includes(":") &&
      !/^\d+\.\d+\.\d+\.\d+$/.test(hostname)
    )
      return url.href;
  } catch {
    /* Invalid authored URLs are displayed as text, never followed. */
  }
}
function publicPath(handle: string) {
  return "/profile/" + encodeURIComponent(handle);
}

export function ProfilePage() {
  const { handle } = useParams<{ handle?: string }>();
  const canonicalHandle = handle?.toLowerCase();
  const ownerRoute = !handle;
  const { user } = useSession();
  const queryClient = useQueryClient();
  const action = useAction();
  const yearScope = ownerRoute
    ? `owner:${user?.id ?? "anonymous"}`
    : `public:${canonicalHandle}`;
  const [yearSelection, setYearSelection] = useState<{
    scope: string;
    year?: number;
  }>({ scope: yearScope });
  const year =
    yearSelection.scope === yearScope ? yearSelection.year : undefined;
  const yearQuery = year === undefined ? "" : `?year=${year}`;
  const [preview, setPreview] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const [copyFallback, setCopyFallback] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);
  const ownerId = user?.id;
  useEffect(() => {
    setPreview(false);
    setEditing(false);
    setNotice("");
    setCopyFallback("");
  }, [canonicalHandle, ownerId]);
  const profile = useQuery<ProfileEnvelope>({
    queryKey: ownerRoute
      ? ["profile", "owner", ownerId, year ?? "current"]
      : ["profile", "public", canonicalHandle, year ?? "current"],
    queryFn: () =>
      api<ProfileEnvelope>(
        ownerRoute
          ? `/profile/me${yearQuery}`
          : `/profiles/${encodeURIComponent(canonicalHandle!)}${yearQuery}`,
      ),
    enabled: !ownerRoute || !!user,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: ownerRoute ? false : 30000,
    placeholderData: undefined,
    retry: false,
  });
  const publicPreview = useQuery<ProfileEnvelope>({
    queryKey: ["profile", "preview", ownerId, year ?? "current"],
    queryFn: () => api<ProfileEnvelope>(`/profile/me/preview${yearQuery}`),
    enabled: ownerRoute && !!user && preview,
    staleTime: 0,
    refetchOnMount: "always",
    placeholderData: undefined,
    retry: false,
  });
  const view = ownerRoute && preview ? publicPreview : profile;
  const canEdit = ownerRoute && !!user && !preview;
  const purgePublic = (previousHandle?: string) => {
    if (previousHandle)
      queryClient.removeQueries({
        queryKey: ["profile", "public", previousHandle.toLowerCase()],
      });
  };
  const closeEditor = (keptDraft = false) => {
    setEditing(false);
    if (keptDraft)
      setNotice("Your unsaved profile draft remains in this browser session.");
    requestAnimationFrame(() =>
      editButton.current?.focus({ preventScroll: true }),
    );
  };
  if (ownerRoute && !user)
    return (
      <section className="lr-profile lr-profile-state">
        <LockKeyhole size={32} />
        <h1>Your learning profile</h1>
        <p>
          Sign in to manage your profile, see your learning activity, and choose
          what to share.
        </p>
        <Link className="button primary" to="/login">
          Sign in
        </Link>
      </section>
    );
  if (view.isPending)
    return (
      <div className="lr-profile">
        <Loading />
      </div>
    );
  if (view.isError || !view.data)
    return (
      <section className="lr-profile lr-profile-state">
        <LockKeyhole size={30} />
        <h1>
          {view.error instanceof ApiError && view.error.status === 404
            ? "Profile not available"
            : "Could not load this profile"}
        </h1>
        <p>
          {view.error instanceof ApiError && view.error.status === 404
            ? "This profile is private or does not exist."
            : view.error instanceof Error
              ? view.error.message
              : "Please try again."}
        </p>
        <button type="button" onClick={() => view.refetch()}>
          Try again
        </button>
        {preview && (
          <button type="button" onClick={() => setPreview(false)}>
            Back to my profile
          </button>
        )}
      </section>
    );
  const data = view.data;
  const identity = data.profile;
  const ownProfile = profile.data?.profile;
  const activity = data.activity;
  const displayedYear = year ?? data.selectedYear;
  const years = [
    ...new Set([
      displayedYear,
      ...(data.availableYears ?? [data.selectedYear]),
    ]),
  ].sort((a, b) => b - a);
  const currentPublicPath =
    ownProfile?.isPublic && ownProfile.handle
      ? publicPath(ownProfile.handle)
      : "";
  return (
    <div
      className={
        "lr-profile " + (!ownerRoute ? "lr-profile-public" : "lr-profile-owner")
      }
    >
      {ownerRoute && (
        <div
          className={
            "lr-profile-visibility-banner " + (preview ? "is-preview" : "")
          }
        >
          <span>
            {preview ? (
              <Eye size={15} />
            ) : ownProfile?.isPublic ? (
              <Globe2 size={15} />
            ) : (
              <LockKeyhole size={15} />
            )}
            {preview
              ? "Public preview — only information selected for sharing appears below."
              : ownProfile?.isPublic
                ? "Your profile is public. You control the details you share."
                : "Your profile is private. Only you can see this page."}
          </span>
          {preview ? (
            <button type="button" onClick={() => setPreview(false)}>
              <ArrowLeft size={14} />
              Back to my profile
            </button>
          ) : (
            <button type="button" onClick={() => setPreview(true)}>
              <Eye size={14} />
              Preview public profile
            </button>
          )}
        </div>
      )}
      <FormError message={action.error} />
      {notice && (
        <p className="lr-profile-notice" role="status">
          {notice}
        </p>
      )}
      <div className="lr-profile-layout">
        <div className="lr-profile-main">
          <article className="lr-profile-card lr-profile-identity">
            <div className="lr-profile-cover" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="lr-profile-identity-content">
              <div
                className="lr-profile-avatar"
                data-color={identity.avatarColor}
              >
                {initials(identity.displayName)}
              </div>
              <div className="lr-profile-identity-actions">
                {canEdit && (
                  <button
                    ref={editButton}
                    type="button"
                    onClick={() => {
                      setNotice("");
                      setEditing(true);
                    }}
                  >
                    <Pencil size={13} />
                    Edit profile
                  </button>
                )}
              </div>
              <div className="lr-profile-name-row">
                <h1>{identity.displayName}</h1>
                {identity.handle && (
                  <span className="lr-profile-handle">@{identity.handle}</span>
                )}
                {canEdit && (
                  <span className="lr-profile-visibility-pill">
                    {identity.isPublic ? "Public" : "Private"}
                  </span>
                )}
              </div>
              {identity.headline && (
                <p className="lr-profile-headline">{identity.headline}</p>
              )}
              {identity.bio && <p className="lr-profile-bio">{identity.bio}</p>}
              <div className="lr-profile-meta">
                {identity.location && (
                  <span>
                    <MapPin size={13} />
                    {identity.location}
                  </span>
                )}
                {identity.joinedAt && (
                  <span>
                    <CalendarDays size={13} />
                    Joined{" "}
                    {new Date(identity.joinedAt).toLocaleDateString("en-US", {
                      month: "short",
                      year: "numeric",
                      timeZone: "UTC",
                    })}
                  </span>
                )}
              </div>
              <div className="lr-profile-socials">
                {(
                  [
                    { key: "githubUrl", label: "GitHub", icon: Code2 },
                    {
                      key: "linkedinUrl",
                      label: "LinkedIn",
                      icon: ExternalLink,
                    },
                    { key: "websiteUrl", label: "Website", icon: Globe2 },
                  ] as const
                ).map((item) => {
                  const destination = safeProfileLink(identity[item.key]);
                  return destination ? (
                    <a
                      key={item.key}
                      href={destination}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      <item.icon size={14} />
                      {item.label}
                      <ArrowUpRight size={11} />
                    </a>
                  ) : null;
                })}
              </div>
            </div>
          </article>
          <section className="lr-profile-card lr-profile-activity">
            <div className="lr-profile-section-heading">
              <h2>Consistency</h2>
              {activity && (
                <div>
                  <span>{activity.timezone}</span>
                  <label>
                    <span className="sr-only">Activity year</span>
                    <select
                      aria-label="Activity year"
                      value={displayedYear}
                      onChange={(event) =>
                        setYearSelection({
                          scope: yearScope,
                          year: Number(event.target.value),
                        })
                      }
                    >
                      {years.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
            {activity ? (
              <>
                <ActivityCalendar activity={activity} />
                <div className="lr-profile-activity-totals">
                  <div>
                    <strong>{count(activity.totalActivities)}</strong>
                    <span>Recorded actions</span>
                  </div>
                  <div>
                    <strong>{count(activity.activeDays)}</strong>
                    <span>Active days</span>
                  </div>
                  <div>
                    <strong>{count(activity.longestStreak)}</strong>
                    <span>Longest day streak</span>
                  </div>
                  <div>
                    <strong>{count(activity.currentStreak)}</strong>
                    <span>Current day streak</span>
                  </div>
                </div>
                {activity.totalActivities === 0 && (
                  <p className="lr-profile-empty-copy">
                    No recorded learning activity in {activity.year} yet. Saved
                    code drafts and page views do not create activity.
                  </p>
                )}
                <Rules
                  title="What counts as activity?"
                  rules={activity.rules}
                />
              </>
            ) : (
              <PrivateSection label="The activity calendar is private." />
            )}
          </section>
          <ProgressSummary stats={data.stats} />
          {data.recentActivity && (
            <section className="lr-profile-card lr-profile-recent">
              <div className="lr-profile-section-heading">
                <h2>Recent learning activity</h2>
                <span>Recorded actions</span>
              </div>
              {data.recentActivity.length ? (
                <ul>
                  {data.recentActivity.slice(0, 8).map((event, index) => (
                    <li key={`${event.occurredAt}-${index}`}>
                      <span className="lr-profile-timeline-dot" />
                      <div>
                        <strong>{event.title ?? event.label}</strong>
                        <small>
                          {event.label} ·{" "}
                          {learningDateTime(
                            event.occurredAt,
                            activity?.timezone ?? "UTC",
                          )}
                        </small>
                      </div>
                      {event.provenance && (
                        <EvidenceLabel value={event.provenance} />
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="lr-profile-empty-copy">
                  Your next recorded learning action will appear here.
                </p>
              )}
            </section>
          )}
        </div>
        <aside className="lr-profile-side" aria-label="Profile overview">
          <section className="lr-profile-card lr-profile-at-a-glance">
            <div className="lr-profile-section-heading">
              <h2>At a glance</h2>
            </div>
            {data.stats ? (
              <dl>
                <div>
                  <dt>Verified coding & labs</dt>
                  <dd>{count(data.stats.verified.total)}</dd>
                </div>
                <div>
                  <dt>Self-marked completions</dt>
                  <dd>{count(data.stats.selfCompleted)}</dd>
                </div>
                <div>
                  <dt>Knowledge checks passed</dt>
                  <dd>{count(data.stats.knowledgeChecks)}</dd>
                </div>
                <div>
                  <dt>Local lab reports</dt>
                  <dd>{count(data.stats.selfReportedLabReports)}</dd>
                </div>
                <div>
                  <dt>Recorded focus</dt>
                  <dd>{focusDuration(data.stats.focusSeconds)}</dd>
                </div>
              </dl>
            ) : (
              <PrivateSection label="Learning statistics are private." />
            )}
            <p className="lr-profile-small-note">
              Lifetime evidence. Separate from the selected calendar year.
            </p>
          </section>
          <section className="lr-profile-card lr-profile-evidence">
            <div className="lr-profile-section-heading">
              <h2>Clear learning evidence</h2>
              <ShieldCheck size={15} />
            </div>
            <p>
              Verified results come from trusted evaluation. Local reports are
              self-reported; reading and self-marking are separate evidence.
            </p>
            {canEdit && (
              <>
                <div className="lr-profile-sharing-actions">
                  <button
                    type="button"
                    disabled={!currentPublicPath}
                    title={
                      !currentPublicPath
                        ? "Publish your profile in Edit profile to create a public link."
                        : undefined
                    }
                    onClick={async () => {
                      const url = window.location.origin + currentPublicPath;
                      try {
                        await navigator.clipboard.writeText(url);
                        setNotice("Profile link copied.");
                        setCopyFallback("");
                      } catch {
                        setCopyFallback(url);
                        setNotice("Copy the profile link below.");
                      }
                    }}
                  >
                    <Copy size={13} />
                    Copy profile link
                  </button>
                  {currentPublicPath && (
                    <Link
                      to={currentPublicPath}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open public profile
                      <ExternalLink size={13} />
                    </Link>
                  )}
                  {ownProfile?.isPublic && (
                    <button
                      type="button"
                      disabled={action.busy}
                      className="lr-profile-revoke"
                      onClick={async () => {
                        const result = await action.run<ProfileEnvelope>(
                          "/profile/me",
                          "PUT",
                          {
                            ...editFields(ownProfile, user!.timezone),
                            expectedVersion: ownProfile.version ?? 0,
                            isPublic: false,
                          },
                          "Profile is now private",
                        );
                        if (result) {
                          purgePublic(ownProfile.handle);
                          setCopyFallback("");
                          setNotice(
                            "Your profile is private. Its public URL is no longer available.",
                          );
                        }
                      }}
                    >
                      <LockKeyhole size={13} />
                      Make profile private
                    </button>
                  )}
                </div>
                {!currentPublicPath && (
                  <p className="lr-profile-small-note">
                    Publish your profile in Edit profile to enable a public
                    link.
                  </p>
                )}
                {copyFallback && (
                  <Field label="Public profile link">
                    <input
                      readOnly
                      value={copyFallback}
                      onFocus={(event) => event.target.select()}
                    />
                  </Field>
                )}
              </>
            )}
            <Rules title="How this profile is measured" rules={data.rules} />
          </section>
        </aside>
      </div>
      {editing && canEdit && ownProfile && (
        <ProfileEditor
          key={user!.id}
          original={ownProfile}
          onClose={closeEditor}
          onSaved={() => {
            purgePublic(ownProfile.handle);
            setCopyFallback("");
            setNotice("Profile saved.");
            closeEditor();
          }}
        />
      )}
    </div>
  );
}

function PrivateSection({ label }: { label: string }) {
  return (
    <div className="lr-profile-private-section">
      <LockKeyhole size={20} />
      <p>{label}</p>
      <small>This learner chooses which information to share.</small>
    </div>
  );
}
function Rules({ title, rules }: { title: string; rules: string[] }) {
  return rules.length ? (
    <details className="lr-profile-rules">
      <summary>{title}</summary>
      <ul>
        {rules.map((rule, index) => (
          <li key={index}>{rule}</li>
        ))}
      </ul>
    </details>
  ) : null;
}
function EvidenceLabel({ value }: { value: string }) {
  const label =
    value === "VERIFIED"
      ? "VERIFIED"
      : value === "SELF_REPORTED"
        ? "SELF_REPORTED"
        : "UNVERIFIED";
  return (
    <span className={"lr-profile-evidence-label " + label.toLowerCase()}>
      {label}
    </span>
  );
}

export function ActivityCalendar({ activity }: { activity: ProfileActivity }) {
  const { year, today, timezone } = activity;
  const dates = useMemo(() => {
    const output: string[] = [];
    for (
      const date = new Date(Date.UTC(year, 0, 1));
      date.getUTCFullYear() === year;
      date.setUTCDate(date.getUTCDate() + 1)
    )
      output.push(date.toISOString().slice(0, 10));
    return output;
  }, [year]);
  const counts = new Map(activity.days.map((day) => [day.date, day.count]));
  const initial = Math.max(0, dates.indexOf(today));
  const [active, setActive] = useState(initial);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const hintId = useId();
  useEffect(() => {
    setActive(Math.max(0, dates.indexOf(today)));
  }, [dates, today]);
  const firstDay = new Date(`${year}-01-01T12:00:00Z`).getUTCDay();
  const columns = Math.ceil((firstDay + dates.length) / 7);
  const label = (date: string) =>
    `${new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(date + "T12:00:00Z"))}: ${count(counts.get(date) ?? 0)} recorded learning actions`;
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next =
      event.key === "ArrowLeft"
        ? index - 1
        : event.key === "ArrowRight"
          ? index + 1
          : event.key === "ArrowUp"
            ? index - 7
            : event.key === "ArrowDown"
              ? index + 7
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? dates.length - 1
                  : null;
    if (next === null) return;
    event.preventDefault();
    const bounded = Math.max(0, Math.min(dates.length - 1, next));
    setActive(bounded);
    const target = buttons.current[bounded];
    target?.focus({ preventScroll: true });
    const scroll = target?.closest<HTMLElement>(".lr-profile-heatmap-scroll");
    if (scroll && target) {
      const box = target.getBoundingClientRect(),
        container = scroll.getBoundingClientRect();
      if (box.left < container.left)
        scroll.scrollLeft -= container.left - box.left + 8;
      else if (box.right > container.right)
        scroll.scrollLeft += box.right - container.right + 8;
    }
  };
  const selected = dates[Math.min(active, dates.length - 1)];
  return (
    <figure
      className="lr-profile-calendar"
      aria-label={`Learning activity in ${year}`}
    >
      <p className="sr-only" id={hintId}>
        One calendar day is in the tab order. Use Left and Right for a day, Up
        and Down for a week, Home and End for the year edges. Dates follow{" "}
        {timezone}.
      </p>
      <div className="lr-profile-heatmap-scroll">
        <div
          className="lr-profile-calendar-canvas"
          style={{ "--calendar-columns": columns } as React.CSSProperties}
        >
          <div className="lr-profile-months" aria-hidden="true">
            {Array.from({ length: 12 }, (_, month) => {
              const index = dates.indexOf(
                `${year}-${String(month + 1).padStart(2, "0")}-01`,
              );
              return (
                <span
                  key={month}
                  style={{ gridColumn: Math.floor((firstDay + index) / 7) + 1 }}
                >
                  {new Intl.DateTimeFormat("en-US", {
                    month: "short",
                    timeZone: "UTC",
                  }).format(new Date(Date.UTC(year, month, 1)))}
                </span>
              );
            })}
          </div>
          <div className="lr-profile-calendar-labels" aria-hidden="true">
            <span>Sun</span>
            <span>Mon</span>
            <span>Tue</span>
            <span>Wed</span>
            <span>Thu</span>
            <span>Fri</span>
            <span>Sat</span>
          </div>
          <div className="lr-profile-heatmap">
            {dates.map((date, index) => {
              const total = counts.get(date) ?? 0;
              const level =
                total === 0
                  ? 0
                  : total === 1
                    ? 1
                    : total <= 3
                      ? 2
                      : total <= 7
                        ? 3
                        : 4;
              return (
                <button
                  type="button"
                  key={date}
                  ref={(element) => {
                    buttons.current[index] = element;
                  }}
                  className="lr-profile-day"
                  data-level={level}
                  data-date={date}
                  data-future={date > today || undefined}
                  aria-label={label(date)}
                  aria-describedby={hintId}
                  aria-pressed={active === index}
                  title={label(date)}
                  tabIndex={active === index ? 0 : -1}
                  style={{
                    gridColumn: Math.floor((firstDay + index) / 7) + 1,
                    gridRow: ((firstDay + index) % 7) + 1,
                  }}
                  onFocus={() => setActive(index)}
                  onClick={() => setActive(index)}
                  onKeyDown={(event) => navigate(event, index)}
                />
              );
            })}
          </div>
        </div>
      </div>
      <figcaption>
        <span className="lr-profile-calendar-detail" aria-live="polite">
          {selected
            ? label(selected)
            : "Select a date to see recorded activity."}
        </span>
        <span
          className="lr-profile-calendar-legend"
          aria-label="Color intensity: zero, one, two to three, four to seven, eight or more actions"
        >
          <small>Less</small>
          {[0, 1, 2, 3, 4].map((level) => (
            <i key={level} data-level={level} />
          ))}
          <small>More</small>
        </span>
      </figcaption>
    </figure>
  );
}

function ProgressSummary({ stats }: { stats?: ProfileStats }) {
  const [kind, setKind] = useState("DSA");
  const row = stats?.byKind.find((item) => item.kind === kind);
  const ratio = row?.total
    ? Math.min(1, Math.max(0, row.completed / row.total))
    : 0;
  const circumference = 2 * Math.PI * 42;
  return (
    <section className="lr-profile-card lr-profile-progress">
      <div className="lr-profile-section-heading">
        <h2>Learning progress</h2>
        <span>Recorded evidence</span>
      </div>
      {!stats ? (
        <PrivateSection label="Learning statistics are private." />
      ) : (
        <>
          <div className="lr-profile-kind-filters" aria-label="Progress area">
            {[
              ["DSA", "DSA"],
              ["SQL", "SQL"],
              ["DESIGN", "Design"],
              ["INCIDENT", "Labs"],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="lr-profile-progress-grid">
            <section className="lr-profile-progress-summary">
              <h3>
                {kind === "LESSON"
                  ? "Lesson"
                  : kind === "INCIDENT"
                    ? "Incident"
                    : kind}{" "}
                progress
              </h3>
              {row ? (
                <>
                  <div
                    className="lr-profile-donut"
                    role="img"
                    aria-label={`${row.completed} recorded completions out of ${row.total} currently published free items`}
                  >
                    <svg viewBox="0 0 100 100" aria-hidden="true">
                      <circle
                        cx="50"
                        cy="50"
                        r="42"
                        className="lr-donut-track"
                      />
                      <circle
                        cx="50"
                        cy="50"
                        r="42"
                        className="lr-donut-value"
                        strokeDasharray={`${circumference * ratio} ${circumference}`}
                      />
                    </svg>
                    <div>
                      <strong>{count(row.completed)}</strong>
                      <span>/ {count(row.total)}</span>
                      <small>Recorded</small>
                    </div>
                  </div>
                  <dl className="lr-profile-evidence-breakdown">
                    <div>
                      <dt>Verified</dt>
                      <dd>{count(row.verified)}</dd>
                    </div>
                    <div>
                      <dt>Self-marked</dt>
                      <dd>{count(row.selfCompleted)}</dd>
                    </div>
                    <div>
                      <dt>Checks passed</dt>
                      <dd>{count(row.knowledgeChecks)}</dd>
                    </div>
                    <div>
                      <dt>Attempted</dt>
                      <dd>{count(row.attempted)}</dd>
                    </div>
                  </dl>
                </>
              ) : (
                <p className="lr-profile-empty-copy">
                  No published free items in this learning area.
                </p>
              )}
            </section>
            <section className="lr-profile-topic-analysis">
              <h3>
                Topic coverage <small>All free learning areas</small>
              </h3>
              {stats.byTopic.length ? (
                <div className="lr-profile-topic-bars">
                  {stats.byTopic.map((topic) => (
                    <div key={topic.topic}>
                      <div>
                        <span>{topic.topic}</span>
                        <strong>
                          {count(topic.completed)} / {count(topic.total)}
                        </strong>
                      </div>
                      <div className="lr-profile-bar">
                        <span
                          style={{
                            width: `${topic.total ? Math.min(100, Math.max(0, (topic.completed / topic.total) * 100)) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="lr-profile-empty-copy">
                  No public topic breakdown yet.
                </p>
              )}
            </section>
          </div>
          <div className="lr-profile-difficulty">
            <h3>
              By difficulty <small>All free learning areas</small>
            </h3>
            <div>
              {stats.byDifficulty.map((difficulty) => (
                <article key={difficulty.difficulty}>
                  <span>{difficulty.difficulty}</span>
                  <strong>
                    {count(difficulty.completed)}{" "}
                    <small>/ {count(difficulty.total)}</small>
                  </strong>
                  <div className="lr-profile-bar">
                    <span
                      style={{
                        width: `${difficulty.total ? Math.min(100, Math.max(0, (difficulty.completed / difficulty.total) * 100)) : 0}%`,
                      }}
                    />
                  </div>
                </article>
              ))}
            </div>
          </div>
          <p className="lr-profile-small-note">
            Recorded completions combine retained self-marking, passed checks,
            and verified results. They are not a mastery score. Difficulty and
            topic bars cover the current published free catalogue.
          </p>
          <Rules title="Progress definitions" rules={stats.rules} />
        </>
      )}
    </section>
  );
}

interface ProfileDraft {
  fields: EditableProfile;
  baseline: EditableProfile;
  expectedVersion: number;
}
function ProfileEditor({
  original,
  onClose,
  onSaved,
}: {
  original: ProfileFields;
  onClose: (keptDraft?: boolean) => void;
  onSaved: () => void;
}) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const action = useAction();
  const initial = editFields(original, user!.timezone);
  const storageKey = `profile-edit:${user!.id}`;
  const [draft, setDraft] = useState<ProfileDraft>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as ProfileDraft;
        if (
          parsed.fields &&
          parsed.baseline &&
          Number.isInteger(parsed.expectedVersion)
        )
          return parsed;
      }
    } catch {
      /* Start from saved server data if a browser draft cannot be read. */
    }
    return {
      fields: initial,
      baseline: initial,
      expectedVersion: original.version ?? 0,
    };
  });
  const [storageError, setStorageError] = useState("");
  const [validation, setValidation] = useState<string[]>([]);
  const modal = useRef<HTMLElement>(null);
  const firstInput = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const dirty = JSON.stringify(draft.fields) !== JSON.stringify(draft.baseline);
  const stale = draft.expectedVersion !== (original.version ?? 0);
  useUnsaved(dirty);
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(draft));
      setStorageError("");
    } catch {
      setStorageError(
        "This browser could not retain your draft. Keep the editor open and save before leaving.",
      );
    }
  }, [storageKey, draft]);
  const requestClose = () => {
    if (action.busy) return;
    if (
      !dirty ||
      window.confirm(
        "Close the editor? Your unsaved profile draft will remain in this browser session.",
      )
    )
      onClose(dirty);
  };
  const closeRef = useRef(requestClose);
  closeRef.current = requestClose;
  useEffect(() => {
    const application =
      document.querySelector<HTMLElement>(".application-shell");
    const wasInert = application?.inert;
    const previousOverflow = document.body.style.overflow;
    if (application) application.inert = true;
    document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() =>
      firstInput.current?.focus({ preventScroll: true }),
    );
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      }
      if (event.key !== "Tab") return;
      const items = [
        ...(modal.current?.querySelectorAll<HTMLElement>(
          "button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href]",
        ) ?? []),
      ].filter(
        (element) =>
          element.getClientRects().length &&
          !element.closest("[hidden],[inert]"),
      );
      const first = items[0],
        last = items.at(-1);
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !modal.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus({ preventScroll: true });
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !modal.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", key);
      document.body.style.overflow = previousOverflow;
      if (application) application.inert = wasInert ?? false;
    };
  }, []);
  const set = <K extends keyof EditableProfile>(
    key: K,
    value: EditableProfile[K],
  ) =>
    setDraft((previous) => ({
      ...previous,
      fields: { ...previous.fields, [key]: value },
    }));
  const fields = draft.fields;
  const save = async () => {
    const errors: string[] = [];
    if (!fields.displayName.trim()) errors.push("Display name is required.");
    if (fields.handle && !/^[a-z0-9][a-z0-9_-]{2,29}$/.test(fields.handle))
      errors.push(
        "Use 3–30 lowercase letters, numbers, underscores, or hyphens for your handle.",
      );
    if (fields.isPublic && !fields.handle)
      errors.push("Choose a handle before publishing your profile.");
    for (const [key, label] of [
      ["githubUrl", "GitHub URL"],
      ["linkedinUrl", "LinkedIn URL"],
      ["websiteUrl", "Website URL"],
    ] as const)
      if (fields[key] && !safeProfileLink(fields[key]))
        errors.push(
          `${label} must be HTTPS without credentials, local hosts, or IP addresses.`,
        );
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: fields.timezone }).format();
    } catch {
      errors.push("Use an IANA timezone such as Asia/Kolkata or UTC.");
    }
    setValidation(errors);
    if (errors.length) return;
    const saved = await action.run<ProfileEnvelope>(
      "/profile/me",
      "PUT",
      { ...fields, expectedVersion: draft.expectedVersion },
      "Profile saved",
    );
    if (saved) {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        /* The server save is authoritative even if browser storage is blocked. */
      }
      if (original.handle)
        queryClient.removeQueries({
          queryKey: ["profile", "public", original.handle.toLowerCase()],
        });
      onSaved();
    }
  };
  return createPortal(
    <div
      className="lr-profile-editor-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <section
        ref={modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="lr-profile-editor"
        tabIndex={-1}
      >
        <header>
          <div>
            <span>Your profile, your choices</span>
            <h2 id={headingId}>Edit your profile</h2>
          </div>
          <button
            type="button"
            aria-label="Close profile editor"
            disabled={action.busy}
            onClick={requestClose}
          >
            <X size={19} />
          </button>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="lr-profile-editor-body">
            <FormError message={storageError || action.error} />
            {validation.length > 0 && (
              <div className="lr-profile-validation" role="alert">
                <ul>
                  {validation.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              </div>
            )}
            {stale && (
              <div className="lr-profile-validation">
                <strong>A newer profile version exists.</strong>
                <p>
                  Your draft is preserved. Reload the saved profile before
                  applying your changes.
                </p>
                <button
                  type="button"
                  disabled={action.busy}
                  onClick={() => {
                    if (
                      !dirty ||
                      window.confirm(
                        "Replace your unsaved profile draft with the latest saved profile?",
                      )
                    ) {
                      const latest = editFields(original, user!.timezone);
                      setDraft({
                        fields: latest,
                        baseline: latest,
                        expectedVersion: original.version ?? 0,
                      });
                      setValidation([]);
                      action.clear();
                    }
                  }}
                >
                  Reload latest saved profile
                </button>
              </div>
            )}
            <fieldset disabled={action.busy} className="lr-profile-form-fields">
              <div className="lr-profile-form-grid">
                <Field label="Display name">
                  <input
                    ref={firstInput}
                    required
                    maxLength={80}
                    value={fields.displayName}
                    onChange={(event) => set("displayName", event.target.value)}
                  />
                </Field>
                <Field
                  label="Public handle"
                  hint="3–30 lowercase characters. Changing it removes the old profile URL."
                >
                  <input
                    maxLength={30}
                    value={fields.handle}
                    onChange={(event) =>
                      set("handle", event.target.value.toLowerCase())
                    }
                  />
                </Field>
              </div>
              <Field label="Headline">
                <input
                  maxLength={120}
                  value={fields.headline}
                  onChange={(event) => set("headline", event.target.value)}
                />
              </Field>
              <Field label="About you">
                <textarea
                  maxLength={600}
                  rows={4}
                  value={fields.bio}
                  onChange={(event) => set("bio", event.target.value)}
                />
              </Field>
              <div className="lr-profile-form-grid">
                <Field label="Location">
                  <input
                    maxLength={100}
                    value={fields.location}
                    onChange={(event) => set("location", event.target.value)}
                  />
                </Field>
                <Field
                  label="Timezone"
                  hint="Used for learning dates. Your timezone is shared publicly only if activity is enabled."
                >
                  <input
                    required
                    list="profile-timezones"
                    value={fields.timezone}
                    onChange={(event) => set("timezone", event.target.value)}
                  />
                  <datalist id="profile-timezones">
                    {[
                      ...new Set([
                        "UTC",
                        "Asia/Kolkata",
                        "Europe/London",
                        "America/New_York",
                        "America/Los_Angeles",
                        "Australia/Sydney",
                        fields.timezone,
                      ]),
                    ].map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
                </Field>
              </div>
              <Field label="Avatar color">
                <select
                  value={fields.avatarColor}
                  onChange={(event) =>
                    set("avatarColor", event.target.value as AvatarColor)
                  }
                >
                  {PROFILE_COLORS.map((color) => (
                    <option key={color} value={color}>
                      {color[0] + color.slice(1).toLowerCase()}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="lr-profile-avatar-preview">
                <span
                  className="lr-profile-avatar"
                  data-color={fields.avatarColor}
                >
                  {initials(fields.displayName)}
                </span>
                <p>
                  An initial-based avatar. No image upload or external tracking
                  image.
                </p>
              </div>
              <h3>Links you choose to share</h3>
              {[
                ["githubUrl", "GitHub URL"],
                ["linkedinUrl", "LinkedIn URL"],
                ["websiteUrl", "Website URL"],
              ].map(([key, label]) => (
                <Field key={key} label={label}>
                  <input
                    type="url"
                    maxLength={2000}
                    value={
                      fields[key as "githubUrl" | "linkedinUrl" | "websiteUrl"]
                    }
                    onChange={(event) =>
                      set(
                        key as "githubUrl" | "linkedinUrl" | "websiteUrl",
                        event.target.value,
                      )
                    }
                  />
                </Field>
              ))}
              <div className="lr-profile-privacy-fields">
                <h3>Public visibility</h3>
                <p>
                  These options take effect only when you save. Profiles start
                  private.
                </p>
                <label>
                  <input
                    type="checkbox"
                    checked={fields.isPublic}
                    onChange={(event) => set("isPublic", event.target.checked)}
                  />
                  <span>
                    Publish my profile
                    <small>
                      Make the identity and links above available at your
                      profile URL.
                    </small>
                  </span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={fields.showStats}
                    onChange={(event) => set("showStats", event.target.checked)}
                  />
                  <span>
                    Show learning statistics
                    <small>
                      Share aggregate counts and difficulty/topic progress, not
                      private submissions or notes.
                    </small>
                  </span>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={fields.showActivity}
                    onChange={(event) =>
                      set("showActivity", event.target.checked)
                    }
                  />
                  <span>
                    Show activity calendar and timeline
                    <small>
                      This also shares the timezone used for your learning
                      dates.
                    </small>
                  </span>
                </label>
                <p>
                  Preview your profile before publishing. Private account
                  records are not made public by this setting. Making your
                  profile private does not revoke those links.
                </p>
              </div>
            </fieldset>
          </div>
          <footer>
            <span>
              {action.busy
                ? "Saving — fields are temporarily locked."
                : dirty
                  ? "Unsaved changes are kept in this browser session."
                  : "Privacy changes are saved only when you choose Save profile."}
            </span>
            <div>
              <button
                type="button"
                disabled={action.busy}
                onClick={requestClose}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="primary"
                disabled={action.busy || stale}
              >
                <Save size={14} />
                {action.busy ? "Saving…" : "Save profile"}
              </button>
            </div>
          </footer>
        </form>
      </section>
    </div>,
    document.body,
  );
}
