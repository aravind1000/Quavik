export const WHITEBOARD_WIDTH = 1200;
export const WHITEBOARD_HEIGHT = 800;
export const WHITEBOARD_MAX_BYTES = 131072;
export const WHITEBOARD_MAX_OBJECTS = 100;
export const WHITEBOARD_MAX_POINTS = 4000;
export type WhiteboardColor = "ink" | "accent" | "blue" | "green";
export type WhiteboardPoint = [number, number];
type Identity = { id: string; color: WhiteboardColor };
export type WhiteboardObject =
  | (Identity & { type: "stroke"; points: WhiteboardPoint[]; width: 2 | 4 | 8 })
  | (Identity & {
      type: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      strokeWidth: 2 | 4 | 8;
    })
  | (Identity & {
      type: "arrow";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      strokeWidth: 2 | 4 | 8;
    })
  | (Identity & {
      type: "text";
      x: number;
      y: number;
      text: string;
      fontSize: 16 | 24 | 32;
    });
export interface WhiteboardValue {
  version: 1;
  objects: WhiteboardObject[];
  notes: string;
}

export const emptyWhiteboard = (): WhiteboardValue => ({
  version: 1,
  objects: [],
  notes: "",
});
const plain = (value: unknown): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const keys = (value: Record<string, unknown>, allowed: string[]) =>
  Object.keys(value).length === allowed.length &&
  Object.keys(value).every((key) => allowed.includes(key));
const coordinate = (value: unknown, limit: number): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= limit;
const lineWidth = (value: unknown) => [2, 4, 8].includes(value as number);
const safeText = (value: unknown, limit: number): value is string =>
  typeof value === "string" &&
  value.length <= limit &&
  !Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return (code < 32 && ![9, 10, 13].includes(code)) || code === 127;
  });

/** Rejects malformed data instead of repairing or discarding an existing diagram. */
export function parseWhiteboard(value: unknown): WhiteboardValue | null {
  if (
    !plain(value) ||
    !keys(value, ["version", "objects", "notes"]) ||
    value.version !== 1 ||
    !safeText(value.notes, 2000) ||
    !Array.isArray(value.objects) ||
    value.objects.length > WHITEBOARD_MAX_OBJECTS
  )
    return null;
  const ids = new Set<string>();
  let points = 0;
  for (const object of value.objects) {
    if (
      !plain(object) ||
      typeof object.id !== "string" ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(object.id) ||
      ids.has(object.id) ||
      typeof object.color !== "string" ||
      !["ink", "accent", "blue", "green"].includes(object.color)
    )
      return null;
    ids.add(object.id);
    if (object.type === "stroke") {
      if (
        !keys(object, ["id", "type", "points", "color", "width"]) ||
        !lineWidth(object.width) ||
        !Array.isArray(object.points) ||
        object.points.length < 2 ||
        object.points.length > 256
      )
        return null;
      points += object.points.length;
      if (
        points > WHITEBOARD_MAX_POINTS ||
        object.points.some(
          (point) =>
            !Array.isArray(point) ||
            point.length !== 2 ||
            !coordinate(point[0], WHITEBOARD_WIDTH) ||
            !coordinate(point[1], WHITEBOARD_HEIGHT),
        )
      )
        return null;
    } else if (object.type === "rect") {
      if (
        !keys(object, [
          "id",
          "type",
          "x",
          "y",
          "width",
          "height",
          "color",
          "strokeWidth",
        ]) ||
        !lineWidth(object.strokeWidth) ||
        !coordinate(object.x, WHITEBOARD_WIDTH) ||
        !coordinate(object.y, WHITEBOARD_HEIGHT) ||
        !coordinate(object.width, WHITEBOARD_WIDTH) ||
        !coordinate(object.height, WHITEBOARD_HEIGHT) ||
        object.width < 1 ||
        object.height < 1 ||
        object.x + object.width > WHITEBOARD_WIDTH ||
        object.y + object.height > WHITEBOARD_HEIGHT
      )
        return null;
    } else if (object.type === "arrow") {
      if (
        !keys(object, [
          "id",
          "type",
          "x1",
          "y1",
          "x2",
          "y2",
          "color",
          "strokeWidth",
        ]) ||
        !lineWidth(object.strokeWidth) ||
        !coordinate(object.x1, WHITEBOARD_WIDTH) ||
        !coordinate(object.x2, WHITEBOARD_WIDTH) ||
        !coordinate(object.y1, WHITEBOARD_HEIGHT) ||
        !coordinate(object.y2, WHITEBOARD_HEIGHT) ||
        Math.hypot(object.x2 - object.x1, object.y2 - object.y1) < 1
      )
        return null;
    } else if (object.type === "text") {
      if (
        !keys(object, ["id", "type", "x", "y", "text", "fontSize", "color"]) ||
        !coordinate(object.x, WHITEBOARD_WIDTH) ||
        !coordinate(object.y, WHITEBOARD_HEIGHT) ||
        !safeText(object.text, 280) ||
        !object.text.trim() ||
        object.text.split(/\r?\n/).length > 10 ||
        ![16, 24, 32].includes(object.fontSize as number)
      )
        return null;
    } else return null;
  }
  // Exact shapes above contain data only; no methods or arbitrary keys reach serialization.
  const encoded = JSON.stringify(value);
  if (new TextEncoder().encode(encoded).byteLength > WHITEBOARD_MAX_BYTES)
    return null;
  return JSON.parse(encoded) as WhiteboardValue;
}
export function whiteboardSummary(value: unknown, maxLength = 2000): string {
  const diagram = parseWhiteboard(value);
  if (!diagram) return "Diagram unavailable: invalid saved data.";
  const limit = Number.isInteger(maxLength)
    ? Math.max(0, Math.min(4000, maxLength))
    : 2000;
  const labels = diagram.objects
    .filter((object) => object.type === "text")
    .map((object) => object.text);
  const counts = ["stroke", "rect", "arrow", "text"]
    .map(
      (type) =>
        `${diagram.objects.filter((object) => object.type === type).length} ${type}`,
    )
    .join(", ");
  return [
    `Diagram: ${counts}.`,
    labels.length ? `Labels: ${labels.join("; ")}` : "",
    diagram.notes ? `Diagram notes: ${diagram.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, limit);
}
const xml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
const colors: Record<WhiteboardColor, string> = {
  ink: "#1b1a17",
  accent: "#f2542d",
  blue: "#366ac7",
  green: "#1f7a55",
};
export function strokePath(points: WhiteboardPoint[]) {
  return points
    .map(([x, y], index) => `${index ? "L" : "M"}${x} ${y}`)
    .join(" ");
}
/** Standalone SVG contains only authored primitives and escaped text, with no URLs or scripts. */
export function exportWhiteboardSvg(value: unknown): string | null {
  const diagram = parseWhiteboard(value);
  if (!diagram) return null;
  const objects = diagram.objects
    .map((object) => {
      const color = colors[object.color];
      if (object.type === "stroke")
        return `<path d="${strokePath(object.points)}" fill="none" stroke="${color}" stroke-width="${object.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
      if (object.type === "rect")
        return `<rect x="${object.x}" y="${object.y}" width="${object.width}" height="${object.height}" fill="none" stroke="${color}" stroke-width="${object.strokeWidth}"/>`;
      if (object.type === "arrow")
        return `<path d="M${object.x1} ${object.y1} L${object.x2} ${object.y2}" fill="none" stroke="${color}" stroke-width="${object.strokeWidth}" marker-end="url(#arrow-${object.color})"/>`;
      return `<text x="${object.x}" y="${object.y}" fill="${color}" font-size="${object.fontSize}" font-family="sans-serif">${object.text
        .split(/\r?\n/)
        .map(
          (line, i) =>
            `<tspan x="${object.x}" dy="${i ? "1.2em" : "0"}">${xml(line)}</tspan>`,
        )
        .join("")}</text>`;
    })
    .join("");
  const markers = Object.entries(colors)
    .map(
      ([id, color]) =>
        `<marker id="arrow-${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="${color}"/></marker>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WHITEBOARD_WIDTH} ${WHITEBOARD_HEIGHT}" width="${WHITEBOARD_WIDTH}" height="${WHITEBOARD_HEIGHT}" role="img"><title>Interview diagram</title><desc>${xml(diagram.notes)}</desc><defs>${markers}</defs><rect width="100%" height="100%" fill="#fffdf8"/>${objects}</svg>`;
}
