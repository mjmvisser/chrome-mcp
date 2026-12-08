import { methodTimeoutMs } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { tabsCloseMcp } from "../src/tools/tabsClose.js";
import { tabsContextMcp } from "../src/tools/tabsContext.js";
import { tabsCreateMcp } from "../src/tools/tabsCreate.js";

function ctxWith(result: unknown): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(() => Promise.resolve(result));
  const ctx = {
    signal: new AbortController().signal,
    env: { bridge: { request, waitReady: vi.fn() } },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

describe("tabs_context_mcp", () => {
  it("formats the TSD-02 output and sends the method with a 10 s timeout", async () => {
    const { ctx, request } = ctxWith({
      groupId: 412,
      windowId: 77,
      tabs: [
        { tabId: 1093, title: "Login - Acme", url: "https://app.acme.test/login", active: true },
        { tabId: 1101, title: "Docs", url: "https://docs.acme.test/", active: false },
        { tabId: 1102, title: "about:blank", url: "about:blank", active: false },
      ],
    });
    const result = await tabsContextMcp({ createIfEmpty: true }, ctx);
    expect(request).toHaveBeenCalledWith(
      "tabs.context",
      { createIfEmpty: true },
      { timeoutMs: methodTimeoutMs("tabs.context") },
    );
    expect(text(result)).toBe(
      [
        "MCP group 412 in agent window 77 (3 tabs)",
        '- tabId 1093 [active] "Login - Acme" https://app.acme.test/login',
        '- tabId 1101 "Docs" https://docs.acme.test/',
        '- tabId 1102 "about:blank" about:blank',
      ].join("\n"),
    );
  });

  it("returns the createIfEmpty hint when no group exists", async () => {
    const { ctx } = ctxWith({ groupId: null, windowId: null, tabs: [] });
    const result = await tabsContextMcp({ createIfEmpty: false }, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toContain("createIfEmpty: true");
  });
});

describe("tabs_create_mcp", () => {
  it("formats the TSD-02 output and sends the method with a 10 s timeout", async () => {
    const { ctx, request } = ctxWith({
      groupId: 412,
      windowId: 77,
      tab: { tabId: 1104, title: "", url: "https://docs.acme.test/", active: true },
    });
    const result = await tabsCreateMcp({ url: "https://docs.acme.test/", active: true }, ctx);
    expect(request).toHaveBeenCalledWith(
      "tabs.create",
      { url: "https://docs.acme.test/", active: true },
      { timeoutMs: methodTimeoutMs("tabs.create") },
    );
    expect(text(result)).toBe("Created tabId 1104 in MCP group 412: https://docs.acme.test/");
  });
});

describe("tabs_close_mcp", () => {
  it("formats the TSD-02 output and sends the method with a 5 s timeout", async () => {
    const { ctx, request } = ctxWith({ url: "https://docs.acme.test/" });
    const result = await tabsCloseMcp({ tabId: 1104 }, ctx);
    expect(request).toHaveBeenCalledWith(
      "tabs.close",
      { tabId: 1104 },
      { timeoutMs: methodTimeoutMs("tabs.close") },
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe("Closed tabId 1104: https://docs.acme.test/");
  });
});
