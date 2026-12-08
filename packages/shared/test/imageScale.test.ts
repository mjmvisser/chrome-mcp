import { describe, expect, it } from "vitest";
import {
  IMAGE_TIERS,
  type ImageTier,
  cssToScreenshotBox,
  cssToScreenshotPoint,
  scaleFor,
  scaledSize,
  screenshotToCss,
  imageTokens,
  zoomRegionError,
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

describe("zoomRegionError (D-080)", () => {
  it("accepts an ordered region inside the viewport, edges included", () => {
    expect(zoomRegionError([0, 0, 1280, 800], 1280, 800, 1)).toBeUndefined();
    expect(zoomRegionError([100, 50, 200, 100], 1280, 800, 1)).toBeUndefined();
  });

  it.each([[[200, 50, 100, 100]], [[100, 100, 200, 50]], [[100, 50, 100, 100]]] as [
    [number, number, number, number],
  ][])("rejects the unordered region %j", (region) => {
    expect(zoomRegionError(region, 1280, 800, 1)).toMatch(/needs x0 < x1 and y0 < y1/);
  });

  it.each([[[-1, 0, 10, 10]], [[0, -1, 10, 10]], [[0, 0, 1281, 10]], [[0, 0, 10, 801]]] as [
    [number, number, number, number],
  ][])("rejects %j outside 1280x800", (region) => {
    expect(zoomRegionError(region, 1280, 800, 1)).toMatch(
      /is outside the viewport \(1280x800 screenshot px\)/,
    );
  });

  it("uses the viewport in screenshot px: 1920x1080 at s = 1.319 is 1456x819", () => {
    const s = scaleFor(1920, 1080, "standard");
    expect(zoomRegionError([0, 0, 1456, 819], 1920, 1080, s)).toBeUndefined();
    expect(zoomRegionError([0, 0, 1457, 819], 1920, 1080, s)).toMatch(/1456x819/);
  });
});

describe("IN-23: scaledSize (D-161, TSD-06 section 5.1)", () => {
  it("multiplies each side by the scale option and rounds", () => {
    expect(scaledSize(1280, 800, 0.5)).toEqual([640, 400]);
    expect(scaledSize(1456, 819, 0.5)).toEqual([728, 410]);
    expect(scaledSize(200, 100, 0.25)).toEqual([50, 25]);
    expect(scaledSize(1280, 800, 1)).toEqual([1280, 800]);
  });

  it("gives at least 1 px for each side", () => {
    expect(scaledSize(4, 3, 0.1)).toEqual([1, 1]);
  });
});
