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
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AdminDsaStudio, AdminSqlStudio } from "./admin-dsa";
import { AdminStudio } from "./admin-studio";
import { api, ApiError } from "./api";
import { SessionContext } from "./ui";
import {
  emptyFolder,
  emptyProblem,
  type DsaFolder,
  type DsaProblem,
  type DsaProduct,
  type StudioSubject,
} from "./admin-dsa-model";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: vi.fn(),
}));
vi.mock("./alfa-catalogue", () => ({
  AlfaCatalogue: ({ subject }: { subject: StudioSubject }) => (
    <section aria-label="Alfa metadata catalogue" data-subject={subject}>
      Provider metadata catalogue
    </section>
  ),
}));
const account = {
  id: "dsa-admin-one",
  role: "ADMIN",
  email: "editor@example.test",
  displayName: "Editor",
  timezone: "UTC",
};
const original: DsaProblem = {
  ...emptyProblem(),
  id: "original-arrays",
  source: "ORIGINAL",
  contentId: "dsa-window-sum",
  title: "Original arrays",
  topic: "Arrays",
  version: 3,
  liveVersion: 3,
  publication: "PUBLISHED",
};
const external: DsaProblem = {
  ...emptyProblem(),
  id: "external-hash",
  title: "External hashing",
  url: "https://leetcode.com/problems/two-sum/",
  topic: "Hashing",
  version: 1,
  liveVersion: 1,
  publication: "PUBLISHED",
};
const collection: DsaFolder = {
  ...emptyFolder(),
  slug: "core-practice",
  title: "Core practice",
  summary: "An ordered original practice collection.",
  version: 2,
  liveVersion: 2,
  publication: "PUBLISHED",
  sections: [
    { id: "arrays", title: "Array foundations", problemIds: [original.id] },
    { id: "hashing", title: "Hashing practice", problemIds: [] },
  ],
};
const sqlOriginal: DsaProblem = {
  ...original,
  title: "Original joins",
  topic: "Joins",
  contentId: "sql-delivery-lines",
};
const sqlExternal: DsaProblem = {
  ...external,
  title: "External SQL link",
  topic: "Aggregation",
  externalPremium: true,
  url: "https://leetcode.com/problems/rising-temperature/",
};
const sqlCollection: DsaFolder = {
  ...collection,
  title: "SQL practice",
  sections: [
    { id: "joins", title: "Join foundations", problemIds: [sqlOriginal.id] },
    { id: "aggregation", title: "Aggregation practice", problemIds: [] },
  ],
};
let problems: DsaProblem[],
  folders: DsaFolder[],
  product: DsaProduct,
  sqlProblems: DsaProblem[],
  sqlFolders: DsaFolder[];
let mutation: (path: string, method: string, body: any) => Promise<any>;
function fixture(
  entry = "/admin?section=dsa",
  user = account,
  integrated = false,
  subject: StudioSubject = "DSA",
) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  let currentAccount = user,
    currentSubject = subject;
  const tree = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <SessionContext.Provider value={{ user: currentAccount }}>
          {integrated ? (
            <AdminStudio />
          ) : currentSubject === "SQL" ? (
            <AdminSqlStudio />
          ) : (
            <AdminDsaStudio />
          )}
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return {
    ...view,
    switchAccount: (next: typeof account) => {
      currentAccount = next;
      view.rerender(tree());
    },
    switchSubject: (next: StudioSubject) => {
      currentSubject = next;
      view.rerender(tree());
    },
  };
}
async function ready(entry?: string) {
  const view = fixture(entry);
  await screen.findByText("Original arrays");
  return view;
}
function openProblem(title = "Original arrays") {
  fireEvent.click(screen.getByText(title).closest("button")!);
}
function tab(name: string) {
  fireEvent.click(screen.getByRole("tab", { name }));
}
function field(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label, { exact: true }), {
    target: { value },
  });
}
const writes = () =>
  vi.mocked(api).mock.calls.filter(([, method]) => method && method !== "GET");
beforeEach(() => {
  sessionStorage.clear();
  problems = structuredClone([original, external]);
  folders = structuredClone([collection]);
  sqlProblems = structuredClone([sqlOriginal, sqlExternal]);
  sqlFolders = structuredClone([sqlCollection]);
  product = {
    id: "company-pass",
    title: "Company practice pass",
    priceMinor: 20000,
    currency: "USD",
    editVersion: 4,
    paymentAvailable: false,
  };
  mutation = async (path, method, body) => {
    if (["/admin/dsa/product", "/admin/sql/product"].includes(path)) {
      product = { ...product, ...body, editVersion: product.editVersion + 1 };
      return structuredClone(product);
    }
    if (path.startsWith("/admin/dsa/problems") && !path.endsWith("/import")) {
      const previous = problems.find((item) => item.id === body.id);
      const saved = {
        ...emptyProblem(),
        ...previous,
        ...body,
        version: (previous?.version ?? 0) + 1,
        publication: "DRAFT" as const,
      };
      problems = [...problems.filter((item) => item.id !== saved.id), saved];
      return structuredClone(saved);
    }
    if (path.startsWith("/admin/dsa/folders")) {
      const previous = folders.find((item) => item.slug === body.slug);
      const saved = {
        ...emptyFolder(),
        ...previous,
        ...body,
        version: (previous?.version ?? 0) + 1,
        publication: "DRAFT" as const,
      };
      folders = [...folders.filter((item) => item.slug !== saved.slug), saved];
      return structuredClone(saved);
    }
    if (path.startsWith("/admin/sql/problems") && !path.endsWith("/import")) {
      const previous = sqlProblems.find((item) => item.id === body.id);
      const saved = {
        ...emptyProblem(),
        ...previous,
        ...body,
        version: (previous?.version ?? 0) + 1,
        publication: "DRAFT" as const,
      };
      sqlProblems = [
        ...sqlProblems.filter((item) => item.id !== saved.id),
        saved,
      ];
      return structuredClone(saved);
    }
    if (path.startsWith("/admin/sql/folders")) {
      const previous = sqlFolders.find((item) => item.slug === body.slug);
      const saved = {
        ...emptyFolder(),
        ...previous,
        ...body,
        version: (previous?.version ?? 0) + 1,
        publication: "DRAFT" as const,
      };
      sqlFolders = [
        ...sqlFolders.filter((item) => item.slug !== saved.slug),
        saved,
      ];
      return structuredClone(saved);
    }
    throw new Error(`Unexpected mutation ${method} ${path}`);
  };
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (path, method = "GET", body) => {
      if (method !== "GET") return mutation(path, method, body);
      if (path === "/admin/dsa/problems")
        return structuredClone({ items: problems });
      if (path === "/admin/dsa/folders")
        return structuredClone({ items: folders });
      if (path === "/admin/sql/problems")
        return structuredClone({ items: sqlProblems });
      if (path === "/admin/sql/folders")
        return structuredClone({ items: sqlFolders });
      if (["/admin/dsa/product", "/admin/sql/product"].includes(path))
        return structuredClone(product);
      if (["/admin/dsa/source", "/admin/sql/source"].includes(path))
        return {
          status: "UNAVAILABLE",
          message: "No authorized remote source is configured.",
          manualImportAvailable: true,
        };
      if (path === "/catalogue?kind=DSA&size=100")
        return { items: [{ id: "dsa-window-sum", title: "Window sum" }] };
      if (path === "/admin/dsa/folders/core-practice/preview")
        return {
          ...collection,
          sections: collection.sections.map((section) => ({
            ...section,
            problems: problems.filter((item) =>
              section.problemIds.includes(item.id),
            ),
          })),
        };
      if (path === "/catalogue?kind=SQL&size=100")
        return {
          items: [{ id: sqlOriginal.contentId, title: "Delivery lines SQL" }],
        };
      if (path === "/admin/sql/folders/core-practice/preview")
        return {
          ...sqlCollection,
          sections: sqlCollection.sections.map((section) => ({
            ...section,
            problems: sqlProblems.filter((item) =>
              section.problemIds.includes(item.id),
            ),
          })),
        };
      throw new Error(`Unexpected GET ${path}`);
    });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DSA administration studio", () => {
  it("filters real problem records, supports keyboard tabs and passes the subject to the provider catalogue", async () => {
    await ready();
    expect(
      screen.getByLabelText("DSA administration counts"),
    ).toHaveTextContent("Problem records2");
    field("Search DSA problems", "hashing");
    expect(screen.queryByText("Original arrays")).not.toBeInTheDocument();
    expect(screen.getByText("External hashing")).toBeInTheDocument();
    field("Filter problem source", "ORIGINAL");
    expect(screen.getByText("No matching problem records")).toBeInTheDocument();
    const problemsTab = screen.getByRole("tab", { name: "Problems" });
    problemsTab.focus();
    fireEvent.keyDown(problemsTab, { key: "End" });
    expect(screen.getByRole("tab", { name: "Import sources" })).toHaveFocus();
    expect(screen.getByLabelText("Alfa metadata catalogue")).toHaveAttribute(
      "data-subject",
      "DSA",
    );
    expect(writes()).toHaveLength(0);
  });
  it("saves metadata with a version snapshot and does not publish it implicitly", async () => {
    await ready();
    openProblem();
    field("Problem title", "Revised arrays");
    expect(
      screen.getByRole("button", { name: "Publish problem" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save problem draft" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "/admin/dsa/problems/original-arrays",
      "PUT",
      {
        id: original.id,
        source: "ORIGINAL",
        contentId: "dsa-window-sum",
        url: null,
        externalPremium: false,
        title: "Revised arrays",
        topic: "Arrays",
        difficulty: "Easy",
        minutes: 20,
        expectedVersion: 3,
      },
    ]);
    await waitFor(() =>
      expect(screen.getByLabelText("Problem title")).toHaveValue(
        "Revised arrays",
      ),
    );
    expect(writes().some(([path]) => path.endsWith("/publish"))).toBe(false);
  });
  it("keeps session drafts between record switches and refuses invalid persisted structures", async () => {
    await ready();
    openProblem();
    field("Problem title", "My unsaved metadata");
    openProblem("External hashing");
    openProblem();
    expect(screen.getByLabelText("Problem title")).toHaveValue(
      "My unsaved metadata",
    );
    cleanup();
    sessionStorage.setItem(
      "admin-dsa:dsa-admin-one:problem:original-arrays",
      JSON.stringify({ draft: { title: "broken" }, baseline: original }),
    );
    await ready();
    openProblem();
    expect(screen.getByLabelText("Problem title")).toHaveValue(original.title);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "stored session draft was invalid or too large",
    );
  });
  it("preserves the current editor when an earlier record save finishes after switching", async () => {
    let resolve!: (value: unknown) => void;
    mutation = () =>
      new Promise((finish) => {
        resolve = finish;
      });
    await ready();
    openProblem();
    field("Problem title", "Saved first record");
    fireEvent.click(screen.getByRole("button", { name: "Save problem draft" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    openProblem("External hashing");
    field("Problem title", "Unsaved second record");
    const saved = {
      ...original,
      title: "Saved first record",
      version: 4,
      publication: "DRAFT" as const,
    };
    problems = [saved, external];
    await act(async () => resolve(saved));
    expect(screen.getByLabelText("Problem title")).toHaveValue(
      "Unsaved second record",
    );
    expect(
      screen.getByRole("heading", { name: "External hashing" }),
    ).toBeInTheDocument();
    expect(
      JSON.parse(
        sessionStorage.getItem(
          "admin-dsa:dsa-admin-one:problem:original-arrays",
        )!,
      ).draft.title,
    ).toBe("Saved first record");
  });
  it("retains edits on a stale conflict and reloads only after explicit confirmation", async () => {
    mutation = async () => {
      problems = [
        { ...original, title: "Another editor's version", version: 4 },
        external,
      ];
      throw new ApiError("A newer version exists.", 409);
    };
    await ready();
    openProblem();
    field("Problem title", "Keep my draft");
    fireEvent.click(screen.getByRole("button", { name: "Save problem draft" }));
    await screen.findByText("A newer saved version exists.");
    expect(screen.getByLabelText("Problem title")).toHaveValue("Keep my draft");
    expect(
      screen.getByRole("button", { name: "Save problem draft" }),
    ).toBeDisabled();
    vi.spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Reload saved edition" }),
    );
    expect(screen.getByLabelText("Problem title")).toHaveValue("Keep my draft");
    fireEvent.click(
      screen.getByRole("button", { name: "Reload saved edition" }),
    );
    expect(screen.getByLabelText("Problem title")).toHaveValue(
      "Another editor's version",
    );
  });
  it("keys the integrated studio to the signed-in administrator", async () => {
    const view = fixture(undefined, account, true);
    await screen.findByText("Original arrays");
    openProblem();
    field("Problem title", "Administrator one's draft");
    view.switchAccount({
      ...account,
      id: "dsa-admin-two",
      email: "second@example.test",
    });
    await waitFor(() =>
      expect(screen.getByText("Original arrays")).toBeInTheDocument(),
    );
    openProblem();
    expect(screen.getByLabelText("Problem title")).toHaveValue(original.title);
    expect(
      sessionStorage.getItem("admin-dsa:dsa-admin-two:problem:original-arrays"),
    ).toBeNull();
  });
  it("bulk-adds only absent problems to an ordered collection draft with compare-and-set", async () => {
    await ready();
    fireEvent.click(screen.getByLabelText("Select all matching problems"));
    field("Target collection", collection.slug);
    field("Target collection section", "hashing");
    fireEvent.click(
      screen.getByRole("button", { name: "Add to collection draft" }),
    );
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "/admin/dsa/folders/core-practice",
      "PUT",
      expect.objectContaining({
        expectedVersion: 2,
        sections: [
          {
            id: "arrays",
            title: "Array foundations",
            problemIds: [original.id],
          },
          {
            id: "hashing",
            title: "Hashing practice",
            problemIds: [external.id],
          },
        ],
      }),
    ]);
    await waitFor(() =>
      expect(
        screen.queryByLabelText("Selected problem actions"),
      ).not.toBeInTheDocument(),
    );
    expect(writes().some(([path]) => path.endsWith("/publish"))).toBe(false);
  });
  it("edits membership order and presents the saved server preview with keyboard dismissal", async () => {
    await ready();
    tab("Collections");
    fireEvent.click(
      screen.getByRole("heading", { name: "Core practice" }).closest("button")!,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview collection" }));
    const modal = await screen.findByRole("dialog", { name: "Core practice" });
    expect(
      within(modal).getByRole("link", { name: "Open original" }),
    ).toHaveAttribute("href", "/content/dsa-window-sum");
    await waitFor(() =>
      expect(
        within(modal).getByRole("button", { name: "Close collection preview" }),
      ).toHaveFocus(),
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Preview collection" }),
      ).toHaveFocus(),
    );
    field("Add problem to section 1", external.id);
    fireEvent.click(screen.getAllByRole("button", { name: "Add problem" })[0]);
    fireEvent.click(
      screen.getByRole("button", { name: "Move External hashing up" }),
    );
    field("Move Original arrays to section", "hashing");
    fireEvent.click(
      screen.getByRole("button", { name: "Save collection draft" }),
    );
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][2]).toMatchObject({
      expectedVersion: 2,
      sections: [
        { id: "arrays", title: "Array foundations", problemIds: [external.id] },
        { id: "hashing", title: "Hashing practice", problemIds: [original.id] },
      ],
    });
  });
  it("returns focus to the preview trigger even when Escape precedes completion of the pending refetch", async () => {
    await ready();
    tab("Collections");
    fireEvent.click(
      screen.getByRole("heading", { name: "Core practice" }).closest("button")!,
    );
    const respond = vi.mocked(api).getMockImplementation()!;
    let loadingPreview = false,
      release!: (value: unknown) => void;
    vi.mocked(api).mockImplementation(async (path, method = "GET", body) => {
      if (path.endsWith("/preview")) loadingPreview = true;
      if (loadingPreview && path === "/admin/dsa/folders" && method === "GET")
        return new Promise((resolve) => {
          release = resolve;
        });
      return respond(path, method, body);
    });
    const trigger = screen.getByRole("button", { name: "Preview collection" });
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole("dialog", { name: "Core practice" });
    await waitFor(() => expect(release).toBeTypeOf("function"));
    expect(trigger).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toBeDisabled();
    await act(async () => {
      loadingPreview = false;
      release({ items: folders });
    });
    await waitFor(() => {
      expect(trigger).toBeEnabled();
      expect(trigger).toHaveFocus();
    });
  });
  it("saves exact server pricing without presenting unconfigured checkout as available", async () => {
    await ready();
    tab("Company pass");
    expect(screen.getByText("Checkout unavailable")).toBeVisible();
    field("One-time price", "19.99");
    field("Company pass currency", "INR");
    fireEvent.click(screen.getByRole("button", { name: "Save company pass" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "/admin/dsa/product",
      "PUT",
      {
        title: product.title,
        priceMinor: 1999,
        currency: "INR",
        expectedVersion: 4,
      },
    ]);
    expect(
      screen.getByText("One-time access. No recurring subscription."),
    ).toBeVisible();
    expect(screen.getByText("Checkout unavailable")).toBeVisible();
  });
  it("requires a successful current metadata preview and never imports unsupported text fields", async () => {
    mutation = async (_path, _method, body) => ({
      dryRun: body.dryRun,
      created: 1,
      updated: 0,
      unchanged: 0,
      items: [
        { id: "leetcode-two-sum", title: "Two sum link", action: "CREATED" },
      ],
    });
    await ready();
    tab("Import sources");
    const item = {
      url: external.url,
      title: "Two sum link",
      topic: "Hashing",
      difficulty: "Easy",
      minutes: 20,
    };
    field(
      "Problem metadata",
      JSON.stringify([{ ...item, solution: "Do not import" }]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    expect(screen.getByRole("alert")).toHaveTextContent("unsupported fields");
    expect(writes()).toHaveLength(0);
    field("Problem metadata", JSON.stringify([item]));
    expect(
      screen.getByRole("button", { name: "Import metadata" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Import metadata" }),
      ).toBeEnabled(),
    );
    expect(writes()[0][2]).toEqual({
      format: "JSON",
      items: [item],
      dryRun: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Import metadata" }));
    await screen.findByText(
      "Metadata import complete. Changed records are drafts; nothing was published automatically.",
    );
    expect(writes()[1][2]).toMatchObject({ dryRun: false });
    field("Problem metadata", JSON.stringify([{ ...item, minutes: 30 }]));
    expect(
      screen.getByRole("button", { name: "Import metadata" }),
    ).toBeDisabled();
  });
});

describe("shared SQL administration studio", () => {
  async function readySql() {
    const view = fixture("/admin?section=sql", account, false, "SQL");
    await screen.findByText("Original joins");
    return view;
  }
  it("uses SQL endpoints and the SQL-only original picker without changing DSA metadata", async () => {
    await readySql();
    expect(screen.getByRole("heading", { name: "SQL Studio" })).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open learner catalogue" }),
    ).toHaveAttribute("href", "/sql");
    expect(
      screen.getByLabelText("SQL administration counts"),
    ).toHaveTextContent("Problem records2");
    openProblem("Original joins");
    await waitFor(() =>
      expect(vi.mocked(api)).toHaveBeenCalledWith(
        "/catalogue?kind=SQL&size=100",
      ),
    );
    expect(screen.getByLabelText("Original content ID")).toHaveAttribute(
      "list",
      "sql-original-items",
    );
    await waitFor(() =>
      expect(
        document.querySelector(
          '#sql-original-items option[value="sql-delivery-lines"]',
        ),
      ).toHaveTextContent("Delivery lines SQL"),
    );
    field("Problem title", "Reviewed joins");
    fireEvent.click(screen.getByRole("button", { name: "Save problem draft" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "/admin/sql/problems/original-arrays",
      "PUT",
      expect.objectContaining({
        contentId: "sql-delivery-lines",
        title: "Reviewed joins",
        externalPremium: false,
        expectedVersion: 3,
      }),
    ]);
    expect(problems[0].title).toBe("Original arrays");
    expect(
      vi
        .mocked(api)
        .mock.calls.some(
          ([path]) =>
            path.startsWith("/admin/dsa") || path.includes("kind=DSA"),
        ),
    ).toBe(false);
  });
  it("isolates new problem drafts, cached records and administrator ownership by subject", async () => {
    const view = await ready();
    fireEvent.click(screen.getByRole("button", { name: "New problem" }));
    field("Problem title", "DSA unsaved new record");
    field("Problem ID", "dsa-new-record");
    view.switchSubject("SQL");
    await screen.findByText("Original joins");
    expect(screen.queryByText("Original arrays")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New problem" }));
    expect(screen.getByLabelText("Problem title")).toHaveValue("");
    field("Problem title", "SQL unsaved new record");
    field("Problem ID", "sql-new-record");
    expect(
      JSON.parse(sessionStorage.getItem("admin-sql:dsa-admin-one:problem:new")!)
        .draft.title,
    ).toBe("SQL unsaved new record");
    view.switchSubject("DSA");
    await screen.findByText("Original arrays");
    fireEvent.click(screen.getByRole("button", { name: "New problem" }));
    expect(screen.getByLabelText("Problem title")).toHaveValue(
      "DSA unsaved new record",
    );
    view.switchSubject("SQL");
    await screen.findByText("Original joins");
    fireEvent.click(screen.getByRole("button", { name: "New problem" }));
    expect(screen.getByLabelText("Problem title")).toHaveValue(
      "SQL unsaved new record",
    );
    view.switchAccount({
      ...account,
      id: "sql-admin-two",
      email: "sql-second@example.test",
    });
    await screen.findByText("Original joins");
    fireEvent.click(screen.getByRole("button", { name: "New problem" }));
    expect(screen.getByLabelText("Problem title")).toHaveValue("");
    expect(
      sessionStorage.getItem("admin-sql:sql-admin-two:problem:new"),
    ).toBeNull();
  });
  it("preserves a SQL edit after a stale conflict and previews only its saved SQL collection", async () => {
    mutation = async () => {
      sqlProblems = [
        { ...sqlOriginal, title: "Latest SQL edition", version: 4 },
        sqlExternal,
      ];
      throw new ApiError("A newer SQL version exists.", 409);
    };
    await readySql();
    openProblem("Original joins");
    field("Problem title", "My unsaved SQL edition");
    fireEvent.click(screen.getByRole("button", { name: "Save problem draft" }));
    await screen.findByText("A newer saved version exists.");
    expect(screen.getByLabelText("Problem title")).toHaveValue(
      "My unsaved SQL edition",
    );
    expect(writes()[0][0]).toBe("/admin/sql/problems/original-arrays");
    expect(
      screen.getByRole("button", { name: "Publish problem" }),
    ).toBeDisabled();
    tab("Collections");
    fireEvent.click(
      screen.getByRole("heading", { name: "SQL practice" }).closest("button")!,
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview collection" }));
    const preview = await screen.findByRole("dialog", { name: "SQL practice" });
    expect(
      within(preview).getByRole("link", { name: "Open original" }),
    ).toHaveAttribute("href", "/content/sql-delivery-lines");
    expect(vi.mocked(api)).toHaveBeenCalledWith(
      "/admin/sql/folders/core-practice/preview",
      "GET",
      undefined,
    );
    expect(
      within(preview).queryByText("Original arrays"),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(preview).getByRole("button", {
          name: "Close collection preview",
        }),
      ).toHaveFocus(),
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    tab("Problems");
    expect(screen.getByLabelText("Problem title")).toHaveValue(
      "My unsaved SQL edition",
    );
  });
  it("bulk-adds SQL memberships with its own edition snapshot and leaves the DSA folder unchanged", async () => {
    await readySql();
    fireEvent.click(screen.getByLabelText("Select all matching problems"));
    field("Target collection", "core-practice");
    field("Target collection section", "aggregation");
    fireEvent.click(
      screen.getByRole("button", { name: "Add to collection draft" }),
    );
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "/admin/sql/folders/core-practice",
      "PUT",
      expect.objectContaining({
        expectedVersion: 2,
        sections: [
          {
            id: "joins",
            title: "Join foundations",
            problemIds: [sqlOriginal.id],
          },
          {
            id: "aggregation",
            title: "Aggregation practice",
            problemIds: [sqlExternal.id],
          },
        ],
      }),
    ]);
    expect(folders[0].sections[1].problemIds).toEqual([]);
  });
  it("uses the shared company-pass product without resetting its configured price", async () => {
    const view = await readySql();
    tab("Company pass");
    expect(screen.getByLabelText("One-time price")).toHaveValue("200.00");
    expect(screen.getByLabelText("Company pass title")).toHaveValue(
      "Company practice pass",
    );
    expect(screen.getByText("Checkout unavailable")).toBeVisible();
    field("One-time price", "219.95");
    fireEvent.click(screen.getByRole("button", { name: "Save company pass" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      "/admin/sql/product",
      "PUT",
      {
        title: "Company practice pass",
        priceMinor: 21995,
        currency: "USD",
        expectedVersion: 4,
      },
    ]);
    await screen.findByText(
      "Company pass pricing saved. Checkout availability is unchanged.",
    );
    view.switchSubject("DSA");
    await screen.findByText("Original arrays");
    tab("Company pass");
    expect(screen.getByLabelText("One-time price")).toHaveValue("219.95");
    expect(product.priceMinor).toBe(21995);
  });
  it("preserves factual premium flags for external SQL links and clears them for original exercises", async () => {
    await readySql();
    openProblem("External SQL link");
    expect(screen.getByLabelText("Requires LeetCode Premium")).toBeChecked();
    field("Problem title", "SQL premium metadata");
    fireEvent.click(screen.getByRole("button", { name: "Save problem draft" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0][2]).toMatchObject({
      externalPremium: true,
      source: "LEETCODE",
      expectedVersion: 1,
    });
    await screen.findByText(
      "Metadata saved as a draft edition. Publish it when it is ready.",
    );
    field("Problem source", "ORIGINAL");
    field("Original content ID", "sql-delivery-lines");
    expect(
      screen.queryByLabelText("Requires LeetCode Premium"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save problem draft" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1][2]).toMatchObject({
      externalPremium: false,
      source: "ORIGINAL",
      url: null,
      expectedVersion: 2,
    });
  });
  it("passes SQL to provider staging and keeps manual import validation and confirmation intact", async () => {
    mutation = async (_path, _method, body) => ({
      dryRun: body.dryRun,
      created: 0,
      updated: 1,
      unchanged: 0,
      items: [
        {
          id: "leetcode-rising-temperature",
          title: "SQL link metadata",
          action: "UPDATED",
        },
      ],
    });
    await readySql();
    tab("Import sources");
    expect(screen.getByLabelText("Alfa metadata catalogue")).toHaveAttribute(
      "data-subject",
      "SQL",
    );
    const item = {
      url: sqlExternal.url,
      title: "SQL link metadata",
      topic: "Aggregation",
      difficulty: "Easy",
      minutes: 20,
      externalPremium: true,
    };
    field("Problem metadata", JSON.stringify([item]));
    expect(
      screen.getByRole("button", { name: "Import metadata" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Preview import" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Import metadata" }),
      ).toBeEnabled(),
    );
    expect(writes()[0]).toEqual([
      "/admin/sql/problems/import",
      "POST",
      { format: "JSON", items: [item], dryRun: true },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Import metadata" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1][2]).toMatchObject({ dryRun: false });
    expect(writes().some(([path]) => path.startsWith("/admin/dsa"))).toBe(
      false,
    );
  });
});
