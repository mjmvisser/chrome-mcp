import type { ImageTier } from "@local-chrome-mcp/shared";
import { scaleFor } from "@local-chrome-mcp/shared/imageScale";
import { clip, nameOf, roleOf } from "./describe.js";
import { refFor, resolve } from "./refs.js";
import { deepQueryAll, walkVisible } from "./visibility.js";

/** Content op `page.read` params. The service worker adds `tier` from `chrome.storage.session`. */
export interface ReadPageParams {
  filter: "interactive" | "all";
  depth: number;
  refId?: string | undefined;
  maxChars: number;
  tier: ImageTier;
}

export interface ReadPageResult {
  text: string;
  refCount: number;
  truncated: boolean;
}

const MAX_ELEMENTS = 20000;
const CURSOR_BUDGET = 3000;
const CONTENT_TEXT_MAX = 120;
const ATTR_TEXT_MAX = 80;
/** Max length of a printed `aria-*` value (D-070). */
const ARIA_VALUE_MAX = 20;
/**
 * Room for `[ref_N] ` in the `max_chars` check. A fixed size keeps the check independent of
 * whether the element already has a ref, so two calls on the same DOM give the same output.
 */
const REF_ROOM = 16;

type Kind = "interactive" | "structure" | "content";

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "combobox",
  "textbox",
  "searchbox",
  "slider",
  "spinbutton",
  "treeitem",
]);
const STRUCTURE_TAGS = new Set([
  "main",
  "nav",
  "header",
  "footer",
  "aside",
  "form",
  "search",
  "dialog",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);
const STRUCTURE_ROLES = new Set([
  "main",
  "navigation",
  "banner",
  "contentinfo",
  "complementary",
  "form",
  "search",
  "dialog",
  "alertdialog",
  "heading",
]);
const CONTENT_TAGS = new Set(["p", "li", "td", "th", "label", "figcaption", "blockquote", "pre"]);
const TEXT_INPUT_TYPES = new Set(["text", "email", "password", "search", "tel", "url", "number"]);

function explicitRole(el: Element): string {
  return (el.getAttribute("role") ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
}

/** Text of the element's own text node children, whitespace collapsed. */
export function directText(el: Element): string {
  let text = "";
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.nodeValue ?? "";
  }
  return text.replace(/\s+/g, " ").trim();
}

function isImage(el: Element, role: string): boolean {
  return el.localName === "img" || role === "img";
}

function hasInteractiveSignal(el: Element, role: string): boolean {
  switch (el.localName) {
    case "a":
      if (el.hasAttribute("href")) return true;
      break;
    case "button":
    case "select":
    case "textarea":
    case "summary":
      return true;
    case "input":
      return (el as HTMLInputElement).type !== "hidden";
  }
  if (INTERACTIVE_ROLES.has(role)) return true;
  const editable = el.getAttribute("contenteditable");
  if (editable === "" || editable === "true" || editable === "plaintext-only") return true;
  const tabindex = el.getAttribute("tabindex");
  if (tabindex !== null && Number.parseInt(tabindex, 10) >= 0) return true;
  return el.hasAttribute("onclick");
}

function isStructure(el: Element, role: string): boolean {
  if (STRUCTURE_TAGS.has(el.localName) || STRUCTURE_ROLES.has(role)) return true;
  if (role === "region" || (role === "" && el.localName === "section")) return nameOf(el) !== "";
  return false;
}

function isContent(el: Element, role: string): boolean {
  if (isImage(el, role)) return nameOf(el) !== "";
  return CONTENT_TAGS.has(el.localName) || directText(el).length >= 2;
}

/** The parent in the flat tree: the slot of a slotted element, the host of a shadow root child. */
function flatParent(el: Element): Element | null {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const parent = el.parentNode;
  return parent instanceof ShadowRoot ? parent.host : null;
}

/** `cursor: pointer` test with a budget of `getComputedStyle` calls per walk (TSD-05 section 4.2). */
export class CursorCheck {
  private calls = 0;
  private readonly cache = new Map<Element, string>();

  private cursorOf(el: Element): string | undefined {
    const cached = this.cache.get(el);
    if (cached !== undefined) return cached;
    if (this.calls >= CURSOR_BUDGET) return undefined;
    this.calls++;
    const cursor = getComputedStyle(el).cursor;
    this.cache.set(el, cursor);
    return cursor;
  }

  /** True if the element has `cursor: pointer` and its parent does not. */
  isPointer(el: Element): boolean {
    if (this.cursorOf(el) !== "pointer") return false;
    const parent = flatParent(el);
    if (!parent) return true;
    const parentCursor = this.cursorOf(parent);
    return parentCursor !== undefined && parentCursor !== "pointer";
  }
}

/** The interactive test of TSD-05 section 4.2. `find` uses it. */
export function isInteractive(el: Element, cursor: CursorCheck): boolean {
  return hasInteractiveSignal(el, explicitRole(el)) || cursor.isPointer(el);
}

/** The inclusion category (TSD-05 section 4.2), or null if the element gets no line. */
function kindOf(el: Element, filter: ReadPageParams["filter"], cursor: CursorCheck): Kind | null {
  const role = explicitRole(el);
  if (hasInteractiveSignal(el, role)) return "interactive";
  if (isStructure(el, role)) return "structure";
  if (filter === "all" && isContent(el, role)) return "content";
  // Only elements with no other reason to be listed pay for `getComputedStyle`.
  if (cursor.isPointer(el)) return "interactive";
  return null;
}

/** The focused element, through open shadow roots. */
export function deepActiveElement(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}

function hrefOf(el: Element): string | undefined {
  if (!(el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement)) return undefined;
  if (!el.hasAttribute("href")) return undefined;
  let url: URL;
  try {
    url = new URL(el.href);
  } catch {
    return clip(el.getAttribute("href") ?? "", ATTR_TEXT_MAX);
  }
  const text = url.origin === location.origin ? url.pathname + url.search + url.hash : url.href;
  return clip(text, ATTR_TEXT_MAX);
}

function valueOf(el: Element): string | undefined {
  if (el instanceof HTMLInputElement) {
    if (!TEXT_INPUT_TYPES.has(el.type)) return undefined;
    // D-059: a password shows only whether it has text.
    if (el.type === "password") return el.value ? "•••" : "";
    return clip(el.value, ATTR_TEXT_MAX);
  }
  if (el instanceof HTMLTextAreaElement) return clip(el.value, ATTR_TEXT_MAX);
  if (el instanceof HTMLSelectElement) {
    const selected = [...el.options].filter((o) => o.selected);
    return clip(selected.map((o) => o.label || o.text).join(", "), ATTR_TEXT_MAX);
  }
  return undefined;
}

function isTrue(el: Element, aria: string): boolean {
  return el.getAttribute(aria) === "true";
}

/** An `aria-*` value from the page, clipped to keep the line intact (D-070). */
function ariaValue(el: Element, aria: string): string {
  return clip(el.getAttribute(aria) ?? "", ARIA_VALUE_MAX);
}

/** True if the box is fully outside the viewport. */
export function offscreen(box: DOMRect): boolean {
  return box.bottom <= 0 || box.right <= 0 || box.top >= innerHeight || box.left >= innerWidth;
}

/** Attributes in the TSD-05 section 4.3 order. */
function attrsOf(
  el: Element,
  box: DOMRect | null,
  hidden: boolean,
  active: Element | null,
): string[] {
  const attrs: string[] = [];
  const input = el instanceof HTMLInputElement ? el : undefined;
  // The role already says checkbox or radio (D-061).
  if (input && !["text", "checkbox", "radio"].includes(input.type))
    attrs.push(`type=${input.type}`);
  const value = valueOf(el);
  if (value !== undefined) attrs.push(`value="${value}"`);
  const placeholder = el.getAttribute("placeholder");
  if (placeholder) attrs.push(`placeholder="${clip(placeholder, ATTR_TEXT_MAX)}"`);

  if (input && (input.type === "checkbox" || input.type === "radio")) {
    attrs.push(`checked=${input.checked}`);
  } else if (el.hasAttribute("aria-checked")) {
    attrs.push(`checked=${ariaValue(el, "aria-checked")}`);
  }
  if (el instanceof HTMLOptionElement) attrs.push(`selected=${el.selected}`);
  else if (el.hasAttribute("aria-selected"))
    attrs.push(`selected=${ariaValue(el, "aria-selected")}`);
  if (el.hasAttribute("aria-expanded")) attrs.push(`expanded=${ariaValue(el, "aria-expanded")}`);
  else if (el.localName === "summary" && el.parentElement instanceof HTMLDetailsElement) {
    attrs.push(`expanded=${el.parentElement.open}`);
  }
  if (el.hasAttribute("aria-pressed")) attrs.push(`pressed=${ariaValue(el, "aria-pressed")}`);

  const control = el as Partial<HTMLInputElement>;
  // `:disabled` also covers a control inside a disabled `fieldset`, as in `form_input`.
  if (el.matches(":disabled") || isTrue(el, "aria-disabled")) attrs.push("disabled");
  if (control.required === true || isTrue(el, "aria-required")) attrs.push("required");
  if (control.readOnly === true || isTrue(el, "aria-readonly")) attrs.push("readonly");
  const invalid = el.getAttribute("aria-invalid");
  if (invalid !== null && invalid !== "false") attrs.push("invalid");
  if (el === active) attrs.push("focused");
  if (hidden) attrs.push("hidden");

  const heading = /^h([1-6])$/.exec(el.localName);
  if (heading) attrs.push(`level=${heading[1]}`);
  else if (explicitRole(el) === "heading")
    attrs.push(`level=${el.hasAttribute("aria-level") ? ariaValue(el, "aria-level") : 2}`);
  const href = hrefOf(el);
  if (href !== undefined) attrs.push(`href=${href}`);
  if (box && offscreen(box)) attrs.push("offscreen");
  return attrs;
}

/** The line after `[ref_N] `: role, name, and attributes. */
function lineBody(
  el: Element,
  kind: Kind,
  box: DOMRect | null,
  hidden: boolean,
  active: Element | null,
): string {
  const name =
    kind === "content" && !isImage(el, explicitRole(el))
      ? clip(directText(el), CONTENT_TEXT_MAX)
      : nameOf(el);
  const parts = [roleOf(el)];
  if (name) parts.push(`"${name}"`);
  parts.push(...attrsOf(el, box, hidden, active));
  return parts.join(" ");
}

function nonZero(rect: DOMRect): DOMRect | null {
  return rect.width > 0 && rect.height > 0 ? rect : null;
}

/** Build the `read_page` output (TSD-05 section 4, TSD-02 section 3.3). */
export function readPage(params: ReadPageParams): ReadPageResult {
  const refRoot = params.refId === undefined ? undefined : resolve(params.refId);
  const root = refRoot ?? document.body ?? document.documentElement;
  const scale = scaleFor(innerWidth, innerHeight, params.tier);
  const header = `url: ${location.href}  title: "${document.title}"  viewport: ${innerWidth}x${innerHeight}  scale: ${scale}`;
  const lines = [header];
  let length = header.length;
  let full = false;
  let more = 0;
  let openRef: string | undefined;
  const active = deepActiveElement();
  const cursor = new CursorCheck();
  // A `ref_id` root has its own line at indent 0. Without one, the first level is at indent 0.
  const indentShift = refRoot ? 0 : -1;

  /** Add a line, or count the element once the output reached `maxChars`. */
  const emit = (
    el: Element,
    kind: Kind,
    indent: number,
    box: DOMRect | null,
    hidden: boolean,
    parent: Element | undefined,
  ): void => {
    if (full) {
      more++;
      return;
    }
    const body = lineBody(el, kind, box, hidden, active);
    const pad = "  ".repeat(indent);
    if (length + 1 + pad.length + REF_ROOM + body.length > params.maxChars) {
      full = true;
      more++;
      openRef = parent ? refFor(parent) : undefined;
      return;
    }
    const line = `${pad}[${refFor(el)}] ${body}`;
    lines.push(line);
    length += 1 + line.length;
  };

  if (refRoot) {
    const kind = kindOf(refRoot, params.filter, cursor) ?? "structure";
    emit(refRoot, kind, 0, nonZero(refRoot.getBoundingClientRect()), false, undefined);
  }

  const stack: Element[] = [];
  const seenFiles = new Set<Element>();
  const walk = walkVisible(
    root,
    {
      enter(el, box) {
        if (!box) return;
        if (el instanceof HTMLInputElement && el.type === "file") seenFiles.add(el);
        const level = stack.length + 1;
        if (level > params.depth) return;
        const kind = kindOf(el, params.filter, cursor);
        if (!kind) return;
        emit(el, kind, level + indentShift, box, false, stack.at(-1) ?? refRoot);
        stack.push(el);
      },
      leave(el) {
        if (stack.at(-1) === el) stack.pop();
      },
    },
    MAX_ELEMENTS,
  );

  // File inputs that the walk did not see as visible, listed under the root (TSD-05 section 4.1).
  for (const input of deepQueryAll(root, "input[type=file]")) {
    if (!seenFiles.has(input)) emit(input, "interactive", 1 + indentShift, null, true, refRoot);
  }

  const refCount = lines.length - 1;
  if (walk.capped) {
    // The walk stops without `leave` calls, so `stack` holds the open ancestors.
    const open = stack.at(-1) ?? refRoot;
    if (!full && open) openRef = refFor(open);
    more += walk.remaining;
  }
  const truncated = full || walk.capped;
  if (truncated) {
    const how = openRef ? `use ref_id=${openRef} or filter=interactive` : "use filter=interactive";
    lines.push(`[truncated: ${more} more elements; ${how}]`);
  }
  return { text: lines.join("\n"), refCount, truncated };
}
