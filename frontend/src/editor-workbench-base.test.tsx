import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import type { CodeEditorProps } from "./editor";

const editor = vi.hoisted(() => ({
  supported: true,
  run: vi.fn().mockResolvedValue(undefined),
  dispose: vi.fn(),
  cursor: undefined as
    | undefined
    | ((event: { position: { lineNumber: number; column: number } }) => void),
}));
vi.mock("@monaco-editor/react", () => ({
  default: function MonacoMock({
    onMount,
    onChange,
    options,
    theme,
    value,
  }: {
    onMount: (instance: unknown) => void;
    onChange: (source: string) => void;
    value: string;
    options: {
      fontSize: number;
      wordWrap: string;
      lineNumbers: string;
      readOnly: boolean;
      ariaLabel: string;
    };
    theme: string;
  }) {
    useEffect(() => {
      onMount({
        getAction: () => ({
          isSupported: () => editor.supported,
          run: editor.run,
        }),
        getPosition: () => ({ lineNumber: 1, column: 1 }),
        onDidChangeCursorPosition: (listener: typeof editor.cursor) => {
          editor.cursor = listener;
          return { dispose: editor.dispose };
        },
      });
    }, []);
    return (
      <div
        data-testid="monaco"
        data-font-size={options.fontSize}
        data-wrap={options.wordWrap}
        data-line-numbers={options.lineNumbers}
        data-theme={theme}
      >
        <textarea
          aria-label={options.ariaLabel}
          value={value}
          readOnly={options.readOnly}
          style={{ fontSize: options.fontSize }}
          onChange={(event) => onChange(event.target.value)}
        />
        <button type="button" onClick={() => onChange("unexpected mutation")}>
          Mock editor change
        </button>
      </div>
    );
  },
  loader: { config: vi.fn() },
}));
vi.mock(
  "../node_modules/monaco-editor/esm/vs/editor/editor.api.js",
  () => ({}),
);
vi.mock("monaco-editor/internal/common/workers.js", () => ({}));
vi.mock("monaco-editor/editor/editor.worker.js?worker", () => ({
  default: class {},
}));
vi.mock("monaco-editor/language/json/json.worker.js?worker", () => ({
  default: class {},
}));
vi.mock("./editor-languages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./editor-languages")>()),
  ensureEditorLanguage: vi.fn().mockResolvedValue(undefined),
}));
import { CodeEditor } from "./editor";
import { ensureEditorLanguage } from "./editor-languages";

beforeEach(() => {
  editor.supported = true;
  editor.run.mockReset().mockResolvedValue(undefined);
  editor.dispose.mockReset();
  editor.cursor = undefined;
  vi.mocked(ensureEditorLanguage).mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function sourceFile(source: string, name = "Imported.java") {
  const file = new File([source], name, { type: "text/plain" });
  Object.defineProperty(file, "text", {
    configurable: true,
    value: vi.fn().mockResolvedValue(source),
  });
  return file;
}
function importInput(container: HTMLElement) {
  return container.querySelector<HTMLInputElement>('input[type="file"]')!;
}
function StatefulEditor(props: Partial<CodeEditorProps>) {
  const [source, setSource] = useState("first line\nsecond line");
  return <CodeEditor value={source} onChange={setSource} {...props} />;
}

describe("editor workbench chrome and real local controls", () => {
  it("composes shell-owned tabs/actions, supports constrained height, and never submits its parent form", async () => {
    const submit = vi.fn((event) => event.preventDefault());
    const save = vi.fn();
    const { container, rerender } = render(
      <form onSubmit={submit}>
        <CodeEditor
          value="class Main {}"
          onChange={() => {}}
          height="100%"
          tabs={<span>Owned source tab</span>}
          headerActions={<span>Split layout</span>}
          toolbarActions={<span>Run samples slot</span>}
          footerActions={<span>Draft saved</span>}
          onSave={save}
        />
      </form>,
    );
    await screen.findByTestId("monaco");
    expect(container.querySelector(".ewb-tabs")).toHaveTextContent(
      "Owned source tab",
    );
    expect(container.querySelector(".ewb-header-actions")).toHaveTextContent(
      "Split layout",
    );
    expect(container.querySelector(".ewb-toolbar-actions")).toHaveTextContent(
      "Run samples slot",
    );
    expect(container.querySelector(".ewb-footer-actions")).toHaveTextContent(
      "Draft saved",
    );
    expect(container.querySelector(".editor-workbench-base")).toHaveStyle({
      height: "100%",
    });
    for (const button of container.querySelectorAll("button"))
      expect(button).toHaveAttribute("type", "button");
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    fireEvent.keyDown(container.querySelector(".code-editor")!, {
      key: "s",
      ctrlKey: true,
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(submit).not.toHaveBeenCalled();
    rerender(
      <CodeEditor
        value="class Main {}"
        onChange={() => {}}
        onSave={save}
        saveDisabled
      />,
    );
    expect(screen.getByRole("button", { name: "Save source" })).toBeDisabled();
    fireEvent.keyDown(container.querySelector(".code-editor")!, {
      key: "s",
      metaKey: true,
    });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("reports Monaco and fallback cursor locations while preserving source after a failed language load", async () => {
    const { rerender } = render(<StatefulEditor ariaLabel="Private source" />);
    await screen.findByTestId("monaco");
    await waitFor(() => expect(editor.cursor).toBeTypeOf("function"));
    act(() => editor.cursor?.({ position: { lineNumber: 2, column: 4 } }));
    expect(screen.getByLabelText("Cursor position")).toHaveTextContent(
      "Ln 2, Col 4",
    );
    expect(screen.getByText("2 lines")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Private source" }), {
      target: { value: "one\ntwo\nthree" },
    });
    vi.mocked(ensureEditorLanguage).mockRejectedValueOnce(new Error("Offline"));
    rerender(<StatefulEditor ariaLabel="Private source" language="sql" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "plain text fallback",
    );
    expect(screen.queryByTestId("monaco")).not.toBeInTheDocument();
    const textarea = screen.getByRole("textbox", { name: "Private source" });
    expect(textarea).toHaveValue("one\ntwo\nthree");
    (textarea as HTMLTextAreaElement).setSelectionRange(6, 6);
    fireEvent.select(textarea);
    expect(screen.getByLabelText("Cursor position")).toHaveTextContent(
      "Ln 2, Col 3",
    );
    expect(screen.getByText("3 lines")).toBeInTheDocument();
  });

  it("changes actual editor typography, wrapping and line number options without changing source", async () => {
    const change = vi.fn();
    render(<CodeEditor value="class Main {}" onChange={change} />);
    await screen.findByTestId("monaco");
    expect(screen.getByTestId("monaco")).toHaveAttribute(
      "data-font-size",
      "12",
    );
    fireEvent.click(screen.getByLabelText("Editor settings"));
    expect(screen.getByLabelText("Editor font size")).toHaveTextContent("12px");
    fireEvent.click(
      screen.getByRole("button", { name: "Increase editor font size" }),
    );
    expect(screen.getByTestId("monaco")).toHaveAttribute(
      "data-font-size",
      "13",
    );
    expect(screen.getByLabelText("Editor font size")).toHaveTextContent("13px");
    fireEvent.click(screen.getByRole("checkbox", { name: "Wrap long lines" }));
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Show line numbers" }),
    );
    expect(screen.getByTestId("monaco")).toHaveAttribute("data-wrap", "off");
    expect(screen.getByTestId("monaco")).toHaveAttribute(
      "data-line-numbers",
      "off",
    );
    expect(screen.getByRole("textbox", { name: "Source code" })).toHaveStyle({
      fontSize: "13px",
    });
    expect(change).not.toHaveBeenCalled();
  });

  it("runs a supported Monaco formatter and disables it if syntax loading fails", async () => {
    const { rerender } = render(
      <CodeEditor value="{}" onChange={() => {}} language="json" />,
    );
    const format = await screen.findByRole("button", {
      name: "Format document",
    });
    await waitFor(() => expect(format).toBeEnabled());
    fireEvent.click(format);
    await waitFor(() => expect(editor.run).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText(/Document formatted locally/),
    ).toBeInTheDocument();
    expect(screen.getByText("Spaces: 2")).toBeInTheDocument();
    vi.mocked(ensureEditorLanguage).mockRejectedValueOnce(new Error("Offline"));
    rerender(<CodeEditor value="{}" onChange={() => {}} language="java" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "plain text fallback",
    );
    expect(format).toBeDisabled();
  });

  it("keeps formatting unavailable when this language has no real provider", async () => {
    editor.supported = false;
    render(<CodeEditor value="class Main {}" onChange={() => {}} />);
    await screen.findByTestId("monaco");
    expect(
      screen.getByRole("button", { name: "Format document" }),
    ).toBeDisabled();
    expect(editor.run).not.toHaveBeenCalled();
  });

  it("recognizes an asynchronously registered formatter and cleans up its readiness probe", async () => {
    vi.useFakeTimers();
    editor.supported = false;
    try {
      const { unmount } = render(
        <CodeEditor value="{}" language="json" onChange={() => {}} />,
      );
      await act(async () => {});
      expect(
        screen.getByRole("button", { name: "Format document" }),
      ).toBeDisabled();
      editor.supported = true;
      await act(async () => vi.advanceTimersByTime(250));
      expect(
        screen.getByRole("button", { name: "Format document" }),
      ).toBeEnabled();
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows copying read-only source but blocks all mutation paths including synthetic editor events", async () => {
    const change = vi.fn(),
      save = vi.fn(),
      reset = vi.fn(),
      imported = vi.fn(),
      language = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { container, rerender } = render(
      <CodeEditor
        value="read-only"
        onChange={change}
        readOnly
        onSave={save}
        onReset={reset}
        onImport={imported}
        onLanguageChange={language}
      />,
    );
    await screen.findByTestId("monaco");
    for (const name of [
      "Format document",
      "Save source",
      "Reset source",
      "Import source file",
    ])
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mock editor change" }));
    fireEvent.keyDown(container.querySelector(".code-editor")!, {
      key: "s",
      ctrlKey: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy source" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("read-only"));
    vi.mocked(ensureEditorLanguage).mockRejectedValueOnce(new Error("Offline"));
    rerender(
      <CodeEditor
        value="read-only"
        onChange={change}
        language="sql"
        readOnly
        onSave={save}
        onReset={reset}
        onImport={imported}
        onLanguageChange={language}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "plain text fallback",
    );
    const textarea = screen.getByRole("textbox", { name: "Source code" });
    expect(textarea).toHaveAttribute("readonly");
    fireEvent.change(textarea, { target: { value: "changed" } });
    expect(change).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    expect(imported).not.toHaveBeenCalled();
  });

  it("reports denied clipboard access without claiming that source was copied", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    render(<CodeEditor value="source" onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy source" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Clipboard access is unavailable",
    );
    expect(
      screen.queryByText("Source copied to clipboard."),
    ).not.toBeInTheDocument();
  });

  it("downloads only the displayed source with a safe local filename and releases its object URL", async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn().mockReturnValue("blob:local-source");
    const revokeObjectURL = vi.fn();
    class LocalURL extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    }
    vi.stubGlobal("URL", LocalURL);
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("my_odd_name.java");
        expect(this.href).toBe("blob:local-source");
      });
    try {
      render(
        <CodeEditor
          value="public class Main {}"
          onChange={() => {}}
          filename="../my odd:name.java"
          readOnly
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Download source" }));
      expect(click).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0][0] as Blob;
      expect(blob).toBeInstanceOf(Blob);
      expect(blob.size).toBe(new Blob(["public class Main {}"]).size);
      expect(blob.type).toBe("text/plain;charset=utf-8");
      await act(async () => vi.runOnlyPendingTimers());
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:local-source");
    } finally {
      vi.useRealTimers();
    }
  });

  it("requires confirmation before reset and importing over existing source", async () => {
    const reset = vi.fn(),
      imported = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { container } = render(
      <CodeEditor
        value="existing source"
        onChange={() => {}}
        onReset={reset}
        onImport={imported}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reset source" }));
    expect(reset).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Reset source" }));
    expect(reset).toHaveBeenCalledTimes(1);
    fireEvent.change(importInput(container), {
      target: { files: [sourceFile("imported source")] },
    });
    await waitFor(() =>
      expect(imported).toHaveBeenCalledWith("imported source", "Imported.java"),
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("Replace the current source"),
    );
  });

  it("rejects oversized or binary imports without changing the learner's source", async () => {
    const imported = vi.fn();
    const { container } = render(
      <CodeEditor value="" onChange={() => {}} onImport={imported} />,
    );
    const large = sourceFile("x".repeat(100_001));
    fireEvent.change(importInput(container), { target: { files: [large] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "100 KB or less",
    );
    expect(large.text).not.toHaveBeenCalled();
    fireEvent.change(importInput(container), {
      target: { files: [sourceFile("binary\0bytes")] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Binary files are not supported",
    );
    expect(imported).not.toHaveBeenCalled();
  });

  it("preserves edits made while a selected source file is still loading", async () => {
    const imported = vi.fn();
    let finish!: (value: string) => void;
    const file = sourceFile("from file");
    Object.defineProperty(file, "text", {
      value: vi.fn().mockReturnValue(
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
      ),
    });
    const { container, rerender } = render(
      <CodeEditor value="old" onChange={() => {}} onImport={imported} />,
    );
    fireEvent.change(importInput(container), { target: { files: [file] } });
    rerender(
      <CodeEditor value="new edit" onChange={() => {}} onImport={imported} />,
    );
    await act(async () => finish("from file"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your source changed while the file was loading",
    );
    expect(imported).not.toHaveBeenCalled();
  });

  it("does not import into another file if the active tab changed while reading", async () => {
    const imported = vi.fn();
    let finish!: (value: string) => void;
    const file = sourceFile("from file");
    Object.defineProperty(file, "text", {
      value: vi.fn().mockReturnValue(
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
      ),
    });
    const { container, rerender } = render(
      <CodeEditor
        value="same source"
        filename="First.java"
        onChange={() => {}}
        onImport={imported}
      />,
    );
    fireEvent.change(importInput(container), { target: { files: [file] } });
    rerender(
      <CodeEditor
        value="same source"
        filename="Other.java"
        onChange={() => {}}
        onImport={imported}
      />,
    );
    await act(async () => finish("from file"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your source changed while the file was loading",
    );
    expect(imported).not.toHaveBeenCalled();
  });

  it("disposes the real cursor subscription when the workbench unmounts", async () => {
    const { unmount } = render(
      <CodeEditor value="source" onChange={() => {}} />,
    );
    await screen.findByTestId("monaco");
    unmount();
    expect(editor.dispose).toHaveBeenCalledTimes(1);
  });
});
