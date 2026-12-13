import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  LocalCodeRunner,
  practiceOrigin,
  type LocalRunResult,
  type LocalRunnerControls,
} from "./local-code-runner";
import { SessionContext } from "./ui";
import type { Config, Example } from "./types";

const jobId = "00000000-0000-4000-8000-000000000001";
const secondJob = "00000000-0000-4000-8000-000000000002";
const appOrigin = "https://app.example.test";
const base = "https://practice.example.test";
const origin = `https://job-${jobId}.practice.example.test`;
const config: Config = {
  name: "Test workspace",
  tagline: "Tests",
  development: true,
  executionAvailable: false,
  paymentAvailable: false,
  price: 19,
  currency: "USD",
};

describe("browser practice origin boundary", () => {
  it.each([
    ["https://app.example.test", "same application hostname"],
    ["https://example.test", "parent of application hostname"],
    ["http://practice.example.test", "HTTP outside localhost"],
    ["http://practice.localhost:5174", "HTTP localhost in production"],
    ["https://learner:secret@practice.example.test", "embedded credentials"],
    ["https://127.0.0.1:5174", "IPv4 literal"],
    ["https://[::1]:5174", "IPv6 literal"],
    ["https://practice.example.test?token=value", "query string"],
    ["https://practice.example.test/path", "path"],
    ["https://practice.example.test#fragment", "fragment"],
  ])("rejects %s (%s)", (value) => {
    expect(() => practiceOrigin(value, jobId, appOrigin)).toThrow();
  });
  it("assigns a distinct hostname per job and permits HTTP only for the separate local practice host", () => {
    expect(practiceOrigin(base, jobId, appOrigin)).toBe(origin);
    expect(practiceOrigin(base, secondJob, appOrigin)).not.toBe(origin);
    expect(
      practiceOrigin(
        "http://practice.localhost:5174",
        jobId,
        "http://127.0.0.1:5173",
        true,
      ),
    ).toBe(`http://job-${jobId}.practice.localhost:5174`);
  });
});

let windows: WeakMap<HTMLIFrameElement, Window>;
let addListener: ReturnType<typeof vi.spyOn>;
let removeListener: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("VITE_PRACTICE_ORIGIN", base);
  vi.spyOn(crypto, "randomUUID").mockReturnValue(jobId);
  windows = new WeakMap();
  // Exercise the transport contract without navigating to a real runtime host.
  const sources = new WeakMap<HTMLIFrameElement, string>();
  vi.spyOn(HTMLIFrameElement.prototype, "src", "set").mockImplementation(
    function (this: HTMLIFrameElement, value: string) {
      sources.set(this, value);
    },
  );
  vi.spyOn(HTMLIFrameElement.prototype, "src", "get").mockImplementation(
    function (this: HTMLIFrameElement) {
      return sources.get(this) ?? "about:blank";
    },
  );
  vi.spyOn(
    HTMLIFrameElement.prototype,
    "contentWindow",
    "get",
  ).mockImplementation(function (this: HTMLIFrameElement) {
    if (!windows.has(this))
      windows.set(this, { postMessage: vi.fn() } as unknown as Window);
    return windows.get(this)!;
  });
  addListener = vi.spyOn(window, "addEventListener");
  removeListener = vi.spyOn(window, "removeEventListener");
});
afterEach(() => {
  cleanup();
  act(() => vi.advanceTimersByTime(1000));
  vi.clearAllTimers();
  document
    .querySelectorAll("iframe[data-practice-runtime]")
    .forEach((frame) => frame.remove());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
function Runner({
  language = "javascript",
  code = "console.log('hello');",
  samples,
  schema,
  children,
}: {
  language?: string;
  code?: string;
  samples?: Example[];
  schema?: string;
  children?: (controls: LocalRunnerControls) => ReactNode;
}) {
  return (
    <SessionContext.Provider value={{ user: null, config }}>
      <LocalCodeRunner
        language={language}
        code={code}
        samples={samples}
        schema={schema}
        children={children}
      />
    </SessionContext.Provider>
  );
}
function startJob() {
  fireEvent.click(screen.getByRole("button", { name: "Run code" }));
  const frame = document.querySelector<HTMLIFrameElement>(
    "iframe[data-practice-runtime]",
  )!;
  expect(frame).not.toBeNull();
  return frame;
}
function send(
  frame: HTMLIFrameElement,
  data: Record<string, unknown>,
  options: { origin?: string; source?: Window } = {},
) {
  const event = new MessageEvent("message", {
    origin: options.origin ?? origin,
    data: { channel: "quavik-practice-v1", ...data },
  });
  Object.defineProperty(event, "source", {
    value: options.source ?? frame.contentWindow,
  });
  fireEvent(window, event);
}
function finish(
  frame: HTMLIFrameElement,
  overrides: Record<string, unknown> = {},
) {
  send(frame, {
    type: "result",
    requestId: jobId,
    result: {
      status: "FINISHED",
      stdout: "actual simulated output",
      stderr: "",
      verified: false,
      provenance: "LOCAL_UNVERIFIED",
      ...overrides,
    },
  });
}
describe("local runner message and lifecycle boundary", () => {
  it("exposes custom controls with the same isolated run, input snapshot, local provenance and cancellation lifecycle", () => {
    const renderControls = vi.fn((controls: LocalRunnerControls) => (
      <article aria-label="Custom runner">
        <label>
          Custom standard input
          <input
            value={controls.stdin}
            onChange={(event) => controls.setStdin(event.target.value)}
          />
        </label>
        <label>
          Custom main class
          <input
            value={controls.effectiveMainClass}
            onChange={(event) => controls.setMainClass(event.target.value)}
          />
        </label>
        <button
          disabled={controls.busy || !controls.available}
          onClick={controls.run}
        >
          Custom run
        </button>
        <button disabled={!controls.busy} onClick={controls.cancel}>
          Custom stop
        </button>
      </article>
    ));
    const latest = () => renderControls.mock.lastCall![0];
    render(
      <Runner language="JAVA" code="package demo; public class Main {}">
        {renderControls}
      </Runner>,
    );
    expect(
      screen.getByRole("article", { name: "Custom runner" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Local code execution" }),
    ).not.toBeInTheDocument();
    expect(latest()).toMatchObject({
      phase: "idle",
      busy: false,
      result: undefined,
      stdin: "",
      mainClass: "",
      effectiveMainClass: "demo.Main",
      normalized: "java",
      supported: true,
      available: true,
      isStale: false,
      runtimeName: "Java 21",
      unavailableReason: null,
    });
    fireEvent.change(screen.getByLabelText("Custom standard input"), {
      target: { value: "captured input" },
    });
    fireEvent.change(screen.getByLabelText("Custom main class"), {
      target: { value: "demo.Alternative" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Custom run" }));
    expect(latest()).toMatchObject({ phase: "loading", busy: true });
    const frame = document.querySelector<HTMLIFrameElement>(
      "iframe[data-practice-runtime]",
    )!;
    expect(frame.src).toBe(origin + "/");
    send(frame, { type: "frame-ready" });
    expect(frame.contentWindow!.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "run",
        job: expect.objectContaining({
          stdin: "captured input",
          mainClass: "demo.Alternative",
        }),
      }),
      origin,
    );
    send(frame, { type: "running", requestId: jobId });
    expect(latest()).toMatchObject({ phase: "running", busy: true });
    finish(frame, { stdout: "local output" });
    expect(latest()).toMatchObject({
      phase: "idle",
      busy: false,
      isStale: false,
      result: {
        stdout: "local output",
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      },
    });
    fireEvent.change(screen.getByLabelText("Custom standard input"), {
      target: { value: "edited input" },
    });
    expect(latest().isStale).toBe(true);
    expect(latest().result?.stdout).toBe("local output");
    act(() => vi.advanceTimersByTime(1000));
    fireEvent.click(screen.getByRole("button", { name: "Custom run" }));
    const secondFrame = document.querySelector<HTMLIFrameElement>(
      "iframe[data-practice-runtime]",
    )!;
    fireEvent.click(screen.getByRole("button", { name: "Custom stop" }));
    expect(latest()).toMatchObject({
      phase: "idle",
      busy: false,
      result: { status: "CANCELLED", provenance: "LOCAL_UNVERIFIED" },
    });
    finish(secondFrame, { stdout: "late output" });
    expect(latest().result?.status).toBe("CANCELLED");
    act(() => vi.advanceTimersByTime(1000));
    expect(document.querySelector("iframe[data-practice-runtime]")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("reports editing-only capability to custom consumers and keeps run unavailable without creating a frame", () => {
    const renderControls = vi.fn((controls: LocalRunnerControls) => (
      <button onClick={controls.run}>Custom run</button>
    ));
    render(
      <Runner language="RUST" code="fn main() {}">
        {renderControls}
      </Runner>,
    );
    expect(renderControls.mock.lastCall![0]).toMatchObject({
      normalized: "rust",
      supported: false,
      available: false,
      runtimeName: "RUST",
      unavailableReason:
        "Syntax editing is available for this language. A compiler runtime is not installed for it.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Custom run" }));
    expect(document.querySelector("iframe[data-practice-runtime]")).toBeNull();
    expect(renderControls.mock.lastCall![0].result).toBeUndefined();
  });
  it("keeps unsupported languages editing-only with no stdin or execution frame", () => {
    render(<Runner language="rust" code="fn main() {}" />);
    expect(screen.getByRole("button", { name: "Run code" })).toBeDisabled();
    expect(
      screen.queryByLabelText("Local standard input"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/A compiler runtime is not installed/),
    ).toBeVisible();
    expect(document.querySelector("iframe")).toBeNull();
  });
  it("creates no execution frame or message listener until an explicit run and sends only to the job origin", () => {
    render(<Runner />);
    expect(document.querySelector("iframe")).toBeNull();
    expect(
      addListener.mock.calls.filter((call: unknown[]) => call[0] === "message"),
    ).toHaveLength(0);
    const frame = startJob();
    expect(frame.src).toBe(origin + "/");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-same-origin");
    expect(frame).toHaveProperty("referrerPolicy", "no-referrer");
    expect(frame.contentWindow!.postMessage).not.toHaveBeenCalled();
    send(frame, { type: "frame-ready" });
    expect(frame.contentWindow!.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: "quavik-practice-v1",
        type: "run",
        requestId: jobId,
        job: expect.objectContaining({
          language: "javascript",
          code: "console.log('hello');",
        }),
      }),
      origin,
    );
  });
  it("ignores forged source, origin, channel and nonce messages", () => {
    render(<Runner />);
    const frame = startJob();
    send(frame, { type: "frame-ready" }, { source: window });
    send(
      frame,
      { type: "frame-ready" },
      { origin: "https://untrusted.example.test" },
    );
    send(frame, { type: "frame-ready", channel: "other-channel" });
    expect(frame.contentWindow!.postMessage).not.toHaveBeenCalled();
    send(frame, { type: "frame-ready" });
    send(frame, { type: "running", requestId: secondJob });
    send(frame, {
      type: "result",
      requestId: secondJob,
      result: {
        status: "FINISHED",
        stdout: "forged output",
        stderr: "",
        verified: false,
        provenance: "LOCAL_UNVERIFIED",
      },
    });
    expect(
      screen.getByRole("button", { name: /Loading runtime/ }),
    ).toBeDisabled();
    expect(screen.queryByText("forged output")).not.toBeInTheDocument();
    send(frame, { type: "running", requestId: jobId });
    expect(screen.getByRole("button", { name: /Running/ })).toBeDisabled();
  });
  it.each([
    { status: "ACCEPTED" },
    { verified: true },
    { provenance: "VERIFIED" },
    { stdout: 42 },
    { stdout: "x".repeat(32769) },
    { stderr: "x".repeat(8193) },
    { samples: [{ input: "x", expected: "x", actual: "x", passed: "true" }] },
  ])("rejects malformed or verification-looking results %#", (invalid) => {
    render(<Runner />);
    const frame = startJob();
    send(frame, { type: "frame-ready" });
    finish(frame, invalid);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Loading runtime/ }),
    ).toBeDisabled();
    expect(document.body.contains(frame)).toBe(true);
  });
  it("shows only explicitly local unverified results and marks them stale after the source changes", () => {
    const view = render(<Runner />);
    const frame = startJob();
    send(frame, { type: "frame-ready" });
    finish(frame, {
      stdout: "<script>learner output</script>",
      durationMs: 21,
    });
    const result = screen.getByRole("status");
    expect(result).toHaveTextContent("FINISHED");
    expect(result).toHaveTextContent("LOCAL_UNVERIFIED");
    expect(result).toHaveTextContent("<script>learner output</script>");
    expect(result.querySelector("script")).toBeNull();
    expect(screen.getByRole("button", { name: "Run code" })).toBeEnabled();
    view.rerender(<Runner code="console.log('changed');" />);
    expect(
      screen.getByText(/Your code or inputs changed after this run/),
    ).toBeVisible();
  });
  it("marks a completed result stale when standard input changes without rerunning or changing the captured input", () => {
    render(<Runner code="console.log(stdin);" />);
    fireEvent.change(screen.getByLabelText("Local standard input"), {
      target: { value: "first input" },
    });
    const frame = startJob();
    send(frame, { type: "frame-ready" });
    expect(frame.contentWindow!.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "run",
        job: expect.objectContaining({ stdin: "first input" }),
      }),
      origin,
    );
    finish(frame, { stdout: "first input" });
    expect(
      screen.queryByText(/Your code or inputs changed/),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Local standard input"), {
      target: { value: "second input" },
    });
    expect(
      screen.getByText(/Your code or inputs changed after this run/),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("first input");
    expect(
      vi
        .mocked(frame.contentWindow!.postMessage)
        .mock.calls.filter(
          (call) => (call[0] as { type?: string }).type === "run",
        ),
    ).toHaveLength(1);
  });
  it("infers a packaged Java entry point, blocks invalid overrides and keeps authored samples on their Solution contract", () => {
    const program =
      "// public class CommentDecoy {}\npackage demo;\npublic class Hello { public static void main(String[] args) {} }";
    const view = render(<Runner language="java" code={program} />);
    expect(screen.getByLabelText("Java main class")).toHaveValue("demo.Hello");
    const frame = startJob();
    send(frame, { type: "frame-ready" });
    expect(frame.contentWindow!.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "run",
        job: expect.objectContaining({
          mode: "PROGRAM",
          mainClass: "demo.Hello",
          code: program,
        }),
      }),
      origin,
    );
    finish(frame);
    act(() => vi.advanceTimersByTime(1000));
    for (const invalid of [
      "../Escape",
      "demo.9Invalid",
      "demo.Main;exit",
      "démø.Main",
      "A".repeat(201),
    ]) {
      fireEvent.change(screen.getByLabelText("Java main class"), {
        target: { value: invalid },
      });
      fireEvent.click(screen.getByRole("button", { name: "Run code" }));
      expect(
        document.querySelector("iframe[data-practice-runtime]"),
      ).toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent("VALIDATION ERROR");
      expect(screen.getByRole("status")).toHaveTextContent(
        "Enter a valid Java main class name",
      );
    }
    const solution =
      "public class Solution { public String solve(String input) { return input; } }";
    view.rerender(
      <Runner
        language="java"
        code={solution}
        samples={[{ input: "visible", output: "visible" }]}
      />,
    );
    expect(screen.queryByLabelText("Java main class")).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Run Samples locally" }),
    );
    const sampleFrame = document.querySelector<HTMLIFrameElement>(
      "iframe[data-practice-runtime]",
    )!;
    send(sampleFrame, { type: "frame-ready" });
    const sampleJob = (
      vi.mocked(sampleFrame.contentWindow!.postMessage).mock.calls[0][0] as {
        job: { mode: string; mainClass?: string; code: string };
      }
    ).job;
    expect(sampleJob.mode).toBe("SAMPLES");
    expect(sampleJob.code).toBe(solution);
    expect(sampleJob.mainClass).toBeUndefined();
  });
  it.each(["cancel", "unmount"] as const)(
    "removes listener, active timer and frame after %s",
    (reason) => {
      const view = render(<Runner />);
      const frame = startJob();
      const receive = addListener.mock.calls.find(
        (call: unknown[]) => call[0] === "message",
      )![1];
      if (reason === "cancel")
        fireEvent.click(screen.getByRole("button", { name: "Stop" }));
      else view.unmount();
      expect(removeListener).toHaveBeenCalledWith("message", receive);
      expect(frame.contentWindow!.postMessage).toHaveBeenCalledWith(
        { channel: "quavik-practice-v1", type: "cancel", requestId: jobId },
        origin,
      );
      expect(document.body.contains(frame)).toBe(true);
      act(() => vi.advanceTimersByTime(1000));
      expect(document.body.contains(frame)).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      if (reason === "cancel") {
        const late: LocalRunResult = {
          status: "FINISHED",
          stdout: "late output",
          stderr: "",
          verified: false,
          provenance: "LOCAL_UNVERIFIED",
        };
        send(frame, { type: "result", requestId: jobId, result: late });
        expect(screen.getByRole("status")).toHaveTextContent("CANCELLED");
        expect(screen.queryByText("late output")).not.toBeInTheDocument();
      }
    },
  );
});
