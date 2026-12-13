import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { api } from "./api";
import { SessionContext } from "./ui";
import {
  GlobalSearch,
  SearchPalette,
  searchHref,
  currentSearchHit,
  type SearchHit,
  type SearchResponse,
} from "./global-search";
import type { User } from "./types";
vi.mock("./api", () => ({ api: vi.fn() }));
const request = vi.mocked(api);
const owner = {
  id: "search-owner",
  displayName: "Learner",
  email: "learner@example.test",
  role: "LEARNER",
  timezone: "UTC",
} as User;
const hit: SearchHit = {
  id: "pair",
  type: "DSA",
  title: "Pair target",
  summary: "Find a pair",
  href: "/content/pair",
  scope: "PUBLIC",
  source: "Quavik",
  subject: "DSA",
  version: 1,
  locked: false,
  external: false,
};
function result(items = [hit], page = 0, hasNext = false): SearchResponse {
  return {
    query: "pair",
    normalizedQuery: "pair",
    type: "ALL",
    page,
    size: 20,
    total: hasNext ? 22 : items.length,
    hasNext,
    authenticated: true,
    items,
    facets: [{ type: "DSA", total: 22 }],
    suggestions: [],
    quickLinks: [],
  };
}
const clients: QueryClient[] = [];
describe("current feature search boundary", () => {
  it.each([
    { type: "CODE", href: "/code-workspace?snippet=private" },
    { type: "BUG", href: "/bug-tracker?bug=private" },
    { type: "INTERVIEW", href: "/interview?legacy=1&session=old" },
    { type: "NOTE", href: "/portfolio" },
  ] as const)("does not resurface retired $type destinations", (retired) => {
    expect(currentSearchHit({ ...hit, ...retired })).toBe(false);
  });
  it("keeps current Gemini sessions and embedded exercise routes", () => {
    expect(
      currentSearchHit({
        ...hit,
        type: "INTERVIEW",
        href: "/interview?session=current",
      }),
    ).toBe(true);
    expect(currentSearchHit({ ...hit, href: "/content/dsa-window-sum" })).toBe(
      true,
    );
  });
});
function Location() {
  const location = useLocation();
  return (
    <output aria-label="Current location">
      {location.pathname + location.search}
    </output>
  );
}
function setup(
  view: "page" | "palette",
  user: User | null = owner,
  href = "/search?q=pair",
  onClose = vi.fn(),
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  const tree = (account: User | null) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[href]}>
        <SessionContext.Provider value={{ user: account }}>
          {view === "page" ? (
            <GlobalSearch />
          ) : (
            <SearchPalette open onClose={onClose} />
          )}
          <Location />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(tree(user)), tree, onClose, client };
}
beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(result());
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.restoreAllMocks();
});
describe("workspace search", () => {
  it("encodes stable query links and bounds Unicode without splitting code points", () => {
    expect(searchHref("  joins & groups\n", "SQL", 2)).toBe(
      "/search?q=joins+%26+groups&type=SQL&page=2",
    );
    const query = new URL(
      "https://quavik.test" + searchHref("🐈".repeat(110)),
    ).searchParams.get("q")!;
    expect(Array.from(query)).toHaveLength(100);
  });
  it("shows navigation without querying for zero or one character, then debounces results", async () => {
    setup("palette");
    expect(screen.getByRole("combobox")).toHaveFocus();
    expect(
      screen.getByRole("link", { name: /DSA practice/ }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "p" } });
    expect(request).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "pair" },
    });
    expect(request).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("option", { name: /Pair target/ }),
    ).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith(
      "/search?q=pair&type=ALL&page=0&size=8",
    );
  });
  it("opens the selected actual link with arrows and Enter, and preserves a navigation veto", async () => {
    request.mockResolvedValue(
      result([
        hit,
        {
          ...hit,
          id: "second",
          title: "Pair boundary",
          href: "/content/second",
        },
      ]),
    );
    const view = setup("palette");
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "pair" } });
    await screen.findByRole("option", { name: /Pair boundary/ });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen.getByRole("option", { name: /Pair boundary/ }),
    ).toHaveAttribute("aria-selected", "true");
    const veto = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("click", veto, true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByLabelText("Current location")).toHaveTextContent(
      "/search?q=pair",
    );
    expect(view.onClose).not.toHaveBeenCalled();
    document.removeEventListener("click", veto, true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByLabelText("Current location")).toHaveTextContent(
      "/content/second",
    );
    expect(view.onClose).toHaveBeenCalledOnce();
  });
  it("closes on cancel and restores the opener on unmount", () => {
    const button = document.createElement("button");
    const header = document.createElement("header");
    const fallback = document.createElement("button");
    fallback.setAttribute("aria-label", "Search all learning");
    header.append(fallback);
    document.body.append(header);
    document.body.append(button);
    button.focus();
    const view = setup("palette");
    fireEvent(
      screen.getByRole("dialog"),
      new Event("cancel", { bubbles: true, cancelable: true }),
    );
    expect(view.onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(button).toHaveFocus();
    button.remove();
    header.remove();
  });
  it.each(["detached", "inert"])(
    "returns to the live header search button when the previous popup opener is %s",
    (state) => {
      const header = document.createElement("header");
      const fallback = document.createElement("button");
      fallback.setAttribute("aria-label", "Search all learning");
      header.append(fallback);
      const popup = document.createElement("section");
      const previous = document.createElement("button");
      previous.textContent = "Close coin overview";
      popup.append(previous);
      document.body.append(header, popup);
      previous.focus();
      const view = setup("palette");
      expect(screen.getByRole("combobox")).toHaveFocus();
      if (state === "detached") popup.remove();
      else popup.setAttribute("inert", "");
      view.unmount();
      expect(fallback).toHaveFocus();
      popup.remove();
      header.remove();
    },
  );
  it("keeps private filters unavailable to visitors and does not query a private URL", () => {
    setup("page", null, "/search?q=secret&type=NOTE");
    expect(
      screen.getByText("Your workspace stays private."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /My notes/ }),
    ).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
  it("resets paging for category selection and requests subsequent pages on the server", async () => {
    request.mockResolvedValue(result([hit], 0, true));
    setup("page");
    await screen.findByRole("link", { name: /Pair target/ });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/search?q=pair&type=ALL&page=1&size=20",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: /SQL/ }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/search?q=pair&type=SQL&page=0&size=20",
      ),
    );
  });
  it("labels upstream premium access separately and renders summaries as text", async () => {
    request.mockResolvedValue(
      result([
        {
          ...hit,
          external: true,
          externalPremium: true,
          href: "https://leetcode.com/problems/two-sum/",
          summary: "<script>private()</script>",
        },
      ]),
    );
    setup("page");
    const link = await screen.findByRole("link", { name: /Pair target/ });
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveTextContent(
      "LeetCode Premium · separate third-party access",
    );
    expect(link.querySelector("script")).toBeNull();
    expect(link).toHaveTextContent("<script>private()</script>");
  });
  it("discards a previous owner's cached private result when the account changes", async () => {
    request.mockResolvedValue(
      result([
        { ...hit, type: "NOTE", scope: "PRIVATE", title: "Only first owner" },
      ]),
    );
    const view = setup("page");
    await screen.findByText("Only first owner");
    request.mockImplementation(() => new Promise(() => {}));
    view.rerender(view.tree({ ...owner, id: "second-owner" }));
    expect(screen.queryByText("Only first owner")).not.toBeInTheDocument();
    expect(screen.getByText("Finding matching content…")).toBeInTheDocument();
  });
  it("offers retry after network failure and never shows a success count for it", async () => {
    request.mockRejectedValueOnce(new Error("Offline"));
    setup("palette");
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "pair" },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Search could not be loaded",
    );
    request.mockResolvedValue(result());
    fireEvent.click(screen.getByRole("button", { name: "Retry search" }));
    expect(
      await screen.findByRole("option", { name: /Pair target/ }),
    ).toBeInTheDocument();
  });
});
