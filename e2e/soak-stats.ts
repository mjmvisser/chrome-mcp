/** Pure parts of the soak test (B-092): arguments, schedule, failure judgment, and summary (D-135, D-137). */

export interface SoakArgs {
  /** Use the real Chrome on the configured port instead of Playwright Chromium. */
  real: boolean;
  /** Planned run time. */
  minutes: number;
  /** Time between client switches. */
  switchMinutes: number;
  /** Time between service worker stops. The first stop is at half this time (D-135). */
  stopMinutes: number;
  /** Log file. Default: `<repo>/.local-chrome-mcp/soak-<UTC timestamp>.log`. */
  log?: string;
}

const USAGE =
  "Usage: npm run soak [-- --real] [--minutes <n>] [--switch-minutes <n>] [--stop-minutes <n>]" +
  " [--log <file>]";

export function parseSoakArgs(argv: string[]): SoakArgs {
  const args: SoakArgs = { real: false, minutes: 60, switchMinutes: 10, stopMinutes: 5 };
  const numbers = {
    "--minutes": "minutes",
    "--switch-minutes": "switchMinutes",
    "--stop-minutes": "stopMinutes",
  } as const;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--real") {
      args.real = true;
    } else if (arg === "--log") {
      const value = argv[++i];
      if (!value) throw new Error(`--log needs a file. ${USAGE}`);
      args.log = value;
    } else if (Object.hasOwn(numbers, arg)) {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${arg} needs a number greater than 0. ${USAGE}`);
      }
      args[numbers[arg as keyof typeof numbers]] = value;
    } else {
      throw new Error(`Unknown argument ${JSON.stringify(arg)}. ${USAGE}`);
    }
  }
  return args;
}

/** One call each 10 s (B-092). */
export const CALL_INTERVAL_MS = 10_000;
/** A failure with an expected code is recovered by a success within this time after its end (D-137). */
const RECOVERY_MS = 60_000;
/** After the planned end, the calls continue for this time at most (D-137). */
const TAIL_MS = 60_000;
/**
 * Codes that a service worker restart or a takeover can give (D-135). `CLIENT_TIMEOUT` is the
 * MCP SDK request timeout (60 s by default).
 */
const EXPECTED_CODES: ReadonlySet<string> = new Set([
  "NOT_CONNECTED",
  "TIMEOUT",
  "BRIDGE_TAKEN_OVER",
  "CLIENT_TIMEOUT",
]);

/** Index of the active client (0 for A, 1 for B) at `elapsedMs` after the start. */
export function activeClient(elapsedMs: number, switchMs: number): 0 | 1 {
  return Math.floor(elapsedMs / switchMs) % 2 === 0 ? 0 : 1;
}

/** Service worker stop times in ms: half a period, then each period, before `totalMs` (D-135). */
export function stopTimes(totalMs: number, stopMs: number): number[] {
  const times: number[] = [];
  for (let t = stopMs / 2; t < totalMs; t += stopMs) times.push(t);
  return times;
}

/** The error code of a tool result text `<CODE>: <message>`, or `UNKNOWN`. */
export function resultCode(text: string): string {
  return /^([A-Z][A-Z_]+):/.exec(text)?.[1] ?? "UNKNOWN";
}

/** The code of an error that `callTool` threw: `CLIENT_TIMEOUT` for the SDK timeout, else `CLIENT_ERROR`. */
export function thrownCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "REQUEST_TIMEOUT" ? "CLIENT_TIMEOUT" : "CLIENT_ERROR";
}

export interface CallRecord {
  /** Start of the call in ms after the start of the soak. */
  startMs: number;
  durationMs: number;
  client: "A" | "B";
  tool: string;
  ok: boolean;
  /** Error code of a failed call. */
  code?: string;
  /** The first call of a client after a switch. */
  takeover: boolean;
}

type Verdict = "recovered" | "unrecovered" | "pending";

/**
 * The verdict of the failed call at `index` (D-135, D-137). An unexpected code is unrecovered at
 * once. An expected code is recovered if a later call of either client succeeds and starts within
 * `RECOVERY_MS` after the end of the failed call. Without such a call, it is `pending` while that
 * time is not over at `nowMs`, else unrecovered.
 */
export function verdict(records: CallRecord[], index: number, nowMs: number): Verdict {
  const failed = records[index] as CallRecord;
  if (!EXPECTED_CODES.has(failed.code ?? "")) return "unrecovered";
  const limit = failed.startMs + failed.durationMs + RECOVERY_MS;
  const recovered = records.slice(index + 1).some((record) => record.ok && record.startMs <= limit);
  if (recovered) return "recovered";
  return nowMs <= limit ? "pending" : "unrecovered";
}

/** True while a failure waits for its verdict at `nowMs`. */
export function hasPending(records: CallRecord[], nowMs: number): boolean {
  return records.some((r, i) => !r.ok && verdict(records, i, nowMs) === "pending");
}

/**
 * True if the soak makes a call at the tick `tickMs` (D-137). Before the planned end `totalMs`,
 * always. After it, while a failure waits for its verdict, for `TAIL_MS` at most.
 */
export function continues(records: CallRecord[], tickMs: number, totalMs: number): boolean {
  if (tickMs < totalMs) return true;
  return tickMs < totalMs + TAIL_MS && hasPending(records, tickMs);
}

/** Nearest-rank percentile. */
function percentile(samples: number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(1, Math.ceil((p / 100) * sorted.length)) - 1] as number;
}

interface SoakSummary {
  text: string;
  unrecovered: number;
  pass: boolean;
}

/**
 * The summary table. All verdicts are final, so a failure that is still pending counts as
 * unrecovered. The soak passes with 0 unrecovered failures, 0 socket violations, and a clean
 * server stdout.
 */
export function summarize(
  records: CallRecord[],
  skipped: number,
  socketViolations: string[],
  stdoutViolation: string | undefined,
): SoakSummary {
  const verdicts = records.map((r, i) =>
    r.ok ? undefined : verdict(records, i, Number.POSITIVE_INFINITY),
  );
  const lines: string[][] = [["client", "calls", "ok", "failed", "recovered", "unrecovered"]];
  for (const client of ["A", "B"] as const) {
    const own = records
      .map((r, i) => ({ r, v: verdicts[i] }))
      .filter(({ r }) => r.client === client);
    lines.push([
      client,
      String(own.length),
      String(own.filter(({ r }) => r.ok).length),
      String(own.filter(({ r }) => !r.ok).length),
      String(own.filter(({ v }) => v === "recovered").length),
      String(own.filter(({ v }) => v === "unrecovered").length),
    ]);
  }
  const widths = lines[0]!.map((_, c) => Math.max(...lines.map((line) => line[c]!.length)));
  const table = lines.map((line) =>
    line
      .map((cell, c) => (c === 0 ? cell.padEnd(widths[c]!) : cell.padStart(widths[c]!)))
      .join("  "),
  );

  const unrecovered = verdicts.filter((v) => v === "unrecovered").length;
  const out = [...table, "", `skipped ticks (a call was still running): ${skipped}`];

  const takeovers = records.filter((r) => r.takeover && r.ok).map((r) => r.durationMs);
  out.push(
    takeovers.length > 0
      ? `successful takeovers: ${takeovers.length}, p50 ${percentile(takeovers, 50).toFixed(1)} ms,` +
          ` max ${Math.max(...takeovers).toFixed(1)} ms`
      : "successful takeovers: 0",
  );

  const codes = new Map<string, number>();
  for (const r of records) if (!r.ok) codes.set(r.code ?? "", (codes.get(r.code ?? "") ?? 0) + 1);
  out.push(
    `failures by code: ${
      codes.size > 0 ? [...codes].map(([code, n]) => `${code} ${n}`).join(", ") : "none"
    }`,
  );

  // An outage: from the first failure after a success (or the start) to the next success.
  const outages: number[] = [];
  let outageStart: number | undefined;
  for (const r of records) {
    if (!r.ok) outageStart ??= r.startMs;
    else if (outageStart !== undefined) {
      outages.push(r.startMs - outageStart);
      outageStart = undefined;
    }
  }
  out.push(
    `outages: ${outages.length}` +
      (outages.length > 0 ? `, longest ${(Math.max(...outages) / 1000).toFixed(1)} s` : "") +
      (outageStart !== undefined ? ", plus 1 without a later success" : ""),
  );
  out.push(`socket check violations: ${socketViolations.length}`);
  for (const violation of [...new Set(socketViolations)]) out.push(`  ${violation}`);
  out.push(`server stdout (MS-3): ${stdoutViolation === undefined ? "clean" : stdoutViolation}`);

  const pass =
    records.length > 0 &&
    unrecovered === 0 &&
    socketViolations.length === 0 &&
    stdoutViolation === undefined;
  out.push("", `unrecovered failures: ${unrecovered}`, `RESULT: ${pass ? "PASS" : "FAIL"}`);
  return { text: out.join("\n"), unrecovered, pass };
}
