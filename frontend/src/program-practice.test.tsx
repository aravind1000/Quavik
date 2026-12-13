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
import type { CodeWorkbenchProps } from "./code-workbench";
import {
  curatedLanguageIds,
  getEditorLanguage,
  type EditorLanguageId,
} from "./editor-languages";
import { getLanguageStarter } from "./language-templates";
import { api } from "./api";
import { SessionContext } from "./ui";
import type { Content, User } from "./types";
import { ProgramPractice } from "./program-practice";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  api: vi.fn(),
}));
vi.mock("./code-workbench", () => ({
  CodeWorkbench: (props: CodeWorkbenchProps) => (
    <section aria-label="Mock program workbench">
      <select
        aria-label="Program language"
        value={props.language}
        onChange={(event) =>
          props.onLanguageChange?.(event.target.value as EditorLanguageId)
        }
      >
        {curatedLanguageIds.map((id) => (
          <option key={id} value={id}>
            {getEditorLanguage(id)!.label}
          </option>
        ))}
      </select>
      <textarea
        aria-label={props.ariaLabel}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {props.onSave && (
        <button
          type="button"
          onClick={props.onSave}
          disabled={props.saveDisabled}
        >
          Save source
        </button>
      )}
      {props.onReset && (
        <button type="button" onClick={props.onReset}>
          Reset source
        </button>
      )}
    </section>
  ),
}));

const clients: QueryClient[] = [];
const item: Content = {
  id: "pair-sum",
  kind: "DSA",
  title: "Pair sum",
  topic: "Arrays",
  difficulty: "Easy",
  minutes: 20,
  access: "FREE",
  version: 2,
  summary: "Find a matching pair.",
};
const owner = (id: string): User => ({
  id,
  email: id + "@example.test",
  displayName: id,
  role: "LEARNER",
  timezone: "UTC",
});
const key = (account: string | null = "one", content = item.id) =>
  `program-practice:${account ?? "anon"}:${content}`;
function client() {
  const value = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  clients.push(value);
  return value;
}
function Harness({
  account = owner("one"),
  content = item,
  cache,
}: {
  account?: User | null;
  content?: Content;
  cache: QueryClient;
}) {
  return (
    <QueryClientProvider client={cache}>
      <MemoryRouter>
        <SessionContext.Provider value={{ user: account }}>
          <ProgramPractice
            key={content.id + ":" + (account?.id ?? "anon")}
            item={content}
          />
        </SessionContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
function source() {
  return screen.getByRole("textbox", { name: "Source code" });
}
function language(id: EditorLanguageId) {
  fireEvent.change(screen.getByRole("combobox", { name: "Program language" }), {
    target: { value: id },
  });
}
function edit(code: string) {
  fireEvent.change(source(), { target: { value: code } });
}
function writes() {
  return vi
    .mocked(api)
    .mock.calls.filter(([, method]) => method && method !== "GET");
}

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(api).mockReset().mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  for (const value of clients.splice(0)) value.clear();
  expect(
    vi
      .mocked(api)
      .mock.calls.every(([path]) => path.startsWith("/workspace/snippets")),
  ).toBe(true);
  expect(
    vi.mocked(api).mock.calls.some(([path]) => path.startsWith("/drafts")),
  ).toBe(false);
  vi.restoreAllMocks();
});

describe("standalone programs stay separate from exercise answers", () => {
  it("initializes all 19 languages with their own starter and preserves edited round trips", async () => {
    render(<Harness cache={client()} />);
    await screen.findByRole("textbox", { name: "Source code" });
    expect(source()).toHaveValue(getLanguageStarter("java"));
    expect(screen.getAllByRole("option")).toHaveLength(19);
    edit("class PrivateJavaDraft {}");
    for (const id of curatedLanguageIds.filter((id) => id !== "java")) {
      language(id);
      expect(source(), id).toHaveValue(getLanguageStarter(id));
      edit("// retained " + id);
    }
    language("java");
    expect(source()).toHaveValue("class PrivateJavaDraft {}");
    language("python");
    expect(source()).toHaveValue("// retained python");
    expect(writes()).toEqual([]);
  });

  it("saves a private program with its language, content scope and bounded title without touching an existing exercise draft", async () => {
    const longItem = { ...item, title: "An original exercise ".repeat(12) };
    const exerciseKey = "code:one:" + item.id;
    sessionStorage.setItem(
      exerciseKey,
      "class Solution { /* exercise answer */ }",
    );
    vi.mocked(api).mockImplementation(async (path, method, body) => {
      if (path === "/workspace/snippets" && method === "POST")
        return { ...(body as object), id: "program-java", contentVersion: 2 };
      return [];
    });
    render(<Harness content={longItem} cache={client()} />);
    await screen.findByRole("textbox", { name: "Source code" });
    edit("public class Main { public static void main(String[] args) {} }");
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const [path, method, body] = writes()[0];
    expect(path).toBe("/workspace/snippets");
    expect(method).toBe("POST");
    expect(body).toMatchObject({
      language: "JAVA",
      contentId: item.id,
      tags: ["program-practice"],
      code: "public class Main { public static void main(String[] args) {} }",
    });
    expect((body as { title: string }).title).toHaveLength(100);
    await waitFor(() =>
      expect(JSON.parse(sessionStorage.getItem(key())!).buffers.java.id).toBe(
        "program-java",
      ),
    );
    expect(sessionStorage.getItem(exerciseKey)).toBe(
      "class Solution { /* exercise answer */ }",
    );
  });

  it("applies a delayed save to its submitted language while retaining newer source and the active other language", async () => {
    let finish!: (value: unknown) => void;
    vi.mocked(api).mockImplementation(async (_path, method, body) => {
      if (method === "POST")
        return new Promise((resolve) => {
          finish = resolve;
        });
      if (method === "PUT") return { ...(body as object), id: "saved-java" };
      return [];
    });
    render(<Harness cache={client()} />);
    await screen.findByRole("textbox", { name: "Source code" });
    edit("class SubmittedJava {}");
    fireEvent.click(screen.getByRole("button", { name: "Save program" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    edit("class NewerJava {}");
    language("python");
    edit("print('newer Python')");
    await act(async () =>
      finish({
        id: "saved-java",
        code: "class SubmittedJava {}",
        contentVersion: 2,
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save program" }),
      ).toBeEnabled(),
    );
    expect(
      screen.getByRole("combobox", { name: "Program language" }),
    ).toHaveValue("python");
    expect(source()).toHaveValue("print('newer Python')");
    language("java");
    expect(source()).toHaveValue("class NewerJava {}");
    fireEvent.click(screen.getByRole("button", { name: "Save program" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]).toEqual([
      "/workspace/snippets/saved-java",
      "PUT",
      expect.objectContaining({ language: "JAVA", code: "class NewerJava {}" }),
    ]);
  });

  it("loads only the owner's tagged program for this exercise and keeps other account and exercise caches separate", async () => {
    const cache = client();
    cache.setQueryData(
      ["workspace", "snippets", "one"],
      [
        {
          id: "other-exercise",
          language: "JAVA",
          contentId: "another-exercise",
          tags: ["program-practice"],
        },
        { id: "not-program", language: "JAVA", contentId: item.id, tags: [] },
        {
          id: "own-program",
          language: "JAVA",
          contentId: item.id,
          tags: ["program-practice"],
        },
      ],
    );
    cache.setQueryData(["program-source", "one", "own-program"], {
      id: "own-program",
      code: "class OwnerOneSaved {}",
      contentVersion: 1,
    });
    cache.setQueryData(["workspace", "snippets", "two"], []);
    vi.mocked(api).mockImplementation(async (path) => {
      if (path.endsWith("/own-program"))
        return {
          id: "own-program",
          code: "class OwnerOneSaved {}",
          contentVersion: 1,
        };
      return [];
    });
    const view = render(<Harness cache={cache} />);
    await waitFor(() => expect(source()).toHaveValue("class OwnerOneSaved {}"));
    expect(screen.getByText(/linked to exercise version/)).toHaveTextContent(
      "version 1",
    );
    edit("class PrivateUnsaved {}");
    view.rerender(<Harness account={owner("two")} cache={cache} />);
    await waitFor(() =>
      expect(source()).toHaveValue(getLanguageStarter("java")),
    );
    expect(sessionStorage.getItem(key("two"))).not.toContain("OwnerOneSaved");
    expect(sessionStorage.getItem(key("two"))).not.toContain("PrivateUnsaved");
    view.rerender(
      <Harness
        account={owner("one")}
        content={{ ...item, id: "another-exercise", kind: "SQL" }}
        cache={cache}
      />,
    );
    await waitFor(() =>
      expect(source()).toHaveValue(getLanguageStarter("sql")),
    );
    expect(
      vi
        .mocked(api)
        .mock.calls.some(
          ([path]) =>
            path.endsWith("/other-exercise") || path.endsWith("/not-program"),
        ),
    ).toBe(false);
  });

  it("recovers safely from malformed browser storage and keeps anonymous practice local", async () => {
    sessionStorage.setItem(
      key(null),
      '{"language":"java","buffers":{"java":{"code":42}}}',
    );
    const view = render(<Harness account={null} cache={client()} />);
    expect(source()).toHaveValue(getLanguageStarter("java"));
    expect(screen.getByRole("button", { name: "Save program" })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save source" }),
    ).not.toBeInTheDocument();
    edit("class AnonymousPrivate {}");
    language("sql");
    expect(source()).toHaveValue(getLanguageStarter("sql"));
    view.unmount();
    render(<Harness account={null} cache={client()} />);
    language("java");
    expect(source()).toHaveValue("class AnonymousPrivate {}");
    expect(api).not.toHaveBeenCalled();
  });

  it("retains source, language and the exercise answer when a save fails and exposes the real error", async () => {
    const exerciseKey = "code:one:" + item.id;
    sessionStorage.setItem(exerciseKey, "retained exercise source");
    vi.mocked(api).mockImplementation(async (_path, method) => {
      if (method === "POST")
        throw new Error("Program save failed. Reconnect and retry.");
      return [];
    });
    render(<Harness cache={client()} />);
    await screen.findByRole("textbox", { name: "Source code" });
    language("typescript");
    edit('const greeting: string = "retained source";');
    fireEvent.click(screen.getByRole("button", { name: "Save program" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Program save failed. Reconnect and retry.",
    );
    expect(source()).toHaveValue('const greeting: string = "retained source";');
    expect(
      screen.getByRole("combobox", { name: "Program language" }),
    ).toHaveValue("typescript");
    expect(sessionStorage.getItem(key())).toContain("retained source");
    expect(sessionStorage.getItem(exerciseKey)).toBe(
      "retained exercise source",
    );
  });
});
