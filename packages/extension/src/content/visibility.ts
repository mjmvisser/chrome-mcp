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
 * Stops after `maxElements` visited elements.
 */
export function walkVisible(root: Element, hooks: WalkHooks, maxElements: number): WalkResult {
  let visited = 0;
  let capped = false;

  const visit = (el: Element): void => {
    if (SKIP_TAGS.has(el.localName)) return;
    if (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("inert")) return;
    if (visited >= maxElements) {
      capped = true;
      return;
    }
    visited++;
    let box: DOMRect | null = null;
    // `getComputedStyle` only when `checkVisibility` says no: it tells `display: none` from the rest.
    if (el.checkVisibility({ checkVisibilityCSS: true })) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) box = rect;
    } else if (getComputedStyle(el).display === "none") {
      return;
    }
    hooks.enter(el, box);
    for (const child of childrenOf(el)) {
      visit(child);
      if (capped) return;
    }
    hooks.leave?.(el);
  };

  for (const child of childrenOf(root)) {
    visit(child);
    if (capped) break;
  }
  return { visited, capped };
}

/** All elements under `root` that match `selector`, including inside open shadow roots. */
export function deepQueryAll(root: Element | ShadowRoot, selector: string): Element[] {
  const found = [...root.querySelectorAll(selector)];
  if (root instanceof Element && root.shadowRoot) {
    found.push(...deepQueryAll(root.shadowRoot, selector));
  }
  for (const el of root.querySelectorAll("*")) {
    if (el.shadowRoot) found.push(...deepQueryAll(el.shadowRoot, selector));
  }
  return found;
}
