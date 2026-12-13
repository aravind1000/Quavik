import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { Planner } from "./workspace";
import { SessionContext } from "./ui";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("planner preference hydration", () => {
  it("restores saved fields once while preserving an early edit and later edits across refetch", async () => {
    let release: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let plannerCalls = 0;
    const response = (value: unknown) => new Response(JSON.stringify(value));
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => {
        if (path.includes("/planner"))
          return plannerCalls++ === 0
            ? pending
            : Promise.resolve(
                response({
                  tasks: [],
                  days: "1",
                  minutesPerDay: 90,
                  targetDate: "2027-04-01",
                }),
              );
        return Promise.resolve(
          response({ items: [], total: 0, page: 0, size: 100 }),
        );
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SessionContext.Provider
            value={{
              user: {
                id: "planner-owner",
                displayName: "Planner Owner",
                email: "planner@example.test",
                role: "LEARNER",
                timezone: "UTC",
              },
            }}
          >
            <Planner />
          </SessionContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("Minutes per available day"), {
      target: { value: "45" },
    });
    release(
      response({
        tasks: [],
        days: "4",
        minutesPerDay: 60,
        targetDate: "2027-03-11",
      }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Target date")).toHaveValue("2027-03-11"),
    );
    expect(screen.getByLabelText("Minutes per available day")).toHaveValue(45);
    expect(screen.getByRole("button", { name: "Thu" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await client.invalidateQueries();
    expect(screen.getByLabelText("Minutes per available day")).toHaveValue(45);
    expect(screen.getByLabelText("Target date")).toHaveValue("2027-03-11");
    expect(screen.getByRole("button", { name: "Thu" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    client.clear();
  });
});
