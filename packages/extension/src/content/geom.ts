// Geometry ops for `computer` (TSD-05 section 2). All values are in CSS px.
import { describe } from "./describe.js";
import { ContentError } from "./error.js";
import { documentId, refFor, resolve } from "./refs.js";

export interface Viewport {
  innerWidth: number;
  innerHeight: number;
  devicePixelRatio: number;
  scrollX: number;
  scrollY: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ResolvedRef {
  rect: Rect;
  center: { x: number; y: number };
  description: string;
  /** The content script instance that resolved the ref (TSD-06 section 2). */
  documentId: string;
}

export interface HitTest {
  description: string;
  ref: string;
  /** The content script instance that answered. */
  documentId: string;
  /** True if the hit element is the target or inside it. False when no target ref was given. */
  matchesTarget: boolean;
}

export function viewport(): Viewport {
  return {
    innerWidth,
    innerHeight,
    devicePixelRatio,
    scrollX,
    scrollY,
  };
}

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

/** The element of `ref`. Throws `ELEMENT_NOT_VISIBLE` if it has no box. */
function visibleTarget(ref: string): Element {
  const el = resolve(ref);
  const rect = rectOf(el);
  if (!el.checkVisibility({ checkVisibilityCSS: true }) || rect.width === 0 || rect.height === 0) {
    throw new ContentError("ELEMENT_NOT_VISIBLE", `${ref} (${describe(el)}) has no visible box.`);
  }
  return el;
}

function inViewport(rect: Rect): boolean {
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= innerWidth &&
    rect.y + rect.height <= innerHeight
  );
}

/** `geom.resolveRef`: scroll the element into view if needed, then its box and center. */
export function resolveRef(params: { ref: string }): ResolvedRef {
  const el = visibleTarget(params.ref);
  let rect = rectOf(el);
  if (!inViewport(rect)) {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    rect = rectOf(el);
  }
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  if (center.x < 0 || center.y < 0 || center.x >= innerWidth || center.y >= innerHeight) {
    throw new ContentError(
      "ELEMENT_NOT_VISIBLE",
      `The center of ${params.ref} is outside the viewport after the scroll.`,
    );
  }
  return { rect, center, description: `${describe(el)} [${params.ref}]`, documentId };
}

/** The deepest element at the point, through open shadow roots. `page.upload` also uses it. */
export function deepElementFromPoint(x: number, y: number): Element | null {
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  return hit;
}

/** True if `node` is `ancestor` or below it in the composed tree (through shadow roots). */
function composedContains(ancestor: Element, node: Node): boolean {
  let current: Node | null = node;
  while (current) {
    if (current === ancestor) return true;
    current = current instanceof ShadowRoot ? current.host : current.parentNode;
  }
  return false;
}

function targetOf(ref: string | undefined): Element | undefined {
  if (ref === undefined) return undefined;
  try {
    return resolve(ref);
  } catch {
    return undefined;
  }
}

/** `geom.hitTest`: the deepest element at `(x, y)`, and whether it is the target `ref`. */
export function hitTest(params: { x: number; y: number; ref?: string }): HitTest {
  const hit = deepElementFromPoint(params.x, params.y);
  if (!hit) {
    throw new ContentError("ELEMENT_NOT_VISIBLE", "No element is at the point.");
  }
  const target = targetOf(params.ref);
  return {
    description: describe(hit),
    ref: refFor(hit),
    documentId,
    matchesTarget: target !== undefined && composedContains(target, hit),
  };
}

/** `geom.scrollToRef` (TSD-06 section 4.2). */
export function scrollToRef(params: { ref: string }): { rect: Rect } {
  const el = visibleTarget(params.ref);
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  return { rect: rectOf(el) };
}
