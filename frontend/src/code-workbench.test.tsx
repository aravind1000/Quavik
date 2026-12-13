import { useState } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { CodeEditorProps } from "./editor";
import type { EditorLanguageId } from "./editor-languages";
import { getLanguageStarter } from "./language-templates";
import { CodeWorkbench, type CodeWorkbenchProps } from "./code-workbench";
import { SessionContext } from "./ui";
import type { Config } from "./types";

vi.mock("./editor", () => ({
  CodeEditor: (props: CodeEditorProps) => (
    <section aria-label="Test source editor">
      {props.tabs}
      {props.headerActions}
      <select
        aria-label="Editor language"
        value={props.language}
        disabled={!props.onLanguageChange || props.readOnly}
        onChange={(event) =>
          props.onLanguageChange?.(event.target.value as EditorLanguageId)
        }
      >
        <option value="java">Java</option>
        <option value="python">Python</option>
        <option value="sql">SQL</option>
        <option value="rust">Rust</option>
      </select>
      <textarea
        aria-label={props.ariaLabel ?? "Source code"}
        value={props.value}
        readOnly={props.readOnly}
        onChange={(event) => {
          if (!props.readOnly) props.onChange(event.target.value);
        }}
      />
      {props.toolbarActions}
      {props.onSave && !props.readOnly && (
        <button onClick={props.onSave} disabled={props.saveDisabled}>
          Save source
        </button>
      )}
    </section>
  ),
}));

const primarySource = "// Parent-owned Java draft";
const onPrimaryChange = vi.fn();
const onPrimaryLanguageChange = vi.fn();
const savePrimary = vi.fn();
const config: Config = {
  name: "Test workspace",
  tagline: "Tests",
  development: true,
  executionAvailable: false,
  paymentAvailable: false,
  price: 19,
  currency: "USD",
};
const storageKey = (owner = "learner-a", workspace = "workspace-a") =>
  `quavik-ide:${owner}:${workspace}`;
const scratch = {
  id: "scratch-fixture",
  label: "Code 2",
  language: "python",
  code: "private scratch source",
};

function Harness({
  owner = "learner-a",
  workspace = "workspace-a",
  ...props
}: Partial<CodeWorkbenchProps> & {
  owner?: string | null;
  workspace?: string;
}) {
  const [value, setValue] = useState(primarySource);
  const [language, setLanguage] = useState<EditorLanguageId>("java");
  return (
    <SessionContext.Provider
      value={{
        config,
        user: owner
          ? {
              id: owner,
              email: `${owner}@example.test`,
              displayName: owner,
              timezone: "UTC",
              role: "LEARNER",
            }
          : null,
      }}
    >
      <button data-testid="outside">Outside action</button>
      <output aria-label="Parent draft">{value}</output>
      <CodeWorkbench
        workspaceId={workspace}
        execution
        onSave={savePrimary}
        {...props}
        value={value}
        language={language}
        onChange={(next) => {
          onPrimaryChange(next);
          setValue(next);
        }}
        onLanguageChange={(next) => {
          onPrimaryLanguageChange(next);
          setLanguage(next);
        }}
      />
    </SessionContext.Provider>
  );
}

async function editor() {
  return screen.findByRole("textbox", { name: "Source code" });
}
async function addScratch(code = "scratch source") {
  fireEvent.click(screen.getByRole("button", { name: "New code tab" }));
  fireEvent.change(await editor(), { target: { value: code } });
}

// These tests cover draft state; preload the mocked lazy boundary before
// starting RTL's interaction deadline. Real Monaco loading is covered in Playwright.
beforeAll(async () => {
  await import("./editor");
});
beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

describe("code workbench draft and interaction boundaries", () => {
  it("keeps scratch edits and language changes separate from the parent draft and primary save action", async () => {
    render(<Harness />);
    expect(await editor()).toHaveValue(primarySource);
    fireEvent.click(screen.getByRole("button", { name: "New code tab" }));
    expect(await editor()).toHaveValue(getLanguageStarter("java"));
    fireEvent.change(await editor(), {
      target: { value: "class ScratchJavaDraft {}" },
    });
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "python" },
    });
    expect(await editor()).toHaveValue(getLanguageStarter("python"));
    fireEvent.change(await editor(), {
      target: { value: "print('scratch only')" },
    });
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "python" },
    });
    expect(await editor()).toHaveValue("print('scratch only')");
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "java" },
    });
    expect(await editor()).toHaveValue("class ScratchJavaDraft {}");
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "java" },
    });
    expect(await editor()).toHaveValue("class ScratchJavaDraft {}");
    fireEvent.change(screen.getByLabelText("Editor language"), {
      target: { value: "python" },
    });
    expect(await editor()).toHaveValue("print('scratch only')");
    expect(onPrimaryChange).not.toHaveBeenCalled();
    expect(onPrimaryLanguageChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Parent draft")).toHaveTextContent(
      primarySource,
    );
    expect(
      screen.queryByRole("button", { name: "Save source" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Code 1" }));
    expect(await editor()).toHaveValue(primarySource);
    expect(screen.getByLabelText("Editor language")).toHaveValue("java");
    fireEvent.change(await editor(), {
      target: { value: "// Updated parent" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    expect(onPrimaryChange).toHaveBeenCalledExactlyOnceWith(
      "// Updated parent",
    );
    expect(savePrimary).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab", { name: "Code 2" }));
    expect(await editor()).toHaveValue("print('scratch only')");
    expect(screen.getByLabelText("Editor language")).toHaveValue("python");
    expect(screen.getByLabelText("Parent draft")).toHaveTextContent(
      "// Updated parent",
    );
  });

  it("restores scratch tabs only for their account and workspace, including synchronous identity changes", async () => {
    let view = render(<Harness />);
    await editor();
    await addScratch("owner A / workspace A");
    const saved = sessionStorage.getItem(storageKey());
    expect(saved).toContain("owner A / workspace A");
    view.unmount();
    view = render(<Harness />);
    expect(await editor()).toHaveValue("owner A / workspace A");

    view.rerender(<Harness owner="learner-b" />);
    expect(screen.getByRole("textbox", { name: "Source code" })).toHaveValue(
      primarySource,
    );
    expect(screen.queryByRole("tab", { name: "Code 2" })).toBeNull();
    await addScratch("owner B / workspace A");
    expect(sessionStorage.getItem(storageKey("learner-b"))).toContain(
      "owner B / workspace A",
    );
    expect(sessionStorage.getItem(storageKey())).toBe(saved);

    view.rerender(<Harness />);
    expect(screen.getByRole("textbox", { name: "Source code" })).toHaveValue(
      "owner A / workspace A",
    );
    view.rerender(<Harness workspace="workspace-b" />);
    expect(screen.getByRole("textbox", { name: "Source code" })).toHaveValue(
      primarySource,
    );
    expect(screen.queryByRole("tab", { name: "Code 2" })).toBeNull();
    view.rerender(<Harness owner={null} />);
    expect(screen.getByRole("textbox", { name: "Source code" })).toHaveValue(
      primarySource,
    );
    expect(sessionStorage.getItem(storageKey())).toBe(saved);
    expect(onPrimaryChange).not.toHaveBeenCalled();
  });

  it("recovers previous-brand scratch tabs only for the same owner and keeps newer Quavik edits", async () => {
    const oldKey = "logicrally-ide:learner-a:workspace-a";
    const original = JSON.stringify({ tabs: [scratch], active: scratch.id });
    sessionStorage.setItem(oldKey, original);
    const view = render(<Harness />);
    expect(await editor()).toHaveValue(scratch.code);
    expect(sessionStorage.getItem(storageKey())).toBe(original);
    expect(sessionStorage.getItem(oldKey)).toBe(original);

    view.rerender(<Harness owner="learner-b" />);
    expect(await editor()).toHaveValue(primarySource);
    expect(screen.queryByRole("tab", { name: "Code 2" })).toBeNull();
    view.unmount();

    const newer = { ...scratch, code: "newer Quavik private draft" };
    sessionStorage.setItem(
      storageKey(),
      JSON.stringify({ tabs: [newer], active: newer.id }),
    );
    render(<Harness />);
    expect(await editor()).toHaveValue(newer.code);
    expect(sessionStorage.getItem(oldKey)).toBe(original);
    expect(onPrimaryChange).not.toHaveBeenCalled();
  });

  it("rejects malformed or excessive stored scratch records before exposing their source", async () => {
    const invalid = [
      "{not json",
      "x".repeat(4000001),
      JSON.stringify({ tabs: [null], active: "primary" }),
      JSON.stringify({
        tabs: Array(5).fill(scratch),
        active: "scratch-fixture",
      }),
      JSON.stringify({ tabs: [scratch, scratch], active: "scratch-fixture" }),
      JSON.stringify({
        tabs: [{ ...scratch, id: "primary" }],
        active: "primary",
      }),
      JSON.stringify({
        tabs: [scratch, { ...scratch, id: "second-scratch" }],
        active: "scratch-fixture",
      }),
      JSON.stringify({ tabs: [{ ...scratch, id: "../escape" }] }),
      JSON.stringify({ tabs: [{ ...scratch, language: "not-a-language" }] }),
      JSON.stringify({ tabs: [{ ...scratch, code: "x".repeat(100001) }] }),
      JSON.stringify({ tabs: [{ ...scratch, label: "unbounded label" }] }),
      JSON.stringify({ tabs: [{ ...scratch, buffers: { python: null } }] }),
      JSON.stringify({
        tabs: [{ ...scratch, buffers: { "not-a-language": "private source" } }],
      }),
    ];
    for (const raw of invalid) {
      sessionStorage.setItem(storageKey(), raw);
      const view = render(<Harness />);
      expect(await editor()).toHaveValue(primarySource);
      expect(screen.getAllByRole("tab")).toHaveLength(1);
      expect(JSON.parse(sessionStorage.getItem(storageKey())!).tabs).toEqual(
        [],
      );
      view.unmount();
    }
    expect(onPrimaryChange).not.toHaveBeenCalled();
  });

  it("never starts an execution frame in an editing-only workspace or a read-only reference", async () => {
    const view = render(<Harness execution={false} />);
    await editor();
    expect(screen.getByRole("button", { name: "Run code" })).toBeDisabled();
    expect(screen.getByLabelText("Local standard input")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "New code tab" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run code" }));
    expect(document.querySelector("iframe[data-practice-runtime]")).toBeNull();
    expect(screen.getByText("Source workspace")).toBeVisible();

    view.rerender(<Harness readOnly />);
    expect(await editor()).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Run code" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Run code" }));
    expect(document.querySelector("iframe[data-practice-runtime]")).toBeNull();
    expect(screen.queryByRole("button", { name: "New code tab" })).toBeNull();
  });

  it("preserves a scratch tab after declining close and removes only that tab after confirmation", async () => {
    render(<Harness />);
    await editor();
    await addScratch("source to preserve");
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Close Code 2" }));
    expect(screen.getByRole("tab", { name: "Code 2" })).toBeVisible();
    expect(await editor()).toHaveValue("source to preserve");
    expect(sessionStorage.getItem(storageKey())).toContain(
      "source to preserve",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close Code 2" }));
    expect(screen.queryByRole("tab", { name: "Code 2" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Code 1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await editor()).toHaveValue(primarySource);
    expect(JSON.parse(sessionStorage.getItem(storageKey())!).tabs).toEqual([]);
    expect(onPrimaryChange).not.toHaveBeenCalled();
  });

  it("keeps fullscreen state and drafts on tab changes, then restores overflow, background interactivity and focus on Escape", async () => {
    document.body.style.overflow = "clip";
    render(<Harness />);
    await editor();
    await addScratch("fullscreen scratch");
    const outside = screen.getByTestId("outside");
    outside.inert = false;
    const enter = screen.getByRole("button", { name: "Enter full screen" });
    enter.focus();
    fireEvent.click(enter);
    expect(
      screen.getByRole("dialog", { name: "Full screen code workspace" }),
    ).toBeVisible();
    expect(document.body.style.overflow).toBe("hidden");
    expect(outside.inert).toBe(true);
    expect(
      screen.getByRole("button", { name: "Exit full screen" }),
    ).toHaveFocus();
    fireEvent.click(screen.getByRole("tab", { name: "Code 1" }));
    expect(await editor()).toHaveValue(primarySource);
    expect(
      screen.getByRole("dialog", { name: "Full screen code workspace" }),
    ).toBeVisible();
    expect(document.body.style.overflow).toBe("hidden");
    expect(outside.inert).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Code 2" }));
    expect(await editor()).toHaveValue("fullscreen scratch");
    const exit = screen.getByRole("button", { name: "Exit full screen" });
    fireEvent.keyDown(exit, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("clip");
    expect(outside.inert).toBe(false);
    expect(
      screen.getByRole("button", { name: "Enter full screen" }),
    ).toHaveFocus();
    expect(await editor()).toHaveValue("fullscreen scratch");
  });

  it("restores existing inert and overflow settings when a fullscreen workspace unmounts", async () => {
    document.body.style.overflow = "scroll";
    const view = render(<Harness />);
    await editor();
    const outside = screen.getByTestId("outside");
    outside.inert = true;
    fireEvent.click(screen.getByRole("button", { name: "Enter full screen" }));
    expect(document.body.style.overflow).toBe("hidden");
    expect(outside.inert).toBe(true);
    view.unmount();
    expect(document.body.style.overflow).toBe("scroll");
    expect(outside.inert).toBe(true);
    await waitFor(() =>
      expect(document.querySelector(".cw-expanded")).toBeNull(),
    );
    expect(document.querySelector("iframe[data-practice-runtime]")).toBeNull();
  });
});
