import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { authContinuation, authReturnPath } from "./auth-return";
import { Auth } from "./account";
import { api } from "./api";
vi.mock("./api", () => ({ api: vi.fn() }));
const request = vi.mocked(api);
const invitation = "/friends/invite/" + "a".repeat(43);
function Location() {
  const location = useLocation();
  return (
    <output aria-label="Current location">
      {location.pathname + location.search}
    </output>
  );
}
const clients: QueryClient[] = [];
function setup(next: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter
        initialEntries={["/login?next=" + encodeURIComponent(next)]}
      >
        <Auth mode="login" />
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  request.mockReset();
});
describe("private invitation continuation", () => {
  it("preserves only the exact private AI-credit destination through sign-in", () => {
    expect(authReturnPath("/interview?studio=credits")).toBe(
      "/interview?studio=credits",
    );
    expect(authContinuation("/login", "/interview?studio=credits")).toBe(
      "/login?next=%2Finterview%3Fstudio%3Dcredits",
    );
    for (const path of [
      "/interview?studio=credits&next=//evil.test",
      "/interview?studio=credits#token",
      "/interview?studio=credits\n",
    ])
      expect(authReturnPath(path)).toBe("/dashboard");
  });
  it("allows only a bounded local invitation path", () => {
    expect(authReturnPath(invitation)).toBe(invitation);
    for (const value of [
      null,
      "https://evil.test",
      "//evil.test",
      "/\\evil.test",
      "/friends/invite/short",
      invitation + "?next=//evil.test",
      invitation + "#secret",
      invitation + "\n",
      "/friends/invite/" + "a".repeat(129),
      "%2Ffriends%2Finvite%2F" + "a".repeat(43),
    ])
      expect(authReturnPath(value)).toBe("/dashboard");
  });
  it("carries a valid invitation through verification and discards unsafe next URLs", () => {
    const href = authContinuation("/verify", invitation, "one-use-token");
    const params = new URL("https://quavik.test" + href).searchParams;
    expect(params.get("next")).toBe(invitation);
    expect(params.get("token")).toBe("one-use-token");
    expect(authContinuation("/login", "//evil.test")).toBe("/login");
  });
  it("keeps store sign-in on the exact local store routes", () => {
    expect(authReturnPath("/goodies")).toBe("/goodies");
    expect(authReturnPath("/goodies/orders")).toBe("/goodies/orders");
    expect(authContinuation("/login", "/goodies")).toBe(
      "/login?next=%2Fgoodies",
    );
    for (const value of [
      "/goodies//evil.test",
      "/goodies?next=https://evil.test",
      "/goodies/orders#external",
      "//goodies",
    ])
      expect(authReturnPath(value)).toBe("/dashboard");
  });
  it("preserves only exact local pricing and owner payment-status continuations", () => {
    const order = "018a6d4e-d417-4845-9d44-97e42caa5372";
    const next = `/billing/return?order=${order}`;
    expect(authReturnPath(next)).toBe(next);
    const continuation = authContinuation("/login", next);
    expect(
      new URL("https://quavik.test" + continuation).searchParams.get("next"),
    ).toBe(next);
    expect(authReturnPath("/pricing")).toBe("/pricing");
    expect(authReturnPath("/pricing#company-pass")).toBe(
      "/pricing#company-pass",
    );
    expect(authReturnPath("/billing/return")).toBe("/billing/return");
    for (const value of [
      "/billing/return?order=invalid",
      next + "&status=paid",
      next + "&next=//evil.test",
      next + "#external",
      next + "\n",
      "/billing/return?order=" + order.toUpperCase(),
      "/pricing?next=//evil.test",
      "/pricing#other",
    ])
      expect(authReturnPath(value)).toBe("/dashboard");
  });
  it("returns to an invitation only after successful sign in, preserving signup links", async () => {
    request.mockResolvedValue({ id: "learner" });
    setup(invitation);
    expect(
      screen.getByRole("link", { name: "Create a free account" }),
    ).toHaveAttribute("href", authContinuation("/register", invitation));
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "synthetic@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "SyntheticSignIn!2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(invitation)).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith("/auth/login", "POST", {
      email: "synthetic@example.test",
      password: "SyntheticSignIn!2026",
    });
  });
  it("does not redirect to a supplied external URL after sign in", async () => {
    request.mockResolvedValue({ id: "learner" });
    setup("https://evil.test");
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "synthetic@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "SyntheticSignIn!2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("/dashboard")).toBeInTheDocument();
  });
});
