import { defaultHint, type ErrorCode } from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";

export type TruncationUnit = "characters" | "elements" | "entries";

/** The text of an error result: `<CODE>: <message>` then `Hint: <hint>` (TSD-02 section 1). */
export function errorText(code: ErrorCode, message: string, hint?: string): string {
  return `${code}: ${message}\nHint: ${hint ?? defaultHint[code]}`;
}

export function errorResult(code: ErrorCode, message: string, hint?: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: errorText(code, message, hint) }] };
}

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

/** An image plus a text item with metadata (TSD-03 section 3.4). */
export function imageResult(data: string, mimeType: string, text: string): CallToolResult {
  return {
    content: [
      { type: "image", data, mimeType },
      { type: "text", text },
    ],
  };
}

/** The one truncation marker format (TSD-02 section 1). */
export function truncationMarker(
  remaining: number,
  unit: TruncationUnit,
  howToSeeMore: string,
): string {
  return `[truncated: ${remaining} more ${unit}; ${howToSeeMore}]`;
}

/** Cuts `text` to `maxChars` characters and appends the marker when it was longer. */
export function capText(text: string, maxChars: number, howToSeeMore: string): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, maxChars);
  return `${head}\n${truncationMarker(text.length - maxChars, "characters", howToSeeMore)}`;
}

/**
 * One line per entry, with a `page: <url>` line before the first entry and before each entry
 * whose `pageUrl` differs from the entry before it (D-102).
 */
export function withPageLines<T extends { pageUrl: string }>(
  entries: T[],
  formatEntry: (entry: T) => string,
): string[] {
  const lines: string[] = [];
  let page: string | undefined;
  for (const entry of entries) {
    if (entry.pageUrl !== page) lines.push(`page: ${entry.pageUrl}`);
    page = entry.pageUrl;
    lines.push(formatEntry(entry));
  }
  return lines;
}

/**
 * A first-read check for one read tool (TSD-07 sections 2.4 and 3.3). The returned function
 * keeps the `captureSince` of the last read of each tab. It gives true if the value is new.
 */
export function firstReadTracker(): (tabId: number, captureSince: number) => boolean {
  const seen = new Map<number, number>();
  return (tabId, captureSince) => {
    const first = seen.get(tabId) !== captureSince;
    seen.set(tabId, captureSince);
    return first;
  };
}
