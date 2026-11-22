import {
  NetworkReadResultSchema,
  methodTimeoutMs,
  type NetworkEntry,
  type NetworkReadResult,
} from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { capText, textResult, withPageLines } from "./format.js";
import { MAX_OUTPUT_CHARS, utcTime } from "./readConsoleMessages.js";

/** For each tab: the `captureSince` of the last read. A new value means a first read. */
const seenCaptureSince = new Map<number, number>();

/**
 * A byte count as TSD-07 section 3.3 gives it: `<n>B` below 1000 bytes, else kB or MB
 * (1000-based) with one decimal, for example `3.1kB`. An unknown size is `-`.
 */
export function formatSize(bytes: number | undefined): string {
  if (bytes === undefined) return "-";
  if (bytes < 1000) return `${bytes}B`;
  if (bytes < 999_950) return `${(bytes / 1000).toFixed(1)}kB`;
  return `${(bytes / 1_000_000).toFixed(1)}MB`;
}

/** `  <label>: <first line>`, and 4 spaces before each later line of the body. */
function bodyLines(label: string, body: string): string[] {
  const [first = "", ...rest] = body.split("\n");
  return [`  ${label}: ${first}`.trimEnd(), ...rest.map((line) => `    ${line}`)];
}

/**
 * `<METHOD> <status or ERR errorText> <resourceType> <duration>ms <size> <url>` (TSD-07 section
 * 3.3), then the bodies. A request without a status or duration shows `…` in their place.
 */
export function formatRequest(request: NetworkEntry): string {
  const status = request.failed
    ? `ERR ${request.errorText ?? ""}`.trimEnd()
    : (request.status?.toString() ?? "…");
  const duration = request.durationMs === undefined ? "…" : `${request.durationMs}ms`;
  const line = [
    request.method,
    status,
    request.resourceType,
    duration,
    formatSize(request.encodedBytes),
    request.url,
  ].join(" ");
  const lines = [line];
  if (request.requestBody !== undefined)
    lines.push(...bodyLines("request body", request.requestBody));
  if (request.responseBody !== undefined) {
    lines.push(...bodyLines("response body", request.responseBody));
  }
  return lines.join("\n");
}

/** The header line, the first-read note, then the page lines (D-102) and the requests. */
export function formatNetworkRead(result: NetworkReadResult, firstRead: boolean): string {
  const since = utcTime(result.captureSince);
  const lines = [
    `requests: ${result.requests.length}; dropped: ${result.dropped}; captureSince: ${since}; times in UTC`,
  ];
  if (firstRead) {
    lines.push(`capture started at ${since}; reload the page to capture page-load requests`);
  }
  lines.push(...withPageLines(result.requests, formatRequest));
  return capText(
    lines.join("\n"),
    MAX_OUTPUT_CHARS,
    "use a smaller limit, a urlPattern, or a smaller maxBodyBytes",
  );
}

/** `read_network_requests` (TSD-02 section 3.13, TSD-07 section 3). */
export const readNetworkRequests: ToolHandler<"read_network_requests"> = async (args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "network.read",
    {
      tabId: args.tabId,
      urlPattern: args.urlPattern,
      limit: args.limit,
      clear: args.clear,
      includeBodies: args.includeBodies,
      maxBodyBytes: args.maxBodyBytes,
    },
    { timeoutMs: methodTimeoutMs("network.read") },
  );
  const result = NetworkReadResultSchema.parse(raw);
  const firstRead = seenCaptureSince.get(args.tabId) !== result.captureSince;
  seenCaptureSince.set(args.tabId, result.captureSince);
  return textResult(formatNetworkRead(result, firstRead));
};
