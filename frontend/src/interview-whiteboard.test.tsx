import { useState } from "react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { InterviewWhiteboard } from "./interview-whiteboard";
import {
  emptyWhiteboard,
  exportWhiteboardSvg,
  parseWhiteboard,
  whiteboardSummary,
  type WhiteboardObject,
  type WhiteboardValue,
} from "./interview-whiteboard-model";

const rectangle: WhiteboardObject = {
  id: "rect-one",
  type: "rect",
  x: 80,
  y: 80,
  width: 240,
  height: 120,
  color: "ink",
  strokeWidth: 4,
};
const original = (): WhiteboardValue => ({
  version: 1,
  objects: [structuredClone(rectangle)],
  notes: "Private diagram reasoning",
});
const changed = vi.fn();
function Harness({
  initial = emptyWhiteboard(),
  disabled = false,
}: {
  initial?: WhiteboardValue;
  disabled?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <pre data-testid="saved-draft">{JSON.stringify(value)}</pre>
      <InterviewWhiteboard
        value={value}
        disabled={disabled}
        onChange={(next) => {
          changed(next);
          setValue(next);
        }}
      />
    </>
  );
}
function value(): WhiteboardValue {
  return JSON.parse(screen.getByTestId("saved-draft").textContent!);
}
function keyboard() {
  fireEvent.click(
    screen.getByText("Keyboard drawing controls", { exact: true }),
  );
}
function canvas() {
  return screen.getByRole("img", { name: "Interview diagram canvas" });
}
function boundCanvas() {
  vi.spyOn(canvas(), "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1200,
    bottom: 800,
    width: 1200,
    height: 800,
    toJSON: () => ({}),
  });
}
beforeEach(() => {
  changed.mockClear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("PointerEvent", MouseEvent);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("bounded whiteboard data and safe exports", () => {
  it("roundtrips all four original primitives without sharing mutable caller data", () => {
    const diagram: WhiteboardValue = {
      version: 1,
      notes: "Explain queue ownership.",
      objects: [
        rectangle,
        {
          id: "stroke",
          type: "stroke",
          points: [
            [0, 0],
            [1200, 800],
          ],
          width: 2,
          color: "accent",
        },
        {
          id: "arrow",
          type: "arrow",
          x1: 80,
          y1: 80,
          x2: 500,
          y2: 300,
          strokeWidth: 8,
          color: "blue",
        },
        {
          id: "text",
          type: "text",
          x: 100,
          y: 200,
          text: "Queue\nConsumer",
          fontSize: 24,
          color: "green",
        },
      ],
    };
    const parsed = parseWhiteboard(diagram)!;
    expect(parsed).toEqual(diagram);
    parsed.objects.splice(0, 1);
    expect(diagram.objects).toHaveLength(4);
    const one = emptyWhiteboard();
    one.objects.push(rectangle);
    expect(emptyWhiteboard().objects).toEqual([]);
  });
  it("rejects unknown shapes, keys, duplicate IDs, nonfinite coordinates and escaping canvas extents", () => {
    const bad: unknown[] = [
      null,
      [],
      {},
      { ...emptyWhiteboard(), version: 2 },
      { ...emptyWhiteboard(), extra: true },
      { ...original(), objects: [rectangle, rectangle] },
      { ...original(), objects: [{ ...rectangle, x: NaN }] },
      { ...original(), objects: [{ ...rectangle, x: -1 }] },
      { ...original(), objects: [{ ...rectangle, x: 1100 }] },
      { ...original(), objects: [{ ...rectangle, height: 0 }] },
      {
        ...original(),
        objects: [{ ...rectangle, href: "https://example.test" }],
      },
      { ...original(), objects: [{ ...rectangle, type: "image" }] },
      { ...original(), objects: [{ ...rectangle, id: "../bad" }] },
      { ...original(), objects: [{ ...rectangle, color: ["ink"] }] },
      { ...original(), objects: [{ ...rectangle, color: { value: "ink" } }] },
      {
        ...original(),
        objects: [
          {
            id: "arrow",
            type: "arrow",
            x1: 1,
            y1: 1,
            x2: 1,
            y2: 1,
            color: "ink",
            strokeWidth: 4,
          },
        ],
      },
      { ...original(), notes: "x".repeat(2001) },
      { ...original(), notes: "bad\u0000text" },
      Object.assign(Object.create({ inherited: true }), emptyWhiteboard()),
    ];
    for (const input of bad) expect(parseWhiteboard(input)).toBeNull();
  });
  it("bounds object counts, per-stroke points, combined points, text and encoded bytes", () => {
    const stroke = (
      id: string,
      points: [number, number][],
    ): WhiteboardObject => ({
      id,
      type: "stroke",
      points,
      color: "ink",
      width: 4,
    });
    expect(
      parseWhiteboard({
        ...emptyWhiteboard(),
        objects: Array.from({ length: 101 }, (_, i) => ({
          ...rectangle,
          id: "rect-" + i,
        })),
      }),
    ).toBeNull();
    expect(
      parseWhiteboard({
        ...emptyWhiteboard(),
        objects: [
          stroke(
            "one",
            Array.from({ length: 257 }, () => [1, 2]),
          ),
        ],
      }),
    ).toBeNull();
    expect(
      parseWhiteboard({
        ...emptyWhiteboard(),
        objects: Array.from({ length: 16 }, (_, i) =>
          stroke(
            "stroke-" + i,
            Array.from({ length: 256 }, () => [1, 2]),
          ),
        ),
      }),
    ).toBeNull();
    const text = {
      id: "label",
      type: "text",
      x: 10,
      y: 10,
      color: "ink",
      fontSize: 16,
    };
    for (const label of [
      " ",
      "x".repeat(281),
      Array(11).fill("line").join("\n"),
    ])
      expect(
        parseWhiteboard({
          ...emptyWhiteboard(),
          objects: [{ ...text, text: label }],
        }),
      ).toBeNull();
    // Valid dimensions and point count, but long fractional coordinates exceed the UTF-8 budget.
    expect(
      parseWhiteboard({
        ...emptyWhiteboard(),
        objects: Array.from({ length: 16 }, (_, i) =>
          stroke(
            "fraction-" + i,
            Array.from({ length: 250 }, () => [1 / 3, 2 / 3]),
          ),
        ),
      }),
    ).toBeNull();
  });
  it("exports escaped SVG primitives and bounded textual summaries without raw HTML or network URLs", () => {
    const diagram: WhiteboardValue = {
      version: 1,
      notes: "Reasoning <private> & bounded.",
      objects: [
        {
          id: "label",
          type: "text",
          x: 20,
          y: 30,
          text: '<script>alert("x")</script> & Queue',
          fontSize: 24,
          color: "ink",
        },
      ],
    };
    const svg = exportWhiteboardSvg(diagram)!;
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("href=");
    expect(svg).toContain("Reasoning &lt;private&gt; &amp; bounded.");
    expect(whiteboardSummary(diagram)).toContain("Labels:");
    expect(whiteboardSummary(diagram, 24)).toHaveLength(24);
    expect(whiteboardSummary(diagram, 0)).toBe("");
    expect(exportWhiteboardSvg({ bad: true })).toBeNull();
  });
});

describe("controlled whiteboard editing", () => {
  it("adds keyboard rectangles and arrows with undo/redo while rejecting invalid dimensions", () => {
    render(<Harness />);
    keyboard();
    fireEvent.click(screen.getByRole("button", { name: "Rectangle" }));
    fireEvent.change(screen.getByLabelText("Object x", { exact: true }), {
      target: { value: "1100" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add rectangle" }));
    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("outside the canvas");
    fireEvent.change(screen.getByLabelText("Object x", { exact: true }), {
      target: { value: "80" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add rectangle" }));
    expect(value().objects[0]).toMatchObject({
      type: "rect",
      x: 80,
      width: 240,
    });
    fireEvent.click(screen.getByRole("button", { name: "Arrow" }));
    fireEvent.click(screen.getByRole("button", { name: "Add arrow" }));
    expect(value().objects).toHaveLength(2);
    fireEvent.click(
      screen.getByRole("button", { name: "Undo diagram change" }),
    );
    expect(value().objects).toHaveLength(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Redo diagram change" }),
    );
    expect(value().objects).toHaveLength(2);
  });
  it("offers a keyboard text alternative and safely renders labels as text", () => {
    render(<Harness />);
    keyboard();
    fireEvent.click(screen.getByRole("button", { name: "Text" }));
    const label = "<script>not code</script>";
    fireEvent.change(screen.getByLabelText("Text label", { exact: true }), {
      target: { value: label },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    expect(canvas().querySelector("text")?.textContent).toBe(label);
    expect(canvas().querySelector("script")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Diagram notes" }), {
      target: { value: "Client sends to queue; consumer owns retries." },
    });
    expect(value().notes).toBe("Client sends to queue; consumer owns retries.");
  });
  it("moves selected objects with bounded keyboard coordinates and supports deleting/undo", () => {
    render(<Harness initial={original()} />);
    keyboard();
    fireEvent.change(
      screen.getByRole("combobox", { name: "Drawing objects" }),
      { target: { value: rectangle.id } },
    );
    fireEvent.keyDown(canvas(), { key: "ArrowRight", shiftKey: true });
    expect(value().objects[0]).toMatchObject({ x: 90 });
    fireEvent.click(screen.getByRole("button", { name: "Move left" }));
    expect(value().objects[0]).toMatchObject({ x: 80 });
    fireEvent.keyDown(canvas(), { key: "Delete" });
    expect(value().objects).toHaveLength(0);
    fireEvent.click(
      screen.getByRole("button", { name: "Undo diagram change" }),
    );
    expect(value().objects[0]).toEqual(rectangle);
  });
  it("commits pointer strokes only on release and includes the final point", () => {
    render(<Harness />);
    boundCanvas();
    fireEvent.pointerDown(canvas(), {
      button: 0,
      clientX: 10,
      clientY: 20,
      pointerId: 1,
    });
    fireEvent.pointerMove(canvas(), { clientX: 30, clientY: 40, pointerId: 1 });
    expect(changed).not.toHaveBeenCalled();
    fireEvent.pointerUp(canvas(), { clientX: 50, clientY: 60, pointerId: 1 });
    expect(value().objects[0]).toMatchObject({
      type: "stroke",
      points: [
        [10, 20],
        [30, 40],
        [50, 60],
      ],
    });
  });
  it("draws reversed rectangle drags, cancels interrupted strokes, and erases an object", () => {
    render(<Harness />);
    boundCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Rectangle" }));
    fireEvent.pointerDown(canvas(), { button: 0, clientX: 300, clientY: 200 });
    fireEvent.pointerUp(canvas(), { clientX: 100, clientY: 50 });
    expect(value().objects[0]).toMatchObject({
      type: "rect",
      x: 100,
      y: 50,
      width: 200,
      height: 150,
    });
    fireEvent.click(screen.getByRole("button", { name: "Pen" }));
    fireEvent.pointerDown(canvas(), { button: 0, clientX: 50, clientY: 60 });
    fireEvent.pointerCancel(canvas());
    expect(value().objects).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Eraser" }));
    fireEvent.pointerDown(canvas().querySelector("[data-object-id]")!, {
      button: 0,
      bubbles: true,
    });
    expect(value().objects).toHaveLength(0);
  });
  it("requires confirmation before clearing and permits undo of the cleared diagram and notes", () => {
    render(<Harness initial={original()} />);
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Clear diagram" }));
    expect(value()).toEqual(original());
    fireEvent.click(screen.getByRole("button", { name: "Clear diagram" }));
    expect(value()).toEqual(emptyWhiteboard());
    fireEvent.click(
      screen.getByRole("button", { name: "Undo diagram change" }),
    );
    expect(value()).toEqual(original());
  });
  it("bounds undo history to twenty changes and discards redo after a new edit", () => {
    render(<Harness />);
    const notes = screen.getByRole("textbox", { name: "Diagram notes" });
    for (let i = 0; i < 25; i++)
      fireEvent.change(notes, { target: { value: String(i) } });
    const undo = screen.getByRole("button", { name: "Undo diagram change" });
    for (let i = 0; i < 20; i++) fireEvent.click(undo);
    expect(value().notes).toBe("4");
    expect(undo).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Redo diagram change" }),
    ).toBeEnabled();
    fireEvent.change(notes, { target: { value: "A new reasoning branch" } });
    expect(
      screen.getByRole("button", { name: "Redo diagram change" }),
    ).toBeDisabled();
  });
  it("also resets undo for an external value replacement without requiring a revision key", () => {
    function ExternalHarness() {
      const [draft, setDraft] = useState(original);
      return (
        <>
          <button
            onClick={() =>
              setDraft({
                ...emptyWhiteboard(),
                notes: "Authoritative replacement",
              })
            }
          >
            Load replacement
          </button>
          <InterviewWhiteboard
            value={draft}
            onChange={(next) => {
              changed(next);
              setDraft(next);
            }}
          />
        </>
      );
    }
    render(<ExternalHarness />);
    fireEvent.change(screen.getByRole("textbox", { name: "Diagram notes" }), {
      target: { value: "Local note" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load replacement" }));
    expect(screen.getByRole("textbox", { name: "Diagram notes" })).toHaveValue(
      "Authoritative replacement",
    );
    expect(
      screen.getByRole("button", { name: "Undo diagram change" }),
    ).toBeDisabled();
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it("resets local undo when the parent loads authoritative data and rejects an old in-flight gesture", () => {
    const onChange = vi.fn();
    function ReloadHarness() {
      const [draft, setDraft] = useState(original);
      const [revision, setRevision] = useState("one");
      return (
        <>
          <button onClick={() => setRevision("two")}>
            Load saved revision
          </button>
          <InterviewWhiteboard
            value={draft}
            onChange={(next) => {
              onChange(next);
              setDraft(next);
            }}
            revisionKey={revision}
          />
        </>
      );
    }
    render(<ReloadHarness />);
    fireEvent.change(screen.getByRole("textbox", { name: "Diagram notes" }), {
      target: { value: "Local edit" },
    });
    expect(
      screen.getByRole("button", { name: "Undo diagram change" }),
    ).toBeEnabled();
    boundCanvas();
    fireEvent.pointerDown(canvas(), { button: 0, clientX: 1, clientY: 2 });
    fireEvent.click(
      screen.getByRole("button", { name: "Load saved revision" }),
    );
    fireEvent.pointerUp(canvas(), { clientX: 80, clientY: 90 });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Undo diagram change" }),
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loaded a newer diagram",
    );
  });
  it("never replaces malformed parent data or permits edits while disabled", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <InterviewWhiteboard value={original()} onChange={onChange} disabled />,
    );
    expect(screen.getByRole("button", { name: "Rectangle" })).toBeDisabled();
    expect(
      screen.getByRole("textbox", { name: "Diagram notes" }),
    ).toBeDisabled();
    fireEvent.keyDown(canvas(), { key: "Delete" });
    expect(onChange).not.toHaveBeenCalled();
    rerender(
      <InterviewWhiteboard
        value={
          {
            version: 1,
            objects: [{ type: "image" }],
            notes: "",
          } as unknown as WhiteboardValue
        }
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "saved diagram is invalid",
    );
    expect(screen.getByRole("button", { name: "Download SVG" })).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();
  });
  it("fits and zooms without editing the model and reports unavailable full screen honestly", async () => {
    const onError = vi.fn();
    render(
      <InterviewWhiteboard
        value={original()}
        onChange={changed}
        onError={onError}
      />,
    );
    fireEvent.change(
      screen.getByRole("combobox", { name: "Whiteboard zoom" }),
      { target: { value: "150" } },
    );
    expect(canvas()).toHaveStyle({ width: "150%" });
    fireEvent.click(screen.getByRole("button", { name: "Fit canvas" }));
    expect(canvas()).toHaveStyle({ width: "100%" });
    fireEvent.click(
      screen.getByRole("button", { name: "Enter whiteboard full screen" }),
    );
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(
        expect.stringContaining("unavailable"),
      ),
    );
    expect(changed).not.toHaveBeenCalled();
  });
  it("downloads only a fixed-name authored SVG and warns that notes are included", () => {
    const create = vi.fn((blob: Blob) => {
      expect(blob.type).toBe("image/svg+xml;charset=utf-8");
      return "blob:synthetic-whiteboard";
    });
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: create,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
    const clicked = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    render(<Harness initial={original()} />);
    fireEvent.click(screen.getByRole("button", { name: "Download SVG" }));
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0]).toBeInstanceOf(Blob);
    expect(clicked).toHaveBeenCalledOnce();
    expect(clicked.mock.contexts[0]).toHaveAttribute(
      "download",
      "quavik-interview-diagram.svg",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "includes diagram text and notes",
    );
    expect(changed).not.toHaveBeenCalled();
  });
});
