import type { ConsoleEntry, ConsoleReadResult } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import {
  formatConsoleRead,
  formatEntry,
  MAX_OUTPUT_CHARS,
  readConsoleMessages,
} from "../src/tools/readConsoleMessages.js";

function ctxWith(reply: unknown): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(() => Promise.resolve(reply));
  const ctx = {
    depth: 0,
    signal: new AbortController().signal,
    env: { bridge: { request, waitReady: vi.fn() } },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

// 2026-11-22T12:03:44.120Z
const T = Date.UTC(2026, 10, 22, 12, 3, 44, 120);

const entry = (e: Partial<ConsoleEntry>): ConsoleEntry => ({
  ts: T,
  level: "log",
  kind: "console",
  text: "hello",
  pageUrl: "http://a.test/",
  ...e,
});

const args = { tabId: 3, onlyErrors: false, limit: 100, clear: false };

describe("read_console_messages output", () => {
  it("writes one line per entry in UTC with the level padded to 5 and the location", () => {
    expect(
      formatEntry(
        entry({
          level: "error",
          kind: "exception",
          text: "Uncaught TypeError: x is undefined",
          url: "http://a.test/js/app.js?v=2",
          line: 41,
          column: 7,
        }),
      ),
    ).toBe("[12:03:44.120] error Uncaught TypeError: x is undefined (app.js:41:7)");
    expect(formatEntry(entry({ level: "warn", url: "http://a.test/x.png", line: 3 }))).toBe(
      "[12:03:44.120] warn  hello (x.png:3)",
    );
    expect(formatEntry(entry({ url: "http://a.test/" }))).toBe(
      "[12:03:44.120] log   hello (http://a.test/)",
    );
    expect(formatEntry(entry({ level: "info" }))).toBe("[12:03:44.120] info  hello");
  });

  it("writes the header line, and the capture note on a first read", () => {
    const result: ConsoleReadResult = { entries: [entry({})], dropped: 2, captureSince: T - 1000 };
    expect(formatConsoleRead(result, false)).toBe(
      "entries: 1; dropped: 2; captureSince: 12:03:43.120; times in UTC\npage: http://a.test/\n[12:03:44.120] log   hello",
    );
    expect(formatConsoleRead(result, true).split("\n")[1]).toBe(
      "Capture started at 12:03:43.120 when the debugger attached. Earlier messages show only if Chrome kept them. Reload the page to capture all page-load messages.",
    );
  });

  it("writes a page line before the first entry and before each change of page (D-102)", () => {
    const entries = [
      entry({ text: "a" }),
      entry({ text: "b" }),
      entry({ text: "c", pageUrl: "http://a.test/next" }),
      entry({ text: "d", pageUrl: "http://a.test/next" }),
      entry({ text: "e" }),
    ];
    const lines = formatConsoleRead({ entries, dropped: 0, captureSince: T }, false).split("\n");
    expect(lines.slice(1)).toEqual([
      "page: http://a.test/",
      "[12:03:44.120] log   a",
      "[12:03:44.120] log   b",
      "page: http://a.test/next",
      "[12:03:44.120] log   c",
      "[12:03:44.120] log   d",
      "page: http://a.test/",
      "[12:03:44.120] log   e",
    ]);
    expect(formatConsoleRead({ entries: [], dropped: 0, captureSince: T }, false)).not.toContain(
      "page:",
    );
  });

  it("cuts the output at 40000 characters with the marker", () => {
    const entries = Array.from({ length: 30 }, () => entry({ text: "x".repeat(2000) }));
    const out = formatConsoleRead({ entries, dropped: 0, captureSince: T }, false);
    const [head, marker] = [out.slice(0, MAX_OUTPUT_CHARS), out.slice(MAX_OUTPUT_CHARS)];
    expect(head).toHaveLength(MAX_OUTPUT_CHARS);
    expect(marker).toMatch(
      /^\n\[truncated: \d+ more characters; use a smaller limit or a pattern\]$/,
    );
  });

  it("sends console.read with a 5 s timeout and notes the capture start once per captureSince", async () => {
    const reply = { entries: [], dropped: 0, captureSince: T };
    const { ctx, request } = ctxWith(reply);
    const first = await readConsoleMessages({ ...args, pattern: "^api" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "console.read",
      { tabId: 3, pattern: "^api", onlyErrors: false, limit: 100, clear: false },
      { timeoutMs: 5000 },
    );
    expect(text(first)).toContain("Capture started at");
    expect(text(await readConsoleMessages(args, ctx))).not.toContain("Capture started at");
    // A new captureSince (the session ended and a new one started) is a first read again.
    request.mockResolvedValue({ ...reply, captureSince: T + 5 });
    expect(text(await readConsoleMessages(args, ctx))).toContain("Capture started at");
  });
});
