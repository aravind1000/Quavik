import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Code2,
  Database,
  FlaskConical,
  GraduationCap,
  Layers3,
  ListTree,
  LockKeyhole,
  Search,
  ShieldCheck,
  X,
  type LucideIcon,
} from "lucide-react";
import { api } from "./api";
import { Empty, ErrorState, Loading, useSession } from "./ui";
import {
  durationLabel,
  evidenceState,
  EVIDENCE_LABELS,
  filterModules,
  isRecordedComplete,
  isAccessible,
  learningHref,
  modulePage,
  nextActivity,
  PREP_AREAS,
  prepArea,
  summarizeItems,
  uniqueItems,
  type PrepArea,
  type PrepItem,
  type PrepRoadmap,
  type PrepSection,
} from "./prep-hub-model";
import { prepHubGroups } from "./prep-hub-groups";
import { PrepHubPackCard } from "./prep-hub-pack";
import { auxiliaryPlannerLink } from "./dashboard-model";
import "./prep-hub.css";
import "./prep-hub-layout.css";

const areaIcons: Record<PrepArea, LucideIcon> = {
  DSA: Code2,
  SQL: Database,
  DESIGN: Layers3,
  INCIDENT: FlaskConical,
  ALL: GraduationCap,
};
interface PlannerTask {
  id: string;
  contentId: string | null;
  aptitudeSetId?: string | null;
  kind?: string;
  href?: string | null;
  available?: boolean;
  title: string;
  minutes: number;
  status: string;
  scheduledDate: string;
}
interface PrepDashboard {
  today: string;
  timezone: string;
  todayTasks: PlannerTask[];
  nextContent?: PrepItem | null;
}
function useRoadmap() {
  const { user } = useSession();
  return useQuery<PrepRoadmap>({
    queryKey: ["roadmap", user?.id],
    queryFn: () => api<PrepRoadmap>("/roadmap"),
    placeholderData: undefined,
  });
}
function queryString(area: PrepArea, search = "", view = "") {
  const params = new URLSearchParams();
  params.set("area", area);
  if (search) params.set("q", search);
  if (view) params.set("view", view);
  return params.toString();
}

function AreaTabs({
  area,
  onChange,
}: {
  area: PrepArea;
  onChange: (area: PrepArea) => void;
}) {
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const index = PREP_AREAS.findIndex((item) => item.id === area);
    buttons.current[index]?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  }, [area]);
  const key = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next =
      event.key === "ArrowRight"
        ? (index + 1) % PREP_AREAS.length
        : event.key === "ArrowLeft"
          ? (index + PREP_AREAS.length - 1) % PREP_AREAS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? PREP_AREAS.length - 1
              : null;
    if (next === null) return;
    event.preventDefault();
    onChange(PREP_AREAS[next].id);
    buttons.current[next]?.focus({ preventScroll: true });
    buttons.current[next]?.scrollIntoView?.({
      block: "nearest",
      inline: "nearest",
    });
  };
  return (
    <div
      className="lr-prep-tabs"
      role="tablist"
      aria-label="Preparation subjects"
    >
      {PREP_AREAS.map((item, index) => {
        const Icon = areaIcons[item.id];
        return (
          <button
            key={item.id}
            id={`${id}-${item.id}`}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            role="tab"
            aria-selected={area === item.id}
            aria-controls="prep-subject-panel"
            tabIndex={area === item.id ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => key(event, index)}
          >
            <Icon size={15} aria-hidden="true" />
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
function SearchModules({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="lr-prep-search">
      <Search size={16} aria-hidden="true" />
      <input
        type="search"
        aria-label="Search roadmap modules"
        placeholder="Find a module, topic, or activity"
        maxLength={100}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
        >
          <X size={14} />
        </button>
      )}
    </label>
  );
}
function Evidence({ item }: { item: PrepItem }) {
  const { user } = useSession();
  if (!user) return null;
  const state = evidenceState(item);
  return (
    <span className={`lr-prep-evidence evidence-${state.toLowerCase()}`}>
      {state === "VERIFIED" ? (
        <ShieldCheck size={12} />
      ) : state === "SELF_COMPLETED" || state === "CHECK_PASSED" ? (
        <CheckCircle2 size={12} />
      ) : null}
      {EVIDENCE_LABELS[state]}
    </span>
  );
}
function ProgressLegend() {
  return (
    <p className="lr-prep-evidence-note">
      Self-marking, passed knowledge checks, and verified code are distinct
      evidence. Reading alone is not completion; earlier-version records do not
      complete the current edition.
    </p>
  );
}

export function PrepHubPage() {
  const { user } = useSession();
  const query = useRoadmap();
  const [params, setParams] = useSearchParams();
  const full = params.get("view") === "roadmap";
  const area = full ? "ALL" : prepArea(params.get("area"));
  const search = params.get("q") ?? "";
  const requested = Number(params.get("page") ?? 0);
  const modules = filterModules(query.data?.sections ?? [], area, search);
  const page = modulePage(modules, requested);
  const items = uniqueItems(modules.flatMap((section) => section.items));
  const summary = summarizeItems(items);
  const selected = PREP_AREAS.find((item) => item.id === area)!;
  const update = (key: string, value: string, replace = false) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    if (key === "area") next.delete("view");
    setParams(next, { replace });
  };
  useEffect(() => {
    if (!query.data || full || requested === page.page) return;
    const next = new URLSearchParams(params);
    if (page.page) next.set("page", String(page.page));
    else next.delete("page");
    setParams(next, { replace: true });
  }, [query.data, full, requested, page.page, params, setParams]);
  return (
    <div className="lr-prep-hub lr-prep-overview">
      <div className="lr-prep-layout">
        <div className="lr-prep-content">
          <div className="lr-prep-overview-tools">
            <AreaTabs area={area} onChange={(value) => update("area", value)} />
            <div className="lr-prep-overview-controls">
              <SearchModules
                value={search}
                onChange={(value) => update("q", value, true)}
              />
              <Link
                className="lr-prep-roadmap-toggle"
                to={
                  full
                    ? `/prep?${queryString("ALL", search)}`
                    : `/prep?${queryString("ALL", "", "roadmap")}`
                }
              >
                <ListTree size={15} />
                {full ? "Module cards" : "Full roadmap"}
              </Link>
            </div>
          </div>
          <header className="lr-prep-page-heading lr-prep-layout-intro">
            <div>
              <span className="lr-prep-eyebrow">A connected learning path</span>
              <h1>Prep Hub</h1>
              <p>Learn a concept. Practise it. Put it under pressure.</p>
            </div>
          </header>
          <section
            className="lr-prep-subject-panel"
            id="prep-subject-panel"
            role="tabpanel"
            aria-label={full ? "Full roadmap" : selected.title}
          >
            <div
              className={
                "lr-prep-toolbar" + (!full ? " lr-prep-layout-intro" : "")
              }
            >
              <div>
                <h2>
                  {full
                    ? (query.data?.title ?? "Full roadmap")
                    : selected.title}
                </h2>
                <p>
                  {full
                    ? (query.data?.description ??
                      "The ordered route maintained by the content author.")
                    : "Published activities, grouped into the roadmap’s authored modules."}
                </p>
              </div>
            </div>
            {query.isPending ? (
              <Loading />
            ) : query.isError ? (
              <ErrorState error={query.error} retry={() => query.refetch()} />
            ) : (
              <>
                <div
                  className="lr-prep-summary"
                  aria-label="Current roadmap selection"
                >
                  <span>
                    <strong>{modules.length}</strong> modules
                  </span>
                  <span>
                    <strong>{summary.topics}</strong> topics
                  </span>
                  <span>
                    <strong>{summary.items}</strong> activities
                  </span>
                  <span>
                    <Clock3 size={12} />
                    {durationLabel(summary.minutes, summary.durationKnown)}{" "}
                    estimated
                  </span>
                </div>
                {search && (
                  <p className="lr-prep-search-note">
                    Showing matching activities. Clear the search to see full
                    modules.
                  </p>
                )}
                {modules.length ? (
                  full ? (
                    <div className="lr-prep-full-roadmap">
                      {modules.map((section, index) => (
                        <section
                          className="lr-prep-roadmap-section roadmap-section"
                          key={section.id}
                        >
                          <header>
                            <span>{String(index + 1).padStart(2, "0")}</span>
                            <div>
                              <h2>{section.title}</h2>
                              <p>{section.description}</p>
                            </div>
                            <Link
                              to={`/prep/${encodeURIComponent(section.id)}?${queryString("ALL", search)}`}
                            >
                              Explore module
                              <ArrowUpRight size={13} />
                            </Link>
                          </header>
                          <Activities
                            items={section.items}
                            allItems={query.data!.items}
                          />
                        </section>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div className="lr-prep-groups">
                        {prepHubGroups(
                          page.items,
                          query.data?.sections ?? [],
                        ).map((group) => (
                          <section
                            className={
                              "lr-prep-module-group group-" + group.layout
                            }
                            key={group.id}
                            aria-labelledby={"prep-group-" + group.id}
                          >
                            <div className="lr-prep-toolbar lr-prep-group-heading">
                              <h2 id={"prep-group-" + group.id}>
                                {group.title}
                              </h2>
                            </div>
                            <div className="lr-prep-module-grid lr-prep-group-grid">
                              {group.sections.map((section) => (
                                <ModuleCard
                                  key={section.id}
                                  section={section}
                                  area={area}
                                  search={search}
                                />
                              ))}
                            </div>
                          </section>
                        ))}
                      </div>
                      {page.totalPages > 1 && (
                        <nav
                          className="lr-prep-pagination"
                          aria-label="Roadmap module pages"
                        >
                          <button
                            type="button"
                            disabled={page.page === 0}
                            onClick={() =>
                              update("page", String(page.page - 1))
                            }
                          >
                            Previous modules
                          </button>
                          <span>
                            Page {page.page + 1} of {page.totalPages}
                          </span>
                          <button
                            type="button"
                            disabled={page.page + 1 === page.totalPages}
                            onClick={() =>
                              update("page", String(page.page + 1))
                            }
                          >
                            Next modules
                          </button>
                        </nav>
                      )}
                    </>
                  )
                ) : (
                  <Empty
                    title={
                      search
                        ? "No modules match your search."
                        : "No roadmap modules in this subject yet."
                    }
                  >
                    {search
                      ? "Try another title or topic, or clear the search."
                      : "The practice catalogue may contain published activities that have not been added to this roadmap."}
                  </Empty>
                )}
                <div className="lr-prep-catalogue-link">
                  <span>Looking for an exercise outside the roadmap?</span>
                  <Link to={selected.catalogue}>
                    Practice catalogue
                    <ArrowUpRight size={13} />
                  </Link>
                </div>
                {user && <ProgressLegend />}
              </>
            )}
          </section>
          <NextStepRecommendation items={query.data?.items ?? []} />
        </div>
        <DailyPlanner roadmap={query.data} overview />
      </div>
    </div>
  );
}

function ModuleCard({
  section,
  area,
  search,
}: {
  section: PrepSection;
  area: PrepArea;
  search: string;
}) {
  const { user } = useSession();
  const id = useId();
  const summary = summarizeItems(section.items);
  const kinds = new Set(section.items.map((item) => item.kind));
  const visualArea = area === "ALL" ? prepArea(section.items[0]?.kind) : area;
  const Icon = areaIcons[visualArea];
  return (
    <article className="lr-prep-module roadmap-section" aria-labelledby={id}>
      <Link
        to={`/prep/${encodeURIComponent(section.id)}?${queryString(area, search)}`}
        aria-label={`Explore ${section.title}`}
      >
        <div className="lr-prep-module-top">
          <div
            className="lr-prep-module-art"
            data-area={visualArea}
            aria-hidden="true"
          >
            <span />
            <span />
            <Icon size={25} />
          </div>
          <span className="lr-prep-explore">
            Explore
            <ArrowUpRight size={13} />
          </span>
        </div>
        <h2 id={id}>{section.title}</h2>
        <p>{section.description}</p>
        <div className="lr-prep-module-meta">
          <span>
            <BookOpen size={12} />
            {summary.items} activities
          </span>
          <span>{summary.topics} topics</span>
          <span>
            <Clock3 size={12} />
            {durationLabel(summary.minutes, summary.durationKnown)}
          </span>
        </div>
        {area === "ALL" && (
          <span className="lr-prep-module-area-count">
            {kinds.size} learning {kinds.size === 1 ? "area" : "areas"}
          </span>
        )}
        {user ? (
          summary.progressKnown ? (
            <div className="lr-prep-module-progress">
              <div>
                <span>
                  {summary.completed} / {summary.items} recorded completions
                </span>
                <small>
                  {summary.verified} verified · {summary.checked} check-passed ·{" "}
                  {summary.selfMarked} self-marked
                </small>
              </div>
              <span className="lr-prep-progress-track">
                <span
                  style={{
                    width: `${summary.items ? (summary.completed / summary.items) * 100 : 0}%`,
                  }}
                />
              </span>
            </div>
          ) : (
            <p className="lr-prep-progress-unknown">
              Saved progress is not available for this module yet.
            </p>
          )
        ) : (
          <p className="lr-prep-module-guest">Sign in to keep your progress.</p>
        )}
      </Link>
    </article>
  );
}

export function PrepTrackPage() {
  const { sectionId = "" } = useParams<{ sectionId: string }>();
  const query = useRoadmap();
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const area = params.has("area") ? prepArea(params.get("area")) : "ALL";
  const search = params.get("q") ?? "";
  const section = query.data?.sections.find((item) => item.id === sectionId);
  const filtered = section
    ? (filterModules([section], area, search)[0]?.items ?? [])
    : [];
  const summary = summarizeItems(filtered);
  const recommendation = nextActivity(filtered);
  const selected = PREP_AREAS.find((item) => item.id === area)!;
  return (
    <div className="lr-prep-hub lr-prep-track">
      <Link className="lr-prep-back" to={`/prep?${queryString(area, search)}`}>
        <ArrowLeft size={14} />
        Prep Hub
      </Link>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : !section ? (
        <section className="lr-prep-not-found">
          <h1>Module not found</h1>
          <p>This module may have been archived or its stable ID changed.</p>
          <Link to="/prep">Browse the current roadmap</Link>
        </section>
      ) : (
        <>
          <header className="lr-prep-page-heading">
            <div>
              <span className="lr-prep-eyebrow">
                An authored roadmap module
              </span>
              <h1>{section.title}</h1>
              <p>{section.description}</p>
            </div>
            {recommendation && (
              <Link
                className="button primary"
                to={learningHref(recommendation.item)}
              >
                {recommendation.label}
                <ArrowRight size={14} />
              </Link>
            )}
          </header>
          <AreaTabs
            area={area}
            onChange={(value) => {
              const next = new URLSearchParams(params);
              next.set("area", value);
              setParams(next);
            }}
          />
          <div className="lr-prep-layout">
            <section
              className="lr-prep-content"
              id="prep-subject-panel"
              role="tabpanel"
              aria-label={selected.title}
            >
              <div className="lr-prep-track-toolbar">
                <div className="lr-prep-summary">
                  <span>
                    <strong>{summary.items}</strong> activities
                  </span>
                  <span>
                    <strong>{summary.topics}</strong> topics
                  </span>
                  <span>
                    <Clock3 size={12} />
                    {durationLabel(summary.minutes, summary.durationKnown)}
                  </span>
                </div>
                <SearchModules
                  value={search}
                  onChange={(value) => {
                    const next = new URLSearchParams(params);
                    if (value) next.set("q", value);
                    else next.delete("q");
                    setParams(next, { replace: true });
                  }}
                />
              </div>
              {search && (
                <p className="lr-prep-search-note">
                  Showing matching activities in this module. Clear the search
                  to see the full module.
                </p>
              )}
              {filtered.length ? (
                <Activities items={filtered} allItems={query.data!.items} />
              ) : (
                <Empty title="No activities match this area.">
                  Choose another subject or clear your search to see more of
                  this module.
                </Empty>
              )}
              {(area !== "ALL" || search) && (
                <Link
                  className="lr-prep-show-all"
                  to={`/prep/${encodeURIComponent(section.id)}?area=ALL`}
                >
                  Show all activities in this module
                  <ArrowRight size={13} />
                </Link>
              )}
              <div className="lr-prep-catalogue-link">
                <span>
                  {area === "ALL"
                    ? "Explore the rest of the published catalogue."
                    : `Explore other published ${selected.label.toLowerCase()} activities.`}
                </span>
                <Link to={selected.catalogue}>
                  Practice catalogue
                  <ArrowUpRight size={13} />
                </Link>
              </div>
              {user && <ProgressLegend />}
            </section>
            <DailyPlanner roadmap={query.data} moduleItems={filtered} />
          </div>
        </>
      )}
    </div>
  );
}

function ActivityTitle({ item }: { item: PrepItem }) {
  return (
    <>
      <strong>{item.title}</strong>
      <span>
        {PREP_AREAS.find((area) => area.id === item.kind)?.label ?? item.kind} ·{" "}
        {item.topic} · {item.difficulty} · {item.minutes} min
      </span>
    </>
  );
}
function Activities({
  items,
  allItems,
}: {
  items: PrepItem[];
  allItems: PrepItem[];
}) {
  const lookup = new Map(allItems.map((item) => [item.id, item]));
  return (
    <ol className="lr-prep-activity-list" aria-label="Ordered activities">
      {uniqueItems(items).map((item, index) => (
        <li key={item.id} data-content-id={item.id}>
          <div className="lr-prep-activity-row">
            <span
              className={
                "lr-prep-activity-index " +
                (isRecordedComplete(item) ? "is-recorded" : "")
              }
            >
              {isRecordedComplete(item) ? (
                <Check size={14} />
              ) : (
                String(index + 1).padStart(2, "0")
              )}
            </span>
            {isAccessible(item) ? (
              <Link
                className="lr-prep-activity-link"
                to={learningHref(item)}
                aria-label={item.title}
              >
                <ActivityTitle item={item} />
              </Link>
            ) : (
              <div className="lr-prep-activity-link">
                <ActivityTitle item={item} />
              </div>
            )}
            <div className="lr-prep-activity-badges">
              <span
                className={
                  "lr-prep-access " + (item.access === "PACK" ? "is-pack" : "")
                }
              >
                {item.access === "PACK" && <LockKeyhole size={11} />}
                {item.access === "PACK" ? "Pack" : "Free"}
              </span>
              <Evidence item={item} />
            </div>
            <Link
              className={
                "lr-prep-open-activity " +
                (!isAccessible(item) ? "lr-prep-pack-cta" : "")
              }
              to={isAccessible(item) ? learningHref(item) : "/pricing"}
              aria-label={`${isAccessible(item) ? "Open" : "See pack for"} ${item.title}`}
            >
              {!isAccessible(item) && "See pack"}
              <ArrowUpRight size={15} />
            </Link>
          </div>
          {item.progress?.versionChanged && !item.progress.verified && (
            <p className="lr-prep-version-note">
              Saved progress refers to version{" "}
              {item.progress.contentVersion ?? "unknown"}; this activity is
              version {item.version}. Review the current edition before
              recording completion.
            </p>
          )}
          {!!item.prerequisites?.length && (
            <div className="lr-prep-prerequisites">
              <span>Recommended first</span>
              {item.prerequisites.map((id) => {
                const prerequisite = lookup.get(id);
                return prerequisite ? (
                  <Link
                    key={id}
                    to={
                      isAccessible(prerequisite)
                        ? learningHref(prerequisite)
                        : "/pricing"
                    }
                  >
                    {prerequisite.title}
                    {!isAccessible(prerequisite) && " (pack)"}
                    <ChevronRight size={11} />
                  </Link>
                ) : (
                  <span key={id} className="lr-prep-missing-prerequisite">
                    {id} · unavailable in this roadmap
                  </span>
                );
              })}
              <small>
                Recommendations guide your order; they do not lock this
                activity.
              </small>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

function DailyPlanner({
  roadmap,
  moduleItems,
  overview = false,
}: {
  roadmap?: PrepRoadmap;
  moduleItems?: PrepItem[];
  overview?: boolean;
}) {
  const { user } = useSession();
  const dashboard = useQuery<PrepDashboard>({
    queryKey: ["dashboard", user?.id],
    queryFn: () => api<PrepDashboard>("/dashboard"),
    enabled: !!user,
    placeholderData: undefined,
  });
  const all = roadmap?.items ?? [];
  const lookup = new Map(all.map((item) => [item.id, item]));
  return (
    <aside className="lr-prep-aside" aria-label="Study planning">
      {overview && <PrepHubPackCard />}
      <section className="lr-prep-planner">
        <header>
          <span>
            <CalendarDays size={18} />
          </span>
          <div>
            <h2>Daily planner</h2>
            <p>A little structure for today.</p>
          </div>
        </header>
        {!user ? (
          <div className="lr-prep-planner-guest">
            <p>
              Sign in to see your scheduled tasks and keep a plan around your
              available time.
            </p>
            <Link className="button primary" to="/login">
              Sign in to plan
              <ArrowRight size={13} />
            </Link>
          </div>
        ) : dashboard.isPending ? (
          <Loading />
        ) : dashboard.isError ? (
          <ErrorState
            error={dashboard.error}
            retry={() => dashboard.refetch()}
          />
        ) : (
          dashboard.data && (
            <>
              <div className="lr-prep-planner-date">
                <strong>{dashboard.data.today}</strong>
                <span>{dashboard.data.timezone}</span>
              </div>
              {dashboard.data.todayTasks.length ? (
                <ul className="lr-prep-planner-tasks">
                  {dashboard.data.todayTasks.map((task) => {
                    const item = task.contentId
                      ? lookup.get(task.contentId)
                      : undefined;
                    const additionalHref = auxiliaryPlannerLink(task);
                    return (
                      <li key={task.id}>
                        <span className="lr-prep-task-dot" />
                        <div>
                          {item ? (
                            <Link
                              to={
                                task.available === false
                                  ? "/planner"
                                  : isAccessible(item)
                                    ? learningHref(item)
                                    : "/pricing"
                              }
                            >
                              {task.title}
                            </Link>
                          ) : (
                            <Link to={additionalHref ?? "/planner"}>
                              {task.title}
                            </Link>
                          )}
                          <small>
                            {task.minutes} min · Pending
                            {task.available === false
                              ? " · review in Planner"
                              : !item && !additionalHref
                                ? " · open in Planner"
                                : item && !isAccessible(item)
                                  ? " · Pack required"
                                  : ""}
                          </small>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="lr-prep-planner-empty">
                  No tasks scheduled for today.
                </p>
              )}
              <Link className="button primary" to="/planner">
                {dashboard.data.todayTasks.length
                  ? "Open your plan"
                  : "Build your plan"}
                <ArrowRight size={13} />
              </Link>
            </>
          )
        )}
      </section>
      {!overview && <NextStepRecommendation items={moduleItems ?? all} />}
    </aside>
  );
}

function NextStepRecommendation({ items }: { items: PrepItem[] }) {
  const suggestion = nextActivity(items);
  return (
    <>
      <section className="lr-prep-recommendation lr-prep-next-step">
        <div className="lr-prep-eyebrow">Your next step</div>
        {suggestion ? (
          <>
            <h3>{suggestion.item.title}</h3>
            <p>{suggestion.item.summary}</p>
            <span>
              {suggestion.item.minutes} min · {suggestion.item.topic}
            </span>
            <Link to={learningHref(suggestion.item)}>
              {suggestion.label}
              <ArrowUpRight size={13} />
            </Link>
          </>
        ) : (
          <>
            <h3>Choose a learning activity.</h3>
            <p>
              Browse the published roadmap and explore an area that interests
              you.
            </p>
            <Link to="/search">
              Browse the catalogue
              <ArrowUpRight size={13} />
            </Link>
          </>
        )}
      </section>
      <div className="lr-prep-aside-note">
        <ShieldCheck size={15} />
        <p>
          Learning evidence stays specific: reading, self-marked completion,
          passed checks, and trusted verification are not the same thing.
        </p>
      </div>
    </>
  );
}
