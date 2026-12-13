import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { DevMail } from "./account";
import { SessionContext } from "./ui";
import type { Config, User } from "./types";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("development mailbox privacy", () => {
  it("never shows the previous account mailbox while the new account loads", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify([
              {
                id: "message-one",
                subject: "Private message for account one",
                body: "single-use-token-for-one",
              },
            ]),
          ),
        )
        .mockImplementationOnce(() => new Promise(() => {})),
    );
    const config: Config = {
      name: "Test workspace",
      tagline: "Test",
      development: true,
      executionAvailable: false,
      paymentAvailable: false,
      price: 19,
      currency: "USD",
    };
    const user = (id: string): User => ({
      id,
      email: id + "@example.test",
      displayName: id,
      role: "LEARNER",
      timezone: "UTC",
    });
    const tree = (id: string) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SessionContext.Provider value={{ user: user(id), config }}>
            <DevMail />
          </SessionContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>
    );
    const view = render(tree("one"));
    await screen.findByText("Private message for account one");
    view.rerender(tree("two"));
    expect(
      screen.queryByText("Private message for account one"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/single-use-token-for-one/),
    ).not.toBeInTheDocument();
    client.clear();
  });
});
