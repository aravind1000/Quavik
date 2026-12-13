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
import { AdminStudio } from "./admin-studio";
import { SessionContext } from "./ui";
import { api } from "./api";
import { newContent, type AdminRecord } from "./admin-model";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: vi.fn(),
}));
vi.mock("./code-workbench", () => ({
  CodeWorkbench: ({
    value,
    onChange,
    ariaLabel,
    readOnly,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
    readOnly: boolean;
  }) => (
    <textarea
      aria-label={ariaLabel}
      disabled={readOnly}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock("./local-code-runner", () => ({
  LocalCodeRunner: () => <p>Local runner</p>,
}));

const account = {
  id: "admin-test",
  email: "admin@example.test",
  displayName: "Editor",
  timezone: "Pacific/Kiritimati",
  role: "ADMIN",
};
function renderStudio(section = "content", user = account) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[`/admin?section=${section}`]}>
        <SessionContext.Provider value={{ user }}>
          <AdminStudio />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function lesson(id: string, title: string): AdminRecord {
  return {
    ...newContent(),
    id,
    title,
    topic: "Testing",
    body: "An original explanation.",
    summary: "An original summary.",
    version: 3,
    publication: "PUBLISHED",
    liveVersion: 3,
    sortOrder: 100,
    extension: { keep: "future-fields" },
    solution: "Return the input unchanged.",
    referenceCode:
      "public class Solution { public static String solve(String input) { return input; } }",
    referenceValidated: true,
    examples: [{ input: "sample", output: "sample" }],
  };
}
function openContent(title: string) {
  fireEvent.click(
    screen.getByRole("heading", { level: 3, name: title }).closest("button")!,
  );
}
beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("administration lifecycle", () => {
  it("starts the next content item empty after successful creation and retains an older existing-item draft", async () => {
    const existing = lesson("existing-lesson", "Existing lesson");
    let items = [existing];
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (path === "/admin/content" && (!method || method === "GET"))
        return items;
      if (path === "/admin/content" && method === "POST") {
        const created = {
          ...(body as AdminRecord),
          version: 1,
          publication: "DRAFT",
        };
        items = [...items, created];
        return created;
      }
      return [];
    });
    renderStudio();
    await screen.findByRole("heading", { level: 3, name: "Existing lesson" });
    openContent("Existing lesson");
    fireEvent.change(screen.getByLabelText("Content title"), {
      target: { value: "Existing unsaved work" },
    });
    fireEvent.click(screen.getByRole("button", { name: "New content" }));
    for (const [label, value] of [
      ["Content title", "Created first lesson"],
      ["Stable content ID", "created-first-lesson"],
      ["Topic", "Testing"],
      ["Short summary", "An original short summary"],
      ["Problem / incident statement", "An original explanation"],
      ["Reviewed solution explanation", "Return the input unchanged."],
    ])
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Stable content ID")).toHaveAttribute(
        "readonly",
      ),
    );
    expect(
      sessionStorage.getItem("admin-studio:admin-test:content:new-DSA"),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New content" }));
    expect(screen.getByLabelText("Stable content ID")).toHaveValue("");
    expect(screen.getByLabelText("Content title")).toHaveValue("");
    openContent("Existing lesson");
    expect(screen.getByLabelText("Content title")).toHaveValue(
      "Existing unsaved work",
    );
  });

  it.each(["campaign", "aptitude"])(
    "clears only the successful new %s session so a second creation does not repeat its identity",
    async (kind) => {
      const campaign = kind === "campaign";
      const endpoint = campaign
        ? "/admin/studio/campaigns"
        : "/admin/aptitude/questions";
      let items: AdminRecord[] = [];
      vi.mocked(api).mockImplementation(async (path, method, body) => {
        if (path === endpoint && (!method || method === "GET")) return items;
        if (path === endpoint && method === "POST") {
          const created = {
            ...(body as AdminRecord),
            id: campaign ? "created-campaign" : (body as AdminRecord).id,
            version: 1,
            publication: "DRAFT",
          };
          items = [created];
          return created;
        }
        return [];
      });
      renderStudio(campaign ? "campaigns" : "aptitude");
      const newButton = await screen.findByRole("button", {
        name: campaign ? "New campaign" : "New aptitude question",
      });
      fireEvent.click(newButton);
      if (campaign)
        fireEvent.change(screen.getByLabelText("Campaign title"), {
          target: { value: "First authored campaign" },
        });
      else {
        for (const [label, value] of [
          ["Question title", "First authored question"],
          ["Question stable ID", "first-authored-question"],
          ["Question topic", "Logic"],
          [
            "Question prompt (Markdown)",
            "Which statement preserves the invariant?",
          ],
          [
            "Reviewed answer explanation",
            "The invariant holds at the database boundary.",
          ],
        ])
          fireEvent.change(screen.getByLabelText(label), { target: { value } });
        for (let i = 1; i <= 4; i++)
          fireEvent.change(screen.getByLabelText(`Answer option ${i}`), {
            target: { value: `Distinct option ${i}` },
          });
        fireEvent.click(
          screen.getByRole("checkbox", { name: /I reviewed the prompt/ }),
        );
      }
      fireEvent.click(
        screen.getByRole("button", {
          name: campaign ? "Save campaign draft" : "Save question draft",
        }),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", {
            name: campaign ? "Publish" : "Publish question",
          }),
        ).toBeEnabled(),
      );
      expect(
        sessionStorage.getItem(`admin-studio:admin-test:${kind}:new`),
      ).toBeNull();
      fireEvent.click(newButton);
      expect(
        screen.getByLabelText(campaign ? "Campaign title" : "Question title"),
      ).toHaveValue("");
      if (!campaign)
        expect(screen.getByLabelText("Question stable ID")).toHaveValue("");
    },
  );

  it("retains a new-item session draft when the API rejects creation", async () => {
    vi.mocked(api).mockImplementation(async (path, method) => {
      if (path === "/admin/content" && method === "POST")
        throw new Error("A stable ID already exists");
      return [];
    });
    renderStudio();
    fireEvent.click(await screen.findByRole("button", { name: "New content" }));
    for (const [label, value] of [
      ["Content title", "Retry this original lesson"],
      ["Stable content ID", "retry-original-lesson"],
      ["Topic", "Testing"],
      ["Short summary", "An original summary"],
      ["Problem / incident statement", "An original explanation"],
      ["Reviewed solution explanation", "Return the input unchanged."],
    ])
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("A stable ID already exists");
    expect(screen.getByLabelText("Content title")).toHaveValue(
      "Retry this original lesson",
    );
    expect(
      sessionStorage.getItem("admin-studio:admin-test:content:new-DSA"),
    ).toContain("Retry this original lesson");
  });

  it("restores mobile drawer focus only after the page stops being inert and cancels pending restoration on unmount", async () => {
    vi.mocked(api).mockResolvedValue([]);
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) =>
        window.setTimeout(() => callback(0), 0),
      ),
    );
    const cancel = vi.fn((frame: number) => window.clearTimeout(frame));
    vi.stubGlobal("cancelAnimationFrame", cancel);
    // Model the browser's inert focus boundary, which jsdom does not implement.
    // A synchronous focus call before React removes inert must not succeed.
    const nativeFocus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if (!this.closest("[inert]")) nativeFocus.call(this, options);
    });
    const view = renderStudio();
    const open = screen.getByRole("button", { name: "Open admin navigation" });
    for (const method of ["escape", "close", "backdrop"]) {
      fireEvent.click(open);
      const close = screen.getByRole("button", {
        name: "Close admin navigation",
      });
      await waitFor(() => expect(close).toHaveFocus());
      expect(open.closest(".studio-shell-body")).toHaveAttribute("inert");
      if (method === "escape") fireEvent.keyDown(document, { key: "Escape" });
      else
        fireEvent.click(
          method === "close"
            ? close
            : screen.getByRole("button", {
                name: "Dismiss admin navigation overlay",
              }),
        );
      expect(open.closest(".studio-shell-body")).not.toHaveAttribute("inert");
      await waitFor(() => expect(open).toHaveFocus());
      expect(open).toHaveAttribute("aria-expanded", "false");
    }
    fireEvent.click(open);
    fireEvent.keyDown(document, { key: "Escape" });
    view.unmount();
    expect(cancel).toHaveBeenCalled();
  });
  it("blocks learner accounts before querying privileged data", () => {
    renderStudio("content", { ...account, role: "LEARNER" });
    expect(
      screen.getByRole("heading", { name: "Administrator access required" }),
    ).toBeInTheDocument();
    expect(api).not.toHaveBeenCalled();
  });
  it("saves a lossless immutable content draft with the loaded base version and pins publication", async () => {
    let item = lesson("original-lesson", "Original lesson");
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (path === "/admin/content") return [item];
      if (path.endsWith("/versions"))
        return [{ version: 3, title: item.title }];
      if (method === "PUT") {
        item = {
          ...(body as AdminRecord),
          version: 4,
          publication: "DRAFT",
          liveVersion: 3,
        };
        return item;
      }
      if (path.endsWith("/publish")) {
        item = { ...item, publication: "PUBLISHED", liveVersion: 4 };
        return item;
      }
      return {};
    });
    renderStudio();
    await screen.findByRole("heading", { level: 3, name: "Original lesson" });
    openContent("Original lesson");
    fireEvent.change(screen.getByLabelText("Content title"), {
      target: { value: "Revised lesson" },
    });
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/admin/content/original-lesson",
        "PUT",
        expect.objectContaining({
          title: "Revised lesson",
          baseVersion: 3,
          extension: { keep: "future-fields" },
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled(),
    );
    expect(screen.getByText(/Live version 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/admin/content/original-lesson/publish",
        "POST",
        { baseVersion: 4 },
      ),
    );
  });
  it("does not reopen an old editor when a delayed save finishes after selecting another item", async () => {
    const first = lesson("first-lesson", "First lesson");
    const second = lesson("second-lesson", "Second lesson");
    let items = [first, second];
    let finish!: (value: AdminRecord) => void;
    const pending = new Promise<AdminRecord>((resolve) => {
      finish = resolve;
    });
    vi.mocked(api).mockImplementation(async (path, method) => {
      if (path === "/admin/content") return items;
      if (method === "PUT")
        return pending.then((saved) => {
          items = [saved, second];
          return saved;
        });
      return [];
    });
    renderStudio();
    await screen.findByRole("heading", { level: 3, name: "First lesson" });
    openContent("First lesson");
    fireEvent.change(screen.getByLabelText("Content title"), {
      target: { value: "Saved first" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Content title")).toBeDisabled(),
    );
    openContent("Second lesson");
    fireEvent.change(screen.getByLabelText("Content title"), {
      target: { value: "My second draft" },
    });
    finish({ ...first, title: "Saved first", version: 4 });
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 3, name: "Saved first" }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Content title")).toHaveValue(
      "My second draft",
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "My second draft" }),
    ).toBeInTheDocument();
  });
  it("restores an account-scoped unsaved authoring draft after switching items", async () => {
    vi.mocked(api).mockImplementation(async (path) =>
      path === "/admin/content"
        ? [
            lesson("first-lesson", "First lesson"),
            lesson("second-lesson", "Second lesson"),
          ]
        : [],
    );
    renderStudio();
    await screen.findByRole("heading", { level: 3, name: "First lesson" });
    openContent("First lesson");
    fireEvent.change(screen.getByLabelText("Content title"), {
      target: { value: "My unsaved first title" },
    });
    openContent("Second lesson");
    openContent("First lesson");
    expect(screen.getByLabelText("Content title")).toHaveValue(
      "My unsaved first title",
    );
    expect(
      sessionStorage.getItem("admin-studio:admin-test:content:first-lesson"),
    ).toContain("My unsaved first title");
  });
  it("converts an event schedule using the account timezone and keeps published update behavior explicit", async () => {
    let campaign: AdminRecord = {
      id: "campaign-id",
      version: 2,
      kind: "EVENT",
      title: "Engineering workshop",
      summary: "Original workshop",
      body: "Original event details",
      placement: "HOME",
      ctaLabel: "Read event",
      ctaUrl: "/events",
      startsAt: "2026-11-04T10:30:00Z",
      endsAt: null,
      eventAt: "2026-11-05T10:30:00Z",
      offerCode: "",
      offerLabel: "",
      priority: 0,
      publication: "PUBLISHED",
    };
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (path === "/admin/studio/campaigns") return [campaign];
      if (method === "PUT") {
        campaign = { ...(body as AdminRecord), id: campaign.id, version: 3 };
        return campaign;
      }
      return [];
    });
    renderStudio("campaigns");
    await screen.findByRole("heading", {
      level: 3,
      name: "Engineering workshop",
    });
    fireEvent.click(
      screen
        .getByRole("heading", { level: 3, name: "Engineering workshop" })
        .closest("button")!,
    );
    expect(screen.getByLabelText("Starts at")).toHaveValue("2026-11-05T00:30");
    fireEvent.change(screen.getByLabelText("Campaign title"), {
      target: { value: "Updated workshop" },
    });
    expect(screen.getByText(/Changes go live when saved/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Update published campaign" }),
    );
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "/admin/studio/campaigns/campaign-id",
        "PUT",
        expect.objectContaining({
          expectedVersion: 2,
          publication: "PUBLISHED",
          startsAt: "2026-11-04T10:30:00.000Z",
          title: "Updated workshop",
        }),
      ),
    );
  });
  it("offers explicit recovery from stale configuration while preserving the local draft", async () => {
    const latest = {
      version: 3,
      brandName: "Server name",
      tagline: "Original tagline",
      heroHeadline: "Original headline",
      heroDescription: "",
      heroEyebrow: "",
      heroCtaLabel: "",
      heroCtaUrl: "",
      secondaryCtaLabel: "",
      secondaryCtaUrl: "",
      contactEmail: "",
      contactUrl: "",
      footerText: "",
      faqs: [],
      footerLinks: [],
    };
    sessionStorage.setItem(
      "admin-studio:admin-test:site",
      JSON.stringify({
        draft: { ...latest, version: 2, brandName: "My local name" },
        baseline: { ...latest, version: 2 },
      }),
    );
    vi.mocked(api).mockResolvedValue(latest);
    renderStudio("site");
    await screen.findByLabelText("Product name");
    expect(screen.getByLabelText("Product name")).toHaveValue("My local name");
    expect(
      screen.getByText("A newer saved version exists."),
    ).toBeInTheDocument();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Load latest saved version" }),
    );
    expect(screen.getByLabelText("Product name")).toHaveValue("Server name");
    expect(
      screen.getByRole("button", { name: "Save website configuration" }),
    ).toBeDisabled();
  });
  it("requires re-review after changing an aptitude answer", async () => {
    vi.mocked(api).mockResolvedValue([
      {
        id: "original-question",
        version: 1,
        title: "A reviewed question",
        section: "LOGICAL",
        topic: "Logic",
        difficulty: "Easy",
        minutes: 5,
        prompt: "Original prompt",
        options: ["One", "Two", "Three", "Four"],
        answer: 0,
        explanation: "Original reasoning",
        reviewed: true,
        publication: "DRAFT",
        sortOrder: 100,
      },
    ]);
    renderStudio("aptitude");
    await screen.findByRole("heading", {
      level: 3,
      name: "A reviewed question",
    });
    fireEvent.click(
      screen
        .getByRole("heading", { level: 3, name: "A reviewed question" })
        .closest("button")!,
    );
    const checkbox = screen.getByRole("checkbox", {
      name: /I reviewed the prompt/,
    });
    expect(checkbox).toBeChecked();
    fireEvent.change(screen.getByLabelText("Correct answer"), {
      target: { value: "2" },
    });
    expect(checkbox).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Publish question" }),
    ).toBeDisabled();
    const editor = screen.getByLabelText("Question title").closest("section")!;
    expect(
      within(editor).getByRole("button", { name: "Save question draft" }),
    ).toBeEnabled();
  });
});
