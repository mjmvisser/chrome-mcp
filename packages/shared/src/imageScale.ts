import type { ImageTier } from "./methods.js";

/** Image size limits of each tier (D-025, TSD-06 section 1.1). */
export const IMAGE_TIERS = {
  standard: { maxEdge: 1568, maxTokens: 1568 },
  high: { maxEdge: 2576, maxTokens: 4784 },
} as const satisfies Record<ImageTier, { maxEdge: number; maxTokens: number }>;

/** Image tokens of a `w` × `h` image: one token for each started 28 × 28 px tile. */
export function imageTokens(w: number, h: number): number {
  return Math.ceil(w / 28) * Math.ceil(h / 28);
}

function fits(cssW: number, cssH: number, s: number, tier: ImageTier): boolean {
  const { maxEdge, maxTokens } = IMAGE_TIERS[tier];
  const w = Math.round(cssW / s);
  const h = Math.round(cssH / s);
  return Math.max(w, h) <= maxEdge && imageTokens(w, h) <= maxTokens;
}

/**
 * Scale `s` (CSS px per screenshot px): the smallest `s` >= 1, to 0.001,
 * for which `round(cssW / s)` × `round(cssH / s)` fits both tier limits.
 */
export function scaleFor(cssW: number, cssH: number, tier: ImageTier): number {
  if (fits(cssW, cssH, 1, tier)) return 1;
  // Search on integer thousandths. A larger s never gives a larger image, so the fit is monotonic.
  let lo = 1000; // does not fit
  let hi = 2000;
  while (!fits(cssW, cssH, hi / 1000, tier)) {
    lo = hi;
    hi *= 2;
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(cssW, cssH, mid / 1000, tier)) hi = mid;
    else lo = mid;
  }
  return hi / 1000;
}

/** CSS px to screenshot px: divide by `s` and round. */
export function cssToScreenshotPoint(x: number, y: number, s: number): [number, number] {
  return [Math.round(x / s), Math.round(y / s)];
}

/** CSS box `(x, y, width, height)` to screenshot px: divide each value by `s` and round. */
export function cssToScreenshotBox(
  box: { x: number; y: number; width: number; height: number },
  s: number,
): [number, number, number, number] {
  return [
    Math.round(box.x / s),
    Math.round(box.y / s),
    Math.round(box.width / s),
    Math.round(box.height / s),
  ];
}

/** Screenshot px to CSS px: multiply by `s`. */
export function screenshotToCss(x: number, y: number, s: number): [number, number] {
  return [x * s, y * s];
}

/**
 * The D-080 check of a zoom region `[x0, y0, x1, y1]` in screenshot px (TSD-06 section 5.2).
 * The viewport in screenshot px is the screenshot size: `round(cssW / s)` × `round(cssH / s)`.
 * Returns the error message, or undefined when the region is valid.
 */
export function zoomRegionError(
  region: readonly [number, number, number, number],
  cssW: number,
  cssH: number,
  s: number,
): string | undefined {
  const [x0, y0, x1, y1] = region;
  if (!(x0 < x1 && y0 < y1)) {
    return `The zoom region [${region.join(", ")}] needs x0 < x1 and y0 < y1.`;
  }
  const w = Math.round(cssW / s);
  const h = Math.round(cssH / s);
  if (x0 < 0 || y0 < 0 || x1 > w || y1 > h) {
    return `The zoom region [${region.join(", ")}] is outside the viewport (${w}x${h} screenshot px).`;
  }
  return undefined;
}

/**
 * Size of the smaller image of the `scale` option (D-161, TSD-06 section 5.1): each side of the
 * full-size image × `imageScale`, rounded, at least 1 px.
 */
export function scaledSize(width: number, height: number, imageScale: number): [number, number] {
  return [
    Math.max(1, Math.round(width * imageScale)),
    Math.max(1, Math.round(height * imageScale)),
  ];
}
