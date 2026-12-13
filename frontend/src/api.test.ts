import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
describe("same-origin session transport", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());
  it("sends the server CSRF header and cookies on state-changing requests", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ token: "csrf-value", headerName: "X-CSRF-TOKEN" }),
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "note-1" })));
    vi.stubGlobal("fetch", fetch);
    const { api } = await import("./api");
    await api("/notes", "POST", { contentId: "a", text: "private" });
    expect(fetch.mock.calls[0][0]).toBe("/api/auth/csrf");
    expect(fetch.mock.calls[1][1]).toMatchObject({
      credentials: "same-origin",
      headers: { "X-CSRF-TOKEN": "csrf-value" },
      method: "POST",
    });
  });
  it("always refreshes CSRF before a login after a session was invalidated", async () => {
    const fetch = vi
      .fn()
      .mockImplementation((path: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              path.includes("csrf")
                ? { token: "fresh", headerName: "X-CSRF-TOKEN" }
                : { id: "learner" },
            ),
          ),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const { api } = await import("./api");
    await api("/notes", "POST", {});
    await api("/auth/login", "POST", {
      email: "test@example.test",
      password: "a-safe-test-password",
    });
    expect(
      fetch.mock.calls.filter((c) => c[0] === "/api/auth/csrf"),
    ).toHaveLength(2);
  });
  it("keeps unavailable execution distinct from successful evaluation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              status: "INFRASTRUCTURE_ERROR",
              message: "No evaluator ran.",
            }),
            { status: 503 },
          ),
        ),
      ),
    );
    const { api, ApiError } = await import("./api");
    await expect(api("/attempts")).rejects.toMatchObject({
      status: 503,
      message: "No evaluator ran.",
    });
    await expect(api("/attempts")).rejects.toBeInstanceOf(ApiError);
  });
  it("reports a network error instead of manufacturing data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const { api } = await import("./api");
    await expect(api("/dashboard")).rejects.toMatchObject({ status: 0 });
  });
  it("treats a timed-out mutation as uncertain and never automatically retries it", async () => {
    const fetch = vi
      .fn()
      .mockImplementation((path: string) =>
        path.includes("/csrf")
          ? Promise.resolve(
              new Response(
                JSON.stringify({ token: "csrf", headerName: "X-CSRF-TOKEN" }),
              ),
            )
          : Promise.reject(new DOMException("time limit", "TimeoutError")),
      );
    vi.stubGlobal("fetch", fetch);
    const { api } = await import("./api");
    await expect(
      api("/interviews/sessions/test/answers", "POST", { answer: "private" }),
    ).rejects.toMatchObject({
      status: 0,
      message: expect.stringContaining("may have reached the server"),
    });
    expect(
      fetch.mock.calls.filter((call) => call[0].endsWith("/answers")),
    ).toHaveLength(1);
  });
});
