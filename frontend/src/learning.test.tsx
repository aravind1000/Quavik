import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { IncidentRoom } from "./learning";
import { SessionContext } from "./ui";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
describe("incident progress hydration", () => {
  it("preserves an explicitly selected investigation step when saved progress arrives later", async () => {
    let release: (response: Response) => void = () => {};
    const pendingProgress = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const response = (body: unknown) => new Response(JSON.stringify(body));
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => {
        if (path.endsWith("/progress")) return pendingProgress;
        if (path.includes("/content/"))
          return Promise.resolve(
            response({
              id: "hydration-incident",
              kind: "INCIDENT",
              title: "A reproducible incident",
              summary: "Synthetic component fixture",
              version: 1,
              access: "FREE",
              topic: "Concurrency",
              minutes: 30,
              difficulty: "Easy",
              body: "## Fictional support ticket\nA synthetic scenario.",
              hintCount: 0,
            }),
          );
        if (path.endsWith("/starter-source"))
          return Promise.resolve(
            response({
              contentId: "hydration-incident",
              version: 1,
              files: [],
              permittedFiles: [],
              executionAvailable: false,
            }),
          );
        if (path.includes("/drafts/"))
          return Promise.resolve(response({ code: "", contentVersion: 1 }));
        return Promise.resolve(response([]));
      }),
    );
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter initialEntries={["/labs/hydration-incident"]}>
          <SessionContext.Provider
            value={{
              user: {
                id: "hydration-owner",
                email: "hydration@example.test",
                displayName: "Hydration Owner",
                timezone: "UTC",
                role: "LEARNER",
              },
            }}
          >
            <Routes>
              <Route path="/labs/:id" element={<IncidentRoom />} />
            </Routes>
          </SessionContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /05.*Fix/ }));
    expect(
      screen.getByRole("heading", {
        name: "A small change. A clear guarantee.",
      }),
    ).toBeInTheDocument();
    await act(async () =>
      release(response({ step: 0, hypothesis: "Previously saved hypothesis" })),
    );
    expect(
      screen.getByRole("heading", {
        name: "A small change. A clear guarantee.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Fictional support ticket" }),
    ).not.toBeInTheDocument();
  });
});
