import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  ArrowUpRight,
  Download,
  Eraser,
  Maximize2,
  Minimize2,
  MousePointer2,
  PenLine,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import {
  emptyWhiteboard,
  exportWhiteboardSvg,
  parseWhiteboard,
  strokePath,
  WHITEBOARD_HEIGHT,
  WHITEBOARD_MAX_OBJECTS,
  WHITEBOARD_WIDTH,
  type WhiteboardColor,
  type WhiteboardObject,
  type WhiteboardPoint,
  type WhiteboardValue,
} from "./interview-whiteboard-model";
import "./interview-whiteboard.css";

export interface InterviewWhiteboardProps {
  value: WhiteboardValue;
  onChange: (value: WhiteboardValue) => void;
  disabled?: boolean;
  /** Change when loading an authoritative saved workspace; old undo cannot replace it. */
  revisionKey?: string | number;
  onError?: (message: string) => void;
}
type Tool = "select" | "pen" | "rect" | "arrow" | "text" | "eraser";
type Drag = {
  id: string;
  tool: "pen" | "rect" | "arrow";
  start: WhiteboardPoint;
  points: WhiteboardPoint[];
  base: string;
  revision: string | number | undefined;
  pointerId: number;
};
type History = {
  signature: string;
  revision: string | number | undefined;
  past: WhiteboardValue[];
  future: WhiteboardValue[];
  external: boolean;
};
const id = () => "object-" + crypto.randomUUID();
const clamp = (n: number, max: number) =>
  Math.round(Math.max(0, Math.min(max, n)) * 10) / 10;
const colors: WhiteboardColor[] = ["ink", "accent", "blue", "green"];
function shifted(
  object: WhiteboardObject,
  dx: number,
  dy: number,
): WhiteboardObject {
  const points: WhiteboardPoint[] =
    object.type === "stroke"
      ? object.points
      : object.type === "arrow"
        ? [
            [object.x1, object.y1],
            [object.x2, object.y2],
          ]
        : object.type === "rect"
          ? [
              [object.x, object.y],
              [object.x + object.width, object.y + object.height],
            ]
          : [[object.x, object.y]];
  const xs = points.map(([x]) => x),
    ys = points.map(([, y]) => y);
  const x = Math.max(
    -Math.min(...xs),
    Math.min(dx, WHITEBOARD_WIDTH - Math.max(...xs)),
  );
  const y = Math.max(
    -Math.min(...ys),
    Math.min(dy, WHITEBOARD_HEIGHT - Math.max(...ys)),
  );
  if (object.type === "stroke")
    return { ...object, points: object.points.map(([a, b]) => [a + x, b + y]) };
  if (object.type === "arrow")
    return {
      ...object,
      x1: object.x1 + x,
      x2: object.x2 + x,
      y1: object.y1 + y,
      y2: object.y2 + y,
    };
  return { ...object, x: object.x + x, y: object.y + y };
}
function description(object: WhiteboardObject, index: number) {
  return `${index + 1}. ${object.type === "text" ? `Text: ${object.text.slice(0, 60)}` : object.type === "rect" ? "Rectangle" : object.type === "stroke" ? "Pen stroke" : "Arrow"}`;
}
function Primitive({
  object,
  marker,
}: {
  object: WhiteboardObject;
  marker: string;
}) {
  if (object.type === "stroke")
    return (
      <path
        d={strokePath(object.points)}
        fill="none"
        stroke="currentColor"
        strokeWidth={object.width}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  if (object.type === "rect")
    return (
      <rect
        x={object.x}
        y={object.y}
        width={object.width}
        height={object.height}
        fill="none"
        stroke="currentColor"
        strokeWidth={object.strokeWidth}
      />
    );
  if (object.type === "arrow")
    return (
      <path
        d={`M${object.x1} ${object.y1} L${object.x2} ${object.y2}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={object.strokeWidth}
        markerEnd={`url(#${marker}-${object.color})`}
      />
    );
  return (
    <text
      x={object.x}
      y={object.y}
      fill="currentColor"
      fontSize={object.fontSize}
    >
      {object.text.split(/\r?\n/).map((line, i) => (
        <tspan key={i} x={object.x} dy={i ? "1.2em" : 0}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

export function InterviewWhiteboard({
  value,
  onChange,
  disabled = false,
  revisionKey,
  onError,
}: InterviewWhiteboardProps) {
  const parsed = useMemo(() => parseWhiteboard(value), [value]);
  const diagram = parsed ?? emptyWhiteboard();
  const signature = JSON.stringify(diagram);
  const [history, setHistory] = useState<History>({
    signature,
    revision: revisionKey,
    past: [],
    future: [],
    external: false,
  });
  if (history.signature !== signature || history.revision !== revisionKey)
    setHistory({
      signature,
      revision: revisionKey,
      past: [],
      future: [],
      external: true,
    });
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState<WhiteboardColor>("ink");
  const [width, setWidth] = useState<2 | 4 | 8>(4);
  const [zoom, setZoom] = useState(100);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [fullScreen, setFullScreen] = useState(false);
  const [form, setForm] = useState({
    x: 80,
    y: 80,
    width: 240,
    height: 120,
    endX: 440,
    endY: 200,
    text: "",
    fontSize: 24 as 16 | 24 | 32,
  });
  const root = useRef<HTMLElement>(null);
  const prefix = useId().replaceAll(":", "");
  const readOnly = disabled || !parsed;
  const active = diagram.objects.find((object) => object.id === selected);
  useEffect(() => {
    const changed = () =>
      setFullScreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  function fail(text: string) {
    setError(text);
    onError?.(text);
  }
  function change(next: WhiteboardValue, notice: string) {
    if (readOnly) return;
    const valid = parseWhiteboard(next);
    if (!valid) {
      fail(
        "The diagram exceeds its limits or an object is outside the canvas. Existing work is unchanged.",
      );
      return;
    }
    if (JSON.stringify(valid) === signature) return;
    setHistory({
      signature: JSON.stringify(valid),
      revision: revisionKey,
      past: [...history.past, diagram].slice(-20),
      future: [],
      external: false,
    });
    setError("");
    setMessage(notice);
    onChange(valid);
  }
  function add(object: WhiteboardObject) {
    change(
      { ...diagram, objects: [...diagram.objects, object] },
      "Object added to your workspace draft.",
    );
  }
  function remove(objectId: string) {
    change(
      {
        ...diagram,
        objects: diagram.objects.filter((object) => object.id !== objectId),
      },
      "Object removed. Undo is available.",
    );
    setSelected("");
  }
  function move(dx: number, dy: number) {
    if (active)
      change(
        {
          ...diagram,
          objects: diagram.objects.map((object) =>
            object.id === active.id ? shifted(object, dx, dy) : object,
          ),
        },
        "Selected object moved.",
      );
  }
  function undo(redo = false) {
    if (readOnly) return;
    const target = redo ? history.future[0] : history.past.at(-1);
    if (!target) return;
    setHistory({
      signature: JSON.stringify(target),
      revision: revisionKey,
      past: redo
        ? [...history.past, diagram].slice(-20)
        : history.past.slice(0, -1),
      future: redo
        ? history.future.slice(1)
        : [diagram, ...history.future].slice(0, 20),
      external: false,
    });
    setError("");
    setMessage(redo ? "Change restored." : "Change undone.");
    onChange(parseWhiteboard(target)!);
  }
  function point(event: PointerEvent<SVGSVGElement>): WhiteboardPoint {
    const box = event.currentTarget.getBoundingClientRect();
    return [
      clamp(
        ((event.clientX - box.left) * WHITEBOARD_WIDTH) /
          Math.max(1, box.width),
        WHITEBOARD_WIDTH,
      ),
      clamp(
        ((event.clientY - box.top) * WHITEBOARD_HEIGHT) /
          Math.max(1, box.height),
        WHITEBOARD_HEIGHT,
      ),
    ];
  }
  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    if (readOnly || event.button !== 0) return;
    const hit =
      event.target instanceof Element
        ? event.target
            .closest("[data-object-id]")
            ?.getAttribute("data-object-id")
        : null;
    if (tool === "select" || tool === "eraser") {
      if (hit && tool === "eraser") remove(hit);
      else setSelected(hit ?? "");
      event.currentTarget.focus();
      return;
    }
    const start = point(event);
    if (tool === "text") {
      if (!form.text.trim()) {
        fail(
          "Enter a text label in Keyboard drawing controls first, then click its position or choose Add text.",
        );
        return;
      }
      add({
        id: id(),
        type: "text",
        x: start[0],
        y: start[1],
        text: form.text,
        fontSize: form.fontSize,
        color,
      });
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({
      id: id(),
      tool,
      start,
      points: [start],
      base: signature,
      revision: revisionKey,
      pointerId: event.pointerId,
    });
  }
  function dragObject(current: Drag): WhiteboardObject {
    const end = current.points.at(-1)!;
    if (current.tool === "pen")
      return {
        id: current.id,
        type: "stroke",
        points:
          current.points.length === 1
            ? [current.start, current.start]
            : current.points,
        color,
        width,
      };
    if (current.tool === "rect")
      return {
        id: current.id,
        type: "rect",
        x: Math.min(current.start[0], end[0]),
        y: Math.min(current.start[1], end[1]),
        width: Math.abs(end[0] - current.start[0]),
        height: Math.abs(end[1] - current.start[1]),
        color,
        strokeWidth: width,
      };
    return {
      id: current.id,
      type: "arrow",
      x1: current.start[0],
      y1: current.start[1],
      x2: end[0],
      y2: end[1],
      color,
      strokeWidth: width,
    };
  }
  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    if (
      !drag ||
      readOnly ||
      drag.base !== signature ||
      drag.revision !== revisionKey ||
      drag.pointerId !== event.pointerId
    )
      return;
    const next = point(event);
    if (drag.tool === "pen" && drag.points.length >= 256) {
      setMessage(
        "Stroke point limit reached. Release to finish, then start another stroke.",
      );
      return;
    }
    setDrag({
      ...drag,
      points: drag.tool === "pen" ? [...drag.points, next] : [drag.start, next],
    });
  }
  function pointerUp(event: PointerEvent<SVGSVGElement>) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!readOnly && drag.base === signature && drag.revision === revisionKey) {
      const next = point(event);
      const finished =
        drag.tool === "pen"
          ? {
              ...drag,
              points:
                drag.points.length < 256 &&
                (next[0] !== drag.points.at(-1)![0] ||
                  next[1] !== drag.points.at(-1)![1])
                  ? [...drag.points, next]
                  : drag.points,
            }
          : { ...drag, points: [drag.start, next] };
      if (
        drag.tool === "pen" ||
        Math.hypot(next[0] - drag.start[0], next[1] - drag.start[1]) >= 1
      )
        add(dragObject(finished));
    }
    setDrag(null);
  }
  function addFromForm() {
    if (tool === "rect")
      add({
        id: id(),
        type: "rect",
        x: form.x,
        y: form.y,
        width: form.width,
        height: form.height,
        color,
        strokeWidth: width,
      });
    else if (tool === "arrow")
      add({
        id: id(),
        type: "arrow",
        x1: form.x,
        y1: form.y,
        x2: form.endX,
        y2: form.endY,
        color,
        strokeWidth: width,
      });
    else if (tool === "text")
      add({
        id: id(),
        type: "text",
        x: form.x,
        y: form.y,
        text: form.text,
        fontSize: form.fontSize,
        color,
      });
  }
  async function toggleFullScreen() {
    try {
      if (document.fullscreenElement === root.current)
        await document.exitFullscreen();
      else if (root.current?.requestFullscreen)
        await root.current.requestFullscreen();
      else
        fail(
          "Full screen is unavailable in this browser. Zoom and fit remain available.",
        );
    } catch {
      fail("Full screen is unavailable. Your diagram draft is unchanged.");
    }
  }
  function download() {
    const svg = exportWhiteboardSvg(parsed);
    if (!svg) return;
    const url = URL.createObjectURL(
      new Blob([svg], { type: "image/svg+xml;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "quavik-interview-diagram.svg";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(
      "SVG downloaded. It includes diagram text and notes; review before sharing.",
    );
  }
  const draft =
    drag?.base === signature && drag.revision === revisionKey && !readOnly
      ? dragObject(drag)
      : null;
  return (
    <section
      className="interview-whiteboard"
      aria-label="Interview whiteboard"
      ref={root}
    >
      <header className="iwb-header">
        <div>
          <h3>Whiteboard</h3>
          <p>Sketch the design. Keep your reasoning alongside it.</p>
        </div>
        <div className="iwb-view-actions">
          <label>
            Zoom
            <select
              aria-label="Whiteboard zoom"
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
            >
              {[50, 75, 100, 125, 150, 200, 300].map((value) => (
                <option key={value} value={value}>
                  {value}%
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => setZoom(100)}>
            Fit canvas
          </button>
          <button
            type="button"
            aria-label={
              fullScreen
                ? "Exit whiteboard full screen"
                : "Enter whiteboard full screen"
            }
            onClick={() => void toggleFullScreen()}
          >
            {fullScreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>
      <div className="iwb-toolbar" role="group" aria-label="Whiteboard tools">
        {(
          [
            ["select", "Select", MousePointer2],
            ["pen", "Pen", PenLine],
            ["rect", "Rectangle", Square],
            ["arrow", "Arrow", ArrowUpRight],
            ["text", "Text", Type],
            ["eraser", "Eraser", Eraser],
          ] as const
        ).map(([name, label, Icon]) => (
          <button
            key={name}
            type="button"
            disabled={readOnly}
            aria-pressed={tool === name}
            onClick={() => {
              setTool(name);
              setDrag(null);
            }}
          >
            <Icon size={15} aria-hidden="true" />
            {label}
          </button>
        ))}
        <label>
          Ink
          <select
            aria-label="Drawing color"
            value={color}
            disabled={readOnly}
            onChange={(event) =>
              setColor(event.target.value as WhiteboardColor)
            }
          >
            {colors.map((value) => (
              <option key={value} value={value}>
                {value[0].toUpperCase() + value.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Weight
          <select
            aria-label="Stroke width"
            value={width}
            disabled={readOnly}
            onChange={(event) =>
              setWidth(Number(event.target.value) as 2 | 4 | 8)
            }
          >
            {[2, 4, 8].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-label="Undo diagram change"
          disabled={readOnly || !history.past.length}
          onClick={() => undo()}
        >
          <Undo2 size={15} />
        </button>
        <button
          type="button"
          aria-label="Redo diagram change"
          disabled={readOnly || !history.future.length}
          onClick={() => undo(true)}
        >
          <Redo2 size={15} />
        </button>
        <button
          type="button"
          disabled={readOnly || (!diagram.objects.length && !diagram.notes)}
          onClick={() => {
            if (
              window.confirm(
                "Clear this diagram and its notes? You can undo this change in this session.",
              )
            )
              change(emptyWhiteboard(), "Diagram cleared. Undo is available.");
          }}
        >
          <Trash2 size={15} aria-hidden="true" />
          Clear diagram
        </button>
        <button type="button" disabled={!parsed} onClick={download}>
          <Download size={15} aria-hidden="true" />
          Download SVG
        </button>
      </div>
      {!parsed && (
        <p className="iwb-error" role="alert">
          The saved diagram is invalid. Editing is disabled; reload the saved
          workspace before continuing.
        </p>
      )}
      {error && (
        <p className="iwb-error" role="alert">
          {error}
        </p>
      )}
      <p className="iwb-help" id={`${prefix}-help`}>
        Pointer: drag to draw, or choose Eraser and click an object. Keyboard:
        use the drawing controls below. Select an object, then use arrow keys to
        move it (Shift: 10 units); Delete removes it.
      </p>
      <div
        className="iwb-viewport"
        tabIndex={0}
        role="region"
        aria-label="Scrollable whiteboard canvas"
      >
        <svg
          className={`iwb-canvas tool-${tool}`}
          style={{ width: `${zoom}%` }}
          viewBox={`0 0 ${WHITEBOARD_WIDTH} ${WHITEBOARD_HEIGHT}`}
          role="img"
          aria-label="Interview diagram canvas"
          aria-describedby={`${prefix}-help`}
          tabIndex={0}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={() => setDrag(null)}
          onKeyDown={(event) => {
            if (readOnly || event.target !== event.currentTarget) return;
            const step = event.shiftKey ? 10 : 1;
            if (
              active &&
              [
                "ArrowLeft",
                "ArrowRight",
                "ArrowUp",
                "ArrowDown",
                "Delete",
                "Backspace",
              ].includes(event.key)
            ) {
              event.preventDefault();
              if (["Delete", "Backspace"].includes(event.key))
                remove(active.id);
              else
                move(
                  event.key === "ArrowLeft"
                    ? -step
                    : event.key === "ArrowRight"
                      ? step
                      : 0,
                  event.key === "ArrowUp"
                    ? -step
                    : event.key === "ArrowDown"
                      ? step
                      : 0,
                );
            }
          }}
        >
          <title>Interview design diagram</title>
          <desc>
            {diagram.notes ||
              "Use diagram notes below to provide a textual alternative."}
          </desc>
          <defs>
            {colors.map((value) => (
              <marker
                key={value}
                className={`iwb-color-${value}`}
                id={`${prefix}-arrow-${value}`}
                viewBox="0 0 10 10"
                refX={9}
                refY={5}
                markerWidth={7}
                markerHeight={7}
                orient="auto-start-reverse"
              >
                <path d="M0 0 L10 5 L0 10 Z" fill="currentColor" />
              </marker>
            ))}
          </defs>
          {diagram.objects.map((object, index) => (
            <g
              key={object.id}
              data-object-id={object.id}
              className={`iwb-object iwb-color-${object.color}${active?.id === object.id ? " is-selected" : ""}`}
            >
              <title>{description(object, index)}</title>
              <Primitive object={object} marker={`${prefix}-arrow`} />
            </g>
          ))}
          {draft && (
            <g
              className={`iwb-draft iwb-color-${draft.color}`}
              aria-hidden="true"
            >
              <Primitive object={draft} marker={`${prefix}-arrow`} />
            </g>
          )}
        </svg>
      </div>
      <div className="iwb-lower">
        <details className="iwb-keyboard">
          <summary>Keyboard drawing controls</summary>
          <fieldset disabled={readOnly}>
            <p>
              Choose Rectangle, Arrow or Text above, then add an object using
              coordinates on the {WHITEBOARD_WIDTH} × {WHITEBOARD_HEIGHT}{" "}
              canvas.
            </p>
            {(["rect", "arrow", "text"] as Tool[]).includes(tool) && (
              <div className="iwb-form">
                {(
                  [
                    ["x", "Object x", WHITEBOARD_WIDTH],
                    ["y", "Object y", WHITEBOARD_HEIGHT],
                    ...(tool === "rect"
                      ? [
                          ["width", "Object width", WHITEBOARD_WIDTH],
                          ["height", "Object height", WHITEBOARD_HEIGHT],
                        ]
                      : tool === "arrow"
                        ? [
                            ["endX", "Arrow end x", WHITEBOARD_WIDTH],
                            ["endY", "Arrow end y", WHITEBOARD_HEIGHT],
                          ]
                        : []),
                  ] as [keyof typeof form, string, number][]
                ).map(([key, label, max]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min={0}
                      max={max}
                      value={form[key]}
                      onChange={(event) =>
                        setForm({ ...form, [key]: Number(event.target.value) })
                      }
                    />
                  </label>
                ))}
                {tool === "text" && (
                  <>
                    <label className="iwb-label-input">
                      Text label
                      <textarea
                        maxLength={280}
                        value={form.text}
                        onChange={(event) =>
                          setForm({ ...form, text: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      Text size
                      <select
                        value={form.fontSize}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            fontSize: Number(event.target.value) as
                              16 | 24 | 32,
                          })
                        }
                      >
                        {[16, 24, 32].map((size) => (
                          <option key={size}>{size}</option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                <button type="button" onClick={addFromForm}>
                  {tool === "rect"
                    ? "Add rectangle"
                    : tool === "arrow"
                      ? "Add arrow"
                      : "Add text"}
                </button>
              </div>
            )}
            <label>
              Drawing objects
              <select
                aria-label="Drawing objects"
                value={active?.id ?? ""}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">Choose an object</option>
                {diagram.objects.map((object, index) => (
                  <option key={object.id} value={object.id}>
                    {description(object, index)}
                  </option>
                ))}
              </select>
            </label>
            <div className="iwb-selection">
              <button
                type="button"
                disabled={!active}
                onClick={() => remove(active!.id)}
              >
                Delete selected object
              </button>
              {(
                [
                  ["left", -10, 0],
                  ["right", 10, 0],
                  ["up", 0, -10],
                  ["down", 0, 10],
                ] as const
              ).map(([direction, x, y]) => (
                <button
                  key={direction}
                  type="button"
                  disabled={!active}
                  onClick={() => move(x, y)}
                >
                  Move {direction}
                </button>
              ))}
            </div>
          </fieldset>
        </details>
        <label className="iwb-notes">
          Diagram notes
          <textarea
            aria-label="Diagram notes"
            maxLength={2000}
            disabled={readOnly}
            value={diagram.notes}
            onChange={(event) =>
              change(
                { ...diagram, notes: event.target.value },
                "Diagram notes updated in your workspace draft.",
              )
            }
            placeholder="Describe components, connections and tradeoffs. These notes are also the keyboard and screen-reader alternative to the drawing."
          />
          <small>
            Notes are private workspace content. AI receives a bounded text
            summary only when you explicitly choose to include it.
          </small>
        </label>
      </div>
      <footer className="iwb-footer">
        <span>
          {diagram.objects.length} / {WHITEBOARD_MAX_OBJECTS} objects · Up to 20
          undo steps in this session
        </span>
        <span role="status">
          {history.external
            ? "Loaded a newer diagram. Undo history was reset."
            : message ||
              "Edits update the workspace draft; use its save controls to persist."}
        </span>
      </footer>
    </section>
  );
}
