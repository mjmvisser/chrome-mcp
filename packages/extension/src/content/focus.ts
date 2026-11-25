// The focus check before `computer` `type` (TSD-06 section 3.4, D-130).
import { describe } from "./describe.js";
import { deepActiveElement } from "./readPage.js";
import { refFor } from "./refs.js";

/** `focus.describe`: true, or the description and ref of the focused element. */
export type FocusInfo = { editable: true } | { editable: false; description: string; ref: string };

/** Input types whose typed text goes into a text field. */
const TYPED_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", "number"]);

/** The `contenteditable` values that make an element editable (TSD-05 section 4.2). */
const EDITABLE_VALUES = new Set(["", "true", "plaintext-only"]);

function isEditable(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement) return !el.disabled && !el.readOnly;
  if (el instanceof HTMLInputElement) {
    return TYPED_INPUT_TYPES.has(el.type) && !el.disabled && !el.readOnly;
  }
  if (document.designMode === "on") return true;
  // The nearest `contenteditable` attribute decides, also for a child of an editing host.
  const host = el.closest("[contenteditable]");
  return host !== null && EDITABLE_VALUES.has(host.getAttribute("contenteditable") ?? "");
}

/** `focus.describe`: is the focused element of the page editable (D-130)? */
export function focusDescribe(): FocusInfo {
  const el = deepActiveElement() ?? document.documentElement;
  if (isEditable(el)) return { editable: true };
  return { editable: false, description: describe(el), ref: refFor(el) };
}
