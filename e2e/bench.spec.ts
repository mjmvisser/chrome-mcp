import { expect, test } from "@playwright/test";
import { formatTable, metricRow, parseBenchArgs, percentile } from "./bench-stats.js";

// B-064: the pure parts of `npm run bench`. No browser.
test("parseBenchArgs accepts no argument or --real, and rejects others", () => {
  expect(parseBenchArgs([])).toEqual({ real: false });
  expect(parseBenchArgs(["--real"])).toEqual({ real: true });
  expect(() => parseBenchArgs(["--port=1"])).toThrow(/Unknown argument "--port=1"/);
});

test("percentile uses the nearest rank", () => {
  const samples = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
  expect(percentile(samples, 50)).toBe(5);
  expect(percentile(samples, 95)).toBe(10);
  expect(percentile([7], 50)).toBe(7);
  expect(percentile([3, 1, 2], 50)).toBe(2);
  expect(() => percentile([], 50)).toThrow("no samples");
});

test("metricRow applies the limit to p50 or to max", () => {
  const samples = [10, 10, 10, 30];
  const p50 = metricRow({ name: "a", samples, limitOn: "p50", limitMs: 20 });
  expect(p50).toMatchObject({ n: 4, p50: 10, p95: 30, max: 30, target: "p50 < 20 ms", pass: true });
  expect(metricRow({ name: "b", samples, limitOn: "max", limitMs: 20 }).pass).toBe(false);
  expect(metricRow({ name: "c", samples: [20], limitOn: "p50", limitMs: 20 }).pass).toBe(false);
});

test("formatTable prints a header and one line for each metric", () => {
  const row = metricRow({ name: "takeover", samples: [250, 300], limitOn: "max", limitMs: 1500 });
  const lines = formatTable([row]).split("\n");
  expect(lines).toHaveLength(2);
  expect(lines[0]).toMatch(/^metric\s+n\s+p50 ms\s+p95 ms\s+max ms\s+NFR-3 target\s+result$/);
  expect(lines[1]).toMatch(/^takeover\s+2\s+250\.0\s+300\.0\s+300\.0\s+max < 1500 ms\s+pass$/);
});
