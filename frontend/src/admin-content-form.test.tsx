import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import {
  AdminContentForm,
  ContentPreview,
  SqlExpectedRows,
} from "./admin-content-form";
import { newContent, type AdminRecord } from "./admin-model";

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
      value={value}
      disabled={readOnly}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
afterEach(cleanup);

function FormHarness({
  item,
  onChange = () => {},
  disabled = false,
}: {
  item: AdminRecord;
  onChange?: (item: AdminRecord) => void;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(item);
  return (
    <AdminContentForm
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      isNew
      disabled={disabled}
    />
  );
}

describe("friendly content authoring", () => {
  it("keeps historical lesson fields and knowledge check repeaters lossless while retaining unknown fields", () => {
    const changed = vi.fn();
    render(
      <FormHarness
        item={{ ...newContent("LESSON"), extension: { preserve: true } }}
        onChange={changed}
      />,
    );
    fireEvent.change(screen.getByLabelText("Content title"), {
      target: { value: "A practical lesson" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add knowledge check" }),
    );
    fireEvent.change(screen.getByLabelText("Check 1 question"), {
      target: { value: "Which boundary is atomic?" },
    });
    fireEvent.change(screen.getByLabelText("Check 1 correct option"), {
      target: { value: "2" },
    });
    expect(changed.mock.lastCall?.[0]).toMatchObject({
      title: "A practical lesson",
      extension: { preserve: true },
      checks: [
        {
          question: "Which boundary is atomic?",
          answer: 2,
          options: ["", "", "", ""],
        },
      ],
    });
    expect(screen.getByLabelText("Lesson content")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Advanced content JSON"),
    ).toBeInTheDocument();
  });
  it("clears stale reference attestation when source or private cases change", async () => {
    const changed = vi.fn();
    render(
      <FormHarness
        item={{
          ...newContent("DSA"),
          referenceValidated: true,
          customEvaluator: { version: 7 },
        }}
        onChange={changed}
      />,
    );
    await screen.findByLabelText("Reviewed reference code");
    fireEvent.change(screen.getByLabelText("Reviewed reference code"), {
      target: { value: "public class Solution {}" },
    });
    expect(
      screen.getByRole("checkbox", { name: /I ran the project/ }),
    ).not.toBeChecked();
    fireEvent.click(
      screen.getByRole("button", { name: "Add private evaluation case" }),
    );
    fireEvent.change(screen.getByLabelText("Private case 1 expected output"), {
      target: { value: "42" },
    });
    expect(changed.mock.lastCall?.[0]).toMatchObject({
      referenceValidated: false,
      evaluationCases: [{ input: "", output: "42" }],
      customEvaluator: { version: 7 },
    });
    expect(
      screen.queryByLabelText("Reference preflight source"),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Open reference preflight" }),
    );
    const preflight = await screen.findByLabelText(
      "Reference preflight source",
    );
    expect(preflight).toBeInTheDocument();
    fireEvent.change(preflight, {
      target: { value: "class ReviewedDraft {}" },
    });
    expect(screen.getByLabelText("Reviewed reference code")).toHaveValue(
      "class ReviewedDraft {}",
    );
    expect(changed.mock.lastCall?.[0]).toMatchObject({
      referenceValidated: false,
      referenceCode: "class ReviewedDraft {}",
    });
  });
  it("authors SQL fixture rows without coercing numeric, text, and null values", async () => {
    const changed = vi.fn();
    render(
      <FormHarness
        item={{
          ...newContent("SQL"),
          resultColumns: ["id", "label", "amount"],
          sqlEvaluatorCases: [
            { label: "boundary", seed: "", rows: [[4, "Studio D", null]] },
          ],
        }}
        onChange={changed}
      />,
    );
    await screen.findByLabelText("Table definitions (DDL)");
    expect(
      screen.getByLabelText("SQL fixture 1 expected results row 1 id type"),
    ).toHaveValue("number");
    expect(
      screen.getByLabelText("SQL fixture 1 expected results row 1 amount type"),
    ).toHaveValue("null");
    fireEvent.change(
      screen.getByLabelText("SQL fixture 1 expected results row 1 label value"),
      { target: { value: "Studio E" } },
    );
    expect(changed.mock.lastCall?.[0].sqlEvaluatorCases[0].rows).toEqual([
      [4, "Studio E", null],
    ]);
    fireEvent.change(screen.getByLabelText("Table definitions (DDL)"), {
      target: { value: "CREATE TABLE sample(id INT);" },
    });
    fireEvent.change(screen.getByLabelText("Visible synthetic seed rows"), {
      target: { value: "INSERT INTO sample VALUES(4);" },
    });
    expect(changed.mock.lastCall?.[0].schema).toContain(
      "CREATE TABLE sample(id INT);\n\n-- Synthetic rows\nINSERT INTO sample VALUES(4);",
    );
  });
  it("keeps incident steps, evidence, allowed files, questions, and rubric in named forms", () => {
    render(<FormHarness item={newContent("INCIDENT")} />);
    for (const label of [
      "1. Symptom",
      "4. Reproduction",
      "9. Reflection",
      "Fictional support ticket",
      "Follow-up constraint",
    ])
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add evidence" }));
    expect(screen.getByLabelText("Evidence 1 text")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Add interview question" }),
    );
    expect(screen.getByLabelText("Interview questions 1")).toBeInTheDocument();
  });
  it("renders a sanitized preview that excludes private solutions and evaluator cases", () => {
    render(
      <ContentPreview
        value={{
          ...newContent("DSA"),
          title: "Safe preview",
          body: "<script>window.bad=1</script>\n\n**Original explanation**",
          solution: "PROTECTED_SOLUTION",
          referenceCode: "PROTECTED_REFERENCE",
          evaluationCases: [
            { input: "PRIVATE_INPUT", output: "PRIVATE_OUTPUT" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Original explanation")).toBeInTheDocument();
    for (const text of [
      "PROTECTED_SOLUTION",
      "PROTECTED_REFERENCE",
      "PRIVATE_INPUT",
      "PRIVATE_OUTPUT",
    ])
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
  });
  it("locks all form controls and the code editor during an in-flight save", async () => {
    render(<FormHarness item={newContent("DSA")} disabled />);
    await waitFor(() =>
      expect(screen.getByLabelText("Starter code")).toBeDisabled(),
    );
    expect(screen.getByLabelText("Content title")).toBeDisabled();
    expect(screen.getByLabelText("Content type")).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: /I ran the project/ }),
    ).toBeDisabled();
  });
  it("keeps SQL zero, empty text, and NULL distinct when adding or changing typed rows", () => {
    function Rows() {
      const [rows, setRows] = useState<(string | number | null)[][]>([
        [0, "", null],
      ]);
      return (
        <SqlExpectedRows
          label="Fixture"
          rows={rows}
          columns={["n", "s", "missing"]}
          onChange={setRows}
        />
      );
    }
    render(<Rows />);
    expect(screen.getByLabelText("Fixture row 1 n value")).toHaveValue(0);
    expect(screen.getByLabelText("Fixture row 1 s value")).toHaveValue("");
    expect(screen.getByLabelText("Fixture row 1 missing value")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Add expected row" }));
    expect(screen.getByLabelText("Fixture row 2 n type")).toHaveValue("string");
  });
});
