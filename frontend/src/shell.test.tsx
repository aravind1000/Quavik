import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Shell } from "./App";
import { SessionContext, ThemeProvider } from "./ui";

function renderShell(desktop = true, path = "/unknown-test-route") {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: desktop,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <ThemeProvider>
          <SessionContext.Provider value={{ user: null }}>
            <Shell configError={null} />
          </SessionContext.Provider>
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    return window.setTimeout(() => callback(0), 0);
  });
  vi.stubGlobal("cancelAnimationFrame", (frame: number) =>
    window.clearTimeout(frame),
  );
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    {},
  ] as unknown as DOMRectList);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("workspace navigation controls", () => {
  it("persists desktop visibility with one right-aligned brand-row control", async () => {
    const first = renderShell();
    const hide = screen.getByRole("button", { name: "Hide navigation" });
    expect(hide).toHaveAttribute("aria-controls", "workspace-navigation");
    expect(hide).toHaveAttribute("aria-expanded", "true");
    expect(
      within(
        screen.getByRole("complementary", { name: "Workspace navigation" }),
      ).getByRole("button", { name: "Hide navigation" }),
    ).toBe(hide);
    expect(hide.closest(".sidebar-brand-row")).not.toBeNull();
    hide.focus();
    fireEvent.click(hide);
    const reopen = screen.getByRole("button", { name: "Show navigation" });
    await waitFor(() => expect(reopen).toHaveFocus());
    expect(reopen.closest(".workspace-header-brand")).not.toBeNull();
    expect(reopen).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById("workspace-navigation")).toHaveAttribute(
      "inert",
    );
    expect(localStorage.getItem("quavik-sidebar")).toBe("hidden");
    first.unmount();
    renderShell();
    expect(document.querySelector(".application-shell")).toHaveClass(
      "sidebar-hidden",
    );
    fireEvent.click(screen.getByRole("button", { name: "Show navigation" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Hide navigation" }),
      ).toHaveFocus(),
    );
    expect(document.getElementById("workspace-navigation")).not.toHaveAttribute(
      "aria-hidden",
    );
    expect(localStorage.getItem("quavik-sidebar")).toBe("expanded");
  });
  it("migrates a stored compact preference to expanded navigation and canonicalizes storage", () => {
    localStorage.setItem("quavik-sidebar", "compact");
    renderShell();
    expect(document.querySelector(".application-shell")).toHaveClass(
      "sidebar-expanded",
    );
    expect(localStorage.getItem("quavik-sidebar")).toBe("expanded");
    expect(
      screen.getByRole("button", { name: "Hide navigation" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.queryByRole("button", {
        name: /Collapse navigation|Expand navigation/,
      }),
    ).not.toBeInTheDocument();
  });
  it("preserves a previous-brand sidebar preference under the Quavik key", () => {
    localStorage.setItem("logicrally-sidebar", "hidden");
    renderShell();
    expect(
      screen.getByRole("button", { name: "Show navigation" }),
    ).toBeVisible();
    expect(localStorage.getItem("quavik-sidebar")).toBe("hidden");
    expect(localStorage.getItem("logicrally-sidebar")).toBe("hidden");
  });
  it("keeps the newer Quavik sidebar preference when both brand keys exist", () => {
    localStorage.setItem("logicrally-sidebar", "hidden");
    localStorage.setItem("quavik-sidebar", "expanded");
    renderShell();
    expect(
      screen.getByRole("button", { name: "Hide navigation" }),
    ).toBeVisible();
    expect(localStorage.getItem("quavik-sidebar")).toBe("expanded");
  });
  it("keeps mobile drawer focus trapped and restores its opener on Escape regardless of desktop preference", async () => {
    localStorage.setItem("quavik-sidebar", "hidden");
    renderShell(false);
    const opener = screen.getByRole("button", { name: "Open navigation" });
    expect(opener).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Workspace navigation" });
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Close navigation" }),
      ).toHaveFocus(),
    );
    const links = within(dialog).getAllByRole("link");
    links[0].focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    const account = within(dialog).getByRole("button", {
      name: "Account options",
    });
    expect(
      within(dialog).getByRole("link", { name: /^View Quavik plans$/ }),
    ).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(links[0]).toHaveFocus();
    fireEvent.click(account);
    await waitFor(() =>
      expect(
        within(dialog).getByRole("link", { name: "Sign in" }),
      ).toHaveFocus(),
    );
    fireEvent.keyDown(within(dialog).getByRole("link", { name: "Sign in" }), {
      key: "Escape",
    });
    expect(account).toHaveFocus();
    expect(
      screen.getByRole("dialog", { name: "Workspace navigation" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.getByRole("button", { name: "Open navigation" }),
    ).toHaveFocus();
    expect(document.getElementById("workspace-navigation")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(localStorage.getItem("quavik-sidebar")).toBe("hidden");
  });
});

describe("retired learner routes", () => {
  it.each([
    ["/portfolio", "Portfolio"],
    ["/revision", "Revision"],
    ["/bug-tracker", "Bug tracker"],
    ["/code-workspace", "Code Workspace"],
    ["/ide", "Standalone IDE"],
    ["/share/previously-published", "Shared portfolios"],
    [
      "/interview?legacy=1&session=old-private-session",
      "The earlier interview workspace",
    ],
  ])(
    "explains retirement at %s without mounting an old workspace",
    async (path, title) => {
      renderShell(true, path);
      expect(
        await screen.findByRole("heading", {
          name: `${title} has been retired`,
        }),
      ).toBeVisible();
      expect(
        screen.getByText(/Existing saved records have not been deleted/),
      ).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Open Interview Studio" }),
      ).toHaveAttribute("href", "/interview");
      expect(
        screen.getByRole("link", { name: "Sign in to export your data" }),
      ).toHaveAttribute("href", "/login?next=%2Fsettings%23learning-data");
      expect(document.querySelector(".code-workbench")).toBeNull();
    },
  );
});
