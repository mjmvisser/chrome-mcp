import type { NetworkEntry } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { MAX_OUTPUT_CHARS } from "../src/tools/readConsoleMessages.js";
import {
  formatNetworkRead,
  formatRequest,
  formatSize,
  readNetworkRequests,
} from "../src/tools/readNetworkRequests.js";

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

const req = (e: Partial<NetworkEntry>): NetworkEntry => ({
  requestId: "1",
  url: "http://a.test/api/me",
  method: "GET",
  resourceType: "Fetch",
  status: 200,
  startTime: T,
  durationMs: 142,
  encodedBytes: 3120,
  pageUrl: "http://a.test/",
  ...e,
});

const args = { tabId: 3, limit: 100, clear: false, includeBodies: false, maxBodyBytes: 10000 };

describe("formatSize", () => {
  it("gives B below 1000 bytes, then kB and MB with one decimal, and - when unknown", () => {
    expect(formatSize(0)).toBe("0B");
    expect(formatSize(999)).toBe("999B");
    expect(formatSize(1000)).toBe("1.0kB");
    expect(formatSize(3120)).toBe("3.1kB");
    expect(formatSize(999_949)).toBe("999.9kB");
    expect(formatSize(999_950)).toBe("1.0MB");
    expect(formatSize(2_450_000)).toBe("2.5MB");
    expect(formatSize(undefined)).toBe("-");
  });
});

describe("read_network_requests output", () => {
  it("writes one line per request: method, status, type, duration, size, URL", () => {
    expect(formatRequest(req({}))).toBe("GET 200 Fetch 142ms 3.1kB http://a.test/api/me");
  });

  it("writes … for the status and duration of a pending request", () => {
    expect(
      formatRequest(req({ status: undefined, durationMs: undefined, encodedBytes: undefined })),
    ).toBe("GET … Fetch … - http://a.test/api/me");
    expect(formatRequest(req({ durationMs: undefined, encodedBytes: undefined }))).toBe(
      "GET 200 Fetch … - http://a.test/api/me",
    );
  });

  it("writes ERR and the error text for a failed request", () => {
    expect(
      formatRequest(
        req({
          status: undefined,
          durationMs: 3,
          encodedBytes: undefined,
          failed: true,
          errorText: "net::ERR_CONNECTION_REFUSED",
        }),
      ),
    ).toBe("GET ERR net::ERR_CONNECTION_REFUSED Fetch 3ms - http://a.test/api/me");
  });

  it("indents the bodies under the request line", () => {
    expect(
      formatRequest(
        req({ method: "POST", requestBody: "q=1", responseBody: '{\n  "ok": true\n}' }),
      ).split("\n"),
    ).toEqual([
      "POST 200 Fetch 142ms 3.1kB http://a.test/api/me",
      "  request body: q=1",
      "  response body: {",
      '      "ok": true',
      "    }",
    ]);
    expect(formatRequest(req({ responseBody: "" })).split("\n")[1]).toBe("  response body:");
    expect(formatRequest(req({ responseBody: "ok  \t" })).split("\n")[1]).toBe(
      "  response body: ok  \t",
    );
    expect(
      formatRequest(req({ responseBody: "\nnext" }))
        .split("\n")
        .slice(1),
    ).toEqual(["  response body:", "    next"]);
  });

  it("writes the header, the first-read note, and a page line for each change of page", () => {
    const requests = [
      req({ url: "http://a.test/a" }),
      req({ url: "http://a.test/b", pageUrl: "http://a.test/next" }),
    ];
    expect(formatNetworkRead({ requests, dropped: 4, captureSince: T }, true).split("\n")).toEqual([
      "requests: 2; dropped: 4; captureSince: 12:03:44.120; times in UTC",
      "capture started at 12:03:44.120; reload the page to capture page-load requests",
      "page: http://a.test/",
      "GET 200 Fetch 142ms 3.1kB http://a.test/a",
      "page: http://a.test/next",
      "GET 200 Fetch 142ms 3.1kB http://a.test/b",
    ]);
  });

  it("cuts the output at 40000 characters with the marker", () => {
    const requests = Array.from({ length: 10 }, () => req({ responseBody: "x".repeat(5000) }));
    const out = formatNetworkRead({ requests, dropped: 0, captureSince: T }, false);
    expect(out.slice(0, MAX_OUTPUT_CHARS)).toHaveLength(MAX_OUTPUT_CHARS);
    expect(out.slice(MAX_OUTPUT_CHARS)).toMatch(
      /^\n\[truncated: \d+ more characters; use a smaller limit, a urlPattern, or a smaller maxBodyBytes\]$/,
    );
  });

  it("sends network.read with a 20 s timeout and notes the capture start once per captureSince", async () => {
    const reply = { requests: [], dropped: 0, captureSince: T };
    const { ctx, request } = ctxWith(reply);
    const first = await readNetworkRequests({ ...args, urlPattern: "api" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "network.read",
      { ...args, urlPattern: "api" },
      { timeoutMs: 20_000 },
    );
    expect(text(first)).toContain("capture started at");
    expect(text(await readNetworkRequests(args, ctx))).not.toContain("capture started at");
    request.mockResolvedValue({ ...reply, captureSince: T + 5 });
    expect(text(await readNetworkRequests(args, ctx))).toContain("capture started at");
  });
});
