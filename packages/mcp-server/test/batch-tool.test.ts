import { toolDefinitions } from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/BridgeError.js";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";

// MS-15: browser_batch (TSD-02 section 3.20, D-160).

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";

type Request = (method: string, params: Record<string, unknown>) => unknown;

function ctxWith(
  respond: Request,
  controller = new AbortController(),
): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn((method: string, params: Record<string, unknown>) =>
    Promise.resolve().then(() => respond(method, params)),
  );
  const ctx = {
    signal: controller.signal,
    env: {
      config: {
        token: { ok: true, token: TOKEN },
        connectGraceMs: 50,
        dataDir: "/unused",
        imageTier: "standard",
      },
      log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
      bridge: { request, waitReady: vi.fn(() => Promise.resolve()) },
      ownership: { ensure: vi.fn(() => Promise.resolve()) },
    },
  } as unknown as DispatchContext;
  return { ctx, request };
}

/** `tabs.close` closes tab 1 and tab 3; tab 2 does not exist. */
const closeTabs: Request = (method, params) => {
  if (method !== "tabs.close") throw new Error(`unexpected ${method}`);
  if (params.tabId === 2) throw new BridgeError("TAB_NOT_FOUND", "no tab 2");
  return { url: `http://localhost/${String(params.tabId)}` };
};

const close = (tabId: number) => ({ name: "tabs_close_mcp", input: { tabId } });

const batch = (actions: unknown[], ctx: DispatchContext): Promise<CallToolResult> =>
  dispatch("browser_batch", { actions }, ctx);

const texts = (result: CallToolResult): string[] =>
  result.content.map((item) => (item.type === "text" ? item.text : `<${item.type}>`));

/** The lines of a result whose content is one text item. */
const lines = (result: CallToolResult): string[] => {
  expect(result.content).toHaveLength(1);
  return texts(result)[0]?.split("\n") ?? [];
};

describe("MS-15 browser_batch", () => {
  it("runs the items in sequence and labels each result with the item number", async () => {
    const { ctx, request } = ctxWith(closeTabs);
    const result = await batch([close(1), close(3)], ctx);
    expect(result.isError).toBeUndefined();
    expect(lines(result)).toEqual([
      "[1] tabs_close_mcp",
      "Closed tabId 1: http://localhost/1",
      "[2] tabs_close_mcp",
      "Closed tabId 3: http://localhost/3",
    ]);
    expect(request.mock.calls.map(([, params]) => params)).toEqual([{ tabId: 1 }, { tabId: 3 }]);
  });

  it("joins adjacent text items into one text item, one line each", async () => {
    // Claude Code joins adjacent text items with no separator.
    const { ctx } = ctxWith(closeTabs);
    const result = await batch([close(1), close(3)], ctx);
    expect(result.content).toEqual([
      {
        type: "text",
        text: [
          "[1] tabs_close_mcp",
          "Closed tabId 1: http://localhost/1",
          "[2] tabs_close_mcp",
          "Closed tabId 3: http://localhost/3",
        ].join("\n"),
      },
    ]);
  });

  it("stops after an item error, and the later items do not run", async () => {
    const { ctx, request } = ctxWith(closeTabs);
    const result = await batch([close(1), close(2), close(3), close(1)], ctx);
    expect(request).toHaveBeenCalledTimes(2);
    expect(result.isError).toBeUndefined();
    expect(lines(result)).toEqual([
      "[1] tabs_close_mcp",
      "Closed tabId 1: http://localhost/1",
      "[2] tabs_close_mcp",
      "TAB_NOT_FOUND: no tab 2",
      "Hint: Call `tabs_context_mcp`.",
      "Batch stopped after item 2 of 4: items 3-4 did not run.",
    ]);
  });

  it("adds no stop line when the last item fails", async () => {
    const { ctx } = ctxWith(closeTabs);
    const result = await batch([close(1), close(2)], ctx);
    expect(lines(result).slice(-2)).toEqual([
      "TAB_NOT_FOUND: no tab 2",
      "Hint: Call `tabs_context_mcp`.",
    ]);
  });

  it("stops after a Dialog open result, and the result is not an error (D-074)", async () => {
    const { ctx, request } = ctxWith((method) =>
      method === "page.formInput" ? { dialog: { type: "alert", message: "Saved" } } : { url: "x" },
    );
    const result = await batch(
      [{ name: "form_input", input: { tabId: 1, ref: "ref_1", value: "a" } }, close(1)],
      ctx,
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(result.isError).toBeUndefined();
    expect(lines(result)).toEqual([
      "[1] form_input",
      'Dialog open: alert "Saved"',
      "Hint: Use `computer` `handle_dialog`.",
      "Batch stopped after item 1 of 2: item 2 did not run.",
    ]);
  });

  it("keeps each image in the position of its item", async () => {
    const { ctx, request } = ctxWith((method) =>
      method === "capture.screenshot"
        ? { base64: "AAAA", mimeType: "image/jpeg", width: 10, height: 5, scale: 1 }
        : { url: "http://localhost/1" },
    );
    const result = await batch(
      [{ name: "computer", input: { tabId: 1, action: "screenshot" } }, close(1)],
      ctx,
    );
    expect(result.content[0]).toEqual({ type: "text", text: "[1] computer" });
    expect(result.content[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/jpeg" });
    expect(result.content).toHaveLength(3);
    expect(texts(result)[2]).toMatch(
      /^imageId=img_\d+ size=10x5 scale=1\n\[2\] tabs_close_mcp\nClosed tabId 1: http:\/\/localhost\/1$/,
    );
    // The schema defaults of computer apply to the item, as the SDK applies them to a single call.
    expect(request.mock.calls[0]?.[1]).toMatchObject({ format: "jpeg", quality: 80 });
  });

  it("rejects a nested browser_batch item and runs nothing after it", async () => {
    const { ctx, request } = ctxWith(closeTabs);
    const result = await batch(
      [{ name: "browser_batch", input: { actions: [close(1)] } }, close(1)],
      ctx,
    );
    expect(request).not.toHaveBeenCalled();
    expect(lines(result)).toEqual([
      "[1] browser_batch",
      "INVALID_ARGUMENT: item 1: browser_batch cannot be an item",
      "Hint: Fix the arguments as the message says.",
      "Batch stopped after item 1 of 2: item 2 did not run.",
    ]);
  });

  it("rejects an unknown tool name with the item number", async () => {
    const { ctx, request } = ctxWith(closeTabs);
    const result = await batch([close(1), { name: "fly", input: {} }, close(3)], ctx);
    expect(request).toHaveBeenCalledTimes(1);
    expect(lines(result).slice(2)).toEqual([
      "[2] fly",
      'INVALID_ARGUMENT: item 2: unknown tool "fly"',
      "Hint: Fix the arguments as the message says.",
      "Batch stopped after item 2 of 3: item 3 did not run.",
    ]);
  });

  it("rejects an item input that fails the schema of its tool", async () => {
    const { ctx, request } = ctxWith(closeTabs);
    const result = await batch(
      [{ name: "read_page", input: { tabId: 1, depth: 500 } }, close(1)],
      ctx,
    );
    expect(request).not.toHaveBeenCalled();
    expect(lines(result)[1]).toMatch(
      /^INVALID_ARGUMENT: item 1: invalid input for read_page: depth: .+$/,
    );
    expect(lines(result).at(-1)).toBe("Batch stopped after item 1 of 2: item 2 did not run.");
    expect(lines(result)).toHaveLength(4);
  });

  it("runs the cross-field checks of dispatch on each item (D-022)", async () => {
    const { ctx, request } = ctxWith(closeTabs);
    const result = await batch(
      [{ name: "computer", input: { tabId: 1, action: "left_click" } }, close(1)],
      ctx,
    );
    expect(request).not.toHaveBeenCalled();
    expect(lines(result)[1]).toBe(
      "INVALID_ARGUMENT: computer action left_click needs coordinate or ref",
    );
  });

  it("runs no more items after a cancel of the batch call", async () => {
    const controller = new AbortController();
    const { ctx, request } = ctxWith((method, params) => {
      controller.abort();
      return closeTabs(method, params);
    }, controller);
    const result = await batch([close(1), close(3)], ctx);
    expect(request).toHaveBeenCalledTimes(1);
    expect(lines(result)).toEqual(["[1] tabs_close_mcp", "Closed tabId 1: http://localhost/1"]);
  });

  it("takes 1-20 items in its schema (D-160)", () => {
    const schema = toolDefinitions.browser_batch.inputSchema;
    const items = (length: number) => ({ actions: Array.from({ length }, () => close(1)) });
    expect(schema.safeParse(items(0)).success).toBe(false);
    expect(schema.safeParse(items(1)).success).toBe(true);
    expect(schema.safeParse(items(20)).success).toBe(true);
    expect(schema.safeParse(items(21)).success).toBe(false);
  });
});
