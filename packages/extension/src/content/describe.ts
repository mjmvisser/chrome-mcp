import { computeAccessibleName, getRole } from "dom-accessibility-api";

const NAME_MAX = 100;

/** Collapse whitespace runs and cut to `max` characters, with `…` as the last one. */
export function clip(text: string, max: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > max ? `${collapsed.slice(0, max - 1)}…` : collapsed;
}

/**
 * Role from `getRole`, else the lowercase tag name (TSD-05 section 4.3).
 * A password input has no ARIA role; it is a `textbox` here (D-060).
 */
export function roleOf(el: Element): string {
  const role = getRole(el);
  if (role) return role;
  if (el instanceof HTMLInputElement && el.type === "password") return "textbox";
  return el.tagName.toLowerCase();
}

/** Accessible name, whitespace collapsed, at most 100 characters. Empty if none. */
export function nameOf(el: Element): string {
  return clip(computeAccessibleName(el), NAME_MAX);
}

/** `<role> "<name>"`, or `<role>` alone when the name is empty. */
export function describe(el: Element): string {
  const name = nameOf(el);
  return name ? `${roleOf(el)} "${name}"` : roleOf(el);
}
