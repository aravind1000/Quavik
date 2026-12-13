import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Code2,
  Database,
  FileText,
  FlaskConical,
  Folder,
  Lock,
  MessageSquare,
  Search,
  X,
} from "lucide-react";
import { api } from "./api";
import { ErrorState, PageTitle, useSession } from "./ui";
import "./global-search.css";

export type SearchKind =
  | "ALL"
  | "DSA"
  | "SQL"
  | "INCIDENT"
  | "LESSON"
  | "DESIGN"
  | "APTITUDE"
  | "COLLECTION"
  | "NOTE"
  | "LIST"
  | "CODE"
  | "BUG"
  | "INTERVIEW"
  | "PLANNER";
export type SearchHit = {
  id: string;
  type: SearchKind;
  title: string;
  summary: string;
  href: string;
  scope: "PUBLIC" | "PRIVATE";
  source: string;
  subject: "DSA" | "SQL" | null;
  version: number | null;
  locked: boolean;
  external: boolean;
  externalPremium?: boolean;
};
export type SearchResponse = {
  query: string;
  normalizedQuery: string;
  type: SearchKind;
  page: number;
  size: number;
  total: number;
  hasNext: boolean;
  authenticated: boolean;
  items: SearchHit[];
  facets: { type: SearchKind; total: number }[];
  suggestions: { label: string; query: string; type: SearchKind }[];
  quickLinks: { title: string; href: string; type: SearchKind }[];
};
export const searchKinds: { id: SearchKind; label: string }[] = [
  { id: "ALL", label: "Everything" },
  { id: "DSA", label: "DSA" },
  { id: "SQL", label: "SQL" },
  { id: "COLLECTION", label: "Collections" },
  { id: "INCIDENT", label: "Incident labs" },
  { id: "DESIGN", label: "Design" },
  { id: "APTITUDE", label: "Aptitude" },
  { id: "NOTE", label: "My notes" },
  { id: "LIST", label: "My lists" },
  { id: "INTERVIEW", label: "My interviews" },
  { id: "PLANNER", label: "My planner" },
];
const privateKinds = new Set<SearchKind>([
  "NOTE",
  "LIST",
  "CODE",
  "BUG",
  "INTERVIEW",
  "PLANNER",
]);
const quickLinks = [
  {
    title: "DSA practice",
    href: "/dsa",
    description: "Problems, patterns and curated collections",
    icon: Code2,
  },
  {
    title: "SQL practice",
    href: "/sql",
    description: "Queries, joins and window functions",
    icon: Database,
  },
  {
    title: "Learning paths",
    href: "/prep",
    description: "Choose a learning track",
    icon: BookOpen,
  },
  {
    title: "Incident labs",
    href: "/labs",
    description: "Investigate a backend failure",
    icon: FlaskConical,
  },
  {
    title: "Study map",
    href: "/planner",
    description: "Pick up your next study task",
    icon: Folder,
  },
  {
    title: "Interview Studio",
    href: "/interview",
    description: "Spoken practice with a saved workspace and evidence review",
    icon: MessageSquare,
  },
];
const clean = (value: string) =>
  Array.from(
    value
      .replace(/\p{Cc}/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, 100)
    .join("");
export function searchHref(query: string, type: SearchKind = "ALL", page = 0) {
  const params = new URLSearchParams();
  if (clean(query)) params.set("q", clean(query));
  if (type !== "ALL") params.set("type", type);
  if (page > 0) params.set("page", String(page));
  return "/search" + (params.size ? "?" + params.toString() : "");
}
export function currentSearchHit(hit: SearchHit): boolean {
  if (hit.type === "CODE" || hit.type === "BUG") return false;
  const path = hit.href.split(/[?#]/, 1)[0];
  if (
    ["/portfolio", "/revision", "/bug-tracker", "/code-workspace", "/ide"].some(
      (retired) => path === retired || path.startsWith(retired + "/"),
    )
  )
    return false;
  return !(
    path === "/interview" &&
    new URLSearchParams((hit.href.split("?")[1] ?? "").split("#")[0]).get(
      "legacy",
    ) === "1"
  );
}
function useDebounced(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), 240);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
export function useLearningSearch(
  query: string,
  type: SearchKind,
  page = 0,
  size = 20,
  enabled = true,
) {
  const { user } = useSession();
  return useQuery({
    queryKey: [
      "global-search",
      "current-features",
      user?.id ?? "visitor",
      query,
      type,
      page,
      size,
    ],
    queryFn: async () => {
      const response = await api<SearchResponse>(
        `/search?q=${encodeURIComponent(query)}&type=${type}&page=${page}&size=${size}`,
      );
      return { ...response, items: response.items.filter(currentSearchHit) };
    },
    enabled:
      enabled &&
      query.length >= 2 &&
      (Boolean(user) || !privateKinds.has(type)),
    staleTime: 10000,
    gcTime: 60000,
    retry: false,
  });
}
function Match({ text, query }: { text: string; query: string }) {
  const needle =
    clean(query)
      .split(" ")
      .find((word) => word.length >= 2) ?? "";
  const index = needle
    ? text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase())
    : -1;
  return index < 0 ? (
    text
  ) : (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  );
}
function TypeIcon({ type }: { type: SearchKind }) {
  const Icon =
    type === "DSA" || type === "CODE"
      ? Code2
      : type === "SQL"
        ? Database
        : type === "INCIDENT"
          ? FlaskConical
          : type === "COLLECTION" || type === "LIST"
            ? Folder
            : type === "INTERVIEW"
              ? MessageSquare
              : FileText;
  return <Icon size={17} strokeWidth={1.5} aria-hidden="true" />;
}
function HitCopy({ hit, query }: { hit: SearchHit; query: string }) {
  const sourceLabel =
    hit.scope === "PRIVATE"
      ? "Only you"
      : hit.external
        ? "LeetCode"
        : hit.type === "COLLECTION"
          ? "Curated collection"
          : hit.type === "DSA" || hit.type === "SQL"
            ? "Original exercise"
            : hit.type === "APTITUDE"
              ? "Practice resource"
              : "Quavik";
  return (
    <>
      <span className="qs-result-icon">
        <TypeIcon type={hit.type} />
      </span>
      <span className="qs-result-copy">
        <strong>
          <Match text={hit.title} query={query} />
        </strong>
        {hit.summary && (
          <span className="qs-result-summary">{hit.summary}</span>
        )}
        <small>
          {searchKinds.find((kind) => kind.id === hit.type)?.label ?? hit.type}
          {hit.subject && hit.type === "COLLECTION"
            ? ` · ${hit.subject}`
            : ""}{" "}
          · {sourceLabel}
          {hit.locked ? " · Paid access" : ""}
          {hit.external ? " · External link" : ""}
          {hit.externalPremium
            ? " · LeetCode Premium · separate third-party access"
            : ""}
        </small>
      </span>
      {hit.locked ? (
        <Lock size={14} aria-label="Paid content" />
      ) : hit.external ? (
        <ArrowUpRight size={15} aria-hidden="true" />
      ) : (
        <ArrowRight size={15} aria-hidden="true" />
      )}
    </>
  );
}
function HitLink({
  hit,
  children,
  ...props
}: {
  hit: SearchHit;
  children: ReactNode;
  className: string;
  id?: string;
  role?: "option";
  tabIndex?: number;
  "aria-selected"?: boolean;
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  onMouseMove?: () => void;
}) {
  if (hit.external)
    return (
      <a href={hit.href} target="_blank" rel="noopener noreferrer" {...props}>
        {children}
      </a>
    );
  return (
    <Link to={hit.href} {...props}>
      {children}
    </Link>
  );
}
function SearchEmpty({
  query,
  suggestions,
  onChoose,
}: {
  query: string;
  suggestions: SearchResponse["suggestions"];
  onChoose: (query: string, type: SearchKind) => void;
}) {
  return (
    <div className="qs-empty">
      <Search size={24} strokeWidth={1.5} />
      <h3>No matches for “{query}”</h3>
      <p>Try a topic, a shorter title, or a phrase from your notes.</p>
      {suggestions.length > 0 && (
        <div className="qs-suggestions">
          {suggestions.map((item) => (
            <button
              type="button"
              key={`${item.type}:${item.query}`}
              onClick={() => onChoose(item.query, item.type)}
            >
              {item.label}
              <ArrowRight size={12} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function SearchPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user } = useSession();
  const [draft, setDraft] = useState(""),
    [active, setActive] = useState(0);
  const query = clean(draft),
    settled = useDebounced(query);
  const search = useLearningSearch(settled, "ALL", 0, 8, open);
  const ready = query === settled;
  const items = ready ? (search.data?.items ?? []) : [];
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  const titleId = useId(),
    listId = useId();
  const selected = Math.min(active, Math.max(0, items.length - 1));
  useEffect(() => {
    if (!open || !dialog.current) return;
    const element = dialog.current;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    input.current?.focus();
    return () => {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
      document.body.style.overflow = overflow;
      const usable = (target: Element | null): target is HTMLElement =>
        target instanceof HTMLElement &&
        target.isConnected &&
        target !== document.body &&
        !target.closest('[inert], [hidden], [aria-hidden="true"]') &&
        !target.matches(":disabled");
      const fallback = Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          'header button[aria-label="Search all learning"]',
        ),
      ).find(usable);
      const restore = usable(previous) ? previous : fallback;
      restore?.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    setActive(0);
  }, [settled]);
  useEffect(() => {
    if (open && items.length)
      document
        .getElementById(`${listId}-${selected}`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [open, listId, selected, items.length]);
  useEffect(() => {
    if (!open) return;
    const reset = () => {
      setDraft("");
      setActive(0);
    };
    window.addEventListener("quavik:account-changed", reset);
    return () => window.removeEventListener("quavik:account-changed", reset);
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={dialog}
      className="qs-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        close.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close.current();
      }}
    >
      <div className="qs-palette">
        <header>
          <div>
            <h2 id={titleId}>Search Quavik</h2>
            <p>Find learning content and your private work.</p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close search"
            onClick={() => close.current()}
          >
            <X size={18} />
          </button>
        </header>
        <div className="qs-palette-input">
          <Search size={19} strokeWidth={1.5} />
          <input
            ref={input}
            role="combobox"
            aria-label="Search Quavik"
            aria-autocomplete="list"
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-activedescendant={
              items.length ? `${listId}-${selected}` : undefined
            }
            value={draft}
            maxLength={100}
            placeholder="Problems, SQL, notes, interviews…"
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && items.length) {
                event.preventDefault();
                setActive((selected + 1) % items.length);
              }
              if (event.key === "ArrowUp" && items.length) {
                event.preventDefault();
                setActive((selected + items.length - 1) % items.length);
              }
              if (event.key === "Enter" && query.length >= 2) {
                event.preventDefault();
                const target = items.length
                  ? document.getElementById(`${listId}-${selected}`)
                  : document.getElementById(`${listId}-all`);
                target?.click();
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="qs-palette-body">
          {query.length < 2 ? (
            <>
              <div className="qs-section-label">
                {query
                  ? "Keep typing · at least two characters"
                  : "Go directly to"}
              </div>
              <div className="qs-quick-grid">
                {quickLinks.map(({ title, href, description, icon: Icon }) => (
                  <Link
                    key={href}
                    to={href}
                    onClick={(event) => {
                      if (!event.defaultPrevented) close.current();
                    }}
                  >
                    <Icon size={17} strokeWidth={1.5} />
                    <span>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </span>
                    <ArrowRight size={14} />
                  </Link>
                ))}
              </div>
              <p className="qs-private-note">
                <Lock size={12} />
                {user
                  ? "Your private results are visible only to you."
                  : "Sign in to include your notes, saved code and interviews."}
              </p>
            </>
          ) : (
            <>
              {(!ready || search.isFetching) && (
                <p className="qs-status" role="status">
                  Searching…
                </p>
              )}
              {ready && search.isError && (
                <div className="qs-search-error" role="alert">
                  <strong>Search could not be loaded.</strong>
                  <p>
                    {search.error instanceof Error
                      ? search.error.message
                      : "Reconnect and try again."}
                  </p>
                  <button type="button" onClick={() => void search.refetch()}>
                    Retry search
                  </button>
                </div>
              )}
              <div
                id={listId}
                role="listbox"
                aria-label="Search suggestions"
                className="qs-palette-results"
              >
                {items.map((hit, index) => (
                  <HitLink
                    hit={hit}
                    key={`${hit.source}:${hit.type}:${hit.id}`}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === selected}
                    tabIndex={-1}
                    className={`qs-result${index === selected ? " is-active" : ""}`}
                    onMouseMove={() => setActive(index)}
                    onClick={(event) => {
                      if (!event.defaultPrevented) close.current();
                    }}
                  >
                    <HitCopy hit={hit} query={query} />
                  </HitLink>
                ))}
              </div>
              {ready &&
                search.isSuccess &&
                !search.isFetching &&
                items.length === 0 && (
                  <SearchEmpty
                    query={query}
                    suggestions={search.data.suggestions}
                    onChoose={(next) => setDraft(next)}
                  />
                )}
            </>
          )}
        </div>
        <footer>
          <span>↑ ↓ to move · Enter to open</span>
          <Link
            id={`${listId}-all`}
            to={searchHref(query)}
            onClick={(event) => {
              if (!event.defaultPrevented) close.current();
            }}
          >
            View all results
            <ArrowRight size={13} />
          </Link>
        </footer>
      </div>
    </dialog>
  );
}

export function GlobalSearch() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const query = clean(params.get("q") ?? "");
  const requested = params.get("type") as SearchKind;
  const type = searchKinds.some((kind) => kind.id === requested)
    ? requested
    : "ALL";
  const pageText = params.get("page") ?? "0";
  const page = /^\d{1,5}$/.test(pageText)
    ? Math.min(1000, Number(pageText))
    : 0;
  const [draft, setDraft] = useState(query);
  const settled = useDebounced(clean(draft));
  const results = useLearningSearch(query, type, page);
  useEffect(() => setDraft(query), [query]);
  function choose(
    next: string,
    kind: SearchKind = type,
    nextPage = 0,
    replace = false,
  ) {
    const href = searchHref(next, kind, nextPage);
    setParams(href.includes("?") ? href.slice(href.indexOf("?") + 1) : {}, {
      replace,
    });
  }
  useEffect(() => {
    if (settled !== query) choose(settled, type, 0, true);
  }, [settled]);
  return (
    <div className="qs-page">
      <PageTitle
        eyebrow="ONE SEARCH, YOUR WHOLE WORKSPACE"
        title="Find your next step."
        description="Search problems, collections and learning resources, alongside your own saved work."
      />
      <form
        className="qs-search-form"
        onSubmit={(event) => {
          event.preventDefault();
          choose(draft);
        }}
      >
        <label className="qs-main-input">
          <Search size={19} strokeWidth={1.5} />
          <input
            aria-label="Search all learning"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={100}
            autoComplete="off"
            placeholder="Try binary search, SQL joins, or a note you saved…"
          />
          {draft && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setDraft("");
                choose("");
              }}
            >
              <X size={15} />
            </button>
          )}
        </label>
        <button className="primary" type="submit">
          Search
          <ArrowRight size={14} />
        </button>
      </form>
      <div
        className="qs-type-filters"
        role="group"
        aria-label="Search categories"
      >
        {searchKinds
          .filter((kind) => user || !privateKinds.has(kind.id))
          .map((kind) => (
            <button
              type="button"
              key={kind.id}
              aria-pressed={type === kind.id}
              onClick={() => choose(query, kind.id)}
            >
              {kind.label}
              {query.length >= 2 && kind.id !== "ALL" && (
                <small>
                  {results.data?.facets.find((facet) => facet.type === kind.id)
                    ?.total ?? "—"}
                </small>
              )}
            </button>
          ))}
      </div>
      {query.length < 2 ? (
        <section className="qs-start">
          <h2>
            {query ? "Use at least two characters" : "A useful place to start"}
          </h2>
          <p>
            Search a topic, a problem title, or a phrase from your own notes.
          </p>
          <div className="qs-quick-grid">
            {quickLinks.map(({ title, href, description, icon: Icon }) => (
              <Link key={href} to={href}>
                <Icon size={20} strokeWidth={1.5} />
                <span>
                  <strong>{title}</strong>
                  <small>{description}</small>
                </span>
                <ArrowRight size={15} />
              </Link>
            ))}
          </div>
          {!user && (
            <p>
              <Link to="/login">Sign in</Link> to include your private
              workspace.
            </p>
          )}
        </section>
      ) : !user && privateKinds.has(type) ? (
        <div className="qs-empty">
          <Lock size={22} />
          <h2>Your workspace stays private.</h2>
          <Link className="button" to="/login">
            Sign in to search saved work
          </Link>
        </div>
      ) : results.isError ? (
        <ErrorState error={results.error} retry={results.refetch} />
      ) : (
        <>
          <div className="qs-results-heading">
            <h2>
              {results.isPending
                ? "Searching…"
                : `${results.data?.total ?? 0} result${results.data?.total === 1 ? "" : "s"}`}
            </h2>
            <span>
              {results.isFetching
                ? "Updating results…"
                : user
                  ? "Public learning + only your private work"
                  : "Published learning content"}
            </span>
          </div>
          {results.isPending ? (
            <div className="qs-loading" role="status">
              Finding matching content…
            </div>
          ) : results.data?.items.length ? (
            <>
              <div className="qs-results">
                {results.data.items.map((hit) => (
                  <HitLink
                    hit={hit}
                    key={`${hit.source}:${hit.type}:${hit.id}`}
                    className="qs-result"
                  >
                    <HitCopy hit={hit} query={query} />
                  </HitLink>
                ))}
              </div>
              <nav className="qs-pagination" aria-label="Search result pages">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => choose(query, type, page - 1)}
                >
                  Previous
                </button>
                <span>Page {page + 1}</span>
                <button
                  type="button"
                  disabled={!results.data.hasNext}
                  onClick={() => choose(query, type, page + 1)}
                >
                  Next
                  <ArrowRight size={13} />
                </button>
              </nav>
            </>
          ) : (
            <SearchEmpty
              query={query}
              suggestions={results.data?.suggestions ?? []}
              onChoose={(next, kind) => {
                setDraft(next);
                choose(next, kind);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
