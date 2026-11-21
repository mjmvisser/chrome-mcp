import { vi } from "vitest";

/**
 * happy-dom has no layout engine (TSD-05 section 9). Stub the two layout calls of the walk:
 * - `checkVisibility` is false for `display: none` or `contents` and `visibility: hidden` or `collapse`.
 * - `getBoundingClientRect` reads `data-box="x,y,width,height"`, else gives a 100 x 20 box at 0,0.
 */
export function stubLayout(): void {
  vi.spyOn(Element.prototype, "checkVisibility").mockImplementation(function (this: Element) {
    const style = getComputedStyle(this);
    if (style.display === "none" || style.display === "contents") return false;
    return style.visibility !== "hidden" && style.visibility !== "collapse";
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const [x = 0, y = 0, width = 100, height = 20] = (this.getAttribute("data-box") ?? "")
      .split(",")
      .filter(Boolean)
      .map(Number);
    return {
      x,
      y,
      width,
      height,
      left: x,
      top: y,
      right: x + width,
      bottom: y + height,
      toJSON: () => ({}),
    } as DOMRect;
  });
}
