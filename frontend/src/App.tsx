import { SiteAnnouncements } from "./site-content";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  lazy,
  Suspense,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Code2,
  Database,
  FlaskConical,
  GraduationCap,
  PanelLeft,
  Moon,
  Sun,
  Brain,
  MessageCircle,
  Search,
} from "lucide-react";
import { api, ApiError } from "./api";
import { SearchPalette, GlobalSearch } from "./global-search";
import { HeaderStatus } from "./header-status";
import { BrandMark } from "./brand-mark";
import "./application-header.css";
import { SessionContext, useSession, Loading, Empty, useTheme } from "./ui";
import type { Config, User } from "./types";
import type { MyLearningPlan } from "./plan-types";
import { Landing } from "./landing";
import Dashboard from "./dashboard";
import { RetiredFeature } from "./retired-feature";
import { AptitudeNavigation, isAptitudeSetRoute } from "./aptitude-navigation";
import {
  LearnerAccount,
  LearnerNavigation,
  learnerRouteTitle,
} from "./learner-navigation";

const ListWorkspace = lazy(() =>
  import("./personal-space").then((module) => ({
    default: module.ListWorkspace,
  })),
);
const DsaPracticePage = lazy(() =>
  import("./dsa-practice").then((module) => ({
    default: module.DsaPracticePage,
  })),
);
const SqlPracticePage = lazy(() =>
  import("./dsa-practice").then((module) => ({
    default: module.SqlPracticePage,
  })),
);
const FocusSessions = lazy(() =>
  import("./personal-space").then((module) => ({
    default: module.FocusSessions,
  })),
);
const InterviewStudio = lazy(() =>
  import("./interview").then((module) => ({ default: module.InterviewStudio })),
);
const AptitudeHub = lazy(() =>
  import("./aptitude-workflow").then((module) => ({
    default: module.AptitudeWorkflow,
  })),
);
const Community = lazy(() =>
  import("./explore").then((module) => ({ default: module.Community })),
);
const ResourceLibrary = lazy(() =>
  import("./explore").then((module) => ({ default: module.ResourceLibrary })),
);
const RewardsPage = lazy(() =>
  import("./rewards").then((module) => ({ default: module.RewardsPage })),
);
const GoodiesPage = lazy(() =>
  import("./goodies").then((module) => ({ default: module.GoodiesPage })),
);
const GoodieOrdersPage = lazy(() =>
  import("./goodies").then((module) => ({ default: module.GoodieOrdersPage })),
);
const GamificationPage = lazy(() =>
  import("./gamification").then((module) => ({
    default: module.GamificationPage,
  })),
);
const FriendInvitePage = lazy(() =>
  import("./gamification").then((module) => ({
    default: module.FriendInvitePage,
  })),
);
const Milestones = lazy(() =>
  import("./explore").then((module) => ({ default: module.Milestones })),
);
const SupportHub = lazy(() =>
  import("./explore").then((module) => ({ default: module.SupportHub })),
);
const ModerationDesk = lazy(() =>
  import("./explore").then((module) => ({ default: module.ModerationDesk })),
);

const Catalogue = lazy(() =>
  import("./learning").then((module) => ({ default: module.Catalogue })),
);
const PrepHub = lazy(() =>
  import("./learning").then((module) => ({ default: module.PrepHub })),
);
const PrepTrack = lazy(() =>
  import("./prep-hub").then((module) => ({ default: module.PrepTrackPage })),
);
const ContentPage = lazy(() =>
  import("./learning").then((module) => ({ default: module.ContentPage })),
);
const IncidentRoom = lazy(() =>
  import("./learning").then((module) => ({ default: module.IncidentRoom })),
);
const Planner = lazy(() =>
  import("./workspace").then((module) => ({ default: module.Planner })),
);
const Notes = lazy(() =>
  import("./workspace").then((module) => ({ default: module.Notes })),
);
const Auth = lazy(() =>
  import("./account").then((module) => ({ default: module.Auth })),
);
const SettingsPage = lazy(() =>
  import("./account").then((module) => ({ default: module.SettingsPage })),
);
const ProfilePage = lazy(() =>
  import("./profile").then((module) => ({ default: module.ProfilePage })),
);
const Pricing = lazy(() =>
  import("./account").then((module) => ({ default: module.Pricing })),
);
const BillingReturnPage = lazy(() =>
  import("./billing-return").then((module) => ({
    default: module.BillingReturnPage,
  })),
);
const SubscriptionManagement = lazy(() =>
  import("./subscription-management").then((module) => ({
    default: module.SubscriptionManagement,
  })),
);
const Admin = lazy(() =>
  import("./admin-studio").then((module) => ({ default: module.AdminStudio })),
);
const AdminAccess = lazy(() =>
  import("./admin-access").then((module) => ({ default: module.AdminAccess })),
);
const EventsPage = lazy(() =>
  import("./site-pages").then((module) => ({ default: module.EventsPage })),
);
const DailyChallengePage = lazy(() =>
  import("./site-pages").then((module) => ({
    default: module.DailyChallengePage,
  })),
);
const DevMail = lazy(() =>
  import("./account").then((module) => ({ default: module.DevMail })),
);

function PrepHubAlias() {
  const { pathname, search, hash } = useLocation();
  return (
    <Navigate
      replace
      to={"/prep" + pathname.slice("/prep-hub".length) + search + hash}
    />
  );
}

export default function App() {
  const config = useQuery({
    queryKey: ["config"],
    queryFn: () => api<Config>("/config"),
  });
  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api<User>("/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    retry: false,
  });
  return (
    <SessionContext.Provider
      value={{ user: me.data ?? null, config: config.data }}
    >
      <Shell configError={config.error} />
    </SessionContext.Provider>
  );
}

function Brand({
  sidebar = false,
  compact = false,
}: {
  sidebar?: boolean;
  compact?: boolean;
}) {
  const { config } = useSession();
  return (
    <Link
      className={`brand premium-brand${compact ? " header-wordmark" : ""}`}
      to="/"
      aria-label={(config?.name ?? "Quavik") + " home"}
    >
      <span className="brand-mark quavik-mark" aria-hidden="true">
        <BrandMark className={compact ? "header-brand-symbol" : undefined} />
      </span>
      <span className="brand-copy">
        <strong>{config?.name ?? "Quavik"}</strong>
        <small>
          {sidebar ? "PREP + INCIDENT LABS" : "THINK A LITTLE DEEPER"}
        </small>
      </span>
    </Link>
  );
}

type SidebarMode = "expanded" | "hidden";
const sidebarPreference = "quavik-sidebar";
function initialSidebarMode(): SidebarMode {
  try {
    const saved =
      localStorage.getItem(sidebarPreference) ??
      localStorage.getItem("logicrally-sidebar"); // Preserve the previous brand's preference.
    return saved === "hidden" ? "hidden" : "expanded";
  } catch {
    return "expanded";
  }
}

export function Shell({ configError }: { configError: unknown }) {
  const { user, config } = useSession();
  const plan = useQuery({
    queryKey: ["my-learning-plan", user?.id],
    queryFn: () => api<MyLearningPlan>("/plans/me"),
    enabled: Boolean(user),
    staleTime: 30_000,
    retry: false,
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const loc = useLocation();
  const [menu, setMenu] = useState(false);
  const [sidebarMode, setSidebarMode] =
    useState<SidebarMode>(initialSidebarMode);
  const [desktopNavigation, setDesktopNavigation] = useState(
    () => window.matchMedia("(min-width: 1024px)").matches,
  );
  const navigationHidden = desktopNavigation ? sidebarMode === "hidden" : !menu;
  const { dark, setDark } = useTheme();
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const toolbarToggle = useRef<HTMLButtonElement>(null);
  const pendingDesktopFocus = useRef<"show" | "hide" | null>(null);
  const mobileDrawerWasOpen = useRef(false);
  const isPublicPage =
    loc.pathname === "/" ||
    [
      "/login",
      "/register",
      "/forgot-password",
      "/reset-password",
      "/verify",
    ].includes(loc.pathname) ||
    loc.pathname.startsWith("/share/") ||
    loc.pathname.startsWith("/profile/");
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        menu ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        !searchOpen &&
        target?.closest(
          '.monaco-editor, textarea, [contenteditable="true"], input[type="password"]',
        )
      )
        return;
      event.preventDefault();
      setSearchOpen((value) => !value);
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [menu, searchOpen]);
  const routeTitles: Record<string, string> = {
    "/search": "Search",
    "/aptitude": "Aptitude and reasoning",
    "/ide": "Retired workspace",
    "/blogs": "Resources and articles",
    "/admin/moderation": "Moderation and support",
    "/pricing": "Plans & pricing",
    "/billing/return": "Payment status",
    "/dev/mail": "Development inbox",
  };
  const currentView =
    (loc.pathname.startsWith("/profile/")
      ? "Profile"
      : routeTitles[loc.pathname]) ??
    learnerRouteTitle(loc.pathname) ??
    (loc.pathname === "/admin"
      ? "Content admin"
      : loc.pathname === "/settings"
        ? "Settings"
        : "Learning");
  useEffect(() => {
    if (config)
      document.title = isPublicPage
        ? config.name + " — " + config.tagline
        : currentView + " | " + config.name;
  }, [config, currentView, isPublicPage]);

  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  useEffect(() => {
    try {
      localStorage.setItem(sidebarPreference, sidebarMode);
    } catch {
      // Navigation still works when this browser blocks local preferences.
    }
  }, [sidebarMode]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const onResize = () => {
      setDesktopNavigation(desktop.matches);
      if (desktop.matches) setMenu(false);
    };
    desktop.addEventListener("change", onResize);
    return () => desktop.removeEventListener("change", onResize);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () =>
      Array.from(
        drawer.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex="0"]',
        ) ?? [],
      ).filter(
        (element) =>
          element.getClientRects().length > 0 &&
          !element.closest("[hidden],[inert],[aria-hidden=true]"),
      );
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenu(false);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !drawer.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !drawer.current?.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [menu]);
  useLayoutEffect(() => {
    if (!desktopNavigation || isPublicPage) {
      pendingDesktopFocus.current = null;
      return;
    }
    const expected = navigationHidden ? "show" : "hide";
    if (pendingDesktopFocus.current !== expected) return;
    // Focus only after React has committed the target control and removed its
    // hidden/inert boundary. A frame requested inside the click can race that commit.
    pendingDesktopFocus.current = null;
    (navigationHidden ? toolbarToggle.current : closeButton.current)?.focus({
      preventScroll: true,
    });
  }, [desktopNavigation, navigationHidden, isPublicPage]);
  useLayoutEffect(() => {
    const mobileOpen = menu && !desktopNavigation && !isPublicPage;
    if (mobileOpen) closeButton.current?.focus({ preventScroll: true });
    else if (mobileDrawerWasOpen.current && !isPublicPage) {
      const target = desktopNavigation
        ? navigationHidden
          ? toolbarToggle.current
          : closeButton.current
        : menuButton.current;
      target?.focus({ preventScroll: true });
    }
    mobileDrawerWasOpen.current = mobileOpen;
  }, [menu, desktopNavigation, navigationHidden, isPublicPage]);

  const themeLabel = dark ? "Switch to light theme" : "Switch to dark theme";
  const closeDesktopNavigation = () => {
    pendingDesktopFocus.current = "show";
    setSidebarMode("hidden");
  };
  if (loc.pathname === "/admin/login")
    return (
      <Suspense fallback={<Loading />}>
        <AdminAccess />
      </Suspense>
    );
  if (loc.pathname === "/admin" || loc.pathname.startsWith("/admin/"))
    return (
      <Suspense fallback={<Loading />}>
        <Admin />
      </Suspense>
    );
  return (
    <div
      className={
        "application-shell sidebar-" +
        sidebarMode +
        (isPublicPage ? " public-shell" : " workspace-shell lr-shell")
      }
    >
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      {isPublicPage ? (
        <header className="public-header premium-header">
          <div className="public-header-inner">
            <Brand />
            <nav className="header-nav" aria-label="Main">
              <Link to="/dashboard">Dashboard</Link>
              <details className="explore-menu">
                <summary>
                  Explore <ChevronRight size={12} />
                </summary>
                <div className="explore-menu-panel">
                  <Link to="/prep">
                    <GraduationCap size={17} /> Prep Hub
                  </Link>
                  <Link to="/dsa">
                    <Code2 size={17} /> DSA practice
                  </Link>
                  <Link to="/sql">
                    <Database size={17} /> SQL practice
                  </Link>
                  <Link to="/aptitude">
                    <Brain size={17} /> Aptitude & reasoning
                  </Link>
                  <Link to="/labs">
                    <FlaskConical size={17} /> Incident Labs
                  </Link>
                  <Link to="/interview">
                    <Brain size={17} /> Interview studio
                  </Link>
                  <Link to="/resources">
                    <BookOpen size={17} /> Resources & articles
                  </Link>
                  <Link to="/community">
                    <MessageCircle size={17} /> Community
                  </Link>
                </div>
              </details>
              <Link to="/pricing">Pricing</Link>
            </nav>
            <div className="header-actions">
              <button
                type="button"
                className="icon-button public-search"
                aria-label="Search all learning"
                title="Search Quavik (Ctrl / ⌘ K)"
                onClick={() => setSearchOpen(true)}
              >
                <Search size={18} />
              </button>
              <button
                className="icon-button header-theme"
                title={themeLabel}
                aria-label={themeLabel}
                onClick={() => setDark(!dark)}
              >
                {dark ? <Sun size={19} /> : <Moon size={19} />}
              </button>
              {!user && (
                <Link className="header-signin" to="/login">
                  Sign in
                </Link>
              )}
              <Link
                className="button primary header-start"
                to={user ? "/dashboard" : "/register"}
              >
                {user ? "My workspace" : "Start learning"}
                <ArrowUpRight size={15} />
              </Link>
            </div>
          </div>
        </header>
      ) : (
        <>
          {menu && (
            <div
              className="scrim premium-scrim"
              onClick={() => setMenu(false)}
              aria-hidden="true"
            />
          )}
          <aside
            ref={drawer}
            id="workspace-navigation"
            className={
              "sidebar sidebar-premium lr-sidebar " + (menu ? "open" : "")
            }
            role={menu ? "dialog" : undefined}
            aria-modal={menu ? true : undefined}
            aria-label="Workspace navigation"
            inert={navigationHidden ? true : undefined}
            aria-hidden={navigationHidden ? true : undefined}
          >
            <div className="sidebar-brand-row">
              <Brand sidebar />
              <button
                ref={closeButton}
                type="button"
                className="icon-button sidebar-toggle"
                aria-label={
                  desktopNavigation ? "Hide navigation" : "Close navigation"
                }
                title={
                  desktopNavigation ? "Hide navigation" : "Close navigation"
                }
                aria-controls="workspace-navigation"
                aria-expanded={!navigationHidden}
                onClick={() =>
                  desktopNavigation ? closeDesktopNavigation() : setMenu(false)
                }
              >
                <PanelLeft size={18} />
              </button>
            </div>
            {isAptitudeSetRoute(loc.pathname) ? (
              <AptitudeNavigation onNavigate={() => setMenu(false)} />
            ) : (
              <LearnerNavigation onNavigate={() => setMenu(false)} />
            )}
            <div className="lr-sidebar-bottom">
              <LearnerAccount onNavigate={() => setMenu(false)} />
            </div>
          </aside>
          <header
            className="workspace-top workspace-top-premium lr-workspace-header"
            inert={menu ? true : undefined}
          >
            <div className="lr-header-leading">
              {navigationHidden || !desktopNavigation ? (
                <div
                  className="workspace-header-brand lr-header-wordmark"
                  hidden={menu}
                >
                  <Brand compact />
                  <button
                    ref={desktopNavigation ? toolbarToggle : menuButton}
                    type="button"
                    className="icon-button sidebar-toggle"
                    aria-label={
                      desktopNavigation ? "Show navigation" : "Open navigation"
                    }
                    title={
                      desktopNavigation ? "Show navigation" : "Open navigation"
                    }
                    aria-controls="workspace-navigation"
                    aria-expanded={desktopNavigation ? false : menu}
                    onClick={() => {
                      if (desktopNavigation) {
                        pendingDesktopFocus.current = "hide";
                        setSidebarMode("expanded");
                      } else setMenu(true);
                    }}
                  >
                    <PanelLeft size={18} />
                  </button>
                </div>
              ) : (
                <span className="lr-header-location qh-screen-reader">
                  {currentView}
                </span>
              )}
            </div>
            <div className="workspace-top-actions lr-header-actions">
              <button
                type="button"
                className="icon-button lr-header-search"
                aria-label="Search all learning"
                title="Search Quavik (Ctrl / ⌘ K)"
                onClick={() => setSearchOpen(true)}
              >
                <Search size={18} />
              </button>
              <button
                type="button"
                className="icon-button lr-header-theme"
                aria-label={themeLabel}
                title={themeLabel}
                onClick={() => setDark(!dark)}
              >
                {dark ? <Sun size={18} /> : <Moon size={18} />}
              </button>
              {user ? (
                <HeaderStatus planId={plan.data?.planId} />
              ) : (
                <Link
                  className="lr-pack-link qh-visitor-plan"
                  to="/pricing"
                  aria-label="Plans and pricing"
                >
                  <FlaskConical size={15} />
                  <span>Plans</span>
                  <ArrowUpRight size={14} />
                </Link>
              )}
            </div>
          </header>
        </>
      )}
      <main
        id="main-content"
        className={
          isPublicPage ? "public-main premium-public-main" : "app-main lr-main"
        }
        inert={menu ? true : undefined}
      >
        <SiteAnnouncements />
        {Boolean(configError) && (
          <div className="global-alert" role="alert">
            Your workspace is temporarily unavailable. Please refresh or try
            again shortly.
          </div>
        )}
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/events" element={<EventsPage />} />
            <Route path="/events/:id" element={<EventsPage />} />
            <Route path="/daily-challenge" element={<DailyChallengePage />} />
            <Route path="/potd" element={<DailyChallengePage />} />
            <Route path="/prep" element={<PrepHub />} />
            <Route path="/prep/:sectionId" element={<PrepTrack />} />
            <Route path="/prep-hub" element={<PrepHubAlias />} />
            <Route path="/prep-hub/:sectionId" element={<PrepHubAlias />} />
            <Route path="/dsa" element={<DsaPracticePage />} />
            <Route path="/practice/dsa" element={<DsaPracticePage />} />
            <Route path="/dsa/folders/:slug" element={<DsaPracticePage />} />
            <Route path="/dsa/companies/:slug" element={<DsaPracticePage />} />
            <Route path="/sql" element={<SqlPracticePage />} />
            <Route path="/practice/sql" element={<SqlPracticePage />} />
            <Route path="/sql/folders/:slug" element={<SqlPracticePage />} />
            <Route path="/sql/companies/:slug" element={<SqlPracticePage />} />
            <Route path="/java" element={<Navigate to="/dsa" replace />} />
            <Route path="/design" element={<Catalogue kind="DESIGN" />} />
            <Route path="/labs" element={<Catalogue kind="INCIDENT" />} />
            <Route path="/content/:id" element={<ContentPage />} />
            <Route path="/labs/:id" element={<IncidentRoom />} />
            <Route path="/planner" element={<Planner />} />
            <Route
              path="/revision"
              element={<RetiredFeature title="Revision" />}
            />
            <Route path="/notes" element={<Notes />} />
            <Route
              path="/portfolio"
              element={<RetiredFeature title="Portfolio" />}
            />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/profile/:handle" element={<ProfilePage />} />
            <Route
              path="/share/:token"
              element={<RetiredFeature title="Shared portfolios" />}
            />
            <Route path="/pricing" element={<Pricing />} />
            <Route path="/billing/return" element={<BillingReturnPage />} />
            <Route path="/subscription" element={<SubscriptionManagement />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/admin/moderation" element={<ModerationDesk />} />
            <Route path="/aptitude" element={<AptitudeHub />} />
            <Route path="/aptitude/:section" element={<AptitudeHub />} />
            <Route
              path="/aptitude/:section/sets/:setId"
              element={<AptitudeHub />}
            />
            <Route path="/lists" element={<ListWorkspace />} />
            <Route
              path="/code-workspace"
              element={<RetiredFeature title="Code Workspace" />}
            />
            <Route
              path="/ide"
              element={<RetiredFeature title="Standalone IDE" />}
            />
            <Route
              path="/bug-tracker"
              element={<RetiredFeature title="Bug tracker" />}
            />
            <Route path="/focus" element={<FocusSessions />} />
            <Route path="/interview" element={<InterviewStudio />} />
            <Route path="/community" element={<Community />} />
            <Route path="/community/:id" element={<Community />} />
            <Route path="/resources" element={<ResourceLibrary />} />
            <Route path="/blogs" element={<ResourceLibrary />} />
            <Route path="/search" element={<GlobalSearch />} />
            <Route path="/rewards" element={<RewardsPage />} />
            <Route path="/goodies" element={<GoodiesPage />} />
            <Route path="/goodies/orders" element={<GoodieOrdersPage />} />
            <Route path="/store" element={<Navigate to="/goodies" replace />} />
            <Route path="/gamification" element={<GamificationPage />} />
            <Route
              path="/leaderboard"
              element={<Navigate to="/gamification" replace />}
            />
            <Route
              path="/friends"
              element={<Navigate to="/gamification?tab=friends" replace />}
            />
            <Route
              path="/friends/invite/:token"
              element={<FriendInvitePage />}
            />
            <Route
              path="/challenges"
              element={<Navigate to="/gamification?tab=challenges" replace />}
            />
            <Route path="/milestones" element={<Milestones />} />
            <Route path="/support" element={<SupportHub />} />
            <Route path="/dev/mail" element={<DevMail />} />
            {[
              "login",
              "register",
              "verify",
              "forgot-password",
              "reset-password",
            ].map((mode) => (
              <Route
                key={mode}
                path={"/" + mode}
                element={<Auth mode={mode} />}
              />
            ))}
            <Route
              path="*"
              element={
                <Empty title="This page took a different path.">
                  <Link to="/dashboard">Return to your workspace</Link>
                </Empty>
              }
            />
          </Routes>
        </Suspense>
      </main>
      <SearchPalette
        key={user?.id ?? "visitor"}
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
      />
    </div>
  );
}
