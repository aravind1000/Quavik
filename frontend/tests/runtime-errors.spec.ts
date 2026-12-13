import { test, expect, type Page } from "@playwright/test";

async function run(page: Page, language: string, code: string) {
  return page.evaluate(
    ({ language, code }) =>
      new Promise<{
        status: string;
        stdout: string;
        stderr: string;
        verified: boolean;
        provenance: string;
      }>((resolve, reject) => {
        const requestId = crypto.randomUUID();
        const origin = `http://job-${requestId}.practice.localhost:5174`;
        const frame = document.createElement("iframe");
        frame.src = origin;
        frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
        frame.hidden = true;
        const timer = setTimeout(() => {
          clean();
          reject(new Error("Runtime response missing"));
        }, 70000);
        function clean() {
          clearTimeout(timer);
          removeEventListener("message", receive);
          frame.remove();
        }
        function receive(event: MessageEvent) {
          if (
            event.origin !== origin ||
            event.source !== frame.contentWindow ||
            event.data?.channel !== "quavik-practice-v1"
          )
            return;
          if (event.data.type === "frame-ready")
            frame.contentWindow!.postMessage(
              {
                channel: "quavik-practice-v1",
                type: "run",
                requestId,
                job: { language, code, stdin: "", mode: "PROGRAM" },
              },
              origin,
            );
          else if (
            event.data.requestId === requestId &&
            event.data.type === "result"
          ) {
            clean();
            resolve(event.data.result);
          }
        }
        addEventListener("message", receive);
        document.body.appendChild(frame);
      }),
    { language, code },
  );
}

test("JavaScript and Python report genuine failures and bounded unfinished work", async ({
  page,
}) => {
  test.setTimeout(150000);
  await page.goto("/");
  for (const [language, code, expected] of [
    ["javascript", "const broken = ;", "COMPILE_ERROR"],
    [
      "javascript",
      "throw new Error('synthetic runtime failure');",
      "RUNTIME_ERROR",
    ],
    ["javascript", "while(true){}", "TIMEOUT"],
    [
      "javascript",
      "Promise.resolve().then(function repeat(){return Promise.resolve().then(repeat);});",
      "TIMEOUT",
    ],
    [
      "javascript",
      "Promise.resolve().then(() => { throw new Error('rejected synthetic promise'); });",
      "RUNTIME_ERROR",
    ],
    [
      "javascript",
      "Promise.resolve().then(() => console.log('async completed'));",
      "FINISHED",
    ],
    ["javascript", "console.log('€'.repeat(12000));", "OUTPUT_LIMIT"],
    ["python", "def broken(:\n pass", "COMPILE_ERROR"],
    [
      "python",
      "raise ValueError('synthetic runtime failure')",
      "RUNTIME_ERROR",
    ],
    ["python", "while True:\n pass", "TIMEOUT"],
  ]) {
    const result = await run(page, language, code);
    expect(result.status, `${language}: ${code}\n${result.stderr}`).toBe(
      expected,
    );
    if (expected === "FINISHED")
      expect(result.stdout).toBe("async completed\n");
    if (expected === "COMPILE_ERROR")
      expect(result.stderr).toContain("SyntaxError");
    if (code.includes("synthetic runtime failure"))
      expect(result.stderr).toContain("synthetic runtime failure");
    if (code.includes("rejected synthetic promise"))
      expect(result.stderr).toContain("rejected synthetic promise");
    expect(result.verified).toBe(false);
    expect(result.provenance).toBe("LOCAL_UNVERIFIED");
    expect(
      new TextEncoder().encode(result.stdout + result.stderr).byteLength,
    ).toBeLessThanOrEqual(32768);
  }
});
