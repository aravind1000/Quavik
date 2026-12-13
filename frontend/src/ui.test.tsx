import { describe, expect, it, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Markdown, SessionContext, useSessionDraft, useUnsaved } from "./ui";
import type { User } from "./types";
describe("private learning UI boundaries", () => {
  beforeEach(() => {
    cleanup();
    sessionStorage.clear();
  });
  it("downloads without a leave-page prompt while still protecting unsaved navigation", () => {
    function DirtyPage() {
      useUnsaved(true);
      return (
        <>
          <a href="blob:private-study-calendar" download="study-plan.ics">
            Download private calendar
          </a>
          <a href="/dashboard">Leave planner</a>
        </>
      );
    }
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      render(<DirtyPage />);
      let blocked: boolean | undefined;
      screen
        .getByRole("link", { name: "Download private calendar" })
        .addEventListener("click", (event) => {
          blocked = event.defaultPrevented;
          event.preventDefault(); // jsdom does not perform file downloads.
        });
      fireEvent.click(
        screen.getByRole("link", { name: "Download private calendar" }),
      );
      expect(blocked).toBe(false);
      expect(confirm).not.toHaveBeenCalled();
      expect(
        fireEvent.click(screen.getByRole("link", { name: "Leave planner" })),
      ).toBe(false);
      expect(confirm).toHaveBeenCalledOnce();
      const unload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unload);
      expect(unload.defaultPrevented).toBe(true);
    } finally {
      confirm.mockRestore();
    }
  });
  it("does not render learner supplied raw HTML", () => {
    const { container } = render(
      <Markdown>
        {
          '<img src=x onerror="alert(1)"><script>alert(1)</script>\n\n**A useful thought**'
        }
      </Markdown>,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText("A useful thought")).toBeInTheDocument();
  });
  it("does not embed tracking images from submitted Markdown", () => {
    const { container } = render(
      <Markdown>
        {
          "![private tracking pixel](https://example.invalid/collect?token=private)"
        }
      </Markdown>,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(
      screen.getByText(/Image not embedded: private tracking pixel/),
    ).toBeInTheDocument();
  });
  it("switches a mounted draft to the new account before any private value is persisted", () => {
    const one: User = {
      id: "switch-one",
      email: "one@example.test",
      displayName: "One",
      timezone: "UTC",
      role: "LEARNER",
    };
    const two: User = { ...one, id: "switch-two", email: "two@example.test" };
    function Draft() {
      const [value, setValue] = useSessionDraft("mounted", "");
      return (
        <input
          aria-label="Mounted private draft"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      );
    }
    const view = render(
      <SessionContext.Provider value={{ user: one }}>
        <Draft />
      </SessionContext.Provider>,
    );
    fireEvent.change(screen.getByLabelText("Mounted private draft"), {
      target: { value: "Only account one" },
    });
    view.rerender(
      <SessionContext.Provider value={{ user: two }}>
        <Draft />
      </SessionContext.Provider>,
    );
    expect(screen.getByLabelText("Mounted private draft")).toHaveValue("");
    expect(
      sessionStorage.getItem("workspace-draft:switch-two:mounted"),
    ).not.toContain("Only account one");
    fireEvent.change(screen.getByLabelText("Mounted private draft"), {
      target: { value: "Only account two" },
    });
    view.rerender(
      <SessionContext.Provider value={{ user: one }}>
        <Draft />
      </SessionContext.Provider>,
    );
    expect(screen.getByLabelText("Mounted private draft")).toHaveValue(
      "Only account one",
    );
    expect(
      sessionStorage.getItem("workspace-draft:switch-one:mounted"),
    ).toContain("Only account one");
    expect(
      sessionStorage.getItem("workspace-draft:switch-one:mounted"),
    ).not.toContain("Only account two");
  });
  it("keeps session drafts scoped to the signed-in learner", () => {
    const user = (id: string): User => ({
      id,
      email: id + "@example.test",
      displayName: id,
      timezone: "UTC",
      role: "LEARNER",
    });
    function Draft() {
      const [v, set] = useSessionDraft("note", "");
      return (
        <input
          aria-label="Private draft"
          value={v}
          onChange={(e) => set(e.target.value)}
        />
      );
    }
    const first = render(
      <SessionContext.Provider value={{ user: user("one") }}>
        <Draft />
      </SessionContext.Provider>,
    );
    fireEvent.change(screen.getByLabelText("Private draft"), {
      target: { value: "private to one" },
    });
    first.unmount();
    const second = render(
      <SessionContext.Provider value={{ user: user("two") }}>
        <Draft />
      </SessionContext.Provider>,
    );
    expect(screen.getByLabelText("Private draft")).toHaveValue("");
    second.unmount();
    render(
      <SessionContext.Provider value={{ user: user("one") }}>
        <Draft />
      </SessionContext.Provider>,
    );
    expect(screen.getByLabelText("Private draft")).toHaveValue(
      "private to one",
    );
  });
});
