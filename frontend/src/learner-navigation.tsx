import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Bookmark,
  Brain,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Code2,
  CreditCard,
  Download,
  FlaskConical,
  GraduationCap,
  Gift,
  HelpCircle,
  LayoutDashboard,
  Layers3,
  ListChecks,
  LogOut,
  MessageCircle,
  Moon,
  Settings,
  Shield,
  Sun,
  Timer,
  Trophy,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useAction, useSession, useTheme } from "./ui";
import { api } from "./api";

function accountPlan(value: unknown): string {
  if (
    !value ||
    typeof value !== "object" ||
    !("planId" in value) ||
    !("planName" in value)
  )
    return "Plan unavailable";
  const names: Record<string, string> = {
    free: "Free",
    "quavik-plus": "Quavik Plus",
    "quavik-max": "Quavik Max",
  };
  return typeof value.planId === "string" &&
    names[value.planId] === value.planName
    ? names[value.planId]
    : "Plan unavailable";
}

interface NavigationLeaf {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
}
interface NavigationBranch {
  id: string;
  label: string;
  icon: LucideIcon;
  items: NavigationItem[];
}
type NavigationItem = NavigationLeaf | NavigationBranch;
interface NavigationSection {
  id: string;
  label: string;
  items: NavigationItem[];
}

const sections: NavigationSection[] = [
  {
    id: "start",
    label: "START",
    items: [
      {
        id: "dashboard",
        label: "Launchpad",
        path: "/dashboard",
        icon: LayoutDashboard,
      },
      {
        id: "prep-hub",
        label: "Learning paths",
        path: "/prep",
        icon: GraduationCap,
      },
    ],
  },
  {
    id: "practise",
    label: "PRACTISE",
    items: [
      {
        id: "practice",
        label: "Practice ground",
        icon: Code2,
        items: [
          { id: "dsa", label: "DSA", path: "/dsa", icon: Code2 },
          { id: "sql", label: "SQL", path: "/sql", icon: Code2 },
          {
            id: "aptitude",
            label: "Aptitude",
            icon: Brain,
            items: [
              {
                id: "quantitative",
                label: "Quantitative",
                path: "/aptitude/quantitative",
                icon: Brain,
              },
              {
                id: "logical",
                label: "Logical",
                path: "/aptitude/logical",
                icon: Brain,
              },
              {
                id: "verbal",
                label: "Verbal",
                path: "/aptitude/verbal",
                icon: BookOpen,
              },
            ],
          },
          {
            id: "design",
            label: "Low-level design",
            path: "/design",
            icon: Layers3,
          },
        ],
      },
      { id: "labs", label: "Incident bay", path: "/labs", icon: FlaskConical },
      {
        id: "interview",
        label: "Interview Studio",
        path: "/interview",
        icon: Brain,
      },
      {
        id: "daily",
        label: "Daily challenge",
        path: "/daily-challenge",
        icon: CalendarDays,
      },
    ],
  },
  {
    id: "habits",
    label: "BUILD HABITS",
    items: [
      {
        id: "planner",
        label: "Study map",
        path: "/planner",
        icon: CalendarDays,
      },
      { id: "focus", label: "Focus Loft", path: "/focus", icon: Timer },
      { id: "notes", label: "Fieldnotes", path: "/notes", icon: Bookmark },
      { id: "lists", label: "Collections", path: "/lists", icon: ListChecks },
    ],
  },
  {
    id: "connect",
    label: "CONNECT",
    items: [
      {
        id: "community",
        label: "Community",
        path: "/community",
        icon: MessageCircle,
      },
      { id: "events", label: "Events", path: "/events", icon: CalendarDays },
    ],
  },
  {
    id: "rewards",
    label: "REWARDS",
    items: [
      {
        id: "gamification",
        label: "Leaderboard & friends",
        path: "/gamification",
        icon: Trophy,
      },
      { id: "goodies", label: "Goodies", path: "/goodies", icon: Gift },
      {
        id: "milestones",
        label: "Milestones",
        path: "/milestones",
        icon: Trophy,
      },
    ],
  },
  {
    id: "reference",
    label: "REFERENCE",
    items: [
      {
        id: "resources",
        label: "Resources & articles",
        path: "/resources",
        icon: BookOpen,
      },
    ],
  },
];
const admin: NavigationLeaf = {
  id: "content-admin",
  label: "Content admin",
  path: "/admin",
  icon: Shield,
};
function canonicalPath(path: string): string {
  const current = path.replace(/\/+$/, "") || "/";
  if (current === "/practice/dsa") return "/dsa";
  if (current === "/practice/sql") return "/sql";
  if (current === "/prep-hub" || current.startsWith("/prep-hub/"))
    return "/prep" + current.slice("/prep-hub".length);
  if (current === "/blogs") return "/resources";
  if (current === "/potd") return "/daily-challenge";
  if (current === "/aptitude") return "/aptitude/quantitative";
  for (const [prefix, route] of [
    ["dsa-", "/dsa"],
    ["sql-", "/sql"],
    ["lesson-", "/prep"],
    ["design-", "/design"],
  ])
    if (current.startsWith("/content/" + prefix)) return route;
  return current;
}
const pathMatches = (current: string, path: string) =>
  current === path || current.startsWith(path + "/");
function navigationState(pathname: string, available: NavigationSection[]) {
  const leaves: { item: NavigationLeaf; parents: string[] }[] = [];
  const walk = (items: NavigationItem[], parents: string[]) =>
    items.forEach((item) => {
      if ("items" in item) walk(item.items, [...parents, item.id]);
      else leaves.push({ item, parents });
    });
  available.forEach((section) => walk(section.items, [section.id]));
  const raw = pathname.replace(/\/+$/, "") || "/";
  const exact = leaves
    .filter(({ item }) => pathMatches(raw, item.path))
    .sort((a, b) => b.item.path.length - a.item.path.length);
  const current = canonicalPath(pathname);
  const active =
    exact[0] ??
    leaves
      .filter(({ item }) => pathMatches(current, canonicalPath(item.path)))
      .sort((a, b) => b.item.path.length - a.item.path.length)[0];
  const ancestors = new Set(active?.parents ?? []);
  if (!active && raw.startsWith("/content/")) {
    ancestors.add("practise");
    ancestors.add("practice");
  }
  return { activeId: active?.item.id, label: active?.item.label, ancestors };
}
export function learnerRouteTitle(pathname: string): string | undefined {
  const title = navigationState(pathname, sections).label;
  if (title) return title;
  for (const [path, label] of [
    ["/profile", "My profile"],
    ["/settings", "Settings"],
    ["/support", "Help & support"],
    ["/pricing", "Plans & pricing"],
    ["/subscription", "Membership"],
    ["/friends", "Friend invitation"],
    ["/rewards", "Quavik Coins"],
    ["/admin", "Content admin"],
  ])
    if (pathMatches(pathname, path)) return label;
}

/** Disclosure lists use native links/buttons, without claiming tree or menu keyboard roles. */
export function LearnerNavigation({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const { user } = useSession();
  const available = sections.map((section) =>
    section.id === "reference" && user?.role === "ADMIN"
      ? { ...section, items: [...section.items, admin] }
      : section,
  );
  const state = navigationState(pathname, available);
  const prefix = useId().replaceAll(":", "");
  const [open, setOpen] = useState<Record<string, boolean>>(() => ({
    ...Object.fromEntries(sections.map((section) => [section.id, true])),
    practice: true,
    aptitude: false,
    ...Object.fromEntries([...state.ancestors].map((id) => [id, true])),
  }));
  const pendingPanel = useRef<string | null>(null);
  const panelId = (id: string) => `${prefix}-lr-panel-${id}`;
  function focusPanel(id: string) {
    const panel = document.getElementById(panelId(id));
    [
      ...(panel?.querySelectorAll<HTMLElement>(
        "a[href],button:not([disabled])",
      ) ?? []),
    ]
      .find((element) => !element.closest("[hidden],[inert]"))
      ?.focus({ preventScroll: true });
  }
  useEffect(() => {
    const active = navigationState(pathname, available);
    setOpen((previous) => ({
      ...previous,
      ...Object.fromEntries([...active.ancestors].map((id) => [id, true])),
    }));
  }, [pathname, user?.role]);
  useLayoutEffect(() => {
    if (pendingPanel.current) {
      focusPanel(pendingPanel.current);
      pendingPanel.current = null;
    }
  }, [open]);
  function disclosureKey(
    event: KeyboardEvent<HTMLButtonElement>,
    id: string,
    parent?: string,
  ) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (open[id]) focusPanel(id);
      else {
        pendingPanel.current = id;
        setOpen((previous) => ({ ...previous, [id]: true }));
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (open[id]) setOpen((previous) => ({ ...previous, [id]: false }));
      else if (parent)
        document
          .querySelector<HTMLButtonElement>(`[data-nav-button="${parent}"]`)
          ?.focus({ preventScroll: true });
    }
  }
  function itemView(
    item: NavigationItem,
    depth = 0,
    parent?: string,
  ): ReactNode {
    if (!("items" in item))
      return (
        <li
          key={item.id}
          className="lr-nav-leaf"
          data-nav-id={item.id}
          data-depth={depth}
        >
          <Link
            to={item.path}
            aria-label={item.label}
            aria-current={state.activeId === item.id ? "page" : undefined}
            className={`lr-nav-link${state.activeId === item.id ? " active" : ""}`}
            onClick={(event) => {
              if (!event.defaultPrevented) onNavigate?.();
            }}
            onKeyDown={(event) => {
              if (
                event.key === "ArrowLeft" &&
                parent &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey
              ) {
                event.preventDefault();
                setOpen((previous) => ({ ...previous, [parent]: false }));
                document
                  .querySelector<HTMLButtonElement>(
                    `[data-nav-button="${parent}"]`,
                  )
                  ?.focus({ preventScroll: true });
              }
            }}
          >
            {depth === 0 && (
              <span className="lr-nav-icon">
                <item.icon size={16} strokeWidth={1.5} aria-hidden="true" />
              </span>
            )}
            <span className="lr-nav-label">{item.label}</span>
          </Link>
        </li>
      );
    return (
      <li
        key={item.id}
        className={`lr-nav-branch${state.ancestors.has(item.id) ? " is-active-ancestor" : ""}`}
        data-nav-id={item.id}
        data-depth={depth}
      >
        <button
          className="lr-branch-toggle"
          data-nav-button={item.id}
          type="button"
          aria-expanded={Boolean(open[item.id])}
          aria-controls={panelId(item.id)}
          onClick={() =>
            setOpen((previous) => ({
              ...previous,
              [item.id]: !previous[item.id],
            }))
          }
          onKeyDown={(event) => disclosureKey(event, item.id, parent)}
        >
          {depth === 0 && (
            <span className="lr-nav-icon">
              <item.icon size={16} strokeWidth={1.5} aria-hidden="true" />
            </span>
          )}
          <span className="lr-nav-label">{item.label}</span>
          <ChevronDown size={13} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <ul
          className="lr-branch-items"
          id={panelId(item.id)}
          hidden={!open[item.id]}
          inert={!open[item.id] || undefined}
        >
          {item.items.map((child) => itemView(child, depth + 1, item.id))}
        </ul>
      </li>
    );
  }
  return (
    <nav className="lr-navigation" aria-label="Workspace">
      <ul className="lr-nav-sections">
        {available.map((section) => (
          <li
            key={section.id}
            className={`lr-nav-section${state.ancestors.has(section.id) ? " is-active-ancestor" : ""}`}
            data-nav-id={section.id}
          >
            <button
              type="button"
              className="lr-section-toggle"
              data-nav-button={section.id}
              aria-expanded={Boolean(open[section.id])}
              aria-controls={panelId(section.id)}
              onClick={() =>
                setOpen((previous) => ({
                  ...previous,
                  [section.id]: !previous[section.id],
                }))
              }
              onKeyDown={(event) => disclosureKey(event, section.id)}
            >
              <span>{section.label}</span>
              <ChevronDown size={13} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <ul
              className="lr-section-items"
              id={panelId(section.id)}
              hidden={!open[section.id]}
              inert={!open[section.id] || undefined}
            >
              {section.items.map((item) => itemView(item, 0, section.id))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function LearnerAccount({ onNavigate }: { onNavigate?: () => void }) {
  const { user } = useSession();
  const { dark, setDark } = useTheme();
  const plan = useQuery({
    queryKey: ["my-learning-plan", user?.id],
    queryFn: () => api<unknown>("/plans/me"),
    enabled: Boolean(user),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const planName = !user
    ? "Guest"
    : plan.isError
      ? "Plan unavailable"
      : plan.isPending
        ? "Checking plan…"
        : accountPlan(plan.data);
  const location = useLocation();
  const context = `${location.pathname}${location.search}${location.hash}|${user?.id ?? "guest"}`;
  const action = useAction();
  const actionBusy = useRef(action.busy);
  actionBusy.current = action.busy;
  const [surface, setSurface] = useState({
    context,
    open: false,
    account: false,
  });
  const open = surface.context === context && surface.open;
  const accountOpen = open && surface.account;
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const child = useRef<HTMLElement>(null);
  const focusRequest = useRef<
    "panel" | "submenu" | "account" | "trigger" | null
  >(null);
  const previousContext = useRef(context);
  const focusEpoch = useRef(0);
  const id = useId();
  const childId = useId();
  const identityId = useId();
  function closeAll(restore = false) {
    focusEpoch.current += 1;
    focusRequest.current = restore ? "trigger" : null;
    setSurface({ context, open: false, account: false });
  }
  function closeChild() {
    focusRequest.current = "account";
    setSurface({ context, open: true, account: false });
  }
  function openChild() {
    if (accountOpen) {
      focusRequest.current = null;
      child.current
        ?.querySelector<HTMLAnchorElement>("a")
        ?.focus({ preventScroll: true });
      return;
    }
    focusRequest.current = "submenu";
    setSurface({ context, open: true, account: true });
  }
  useLayoutEffect(() => {
    if (previousContext.current !== context) {
      previousContext.current = context;
      focusRequest.current = null;
      return;
    }
    const request = focusRequest.current;
    focusRequest.current = null;
    if (request === "trigger") trigger.current?.focus({ preventScroll: true });
    else if (request === "account" && open)
      accountButton.current?.focus({ preventScroll: true });
    else if (request === "submenu" && accountOpen)
      child.current
        ?.querySelector<HTMLAnchorElement>("a")
        ?.focus({ preventScroll: true });
    else if (request === "panel" && open)
      panel.current
        ?.querySelector<HTMLAnchorElement>("a")
        ?.focus({ preventScroll: true });
  }, [open, accountOpen, context]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !container.current?.contains(event.target)
      )
        closeAll();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, context]);
  const closeAfterNavigation = () => {
    closeAll();
    onNavigate?.();
  };
  const initials =
    user?.displayName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "Q";
  return (
    <div
      className={`lr-account${open ? " is-open" : ""}`}
      ref={container}
      onFocusCapture={() => {
        focusEpoch.current += 1;
      }}
      onBlurCapture={(event) => {
        const element = container.current;
        const epoch = ++focusEpoch.current;
        if (actionBusy.current) return;
        if (event.relatedTarget instanceof Node) {
          if (element && !element.contains(event.relatedTarget)) closeAll();
          return;
        }
        // Native focusout can briefly leave activeElement at body before focusin.
        // Check unknown destinations in a later task, never at that microtask gap.
        window.setTimeout(() => {
          if (
            epoch === focusEpoch.current &&
            !actionBusy.current &&
            element &&
            container.current === element &&
            previousContext.current === context &&
            !element.contains(document.activeElement)
          )
            closeAll();
        }, 0);
      }}
      onKeyDown={(event) => {
        if (!open || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "Escape" || event.key === "ArrowLeft") {
          event.preventDefault();
          event.stopPropagation();
          if (accountOpen) closeChild();
          else closeAll(true);
        }
      }}
    >
      <section
        ref={panel}
        id={id}
        className="lr-account-popover"
        aria-label="Account options"
        hidden={!open}
        inert={!open || undefined}
      >
        <div className="lr-account-links">
          {user ? (
            <>
              <Link
                to="/profile"
                onClick={(event) => {
                  if (!event.defaultPrevented) closeAfterNavigation();
                }}
              >
                <UserRound size={16} strokeWidth={1.5} aria-hidden="true" />
                Profile
              </Link>
              <div className="lr-account-item">
                <button
                  ref={accountButton}
                  type="button"
                  className="lr-account-disclosure"
                  aria-expanded={accountOpen}
                  aria-controls={childId}
                  onClick={() => (accountOpen ? closeChild() : openChild())}
                  onKeyDown={(event) => {
                    if (
                      event.key === "ArrowRight" &&
                      !event.altKey &&
                      !event.ctrlKey &&
                      !event.metaKey
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                      openChild();
                    }
                  }}
                >
                  <Settings size={16} strokeWidth={1.5} aria-hidden="true" />
                  Account
                  <ChevronRight
                    size={13}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </button>
                <section
                  ref={child}
                  id={childId}
                  className="lr-account-submenu"
                  aria-label="Account settings"
                  hidden={!accountOpen}
                  inert={!accountOpen || undefined}
                >
                  <h3 className="lr-account-submenu-heading">Account</h3>
                  {(
                    [
                      ["overview", "Overview", UserRound],
                      ["preferences", "Preferences", Settings],
                      ["learning-data", "Learning data", Download],
                      ["privacy", "Privacy", Shield],
                    ] as const
                  ).map(([hash, label, Icon]) => (
                    <Link
                      key={hash}
                      to={`/settings#${hash}`}
                      onClick={(event) => {
                        if (!event.defaultPrevented) closeAfterNavigation();
                      }}
                    >
                      <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                      {label}
                    </Link>
                  ))}
                  <Link to="/subscription" onClick={closeAfterNavigation}>
                    <Layers3 size={16} strokeWidth={1.5} aria-hidden="true" />
                    Membership &amp; renewal
                  </Link>
                  <Link
                    to="/interview?studio=credits"
                    onClick={closeAfterNavigation}
                  >
                    <CreditCard
                      size={16}
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    AI credits
                  </Link>
                </section>
              </div>
            </>
          ) : (
            <>
              <Link to="/login" onClick={closeAfterNavigation}>
                <UserRound size={16} strokeWidth={1.5} aria-hidden="true" />
                Sign in
              </Link>
              <Link to="/register" onClick={closeAfterNavigation}>
                <GraduationCap size={16} strokeWidth={1.5} aria-hidden="true" />
                Create account
              </Link>
            </>
          )}
          <Link
            to="/support"
            onClick={(event) => {
              if (!event.defaultPrevented) closeAfterNavigation();
            }}
          >
            <HelpCircle size={16} strokeWidth={1.5} aria-hidden="true" />
            Troubleshooting
          </Link>
          <Link
            to="/events"
            onClick={(event) => {
              if (!event.defaultPrevented) closeAfterNavigation();
            }}
          >
            <CalendarDays size={16} strokeWidth={1.5} aria-hidden="true" />
            Updates &amp; events
          </Link>
          <hr />
          <Link
            to="/pricing"
            onClick={(event) => {
              if (!event.defaultPrevented) closeAfterNavigation();
            }}
          >
            <Layers3 size={16} strokeWidth={1.5} aria-hidden="true" />
            Plans &amp; pricing
          </Link>
          <hr />
          <div className="lr-account-theme">
            <span>Theme</span>
            <button
              type="button"
              className="lr-theme-switch"
              role="switch"
              aria-label="Dark theme"
              aria-checked={dark}
              onClick={() => setDark(!dark)}
            >
              <span className="lr-theme-thumb" aria-hidden="true">
                {dark ? (
                  <Moon size={14} strokeWidth={1.5} />
                ) : (
                  <Sun size={14} strokeWidth={1.5} />
                )}
              </span>
            </button>
          </div>
          {user && (
            <>
              <hr />
              <button
                type="button"
                className="lr-account-signout"
                aria-label="Sign out"
                disabled={action.busy}
                onClick={async () => {
                  const result = await action.run(
                    "/auth/logout",
                    "POST",
                    undefined,
                    "Signed out",
                  );
                  if (result) closeAfterNavigation();
                }}
              >
                <LogOut size={16} strokeWidth={1.5} aria-hidden="true" />
                {action.busy ? "Signing out…" : "Sign out"}
              </button>
            </>
          )}
        </div>
        {action.error && (
          <p className="lr-account-error" role="alert">
            {action.error}
          </p>
        )}
      </section>
      <div className="lr-account-row">
        <button
          ref={trigger}
          type="button"
          className="lr-account-trigger"
          aria-label="Account options"
          aria-describedby={identityId}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            if (open) closeAll(true);
            else {
              action.clear();
              focusRequest.current = "panel";
              setSurface({ context, open: true, account: false });
            }
          }}
        >
          <span className="lr-account-avatar" aria-hidden="true">
            {initials}
          </span>
          <span className="lr-account-trigger-copy" id={identityId}>
            <strong>{user?.displayName ?? "Your next chapter"}</strong>
            <small
              className="lr-account-plan"
              title={planName}
              aria-live="polite"
            >
              {planName}
            </small>
          </span>
        </button>
        <Link
          className="lr-account-pack"
          to="/pricing"
          aria-label="View Quavik plans"
          onClick={(event) => {
            if (!event.defaultPrevented) closeAfterNavigation();
          }}
        >
          <FlaskConical size={12} strokeWidth={1.5} aria-hidden="true" />
          <span>Plans</span>
        </Link>
      </div>
    </div>
  );
}
