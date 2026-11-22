import { ContentError } from "./error.js";

// Ref registry (TSD-05 section 3). It lives as long as this content script
// instance, which is one per document.
const refToEl = new Map<string, WeakRef<Element>>();
const elToRef = new WeakMap<Element, string>();
let next = 1;

/** The identity of this content script instance. A restored or new document has another one. */
export const documentId = Math.random().toString(36).slice(2) + Date.now().toString(36);

/** The ref of `el`. A new element gets the next number. */
export function refFor(el: Element): string {
  const existing = elToRef.get(el);
  if (existing) return existing;
  const ref = `ref_${next++}`;
  elToRef.set(el, ref);
  refToEl.set(ref, new WeakRef(el));
  return ref;
}

/** The element of `ref`. Throws `REF_NOT_FOUND` if the ref is unknown or its element is gone. */
export function resolve(ref: string): Element {
  const el = refToEl.get(ref)?.deref();
  if (!el?.isConnected) {
    throw new ContentError(
      "REF_NOT_FOUND",
      `${ref} is not on the page. The page may have changed.`,
    );
  }
  return el;
}
