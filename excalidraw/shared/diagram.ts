import { z } from "zod";

export const prefix = "docs/diagrams/";
export const filename = z
  .string()
  .regex(
    /^[\p{L}\p{N}_][\p{L}\p{N} ._-]{0,179}\.excalidraw$/u,
    "Use a simple diagram name without folders.",
  );
export const boardRef = z.strictObject({
  workspaceId: z.string().min(1),
  path: z
    .string()
    .refine(
      (path) => path.startsWith(prefix) && filename.safeParse(path.slice(prefix.length)).success,
      "Expected docs/diagrams/name.excalidraw",
    ),
});
export type BoardRef = z.infer<typeof boardRef>;
const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => !Object.hasOwn(Object.prototype, value), "Reserved element ID");
const point = z.number().min(-1e6).max(1e6);
const bounds = z.object({
  x: point,
  y: point,
  width: z.number().positive().max(1e6),
  height: z.number().positive().max(1e6),
});
const style = z
  .strictObject({
    strokeColor: z.string().max(64),
    backgroundColor: z.string().max(64),
    strokeWidth: z.number().positive().max(20),
    strokeStyle: z.enum(["solid", "dashed", "dotted"]),
    fillStyle: z.enum(["solid", "hachure", "cross-hatch"]),
    roughness: z.number().min(0).max(2),
    opacity: z.number().min(0).max(100),
  })
  .partial();
const shape = z.enum(["rectangle", "ellipse", "diamond", "text", "line", "arrow", "frame"]);
const options = {
  label: z.string().max(4000).optional(),
  style: style.optional(),
  groupIds: z.array(id).max(100).optional(),
  frameId: id.nullable().optional(),
};
export const operations = z
  .array(
    z.discriminatedUnion("op", [
      z.strictObject({ op: z.literal("add_element"), id, type: shape, ...bounds.shape, ...options }),
      z.strictObject({ op: z.literal("update_element"), id, ...bounds.partial().shape, ...options }),
      z.strictObject({
        op: z.literal("connect"),
        id,
        from: id,
        to: id,
        style: style.optional(),
        label: options.label,
      }),
      z.strictObject({ op: z.literal("delete_element"), id }),
    ]),
  )
  .min(1)
  .max(500);
const element = z.looseObject({
  id: z.string().min(1),
  type: z.string().min(1),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  isDeleted: z.boolean().optional(),
  version: z.number().optional(),
  containerId: z.string().nullable().optional(),
  frameId: z.string().nullable().optional(),
  boundElements: z
    .array(z.looseObject({ id: z.string(), type: z.string() }))
    .nullable()
    .optional(),
  startBinding: z.looseObject({ elementId: z.string() }).nullable().optional(),
  endBinding: z.looseObject({ elementId: z.string() }).nullable().optional(),
});
type Element = z.infer<typeof element>;
const scene = z.looseObject({
  type: z.literal("excalidraw"),
  version: z.literal(2),
  elements: z.array(element),
  appState: z.looseObject({}).optional(),
  files: z.record(z.string(), z.looseObject({})).optional(),
});
export type Scene = z.infer<typeof scene>;
export function parse(text: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Invalid diagram JSON");
  }
  const result = scene.safeParse(raw);
  if (!result.success) throw Error("Invalid Excalidraw v2 document");
  const doc = result.data;
  if (new Set(doc.elements.map((e) => e.id)).size !== doc.elements.length)
    throw Error("Duplicate element ID");
  return doc;
}
export function snapshot(doc: Scene) {
  const { viewBackgroundColor, gridSize, gridStep } = doc.appState ?? {};
  return {
    type: doc.type,
    version: doc.version,
    appState: { viewBackgroundColor, gridSize, gridStep },
    files: Object.entries(doc.files ?? {}).map(([id, f]) => ({
      id,
      mimeType: f.mimeType,
      created: f.created,
    })),
    elements: doc.elements.map((e) =>
      Object.fromEntries(
        [
          "id",
          "type",
          "x",
          "y",
          "width",
          "height",
          "angle",
          "text",
          "name",
          "groupIds",
          "frameId",
          "containerId",
          "boundElements",
          "startBinding",
          "endBinding",
          "points",
          "fileId",
          "isDeleted",
          ...Object.keys(style.shape),
        ].map((key) => [key, e[key]]),
      ),
    ),
  };
}

const nonce = () => Math.floor(Math.random() * 2147483647);
function make(id: string, type: string, box: z.infer<typeof bounds>): Element {
  const line = type === "line" || type === "arrow";
  return {
    id,
    type,
    ...bounds.parse(box),
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: null,
    seed: nonce(),
    version: 1,
    versionNonce: nonce(),
    isDeleted: false,
    boundElements: [],
    updated: Date.now(),
    link: null,
    locked: false,
    ...(line
      ? {
          points: [
            [0, 0],
            [box.width, box.height],
          ],
          startBinding: null,
          endBinding: null,
          startArrowhead: null,
          endArrowhead: type === "arrow" ? "arrow" : null,
          lastCommittedPoint: null,
          elbowed: false,
        }
      : {}),
    ...(type === "text"
      ? {
          fontSize: 20,
          fontFamily: 5,
          textAlign: "center",
          verticalAlign: "middle",
          containerId: null,
          lineHeight: 1.25,
          autoResize: true,
        }
      : {}),
    ...(type === "frame" ? { name: null } : {}),
  };
}
function touch(e: Element) {
  e.version = (e.version ?? 0) + 1;
  e.updated = Date.now();
  e.versionNonce = nonce();
}
function bind(e: Element, child: Element) {
  e.boundElements = [
    ...(e.boundElements ?? []).filter((b) => b.id !== child.id),
    { id: child.id, type: child.type },
  ];
  touch(e);
}
function detach(e: Element, target: string) {
  if (e.boundElements?.some((b) => b.id === target)) {
    e.boundElements = e.boundElements.filter((b) => b.id !== target);
    touch(e);
  }
}
function positionLabel(child: Element, e: Element) {
  const dx = e.type === "arrow" && Array.isArray(e.points) ? e.points.at(-1)[0] : e.width;
  const dy = e.type === "arrow" && Array.isArray(e.points) ? e.points.at(-1)[1] : e.height;
  Object.assign(child, {
    x: e.x + (dx - child.width) / 2,
    y: e.y + (dy - child.height) / 2,
    containerId: e.id,
    frameId: e.frameId,
    groupIds: e.groupIds,
  });
  touch(child);
}
function label(elements: Map<string, Element>, e: Element, text: string) {
  if (e.type === "frame") {
    e.name = text;
    return;
  }
  if (e.type === "line") throw Error("Use an arrow for labeled connections");
  let child = e;
  if (e.type !== "text") {
    const existing = e.boundElements?.find((b) => b.type === "text");
    const key = existing?.id ?? e.id + "-label";
    if (!existing && elements.has(key)) throw Error("Label ID collision");
    const width = Math.max(10, Math.min(e.type === "arrow" ? 300 : e.width, text.length * 12));
    child =
      elements.get(key) ??
      make(key, "text", {
        x: e.x + (e.width - width) / 2,
        y: e.y + e.height / 2 - 12.5,
        width,
        height: 25,
      });
    positionLabel(child, e);
    elements.set(key, child);
    bind(e, child);
  }
  Object.assign(child, { text, originalText: text });
  touch(child);
}
function connect(arrow: Element, a: Element, b: Element) {
  if (
    a === b ||
    [a, b].some((e) => !["rectangle", "ellipse", "diamond", "text"].includes(e.type) || e.containerId)
  )
    throw Error("Choose two distinct shapes or standalone text");
  const dx = b.x + b.width / 2 - a.x - a.width / 2,
    dy = b.y + b.height / 2 - a.y - a.height / 2;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const sx = horizontal ? Math.sign(dx) : 0,
    sy = horizontal ? 0 : Math.sign(dy);
  const x = a.x + a.width / 2 + sx * (a.width / 2 + 4),
    y = a.y + a.height / 2 + sy * (a.height / 2 + 4);
  const w = b.x + b.width / 2 - sx * (b.width / 2 + 4) - x,
    h = b.y + b.height / 2 - sy * (b.height / 2 + 4) - y;
  const binding = (e: Element) => ({ elementId: e.id, focus: 0, gap: 4, fixedPoint: null });
  Object.assign(arrow, {
    x,
    y,
    width: Math.abs(w),
    height: Math.abs(h),
    angle: 0,
    points: [
      [0, 0],
      [w, h],
    ],
    startBinding: binding(a),
    endBinding: binding(b),
    elbowed: false,
  });
  bind(a, arrow);
  bind(b, arrow);
  touch(arrow);
}

function removeElement(elements: Map<string, Element>, e: Element) {
  for (const item of elements.values()) {
    if (item === e || item.containerId === e.id) {
      item.isDeleted = true;
      touch(item);
    }
    detach(item, e.id);
    for (const key of ["frameId", "startBinding", "endBinding"] as const) {
      if ((key === "frameId" ? item.frameId : item[key]?.elementId) === e.id) {
        item[key] = null;
        touch(item);
      }
    }
  }
}
function moveBindings(elements: Map<string, Element>, e: Element) {
  for (const binding of e.boundElements ?? []) {
    const child = elements.get(binding.id);
    if (!child || child.isDeleted) continue;
    if (child.type === "text") positionLabel(child, e);
    if (child.type !== "arrow" || !child.startBinding || !child.endBinding) continue;
    const a = elements.get(child.startBinding.elementId);
    const b = elements.get(child.endBinding.elementId);
    // Keep manual bends and elbowed routes intact.
    if (a && b && !child.elbowed && Array.isArray(child.points) && child.points.length === 2) {
      connect(child, a, b);
      const text = child.boundElements?.find((b) => b.type === "text");
      const label = text && elements.get(text.id);
      if (label) positionLabel(label, child);
    }
  }
}
export function apply(base: Scene, input: unknown) {
  const doc = structuredClone(base);
  const elements = new Map(doc.elements.map((e) => [e.id, e]));
  function active(key: string) {
    const e = elements.get(key);
    if (!e || e.isDeleted || !shape.safeParse(e.type).success)
      throw Error("Missing or unsupported element " + key);
    return e;
  }
  for (const op of operations.parse(input)) {
    if (op.op === "delete_element") {
      removeElement(elements, active(op.id));
      continue;
    }
    if (op.op === "connect") {
      const arrow = elements.has(op.id)
        ? active(op.id)
        : make(op.id, "arrow", { x: 0, y: 0, width: 1, height: 1 });
      if (arrow.type !== "arrow") throw Error("Expected arrow");
      for (const item of elements.values()) detach(item, op.id);
      connect(arrow, active(op.from), active(op.to));
      elements.set(arrow.id, arrow);
    } else if (op.op === "add_element") {
      if (elements.has(op.id)) throw Error("Duplicate ID");
      if (op.type === "text" && !op.label) throw Error("Text needs a label");
      elements.set(op.id, make(op.id, op.type, op));
    }
    const e = active(op.id);
    if (op.op !== "connect") {
      if (op.frameId && (active(op.frameId).type !== "frame" || e.type === "frame"))
        throw Error("Invalid frame");
      for (const key of ["x", "y", "width", "height", "groupIds", "frameId"] as const)
        if (op[key] !== undefined) Object.assign(e, { [key]: op[key] });
      if ((op.width || op.height) && Array.isArray(e.points))
        e.points = [
          [0, 0],
          [e.width, e.height],
        ];
      if (
        op.op === "update_element" &&
        ["x", "y", "width", "height", "groupIds", "frameId"].some((k) => k in op)
      )
        moveBindings(elements, e);
    }
    Object.assign(e, op.style);
    if (op.label !== undefined) label(elements, e, op.label);
    touch(e);
  }
  doc.elements = [...elements.values()];
  return scene.parse(doc);
}
export function changes(base: Scene, next: Scene) {
  const old = new Map(base.elements.map((e) => [e.id, e]));
  return next.elements
    .filter((e) => old.get(e.id)?.version !== e.version)
    .map((e) => ({
      id: e.id,
      type: e.type,
      action: e.isDeleted ? "deleted" : old.has(e.id) ? "updated" : "added",
    }));
}
