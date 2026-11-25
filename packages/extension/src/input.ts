import {
  cssToScreenshotBox,
  cssToScreenshotPoint,
  JSONRPC_ERRORS,
  macCommandsFor,
  MODIFIER_BITS,
  MODIFIER_KEYS,
  parseKeys,
  scaleFor,
  screenshotToCss,
  type InputDragParams,
  type InputDragResult,
  type InputKeyParams,
  type InputKeyResult,
  type InputMouseParams,
  type InputMouseResult,
  type InputScrollParams,
  type InputScrollResult,
  type InputScrollToParams,
  type InputScrollToResult,
  type InputTypeParams,
  type InputTypeResult,
  type KeyCombo,
  type KeyDefinition,
  type MouseModifier,
} from "@local-chrome-mcp/shared";
import type { FocusInfo } from "./content/focus.js";
import type { HitTest, Rect, ResolvedRef, Viewport } from "./content/geom.js";
import { sendToContent, sendToCurrentContent } from "./contentBridge.js";
import { on, send, sendIfAttached } from "./debugger.js";
import { storedTier } from "./pageRead.js";
import { RouterError } from "./router.js";
import { delay } from "./util.js";

/** Time between the drag steps (TSD-06 section 4.3). */
export const DRAG_STEP_MS = 16;
/** Number of `mouseMoved` steps from the drag start to the end. */
export const DRAG_STEPS = 10;
/** Time for the page to apply a wheel scroll before the position is read (TSD-06 section 4.1). */
export const SCROLL_SETTLE_MS = 150;
/** One wheel tick in CSS px. */
const TICK_PX = 100;

const MOUSE_MODIFIER_BITS: Record<MouseModifier, number> = {
  alt: MODIFIER_BITS.Alt,
  ctrl: MODIFIER_BITS.Control,
  meta: MODIFIER_BITS.Meta,
  cmd: MODIFIER_BITS.Meta,
  shift: MODIFIER_BITS.Shift,
};

function invalid(message: string): RouterError {
  return new RouterError(JSONRPC_ERRORS.APPLICATION, message, "INVALID_ARGUMENT");
}

function maskOf(modifiers: MouseModifier[]): number {
  return modifiers.reduce((mask, m) => mask | MOUSE_MODIFIER_BITS[m], 0);
}

/** The viewport in CSS px and the scale `s` for the stored image tier (TSD-06 section 1). */
export async function viewportScale(tabId: number): Promise<{ viewport: Viewport; s: number }> {
  const viewport = (await sendToContent(tabId, "geom.viewport")) as Viewport;
  const s = scaleFor(viewport.innerWidth, viewport.innerHeight, await storedTier());
  return { viewport, s };
}

/** Screenshot px to CSS px. A point outside the viewport is `INVALID_ARGUMENT`. */
export function toCss(point: [number, number], viewport: Viewport, s: number): [number, number] {
  const [x, y] = screenshotToCss(point[0], point[1], s);
  if (x < 0 || y < 0 || x >= viewport.innerWidth || y >= viewport.innerHeight) {
    const w = Math.round(viewport.innerWidth / s);
    const h = Math.round(viewport.innerHeight / s);
    throw invalid(
      `The point (${point[0]},${point[1]}) is outside the viewport (${w}x${h} screenshot px).`,
    );
  }
  return [x, y];
}

function mouse(tabId: number, params: Record<string, unknown>): Promise<unknown> {
  return send(tabId, "Input.dispatchMouseEvent", params);
}

/** Press and release `button` at the point with click counts 1 to `count` (TSD-06 section 2). */
async function clicks(
  tabId: number,
  x: number,
  y: number,
  button: "left" | "right",
  count: number,
  modifiers: number,
): Promise<void> {
  const buttons = button === "left" ? 1 : 2;
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    await mouse(tabId, { type: "mousePressed", x, y, button, buttons, clickCount, modifiers });
    await mouse(tabId, { type: "mouseReleased", x, y, button, buttons: 0, clickCount, modifiers });
  }
}

const CLICKS: Record<InputMouseParams["action"], { button: "left" | "right"; count: number }> = {
  left_click: { button: "left", count: 1 },
  right_click: { button: "right", count: 1 },
  double_click: { button: "left", count: 2 },
  triple_click: { button: "left", count: 3 },
  hover: { button: "left", count: 0 },
};

/**
 * The hit test after the action, or undefined if it fails (TSD-05 section 2). It does not inject
 * the content script: after a click that navigated, the new document has none, so the hit test
 * fails and the old ref is not compared with an element of the new page. `inputMouse` drops a
 * hit test that another content script instance answered (B-105).
 */
async function hitTestAfter(
  tabId: number,
  x: number,
  y: number,
  ref: string | undefined,
): Promise<HitTest | undefined> {
  try {
    return (await sendToCurrentContent(tabId, "geom.hitTest", { x, y, ref })) as HitTest;
  } catch {
    return undefined;
  }
}

/** `input.mouse` (TSD-06 section 2). */
export async function inputMouse(params: InputMouseParams): Promise<InputMouseResult> {
  const { tabId, ref } = params;
  const { viewport, s } = await viewportScale(tabId);
  let x: number;
  let y: number;
  let documentId: string | undefined;
  if (ref !== undefined) {
    const resolved = (await sendToContent(tabId, "geom.resolveRef", { ref })) as ResolvedRef;
    ({ x, y } = resolved.center);
    documentId = resolved.documentId;
  } else if (params.coordinate) {
    [x, y] = toCss(params.coordinate, viewport, s);
  } else {
    throw invalid(`${params.action} needs coordinate or ref.`);
  }
  const modifiers = maskOf(params.modifiers);
  await mouse(tabId, { type: "mouseMoved", x, y, button: "none", buttons: 0, modifiers });
  const { button, count } = CLICKS[params.action];
  await clicks(tabId, x, y, button, count, modifiers);

  let hit = await hitTestAfter(tabId, x, y, ref);
  // Another document answered (a page restored from the bfcache): the ref is not comparable (B-105).
  if (hit && documentId !== undefined && hit.documentId !== documentId) hit = undefined;
  const [sx, sy] = cssToScreenshotPoint(x, y, s);
  const result: InputMouseResult = { x: sx, y: sy };
  if (hit) {
    result.target = `${hit.description} [${hit.ref}]`;
    if (ref !== undefined && !hit.matchesTarget) {
      result.warning = `covered by ${hit.description} [${hit.ref}]`;
    }
  }
  return result;
}

/** `input.drag` (TSD-06 section 4.3). */
export async function inputDrag(params: InputDragParams): Promise<InputDragResult> {
  const { tabId } = params;
  const { viewport, s } = await viewportScale(tabId);
  const [x0, y0] = toCss(params.from, viewport, s);
  const [x1, y1] = toCss(params.to, viewport, s);
  const modifiers = maskOf(params.modifiers);

  let data: unknown;
  const off = on("Input.dragIntercepted", (eventTabId, event) => {
    if (eventTabId === tabId) data ??= (event as { data?: unknown }).data;
  });
  try {
    await send(tabId, "Input.setInterceptDrags", { enabled: true });
    await mouse(tabId, { type: "mouseMoved", x: x0, y: y0, button: "none", buttons: 0, modifiers });
    const press = { x: x0, y: y0, button: "left", buttons: 1, clickCount: 1, modifiers };
    await mouse(tabId, { type: "mousePressed", ...press });
    for (let step = 1; step <= DRAG_STEPS; step++) {
      await delay(DRAG_STEP_MS);
      const x = x0 + ((x1 - x0) * step) / DRAG_STEPS;
      const y = y0 + ((y1 - y0) * step) / DRAG_STEPS;
      await mouse(tabId, { type: "mouseMoved", x, y, button: "left", buttons: 1, modifiers });
    }
    const release = { x: x1, y: y1, button: "left", buttons: 0, clickCount: 1, modifiers };
    if (data !== undefined) {
      for (const type of ["dragEnter", "dragOver", "drop"]) {
        await send(tabId, "Input.dispatchDragEvent", { type, x: x1, y: y1, data, modifiers });
      }
      await mouse(tabId, { type: "mouseReleased", ...release });
      return { mode: "dnd" };
    }
    await mouse(tabId, { type: "mouseReleased", ...release });
    return { mode: "mouse" };
  } finally {
    off();
    // A cleanup must not attach again after the user cancelled the infobar (B-104).
    await sendIfAttached(tabId, "Input.setInterceptDrags", { enabled: false }).catch(
      () => undefined,
    );
  }
}

/** True on macOS, where editing shortcuts need the CDP `commands` (TSD-06 section 3.3). */
async function isMac(): Promise<boolean> {
  return (await chrome.runtime.getPlatformInfo()).os === "mac";
}

function keyEvent(
  tabId: number,
  type: "keyDown" | "rawKeyDown" | "keyUp",
  def: KeyDefinition,
  key: string,
  modifiers: number,
  extra: Record<string, unknown> = {},
): Promise<unknown> {
  return send(tabId, "Input.dispatchKeyEvent", {
    type,
    key,
    code: def.code,
    windowsVirtualKeyCode: def.windowsVirtualKeyCode,
    modifiers,
    ...extra,
  });
}

/** The modifier bit of `def` if it is a modifier key, else 0. */
function ownBit(def: KeyDefinition): number {
  const entry = Object.entries(MODIFIER_KEYS).find(([, m]) => m.code === def.code);
  return entry ? MODIFIER_BITS[entry[0] as keyof typeof MODIFIER_BITS] : 0;
}

/**
 * Press one combo (TSD-06 section 3.2). A modifier's own `rawKeyDown` includes its own bit, and
 * its `keyUp` does not, as Puppeteer does.
 */
async function pressCombo(tabId: number, combo: KeyCombo, mac: boolean): Promise<void> {
  let mask = 0;
  for (const name of combo.modifiers) {
    mask |= MODIFIER_BITS[name];
    const def = MODIFIER_KEYS[name];
    await keyEvent(tabId, "rawKeyDown", def, def.key, mask);
  }
  const commands = mac ? macCommandsFor(combo) : undefined;
  const extra: Record<string, unknown> = commands ? { commands } : {};
  const downMask = mask | ownBit(combo.def);
  const typing =
    combo.text !== undefined && (mask & (MODIFIER_BITS.Control | MODIFIER_BITS.Meta)) === 0;
  if (typing) {
    const text = combo.text as string;
    await keyEvent(tabId, "keyDown", combo.def, combo.key, downMask, {
      text,
      unmodifiedText: text,
      ...extra,
    });
  } else {
    await keyEvent(tabId, "rawKeyDown", combo.def, combo.key, downMask, extra);
  }
  await keyEvent(tabId, "keyUp", combo.def, combo.key, mask);
  for (const name of [...combo.modifiers].reverse()) {
    mask &= ~MODIFIER_BITS[name];
    const def = MODIFIER_KEYS[name];
    await keyEvent(tabId, "keyUp", def, def.key, mask);
  }
}

/** `input.key`: each combo `repeat` times, in order. */
export async function inputKey(params: InputKeyParams): Promise<InputKeyResult> {
  const parsed = parseKeys(params.keys);
  if (!parsed.ok) throw invalid(parsed.message);
  const mac = await isMac();
  for (const combo of parsed.combos) {
    for (let i = 0; i < params.repeat; i++) await pressCombo(params.tabId, combo, mac);
  }
  return { pressed: params.keys.split(" ").filter((c) => c !== "") };
}

/**
 * The warning of `type` when no editable element of the page has the focus (D-130), else
 * undefined. A content script that cannot answer gives no warning.
 */
async function focusWarning(tabId: number): Promise<string | undefined> {
  let focus: FocusInfo;
  try {
    focus = (await sendToContent(tabId, "focus.describe")) as FocusInfo;
  } catch {
    return undefined;
  }
  if (focus.editable) return undefined;
  return `focus is on ${focus.description} [${focus.ref}], not on an editable element`;
}

/**
 * `input.type` (TSD-06 section 3.4): `Input.insertText` per line, `Enter` between lines. CDP
 * inserts the text into the focused frame, so a check of the focus comes first (D-130).
 */
export async function inputType(params: InputTypeParams): Promise<InputTypeResult> {
  const parsed = parseKeys("Enter");
  if (!parsed.ok) throw new Error(parsed.message);
  const [enter] = parsed.combos as [KeyCombo];
  const warning = await focusWarning(params.tabId);
  const mac = await isMac();
  const lines = params.text.split("\n");
  for (const [i, line] of lines.entries()) {
    if (i > 0) await pressCombo(params.tabId, enter, mac);
    if (line !== "") await send(params.tabId, "Input.insertText", { text: line });
  }
  return warning === undefined
    ? { length: params.text.length }
    : { length: params.text.length, warning };
}

const WHEEL: Record<InputScrollParams["direction"], [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

/** `input.scroll` (TSD-06 section 4.1). */
export async function inputScroll(params: InputScrollParams): Promise<InputScrollResult> {
  const { tabId } = params;
  const { viewport, s } = await viewportScale(tabId);
  const [x, y] = params.coordinate
    ? toCss(params.coordinate, viewport, s)
    : [viewport.innerWidth / 2, viewport.innerHeight / 2];
  const [dx, dy] = WHEEL[params.direction];
  await mouse(tabId, {
    type: "mouseWheel",
    x,
    y,
    deltaX: dx * params.amount * TICK_PX,
    deltaY: dy * params.amount * TICK_PX,
  });
  await delay(SCROLL_SETTLE_MS);
  const after = (await sendToContent(tabId, "geom.viewport")) as Viewport;
  const [sx, sy] = cssToScreenshotPoint(x, y, s);
  return { x: sx, y: sy, scrollX: after.scrollX, scrollY: after.scrollY };
}

/** `input.scrollTo` (TSD-06 section 4.2). */
export async function inputScrollTo(params: InputScrollToParams): Promise<InputScrollToResult> {
  const { rect } = (await sendToContent(params.tabId, "geom.scrollToRef", {
    ref: params.ref,
  })) as { rect: Rect };
  const { s } = await viewportScale(params.tabId);
  return { rect: cssToScreenshotBox(rect, s) };
}
