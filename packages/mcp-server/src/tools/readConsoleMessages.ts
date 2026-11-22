import {
  ConsoleReadResultSchema,
  methodTimeoutMs,
  type ConsoleEntry,
  type ConsoleReadResult,
} from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { capText, textResult, withPageLines } from "./format.js";

/** Tool text output cap in characters (TSD-07 section 4). */
export const MAX_OUTPUT_CHARS = 40000;

/** For each tab: the `captureSince` of the last read. A new value means a first read. */
const seenCaptureSince = new Map<number, number>();

/** `HH:MM:SS.mmm` in UTC (D-101). */
export function utcTime(ms: number): string {
  return new Date(ms).toISOString().slice(11, 23);
}

/** The last path segment of a script URL, without query or fragment. */
function fileOf(url: string): string {
  const path = url.split(/[?#]/)[0] ?? url;
  return path.slice(path.lastIndexOf("/") + 1) || url;
}

/** `[HH:MM:SS.mmm] <level padded to 5> <text> (<file>:<line>:<col>)` (TSD-07 section 2.4). */
export function formatEntry(entry: ConsoleEntry): string {
  const position = [entry.line, entry.column].filter((n) => n !== undefined).join(":");
  const location =
    entry.url === undefined ? "" : ` (${fileOf(entry.url)}${position ? `:${position}` : ""})`;
  return `[${utcTime(entry.ts)}] ${entry.level.padEnd(5)} ${entry.text}${location}`;
}

/** The header line, the first-read note, then the page lines (D-102) and one line per entry. */
export function formatConsoleRead(result: ConsoleReadResult, firstRead: boolean): string {
  const since = utcTime(result.captureSince);
  const lines = [
    `entries: ${result.entries.length}; dropped: ${result.dropped}; captureSince: ${since}; times in UTC`,
  ];
  if (firstRead) {
    lines.push(
      `Capture started at ${since} when the debugger attached. Earlier messages show only if Chrome kept them. Reload the page to capture all page-load messages.`,
    );
  }
  lines.push(...withPageLines(result.entries, formatEntry));
  return capText(lines.join("\n"), MAX_OUTPUT_CHARS, "use a smaller limit or a pattern");
}

/** `read_console_messages` (TSD-02 section 3.12, TSD-07 section 2). */
export const readConsoleMessages: ToolHandler<"read_console_messages"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "console.read",
    {
      tabId: args.tabId,
      pattern: args.pattern,
      onlyErrors: args.onlyErrors,
      limit: args.limit,
      clear: args.clear,
    },
    { timeoutMs: methodTimeoutMs("console.read") },
  );
  const result = ConsoleReadResultSchema.parse(raw);
  const firstRead = seenCaptureSince.get(args.tabId) !== result.captureSince;
  seenCaptureSince.set(args.tabId, result.captureSince);
  return textResult(formatConsoleRead(result, firstRead));
};
