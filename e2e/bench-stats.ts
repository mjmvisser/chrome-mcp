/** Pure parts of the benchmark (B-064): arguments, percentiles, and the result table. */

export interface BenchArgs {
  /** Use the real Chrome on port 18765 instead of Playwright Chromium. */
  real: boolean;
}

export function parseBenchArgs(argv: string[]): BenchArgs {
  const args: BenchArgs = { real: false };
  for (const arg of argv) {
    if (arg === "--real") args.real = true;
    else
      throw new Error(`Unknown argument ${JSON.stringify(arg)}. Usage: npm run bench [-- --real]`);
  }
  return args;
}

/** Nearest-rank percentile: the smallest sample that is at least `p` percent of the samples. */
export function percentile(samples: number[], p: number): number {
  if (samples.length === 0) throw new Error("no samples");
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

export interface Metric {
  name: string;
  samples: number[];
  /** The statistic that NFR-3 limits. */
  limitOn: "p50" | "max";
  /** NFR-3 limit in ms. A value under the limit passes. */
  limitMs: number;
}

export interface MetricRow {
  name: string;
  n: number;
  p50: number;
  p95: number;
  max: number;
  target: string;
  pass: boolean;
}

export function metricRow(metric: Metric): MetricRow {
  const p50 = percentile(metric.samples, 50);
  const max = Math.max(...metric.samples);
  return {
    name: metric.name,
    n: metric.samples.length,
    p50,
    p95: percentile(metric.samples, 95),
    max,
    target: `${metric.limitOn} < ${metric.limitMs} ms`,
    pass: (metric.limitOn === "p50" ? p50 : max) < metric.limitMs,
  };
}

/** The result table as plain text, one line for each metric. Times in ms with 1 decimal. */
export function formatTable(rows: MetricRow[]): string {
  const ms = (value: number): string => value.toFixed(1);
  const cells = [
    ["metric", "n", "p50 ms", "p95 ms", "max ms", "NFR-3 target", "result"],
    ...rows.map((row) => [
      row.name,
      String(row.n),
      ms(row.p50),
      ms(row.p95),
      ms(row.max),
      row.target,
      row.pass ? "pass" : "FAIL",
    ]),
  ];
  const widths = cells[0]!.map((_, column) =>
    Math.max(...cells.map((line) => line[column]!.length)),
  );
  return cells
    .map((line) =>
      line
        .map((cell, column) =>
          column === 0 ? cell.padEnd(widths[column]!) : cell.padStart(widths[column]!),
        )
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
