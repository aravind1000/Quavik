import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { CodeWorkspace } from "./personal-space";
import { SessionContext } from "./ui";
import type { User } from "./types";
import { newJavaProgram } from "./snippet-drafts";
vi.mock("./code-workbench", () => ({
  CodeWorkbench: ({
    value,
    onChange,
    ariaLabel,
    language,
    onLanguageChange,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
    language: "java" | "python";
    onLanguageChange: (language: "java" | "python") => void;
  }) => (
    <>
      <label>
        Editor language
        <select
          aria-label="Editor language"
          value={language}
          onChange={(event) =>
            onLanguageChange(event.target.value as "java" | "python")
          }
        >
          <option value="java">Java</option>
          <option value="python">Python</option>
        </select>
      </label>
      <textarea
        aria-label={ariaLabel}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </>
  ),
}));
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(() => Promise.resolve(new Response("[]"))),
  );
});
type SavedSnippet = {
  id: string;
  title: string;
  description: string;
  language: "JAVA" | "PYTHON";
  code: string;
  tags?: string[];
};
function delayedSnippetServer(initial: SavedSnippet[] = []) {
  const rows = new Map(initial.map((row) => [row.id, row]));
  const writes: {
    path: string;
    method: string;
    body: Omit<SavedSnippet, "id">;
  }[] = [];
  let completeFirst = () => {};
  const response = (value: unknown) => new Response(JSON.stringify(value));
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, options?: RequestInit) => {
      const method = options?.method ?? "GET";
      if (path === "/api/auth/csrf")
        return Promise.resolve(
          response({ token: "component-test", headerName: "X-CSRF-TOKEN" }),
        );
      if (method === "GET") {
        if (path === "/api/workspace/snippets")
          return Promise.resolve(
            response(
              [...rows.values()].map(({ code: discarded, ...metadata }) => {
                void discarded;
                return metadata;
              }),
            ),
          );
        return Promise.resolve(response(rows.get(path.split("/").at(-1)!)));
      }
      const body = JSON.parse(String(options?.body)) as Omit<
        SavedSnippet,
        "id"
      >;
      writes.push({ path, method, body });
      const saved = {
        ...body,
        id:
          method === "POST"
            ? "saved-" + body.language.toLowerCase()
            : path.split("/").at(-1)!,
      };
      if (writes.length === 1)
        return new Promise<Response>((resolve) => {
          completeFirst = () => {
            rows.set(saved.id, saved);
            resolve(response(saved));
          };
        });
      rows.set(saved.id, saved);
      return Promise.resolve(response(saved));
    }),
  );
  return { writes, complete: () => completeFirst() };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const user = (id: string): User => ({
  id,
  email: id + "@example.test",
  displayName: id,
  role: "LEARNER",
  timezone: "UTC",
});
function Workspace({
  account,
  client,
}: {
  account: User;
  client: QueryClient;
}) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionContext.Provider value={{ user: account }}>
          <CodeWorkspace />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
describe("private multilingual workspace drafts", () => {
  it("never renders or stores one account's unsaved source under another account", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = render(<Workspace account={user("one")} client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "New snippet" }));
    fireEvent.change(await screen.findByLabelText("Snippet code"), {
      target: { value: "private account one source" },
    });
    view.rerender(<Workspace account={user("two")} client={client} />);
    expect(screen.queryByLabelText("Snippet code")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New snippet" }));
    expect(await screen.findByLabelText("Snippet code")).toHaveValue(
      newJavaProgram,
    );
    expect(
      sessionStorage.getItem("workspace-draft:two:personal-code-editor"),
    ).not.toContain("private account one source");
    view.rerender(<Workspace account={user("one")} client={client} />);
    expect(await screen.findByLabelText("Snippet code")).toHaveValue(
      "private account one source",
    );
  });
  it("preserves the open source and reports a real storage failure instead of crashing or discarding it", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Full", "QuotaExceededError");
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(<Workspace account={user("quota")} client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "New snippet" }));
    fireEvent.change(await screen.findByLabelText("Snippet code"), {
      target: { value: "source remains editable" },
    });
    expect(screen.getByLabelText("Snippet code")).toHaveValue(
      "source remains editable",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Browser draft storage is unavailable or full",
    );
  });
  it("preserves source and metadata typed during a delayed create, then updates the saved row on the next save", async () => {
    const server = delayedSnippetServer();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(<Workspace account={user("save-race")} client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "New snippet" }));
    fireEvent.change(await screen.findByLabelText("Snippet code"), {
      target: { value: "class BeforeSave {}" },
    });
    fireEvent.change(screen.getByLabelText("Snippet title"), {
      target: { value: "Submitted title" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save snippet" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Snippet title"), {
      target: { value: "My newer title" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "My newer description" },
    });
    fireEvent.change(screen.getByLabelText("Snippet code"), {
      target: { value: "class NewerDraft {}" },
    });
    await act(async () => server.complete());
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save snippet" }),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Snippet code")).toHaveValue(
      "class NewerDraft {}",
    );
    expect(screen.getByLabelText("Snippet title")).toHaveValue(
      "My newer title",
    );
    expect(screen.getByLabelText("Description")).toHaveValue(
      "My newer description",
    );
    expect(
      screen.getByText(
        "Submitted version saved. Your newer edits remain open.",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save snippet" }));
    await waitFor(() => expect(server.writes).toHaveLength(2));
    expect(server.writes[1]).toMatchObject({
      method: "PUT",
      path: "/api/workspace/snippets/saved-java",
      body: {
        code: "class NewerDraft {}",
        title: "My newer title",
        description: "My newer description",
      },
    });
    await waitFor(() =>
      expect(screen.queryByLabelText("Snippet code")).not.toBeInTheDocument(),
    );
  });
  it("applies a delayed Java acknowledgement to its buffer while retaining current Python and newer Java edits with their own row identities", async () => {
    const server = delayedSnippetServer([
      {
        id: "java-original",
        title: "Java source",
        description: "",
        language: "JAVA",
        code: "class Original {}",
      },
    ]);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(<Workspace account={user("language-save-race")} client={client} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open snippet" }),
    );
    fireEvent.change(await screen.findByLabelText("Snippet code"), {
      target: { value: "class SubmittedJava {}" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save snippet" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "python" },
    });
    fireEvent.change(screen.getByLabelText("Snippet title"), {
      target: { value: "Python draft" },
    });
    fireEvent.change(screen.getByLabelText("Snippet code"), {
      target: { value: "print('new Python')" },
    });
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "java" },
    });
    fireEvent.change(screen.getByLabelText("Snippet code"), {
      target: { value: "class NewerJava {}" },
    });
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "python" },
    });
    await act(async () => server.complete());
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save snippet" }),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Editor language")).toHaveValue("python");
    expect(screen.getByLabelText("Snippet code")).toHaveValue(
      "print('new Python')",
    );
    expect(screen.getByLabelText("Snippet title")).toHaveValue("Python draft");
    fireEvent.click(screen.getByRole("button", { name: "Save snippet" }));
    await waitFor(() => expect(server.writes).toHaveLength(2));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save snippet" }),
      ).toBeEnabled(),
    );
    expect(server.writes[1]).toMatchObject({
      method: "POST",
      path: "/api/workspace/snippets",
      body: { language: "PYTHON", code: "print('new Python')" },
    });
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "java" },
    });
    expect(screen.getByLabelText("Snippet code")).toHaveValue(
      "class NewerJava {}",
    );
    expect(screen.getByLabelText("Snippet title")).toHaveValue("Java source");
    fireEvent.click(screen.getByRole("button", { name: "Save snippet" }));
    await waitFor(() => expect(server.writes).toHaveLength(3));
    expect(server.writes[2]).toMatchObject({
      method: "PUT",
      path: "/api/workspace/snippets/java-original",
      body: { language: "JAVA", code: "class NewerJava {}" },
    });
    await waitFor(() =>
      expect(screen.queryByLabelText("Snippet code")).not.toBeInTheDocument(),
    );
  });
  it("does not replace a newly opened draft when an explicitly discarded draft finishes saving", async () => {
    const server = delayedSnippetServer();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(<Workspace account={user("discard-save-race")} client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "New snippet" }));
    fireEvent.change(await screen.findByLabelText("Snippet code"), {
      target: { value: "class Submitted {}" },
    });
    fireEvent.change(screen.getByLabelText("Snippet title"), {
      target: { value: "Old submitted draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save snippet" }));
    await waitFor(() => expect(server.writes).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Discard editor" }));
    fireEvent.click(screen.getByRole("button", { name: "New snippet" }));
    fireEvent.change(await screen.findByLabelText("Snippet code"), {
      target: { value: "class MyNewDraft {}" },
    });
    fireEvent.change(screen.getByLabelText("Snippet title"), {
      target: { value: "My new draft" },
    });
    await act(async () => server.complete());
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save snippet" }),
      ).toBeEnabled(),
    );
    expect(screen.getByLabelText("Snippet code")).toHaveValue(
      "class MyNewDraft {}",
    );
    expect(screen.getByLabelText("Snippet title")).toHaveValue("My new draft");
    fireEvent.click(screen.getByRole("button", { name: "Save snippet" }));
    await waitFor(() => expect(server.writes).toHaveLength(2));
    expect(server.writes[1].method).toBe("POST");
    expect(server.writes[1].body.code).toBe("class MyNewDraft {}");
  });
});
