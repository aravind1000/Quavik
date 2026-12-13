import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { api } from "./api";
import { DsaPracticePage, SqlPracticePage } from "./dsa-practice";
import {
  dsaProblemDestination,
  type DsaFolder,
  type DsaOverview,
  type DsaProblem,
} from "./dsa-types";
import { SessionContext } from "./ui";
import type { User } from "./types";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: vi.fn(),
}));
const original: DsaProblem = {
  id: "original-one",
  contentId: "pair-sum",
  version: 2,
  title: "Find a pair",
  source: "ORIGINAL",
  url: null,
  topic: "Arrays",
  difficulty: "Easy",
  minutes: 20,
  status: "NOT_STARTED",
  verified: false,
  bookmarked: false,
  progressVersion: null,
  versionChanged: false,
};
const external: DsaProblem = {
  ...original,
  id: "external-one",
  title: "A source exercise",
  contentId: null,
  source: "LEETCODE",
  url: "https://leetcode.com/problems/two-sum/",
  topic: "Hashing",
  difficulty: "Medium",
};
const freeFolder: DsaFolder = {
  id: "free-one",
  slug: "foundations",
  title: "Array foundations",
  summary: "An original sequence.",
  company: null,
  access: "FREE",
  illustrative: false,
  version: 1,
  locked: false,
  problemCount: 2,
  completedCount: 0,
};
const paidFolder: DsaFolder = {
  ...freeFolder,
  id: "company-one",
  slug: "company-focus",
  title: "Company focus",
  company: "Example Company",
  access: "COMPANY_PASS",
  locked: true,
  completedCount: null,
};
const overview: DsaOverview = {
  folders: [freeFolder, paidFolder],
  counts: {
    total: 20,
    original: 19,
    external: 1,
    easy: 9,
    medium: 8,
    hard: 3,
    completed: 2,
    selfCompleted: 1,
    verified: 1,
    review: 1,
  },
  source: {
    status: "UNAVAILABLE",
    message: "An approved external feed is not configured.",
  },
  product: {
    id: "company-pass",
    title: "Company pass",
    priceMinor: 2900,
    currency: "USD",
    editVersion: 1,
    paymentAvailable: false,
  },
  companyAccess: false,
  filterOptions: {
    topics: ["Arrays", "Hashing"],
    difficulties: ["Easy", "Medium", "Hard"],
  },
};
const learner: User = {
  id: "dsa-learner",
  email: "learner@example.test",
  displayName: "Learner",
  role: "LEARNER",
  timezone: "UTC",
};
const clients: QueryClient[] = [];
function Location() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname + location.search}
    </output>
  );
}
function mount(path = "/dsa", user: User | null = null, cache?: QueryClient) {
  const client =
    cache ??
    new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <SessionContext.Provider value={{ user }}>
          <Routes>
            <Route path="/dsa" element={<DsaPracticePage />} />
            <Route path="/dsa/folders/:slug" element={<DsaPracticePage />} />
            <Route path="/dsa/companies/:slug" element={<DsaPracticePage />} />
            <Route path="/sql" element={<SqlPracticePage />} />
            <Route path="/practice/sql" element={<SqlPracticePage />} />
            <Route path="/sql/folders/:slug" element={<SqlPracticePage />} />
            <Route path="/sql/companies/:slug" element={<SqlPracticePage />} />
          </Routes>
          <nav aria-label="Test practice switch">
            <Link to="/dsa">Switch to DSA</Link>
            <Link to="/sql">Switch to SQL</Link>
          </nav>
          <Location />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function defaultApi(path: string) {
  if (path === "/dsa/overview") return overview;
  if (path.startsWith("/dsa/problems?"))
    return { items: [original, external], page: 0, size: 10, total: 20 };
  if (path === "/dsa/folders/foundations")
    return {
      ...freeFolder,
      sections: [
        { id: "first", title: "First principles", problems: [external] },
        { id: "second", title: "Pair reasoning", problems: [original] },
      ],
    };
  throw new Error("Unexpected API path " + path);
}
beforeEach(() => {
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path) => defaultApi(path));
});

const sqlOriginal: DsaProblem = {
  ...original,
  id: "original-one",
  contentId: "sql-quiet-customers",
  title: "Customers without orders",
  topic: "Joins",
};
const sqlExternal: DsaProblem = {
  ...external,
  title: "An external SQL exercise",
  url: "https://leetcode.com/problems/combine-two-tables/",
  topic: "Joins",
  externalPremium: true,
};
const sqlFolder: DsaFolder = {
  ...freeFolder,
  title: "SQL foundations",
  summary: "Practice joins and aggregation.",
};
const sqlCompany: DsaFolder = { ...paidFolder, title: "Company SQL practice" };
const sqlOverview: DsaOverview = {
  ...overview,
  folders: [sqlFolder, sqlCompany],
  counts: {
    ...overview.counts,
    total: 8,
    original: 7,
    external: 1,
    easy: 4,
    medium: 3,
    hard: 1,
    completed: 1,
  },
  filterOptions: {
    topics: ["Joins", "Aggregation"],
    difficulties: ["Easy", "Medium", "Hard"],
  },
};
function sqlApi(path: string) {
  if (path === "/sql/overview") return sqlOverview;
  if (path.startsWith("/sql/problems?"))
    return { items: [sqlOriginal, sqlExternal], page: 0, size: 10, total: 8 };
  if (path === "/sql/folders/foundations")
    return {
      ...sqlFolder,
      sections: [
        { id: "join", title: "Joining tables", problems: [sqlExternal] },
        {
          id: "aggregate",
          title: "Filtering results",
          problems: [sqlOriginal],
        },
      ],
    };
  throw new Error("Unexpected SQL path " + path);
}

describe("SQL shares the workspace without sharing subject state", () => {
  it("uses SQL's actual completion union and library distribution without reading DSA statistics", async () => {
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    cache.setQueryData(["dsa", "overview", learner.id], {
      ...overview,
      counts: { ...overview.counts, completed: 18, selfCompleted: 18 },
    });
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/sql/overview"
        ? {
            ...sqlOverview,
            counts: { ...sqlOverview.counts, completed: 2, selfCompleted: 2 },
          }
        : sqlApi(path),
    );
    mount("/sql", learner, cache);
    await screen.findByRole("link", { name: "Customers without orders" });
    const panel = screen.getByRole("region", {
      name: "SQL catalogue and progress",
    });
    const completion = within(panel).getByRole("progressbar", {
      name: "Your completion",
    });
    expect(completion).toHaveAttribute("aria-valuenow", "25");
    expect(completion).toHaveAttribute("aria-valuetext", "2 of 8 complete");
    expect(
      within(panel).getByText("Self-marked").parentElement,
    ).toHaveTextContent(/Self-marked\s*2/);
    expect(within(panel).getByText("Verified").parentElement).toHaveTextContent(
      /Verified\s*1/,
    );
    const library = within(panel).getByLabelText("Library by difficulty");
    for (const [label, value] of [
      ["Easy", 4],
      ["Medium", 3],
      ["Hard", 1],
    ] as const) {
      expect(within(library).getByText(label)).toHaveTextContent(
        new RegExp(label + "\\s*" + value),
      );
    }
    expect(within(library).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "DSA catalogue and progress" }),
    ).not.toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.every(
          ([path, method]) =>
            path.startsWith("/sql/") && (!method || method === "GET"),
        ),
    ).toBe(true);
  });

  it("keeps guest SQL completion private while retaining actual library totals and disabled save controls", async () => {
    vi.mocked(api).mockImplementation(async (path) => sqlApi(path));
    mount("/sql");
    await screen.findByRole("link", { name: "Customers without orders" });
    const panel = screen.getByRole("region", {
      name: "SQL catalogue and progress",
    });
    expect(panel).toHaveTextContent(/In the library\s*8/);
    expect(within(panel).queryByRole("progressbar")).not.toBeInTheDocument();
    for (const label of ["Self-marked", "Verified", "Needs review"]) {
      expect(within(panel).getByText(label).parentElement).toHaveTextContent(
        new RegExp(label + "\\s*—"),
      );
    }
    expect(
      within(panel).getByRole("link", { name: "Sign in to track progress" }),
    ).toHaveAttribute("href", "/login");
    expect(
      screen.getByRole("checkbox", {
        name: "Mark Customers without orders self-completed",
      }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Bookmark Customers without orders" }),
    ).toBeDisabled();
    const resources = screen.getByRole("complementary", {
      name: "SQL practice resources",
    });
    expect(
      within(resources).getByRole("link", { name: "Explore learning packs" }),
    ).toHaveAttribute("href", "/pricing");
    expect(
      screen.queryByRole("complementary", { name: "Company practice" }),
    ).not.toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.every(
          ([path, method]) =>
            path.startsWith("/sql/") && (!method || method === "GET"),
        ),
    ).toBe(true);
  });

  it("reveals SQL views from its collapsed collection navigation without losing URL filters", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path.startsWith("/sql/problems?")
        ? {
            items: [{ ...sqlOriginal, status: "REVIEW" }],
            total: 1,
            page: 0,
            size: 10,
          }
        : sqlApi(path),
    );
    mount("/sql?q=Customers&topic=Joins&difficulty=Easy&status=REVIEW&page=4");
    await screen.findByRole("link", { name: "Customers without orders" });
    await waitFor(() =>
      expect(screen.getByTestId("location")).not.toHaveTextContent("page=4"),
    );
    const tree = screen.getByRole("complementary", { name: "SQL collections" });
    const toggle = within(tree).getByRole("button", { name: "Collections" });
    const navigation = within(tree).getByRole("navigation", { hidden: true });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", navigation.id);
    expect(navigation).toHaveAttribute("hidden");
    expect(navigation).toHaveAttribute("inert");
    expect(
      screen.queryByRole("button", { name: "Company questions" }),
    ).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(navigation).not.toHaveAttribute("hidden");
    expect(navigation).not.toHaveAttribute("inert");
    expect(
      within(navigation).getByRole("link", { name: /SQL foundations/ }),
    ).toHaveAttribute("href", "/sql/folders/foundations");
    fireEvent.click(
      within(navigation).getByRole("button", { name: "Company questions" }),
    );
    const location = screen.getByTestId("location");
    for (const field of [
      "q=Customers",
      "topic=Joins",
      "difficulty=Easy",
      "status=REVIEW",
      "view=companies",
    ]) {
      expect(location).toHaveTextContent(field);
    }
    const search = screen.getByRole("searchbox", {
      name: "Search collections",
    });
    expect(search).toHaveValue("Customers");
    fireEvent.change(search, { target: { value: "" } });
    const company = screen.getByRole("article", {
      name: "Company SQL practice",
    });
    expect(
      within(company).getByRole("link", { name: "Company SQL practice" }),
    ).toHaveAttribute("href", "/sql/companies/company-focus");
    expect(company).toHaveTextContent("Pass required");
    fireEvent.click(
      within(navigation).getByRole("button", { name: "All problems" }),
    );
    expect(
      screen.getByRole("searchbox", { name: "Search SQL problems" }),
    ).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Topic" })).toHaveValue(
      "Joins",
    );
    expect(screen.getByRole("combobox", { name: "Difficulty" })).toHaveValue(
      "Easy",
    );
    expect(screen.getByRole("combobox", { name: "Progress" })).toHaveValue(
      "REVIEW",
    );
    expect(
      vi
        .mocked(api)
        .mock.calls.every(
          ([path, method]) =>
            path.startsWith("/sql/") && (!method || method === "GET"),
        ),
    ).toBe(true);
  });

  it("uses SQL labels and data, links original SQL workspaces, and identifies separate external Premium access", async () => {
    vi.mocked(api).mockImplementation(async (path) => sqlApi(path));
    mount("/practice/sql");
    await screen.findByRole("link", { name: "Customers without orders" });
    expect(
      screen.getByRole("heading", { name: "SQL Practice", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "DSA Practice" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("SQL catalogue and progress"),
    ).toHaveTextContent(/In the library\s*8/);
    expect(
      screen.getByRole("region", { name: "SQL problems" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "SQL pagination" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("searchbox", { name: "Search SQL problems" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Customers without orders" }),
    ).toHaveAttribute("href", "/content/sql-quiet-customers");
    expect(
      screen.getByRole("link", {
        name: "Open An external SQL exercise on LeetCode",
      }),
    ).toHaveAttribute(
      "href",
      "https://leetcode.com/problems/combine-two-tables/",
    );
    expect(
      screen.getByText("LeetCode Premium", {
        exact: false,
        selector: ".dsa-external-premium",
      }),
    ).toHaveAttribute(
      "title",
      expect.stringContaining("Quavik passes do not unlock"),
    );
    expect(
      vi.mocked(api).mock.calls.every(([path]) => path.startsWith("/sql/")),
    ).toBe(true);
  });

  it("does not show DSA or another learner's SQL cache while the SQL request is pending", async () => {
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    const fields = new URLSearchParams({
      q: "",
      topic: "",
      difficulty: "",
      status: "",
      page: "0",
      size: "10",
    }).toString();
    cache.setQueryData(["dsa", "overview", learner.id], overview);
    cache.setQueryData(["dsa", "problems", learner.id, fields], {
      items: [{ ...original, title: "PRIVATE DSA CACHE" }],
      total: 20,
      page: 0,
      size: 10,
    });
    cache.setQueryData(["sql", "overview", "another-owner"], sqlOverview);
    cache.setQueryData(["sql", "problems", "another-owner", fields], {
      items: [{ ...sqlOriginal, title: "ANOTHER OWNER SQL CACHE" }],
      total: 8,
      page: 0,
      size: 10,
    });
    let finish!: (value: unknown) => void;
    vi.mocked(api).mockImplementation((path) =>
      path === "/sql/overview"
        ? Promise.resolve(sqlOverview)
        : new Promise((resolve) => {
            finish = resolve;
          }),
    );
    mount("/sql", learner, cache);
    expect(screen.queryByText("PRIVATE DSA CACHE")).not.toBeInTheDocument();
    expect(
      screen.queryByText("ANOTHER OWNER SQL CACHE"),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    await act(async () =>
      finish({ items: [sqlOriginal], total: 8, page: 0, size: 10 }),
    );
    expect(
      await screen.findByRole("link", { name: "Customers without orders" }),
    ).toBeInTheDocument();
    expect(
      vi.mocked(api).mock.calls.every(([path]) => path.startsWith("/sql/")),
    ).toBe(true);
  });

  it("can navigate from DSA to SQL without carrying the previous subject's rows or collection links", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path.startsWith("/sql/") ? sqlApi(path) : defaultApi(path),
    );
    mount("/dsa", learner);
    await screen.findByRole("link", { name: "Find a pair" });
    fireEvent.click(screen.getByRole("link", { name: "Switch to SQL" }));
    await screen.findByRole("link", { name: "Customers without orders" });
    expect(
      screen.queryByRole("link", { name: "Find a pair" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "SQL Practice" }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(
        screen.getByRole("complementary", { name: "SQL collections" }),
      ).getByRole("button", { name: "Collections" }),
    );
    expect(
      screen.getByRole("link", { name: /SQL foundations/ }),
    ).toHaveAttribute("href", "/sql/folders/foundations");
    fireEvent.click(
      screen.getByRole("button", { name: "Collections", pressed: false }),
    );
    expect(
      screen
        .getByRole("article", { name: "SQL foundations" })
        .querySelector("h2 a"),
    ).toHaveAttribute("href", "/sql/folders/foundations");
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/sql?view=collections",
    );
  });

  it("saves SQL progress and bookmarks to SQL endpoints and never sends a DSA mutation", async () => {
    let problem = { ...sqlOriginal };
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (method === "POST") {
        problem = {
          ...problem,
          status: (body as { status: DsaProblem["status"] }).status,
        };
        return problem;
      }
      if (method === "PUT") {
        problem = {
          ...problem,
          bookmarked: (body as { bookmarked: boolean }).bookmarked,
        };
        return problem;
      }
      if (path === "/sql/overview") return sqlOverview;
      if (path.startsWith("/sql/problems?"))
        return { items: [problem], total: 1, page: 0, size: 10 };
      throw new Error("Unexpected SQL API " + path);
    });
    mount("/sql", learner);
    const checked = await screen.findByRole("checkbox", {
      name: "Mark Customers without orders self-completed",
    });
    fireEvent.click(checked);
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/sql/problems/original-one/progress",
        "POST",
        { status: "SELF_COMPLETED" },
      ),
    );
    await waitFor(() => expect(checked).toBeChecked());
    fireEvent.click(
      screen.getByRole("button", { name: "Bookmark Customers without orders" }),
    );
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/sql/problems/original-one/bookmark",
        "PUT",
        { bookmarked: true },
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Remove bookmark for Customers without orders",
        }),
      ).toHaveAttribute("aria-pressed", "true"),
    );
    expect(
      vi.mocked(api).mock.calls.every(([path]) => path.startsWith("/sql/")),
    ).toBe(true);
    expect(
      screen.queryByText("Verified", { selector: ".dsa-verified" }),
    ).not.toBeInTheDocument();
  });

  it("uses SQL collection URLs and hides cached paid SQL membership after a fresh access check", async () => {
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    cache.setQueryData(["sql", "overview", learner.id], {
      ...sqlOverview,
      companyAccess: true,
      folders: [{ ...sqlCompany, locked: false }],
    });
    cache.setQueryData(["sql", "folder", learner.id, sqlCompany.slug], {
      ...sqlCompany,
      locked: false,
      sections: [
        {
          id: "secret",
          title: "Paid SQL",
          problems: [{ ...sqlOriginal, title: "CACHED PAID SQL" }],
        },
      ],
    });
    let finish!: (value: DsaOverview) => void;
    vi.mocked(api).mockImplementation((path) =>
      path === "/sql/overview"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.reject(new Error("No paid membership before access check")),
    );
    mount("/sql/companies/company-focus", learner, cache);
    expect(screen.queryByText("CACHED PAID SQL")).not.toBeInTheDocument();
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    await act(async () => finish(sqlOverview));
    await screen.findByRole("heading", {
      name: "Go deeper with curated company practice.",
    });
    expect(
      screen.getByRole("link", { name: "All collections" }),
    ).toHaveAttribute("href", "/sql?view=companies");
    expect(
      screen.getByRole("link", { name: "Explore Max company practice" }),
    ).toHaveAttribute("href", "/pricing#company-pass");
    expect(screen.queryByText("CACHED PAID SQL")).not.toBeInTheDocument();
    expect(
      vi.mocked(api).mock.calls.some(([path]) => path.includes("/folders/")),
    ).toBe(false);
  });
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.restoreAllMocks();
});

describe("data-backed DSA practice", () => {
  it("separates recorded completion from the library's difficulty distribution", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/dsa/overview"
        ? {
            ...overview,
            counts: { ...overview.counts, selfCompleted: 2 },
          }
        : defaultApi(path),
    );
    mount("/dsa", learner);
    await screen.findByRole("link", { name: "Find a pair" });
    const panel = screen.getByRole("region", {
      name: "DSA catalogue and progress",
    });
    const completion = within(panel).getByRole("progressbar", {
      name: "Your completion",
    });
    expect(completion).toHaveAttribute("aria-valuenow", "10");
    expect(completion).toHaveAttribute("aria-valuetext", "2 of 20 complete");
    expect(
      within(panel).getByText("Self-marked").parentElement,
    ).toHaveTextContent(/Self-marked\s*2/);
    expect(within(panel).getByText("Verified").parentElement).toHaveTextContent(
      /Verified\s*1/,
    );
    const library = within(panel).getByLabelText("Library by difficulty");
    for (const [label, value] of [
      ["Easy", 9],
      ["Medium", 8],
      ["Hard", 3],
    ] as const) {
      expect(within(library).getByText(label)).toHaveTextContent(
        new RegExp(label + "\\s*" + value),
      );
    }
    expect(within(library).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
  });

  it("searches real company summaries independently of problem filters without exposing membership", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/dsa/overview"
        ? {
            ...overview,
            folders: [
              freeFolder,
              { ...paidFolder, illustrative: true },
              {
                ...freeFolder,
                id: "other-company",
                slug: "other-company",
                title: "Other company practice",
                company: "Another Company",
              },
            ],
          }
        : defaultApi(path),
    );
    mount("/dsa?q=pair&difficulty=Easy");
    await screen.findByRole("link", { name: "Find a pair" });
    const directory = screen.getByRole("region", {
      name: "Company collections",
    });
    const company = within(directory).getByRole("link", {
      name: /Example Company/,
    });
    expect(company).toHaveAttribute("href", "/dsa/companies/company-focus");
    expect(within(directory).getByText("Illustrative")).toBeInTheDocument();
    expect(within(company).getByLabelText("1 collections")).toBeInTheDocument();
    const search = within(directory).getByRole("searchbox", {
      name: "Search company collections",
    });
    fireEvent.change(search, { target: { value: "example" } });
    expect(
      within(directory).getByRole("link", { name: /Example Company/ }),
    ).toBeInTheDocument();
    expect(
      within(directory).queryByRole("link", { name: /Another Company/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("searchbox", { name: "Search DSA problems" }),
    ).toHaveValue("pair");
    expect(screen.getByRole("combobox", { name: "Difficulty" })).toHaveValue(
      "Easy",
    );
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/dsa?q=pair&difficulty=Easy",
    );
    fireEvent.change(search, { target: { value: "no-company-matches" } });
    expect(
      within(directory).getByText("No matching companies. Try another search."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Find a pair" }),
    ).toBeInTheDocument();
    for (const role of ["button", "tab"] as const) {
      expect(
        screen.queryByRole(role, { name: /^(Global|Indian)$/i }),
      ).not.toBeInTheDocument();
    }
    expect(
      vi.mocked(api).mock.calls.some(([path]) => path.includes("/folders/")),
    ).toBe(false);
    expect(
      vi
        .mocked(api)
        .mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
  });

  it("keeps each subject's collection navigation collapsed until explicitly opened", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path.startsWith("/sql/") ? sqlApi(path) : defaultApi(path),
    );
    mount();
    await screen.findByRole("link", { name: "Find a pair" });
    const dsa = screen.getByRole("complementary", { name: "DSA collections" });
    const toggle = within(dsa).getByRole("button", { name: "Collections" });
    const navigation = within(dsa).getByRole("navigation", {
      hidden: true,
    });
    expect(navigation).toHaveAttribute("aria-label", "Collection navigation");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", navigation.id);
    expect(navigation).toHaveAttribute("hidden");
    expect(navigation).toHaveAttribute("inert");
    expect(
      within(dsa).queryByRole("link", { name: /Array foundations/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(navigation).not.toHaveAttribute("hidden");
    expect(navigation).not.toHaveAttribute("inert");
    expect(
      within(navigation).getByRole("link", { name: /Array foundations/ }),
    ).toHaveAttribute("href", "/dsa/folders/foundations");
    fireEvent.click(toggle);
    expect(navigation).toHaveAttribute("hidden");
    fireEvent.click(screen.getByRole("link", { name: "Switch to SQL" }));
    await screen.findByRole("link", { name: "Customers without orders" });
    const sql = screen.getByRole("complementary", { name: "SQL collections" });
    const sqlToggle = within(sql).getByRole("button", { name: "Collections" });
    expect(sqlToggle).toHaveAttribute("aria-expanded", "false");
    expect(
      within(sql).queryByRole("link", { name: /SQL foundations/ }),
    ).not.toBeInTheDocument();
    fireEvent.click(sqlToggle);
    expect(sqlToggle).toHaveAttribute("aria-expanded", "true");
    expect(
      within(sql).getByRole("link", { name: /SQL foundations/ }),
    ).toHaveAttribute("href", "/sql/folders/foundations");
    expect(
      screen.queryByRole("complementary", { name: "Company practice" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("searchbox", { name: "Search company collections" }),
    ).not.toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
  });

  it("uses full-library statistics rather than the current page and provides honest visitor/source links", async () => {
    mount();
    await screen.findByRole("link", { name: "Find a pair" });
    const stats = screen.getByLabelText("DSA catalogue and progress");
    expect(stats).toHaveTextContent(/In the library\s*20/);
    expect(within(stats).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(
      within(stats).getByText("Self-marked").parentElement,
    ).toHaveTextContent(/Self-marked\s*—/);
    expect(screen.getByRole("link", { name: "Find a pair" })).toHaveAttribute(
      "href",
      "/content/pair-sum",
    );
    const source = screen.getByRole("link", {
      name: "Open A source exercise on LeetCode",
    });
    expect(source).toHaveAttribute(
      "href",
      "https://leetcode.com/problems/two-sum/",
    );
    expect(source).toHaveAttribute("rel", "noopener noreferrer");
    expect(
      screen.getByRole("checkbox", { name: "Mark Find a pair self-completed" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("link", { name: /Sign in to track progress/ }),
    ).toHaveAttribute("href", "/login");
    fireEvent.click(screen.getByText("External catalogue availability"));
    expect(
      screen.getByText("An approved external feed is not configured."),
    ).toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.some(([, method]) => method && method !== "GET"),
    ).toBe(false);
  });
  it("keeps filters in the URL, resets pagination and clamps a refreshed page without inventing data", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/dsa/overview"
        ? overview
        : { items: [original], total: 1, size: 10, page: 0 },
    );
    mount("/dsa?q=pair&difficulty=Easy&status=REVIEW&page=8");
    await screen.findByRole("link", { name: "Find a pair" });
    await waitFor(() =>
      expect(screen.getByTestId("location")).not.toHaveTextContent("page=8"),
    );
    expect(
      screen.getByRole("searchbox", { name: "Search DSA problems" }),
    ).toHaveValue("pair");
    fireEvent.change(screen.getByRole("combobox", { name: "Topic" }), {
      target: { value: "Arrays" },
    });
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("topic=Arrays"),
    );
    expect(
      vi
        .mocked(api)
        .mock.calls.some(
          ([path]) =>
            path.includes("q=pair") &&
            path.includes("status=REVIEW") &&
            path.includes("topic=Arrays") &&
            path.includes("page=0"),
        ),
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/dsa");
    expect(
      screen.getByRole("searchbox", { name: "Search DSA problems" }),
    ).toHaveValue("");
  });
  it("preserves authored folder section order and supports a stable section filter", async () => {
    mount("/dsa/folders/foundations");
    const region = await screen.findByRole("region", { name: "DSA problems" });
    const rows = within(region).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("A source exercise");
    expect(rows[2]).toHaveTextContent("Find a pair");
    fireEvent.click(screen.getByRole("button", { name: "Pair reasoning1" }));
    expect(screen.getByTestId("location")).toHaveTextContent("section=second");
    expect(
      within(region).queryByRole("link", { name: /A source exercise/ }),
    ).not.toBeInTheDocument();
    expect(
      within(region).getByRole("link", { name: "Find a pair" }),
    ).toBeInTheDocument();
  });
  it("does not request or expose paid collection membership for an unpaid visitor", async () => {
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    cache.setQueryData(
      ["dsa", "folder", "another-paid-account", paidFolder.slug],
      {
        ...paidFolder,
        sections: [
          {
            id: "secret",
            title: "Private section",
            problems: [{ ...original, title: "PROTECTED MEMBERSHIP" }],
          },
        ],
      },
    );
    mount("/dsa/companies/company-focus", null, cache);
    await screen.findByRole("heading", {
      name: "Go deeper with curated company practice.",
    });
    expect(screen.queryByText("PROTECTED MEMBERSHIP")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "DSA problems" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Explore Max company practice" }),
    ).toHaveAttribute("href", "/pricing#company-pass");
    expect(
      vi
        .mocked(api)
        .mock.calls.some(
          ([path]) =>
            path.includes("/dsa/folders/") || path.startsWith("/dsa/problems?"),
        ),
    ).toBe(false);
  });
  it("hides a former payer's cached collection while a fresh access check is pending and after access is revoked", async () => {
    const cache = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    cache.setQueryData(["dsa", "overview", learner.id], {
      ...overview,
      companyAccess: true,
      folders: [{ ...paidFolder, locked: false }],
    });
    cache.setQueryData(["dsa", "folder", learner.id, paidFolder.slug], {
      ...paidFolder,
      locked: false,
      sections: [
        {
          id: "secret",
          title: "Private section",
          problems: [{ ...original, title: "CACHED PAID MEMBERSHIP" }],
        },
      ],
    });
    let finish!: (value: DsaOverview) => void;
    vi.mocked(api).mockImplementation((path) =>
      path === "/dsa/overview"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.reject(
            new Error(
              "Protected folder must not be requested before access check",
            ),
          ),
    );
    mount("/dsa/companies/company-focus", learner, cache);
    expect(
      screen.queryByText("CACHED PAID MEMBERSHIP"),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    await act(async () => finish(overview));
    await screen.findByRole("heading", {
      name: "Go deeper with curated company practice.",
    });
    expect(
      screen.queryByText("CACHED PAID MEMBERSHIP"),
    ).not.toBeInTheDocument();
    expect(
      vi
        .mocked(api)
        .mock.calls.some(([path]) => path.includes("/dsa/folders/")),
    ).toBe(false);
  });

  it("filters collection progress using current editions and trusted proof, with title-only search matching the generic library", async () => {
    const variants: DsaProblem[] = [
      {
        ...original,
        id: "earlier",
        title: "Earlier self mark",
        status: "SELF_COMPLETED",
        versionChanged: true,
        progressVersion: 1,
      },
      {
        ...original,
        id: "current",
        title: "Current self mark",
        status: "SELF_COMPLETED",
        progressVersion: 2,
      },
      {
        ...original,
        id: "trusted",
        title: "Trusted current acceptance",
        verified: true,
        versionChanged: true,
      },
      { ...original, id: "new", title: "New problem" },
      {
        ...original,
        id: "review",
        title: "Review requested",
        status: "REVIEW",
      },
    ];
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/dsa/overview"
        ? overview
        : {
            ...freeFolder,
            sections: [
              {
                id: "current",
                title: "Version-aware practice",
                problems: variants,
              },
            ],
          },
    );
    mount("/dsa/folders/foundations");
    await screen.findByRole("link", { name: "Earlier self mark" });
    const progress = screen.getByRole("combobox", { name: "Progress" });
    fireEvent.change(progress, { target: { value: "SELF_COMPLETED" } });
    expect(
      screen.getByRole("link", { name: "Current self mark" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Earlier self mark" }),
    ).not.toBeInTheDocument();
    fireEvent.change(progress, { target: { value: "NOT_STARTED" } });
    expect(
      screen.getByRole("link", { name: "Earlier self mark" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "New problem" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Trusted current acceptance" }),
    ).not.toBeInTheDocument();
    fireEvent.change(progress, { target: { value: "VERIFIED" } });
    expect(
      screen.getByRole("link", { name: "Trusted current acceptance" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "New problem" }),
    ).not.toBeInTheDocument();
    fireEvent.change(progress, { target: { value: "" } });
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search DSA problems" }),
      { target: { value: "Arrays" } },
    );
    expect(
      screen.getByRole("heading", { name: "No matching problems" }),
    ).toBeInTheDocument();
  });
  it("persists self-marks and bookmarks through the declared endpoints without inventing verified acceptance", async () => {
    let problem = { ...original };
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (method === "POST") {
        problem = {
          ...problem,
          status: (body as { status: DsaProblem["status"] }).status,
        };
        return problem;
      }
      if (method === "PUT") {
        problem = {
          ...problem,
          bookmarked: (body as { bookmarked: boolean }).bookmarked,
        };
        return problem;
      }
      if (path === "/dsa/overview") return overview;
      return { items: [problem], page: 0, size: 10, total: 1 };
    });
    mount("/dsa", learner);
    const complete = await screen.findByRole("checkbox", {
      name: "Mark Find a pair self-completed",
    });
    fireEvent.click(complete);
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/dsa/problems/original-one/progress",
        "POST",
        { status: "SELF_COMPLETED" },
      ),
    );
    await waitFor(() => expect(complete).toBeChecked());
    expect(
      screen.queryByText("Verified", { selector: ".dsa-verified" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Bookmark Find a pair" }),
    );
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/dsa/problems/original-one/bookmark",
        "PUT",
        { bookmarked: true },
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Remove bookmark for Find a pair" }),
      ).toHaveAttribute("aria-pressed", "true"),
    );
  });
  it("shows failed progress persistence without making the row look completed", async () => {
    vi.mocked(api).mockImplementation(async (path, method) => {
      if (method === "POST") throw new Error("Progress could not be saved.");
      return defaultApi(path);
    });
    mount("/dsa", learner);
    const complete = await screen.findByRole("checkbox", {
      name: "Mark Find a pair self-completed",
    });
    fireEvent.click(complete);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Progress could not be saved.",
    );
    expect(complete).not.toBeChecked();
  });
  it("paginates published collection cards and keeps protected company summaries separate", async () => {
    const folders = Array.from({ length: 7 }, (_, index) => ({
      ...freeFolder,
      id: "folder-" + index,
      slug: "folder-" + index,
      title: "Sequence " + index,
    }));
    vi.mocked(api).mockResolvedValue({
      ...overview,
      folders: [...folders, paidFolder],
    });
    mount("/dsa?view=collections");
    await screen.findByRole("article", { name: "Sequence 0" });
    expect(screen.getAllByRole("article")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByTestId("location")).toHaveTextContent("page=1");
    expect(
      screen.getByRole("article", { name: "Sequence 6" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Company questions" }));
    expect(
      screen.getByRole("article", { name: "Company focus" }),
    ).toHaveTextContent("Pass required");
    expect(
      screen.getByText(/not reports of company interview frequency/),
    ).toBeInTheDocument();
  });
  it("rejects unsafe external metadata destinations and prioritizes the actual source contract", () => {
    for (const url of [
      "javascript:alert(1)",
      "https://leetcode.com.evil.example/problems/a/",
      "https://user:pass@leetcode.com/problems/a/",
      "https://leetcode.com/accounts/login/",
      "http://leetcode.com/problems/a/",
    ]) {
      expect(dsaProblemDestination({ ...external, url })).toBeUndefined();
    }
    expect(
      dsaProblemDestination({ ...original, url: "https://evil.example/" }),
    ).toBe("/content/pair-sum");
  });
});
