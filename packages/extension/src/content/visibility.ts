// Visibility walk (TSD-05 section 4.1). `read_page` and `find` use it.

/** Elements that the walk never enters. */
const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "head", "meta", "link"]);

export interface WalkHooks {
  /**
   * Called for each walked element, in document order (flat tree).
   * `box` is the element's own box if it is visible, else null.
   */
  enter(el: Element, box: DOMRect | null): void;
  /** Called after the element's subtree. Not called for elements still open when the walk stops at the cap. */
  leave?(el: Element): void;
}

export interface WalkResult {
  /** Number of elements passed to `enter`. */
  visited: number;
  /** Elements after the cap that the walk would also visit. Zero when it did not stop. */
  remaining: number;
  /** True if the walk stopped at `maxElements`. */
  capped: boolean;
}

/**
 * Children in the flat tree. A shadow host gives its shadow root children: its light children
 * show only through slots, so the walk reaches them there. A slot gives its assigned elements,
 * or its fallback children when none are assigned.
 */
function childrenOf(el: Element): Element[] {
  if (el instanceof HTMLSlotElement) {
    const assigned = el.assignedElements();
    return assigned.length > 0 ? assigned : [...el.children];
  }
  return [...(el.shadowRoot ?? el).children];
}

/**
 * Walk the descendants of `root` depth-first (not `root` itself). Skips the subtree of
 * `display: none`, `aria-hidden="true"`, and `inert` elements. Walks the children of other
 * elements that have no visible box (`display: contents`, `visibility: hidden`, zero size).
 * Stops after `maxElements` walked elements. The walk is iterative, so a deep tree cannot
 * overflow the stack (B-066). After the cap it only counts the elements that it would visit.
 */
export function walkVisible(root: Element, hooks: WalkHooks, maxElements: number): WalkResult {
  let visited = 0;
  let remaining = 0;
  let capped = false;

  interface Frame {
    /** The element whose children this frame holds. `null` for the root. */
    el: Element | null;
    children: Element[];
    next: number;
  }
  const stack: Frame[] = [{ el: null, children: childrenOf(root), next: 0 }];

  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as Frame;
    if (frame.next >= frame.children.length) {
      stack.pop();
      if (frame.el && !capped) hooks.leave?.(frame.el);
      continue;
    }
    const el = frame.children[frame.next++] as Element;
    if (SKIP_TAGS.has(el.localName)) continue;
    if (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("inert")) continue;
    let box: DOMRect | null = null;
    // `getComputedStyle` only when `checkVisibility` says no: it tells `display: none` from the rest.
    if (el.checkVisibility({ checkVisibilityCSS: true })) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) box = rect;
    } else if (getComputedStyle(el).display === "none") {
      continue;
    }
    // A `display: none` element and its subtree are not walked: they do not count (B-029).
    if (!capped && visited >= maxElements) capped = true;
    if (capped) remaining++;
    else visited++;
    if (!capped) hooks.enter(el, box);
    stack.push({ el, children: childrenOf(el), next: 0 });
  }
  return { visited, remaining, capped };
}

/** All elements under `root` that match `selector`, including inside open shadow roots. */
export function deepQueryAll(root: Element | ShadowRoot, selector: string): Element[] {
  // A work list, so nested shadow roots cannot overflow the stack (B-066).
  const found: Element[] = [];
  const todo: (Element | ShadowRoot)[] = [root];
  while (todo.length > 0) {
    const scope = todo.pop() as Element | ShadowRoot;
    found.push(...scope.querySelectorAll(selector));
    const roots: ShadowRoot[] = [];
    if (scope instanceof Element && scope.shadowRoot) roots.push(scope.shadowRoot);
    for (const el of scope.querySelectorAll("*")) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
    }
    // Reverse, so the first shadow root is the next to pop: the order of a recursive search.
    todo.push(...roots.reverse());
  }
  return found;
}
