import { describe, expect, it } from "vitest";
import {
  IMAGE_TIERS,
  type ImageTier,
  cssToScreenshotBox,
  cssToScreenshotPoint,
  scaleFor,
  screenshotToCss,
  imageTokens,
} from "../src/index.js";

function fits(cssW: number, cssH: number, s: number, tier: ImageTier): boolean {
  const { maxEdge, maxTokens } = IMAGE_TIERS[tier];
  const w = Math.round(cssW / s);
  const h = Math.round(cssH / s);
  return Math.max(w, h) <= maxEdge && imageTokens(w, h) <= maxTokens;
}

const VIEWPORTS: [number, number][] = [
  [1280, 800],
  [1512, 900],
  [1920, 1080],
  [3000, 2000],
];

const EXPECTED: Record<ImageTier, number[]> = {
  standard: [1, 1.071, 1.319, 2.231],
  high: [1, 1, 1, 1.276],
};

describe("IN-5: scaleFor (TSD-06 section 1.1)", () => {
  it("counts one token for each started 28 px tile", () => {
    expect(imageTokens(1280, 800)).toBe(46 * 29);
    expect(imageTokens(28, 28)).toBe(1);
    expect(imageTokens(29, 28)).toBe(2);
  });

  for (const tier of ["standard", "high"] as const) {
    for (const [i, [w, h]] of VIEWPORTS.entries()) {
      it(`${tier} ${w}x${h}: smallest s that fits both limits`, () => {
        const s = scaleFor(w, h, tier);
        expect(s).toBe(EXPECTED[tier][i]);
        expect(fits(w, h, s, tier)).toBe(true);
        if (s > 1) {
          expect(fits(w, h, s * 0.999, tier)).toBe(false);
          expect(fits(w, h, s - 0.001, tier)).toBe(false);
        }
      });
    }
  }

  it("gives s = 1 for 1280x800 in the standard tier", () => {
    expect(scaleFor(1280, 800, "standard")).toBe(1);
  });
});

describe("coordinate conversion (TSD-06 section 1.1)", () => {
  it("converts CSS px to screenshot px by dividing by s and rounding", () => {
    expect(cssToScreenshotPoint(100, 51, 2)).toEqual([50, 26]);
    expect(cssToScreenshotBox({ x: 600, y: 441, width: 171, height: 43 }, 1.071)).toEqual([
      560, 412, 160, 40,
    ]);
  });

  it("converts screenshot px to CSS px by multiplying by s", () => {
    expect(screenshotToCss(50, 26, 2)).toEqual([100, 52]);
  });
});
