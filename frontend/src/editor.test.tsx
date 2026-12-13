import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
vi.mock("@monaco-editor/react", () => ({
  default: ({
    options,
    language,
    value,
    onChange,
  }: {
    options: { ariaLabel: string; readOnly: boolean };
    language: string;
    value: string;
    onChange: (source: string) => void;
  }) => (
    <div data-testid="monaco" data-language={language}>
      <textarea
        aria-label={options.ariaLabel}
        readOnly={options.readOnly}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  ),
  loader: { config: vi.fn() },
}));
vi.mock("monaco-editor/editor/editor.api.js", () => ({}));
vi.mock("monaco-editor/internal/common/workers.js", () => ({}));
vi.mock(
  "../node_modules/monaco-editor/esm/vs/editor/editor.api.js",
  () => ({}),
);
vi.mock("monaco-editor/editor/editor.worker.js?worker", () => ({
  default: class {},
}));
vi.mock("monaco-editor/language/json/json.worker.js?worker", () => ({
  default: class {},
}));
vi.mock("monaco-editor/languages/definitions/java/register.js", () => ({}));
vi.mock("monaco-editor/languages/definitions/sql/register.js", () => ({}));
vi.mock("monaco-editor/languages/definitions/markdown/register.js", () => ({}));
vi.mock("monaco-editor/language/json/monaco.contribution.js", () => ({}));
vi.mock("./editor-languages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./editor-languages")>()),
  ensureEditorLanguage: vi.fn().mockResolvedValue(undefined),
}));
import { CodeEditor } from "./editor";
import { ensureEditorLanguage } from "./editor-languages";
beforeEach(() =>
  vi.mocked(ensureEditorLanguage).mockReset().mockResolvedValue(undefined),
);
afterEach(cleanup);

describe("reusable code editor", () => {
  it("edits in Monaco inside a form without exposing mode switches or submitting", async () => {
    const submit = vi.fn((event) => event.preventDefault());
    function Workspace() {
      const [value, setValue] = useState("class Example {}");
      return (
        <form onSubmit={submit}>
          <CodeEditor
            value={value}
            onChange={setValue}
            filename="Example.java"
            ariaLabel="Private Java source"
          />
          <button type="submit">Save private source</button>
        </form>
      );
    }
    render(<Workspace />);
    expect(await screen.findByTestId("monaco")).toHaveAttribute(
      "data-language",
      "java",
    );
    expect(
      screen.queryByRole("button", {
        name: /Use (accessible text|Monaco) editor/,
      }),
    ).not.toBeInTheDocument();
    const source = screen.getByRole("textbox", { name: "Private Java source" });
    expect(source).toHaveValue("class Example {}");
    fireEvent.change(source, { target: { value: "class Fixed {}" } });
    expect(source).toHaveValue("class Fixed {}");
    fireEvent.click(screen.getByLabelText("Editor settings"));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Save private source" }),
    );
    expect(submit).toHaveBeenCalledTimes(1);
  });
  it("offers read-only syntax editing without implying JSON execution", async () => {
    render(
      <CodeEditor
        value={'{"title":"A lesson"}'}
        onChange={() => {}}
        language="json"
        filename="lesson.json"
        ariaLabel="Content JSON"
        readOnly
      />,
    );
    expect(await screen.findByTestId("monaco")).toHaveAttribute(
      "data-language",
      "json",
    );
    expect(screen.getByText("lesson.json")).toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "Content JSON" }),
    ).toHaveAttribute("readonly");
    expect(
      screen.getByText("Reference source. No changes are saved."),
    ).toBeInTheDocument();
  });
  it("preserves editable source in a plain text fallback only when syntax loading fails", async () => {
    vi.mocked(ensureEditorLanguage).mockRejectedValueOnce(new Error("Offline"));
    function Workspace() {
      const [value, setValue] = useState("class Preserved {}");
      return (
        <CodeEditor
          value={value}
          onChange={setValue}
          ariaLabel="Preserved source"
        />
      );
    }
    render(<Workspace />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Syntax highlighting could not load. Your source is preserved in a plain text fallback.",
    );
    expect(screen.queryByTestId("monaco")).not.toBeInTheDocument();
    const source = screen.getByRole("textbox", { name: "Preserved source" });
    expect(source).toHaveValue("class Preserved {}");
    fireEvent.change(source, { target: { value: "class StillEditable {}" } });
    expect(source).toHaveValue("class StillEditable {}");
    expect(
      screen.getByRole("button", { name: "Format document" }),
    ).toBeDisabled();
  });
});
