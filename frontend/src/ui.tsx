import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
  type SetStateAction,
  type Dispatch,
  useId,
  Children,
  isValidElement,
  cloneElement,
  type ReactElement,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  LoaderCircle,
  Lock,
  Inbox,
  X,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, ApiError } from "./api";
import type { User, Config, Content } from "./types";
export const SessionContext = createContext<{
  user: User | null;
  config?: Config;
}>({ user: null });
export const useSession = () => useContext(SessionContext);
const ThemeContext = createContext<{
  dark: boolean;
  setDark: (value: boolean) => void;
}>({ dark: false, setDark: () => {} });
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(
    () => localStorage.getItem("learning-theme") !== "light",
  );
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("learning-theme", dark ? "dark" : "light");
  }, [dark]);
  return (
    <ThemeContext.Provider value={{ dark, setDark }}>
      {children}
    </ThemeContext.Provider>
  );
}
export const useTheme = () => useContext(ThemeContext);
const ToastContext = createContext<(message: string, error?: boolean) => void>(
  () => {},
);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ message: string; error?: boolean }>();
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(undefined), 6500);
    return () => clearTimeout(id);
  }, [toast]);
  return (
    <ToastContext.Provider
      value={(message, error) => setToast({ message, error })}
    >
      {children}
      {toast && (
        <div className={"toast " + (toast.error ? "error" : "")} role="status">
          {toast.error ? <AlertCircle size={20} /> : <CheckCircle2 size={20} />}
          <span>{toast.message}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast(undefined)}
          >
            <X size={18} />
          </button>
        </div>
      )}
    </ToastContext.Provider>
  );
}
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const notify = useContext(ToastContext);
  const qc = useQueryClient();
  return {
    busy,
    error,
    clear: () => setError(""),
    run: async <T = any,>(
      path: string,
      method = "POST",
      body?: unknown,
      message = "Saved",
    ): Promise<T | undefined> => {
      setBusy(true);
      setError("");
      try {
        const result = await api<T>(path, method, body);
        await qc.invalidateQueries();
        if (message) notify(message);
        return result;
      } catch (e) {
        const text =
          e instanceof Error
            ? e.message
            : "Something went wrong. Please retry.";
        setError(text);
        notify(text, true);
        await qc.invalidateQueries();
        return undefined;
      } finally {
        setBusy(false);
      }
    },
  };
}
export function PageTitle({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-title">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="title-actions">{actions}</div>}
    </header>
  );
}
export function Loading() {
  return (
    <div className="state" role="status">
      <LoaderCircle className="spin" size={24} />
      <p>Loading your workspace…</p>
    </div>
  );
}
export function ErrorState({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  const denied =
    error instanceof ApiError && (error.status === 401 || error.status === 403);
  return (
    <div className="state error-state">
      <AlertCircle size={28} />
      <h3>{denied ? "Access needed" : "Could not load this page"}</h3>
      <p>{error instanceof Error ? error.message : "Please try again."}</p>
      {denied ? (
        <Link className="button primary" to="/login">
          Sign in
        </Link>
      ) : (
        retry && <button onClick={retry}>Try again</button>
      )}
    </div>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="state empty">
      <Inbox size={30} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function RequireUser({ children }: { children: ReactNode }) {
  const { user } = useSession();
  return user ? (
    <>{children}</>
  ) : (
    <div className="panel state">
      <Lock size={28} />
      <h2>Make this workspace yours.</h2>
      <p>
        Sign in to save your plans, notes, attempts and private case studies.
      </p>
      <Link className="button primary" to="/login">
        Sign in
      </Link>
      <Link to="/register">Create a free account</Link>
    </div>
  );
}
export function Badge({
  children,
  tone = "",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
export function Markdown({ children }: { children?: string }) {
  return (
    <div className="prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          img: ({ alt }) => (
            <span className="markdown-image">
              [Image not embedded: {alt || "external image"}]
            </span>
          ),
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noreferrer noopener">
              {children}
            </a>
          ),
        }}
      >
        {children ?? ""}
      </ReactMarkdown>
    </div>
  );
}
export function ContentCard({
  item,
  index,
}: {
  item: Content;
  index?: number;
}) {
  const dest = item.kind === "INCIDENT" ? "/labs/" : "/content/";
  return (
    <Link
      className={
        "content-card " + (item.kind === "INCIDENT" ? "incident-card" : "")
      }
      to={dest + item.id}
    >
      {index !== undefined && (
        <span className="card-number">
          {String(index + 1).padStart(2, "0")}
        </span>
      )}
      <div className="card-top">
        <Badge tone={item.access === "PACK" ? "amber" : "green"}>
          {item.access === "PACK" ? (
            <>
              <Lock size={11} /> Pack
            </>
          ) : (
            "Free"
          )}
        </Badge>
        <span className="muted small">{item.minutes} min</span>
      </div>
      <h3>{item.title}</h3>
      <p>{item.summary}</p>
      <div className="card-foot">
        <span>
          {item.topic} <span className="dot">·</span> {item.difficulty}
        </span>
        <ArrowUpRight size={18} />
      </div>
    </Link>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {Children.map(children, (child) =>
        isValidElement(child) &&
        typeof child.type === "string" &&
        ["input", "select", "textarea"].includes(child.type)
          ? cloneElement(child as ReactElement<any>, {
              id,
              "aria-describedby": hint ? id + "-hint" : undefined,
            })
          : child,
      )}
      {hint && <small id={id + "-hint"}>{hint}</small>}
    </div>
  );
}
export function FormError({ message }: { message: string }) {
  return message ? (
    <p className="form-error" role="alert">
      <AlertCircle size={16} />
      {message}
    </p>
  ) : null;
}
export function SaveButton({
  busy,
  children = "Save changes",
}: {
  busy: boolean;
  children?: ReactNode;
}) {
  return (
    <button className="primary" disabled={busy} type="submit">
      {busy && <LoaderCircle size={15} className="spin" />}
      {busy ? "Saving…" : children}
    </button>
  );
}
export function JsonBlock({ value }: { value: unknown }) {
  return (
    <pre className="evidence-block">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  );
}
export function useUnsaved(dirty: boolean) {
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const navigate = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const anchor = target.closest("a");
      if (
        dirty &&
        anchor &&
        !anchor.hasAttribute("download") &&
        anchor.getAttribute("href") &&
        !anchor.getAttribute("href")?.startsWith("#") &&
        !window.confirm(
          "You have unsaved changes. Leave this page? Your browser-session drafts will remain on this device.",
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", f);
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", f);
      document.removeEventListener("click", navigate, true);
    };
  }, [dirty]);
}
export function useSessionDraft<T>(
  name: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const { user } = useSession();
  const key = "workspace-draft:" + (user?.id ?? "anon") + ":" + name;
  const read = (): T => {
    try {
      const saved = sessionStorage.getItem(key);
      return saved ? JSON.parse(saved) : initial;
    } catch {
      return initial;
    }
  };
  const [state, setState] = useState(() => ({ key, value: read() }));
  // Derive the new identity's draft before rendering or persistence effects.
  const value = state.key === key ? state.value : read();
  const setValue: Dispatch<SetStateAction<T>> = (action) => {
    setState((previous) => {
      const previousValue = previous.key === key ? previous.value : read();
      return {
        key,
        value:
          typeof action === "function"
            ? (action as (previous: T) => T)(previousValue)
            : action,
      };
    });
  };
  useEffect(() => {
    sessionStorage.setItem(key, JSON.stringify(value));
  }, [key, value]);
  return [value, setValue];
}
