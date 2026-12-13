import {
  newQuickJSWASMModule,
  newVariant,
  RELEASE_SYNC,
} from "quickjs-emscripten";
import initSqlJs from "sql.js";

// Native transports and nested workers are unnecessary for these local engines.
// Fetch/imports remain behind the controlling static-resource service worker.
for (const name of [
  "WebSocket",
  "EventSource",
  "WebTransport",
  "RTCPeerConnection",
  "Worker",
  "SharedWorker",
]) {
  Object.defineProperty(self, name, {
    value: function () {
      throw new Error(
        "Network services and nested workers are disabled in local practice.",
      );
    },
    writable: false,
    configurable: false,
  });
}

let running = false;
self.onmessage = async (event) => {
  if (running) return;
  running = true;
  const job = event.data;
  let stdout = "",
    stderr = "";
  const append = (channel, value) => {
    const text = String(value);
    if (new TextEncoder().encode(stdout + stderr + text).byteLength > 32768)
      throw new Error("OUTPUT_LIMIT: local output exceeded 32 KiB");
    if (channel === "out") stdout += text;
    else stderr += text;
  };
  const emit = (result) =>
    self.postMessage({
      type: "result",
      result: {
        stdout,
        stderr,
        ...result,
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      },
    });
  let initialized = false;
  try {
    const start = performance.now();
    const samples =
      job.mode === "SAMPLES" ? job.samples : [{ input: job.stdin }];
    if (
      !Array.isArray(samples) ||
      samples.length < 1 ||
      samples.length > 8 ||
      samples.some(
        (sample) =>
          typeof sample.input !== "string" || sample.input.length > 32768,
      )
    )
      throw new Error("Invalid visible samples");
    let execute,
      close = () => {};
    if (job.language === "javascript" || job.language === "typescript") {
      const QuickJS = await newQuickJSWASMModule(
        newVariant(RELEASE_SYNC, {
          wasmLocation: `${job.baseURL}vendor/quickjs.wasm`,
        }),
      );
      let source = job.code;
      if (job.language === "typescript") {
        const ts = await import("typescript");
        const compiled = ts.transpileModule(source, {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS,
            strict: true,
          },
          reportDiagnostics: true,
        });
        const errors =
          compiled.diagnostics?.filter(
            (item) => item.category === ts.DiagnosticCategory.Error,
          ) ?? [];
        if (errors.length) {
          stderr = errors
            .map((item) =>
              ts.flattenDiagnosticMessageText(item.messageText, "\n"),
            )
            .join("\n")
            .slice(0, 8192);
          emit({ status: "COMPILE_ERROR" });
          return;
        }
        source = compiled.outputText;
      }
      execute = (input) => {
        const runtime = QuickJS.newRuntime();
        runtime.setMemoryLimit(32 * 1024 * 1024);
        runtime.setMaxStackSize(512 * 1024);
        const end = Date.now() + 2500;
        runtime.setInterruptHandler(() => Date.now() > end);
        const vm = runtime.newContext();
        const dump = (handle, context = vm) => {
          // QuickJS dump consumes promise handles; duplicate borrowed values first.
          const copy = handle.dup();
          try {
            return context.dump(copy);
          } finally {
            if (copy.alive) copy.dispose();
          }
        };
        const describe = (error) =>
          error?.name ? `${error.name}: ${error.message}` : String(error);
        try {
          const consoleObject = vm.newObject();
          for (const name of ["log", "warn", "error"]) {
            const fn = vm.newFunction(name, (...args) => {
              append(
                name === "error" ? "err" : "out",
                args
                  .map((arg) => {
                    const value = dump(arg);
                    return typeof value === "string"
                      ? value
                      : JSON.stringify(value);
                  })
                  .join(" ") + "\n",
              );
            });
            vm.setProp(consoleObject, name, fn);
            fn.dispose();
          }
          vm.setProp(vm.global, "console", consoleObject);
          consoleObject.dispose();
          const stdin = vm.newString(input);
          vm.setProp(vm.global, "stdin", stdin);
          stdin.dispose();
          let line = 0;
          const lines = input.split(/\r?\n/);
          const read = vm.newFunction("readline", () =>
            vm.newString(lines[line++] ?? ""),
          );
          vm.setProp(vm.global, "readline", read);
          read.dispose();
          const program =
            job.mode === "SAMPLES"
              ? `${source}\n;String(solve(stdin));`
              : source;
          const result = vm.evalCode(
            program,
            job.language === "typescript" ? "Main.ts" : "Main.js",
          );
          if (result.error) {
            const error = dump(result.error);
            result.error.dispose();
            throw new Error(describe(error));
          }
          try {
            if (job.mode === "SAMPLES") return String(dump(result.value));
            // Drain bounded promises without timers, network, module imports or host APIs.
            for (let i = 0; runtime.hasPendingJob() && i < 100; i++) {
              const pending = runtime.executePendingJobs(10);
              if (pending.error) {
                const error = dump(pending.error, pending.error.context);
                pending.error.dispose();
                throw new Error(describe(error));
              }
            }
            if (runtime.hasPendingJob())
              throw new Error(
                "TIMEOUT: asynchronous work exceeded the local job budget.",
              );
            const completion = vm.getPromiseState(result.value);
            if (completion.type === "pending")
              throw new Error(
                "TIMEOUT: asynchronous work did not complete within the local job budget.",
              );
            if (completion.type === "rejected") {
              const error = dump(completion.error);
              completion.error.dispose();
              throw new Error(describe(error));
            }
            if (completion.value.alive) completion.value.dispose();
            return stdout;
          } finally {
            if (result.value.alive) result.value.dispose();
          }
        } finally {
          vm.dispose();
          runtime.dispose();
        }
      };
    } else if (job.language === "python") {
      const { loadPyodide } = await import(
        /* @vite-ignore */ `${job.baseURL}vendor/pyodide/pyodide.mjs`
      );
      let lines = [];
      const py = await loadPyodide({
        indexURL: `${job.baseURL}vendor/pyodide/`,
        packages: [],
        stdout: (value) => append("out", value + "\n"),
        stderr: (value) => append("err", value + "\n"),
        stdin: () => lines.shift() ?? null,
      });
      execute = async (input) => {
        lines = input.split(/\r?\n/);
        const globals = py.toPy({ __name__: "__main__", __input: input });
        try {
          await py.runPythonAsync(job.code, { globals });
          if (job.mode === "SAMPLES")
            return String(
              await py.runPythonAsync("str(solve(__input))", { globals }),
            );
          return stdout;
        } finally {
          globals.destroy();
        }
      };
    } else if (job.language === "sql") {
      const SQL = await initSqlJs({
        locateFile: () => `${job.baseURL}vendor/sql-wasm-browser.wasm`,
      });
      execute = () => {
        const db = new SQL.Database();
        try {
          if (job.mode === "SQL_EXERCISE") {
            db.run(job.schema);
            db.run("PRAGMA query_only = ON");
            const query = job.code.trim().replace(/;\s*$/, "");
            if (
              !/^SELECT\b/i.test(query) ||
              /;|\b(?:attach|detach|pragma|load_extension|readfile|writefile)\b/i.test(
                query,
              )
            )
              throw new Error(
                "Only one SELECT is permitted for exercise practice.",
              );
            return db.exec(query);
          }
          return db.exec(job.code);
        } finally {
          db.close();
        }
      };
    } else throw new Error("No local runtime is installed for this language.");
    initialized = true;
    self.postMessage({ type: "ready" });
    const outcomes = [];
    for (const sample of samples) {
      const value = await execute(sample.input);
      if (job.mode === "SAMPLES")
        outcomes.push({
          input: sample.input,
          expected: sample.output,
          actual: String(value).slice(0, 8192),
          passed:
            String(value).replace(/\r\n/g, "\n").trim() ===
            String(sample.output).replace(/\r\n/g, "\n").trim(),
        });
      else if (job.language === "sql") {
        stdout = JSON.stringify(value).slice(0, 32768);
        if (
          job.mode === "SQL_EXERCISE" &&
          typeof job.samples?.[0]?.output === "string"
        ) {
          const expected = JSON.parse(job.samples[0].output);
          const actual = value[0]?.values ?? [];
          outcomes.push({
            input: job.samples[0].input,
            expected: JSON.stringify(expected),
            actual: JSON.stringify(actual).slice(0, 8192),
            passed: JSON.stringify(actual) === JSON.stringify(expected),
          });
        }
      }
    }
    close();
    emit({
      status:
        job.mode === "SAMPLES" ||
        (job.mode === "SQL_EXERCISE" && outcomes.length)
          ? outcomes.every((item) => item.passed)
            ? "SAMPLES_PASSED"
            : "WRONG_ANSWER"
          : "FINISHED",
      samples: outcomes,
      durationMs: Math.round(performance.now() - start),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Local execution failed";
    const status = !initialized
      ? "UNAVAILABLE"
      : /OUTPUT_LIMIT/.test(message)
        ? "OUTPUT_LIMIT"
        : /TIMEOUT|interrupted/.test(message)
          ? "TIMEOUT"
          : /SyntaxError|unexpected token/i.test(message)
            ? "COMPILE_ERROR"
            : "RUNTIME_ERROR";
    const remaining = Math.max(
      0,
      32768 - new TextEncoder().encode(stdout).length,
    );
    const diagnostic = new TextDecoder().decode(
      new TextEncoder()
        .encode(stderr + "\n" + message)
        .subarray(0, Math.min(8192, remaining)),
    );
    emit({ status, stderr: diagnostic });
  }
};
