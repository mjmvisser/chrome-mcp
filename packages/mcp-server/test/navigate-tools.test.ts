import { methodTimeoutMs } from "@local-browser-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { navigate } from "../src/tools/navigate.js";
import { resizeWindow } from "../src/tools/resizeWindow.js";

function ctxWith(result: unknown): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(() => Promise.resolve(result));
  const ctx = {
    depth: 0,
    signal: new AbortController().signal,
    env: { bridge: { request, waitReady: vi.fn() } },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

const args = {
  tabId: 5,
  url: "http://localhost/a",
  waitUntil: "load" as const,
  timeoutMs: 30000,
};

describe("navigate", () => {
  it("sends tabs.navigate with a bridge timeout of timeoutMs + 2000", async () => {
    const { ctx, request } = ctxWith({ url: "u", title: "t", waited: "load", tabId: 5 });
    await navigate({ ...args, timeoutMs: 1500 }, ctx);
    expect(request).toHaveBeenCalledWith(
      "tabs.navigate",
      { tabId: 5, url: "http://localhost/a", waitUntil: "load", timeoutMs: 1500 },
      { timeoutMs: methodTimeoutMs("tabs.navigate", { timeoutMs: 1500 }) },
    );
  });

  it("formats the TSD-02 output", async () => {
    const { ctx } = ctxWith({
      url: "http://localhost/a",
      title: "Page A",
      waited: "domcontentloaded",
      tabId: 5,
    });
    const result = await navigate(args, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toMatch(
      /^Navigated to http:\/\/localhost\/a "Page A" \(domcontentloaded, \d+ ms\)$/,
    );
  });

  it("reports waited timeout as a success", async () => {
    const { ctx } = ctxWith({ url: "http://localhost/a", title: "", waited: "timeout", tabId: 5 });
    const result = await navigate(args, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toMatch(/\(timeout, \d+ ms\)$/);
  });

  it("names the new tabId when Chrome replaced the tab", async () => {
    const { ctx } = ctxWith({ url: "http://localhost/b", title: "B", waited: "load", tabId: 9 });
    expect(text(await navigate(args, ctx))).toContain("Use tabId 9 from now on.");
  });

  it("reports a navigation error with the error text", async () => {
    const { ctx } = ctxWith({
      url: "http://localhost/a",
      title: "",
      waited: "error",
      error: "net::ERR_CONNECTION_REFUSED",
      tabId: 5,
    });
    expect(text(await navigate(args, ctx))).toMatch(
      /^Navigation to http:\/\/localhost\/a failed: net::ERR_CONNECTION_REFUSED \(error, \d+ ms\)$/,
    );
  });
});

describe("resize_window", () => {
  it("sends window.resize with a 5 s timeout and formats the TSD-02 output", async () => {
    const { ctx, request } = ctxWith({
      windowId: 77,
      width: 1280,
      height: 800,
      viewportWidth: 1280,
      viewportHeight: 713,
    });
    const result = await resizeWindow({ tabId: 5, width: 1280, height: 800 }, ctx);
    expect(request).toHaveBeenCalledWith(
      "window.resize",
      { tabId: 5, width: 1280, height: 800 },
      { timeoutMs: methodTimeoutMs("window.resize") },
    );
    expect(text(result)).toBe("Window 77 resized to 1280x800 (viewport 1280x713)");
  });

  it("says the viewport is unknown when the extension gives none", async () => {
    const { ctx } = ctxWith({ windowId: 77, width: 800, height: 600 });
    expect(text(await resizeWindow({ tabId: 5, width: 800, height: 600 }, ctx))).toBe(
      "Window 77 resized to 800x600 (viewport unknown)",
    );
  });
});
