import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  Activity,
  Archive,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  Database,
  Copy,
  Eye,
  FileCheck2,
  FileText,
  Globe2,
  History,
  LayoutDashboard,
  ListTree,
  LockKeyhole,
  Menu,
  MessageSquare,
  Moon,
  Package,
  Plus,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { api } from "./api";
import { BrandMark } from "./brand-mark";
import {
  Badge,
  Empty,
  ErrorState,
  Field,
  FormError,
  Loading,
  Markdown,
  useAction,
  useSession,
  useTheme,
  useUnsaved,
} from "./ui";
import {
  AdminContentForm,
  ContentPreview,
  ReorderButtons,
  StudioSection,
} from "./admin-content-form";
import {
  CONTENT_KINDS,
  contentErrors,
  localInputToUtc,
  moveItem,
  newContent,
  publicationReadiness,
  safeAdminUrl,
  utcToLocalInput,
  type AdminRecord,
  type ContentKind,
} from "./admin-model";
import "./admin-studio.css";
import { AdminPlanPricing } from "./plan-pricing-admin";

const ModerationDesk = lazy(() =>
  import("./explore").then((module) => ({ default: module.ModerationDesk })),
);
const AdminDsaStudio = lazy(() =>
  import("./admin-dsa").then((module) => ({ default: module.AdminDsaStudio })),
);
const AdminSqlStudio = lazy(() =>
  import("./admin-dsa").then((module) => ({ default: module.AdminSqlStudio })),
);
const AdminGoodiesPage = lazy(() =>
  import("./admin-goodies").then((module) => ({
    default: module.AdminGoodiesPage,
  })),
);
const AdminInterviewStudioPage = lazy(() =>
  import("./interview-studio-admin").then((module) => ({
    default: module.AdminInterviewStudioPage,
  })),
);
const sections = [
  {
    id: "overview",
    label: "Overview",
    icon: LayoutDashboard,
    group: "Workspace",
  },
  {
    id: "content",
    label: "Learning content",
    icon: BookOpen,
    group: "Workspace",
  },
  { id: "dsa", label: "DSA Studio", icon: ListTree, group: "Workspace" },
  { id: "sql", label: "SQL Studio", icon: Database, group: "Workspace" },
  {
    id: "interview-studio",
    label: "Interview studio",
    icon: MessageSquare,
    group: "Workspace",
  },
  {
    id: "aptitude",
    label: "Aptitude questions",
    icon: CircleHelp,
    group: "Workspace",
  },
  { id: "roadmap", label: "Roadmap", icon: ListTree, group: "Experience" },
  {
    id: "daily",
    label: "Daily challenges",
    icon: CalendarDays,
    group: "Experience",
  },
  {
    id: "campaigns",
    label: "Events & offers",
    icon: Globe2,
    group: "Experience",
  },
  {
    id: "site",
    label: "Website & branding",
    icon: Settings2,
    group: "Experience",
  },
  { id: "pack", label: "Pack & pricing", icon: Package, group: "Operations" },
  {
    id: "goodies",
    label: "Goodies & orders",
    icon: Package,
    group: "Operations",
  },
  {
    id: "moderation",
    label: "Community & support",
    icon: MessageSquare,
    group: "Operations",
  },
  {
    id: "analytics",
    label: "Product analytics",
    icon: Activity,
    group: "Operations",
  },
  { id: "audit", label: "Audit trail", icon: ShieldCheck, group: "Operations" },
];

function useStudioQuery<T>(name: string, path: string) {
  const { user } = useSession();
  return useQuery<T>({
    queryKey: ["admin-studio", user?.id, name],
    queryFn: () => api<T>(path),
    enabled: user?.role === "ADMIN",
  });
}

// Account-scoped browser-session drafts. Storage failure never discards
// the in-memory form; the visible warning asks the author to save before leaving.
export function useStudioDraft<T>(name: string, initial: T) {
  const { user } = useSession();
  const key = `admin-studio:${user?.id ?? "anonymous"}:${name}`;
  const read = (): T => {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : initial;
    } catch {
      return initial;
    }
  };
  const [state, setState] = useState<{ key: string; value: T }>(() => ({
    key,
    value: read(),
  }));
  const [storageError, setStorageError] = useState("");
  const value = state.key === key ? state.value : read();
  const setValue = (next: T | ((previous: T) => T)) =>
    setState((previous) => ({
      key,
      value:
        typeof next === "function"
          ? (next as (previous: T) => T)(
              previous.key === key ? previous.value : read(),
            )
          : next,
    }));
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
      setStorageError("");
    } catch {
      setStorageError(
        "This browser could not retain the session draft. Keep this page open and save to the server before leaving.",
      );
    }
  }, [key, value]);
  const clearStoredDraft = () => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      setStorageError(
        "The new-item session draft could not be cleared. Check the stable ID before creating another item.",
      );
    }
  };
  return [value, setValue, storageError, clearStoredDraft] as const;
}

function StudioTitle({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <header className="studio-page-title">
      <div>
        <p className="studio-eyebrow">Administration</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="studio-actions">{actions}</div>}
    </header>
  );
}
function useEditorLifecycle() {
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return active;
}
function ErrorList({ errors }: { errors: string[] }) {
  return errors.length ? (
    <div className="studio-validation" role="alert">
      <strong>Review these fields</strong>
      <ul>
        {errors.map((error, index) => (
          <li key={index}>{error}</li>
        ))}
      </ul>
    </div>
  ) : null;
}
function SavedStatus({ dirty, version }: { dirty: boolean; version?: number }) {
  return (
    <span className={"studio-save-status " + (dirty ? "is-dirty" : "")}>
      <span aria-hidden="true" />
      {dirty
        ? "Unsaved session draft"
        : version
          ? `Saved · version ${version}`
          : "Saved to server"}
    </span>
  );
}
function VersionConflict({
  latest,
  saved,
  onLoad,
}: {
  latest: AdminRecord;
  saved: AdminRecord;
  onLoad: () => void;
}) {
  return latest.version !== saved.version ? (
    <div className="studio-validation">
      <strong>A newer saved version exists.</strong>
      <p>
        Your session draft is preserved. Compare your changes, then explicitly
        reload the latest version before saving again.
      </p>
      <button
        type="button"
        onClick={() => {
          if (
            window.confirm(
              "Replace this session draft with the latest server version? Unsaved edits will be discarded.",
            )
          )
            onLoad();
        }}
      >
        Load latest saved version
      </button>
    </div>
  ) : null;
}
function DateLabel({ value }: { value: string | null | undefined }) {
  const { user } = useSession();
  return (
    <>
      {value
        ? new Date(value).toLocaleString(undefined, {
            timeZone: user?.timezone ?? "UTC",
            dateStyle: "medium",
            timeStyle: "short",
          })
        : "—"}
    </>
  );
}

export function AdminStudio() {
  const { user, config } = useSession();
  const { dark, setDark } = useTheme();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const current = location.pathname.endsWith("/moderation")
    ? "moderation"
    : (params.get("section") ?? "overview");
  const section = sections.find((item) => item.id === current) ?? sections[0];
  const [menu, setMenu] = useState(false);
  const [mobile, setMobile] = useState(
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 760px)").matches,
  );
  const opener = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const restoreFrame = useRef<number | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(false);
    if (restoreFrame.current !== null)
      cancelAnimationFrame(restoreFrame.current);
    restoreFrame.current = requestAnimationFrame(() => {
      restoreFrame.current = null;
      opener.current?.focus();
    });
  }, []);
  useEffect(
    () => () => {
      if (restoreFrame.current !== null)
        cancelAnimationFrame(restoreFrame.current);
    },
    [],
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 760px)");
    const update = () => {
      setMobile(media.matches);
      if (!media.matches) setMenu(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    setMenu(false);
  }, [current]);
  useEffect(() => {
    if (!menu) return;
    if (restoreFrame.current !== null) {
      cancelAnimationFrame(restoreFrame.current);
      restoreFrame.current = null;
    }
    nav.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const handle = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
      }
      if (event.key === "Tab") {
        const focusable = [
          ...(nav.current?.querySelectorAll<HTMLElement>("a,button") ?? []),
        ].filter((element) => element.getClientRects().length);
        const first = focusable[0],
          last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, [menu, closeMenu]);
  if (!user || user.role !== "ADMIN")
    return (
      <main className="admin-access-state">
        <LockKeyhole size={36} />
        <p className="studio-eyebrow">Quavik administration</p>
        <h1>
          {user ? "Administrator access required" : "Your publishing workspace"}
        </h1>
        <p>
          {user
            ? "This account cannot author content or manage the product. Access is enforced by the server."
            : "Sign in with an administrator account to manage original content and the learning experience."}
        </p>
        <Link
          className="button primary"
          to={user ? "/dashboard" : "/admin/login"}
        >
          {user ? "Return to learning" : "Administrator sign in"}
        </Link>
      </main>
    );
  const changeSection = (id: string) => setParams({ section: id });
  return (
    <div className="admin-studio">
      <a className="studio-skip" href="#studio-main">
        Skip to admin content
      </a>
      {menu && (
        <button
          className="studio-nav-backdrop"
          aria-label="Dismiss admin navigation overlay"
          onClick={closeMenu}
        />
      )}
      <aside
        ref={nav}
        className={"studio-sidebar " + (menu ? "is-open" : "")}
        id="studio-navigation"
        aria-label="Administration navigation"
        inert={(mobile && !menu) || undefined}
        aria-hidden={(mobile && !menu) || undefined}
      >
        <div className="studio-brand">
          <Link to="/admin">
            <span className="studio-brand-mark" aria-hidden="true">
              <BrandMark />
            </span>
            <span>
              {config?.name ?? "Quavik"}
              <small>Admin Studio</small>
            </span>
          </Link>
          <button
            className="icon-button studio-mobile-close"
            type="button"
            aria-label="Close admin navigation"
            onClick={closeMenu}
          >
            <X size={19} />
          </button>
        </div>
        <div className="studio-workspace-label">
          <span />
          <span>
            Content workspace<small>Private administration</small>
          </span>
        </div>
        <nav>
          {sections.map((item, index) => (
            <div key={item.id}>
              {(!index || item.group !== sections[index - 1].group) && (
                <p className="studio-nav-group">{item.group}</p>
              )}
              <Link
                to={
                  item.id === "moderation"
                    ? "/admin?section=moderation"
                    : `/admin?section=${item.id}`
                }
                aria-current={section.id === item.id ? "page" : undefined}
              >
                <item.icon size={18} />
                <span>{item.label}</span>
                {item.id === "content" && <ChevronRight size={13} />}
              </Link>
            </div>
          ))}
        </nav>
        <div className="studio-sidebar-footer">
          <ShieldCheck size={19} />
          <span>
            Changes are audited<small>Versioned publishing</small>
          </span>
        </div>
        <Link className="studio-return" to="/dashboard">
          <ArrowLeft size={15} />
          Open learner app
        </Link>
      </aside>
      <div className="studio-shell-body" inert={menu || undefined}>
        <header className="studio-topbar">
          <div className="studio-breadcrumb">
            <button
              ref={opener}
              type="button"
              className="icon-button studio-mobile-open"
              aria-label="Open admin navigation"
              aria-expanded={menu}
              aria-controls="studio-navigation"
              onClick={() => setMenu(true)}
            >
              <Menu size={19} />
            </button>
            <span>Admin Studio</span>
            <ChevronRight size={13} />
            <strong>{section.label}</strong>
          </div>
          <div className="studio-topbar-actions">
            <span className="studio-admin-label">
              <span />
              Administrator
            </span>
            <button
              type="button"
              className="icon-button"
              onClick={() => setDark(!dark)}
              aria-label={dark ? "Use light theme" : "Use dark theme"}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <Link
              to="/settings"
              className="studio-avatar"
              aria-label="Account settings"
            >
              {user.displayName?.[0]?.toUpperCase() || "A"}
            </Link>
          </div>
        </header>
        <main id="studio-main" className="studio-main" tabIndex={-1}>
          {section.id === "overview" && <Overview onNavigate={changeSection} />}
          {section.id === "content" && <ContentDesk />}
          {section.id === "dsa" && (
            <Suspense fallback={<Loading />}>
              <AdminDsaStudio key={user?.id} />
            </Suspense>
          )}
          {section.id === "sql" && (
            <Suspense fallback={<Loading />}>
              <AdminSqlStudio key={user?.id} />
            </Suspense>
          )}
          {section.id === "campaigns" && <CampaignDesk />}
          {section.id === "interview-studio" && (
            <Suspense fallback={<Loading />}>
              <AdminInterviewStudioPage key={user.id} />
            </Suspense>
          )}
          {section.id === "site" && <SiteDesk />}
          {section.id === "roadmap" && <RoadmapDesk />}
          {section.id === "daily" && <DailyDesk />}
          {section.id === "pack" && (
            <>
              <AdminPlanPricing />
              <details>
                <summary>Earlier one-time passes and pack content</summary>
                <PackDesk />
              </details>
            </>
          )}
          {section.id === "goodies" && (
            <Suspense fallback={<Loading />}>
              <AdminGoodiesPage key={user.id} />
            </Suspense>
          )}
          {section.id === "aptitude" && <AptitudeDesk />}
          {section.id === "analytics" && <AnalyticsDesk />}
          {section.id === "audit" && <AuditDesk />}
          {section.id === "moderation" && (
            <Suspense fallback={<Loading />}>
              <ModerationDesk />
            </Suspense>
          )}
        </main>
        <footer className="studio-footer">
          {config?.name ?? "Quavik"} Admin Studio
          <span>Original learning. Deliberate publishing.</span>
        </footer>
      </div>
    </div>
  );
}

function Overview({ onNavigate }: { onNavigate: (id: string) => void }) {
  const query = useStudioQuery<AdminRecord>(
    "overview",
    "/admin/studio/overview",
  );
  const content = useStudioQuery<AdminRecord[]>("content", "/admin/content");
  return (
    <>
      <StudioTitle
        title="A thoughtful place to publish."
        description="Create useful learning, shape the experience, and keep every change accountable."
        actions={
          <button
            className="primary"
            type="button"
            onClick={() => onNavigate("content")}
          >
            <Plus size={16} />
            Create learning content
          </button>
        }
      />
      <div className="studio-overview-banner">
        <div>
          <Badge>Editorial workspace</Badge>
          <h2>From a good idea to a clear learning experience.</h2>
          <p>
            Draft in friendly forms, preview as a learner, validate, then
            publish an immutable version. Existing learner evidence keeps its
            original content version.
          </p>
          <button type="button" onClick={() => onNavigate("content")}>
            Open content library
            <ArrowUpRight size={16} />
          </button>
        </div>
        <div
          className="studio-publishing-flow"
          aria-label="Publishing workflow"
        >
          {["Draft", "Preview", "Validate", "Publish"].map((step, i) => (
            <div key={step}>
              <span>{i + 1}</span>
              {step}
              {i < 3 && <ChevronRight size={16} />}
            </div>
          ))}
        </div>
      </div>
      {content.isError ? (
        <ErrorState error={content.error} retry={() => content.refetch()} />
      ) : (
        <div className="studio-metric-grid">
          {[
            {
              label: "Learning items",
              value: content.data?.length,
              icon: BookOpen,
            },
            {
              label: "Drafts to review",
              value: content.data?.filter(
                (item) => item.publication === "DRAFT",
              ).length,
              icon: FileText,
            },
            {
              label: "Published",
              value: content.data?.filter(
                (item) => item.liveVersion || item.publication === "PUBLISHED",
              ).length,
              icon: CheckCircle2,
            },
            {
              label: "Archived",
              value: content.data?.filter(
                (item) => item.publication === "ARCHIVED",
              ).length,
              icon: Archive,
            },
          ].map((metric) => (
            <article key={metric.label}>
              <metric.icon size={20} />
              <span>{metric.label}</span>
              <strong>{metric.value ?? "—"}</strong>
            </article>
          ))}
        </div>
      )}
      <div className="studio-overview-grid">
        <section className="studio-panel">
          <div className="studio-panel-heading">
            <h2>Make the next change</h2>
            <span>Shortcuts</span>
          </div>
          {[
            {
              id: "campaigns",
              title: "Plan an event or offer",
              text: "Schedule a clear announcement and an honest call to action.",
              icon: CalendarDays,
            },
            {
              id: "roadmap",
              title: "Shape the learning route",
              text: "Arrange published practice and incidents in order.",
              icon: ListTree,
            },
            {
              id: "site",
              title: "Update the website",
              text: "Edit branding, hero copy, useful links, and FAQs.",
              icon: Globe2,
            },
          ].map((item) => (
            <button
              type="button"
              className="studio-shortcut"
              key={item.id}
              onClick={() => onNavigate(item.id)}
            >
              <item.icon size={21} />
              <span>
                <strong>{item.title}</strong>
                <small>{item.text}</small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </section>
        <section className="studio-panel">
          <div className="studio-panel-heading">
            <h2>Recent privileged changes</h2>
            <button
              type="button"
              className="studio-text-button"
              onClick={() => onNavigate("audit")}
            >
              View audit trail
              <ArrowUpRight size={14} />
            </button>
          </div>
          {query.isLoading ? (
            <Loading />
          ) : query.isError ? (
            <ErrorState error={query.error} retry={() => query.refetch()} />
          ) : (query.data?.recentAudit ?? []).length ? (
            <div className="studio-audit-list">
              {query.data!.recentAudit.slice(0, 6).map((event: AdminRecord) => (
                <div key={event.id}>
                  <span className="studio-audit-dot" />
                  <div>
                    <strong>{String(event.action).replaceAll("_", " ")}</strong>
                    <p>
                      {event.contentId ??
                        event.targetId ??
                        "Workspace configuration"}
                    </p>
                    <small>
                      <DateLabel value={event.createdAt} />
                    </small>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <Empty title="No changes yet">
              Saved privileged actions will appear here.
            </Empty>
          )}
        </section>
      </div>
    </>
  );
}

function ContentDesk() {
  const query = useStudioQuery<AdminRecord[]>("content", "/admin/content");
  const action = useAction();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("ALL");
  const [publication, setPublication] = useState("ALL");
  const [selected, setSelected] = useState<string | null>(null);
  const [newKind, setNewKind] = useState<ContentKind>("DSA");
  const [creating, setCreating] = useState(false);
  const data = (query.data ?? []).filter((row) => row.kind !== "LESSON");
  const filtered = data.filter(
    (item) =>
      (kind === "ALL" || item.kind === kind) &&
      (publication === "ALL" || item.publication === publication) &&
      `${item.title} ${item.id} ${item.topic}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const item = data.find((row) => row.id === selected);
  return (
    <>
      <StudioTitle
        title="Learning content"
        description="Original exercises, designs, and incident labs. Draft changes leave the live version intact."
        actions={
          <>
            <select
              aria-label="New content type"
              value={newKind}
              onChange={(event) =>
                setNewKind(event.target.value as ContentKind)
              }
            >
              {CONTENT_KINDS.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setCreating(true);
                setSelected(null);
              }}
            >
              <Plus size={16} />
              New content
            </button>
            <button
              type="button"
              disabled={action.busy}
              onClick={async () => {
                const release = await action.run<AdminRecord>(
                  "/admin/content-export",
                  "GET",
                  undefined,
                  "",
                );
                if (!release) return;
                const url = URL.createObjectURL(
                  new Blob([JSON.stringify(release, null, 2)], {
                    type: "application/json",
                  }),
                );
                const download = document.createElement("a");
                download.href = url;
                download.download = "quavik-content-release.json";
                download.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              Export content release
            </button>
          </>
        }
      />
      <div className="studio-filterbar">
        <FormError message={action.error} />
        <label className="studio-search">
          <Search size={17} />
          <input
            aria-label="Search content"
            placeholder="Search title, topic, or stable ID…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <select
          aria-label="Filter content type"
          value={kind}
          onChange={(event) => setKind(event.target.value)}
        >
          <option value="ALL">All types</option>
          {CONTENT_KINDS.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <select
          aria-label="Filter publication"
          value={publication}
          onChange={(event) => setPublication(event.target.value)}
        >
          <option value="ALL">All statuses</option>
          {["DRAFT", "PUBLISHED", "ARCHIVED"].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <span>{filtered.length} items</span>
      </div>
      {query.isLoading ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <div
          className={
            "studio-content-layout " + (creating || item ? "has-editor" : "")
          }
        >
          <div className="studio-content-library" aria-label="Content library">
            {filtered.length ? (
              filtered.map((row) => (
                <button
                  className={
                    "studio-content-card " +
                    (!creating && selected === row.id ? "is-selected" : "")
                  }
                  type="button"
                  key={row.id}
                  onClick={() => {
                    setCreating(false);
                    setSelected(row.id);
                  }}
                >
                  <div>
                    <Badge>{row.kind}</Badge>
                    <span
                      className={
                        "studio-publication " +
                        String(row.publication).toLowerCase()
                      }
                    >
                      {String(row.publication).toLowerCase()}
                    </span>
                  </div>
                  <h3>{row.title}</h3>
                  <p>{row.summary}</p>
                  <footer>
                    <span>{row.topic}</span>
                    <span>
                      v{row.version}
                      {row.liveVersion && row.liveVersion !== row.version
                        ? ` · live v${row.liveVersion}`
                        : ""}
                    </span>
                  </footer>
                </button>
              ))
            ) : (
              <Empty title="No content matches">
                Try another filter or create an original draft.
              </Empty>
            )}
          </div>
          {creating ? (
            <ContentEditor
              key={`new-${newKind}`}
              original={newContent(newKind)}
              catalogue={data}
              isNew
              onSaved={(saved) => {
                setCreating(false);
                setSelected(saved.id);
              }}
            />
          ) : item ? (
            <ContentEditor
              key={item.id}
              original={item}
              catalogue={data}
              onSaved={(saved) => setSelected(saved.id)}
            />
          ) : null}
        </div>
      )}
    </>
  );
}

function ContentEditor({
  original,
  catalogue,
  isNew = false,
  onSaved,
}: {
  original: AdminRecord;
  catalogue: AdminRecord[];
  isNew?: boolean;
  onSaved: (item: AdminRecord) => void;
}) {
  const active = useEditorLifecycle();
  const [session, setSession, storageError, clearNewDraft] = useStudioDraft(
    `content:${isNew ? "new-" + original.kind : original.id}`,
    { draft: original, baseline: original },
  );
  const { draft, baseline } = session;
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline) || isNew;
  useUnsaved(dirty);
  const action = useAction();
  const [tab, setTab] = useState("edit");
  const [errors, setErrors] = useState<string[]>([]);
  const [validation, setValidation] = useState<AdminRecord | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<AdminRecord | null>(null);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [duplicateId, setDuplicateId] = useState("");
  const [duplicateTitle, setDuplicateTitle] = useState("");
  const history = useStudioQuery<AdminRecord[]>(
    `history:${original.id}`,
    isNew ? "/admin/content" : `/admin/content/${original.id}/versions`,
  );
  const stale = !isNew && original.version !== baseline.version;
  const acknowledge = (saved: AdminRecord) => {
    if (!active.current) return;
    if (isNew) clearNewDraft();
    else setSession({ draft: saved, baseline: saved });
    setValidation(null);
    setErrors([]);
    onSaved(saved);
  };
  const save = async () => {
    const nextErrors = contentErrors(draft);
    setErrors(nextErrors);
    if (nextErrors.length) return;
    const saved = await action.run<AdminRecord>(
      isNew ? "/admin/content" : `/admin/content/${original.id}`,
      isNew ? "POST" : "PUT",
      { ...draft, baseVersion: baseline.version },
      "Content draft saved",
    );
    if (saved) acknowledge(saved);
  };
  return (
    <section className="studio-editor" aria-label="Content editor">
      <header className="studio-editor-heading">
        <div>
          <p className="studio-eyebrow">
            {isNew ? "New original content" : original.id}
          </p>
          <h2>{draft.title || "Untitled draft"}</h2>
          <SavedStatus dirty={dirty} version={baseline.version} />
        </div>
        <div className="studio-actions">
          <button
            type="button"
            className="icon-button"
            disabled={isNew || action.busy}
            aria-label="View version history"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen(!historyOpen)}
          >
            <History size={18} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Duplicate content"
            disabled={isNew || action.busy}
            onClick={() => {
              setDuplicateTitle(`${draft.title} (copy)`);
              setDuplicateOpen(!duplicateOpen);
            }}
          >
            <Copy size={18} />
          </button>
        </div>
      </header>
      <FormError message={storageError || action.error} />
      <ErrorList errors={errors} />
      {stale && (
        <div className="studio-validation">
          <strong>A newer server version exists.</strong>
          <p>
            Your session draft is preserved. Reload the saved version before
            applying changes; the server will reject stale saves.
          </p>
          <button
            type="button"
            disabled={action.busy}
            onClick={() => {
              if (
                !dirty ||
                window.confirm(
                  "Replace this session draft with the latest server version?",
                )
              )
                acknowledge(original);
            }}
          >
            Load latest server version
          </button>
        </div>
      )}
      {baseline.liveVersion && (
        <div className="studio-live-banner">
          <Globe2 size={16} />
          <span>
            Live version {baseline.liveVersion}
            {baseline.hasUnpublishedChanges
              ? ` · newer draft v${baseline.version} is private`
              : " · visible to entitled learners"}
          </span>
          <Link
            to={
              draft.kind === "INCIDENT"
                ? `/labs/${draft.id}`
                : `/content/${draft.id}`
            }
            target="_blank"
          >
            Open learner page
            <ArrowUpRight size={13} />
          </Link>
        </div>
      )}
      {historyOpen && (
        <section className="studio-history">
          <h3>Immutable version history</h3>
          {history.isLoading ? (
            <Loading />
          ) : history.isError ? (
            <ErrorState error={history.error} retry={() => history.refetch()} />
          ) : (
            <div>
              {(history.data ?? []).map((version) => (
                <button
                  type="button"
                  key={version.version}
                  disabled={action.busy}
                  onClick={async () => {
                    const result = await action.run<AdminRecord>(
                      `/admin/content/${original.id}/versions/${version.version}`,
                      "GET",
                      undefined,
                      "",
                    );
                    if (result) setSnapshot(result);
                  }}
                >
                  <History size={14} />
                  <strong>Version {version.version}</strong>
                  <span>{version.title}</span>
                  <small>
                    <DateLabel value={version.createdAt} />
                  </small>
                </button>
              ))}
            </div>
          )}
          {snapshot && (
            <div className="studio-history-preview">
              <div className="studio-field-heading">
                <h4>Read-only version {snapshot.version}</h4>
                <button type="button" onClick={() => setSnapshot(null)}>
                  Close preview
                </button>
              </div>
              <ContentPreview value={snapshot} />
              <button
                type="button"
                disabled={action.busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Use this historical content as your current draft? The saved and live versions stay unchanged until you save and publish.",
                    )
                  ) {
                    setSession({
                      ...session,
                      draft: {
                        ...snapshot,
                        id: baseline.id,
                        version: baseline.version,
                        publication: baseline.publication,
                        liveVersion: baseline.liveVersion,
                        referenceValidated: false,
                      },
                    });
                    setSnapshot(null);
                    setTab("edit");
                  }
                }}
              >
                Use as new draft
              </button>
            </div>
          )}
        </section>
      )}
      {duplicateOpen && (
        <form
          className="studio-inline-form"
          onSubmit={async (event) => {
            event.preventDefault();
            const saved = await action.run<AdminRecord>(
              `/admin/content/${original.id}/duplicate`,
              "POST",
              { id: duplicateId, title: duplicateTitle },
              "Private copy created",
            );
            if (saved && active.current) {
              setDuplicateOpen(false);
              onSaved(saved);
            }
          }}
        >
          <h3>Duplicate into a new draft</h3>
          <Field label="Copy stable ID">
            <input
              required
              pattern="[a-z0-9][a-z0-9-]{1,99}"
              maxLength={100}
              value={duplicateId}
              onChange={(event) => setDuplicateId(event.target.value)}
            />
          </Field>
          <Field label="Copy title">
            <input
              required
              maxLength={180}
              value={duplicateTitle}
              onChange={(event) => setDuplicateTitle(event.target.value)}
            />
          </Field>
          <p>
            The copy starts at version 1. Reference review must be repeated.
            Incident bundles must match the new stable ID before publication.
          </p>
          <button className="primary" disabled={action.busy} type="submit">
            Create private copy
          </button>
        </form>
      )}
      <div
        className="studio-editor-tabs"
        role="tablist"
        aria-label="Content editor views"
      >
        {[
          { id: "edit", label: "Write", icon: FileText },
          { id: "preview", label: "Learner preview", icon: Eye },
          { id: "readiness", label: "Publish checklist", icon: FileCheck2 },
        ].map((item) => (
          <button
            id={`content-tab-${item.id}`}
            aria-controls={`content-panel-${item.id}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            key={item.id}
            onClick={() => setTab(item.id)}
          >
            <item.icon size={15} />
            {item.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`content-panel-${tab}`}
        aria-labelledby={`content-tab-${tab}`}
        className="studio-editor-panel"
      >
        {tab === "edit" && (
          <AdminContentForm
            value={draft}
            catalogue={catalogue}
            isNew={isNew}
            disabled={action.busy}
            onChange={(next) => {
              setSession({ ...session, draft: next });
              setValidation(null);
            }}
          />
        )}
        {tab === "preview" && <ContentPreview value={draft} />}
        {tab === "readiness" && (
          <div className="studio-readiness">
            <h3>Prepare the saved version for learners</h3>
            <p>
              Save first. Validation checks the server’s saved draft and
              required versioned artifacts. Publication runs those checks again.
            </p>
            {publicationReadiness(draft).length ? (
              <ul>
                {publicationReadiness(draft).map((item, index) => (
                  <li key={index}>
                    <CircleHelp size={16} />
                    {item}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="studio-callout">
                <CheckCircle2 size={17} />
                The local checklist is complete. Server validation is still
                required.
              </div>
            )}
            <div className="studio-callout">
              Opening a preview does not prove reference correctness. Authored
              checks, sample runs, self-reported reports, and trusted
              verification are distinct.
            </div>
          </div>
        )}
      </div>
      {validation && (
        <div
          className={
            "studio-validation " + (validation.valid ? "is-valid" : "")
          }
          role="status"
        >
          <strong>
            {validation.valid
              ? "Saved draft passed structural publication checks"
              : "Saved draft needs changes"}
          </strong>
          <p>{validation.scope}</p>
          {validation.errors?.length > 0 && (
            <ul>
              {validation.errors.map((error: string) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <footer className="studio-editor-footer">
        <div>
          <SavedStatus dirty={dirty} version={baseline.version} />
          <small>
            {action.busy
              ? "Saving — fields are temporarily locked to protect your edits."
              : "Session drafts stay on this browser until saved to your account."}
          </small>
        </div>
        <div className="studio-actions">
          <button
            disabled={isNew || dirty || action.busy}
            type="button"
            onClick={async () => {
              const result = await action.run<AdminRecord>(
                `/admin/content/${original.id}/validate`,
                "POST",
                undefined,
                "",
              );
              if (result) setValidation(result);
            }}
          >
            <FileCheck2 size={15} />
            Validate
          </button>
          <button
            className="primary"
            type="button"
            disabled={action.busy || stale || (!dirty && !isNew)}
            onClick={save}
          >
            <Save size={15} />
            {action.busy ? "Saving…" : "Save draft"}
          </button>
          <button
            type="button"
            disabled={isNew || dirty || action.busy || stale}
            onClick={async () => {
              const saved = await action.run<AdminRecord>(
                `/admin/content/${original.id}/publish`,
                "POST",
                { baseVersion: baseline.version },
                "Content published",
              );
              if (saved) acknowledge(saved);
            }}
          >
            <Check size={15} />
            Publish
          </button>
          <button
            type="button"
            className="danger"
            disabled={isNew || dirty || action.busy}
            onClick={async () => {
              if (
                !window.confirm(
                  "Archive this item? It will leave the learner catalogue; historical evidence remains.",
                )
              )
                return;
              const saved = await action.run<AdminRecord>(
                `/admin/content/${original.id}/archive`,
                "POST",
                { baseVersion: baseline.version },
                "Content archived",
              );
              if (saved) acknowledge(saved);
            }}
          >
            <Archive size={15} />
            Archive
          </button>
          {!isNew && (
            <button
              type="button"
              disabled={action.busy || stale}
              onClick={async () => {
                const saved = await action.run<AdminRecord>(
                  `/admin/content/${original.id}/reorder`,
                  "POST",
                  {
                    sortOrder: draft.sortOrder ?? 1000,
                    version: baseline.version,
                  },
                  "Catalogue order updated",
                );
                if (saved)
                  setSession((previous) => ({
                    draft: { ...previous.draft, sortOrder: saved.sortOrder },
                    baseline: {
                      ...previous.baseline,
                      sortOrder: saved.sortOrder,
                    },
                  }));
              }}
            >
              Update order
            </button>
          )}
        </div>
      </footer>
    </section>
  );
}

function CampaignDesk() {
  const query = useStudioQuery<AdminRecord[]>(
    "campaigns",
    "/admin/studio/campaigns",
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const item = query.data?.find((row) => String(row.id) === selected);
  return (
    <>
      <StudioTitle
        title="Events & offers"
        description="Schedule clear announcements, real events, and promotional copy. Offers do not silently alter checkout prices."
        actions={
          <button
            type="button"
            className="primary"
            onClick={() => {
              setCreating(true);
              setSelected(null);
            }}
          >
            <Plus size={16} />
            New campaign
          </button>
        }
      />
      <label className="studio-search">
        <Search size={17} />
        <input
          aria-label="Search campaigns"
          placeholder="Search events, offers, and announcements…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {query.isLoading ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <div className="studio-management-layout">
          <div className="studio-record-list">
            {(query.data ?? [])
              .filter((row) =>
                `${row.title} ${row.kind}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              )
              .map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={selected === String(row.id) ? "is-selected" : ""}
                  onClick={() => {
                    setSelected(String(row.id));
                    setCreating(false);
                  }}
                >
                  <div>
                    <Badge>{row.kind}</Badge>
                    <span
                      className={
                        "studio-publication " + row.publication.toLowerCase()
                      }
                    >
                      {row.publication.toLowerCase()}
                    </span>
                  </div>
                  <h3>{row.title}</h3>
                  <p>{row.summary}</p>
                  <small>
                    {row.placement} · v{row.version}
                  </small>
                  {row.startsAt && (
                    <small>
                      Starts <DateLabel value={row.startsAt} />
                    </small>
                  )}
                </button>
              ))}
            {!query.data?.length && (
              <Empty title="No campaigns yet">
                Draft an announcement, event, or offer when you have something
                useful to share.
              </Empty>
            )}
          </div>
          {creating || item ? (
            <CampaignEditor
              key={item?.id ?? "new-campaign"}
              original={
                item ?? {
                  kind: "ANNOUNCEMENT",
                  title: "",
                  summary: "",
                  body: "",
                  placement: "HOME",
                  ctaLabel: "",
                  ctaUrl: "",
                  startsAt: null,
                  endsAt: null,
                  eventAt: null,
                  offerCode: "",
                  offerLabel: "",
                  priority: 0,
                  publication: "DRAFT",
                }
              }
              onSaved={(saved) => {
                setCreating(false);
                setSelected(String(saved.id));
              }}
            />
          ) : (
            <div className="studio-selection-empty">
              <CalendarDays size={34} />
              <h2>Give your next announcement a home.</h2>
              <p>
                Select a campaign to edit, or create a draft. Only published
                campaigns within their schedule appear to learners.
              </p>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function CampaignEditor({
  original,
  onSaved,
}: {
  original: AdminRecord;
  onSaved: (value: AdminRecord) => void;
}) {
  const active = useEditorLifecycle();
  const { user } = useSession();
  const timezone = user?.timezone ?? "UTC";
  const initial: AdminRecord = {
    ...original,
    scheduleTimezone: timezone,
    localStart: utcToLocalInput(original.startsAt, timezone),
    localEnd: utcToLocalInput(original.endsAt, timezone),
    localEvent: utcToLocalInput(original.eventAt, timezone),
  };
  const [session, setSession, storageError, clearNewDraft] = useStudioDraft(
    `campaign:${original.id ?? "new"}`,
    { draft: initial, baseline: initial },
  );
  const { draft, baseline } = session;
  const scheduleTimezone = draft.scheduleTimezone ?? timezone;
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(baseline) || !original.id;
  useUnsaved(dirty);
  const action = useAction();
  const [errors, setErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const set = (key: string, value: unknown) =>
    setSession({ ...session, draft: { ...draft, [key]: value } });
  const save = async (publication = "DRAFT") => {
    const validation: string[] = [];
    if (!String(draft.title).trim())
      validation.push("Campaign title is required.");
    if (!safeAdminUrl(draft.ctaUrl ?? ""))
      validation.push("Use an internal path or HTTPS URL without credentials.");
    if (draft.ctaUrl && !draft.ctaLabel?.trim())
      validation.push("A linked call to action needs a label.");
    if (draft.ctaLabel?.trim() && !draft.ctaUrl)
      validation.push("A call-to-action label needs a destination URL.");
    if (
      publication === "PUBLISHED" &&
      draft.kind === "EVENT" &&
      !draft.localEvent
    )
      validation.push("Published events need an event time.");
    let startsAt, endsAt, eventAt;
    try {
      const scheduled = (localKey: string, utcKey: string) =>
        draft[localKey] === baseline[localKey] && baseline[utcKey]
          ? new Date(baseline[utcKey]).toISOString()
          : localInputToUtc(draft[localKey] ?? "", scheduleTimezone);
      startsAt = scheduled("localStart", "startsAt");
      endsAt = scheduled("localEnd", "endsAt");
      eventAt = scheduled("localEvent", "eventAt");
      if (startsAt && endsAt && startsAt >= endsAt)
        validation.push("End time must be after the start time.");
    } catch (error) {
      validation.push(
        error instanceof Error ? error.message : "Check the campaign schedule.",
      );
    }
    setErrors(validation);
    if (validation.length) return;
    const payload = { ...draft };
    delete payload.localStart;
    delete payload.localEnd;
    delete payload.localEvent;
    delete payload.scheduleTimezone;
    const saved = await action.run<AdminRecord>(
      original.id
        ? `/admin/studio/campaigns/${original.id}`
        : "/admin/studio/campaigns",
      original.id ? "PUT" : "POST",
      {
        ...payload,
        startsAt,
        endsAt,
        eventAt,
        expectedVersion: baseline.version,
        publication,
      },
      publication === "PUBLISHED"
        ? "Campaign published"
        : publication === "ARCHIVED"
          ? "Campaign archived"
          : "Campaign draft saved",
    );
    if (saved && active.current) {
      const next = {
        ...saved,
        scheduleTimezone,
        localStart: utcToLocalInput(saved.startsAt, scheduleTimezone),
        localEnd: utcToLocalInput(saved.endsAt, scheduleTimezone),
        localEvent: utcToLocalInput(saved.eventAt, scheduleTimezone),
      };
      if (!original.id) clearNewDraft();
      else setSession({ draft: next, baseline: next });
      onSaved(saved);
    }
  };
  return (
    <section className="studio-editor">
      <header className="studio-editor-heading">
        <div>
          <p className="studio-eyebrow">
            {original.id ? "Campaign editor" : "New campaign"}
          </p>
          <h2>{draft.title || "Untitled campaign"}</h2>
          <SavedStatus dirty={dirty} version={baseline.version} />
        </div>
        <button type="button" onClick={() => setPreview(!preview)}>
          <Eye size={15} />
          {preview ? "Edit campaign" : "Preview"}
        </button>
      </header>
      <VersionConflict
        latest={original}
        saved={baseline}
        onLoad={() => setSession({ draft: initial, baseline: initial })}
      />
      <FormError message={storageError || action.error} />
      <ErrorList errors={errors} />
      {preview ? (
        <div className="studio-campaign-preview">
          <Badge>{draft.kind}</Badge>
          <h2>{draft.title || "Campaign title"}</h2>
          <p>{draft.summary}</p>
          <Markdown>{draft.body}</Markdown>
          {draft.localEvent && (
            <p>
              <CalendarDays size={16} />
              {draft.localEvent.replace("T", " ")} · {scheduleTimezone}
            </p>
          )}
          {draft.offerLabel && (
            <div className="studio-offer-label">
              {draft.offerLabel}
              {draft.offerCode && <code>{draft.offerCode}</code>}
            </div>
          )}
          {draft.ctaLabel && (
            <span className="button primary">
              {draft.ctaLabel}
              <ArrowUpRight size={15} />
            </span>
          )}
          <small>
            Preview only · {draft.placement} · publication and schedule are
            enforced on the server.
          </small>
        </div>
      ) : (
        <fieldset className="studio-section-fields" disabled={action.busy}>
          <div className="studio-form-grid">
            <Field label="Campaign type">
              <select
                value={draft.kind}
                onChange={(event) => set("kind", event.target.value)}
              >
                <option value="ANNOUNCEMENT">Announcement</option>
                <option value="EVENT">Event</option>
                <option value="OFFER">Offer</option>
              </select>
            </Field>
            <Field label="Placement">
              <select
                value={draft.placement}
                onChange={(event) => set("placement", event.target.value)}
              >
                {["HOME", "DASHBOARD", "PRICING", "BANNER", "ANNOUNCEMENT"].map(
                  (value) => (
                    <option key={value}>{value}</option>
                  ),
                )}
              </select>
            </Field>
          </div>
          <Field label="Campaign title">
            <input
              required
              maxLength={180}
              value={draft.title}
              onChange={(event) => set("title", event.target.value)}
            />
          </Field>
          <Field label="Campaign summary">
            <textarea
              rows={3}
              maxLength={500}
              value={draft.summary}
              onChange={(event) => set("summary", event.target.value)}
            />
          </Field>
          <Field label="Campaign body (Markdown)">
            <textarea
              rows={9}
              maxLength={20000}
              value={draft.body}
              onChange={(event) => set("body", event.target.value)}
            />
          </Field>
          <div className="studio-form-grid">
            <Field label="Call-to-action label">
              <input
                maxLength={80}
                value={draft.ctaLabel}
                onChange={(event) => set("ctaLabel", event.target.value)}
              />
            </Field>
            <Field
              label="Call-to-action URL"
              hint="An internal /path or a real https:// destination."
            >
              <input
                maxLength={2000}
                value={draft.ctaUrl}
                onChange={(event) => set("ctaUrl", event.target.value)}
              />
            </Field>
          </div>
          <div className="studio-callout">
            Schedule timezone: <strong>{scheduleTimezone}</strong>. Local times
            convert to UTC on save. Blank start means immediately eligible;
            blank end means no scheduled expiry. Publishing is still required.
          </div>
          <div className="studio-form-grid">
            <Field label="Starts at">
              <input
                type="datetime-local"
                value={draft.localStart}
                onChange={(event) => set("localStart", event.target.value)}
              />
            </Field>
            <Field label="Ends at">
              <input
                type="datetime-local"
                value={draft.localEnd}
                onChange={(event) => set("localEnd", event.target.value)}
              />
            </Field>
            {draft.kind === "EVENT" && (
              <Field label="Event time">
                <input
                  type="datetime-local"
                  value={draft.localEvent}
                  onChange={(event) => set("localEvent", event.target.value)}
                />
              </Field>
            )}
            <Field
              label="Display priority"
              hint="Higher values appear first. −1000 to 1000."
            >
              <input
                type="number"
                min={-1000}
                max={1000}
                value={draft.priority}
                onChange={(event) =>
                  set("priority", Number(event.target.value))
                }
              />
            </Field>
          </div>
          {draft.kind === "OFFER" && (
            <>
              <Field label="Offer label">
                <input
                  maxLength={180}
                  value={draft.offerLabel}
                  onChange={(event) => set("offerLabel", event.target.value)}
                />
              </Field>
              <Field
                label="Offer code"
                hint="Display copy only; no discount is applied automatically. Change the actual product price in Pack & pricing."
              >
                <input
                  maxLength={80}
                  value={draft.offerCode}
                  onChange={(event) => set("offerCode", event.target.value)}
                />
              </Field>
            </>
          )}
        </fieldset>
      )}
      <footer className="studio-editor-footer">
        <div>
          <SavedStatus dirty={dirty} version={baseline.version} />
          {baseline.publication === "PUBLISHED" && (
            <small>
              Changes go live when saved. This campaign does not have a separate
              staged live version.
            </small>
          )}
        </div>
        <div className="studio-actions">
          <button
            type="button"
            className="primary"
            disabled={action.busy}
            onClick={() =>
              save(baseline.publication === "PUBLISHED" ? "PUBLISHED" : "DRAFT")
            }
          >
            <Save size={15} />
            {baseline.publication === "PUBLISHED"
              ? "Update published campaign"
              : "Save campaign draft"}
          </button>
          <button
            type="button"
            disabled={!original.id || action.busy || dirty}
            onClick={() => save("PUBLISHED")}
          >
            <Check size={15} />
            {baseline.publication === "PUBLISHED" ? "Published" : "Publish"}
          </button>
          {baseline.publication === "PUBLISHED" && (
            <button
              type="button"
              disabled={action.busy}
              onClick={() => {
                if (
                  window.confirm(
                    "Save this campaign as a draft? This removes the currently published campaign from public placements immediately.",
                  )
                )
                  save("DRAFT");
              }}
            >
              Move to draft
            </button>
          )}
          <button
            type="button"
            className="danger"
            disabled={!original.id || action.busy || dirty}
            onClick={() => {
              if (
                window.confirm(
                  "Archive this campaign and remove it from public placements?",
                )
              )
                save("ARCHIVED");
            }}
          >
            <Archive size={15} />
            Archive
          </button>
        </div>
      </footer>
    </section>
  );
}

function SiteDesk() {
  const query = useStudioQuery<AdminRecord>("site", "/admin/studio/site");
  return (
    <>
      <StudioTitle
        title="Website & branding"
        description="Manage shared brand copy and the public landing page from one persisted configuration."
      />
      {query.isLoading ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        query.data && <SiteEditor original={query.data} />
      )}
    </>
  );
}
function SiteEditor({ original }: { original: AdminRecord }) {
  const active = useEditorLifecycle();
  const [session, setSession, storageError] = useStudioDraft("site", {
    draft: original,
    baseline: original,
  });
  const { draft, baseline } = session;
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  useUnsaved(dirty);
  const action = useAction();
  const [errors, setErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const set = (key: string, value: unknown) =>
    setSession({ ...session, draft: { ...draft, [key]: value } });
  const save = async () => {
    const validation = ["brandName", "heroHeadline"]
      .filter((key) => !String(draft[key] ?? "").trim())
      .map(
        (key) =>
          `${key === "brandName" ? "Brand name" : "Hero headline"} is required.`,
      );
    for (const key of ["heroCtaUrl", "secondaryCtaUrl", "contactUrl"])
      if (!safeAdminUrl(draft[key] ?? ""))
        validation.push(
          `${key} must be an internal path or HTTPS URL without credentials.`,
        );
    if (
      (draft.footerLinks ?? []).some(
        (link: AdminRecord) => !safeAdminUrl(link.url ?? ""),
      )
    )
      validation.push("Footer links need internal paths or HTTPS URLs.");
    setErrors(validation);
    if (validation.length) return;
    const saved = await action.run<AdminRecord>(
      "/admin/studio/site",
      "PUT",
      { ...draft, expectedVersion: baseline.version },
      "Website configuration updated",
    );
    if (saved && active.current) setSession({ draft: saved, baseline: saved });
  };
  return (
    <section className="studio-editor">
      <header className="studio-editor-heading">
        <div>
          <h2>Shared site configuration</h2>
          <SavedStatus dirty={dirty} version={baseline.version} />
        </div>
        <button type="button" onClick={() => setPreview(!preview)}>
          <Eye size={15} />
          {preview ? "Edit website" : "Preview website copy"}
        </button>
      </header>
      <VersionConflict
        latest={original}
        saved={baseline}
        onLoad={() => setSession({ draft: original, baseline: original })}
      />
      <FormError message={storageError || action.error} />
      <ErrorList errors={errors} />
      {preview ? (
        <div className="studio-site-preview">
          <Badge>{draft.heroEyebrow}</Badge>
          <h2>{draft.heroHeadline}</h2>
          <p>{draft.heroDescription}</p>
          <div className="studio-actions">
            <span className="button primary">{draft.heroCtaLabel}</span>
            {draft.secondaryCtaLabel && (
              <span className="button">{draft.secondaryCtaLabel}</span>
            )}
          </div>
          <h3>{draft.brandName}</h3>
          <p>{draft.tagline}</p>
          {(draft.faqs ?? []).map((faq: AdminRecord, index: number) => (
            <details key={index}>
              <summary>{faq.question}</summary>
              <Markdown>{faq.answer}</Markdown>
            </details>
          ))}
          <p>{draft.footerText}</p>
          <small>
            Copy preview only. Saving this configuration updates live site copy.
          </small>
        </div>
      ) : (
        <fieldset disabled={action.busy} className="studio-content-fields">
          <StudioSection
            title="Brand identity"
            description="The shared name and tagline across the product"
          >
            <div className="studio-form-grid">
              <Field label="Product name">
                <input
                  required
                  maxLength={80}
                  value={draft.brandName ?? ""}
                  onChange={(event) => set("brandName", event.target.value)}
                />
              </Field>
              <Field label="Tagline">
                <input
                  maxLength={180}
                  value={draft.tagline ?? ""}
                  onChange={(event) => set("tagline", event.target.value)}
                />
              </Field>
            </div>
          </StudioSection>
          <StudioSection
            title="Landing hero"
            description="Original, truthful copy for the first impression"
          >
            <Field label="Hero eyebrow">
              <input
                maxLength={120}
                value={draft.heroEyebrow ?? ""}
                onChange={(event) => set("heroEyebrow", event.target.value)}
              />
            </Field>
            <Field label="Hero headline">
              <input
                required
                maxLength={180}
                value={draft.heroHeadline ?? ""}
                onChange={(event) => set("heroHeadline", event.target.value)}
              />
            </Field>
            <Field label="Hero description">
              <textarea
                rows={5}
                maxLength={2000}
                value={draft.heroDescription ?? ""}
                onChange={(event) => set("heroDescription", event.target.value)}
              />
            </Field>
            <div className="studio-form-grid">
              {[
                ["heroCtaLabel", "Primary CTA label", 80],
                ["heroCtaUrl", "Primary CTA URL", 2000],
                ["secondaryCtaLabel", "Secondary CTA label", 80],
                ["secondaryCtaUrl", "Secondary CTA URL", 2000],
              ].map(([key, label, max]) => (
                <Field key={key} label={String(label)}>
                  <input
                    maxLength={Number(max)}
                    value={draft[key] ?? ""}
                    onChange={(event) => set(String(key), event.target.value)}
                  />
                </Field>
              ))}
            </div>
          </StudioSection>
          <StudioSection
            title="Frequently asked questions"
            description="Helpful answers, with safe Markdown"
          >
            <>
              {(draft.faqs ?? []).map((faq: AdminRecord, index: number) => (
                <div className="studio-repeat-card" key={index}>
                  <div className="studio-field-heading">
                    <h4>FAQ {index + 1}</h4>
                    <ReorderButtons
                      index={index}
                      count={draft.faqs.length}
                      label={`FAQ ${index + 1}`}
                      onMove={(direction) =>
                        set("faqs", moveItem(draft.faqs, index, direction))
                      }
                      onRemove={() =>
                        set(
                          "faqs",
                          draft.faqs.filter(
                            (_: unknown, i: number) => i !== index,
                          ),
                        )
                      }
                    />
                  </div>
                  <Field label={`FAQ ${index + 1} question`}>
                    <input
                      maxLength={200}
                      value={faq.question ?? ""}
                      onChange={(event) =>
                        set(
                          "faqs",
                          draft.faqs.map((row: AdminRecord, i: number) =>
                            i === index
                              ? { ...row, question: event.target.value }
                              : row,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Field label={`FAQ ${index + 1} answer`}>
                    <textarea
                      maxLength={3000}
                      rows={4}
                      value={faq.answer ?? ""}
                      onChange={(event) =>
                        set(
                          "faqs",
                          draft.faqs.map((row: AdminRecord, i: number) =>
                            i === index
                              ? { ...row, answer: event.target.value }
                              : row,
                          ),
                        )
                      }
                    />
                  </Field>
                </div>
              ))}
              <button
                type="button"
                className="studio-add"
                disabled={(draft.faqs ?? []).length >= 20}
                onClick={() =>
                  set("faqs", [
                    ...(draft.faqs ?? []),
                    { question: "", answer: "" },
                  ])
                }
              >
                <Plus size={15} />
                Add FAQ
              </button>
            </>
          </StudioSection>
          <StudioSection
            title="Footer & contact"
            description="Working destinations and concise contact details"
          >
            <div className="studio-form-grid">
              <Field label="Contact email">
                <input
                  type="email"
                  maxLength={254}
                  value={draft.contactEmail ?? ""}
                  onChange={(event) => set("contactEmail", event.target.value)}
                />
              </Field>
              <Field label="Contact URL">
                <input
                  maxLength={2000}
                  value={draft.contactUrl ?? ""}
                  onChange={(event) => set("contactUrl", event.target.value)}
                />
              </Field>
            </div>
            <Field label="Footer text">
              <textarea
                maxLength={500}
                rows={3}
                value={draft.footerText ?? ""}
                onChange={(event) => set("footerText", event.target.value)}
              />
            </Field>
            {(draft.footerLinks ?? []).map(
              (link: AdminRecord, index: number) => (
                <div className="studio-repeat-card" key={index}>
                  <div className="studio-field-heading">
                    <h4>Footer link {index + 1}</h4>
                    <ReorderButtons
                      index={index}
                      count={draft.footerLinks.length}
                      label={`footer link ${index + 1}`}
                      onMove={(direction) =>
                        set(
                          "footerLinks",
                          moveItem(draft.footerLinks, index, direction),
                        )
                      }
                      onRemove={() =>
                        set(
                          "footerLinks",
                          draft.footerLinks.filter(
                            (_: unknown, i: number) => i !== index,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="studio-form-grid">
                    <Field label={`Footer link ${index + 1} label`}>
                      <input
                        maxLength={80}
                        value={link.label ?? ""}
                        onChange={(event) =>
                          set(
                            "footerLinks",
                            draft.footerLinks.map(
                              (row: AdminRecord, i: number) =>
                                i === index
                                  ? { ...row, label: event.target.value }
                                  : row,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label={`Footer link ${index + 1} URL`}>
                      <input
                        maxLength={2000}
                        value={link.url ?? ""}
                        onChange={(event) =>
                          set(
                            "footerLinks",
                            draft.footerLinks.map(
                              (row: AdminRecord, i: number) =>
                                i === index
                                  ? { ...row, url: event.target.value }
                                  : row,
                            ),
                          )
                        }
                      />
                    </Field>
                  </div>
                </div>
              ),
            )}
            <button
              type="button"
              className="studio-add"
              disabled={(draft.footerLinks ?? []).length >= 12}
              onClick={() =>
                set("footerLinks", [
                  ...(draft.footerLinks ?? []),
                  { label: "", url: "" },
                ])
              }
            >
              <Plus size={15} />
              Add footer link
            </button>
          </StudioSection>
        </fieldset>
      )}
      <footer className="studio-editor-footer">
        <div>
          <SavedStatus dirty={dirty} version={baseline.version} />
          <small>
            Saving updates live website copy immediately. Existing orders are
            unaffected.
          </small>
        </div>
        <button
          type="button"
          className="primary"
          disabled={action.busy || !dirty}
          onClick={save}
        >
          <Save size={15} />
          {action.busy ? "Saving…" : "Save website configuration"}
        </button>
      </footer>
    </section>
  );
}

function RoadmapDesk() {
  const query = useStudioQuery<AdminRecord>("roadmap", "/admin/studio/roadmap");
  const catalogue = useStudioQuery<AdminRecord[]>("content", "/admin/content");
  return (
    <>
      <StudioTitle
        title="Roadmap"
        description="Build an ordered route from published exercises and incidents. Recommendations stay explicit."
      />
      {query.isLoading || catalogue.isLoading ? (
        <Loading />
      ) : query.isError || catalogue.isError ? (
        <ErrorState
          error={query.error ?? catalogue.error}
          retry={() => {
            query.refetch();
            catalogue.refetch();
          }}
        />
      ) : (
        query.data && (
          <RoadmapEditor
            original={query.data}
            catalogue={(catalogue.data ?? []).filter(
              (row) => row.kind !== "LESSON",
            )}
          />
        )
      )}
    </>
  );
}
function RoadmapEditor({
  original,
  catalogue,
}: {
  original: AdminRecord;
  catalogue: AdminRecord[];
}) {
  const active = useEditorLifecycle();
  const [session, setSession, storageError] = useStudioDraft("roadmap", {
    draft: original,
    baseline: original,
  });
  const { draft, baseline } = session;
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  useUnsaved(dirty);
  const action = useAction();
  const [error, setError] = useState("");
  const set = (key: string, value: unknown) =>
    setSession({ ...session, draft: { ...draft, [key]: value } });
  const update = (index: number, patch: AdminRecord) =>
    set(
      "sections",
      draft.sections.map((row: AdminRecord, i: number) =>
        i === index ? { ...row, ...patch } : row,
      ),
    );
  const assigned: string[] = (draft.sections ?? []).flatMap(
    (section: AdminRecord) => section.contentIds ?? [],
  );
  return (
    <section className="studio-editor">
      <header className="studio-editor-heading">
        <div>
          <h2>Learning route structure</h2>
          <SavedStatus dirty={dirty} version={baseline.version} />
        </div>
        <Badge>
          {(draft.sections ?? []).length} sections · {assigned.length} items
        </Badge>
      </header>
      <FormError message={storageError || action.error || error} />
      <VersionConflict
        latest={original}
        saved={baseline}
        onLoad={() => setSession({ draft: original, baseline: original })}
      />
      <fieldset className="studio-section-fields" disabled={action.busy}>
        <Field label="Roadmap title">
          <input
            required
            maxLength={180}
            value={draft.title ?? ""}
            onChange={(event) => set("title", event.target.value)}
          />
        </Field>
        <Field label="Roadmap description">
          <textarea
            rows={4}
            maxLength={5000}
            value={draft.description ?? ""}
            onChange={(event) => set("description", event.target.value)}
          />
        </Field>
        {(draft.sections ?? []).map((section: AdminRecord, index: number) => (
          <section className="studio-roadmap-section" key={index}>
            <div className="studio-field-heading">
              <span className="studio-step-number">
                {String(index + 1).padStart(2, "0")}
              </span>
              <h3>{section.title || "Untitled section"}</h3>
              <ReorderButtons
                index={index}
                count={draft.sections.length}
                label={`section ${index + 1}`}
                onMove={(direction) =>
                  set("sections", moveItem(draft.sections, index, direction))
                }
                onRemove={() =>
                  set(
                    "sections",
                    draft.sections.filter(
                      (_: unknown, i: number) => i !== index,
                    ),
                  )
                }
              />
            </div>
            <div className="studio-form-grid">
              <Field label={`Section ${index + 1} title`}>
                <input
                  maxLength={180}
                  value={section.title ?? ""}
                  onChange={(event) =>
                    update(index, { title: event.target.value })
                  }
                />
              </Field>
              <Field label={`Section ${index + 1} stable ID`}>
                <input
                  maxLength={100}
                  value={section.id ?? ""}
                  onChange={(event) =>
                    update(index, { id: event.target.value })
                  }
                />
              </Field>
            </div>
            <Field label={`Section ${index + 1} description`}>
              <textarea
                rows={2}
                maxLength={1000}
                value={section.description ?? ""}
                onChange={(event) =>
                  update(index, { description: event.target.value })
                }
              />
            </Field>
            <ol className="studio-roadmap-items">
              {(section.contentIds ?? []).map(
                (id: string, itemIndex: number) => {
                  const item = catalogue.find((row) => row.id === id);
                  return (
                    <li key={id}>
                      <span>{itemIndex + 1}</span>
                      <div>
                        <strong>{item?.title ?? id}</strong>
                        <small>
                          {item?.kind ?? "Unavailable content"} · {id}
                        </small>
                      </div>
                      <ReorderButtons
                        index={itemIndex}
                        count={section.contentIds.length}
                        label={`${section.title} item ${itemIndex + 1}`}
                        onMove={(direction) =>
                          update(index, {
                            contentIds: moveItem(
                              section.contentIds,
                              itemIndex,
                              direction,
                            ),
                          })
                        }
                        onRemove={() =>
                          update(index, {
                            contentIds: section.contentIds.filter(
                              (value: string) => value !== id,
                            ),
                          })
                        }
                      />
                    </li>
                  );
                },
              )}
            </ol>
            <Field label={`Add content to section ${index + 1}`}>
              <select
                value=""
                onChange={(event) => {
                  if (event.target.value)
                    update(index, {
                      contentIds: [
                        ...(section.contentIds ?? []),
                        event.target.value,
                      ],
                    });
                }}
              >
                <option value="">Choose published content…</option>
                {catalogue
                  .filter(
                    (row) =>
                      (row.publication === "PUBLISHED" || row.liveVersion) &&
                      !assigned.includes(row.id),
                  )
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.title} · {row.kind}
                    </option>
                  ))}
              </select>
            </Field>
          </section>
        ))}
        <button
          type="button"
          className="studio-add"
          disabled={(draft.sections ?? []).length >= 30}
          onClick={() =>
            set("sections", [
              ...(draft.sections ?? []),
              { id: "", title: "", description: "", contentIds: [] },
            ])
          }
        >
          <Plus size={15} />
          Add roadmap section
        </button>
      </fieldset>
      <footer className="studio-editor-footer">
        <div>
          <SavedStatus dirty={dirty} version={baseline.version} />
          <small>
            Save updates the live roadmap. Completed learner work and notes
            remain attached to stable content IDs.
          </small>
        </div>
        <button
          type="button"
          className="primary"
          disabled={action.busy || !dirty}
          onClick={async () => {
            if (
              !draft.title?.trim() ||
              draft.sections.some(
                (row: AdminRecord) => !row.id?.trim() || !row.title?.trim(),
              )
            ) {
              setError(
                "Give the roadmap and each section a title and stable ID.",
              );
              return;
            }
            setError("");
            const saved = await action.run<AdminRecord>(
              "/admin/studio/roadmap",
              "PUT",
              { ...draft, expectedVersion: baseline.version },
              "Roadmap updated",
            );
            if (saved && active.current)
              setSession({ draft: saved, baseline: saved });
          }}
        >
          <Save size={15} />
          Save roadmap
        </button>
      </footer>
    </section>
  );
}

function DailyDesk() {
  const query = useStudioQuery<AdminRecord[]>(
    "daily",
    "/admin/studio/daily-challenges",
  );
  const catalogue = useStudioQuery<AdminRecord[]>("content", "/admin/content");
  const action = useAction();
  const [dailyDraft, setDailyDraft, storageError] = useStudioDraft(
    "daily-assignment",
    { date: "", contentId: "" },
  );
  const { date, contentId } = dailyDraft;
  useUnsaved(Boolean(date || contentId));
  const selected = query.data?.find((row) => row.date === date);
  return (
    <>
      <StudioTitle
        title="Daily challenges"
        description="Choose real published practice for a calendar date. Daily scheduling uses UTC dates and does not create learner activity."
      />
      <div className="studio-management-layout">
        <section className="studio-panel">
          <h2>Schedule a challenge</h2>
          <FormError message={storageError || action.error} />
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              const saved = await action.run(
                `/admin/studio/daily-challenges/${date}`,
                "PUT",
                { contentId, expectedVersion: selected?.version ?? null },
                "Daily challenge scheduled",
              );
              if (saved) {
                setDailyDraft({ date: "", contentId: "" });
              }
            }}
          >
            <fieldset className="studio-section-fields" disabled={action.busy}>
              <Field label="Challenge date (UTC)">
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(event) => {
                    const row = query.data?.find(
                      (item) => item.date === event.target.value,
                    );
                    setDailyDraft({
                      date: event.target.value,
                      contentId: row?.contentId ?? "",
                    });
                  }}
                />
              </Field>
              <Field label="Challenge content">
                <select
                  required
                  value={contentId}
                  onChange={(event) =>
                    setDailyDraft({
                      ...dailyDraft,
                      contentId: event.target.value,
                    })
                  }
                >
                  <option value="">Choose published practice…</option>
                  {(catalogue.data ?? [])
                    .filter(
                      (row) =>
                        (row.publication === "PUBLISHED" || row.liveVersion) &&
                        ["DSA", "SQL"].includes(row.kind),
                    )
                    .map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.title} · {row.kind}
                      </option>
                    ))}
                </select>
              </Field>
              <p>
                {selected
                  ? `This date already has a challenge (v${selected.version}). Saving replaces the assignment with an audited update.`
                  : "One challenge per date. Future assignments stay out of public history until their date."}
              </p>
              <button type="submit" className="primary" disabled={action.busy}>
                <Save size={15} />
                Save daily challenge
              </button>
            </fieldset>
          </form>
        </section>
        <section className="studio-panel">
          <h2>Scheduled challenges</h2>
          {query.isLoading || catalogue.isLoading ? (
            <Loading />
          ) : query.isError || catalogue.isError ? (
            <ErrorState
              error={query.error ?? catalogue.error}
              retry={() => {
                query.refetch();
                catalogue.refetch();
              }}
            />
          ) : query.data?.length ? (
            <div className="studio-daily-list">
              {query.data.map((row) => (
                <article key={row.date}>
                  <div>
                    <strong>{row.date}</strong>
                    <p>
                      {catalogue.data?.find((item) => item.id === row.contentId)
                        ?.title ?? row.contentId}
                    </p>
                    <small>Version {row.version}</small>
                  </div>
                  <div className="studio-actions">
                    <button
                      type="button"
                      disabled={action.busy}
                      onClick={() => {
                        setDailyDraft({
                          date: row.date,
                          contentId: row.contentId,
                        });
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={action.busy}
                      onClick={async () => {
                        if (
                          window.confirm(
                            `Remove the challenge assignment for ${row.date}?`,
                          )
                        )
                          await action.run(
                            `/admin/studio/daily-challenges/${row.date}?expectedVersion=${row.version}`,
                            "DELETE",
                            undefined,
                            "Daily challenge removed",
                          );
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="No scheduled challenges">
              Assign a published exercise to a date.
            </Empty>
          )}
        </section>
      </div>
    </>
  );
}

function PackDesk() {
  const query = useStudioQuery<AdminRecord>(
    "pack-product",
    "/admin/studio/pack",
  );
  const membership = useStudioQuery<AdminRecord>(
    "pack-membership",
    "/admin/pack",
  );
  return (
    <>
      <StudioTitle
        title="Pack & pricing"
        description="Manage the one-time product and its content. Prices and entitlements are enforced on the server."
      />
      {query.isLoading || membership.isLoading ? (
        <Loading />
      ) : query.isError || membership.isError ? (
        <ErrorState
          error={query.error ?? membership.error}
          retry={() => {
            query.refetch();
            membership.refetch();
          }}
        />
      ) : (
        query.data &&
        membership.data && (
          <PackEditor original={query.data} membership={membership.data} />
        )
      )}
    </>
  );
}
function PackEditor({
  original,
  membership,
}: {
  original: AdminRecord;
  membership: AdminRecord;
}) {
  const active = useEditorLifecycle();
  const { config } = useSession();
  const [session, setSession, storageError] = useStudioDraft("pack", {
    draft: original,
    baseline: original,
  });
  const { draft, baseline } = session;
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  useUnsaved(dirty);
  const [contentIds, setContentIds, membershipStorageError] = useStudioDraft<
    string[]
  >(
    "pack-membership",
    (membership.items ?? [])
      .filter((row: AdminRecord) => row.access === "PACK")
      .map((row: AdminRecord) => row.id),
  );
  useUnsaved(
    dirty ||
      JSON.stringify(contentIds) !==
        JSON.stringify(
          (membership.items ?? [])
            .filter((row: AdminRecord) => row.access === "PACK")
            .map((row: AdminRecord) => row.id),
        ),
  );
  const action = useAction();
  const [membershipResult, setMembershipResult] = useState<AdminRecord | null>(
    null,
  );
  const set = (key: string, value: unknown) =>
    setSession({ ...session, draft: { ...draft, [key]: value } });
  return (
    <div className="studio-overview-grid">
      <section className="studio-editor">
        <header className="studio-editor-heading">
          <div>
            <h2>One-time incident pack</h2>
            <SavedStatus dirty={dirty} version={baseline.version} />
          </div>
          <Package size={24} />
        </header>
        <VersionConflict
          latest={original}
          saved={baseline}
          onLoad={() => setSession({ draft: original, baseline: original })}
        />
        <FormError
          message={storageError || membershipStorageError || action.error}
        />
        <fieldset className="studio-section-fields" disabled={action.busy}>
          <Field label="Product title">
            <input
              maxLength={180}
              required
              value={draft.title ?? ""}
              onChange={(event) => set("title", event.target.value)}
            />
          </Field>
          <div className="studio-form-grid">
            <Field
              label="Price in minor units"
              hint="For example: 149900 = ₹1,499.00 when currency is INR. Select your intended amount and currency; no conversion is applied."
            >
              <input
                type="number"
                min={100}
                max={10000000}
                step={1}
                required
                value={draft.priceMinor ?? 1900}
                onChange={(event) =>
                  set("priceMinor", Number(event.target.value))
                }
              />
            </Field>
            <Field label="Currency">
              <select
                value={draft.currency ?? "USD"}
                onChange={(event) => set("currency", event.target.value)}
              >
                {["USD", "INR", "EUR", "GBP"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className="studio-price-preview">
            {new Intl.NumberFormat(undefined, {
              style: "currency",
              currency: ["USD", "INR", "EUR", "GBP"].includes(draft.currency)
                ? draft.currency
                : "USD",
            }).format((draft.priceMinor ?? 0) / 100)}
            <small>One-time purchase</small>
          </div>
          <div className="studio-callout">
            {config?.paymentAvailable
              ? `Razorpay ${config.paymentMode === "LIVE" ? "live" : "test"} checkout uses the saved amount and currency. Existing orders keep their price snapshot. Confirm that your merchant account supports the selected currency.`
              : config?.paymentUnavailableReason ||
                "Razorpay checkout needs server-side keys and a webhook secret. Editing a price does not enable payments."}
          </div>
        </fieldset>
        <footer className="studio-editor-footer">
          <SavedStatus dirty={dirty} version={baseline.version} />
          <button
            type="button"
            className="primary"
            disabled={
              action.busy ||
              !dirty ||
              !draft.title?.trim() ||
              !Number.isInteger(draft.priceMinor) ||
              draft.priceMinor < 100 ||
              draft.priceMinor > 10000000
            }
            onClick={async () => {
              const saved = await action.run<AdminRecord>(
                "/admin/studio/pack",
                "PUT",
                {
                  expectedVersion: baseline.version,
                  title: draft.title,
                  priceMinor: draft.priceMinor,
                  currency: draft.currency,
                },
                "Product price updated",
              );
              if (saved && active.current)
                setSession({ draft: saved, baseline: saved });
            }}
          >
            <Save size={15} />
            Save product
          </button>
        </footer>
      </section>
      <section className="studio-editor">
        <header className="studio-editor-heading">
          <div>
            <h2>Included incident labs</h2>
            <p>Access edits create content drafts for explicit publication.</p>
          </div>
        </header>
        <fieldset className="studio-section-fields" disabled={action.busy}>
          {(membership.items ?? []).map((row: AdminRecord) => (
            <label className="studio-checkbox" key={row.id}>
              <input
                type="checkbox"
                disabled={row.id === "the-last-seat"}
                checked={contentIds.includes(row.id)}
                onChange={(event) =>
                  setContentIds((previous) =>
                    event.target.checked
                      ? [...previous, row.id]
                      : previous.filter((id) => id !== row.id),
                  )
                }
              />
              <span>
                {row.title}
                <small>
                  {row.id === "the-last-seat"
                    ? "The first incident stays free."
                    : `${row.publication.toLowerCase()} · current access ${row.access.toLowerCase()}`}
                </small>
              </span>
            </label>
          ))}
          {membershipResult && (
            <div className="studio-validation is-valid" role="status">
              <strong>Access drafts prepared</strong>
              <p>{membershipResult.message}</p>
              <ul>
                {membershipResult.draftContentIds?.map((id: string) => (
                  <li key={id}>{id}</li>
                ))}
              </ul>
              <Link to="/admin?section=content">Review content drafts</Link>
            </div>
          )}
        </fieldset>
        <footer className="studio-editor-footer">
          <p>
            Unpaid learners cannot retrieve protected content by direct API or
            download.
          </p>
          <button
            type="button"
            disabled={action.busy}
            onClick={async () => {
              const result = await action.run<AdminRecord>(
                "/admin/pack",
                "PUT",
                { contentIds },
                "Pack access drafts prepared",
              );
              if (result) setMembershipResult(result);
            }}
          >
            Prepare access drafts
          </button>
        </footer>
      </section>
    </div>
  );
}

function AptitudeDesk() {
  const query = useStudioQuery<AdminRecord[]>(
    "aptitude",
    "/admin/aptitude/questions",
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const item = query.data?.find((row) => row.id === selected);
  return (
    <>
      <StudioTitle
        title="Aptitude questions"
        description="Author original questions with reviewed answer explanations and version-aware learner attempts."
        actions={
          <button
            type="button"
            className="primary"
            onClick={() => {
              setCreating(true);
              setSelected(null);
            }}
          >
            <Plus size={15} />
            New aptitude question
          </button>
        }
      />
      <label className="studio-search">
        <Search size={17} />
        <input
          aria-label="Search aptitude questions"
          value={search}
          placeholder="Search title or topic…"
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {query.isLoading ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <div className="studio-management-layout">
          <div className="studio-record-list">
            {(query.data ?? [])
              .filter((row) =>
                `${row.title} ${row.topic} ${row.section}`
                  .toLowerCase()
                  .includes(search.toLowerCase()),
              )
              .map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={selected === row.id ? "is-selected" : ""}
                  onClick={() => {
                    setSelected(row.id);
                    setCreating(false);
                  }}
                >
                  <div>
                    <Badge>{row.section}</Badge>
                    <span
                      className={
                        "studio-publication " + row.publication.toLowerCase()
                      }
                    >
                      {row.publication.toLowerCase()}
                    </span>
                  </div>
                  <h3>{row.title}</h3>
                  <small>
                    {row.topic} · v{row.version}
                    {row.liveVersion && row.liveVersion !== row.version
                      ? ` · live v${row.liveVersion}`
                      : ""}
                  </small>
                </button>
              ))}
            {!query.data?.length && (
              <Empty title="No aptitude questions">
                Create an original reviewed question.
              </Empty>
            )}
          </div>
          {creating || item ? (
            <AptitudeEditor
              key={item?.id ?? "new-aptitude"}
              original={
                item ?? {
                  id: "",
                  title: "",
                  section: "QUANTITATIVE",
                  topic: "",
                  difficulty: "Easy",
                  minutes: 5,
                  prompt: "",
                  options: ["", "", "", ""],
                  answer: 0,
                  explanation: "",
                  reviewed: false,
                  sortOrder: 1000,
                  version: 1,
                }
              }
              isNew={creating}
              onSaved={(saved) => {
                setCreating(false);
                setSelected(saved.id);
              }}
            />
          ) : (
            <div className="studio-selection-empty">
              <CircleHelp size={34} />
              <h2>Practice that explains the reasoning.</h2>
              <p>
                Select a question to edit its prompt, choices, and reviewed
                answer.
              </p>
            </div>
          )}
        </div>
      )}
    </>
  );
}
function AptitudeEditor({
  original,
  isNew,
  onSaved,
}: {
  original: AdminRecord;
  isNew: boolean;
  onSaved: (value: AdminRecord) => void;
}) {
  const active = useEditorLifecycle();
  const [session, setSession, storageError, clearNewDraft] = useStudioDraft(
    `aptitude:${isNew ? "new" : original.id}`,
    { draft: original, baseline: original },
  );
  const { draft, baseline } = session;
  const dirty = isNew || JSON.stringify(draft) !== JSON.stringify(baseline);
  useUnsaved(dirty);
  const action = useAction();
  const [validation, setValidation] = useState<AdminRecord | null>(null);
  const [preview, setPreview] = useState(false);
  const set = (key: string, value: unknown) => {
    setSession({
      ...session,
      draft: {
        ...draft,
        [key]: value,
        ...(key !== "reviewed" ? { reviewed: false } : {}),
      },
    });
    setValidation(null);
  };
  const acknowledge = (saved: AdminRecord) => {
    if (!active.current) return;
    if (isNew) clearNewDraft();
    else setSession({ draft: saved, baseline: saved });
    setValidation(null);
    onSaved(saved);
  };
  return (
    <section className="studio-editor">
      <header className="studio-editor-heading">
        <div>
          <h2>{draft.title || "Untitled question"}</h2>
          <SavedStatus dirty={dirty} version={baseline.version} />
        </div>
        <button type="button" onClick={() => setPreview(!preview)}>
          <Eye size={15} />
          {preview ? "Edit question" : "Preview question"}
        </button>
      </header>
      <VersionConflict
        latest={original}
        saved={baseline}
        onLoad={() => setSession({ draft: original, baseline: original })}
      />
      <FormError message={storageError || action.error} />
      {preview ? (
        <div className="studio-content-preview">
          <Badge>{draft.section}</Badge>
          <h2>{draft.title}</h2>
          <Markdown>{draft.prompt}</Markdown>
          <ol>
            {draft.options.map((option: string, i: number) => (
              <li key={i}>{option}</li>
            ))}
          </ol>
          <details>
            <summary>Administrator answer preview</summary>
            <p>Correct option: {Number(draft.answer) + 1}</p>
            <Markdown>{draft.explanation}</Markdown>
          </details>
        </div>
      ) : (
        <fieldset className="studio-section-fields" disabled={action.busy}>
          <div className="studio-form-grid">
            <Field label="Question title">
              <input
                maxLength={160}
                required
                value={draft.title}
                onChange={(event) => set("title", event.target.value)}
              />
            </Field>
            <Field label="Question stable ID">
              <input
                readOnly={!isNew}
                maxLength={100}
                value={draft.id}
                onChange={(event) => set("id", event.target.value)}
              />
            </Field>
            <Field label="Question section">
              <select
                value={draft.section}
                onChange={(event) => set("section", event.target.value)}
              >
                {["QUANTITATIVE", "LOGICAL", "VERBAL"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Question topic">
              <input
                maxLength={80}
                value={draft.topic}
                onChange={(event) => set("topic", event.target.value)}
              />
            </Field>
            <Field label="Question difficulty">
              <select
                value={draft.difficulty}
                onChange={(event) => set("difficulty", event.target.value)}
              >
                {["Easy", "Medium", "Hard"].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Question minutes">
              <input
                type="number"
                min={1}
                max={60}
                value={draft.minutes}
                onChange={(event) => set("minutes", Number(event.target.value))}
              />
            </Field>
          </div>
          <Field label="Question prompt (Markdown)">
            <textarea
              rows={7}
              maxLength={5000}
              value={draft.prompt}
              onChange={(event) => set("prompt", event.target.value)}
            />
          </Field>
          {draft.options.map((option: string, index: number) => (
            <Field key={index} label={`Answer option ${index + 1}`}>
              <input
                maxLength={300}
                required
                value={option}
                onChange={(event) =>
                  set(
                    "options",
                    draft.options.map((value: string, i: number) =>
                      i === index ? event.target.value : value,
                    ),
                  )
                }
              />
            </Field>
          ))}
          <Field label="Correct answer">
            <select
              value={draft.answer}
              onChange={(event) => set("answer", Number(event.target.value))}
            >
              {[0, 1, 2, 3].map((index) => (
                <option value={index} key={index}>
                  Option {index + 1}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reviewed answer explanation">
            <textarea
              rows={6}
              maxLength={5000}
              value={draft.explanation}
              onChange={(event) => set("explanation", event.target.value)}
            />
          </Field>
          <Field label="Question sort order">
            <input
              type="number"
              min={0}
              max={100000}
              value={draft.sortOrder}
              onChange={(event) => set("sortOrder", Number(event.target.value))}
            />
          </Field>
          <label className="studio-checkbox">
            <input
              type="checkbox"
              checked={draft.reviewed}
              onChange={(event) => set("reviewed", event.target.checked)}
            />
            <span>
              I reviewed the prompt, choices, correct answer, and explanation.
              <small>
                Manual author review, not automated grading of subjective
                ability.
              </small>
            </span>
          </label>
        </fieldset>
      )}
      {validation && (
        <div
          className={
            "studio-validation " + (validation.valid ? "is-valid" : "")
          }
          role="status"
        >
          <strong>
            {validation.valid
              ? "Question passed publication checks"
              : "Question needs changes"}
          </strong>
          <p>{validation.scope}</p>
          <ul>
            {validation.errors?.map((error: string) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      <footer className="studio-editor-footer">
        <SavedStatus dirty={dirty} version={baseline.version} />
        <div className="studio-actions">
          <button
            type="button"
            className="primary"
            disabled={action.busy}
            onClick={async () => {
              const saved = await action.run<AdminRecord>(
                isNew
                  ? "/admin/aptitude/questions"
                  : `/admin/aptitude/questions/${original.id}`,
                isNew ? "POST" : "PUT",
                { ...draft, version: baseline.version },
                "Question draft saved",
              );
              if (saved) acknowledge(saved);
            }}
          >
            <Save size={15} />
            Save question draft
          </button>
          <button
            type="button"
            disabled={isNew || dirty || action.busy}
            onClick={async () => {
              const result = await action.run<AdminRecord>(
                `/admin/aptitude/questions/${original.id}/validate`,
                "POST",
                undefined,
                "",
              );
              if (result) setValidation(result);
            }}
          >
            Validate
          </button>
          {["publish", "archive"].map((operation) => (
            <button
              type="button"
              key={operation}
              disabled={isNew || dirty || action.busy}
              onClick={async () => {
                if (
                  operation === "archive" &&
                  !window.confirm(
                    "Archive this question? Existing attempts remain private and versioned.",
                  )
                )
                  return;
                const saved = await action.run<AdminRecord>(
                  `/admin/aptitude/questions/${original.id}/${operation}`,
                  "POST",
                  { version: baseline.version },
                  operation === "publish"
                    ? "Question published"
                    : "Question archived",
                );
                if (saved) acknowledge(saved);
              }}
            >
              {operation === "publish"
                ? "Publish question"
                : "Archive question"}
            </button>
          ))}
        </div>
      </footer>
    </section>
  );
}

function AnalyticsDesk() {
  const query = useStudioQuery<AdminRecord>("analytics", "/admin/analytics");
  return (
    <>
      <StudioTitle
        title="Product analytics"
        description="Coarse persisted product events, with synthetic demo accounts excluded from learner totals."
      />
      {query.isLoading ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        query.data && (
          <>
            <div className="studio-metric-grid">
              <article>
                <BookOpen size={20} />
                <span>Published learning items</span>
                <strong>{query.data.publishedContent}</strong>
              </article>
              <article>
                <Activity size={20} />
                <span>Learner accounts</span>
                <strong>{query.data.learners}</strong>
              </article>
            </div>
            <section className="studio-panel">
              <h2>Recorded product events</h2>
              {query.data.events?.length ? (
                <div className="studio-analytics-events">
                  {query.data.events.map((event: AdminRecord) => (
                    <div key={event.eventType}>
                      <span>
                        {String(event.eventType).replaceAll("_", " ")}
                      </span>
                      <strong>{event.count}</strong>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty title="No recorded events">
                  Real product interactions will appear here.
                </Empty>
              )}
              <div className="studio-callout">{query.data.privacy}</div>
            </section>
          </>
        )
      )}
    </>
  );
}
function AuditDesk() {
  const query = useStudioQuery<AdminRecord[]>("audit", "/admin/audit");
  const [search, setSearch] = useState("");
  const data = (query.data ?? []).filter((event) =>
    `${event.action} ${event.contentId ?? ""} ${event.details ?? ""}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <>
      <StudioTitle
        title="Audit trail"
        description="The latest 200 privileged changes. Actor IDs provide accountability without exposing account credentials."
      />
      <label className="studio-search">
        <Search size={17} />
        <input
          aria-label="Search audit trail"
          placeholder="Search action or content ID…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {query.isLoading ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <section className="studio-panel studio-audit-table">
          <div className="studio-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Content / target</th>
                  <th>Actor</th>
                  <th>When</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {data.map((event) => (
                  <tr key={event.id}>
                    <td>
                      <Badge>{event.action}</Badge>
                    </td>
                    <td>{event.contentId ?? "—"}</td>
                    <td>
                      <code title={event.actorId}>
                        {String(event.actorId ?? "System").slice(0, 12)}
                      </code>
                    </td>
                    <td>
                      <DateLabel value={event.createdAt} />
                    </td>
                    <td>
                      {typeof event.details === "string"
                        ? event.details
                        : JSON.stringify(event.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.length && (
            <Empty title="No matching audit events">
              Privileged changes are recorded when they occur.
            </Empty>
          )}
        </section>
      )}
    </>
  );
}
