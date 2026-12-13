import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import {
  LearnerAccount,
  LearnerNavigation,
  learnerRouteTitle,
} from "./learner-navigation";
import { SessionContext, ThemeProvider } from "./ui";
import { api } from "./api";
import type { User } from "./types";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
const learner: User = {
  id: "navigation-owner",
  displayName: "Avery Learner",
  email: "avery@example.test",
  role: "LEARNER",
  timezone: "UTC",
};
const clients: QueryClient[] = [];
function RouteControls() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <div>
      <button
        type="button"
        onClick={() => navigate("/aptitude/logical/sets/logic-one")}
      >
        Open logical set
      </button>
      <button
        type="button"
        onClick={() => navigate("/settings?panel=account#privacy")}
      >
        Change path search and hash
      </button>
      <button type="button" onClick={() => navigate("/settings#preferences")}>
        Change settings hash
      </button>
      <output data-testid="location">
        {location.pathname + location.search + location.hash}
      </output>
    </div>
  );
}
function harness(
  path: string,
  account: User | null,
  client: QueryClient,
  onNavigate: () => void,
  onKeyDown?: () => void,
) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ThemeProvider>
          <SessionContext.Provider value={{ user: account }}>
            <div onKeyDown={onKeyDown}>
              <LearnerNavigation onNavigate={onNavigate} />
              <LearnerAccount onNavigate={onNavigate} />
              <button type="button">Outside control</button>
              <RouteControls />
            </div>
          </SessionContext.Provider>
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function mount(
  path = "/prep",
  account: User | null = learner,
  onKeyDown?: () => void,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  const onNavigate = vi.fn();
  return {
    ...render(harness(path, account, client, onNavigate, onKeyDown)),
    client,
    onNavigate,
  };
}
function panelFor(button: HTMLElement) {
  return document.getElementById(button.getAttribute("aria-controls")!)!;
}
beforeEach(() => {
  localStorage.clear();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue({ planId: "free", planName: "Free" });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

describe("recursive learner navigation", () => {
  it("keeps real destinations in shallow study groups and removes retired options", () => {
    mount();
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    for (const label of [
      "START",
      "PRACTISE",
      "BUILD HABITS",
      "CONNECT",
      "REWARDS",
      "REFERENCE",
      "Practice ground",
    ])
      expect(within(nav).getByRole("button", { name: label })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    expect(
      within(nav).getByRole("button", { name: "Aptitude" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(
      within(nav)
        .getByRole("link", { name: "Community" })
        .closest(".lr-nav-section"),
    ).toHaveAttribute("data-nav-id", "connect");
    for (const [label, href] of [
      ["Launchpad", "/dashboard"],
      ["Learning paths", "/prep"],
      ["DSA", "/dsa"],
      ["SQL", "/sql"],
      ["Incident bay", "/labs"],
      ["Interview Studio", "/interview"],
      ["Study map", "/planner"],
      ["Focus Loft", "/focus"],
      ["Fieldnotes", "/notes"],
      ["Collections", "/lists"],
      ["Milestones", "/milestones"],
      ["Goodies", "/goodies"],
      ["Leaderboard & friends", "/gamification"],
    ])
      expect(within(nav).getByRole("link", { name: label })).toHaveAttribute(
        "href",
        href,
      );
    expect(
      within(nav).getByRole("link", { name: "DSA" }).querySelector("svg"),
    ).toBeNull();
    const destinations = [...nav.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );
    for (const path of [
      "/portfolio",
      "/revision",
      "/code-workspace",
      "/ide",
      "/bug-tracker",
    ])
      expect(destinations).not.toContain(path);
    expect(
      within(nav).queryByRole("link", { name: "My profile" }),
    ).not.toBeInTheDocument();
    expect(within(nav).queryByRole("tree")).not.toBeInTheDocument();
  });

  it("opens every active ancestor after navigation and supports hidden inert disclosures", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Open logical set" }));
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    await waitFor(() =>
      expect(
        within(nav).getByRole("link", { name: "Logical" }),
      ).toHaveAttribute("aria-current", "page"),
    );
    for (const label of ["PRACTISE", "Practice ground", "Aptitude"]) {
      const button = within(nav).getByRole("button", { name: label });
      expect(button).toHaveAttribute("aria-expanded", "true");
      expect(button.parentElement).toHaveClass("is-active-ancestor");
    }
    expect(nav.querySelectorAll("a[aria-current=page]")).toHaveLength(1);
    const aptitude = within(nav).getByRole("button", { name: "Aptitude" });
    fireEvent.click(aptitude);
    const panel = panelFor(aptitude);
    expect(panel).toHaveAttribute("hidden");
    expect(panel).toHaveAttribute("inert");
    expect(
      within(nav).queryByRole("link", { name: "Logical" }),
    ).not.toBeInTheDocument();
    aptitude.focus();
    fireEvent.keyDown(aptitude, { key: "ArrowRight" });
    expect(
      within(nav).getByRole("link", { name: "Quantitative" }),
    ).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("link", { name: "Quantitative" }), {
      key: "ArrowLeft",
    });
    expect(aptitude).toHaveFocus();
    expect(panel).toHaveAttribute("hidden");
  });

  it.each([
    ["/interview", "Interview Studio"],
    ["/planner", "Study map"],
    ["/practice/dsa", "DSA"],
    ["/content/sql-quiet-customers", "SQL"],
  ])("selects exactly one current leaf for %s", (path, label) => {
    mount(path);
    const nav = screen.getByRole("navigation", { name: "Workspace" });
    expect(nav.querySelectorAll("a[aria-current=page]")).toHaveLength(1);
    expect(within(nav).getByRole("link", { name: label })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(learnerRouteTitle(path)).toBe(label);
  });

  it("shows the administrator destination only for an administrator", () => {
    const first = mount();
    expect(
      screen.queryByRole("link", { name: "Content admin" }),
    ).not.toBeInTheDocument();
    first.unmount();
    mount("/prep", { ...learner, role: "ADMIN" });
    expect(screen.getByRole("link", { name: "Content admin" })).toHaveAttribute(
      "href",
      "/admin",
    );
  });
});

describe("account flyout", () => {
  it.each([
    { plan: { planId: "free", planName: "Free" }, expected: "Free" },
    {
      plan: {
        planId: "free",
        planName: "Free",
        ownedProductIds: ["incident-pack"],
      },
      expected: "Free",
    },
    {
      plan: { planId: "quavik-plus", planName: "Quavik Plus" },
      expected: "Quavik Plus",
    },
    {
      plan: { planId: "quavik-max", planName: "Quavik Max" },
      expected: "Quavik Max",
    },
    {
      plan: { planId: "future", planName: "Free" },
      expected: "Plan unavailable",
    },
    {
      plan: { planId: "free", planName: "Quavik Max" },
      expected: "Plan unavailable",
    },
    { plan: [], expected: "Plan unavailable" },
  ])(
    "shows $expected only from the account's confirmed plan response",
    async ({ plan, expected }) => {
      vi.mocked(api).mockResolvedValue(plan);
      mount();
      const trigger = screen.getByRole("button", { name: "Account options" });
      await waitFor(() =>
        expect(trigger.querySelector(".lr-account-plan")).toHaveTextContent(
          expected,
        ),
      );
      expect(api).toHaveBeenCalledWith("/plans/me");
      expect(trigger).not.toHaveTextContent("Personal workspace");
    },
  );

  it("does not call failed plan loading Free or imply an admin purchased a paid plan", async () => {
    vi.mocked(api).mockRejectedValue(new Error("Billing unavailable"));
    const page = mount();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Account options" }),
      ).toHaveTextContent("Plan unavailable"),
    );
    expect(
      screen.getByRole("button", { name: "Account options" }),
    ).not.toHaveTextContent("Free");
    page.unmount();
    vi.mocked(api).mockResolvedValue({ planId: "free", planName: "Free" });
    mount("/prep", { ...learner, id: "administrator", role: "ADMIN" });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Account options" }),
      ).toHaveTextContent("Free"),
    );
  });

  it("never displays the previous account's paid plan while the next account is loading", async () => {
    let release!: (value: unknown) => void;
    vi.mocked(api)
      .mockResolvedValueOnce({ planId: "quavik-plus", planName: "Quavik Plus" })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      );
    const page = mount();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Account options" }),
      ).toHaveTextContent("Quavik Plus"),
    );
    page.rerender(
      harness(
        "/prep",
        { ...learner, id: "next-account" },
        page.client,
        page.onNavigate,
      ),
    );
    const trigger = screen.getByRole("button", { name: "Account options" });
    expect(trigger).toHaveTextContent("Checking plan");
    expect(trigger).not.toHaveTextContent("Quavik Plus");
    expect(trigger).not.toHaveTextContent("Free");
    await act(async () => release({ planId: "free", planName: "Free" }));
    await waitFor(() => expect(trigger).toHaveTextContent("Free"));
  });

  it("keeps an internal focus transition open until its click commits and dismisses only genuine focus departure", async () => {
    mount();
    const trigger = screen.getByRole("button", { name: "Account options" });
    fireEvent.click(trigger);
    const parent = screen.getByRole("region", { name: "Account options" });
    const profile = within(parent).getByRole("link", { name: "Profile" });
    const theme = within(parent).getByRole("switch", {
      name: "Dark theme",
    });
    expect(profile).toHaveFocus();
    await act(async () => {
      profile.blur();
      fireEvent.blur(profile, { relatedTarget: theme });
      await Promise.resolve();
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(parent).toBeVisible();
    theme.focus();
    fireEvent.click(theme);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("learning-theme")).toBe("light");
    const account = within(parent).getByRole("button", { name: "Account" });
    fireEvent.blur(theme, { relatedTarget: account });
    account.focus();
    fireEvent.click(account);
    expect(
      screen.getByRole("region", { name: "Account settings" }),
    ).toBeVisible();
    act(() => {
      screen.getByRole("link", { name: "Overview" }).blur();
    });
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false"),
    );
  });

  it("dismisses the submenu first, restores focus, and preserves real settings destinations", async () => {
    const bubbled = vi.fn();
    mount("/prep", learner, bubbled);
    const trigger = screen.getByRole("button", { name: "Account options" });
    expect(trigger).toHaveTextContent("Avery Learner");
    await waitFor(() => expect(trigger).toHaveTextContent("Free"));
    expect(trigger).toHaveAccessibleDescription(/Avery Learner\s*Free/);
    expect(trigger.querySelector(":scope > svg")).toBeNull();
    expect(
      screen.getByRole("link", { name: "View Quavik plans" }),
    ).toHaveAttribute("href", "/pricing");
    expect(
      screen.getByRole("link", { name: "View Quavik plans" }),
    ).toHaveTextContent("Plans");
    fireEvent.click(trigger);
    const parent = screen.getByRole("region", { name: "Account options" });
    expect(within(parent).getByRole("link", { name: "Profile" })).toHaveFocus();
    const account = within(parent).getByRole("button", { name: "Account" });
    account.focus();
    fireEvent.keyDown(account, { key: "ArrowRight" });
    const child = screen.getByRole("region", { name: "Account settings" });
    const overview = within(child).getByRole("link", { name: "Overview" });
    expect(overview).toHaveFocus();
    for (const [label, hash] of [
      ["Overview", "overview"],
      ["Preferences", "preferences"],
      ["Learning data", "learning-data"],
      ["Privacy", "privacy"],
    ]) {
      const link = within(child).getByRole("link", { name: label });
      expect(link).toHaveAttribute("href", `/settings#${hash}`);
      expect(link.querySelector("svg")).toHaveAttribute("stroke-width", "1.5");
    }
    account.focus();
    fireEvent.keyDown(account, { key: "ArrowRight" });
    expect(overview).toHaveFocus();
    const before = bubbled.mock.calls.length;
    fireEvent.keyDown(overview, { key: "Escape" });
    expect(account).toHaveFocus();
    expect(
      screen.queryByRole("region", { name: "Account settings" }),
    ).not.toBeInTheDocument();
    expect(parent).toBeVisible();
    expect(bubbled).toHaveBeenCalledTimes(before);
    fireEvent.keyDown(account, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "Account options" }),
    ).not.toBeInTheDocument();
  });

  it("closes after outside interaction, navigation, hash changes and account switching", async () => {
    const page = mount("/settings");
    const trigger = screen.getByRole("button", { name: "Account options" });
    fireEvent.click(trigger);
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Outside control" }),
    );
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("link", { name: "Privacy" }));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/settings#privacy",
    );
    expect(page.onNavigate).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    fireEvent.click(
      screen.getByRole("button", { name: "Change path search and hash" }),
    );
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false"),
    );
    fireEvent.click(trigger);
    fireEvent.click(
      screen.getByRole("button", { name: "Change settings hash" }),
    );
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false"),
    );
    fireEvent.click(trigger);
    page.rerender(
      harness(
        "/settings",
        { ...learner, id: "different-owner", displayName: "Different owner" },
        page.client,
        page.onNavigate,
      ),
    );
    expect(
      screen.queryByRole("region", { name: "Account options" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Account options" }),
    ).toHaveTextContent("Different owner");
  });

  it("opens private AI credits from Account and closes the account popover", async () => {
    const page = mount();
    fireEvent.click(screen.getByRole("button", { name: "Account options" }));
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    const link = screen.getByRole("link", { name: "AI credits" });
    expect(link).toHaveAttribute("href", "/interview?studio=credits");
    fireEvent.click(link);
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/interview?studio=credits",
    );
    expect(page.onNavigate).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Account options" }),
      ).toHaveAttribute("aria-expanded", "false"),
    );
  });
  it("offers honest guest actions and changes actual persisted theme state", () => {
    mount("/prep", null);
    fireEvent.click(screen.getByRole("button", { name: "Account options" }));
    const parent = screen.getByRole("region", { name: "Account options" });
    expect(within(parent).getByRole("link", { name: "Sign in" })).toHaveFocus();
    expect(
      within(parent).getByRole("link", { name: "Create account" }),
    ).toHaveAttribute("href", "/register");
    expect(
      within(parent).getByRole("link", { name: "Troubleshooting" }),
    ).toHaveAttribute("href", "/support");
    expect(
      within(parent).getByRole("link", { name: "Updates & events" }),
    ).toHaveAttribute("href", "/events");
    expect(
      within(parent).getByRole("link", { name: "Plans & pricing" }),
    ).toHaveAttribute("href", "/pricing");
    expect(
      within(parent).queryByRole("button", { name: "Account" }),
    ).not.toBeInTheDocument();
    expect(
      within(parent).queryByRole("button", { name: "Sign out" }),
    ).not.toBeInTheDocument();
    const theme = within(parent).getByRole("switch", {
      name: "Dark theme",
    });
    expect(theme).toHaveAttribute("aria-checked", "true");
    fireEvent.click(theme);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("learning-theme")).toBe("light");
    expect(
      within(parent).getByRole("switch", { name: "Dark theme" }),
    ).toHaveAttribute("aria-checked", "false");
  });

  it("runs the actual logout action and keeps a failed logout visible for retry", async () => {
    const page = mount();
    let logouts = 0;
    vi.mocked(api).mockImplementation(async (path) => {
      if (path === "/plans/me") return { planId: "free", planName: "Free" };
      if (path === "/auth/logout") {
        if (++logouts === 1) throw new Error("Sign-out service unavailable.");
        return { message: "Signed out" };
      }
      throw new Error("Unexpected endpoint: " + path);
    });
    fireEvent.click(screen.getByRole("button", { name: "Account options" }));
    const parent = screen.getByRole("region", { name: "Account options" });
    fireEvent.click(within(parent).getByRole("button", { name: "Sign out" }));
    expect(await within(parent).findByRole("alert")).toHaveTextContent(
      "Sign-out service unavailable.",
    );
    expect(api).toHaveBeenCalledWith("/auth/logout", "POST", undefined);
    expect(page.onNavigate).not.toHaveBeenCalled();
    fireEvent.click(within(parent).getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Account options" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      vi.mocked(api).mock.calls.filter(([path]) => path === "/auth/logout"),
    ).toHaveLength(2);
    expect(page.onNavigate).toHaveBeenCalledTimes(1);
  });
});
