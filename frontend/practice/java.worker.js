/* global TextEncoder, TextDecoder, cheerpjInit, cheerpjRunLibrary, cheerpOSAddStringFile, cheerpjRunMain */
/* Java 21 runs only inside this browser worker. These are visible, unverified checks. */
const JAVA_SDK = "https://cjrtnc.leaningtech.com/5.0/loader.js";
const LIMIT = 32768;
const encoder = new TextEncoder();
let started = false;

function restrictRuntimeRequests() {
  // Console Java needs these immutable JDK resources, never an application API.
  const paths = new Set([
    "/5.0/loader.js",
    "/5.0/cj3.js",
    "/5.0/cj3.wasm",
    "/5.0/cheerpOS.js",
    "/5.0/cj3n21.wasm",
    "/5.0/etc/users",
    "/5.0/etc/localtime",
    "/5.0/21/lib/modules",
    "/5.0/21/lib/ct.sym",
    "/5.0/21/lib/tzdb.dat",
    "/5.0/21/lib/jfxrt.jar",
    "/5.0/21/conf/security/java.security",
    "/5.0/21/jre/lib/cheerpj-handlers.jar",
    "/5.0/21/jre/lib/cheerpj-awt.jar",
    "/5.0/21/jre/lib/cheerpj-jsobject.jar",
  ]);
  const resource = (value) => {
    const url = new URL(value, JAVA_SDK);
    if (
      url.origin !== "https://cjrtnc.leaningtech.com" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !paths.has(url.pathname)
    )
      throw new Error(
        "Browser Java networking is disabled; only pinned runtime resources are permitted.",
      );
    return url.href;
  };
  const originalFetch = self.fetch.bind(self);
  const originalImport = self.importScripts.bind(self);
  const headerAllowed = (name, value) =>
    (name.toLowerCase() === "range" &&
      /^bytes=\d{1,12}-\d{0,12}$/.test(value)) ||
    (name.toLowerCase() === "accept" &&
      ["*/*", "application/wasm", "application/octet-stream"].includes(value));
  Object.defineProperty(self, "fetch", {
    configurable: false,
    writable: false,
    value: async (input, init) => {
      const request = new self.Request(input, init);
      resource(request.url);
      if (!["GET", "HEAD"].includes(request.method) || request.body !== null)
        throw new Error("Runtime requests must be read-only.");
      const headers = new self.Headers();
      for (const [name, value] of request.headers) {
        if (headerAllowed(name, value)) headers.set(name, value);
        else
          throw new Error("Custom browser Java request headers are disabled.");
      }
      return originalFetch(
        new self.Request(request, {
          headers,
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
        }),
      );
    },
  });
  Object.defineProperty(self, "importScripts", {
    configurable: false,
    writable: false,
    value: (...urls) => originalImport(...urls.map(resource)),
  });
  if (self.XMLHttpRequest) {
    const OriginalRequest = self.XMLHttpRequest;
    class RuntimeRequest extends OriginalRequest {
      open(method, url, ...rest) {
        if (!["GET", "HEAD"].includes(String(method).toUpperCase()))
          throw new Error("Runtime requests must be read-only.");
        return super.open(method, resource(url), ...rest);
      }
      setRequestHeader(name, value) {
        if (!headerAllowed(String(name), String(value)))
          throw new Error("Custom browser Java request headers are disabled.");
        return super.setRequestHeader(name, value);
      }
      send(body) {
        if (body != null)
          throw new Error("Browser Java request bodies are disabled.");
        this.withCredentials = false;
        return super.send();
      }
    }
    Object.defineProperty(self, "XMLHttpRequest", {
      configurable: false,
      writable: false,
      value: RuntimeRequest,
    });
  }
  // Keep alternative transports and nested browser workers out of learner reach.
  for (const name of [
    "WebSocket",
    "WebTransport",
    "EventSource",
    "Worker",
    "SharedWorker",
  ]) {
    if (name in self)
      Object.defineProperty(self, name, {
        configurable: false,
        writable: false,
        value: function () {
          throw new Error(`Browser Java ${name} is disabled.`);
        },
      });
  }
}

// This harness is authored application code, not an evaluator or an acceptance oracle.
const CAPTURE_SOURCE = String.raw`import java.io.*;
import java.lang.reflect.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.charset.CodingErrorAction;
import java.nio.file.*;
import javax.tools.ToolProvider;

public final class QuavikBrowserCapture {
  private static final int LIMIT = 32768;
  private static final Path ROOT = Path.of("/files/quavik-result");
  private static byte[] validUtf8(byte[] value) throws Exception {
    return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.IGNORE)
      .onUnmappableCharacter(CodingErrorAction.IGNORE).decode(ByteBuffer.wrap(value)).toString().getBytes(StandardCharsets.UTF_8);
  }
  private static final class OutputLimit extends RuntimeException {
    OutputLimit() { super("Local output exceeded 32 KiB."); }
  }
  private static final class Budget {
    int remaining = LIMIT;
    boolean exceeded;
    synchronized int take(int requested) {
      int permitted = Math.min(remaining, requested);
      remaining -= permitted;
      if (permitted != requested) exceeded = true;
      return permitted;
    }
  }
  private static final class BoundedOutput extends OutputStream {
    private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    private final Budget budget;
    BoundedOutput(Budget budget) { this.budget = budget; }
    @Override public synchronized void write(int value) {
      if (budget.take(1) == 0) throw new OutputLimit();
      bytes.write(value);
    }
    @Override public synchronized void write(byte[] value, int offset, int length) {
      int permitted = budget.take(length);
      bytes.write(value, offset, permitted);
      if (permitted != length) throw new OutputLimit();
    }
    synchronized byte[] value() { return bytes.toByteArray(); }
  }
  public static void perform(String mode, String entry) throws Exception {
    main(new String[] { mode, entry });
  }
  public static void main(String[] args) throws Exception {
    Files.createDirectories(ROOT);
    Budget budget = new Budget();
    BoundedOutput output = new BoundedOutput(budget), error = new BoundedOutput(budget);
    PrintStream out = new PrintStream(output, true, StandardCharsets.UTF_8);
    PrintStream err = new PrintStream(error, true, StandardCharsets.UTF_8);
    PrintStream oldOut = System.out, oldErr = System.err;
    InputStream oldIn = System.in;
    int status = 1;
    byte[] actual = new byte[0];
    try {
      System.setOut(out);
      System.setErr(err);
      if ("compile".equals(args[0])) {
        Files.createDirectories(Path.of("/files/quavik-user"));
        var compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("The browser JDK compiler is unavailable.");
        status = compiler.run(null, out, err, "-proc:none", "--release", "21", "-d", "/files/quavik-user", args[1]);
      } else {
        byte[] input = Files.readAllBytes(Path.of("/str/quavik-input.txt"));
        System.setIn(new ByteArrayInputStream(input));
        URL userClasses = Path.of("/files/quavik-user").toUri().toURL();
        // A new loader for each visible sample keeps learner static fields independent.
        try (URLClassLoader loader = new URLClassLoader(new URL[] { userClasses }, ClassLoader.getPlatformClassLoader())) {
          Class<?> entry = Class.forName(args[1], true, loader);
          if ("samples".equals(args[0])) {
            Method solve = entry.getMethod("solve", String.class);
            if (!Modifier.isStatic(solve.getModifiers()) || solve.getReturnType() != String.class)
              throw new IllegalArgumentException("Samples require public static String solve(String input) on Solution.");
            if (!solve.trySetAccessible()) throw new IllegalAccessException("The solve method is not accessible.");
            String value = (String) solve.invoke(null, new String(input, StandardCharsets.UTF_8));
            if (value == null) throw new IllegalArgumentException("solve must return output text; null is not a result.");
            actual = value.getBytes(StandardCharsets.UTF_8);
            if (actual.length > LIMIT) { actual = java.util.Arrays.copyOf(actual, LIMIT); budget.exceeded = true; }
          } else {
            Method main = entry.getMethod("main", String[].class);
            if (!Modifier.isStatic(main.getModifiers()) || main.getReturnType() != void.class)
              throw new IllegalArgumentException("Programs require public static void main(String[] args).");
            if (!main.trySetAccessible()) throw new IllegalAccessException("The main method is not accessible.");
            main.invoke(null, (Object) new String[0]);
          }
          status = budget.exceeded ? 1 : 0;
        }
      }
    } catch (Throwable failure) {
      status = 1;
      Throwable cause = failure instanceof InvocationTargetException && failure.getCause() != null ? failure.getCause() : failure;
      try { cause.printStackTrace(err); } catch (OutputLimit ignored) { budget.exceeded = true; }
    } finally {
      System.setOut(oldOut);
      System.setErr(oldErr);
      System.setIn(oldIn);
      Files.write(ROOT.resolve("stdout"), validUtf8(output.value()));
      Files.write(ROOT.resolve("stderr"), validUtf8(error.value()));
      Files.write(ROOT.resolve("actual"), validUtf8(actual));
      Files.writeString(ROOT.resolve("status"), Integer.toString(status), StandardCharsets.UTF_8);
      Files.writeString(ROOT.resolve("limited"), Boolean.toString(budget.exceeded), StandardCharsets.UTF_8);
    }
  }
}
`;

self.onmessage = async (event) => {
  if (started) return;
  started = true;
  const job = event.data;
  let stdout = "",
    stderr = "",
    ready = false;
  const outcomes = [];
  const emit = (result) =>
    self.postMessage({
      type: "result",
      result: {
        stdout,
        stderr,
        samples: outcomes,
        ...result,
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      },
    });
  const bounded = (value, maximum = LIMIT) => {
    const bytes = encoder.encode(String(value));
    return bytes.length <= maximum
      ? String(value)
      : new TextDecoder().decode(bytes.subarray(0, maximum), { stream: true });
  };
  const diagnostic = (message) => {
    const addition = bounded("\n" + message, 2048);
    stdout = bounded(
      stdout,
      Math.max(0, LIMIT - encoder.encode(stderr + addition).length),
    );
    stderr = bounded(stderr + addition, LIMIT - encoder.encode(stdout).length);
  };
  const append = (out, err) => {
    const remaining = LIMIT - encoder.encode(stdout + stderr).length;
    const output = bounded(out, Math.max(0, remaining));
    const diagnostic = bounded(
      err,
      Math.max(0, remaining - encoder.encode(output).length),
    );
    const overflow = output !== out || diagnostic !== err;
    stdout += output;
    stderr += diagnostic;
    return overflow;
  };
  try {
    if (
      !job ||
      job.language !== "java" ||
      !["PROGRAM", "SAMPLES"].includes(job.mode) ||
      typeof job.code !== "string" ||
      job.code.length > 100000 ||
      typeof job.stdin !== "string" ||
      encoder.encode(job.stdin).length > LIMIT
    )
      throw new Error("Invalid Java practice request.");
    const samples =
      job.mode === "SAMPLES" ? job.samples : [{ input: job.stdin }];
    if (
      !Array.isArray(samples) ||
      samples.length < 1 ||
      samples.length > 8 ||
      samples.some(
        (sample) =>
          typeof sample.input !== "string" ||
          encoder.encode(sample.input).length > LIMIT ||
          (job.mode === "SAMPLES" &&
            (typeof sample.output !== "string" ||
              encoder.encode(sample.output).length > LIMIT)),
      )
    )
      throw new Error("Invalid visible Java samples.");
    const mainClass =
      job.mode === "SAMPLES" ? "Solution" : job.mainClass || "Main";
    if (
      typeof mainClass !== "string" ||
      mainClass.length > 200 ||
      !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(mainClass) ||
      mainClass.split(".").at(-1) === "QuavikBrowserCapture"
    )
      throw new Error(
        "The main class must be a valid Java class name of at most 200 characters.",
      );
    restrictRuntimeRequests();
    importScripts(JAVA_SDK);
    await cheerpjInit({
      version: 21,
      status: "none",
      clipboardMode: "java",
      execCallback: () => {
        throw new Error("External processes are disabled in browser practice.");
      },
    });
    // Compile the trusted helper before starting the single library thread.
    cheerpOSAddStringFile("/str/QuavikBrowserCapture.java", CAPTURE_SOURCE);
    const helperExit = await cheerpjRunMain(
      "com.sun.tools.javac.Main",
      "",
      "-proc:none",
      "--release",
      "21",
      "-d",
      "/files/quavik-harness",
      "/str/QuavikBrowserCapture.java",
    );
    if (helperExit !== 0)
      throw new Error("The trusted Java capture harness could not initialize.");
    const library = await cheerpjRunLibrary("/files/quavik-harness");
    const Capture = await library.QuavikBrowserCapture;
    const Files = await library.java.nio.file.Files;
    const Paths = await library.java.nio.file.Paths;
    const path = (name) => Paths.get(`/files/quavik-result/${name}`);
    const read = async (name) =>
      String(await Files.readString(await path(name)));
    const clear = async () => {
      for (const name of ["stdout", "stderr", "actual", "status", "limited"])
        await Files.deleteIfExists(await path(name));
    };
    // Learner classes never share the trusted helper's class loader.
    const sourcePath = `/str/${mainClass.split(".").at(-1)}.java`;
    cheerpOSAddStringFile(sourcePath, job.code);
    await clear();
    await Capture.perform("compile", sourcePath);
    const compileStatus = await read("status");
    const compileOverflow = append(await read("stdout"), await read("stderr"));
    if (compileOverflow || (await read("limited")) === "true") {
      diagnostic("Compilation output exceeded the 32 KiB limit.");
      emit({ status: "OUTPUT_LIMIT" });
      return;
    }
    if (compileStatus !== "0") {
      emit({ status: "COMPILE_ERROR" });
      return;
    }
    // The parent's short execution watchdog starts only after JDK and compilation setup.
    ready = true;
    self.postMessage({ type: "ready" });
    const start = performance.now();
    let sampleBytes = 0;
    for (const sample of samples) {
      await clear();
      cheerpOSAddStringFile("/str/quavik-input.txt", sample.input);
      await Capture.perform(
        job.mode === "SAMPLES" ? "samples" : "program",
        mainClass,
      );
      const status = await read("status");
      const limited = (await read("limited")) === "true";
      const overflow = append(await read("stdout"), await read("stderr"));
      if (status !== "0" || limited || overflow) {
        if (limited || overflow)
          diagnostic("Local output exceeded the 32 KiB limit.");
        emit({
          status: limited || overflow ? "OUTPUT_LIMIT" : "RUNTIME_ERROR",
          durationMs: Math.round(performance.now() - start),
        });
        return;
      }
      if (job.mode === "SAMPLES") {
        const actual = await read("actual");
        sampleBytes += encoder.encode(actual).length;
        if (sampleBytes > LIMIT) {
          diagnostic("Visible sample output exceeded the 32 KiB limit.");
          emit({ status: "OUTPUT_LIMIT" });
          return;
        }
        const normalize = (value) => value.replace(/\r\n/g, "\n").trimEnd();
        outcomes.push({
          input: sample.input,
          expected: sample.output,
          actual,
          passed: normalize(actual) === normalize(sample.output),
        });
      }
    }
    emit({
      status:
        job.mode === "SAMPLES"
          ? outcomes.every((sample) => sample.passed)
            ? "SAMPLES_PASSED"
            : "WRONG_ANSWER"
          : "FINISHED",
      durationMs: Math.round(performance.now() - start),
    });
  } catch (failure) {
    const message =
      failure instanceof Error ? failure.message : String(failure);
    diagnostic(message);
    emit({ status: ready ? "RUNTIME_ERROR" : "UNAVAILABLE" });
  }
};
