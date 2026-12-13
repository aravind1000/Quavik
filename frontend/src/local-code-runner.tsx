import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  Check,
  LoaderCircle,
  Play,
  Square,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { useSession } from "./ui";
import type { Example } from "./types";
import "./local-code-runner.css";

export interface LocalRunResult {
  status: string;
  stdout: string;
  stderr: string;
  durationMs?: number;
  verified: false;
  provenance: "LOCAL_UNVERIFIED";
  samples?: {
    input: string;
    expected: string;
    actual: string;
    passed: boolean;
  }[];
}
export interface LocalRunnerControls {
  phase: "idle" | "loading" | "running";
  busy: boolean;
  result: LocalRunResult | undefined;
  stdin: string;
  setStdin: Dispatch<SetStateAction<string>>;
  mainClass: string;
  setMainClass: Dispatch<SetStateAction<string>>;
  effectiveMainClass: string;
  normalized: string;
  supported: boolean;
  available: boolean;
  run: () => void;
  cancel: () => void;
  isStale: boolean;
  runtimeName: string;
  unavailableReason: string | null;
}
const localLanguages = new Set([
  "javascript",
  "typescript",
  "python",
  "sql",
  "java",
]);
const names: Record<string, string> = {
  java: "Java 21",
  python: "Python 3.14",
  javascript: "JavaScript",
  typescript: "TypeScript",
  sql: "SQLite",
};
export function practiceOrigin(
  base: string,
  jobId: string,
  appOrigin: string,
  development = false,
) {
  const url = new URL(base),
    app = new URL(appOrigin);
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) ||
    url.hostname.includes(":") ||
    url.hostname.length > 200 ||
    !/^[0-9a-f-]{36}$/.test(jobId)
  )
    throw new Error("Invalid browser practice origin.");
  const jobHost = `job-${jobId}.${url.hostname}`;
  url.hostname = jobHost;
  if (url.hostname !== jobHost)
    throw new Error("A distinct job hostname could not be created.");
  if (
    url.hostname === app.hostname ||
    app.hostname.endsWith("." + new URL(base).hostname) ||
    app.hostname === new URL(base).hostname
  )
    throw new Error(
      "Browser practice must use a separate cookieless hostname.",
    );
  if (
    url.protocol !== "https:" &&
    (!development || !url.hostname.endsWith(".localhost"))
  )
    throw new Error("Hosted browser practice requires HTTPS.");
  return url.origin;
}

export function LocalCodeRunner({
  language,
  code,
  samples,
  schema,
  title,
  children,
}: {
  language: string;
  code: string;
  samples?: Example[];
  schema?: string;
  title?: string;
  children?: (controls: LocalRunnerControls) => ReactNode;
}) {
  const { config } = useSession();
  const [phase, setPhase] = useState<"idle" | "loading" | "running">("idle");
  const [result, setResult] = useState<LocalRunResult>();
  const [stdin, setStdin] = useState("");
  const [mainClass, setMainClass] = useState("");
  const inferredJavaClass = (() => {
    const stripped = code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    const declared =
      stripped.match(
        /\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*(?:class|record|enum)\s+([A-Za-z_$][\w$]*)/,
      )?.[1] ?? "Main";
    const namespace = stripped.match(
      /\bpackage\s+([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*;/,
    )?.[1];
    return namespace ? namespace + "." + declared : declared;
  })();
  const effectiveMainClass = mainClass || inferredJavaClass;
  const currentSnapshot = JSON.stringify({
    code,
    stdin,
    mainClass: effectiveMainClass,
    schema,
    samples,
  });
  const [snapshot, setSnapshot] = useState("");
  const teardown = useRef<() => void>(() => {});
  const busy = phase !== "idle";
  const normalized = language.toLowerCase();
  const supported = localLanguages.has(normalized);
  const configured =
    !!config?.development || !!import.meta.env.VITE_PRACTICE_ORIGIN;
  const javaLicensed =
    config?.development ||
    import.meta.env.VITE_BROWSER_JAVA_LICENSE_ACKNOWLEDGED === "true";
  const available =
    supported && configured && (normalized !== "java" || javaLicensed);
  useEffect(() => () => teardown.current(), []);
  useEffect(() => {
    teardown.current();
    setPhase("idle");
    setResult(undefined);
  }, [normalized]);
  function finish(next: LocalRunResult) {
    setResult(next);
    setPhase("idle");
    teardown.current();
  }
  function cancel() {
    finish({
      status: "CANCELLED",
      stdout: "",
      stderr: "Local execution was stopped. Your code is unchanged.",
      verified: false,
      provenance: "LOCAL_UNVERIFIED",
    });
  }
  function run() {
    if (busy || !available) return;
    if (!code.trim() || code.length > 100000) {
      finish({
        status: "VALIDATION_ERROR",
        stdout: "",
        stderr: "Enter source code up to 100,000 characters.",
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      });
      return;
    }
    if (
      normalized === "java" &&
      !samples?.length &&
      (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(effectiveMainClass) ||
        effectiveMainClass.length > 200)
    ) {
      finish({
        status: "VALIDATION_ERROR",
        stdout: "",
        stderr:
          "Enter a valid Java main class name, including its package if present.",
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      });
      return;
    }
    const requestId = crypto.randomUUID();
    const startedAt = performance.now();
    let origin: string;
    try {
      origin = practiceOrigin(
        import.meta.env.VITE_PRACTICE_ORIGIN ||
          "http://practice.localhost:5174",
        requestId,
        location.origin,
        config?.development === true,
      );
    } catch (error) {
      finish({
        status: "UNAVAILABLE",
        stdout: "",
        stderr:
          error instanceof Error ? error.message : "Invalid practice service.",
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      });
      return;
    }
    teardown.current();
    setPhase("loading");
    setResult(undefined);
    setSnapshot(currentSnapshot);
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.hidden = true;
    frame.referrerPolicy = "no-referrer";
    frame.dataset.practiceRuntime = requestId;
    frame.src = origin + "/";
    let sent = false,
      done = false;
    let timer = setTimeout(
      () =>
        finish({
          status: "UNAVAILABLE",
          stdout: "",
          stderr: config?.development
            ? "The separate browser practice service did not respond. Start it with npm run practice:serve in frontend, then retry."
            : "Browser practice is temporarily unavailable. Your source is preserved.",
          verified: false,
          provenance: "LOCAL_UNVERIFIED",
        }),
      15000,
    );
    const receive = (event: MessageEvent) => {
      if (
        done ||
        event.source !== frame.contentWindow ||
        event.origin !== origin ||
        event.data?.channel !== "quavik-practice-v1"
      )
        return;
      if (event.data.type === "frame-ready" && !sent) {
        sent = true;
        clearTimeout(timer);
        timer = setTimeout(
          () =>
            finish({
              status: "UNAVAILABLE",
              stdout: "",
              stderr:
                "The local runtime took too long to initialize. Retry or choose a different local runtime.",
              verified: false,
              provenance: "LOCAL_UNVERIFIED",
            }),
          normalized === "java" ? 120000 : 60000,
        );
        frame.contentWindow!.postMessage(
          {
            channel: "quavik-practice-v1",
            type: "run",
            requestId,
            job: {
              language: normalized,
              code,
              stdin,
              mode: schema
                ? "SQL_EXERCISE"
                : samples?.length
                  ? "SAMPLES"
                  : "PROGRAM",
              samples: samples?.slice(0, 8),
              schema,
              mainClass:
                normalized === "java" && !samples?.length
                  ? effectiveMainClass
                  : undefined,
            },
          },
          origin,
        );
      } else if (
        event.data.requestId === requestId &&
        event.data.type === "running"
      ) {
        clearTimeout(timer);
        setPhase("running");
        timer = setTimeout(
          () =>
            finish({
              status: "TIMEOUT",
              stdout: "",
              stderr:
                "Local execution exceeded its time limit and was terminated.",
              verified: false,
              provenance: "LOCAL_UNVERIFIED",
            }),
          8000,
        );
      } else if (
        event.data.requestId === requestId &&
        event.data.type === "result"
      ) {
        const value = event.data.result;
        const allowed = new Set([
          "FINISHED",
          "SAMPLES_PASSED",
          "WRONG_ANSWER",
          "COMPILE_ERROR",
          "RUNTIME_ERROR",
          "TIMEOUT",
          "OUTPUT_LIMIT",
          "UNAVAILABLE",
          "CANCELLED",
        ]);
        if (
          !value ||
          !allowed.has(value.status) ||
          typeof value.stdout !== "string" ||
          typeof value.stderr !== "string" ||
          value.stdout.length > 32768 ||
          value.stderr.length > 8192 ||
          value.verified !== false ||
          value.provenance !== "LOCAL_UNVERIFIED"
        )
          return;
        if (
          value.samples !== undefined &&
          (!Array.isArray(value.samples) ||
            value.samples.length > 8 ||
            value.samples.some(
              (sample: any) =>
                !sample ||
                typeof sample.input !== "string" ||
                typeof sample.expected !== "string" ||
                typeof sample.actual !== "string" ||
                typeof sample.passed !== "boolean" ||
                sample.input.length > 32768 ||
                sample.expected.length > 8192 ||
                sample.actual.length > 8192,
            ))
        )
          return;
        finish({
          status: value.status,
          stdout: value.stdout,
          stderr: value.stderr,
          samples: value.samples,
          durationMs: Math.round(performance.now() - startedAt),
          verified: false,
          provenance: "LOCAL_UNVERIFIED",
        });
      }
    };
    window.addEventListener("message", receive);
    teardown.current = () => {
      done = true;
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      frame.contentWindow?.postMessage(
        { channel: "quavik-practice-v1", type: "cancel", requestId },
        origin,
      );
      // Give the isolated frame a short chance to clear its own ephemeral store.
      setTimeout(() => frame.remove(), 1000);
    };
    document.body.appendChild(frame);
  }
  if (children)
    return children({
      phase,
      busy,
      result,
      stdin,
      setStdin,
      mainClass,
      setMainClass,
      effectiveMainClass,
      normalized,
      supported,
      available,
      run,
      cancel,
      isStale: !!result && snapshot !== currentSnapshot,
      runtimeName: names[normalized] ?? language,
      unavailableReason: available
        ? null
        : !supported
          ? "Syntax editing is available for this language. A compiler runtime is not installed for it."
          : "This local runtime needs a configured separate practice origin and, for Java, eligible runtime licensing.",
    });
  return (
    <section
      className="local-runner"
      aria-label={title ?? "Local code execution"}
    >
      <div className="local-runner-heading">
        <span>
          <Terminal size={17} />
          <strong>
            {samples?.length ? "Visible sample runner" : "Run on your device"}
          </strong>
        </span>
        <span className="badge">Local · unverified</span>
      </div>
      <p>
        {available
          ? `${names[normalized]} runs in a separate browser environment. It has no application session or database connection.`
          : !supported
            ? "Syntax editing is available for this language. A compiler runtime is not installed for it."
            : "This local runtime needs a configured separate practice origin and, for Java, eligible runtime licensing."}
      </p>
      {normalized === "sql" && (
        <p className="local-dialect-note">
          SQLite practice · PostgreSQL-specific syntax can differ. Exercise runs
          use a fresh in-memory database and read-only queries. Visible sample
          values are compared in the displayed row order, preserving duplicates.
        </p>
      )}
      {normalized === "python" && (
        <p className="local-dialect-note">
          Python standard library is available. Third-party packages are not
          installed.
        </p>
      )}
      {(normalized === "javascript" || normalized === "typescript") && (
        <p className="local-dialect-note">
          Use console.log, stdin or readline(). Node.js/browser APIs and package
          imports are unavailable.
          {normalized === "typescript"
            ? " TypeScript is transpiled for this run; this is not a project type check."
            : ""}
        </p>
      )}
      {supported && !samples?.length && normalized !== "sql" && (
        <label className="local-stdin-label">
          Standard input
          <textarea
            aria-label="Local standard input"
            rows={3}
            maxLength={32768}
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            placeholder={
              normalized === "javascript" || normalized === "typescript"
                ? "Available as stdin or readline()"
                : "Optional program input"
            }
          />
        </label>
      )}
      {normalized === "java" && !samples?.length && (
        <label className="local-stdin-label">
          Java main class
          <input
            aria-label="Java main class"
            value={effectiveMainClass}
            onChange={(event) => setMainClass(event.target.value)}
            maxLength={200}
          />
        </label>
      )}
      <div className="local-runner-actions">
        <button
          type="button"
          className="primary"
          disabled={!available || busy || !code.trim()}
          onClick={run}
        >
          {busy ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <Play size={15} />
          )}{" "}
          {busy
            ? phase === "loading"
              ? "Loading runtime…"
              : "Running…"
            : samples?.length
              ? "Run Samples locally"
              : "Run code"}
        </button>
        {busy && (
          <button type="button" onClick={cancel}>
            <Square size={14} /> Stop
          </button>
        )}
        <small>
          5-second run limit · 32 KiB output · no verified completion
        </small>
      </div>
      {normalized === "java" && (
        <p className="local-runtime-credit">
          Java runtime by{" "}
          <a href="https://cheerpj.com" target="_blank" rel="noreferrer">
            CheerpJ 5.0
          </a>
          . Runtime assets download from its official CDN. Java code executes in
          your browser; additional dependencies and network services are
          unavailable.
        </p>
      )}
      {result && (
        <div
          className={
            "local-result " +
            (["FINISHED", "SAMPLES_PASSED"].includes(result.status)
              ? "local-success"
              : "local-failure")
          }
          role="status"
        >
          <div className="local-result-title">
            {["FINISHED", "SAMPLES_PASSED"].includes(result.status) ? (
              <Check size={16} />
            ) : (
              <TriangleAlert size={16} />
            )}
            <strong>{result.status.replaceAll("_", " ")}</strong>
            {result.durationMs !== undefined && (
              <small>{result.durationMs} ms including runtime setup</small>
            )}
          </div>
          {snapshot !== currentSnapshot && (
            <p className="local-stale">
              Your code or inputs changed after this run. Run again to test the
              current version.
            </p>
          )}
          {result.samples?.map((sample, index) => (
            <details key={index} open={!sample.passed}>
              <summary>
                Sample {index + 1}: {sample.passed ? "passed" : "failed"}
              </summary>
              <dl>
                <dt>Input</dt>
                <dd>
                  <pre>{sample.input}</pre>
                </dd>
                <dt>Expected</dt>
                <dd>
                  <pre>{sample.expected}</pre>
                </dd>
                <dt>Actual</dt>
                <dd>
                  <pre>{sample.actual}</pre>
                </dd>
              </dl>
            </details>
          ))}
          {result.stdout && (
            <div>
              <h4>Output</h4>
              <pre>{result.stdout}</pre>
            </div>
          )}
          {result.stderr && (
            <div>
              <h4>Details</h4>
              <pre>{result.stderr}</pre>
            </div>
          )}
          <small>
            LOCAL_UNVERIFIED · Visible practice results never grant a verified
            badge or coding acceptance.
          </small>
        </div>
      )}
    </section>
  );
}
