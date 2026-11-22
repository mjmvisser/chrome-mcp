import { describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/BridgeError.js";
import type { DispatchContext } from "../src/tools/context.js";
import { javascriptTool, TIMEOUT_HINT } from "../src/tools/javascriptTool.js";

function ctxWith(reply: () => Promise<unknown>): {
  ctx: DispatchContext;
  request: ReturnType<typeof vi.fn>;
} {
  const request = vi.fn(reply);
  const ctx = {
    depth: 0,
    signal: new AbortController().signal,
    env: { bridge: { request, waitReady: vi.fn() } },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

describe("javascript_tool", () => {
  it("sends js.evaluate with a bridge timeout of timeoutMs + 2 s", async () => {
    const { ctx, request } = ctxWith(() => Promise.resolve({ type: "number", value: "5" }));
    await javascriptTool({ tabId: 3, code: "5", timeoutMs: 10000 }, ctx);
    expect(request).toHaveBeenCalledWith(
      "js.evaluate",
      { tabId: 3, code: "5", timeoutMs: 10000 },
      { timeoutMs: 12000 },
    );
  });

  it("writes the type line, then the value", async () => {
    const { ctx } = ctxWith(() => Promise.resolve({ type: "HTMLBodyElement", value: "body" }));
    const result = await javascriptTool({ tabId: 3, code: "document.body", timeoutMs: 100 }, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe("type: HTMLBodyElement\nbody");
  });

  it("returns an exception as isError with the exception text", async () => {
    const { ctx } = ctxWith(() =>
      Promise.resolve({ exception: "Error: x\n    at f (<anonymous>:1:7)" }),
    );
    const result = await javascriptTool({ tabId: 3, code: "f()", timeoutMs: 100 }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("Error: x\n    at f (<anonymous>:1:7)");
  });

  it("adds the reload hint to TIMEOUT (D-087) and passes other errors through", async () => {
    const timeout = ctxWith(() => Promise.reject(new BridgeError("TIMEOUT", "too slow")));
    await expect(
      javascriptTool({ tabId: 3, code: "x", timeoutMs: 100 }, timeout.ctx),
    ).rejects.toMatchObject({ code: "TIMEOUT", message: "too slow", hint: TIMEOUT_HINT });
    // The extension sends its own hint when the tab is not blocked; the server keeps it.
    const hinted = ctxWith(() =>
      Promise.reject(new BridgeError("TIMEOUT", "did not run", "The tab is not blocked.")),
    );
    await expect(
      javascriptTool({ tabId: 3, code: "x", timeoutMs: 100 }, hinted.ctx),
    ).rejects.toMatchObject({ code: "TIMEOUT", hint: "The tab is not blocked." });
    const other = ctxWith(() => Promise.reject(new BridgeError("TAB_NOT_FOUND", "gone")));
    await expect(
      javascriptTool({ tabId: 3, code: "x", timeoutMs: 100 }, other.ctx),
    ).rejects.toMatchObject({ code: "TAB_NOT_FOUND", hint: undefined });
  });
});
