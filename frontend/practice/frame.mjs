import workerUrl from "./worker.mjs?worker&url";
import javaWorkerUrl from "./java.worker.js?url";

// This static page is served from a different, cookieless hostname with no API.
const supported = new Set(["javascript", "typescript", "python", "sql"]);
const configuration = await fetch("/config.json", { credentials: "omit" })
  .then((response) => (response.ok ? response.json() : {}))
  .catch(() => ({}));
if (configuration.javaEnabled) supported.add("java");
let networkGuardReady = false;
try {
  if (!navigator.serviceWorker) throw new Error("Service workers unavailable");
  await navigator.serviceWorker.register("/network-sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        navigator.serviceWorker.removeEventListener(
          "controllerchange",
          changed,
        );
        reject(new Error("Network boundary unavailable"));
      }, 10000);
      function changed() {
        if (navigator.serviceWorker.controller) {
          clearTimeout(timer);
          navigator.serviceWorker.removeEventListener(
            "controllerchange",
            changed,
          );
          resolve();
        }
      }
      navigator.serviceWorker.addEventListener("controllerchange", changed);
      changed();
    });
  networkGuardReady = true;
} catch {
  /* Never fall back to an unguarded browser runtime. */
}
let worker, requestId, parentOrigin, deadline;
let storageCleared = false;
async function clearStorage() {
  if (storageCleared) return;
  storageCleared = true;
  try {
    for (const database of await indexedDB.databases()) {
      if (database.name)
        await new Promise((resolve) => {
          const request = indexedDB.deleteDatabase(database.name);
          request.onsuccess =
            request.onerror =
            request.onblocked =
              () => resolve();
          setTimeout(resolve, 500);
        });
    }
  } catch {
    /* Fresh per-job origin still prevents cross-job storage access. */
  }
  try {
    for (const registration of await navigator.serviceWorker.getRegistrations())
      await registration.unregister();
  } catch {
    /* A failed best-effort cleanup cannot expose storage to another job origin. */
  }
}
function stop() {
  const hadWorker = !!worker;
  worker?.terminate();
  worker = undefined;
  clearTimeout(deadline);
  if (hadWorker) void clearStorage();
}
function send(type, extra = {}) {
  if (parentOrigin && requestId)
    parent.postMessage(
      { channel: "quavik-practice-v1", requestId, type, ...extra },
      parentOrigin,
    );
}
window.addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.channel !== "quavik-practice-v1")
    return;
  const message = event.data;
  if (!/^[0-9a-f-]{36}$/.test(message.requestId ?? "")) return;
  if (message.type === "cancel") {
    if (message.requestId === requestId) stop();
    return;
  }
  if (message.type !== "run") return;
  const job = message.job;
  if (!networkGuardReady || !supported.has(job?.language)) {
    requestId = message.requestId;
    parentOrigin = event.origin;
    send("result", {
      result: {
        status: "UNAVAILABLE",
        stdout: "",
        stderr: !networkGuardReady
          ? "This browser could not establish the isolated network boundary. Enable service workers or try a supported browser."
          : "The selected local runtime is not configured or licensed.",
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      },
    });
    return;
  }
  if (
    !job ||
    !supported.has(job.language) ||
    typeof job.code !== "string" ||
    job.code.length > 100000 ||
    typeof job.stdin !== "string" ||
    job.stdin.length > 32768 ||
    !["PROGRAM", "SAMPLES", "SQL_EXERCISE"].includes(job.mode) ||
    (job.samples?.length ?? 0) > 8 ||
    (job.schema?.length ?? 0) > 100000
  )
    return;
  stop();
  requestId = message.requestId;
  parentOrigin = event.origin;
  if (job.language !== "java") {
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content =
      "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' blob:; connect-src 'self'; frame-src 'none'; worker-src 'self' blob:";
    document.head.appendChild(policy);
  }
  // Java's pinned loader is classic; other engines use ES module workers.
  const isJava = job.language === "java";
  const entryURL = new URL(isJava ? javaWorkerUrl : workerUrl, location.href)
    .href;
  const entry = URL.createObjectURL(
    new Blob(
      [
        isJava
          ? `importScripts(${JSON.stringify(entryURL)});`
          : `import ${JSON.stringify(entryURL)};`,
      ],
      { type: "text/javascript" },
    ),
  );
  worker = new Worker(entry, {
    type: isJava ? "classic" : "module",
    name: "quavik-local-practice",
  });
  URL.revokeObjectURL(entry);
  let phase = "loading";
  deadline = setTimeout(
    () => {
      send("result", {
        result: {
          status: "UNAVAILABLE",
          stdout: "",
          stderr:
            "The local runtime did not finish loading. Check the browser and retry.",
          verified: false,
          provenance: "LOCAL_UNVERIFIED",
        },
      });
      stop();
    },
    isJava ? 120000 : 60000,
  );
  worker.onmessage = (message) => {
    const data = message.data;
    if (data?.type === "ready" && phase === "loading") {
      phase = "running";
      clearTimeout(deadline);
      send("running");
      deadline = setTimeout(() => {
        send("result", {
          result: {
            status: "TIMEOUT",
            stdout: "",
            stderr: "Local execution exceeded 5 seconds and was terminated.",
            verified: false,
            provenance: "LOCAL_UNVERIFIED",
          },
        });
        stop();
      }, 5000);
    } else if (
      data?.type === "result" &&
      data.result &&
      typeof data.result.status === "string"
    ) {
      const result = data.result;
      send("result", {
        result: {
          status: String(result.status),
          durationMs:
            typeof result.durationMs === "number" &&
            Number.isFinite(result.durationMs)
              ? result.durationMs
              : undefined,
          samples: Array.isArray(result.samples)
            ? result.samples.slice(0, 8).map((sample) => ({
                input: String(sample.input ?? "").slice(0, 32768),
                expected: String(sample.expected ?? "").slice(0, 8192),
                actual: String(sample.actual ?? "").slice(0, 8192),
                passed: sample.passed === true,
              }))
            : [],
          stdout: String(result.stdout ?? "").slice(0, 32768),
          stderr: String(result.stderr ?? "").slice(0, 8192),
          verified: false,
          provenance: "LOCAL_UNVERIFIED",
        },
      });
      stop();
    }
  };
  worker.onerror = () => {
    send("result", {
      result: {
        status: "UNAVAILABLE",
        stdout: "",
        stderr:
          "The isolated local runtime could not start. Your source is unchanged.",
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      },
    });
    stop();
  };
  worker.postMessage({ ...job, baseURL: new URL("/", location.href).href });
});
window.addEventListener("pagehide", () => {
  stop();
  void clearStorage();
});
parent.postMessage({ channel: "quavik-practice-v1", type: "frame-ready" }, "*");
