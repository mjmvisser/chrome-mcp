import { describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";
import { computer } from "../src/tools/computer.js";
import { interruptionResult } from "../src/tools/interruption.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";

function ctxWith(result: unknown): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(() => Promise.resolve(result));
  const ctx = {
    depth: 0,
    signal: new AbortController().signal,
    env: {
      config: { token: { ok: true, token: TOKEN }, connectGraceMs: 50, dataDir: "/unused" },
      log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
      bridge: { request, waitReady: vi.fn(() => Promise.resolve()) },
      ownership: { ensure: vi.fn(() => Promise.resolve()) },
    },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

describe("interruption results (TSD-03 section 3.3)", () => {
  it("D-074: a dialog result is Dialog open with the hint, and not an error", async () => {
    const { ctx } = ctxWith({ dialog: { type: "confirm", message: 'Delete "a"?' } });
    const result = await dispatch("form_input", { tabId: 1, ref: "ref_1", value: "x" }, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(
      'Dialog open: confirm "Delete \\"a\\"?"\nHint: Use `computer` `handle_dialog`.',
    );
  });

  it("a navigate interrupted by beforeunload gives the dialog", async () => {
    const { ctx } = ctxWith({ dialog: { type: "beforeunload", message: "" } });
    const result = await dispatch(
      "navigate",
      { tabId: 1, url: "http://localhost/b", waitUntil: "load", timeoutMs: 30000 },
      ctx,
    );
    expect(text(result)).toMatch(/^Dialog open: beforeunload ""\n/);
  });

  it("a file chooser result is the note", () => {
    const result = interruptionResult({ fileChooser: { note: "File chooser intercepted." } });
    expect(result?.isError).toBeUndefined();
    expect(text(result ?? { content: [] })).toBe("File chooser intercepted.");
  });

  it("a normal result with other fields is not an interruption", () => {
    expect(interruptionResult({ dialog: { type: "a", message: "b" }, url: "x" })).toBeUndefined();
    expect(interruptionResult({ url: "x", title: "y" })).toBeUndefined();
    expect(interruptionResult(null)).toBeUndefined();
  });
});

describe("computer handle_dialog (TSD-06 section 7)", () => {
  it("sends dialog.handle with a 5 s timeout and reports accepted", async () => {
    const { ctx, request } = ctxWith({ type: "confirm", message: "Sure?" });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "handle_dialog", accept: true },
      ctx,
    );
    expect(request).toHaveBeenCalledWith(
      "dialog.handle",
      { tabId: 3, accept: true },
      { timeoutMs: 5000 },
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe('Dialog confirm "Sure?" accepted');
  });

  it("sends the prompt text and reports dismissed", async () => {
    const { ctx, request } = ctxWith({ type: "prompt", message: "Name?" });
    const result = await computer(
      {
        tabId: 3,
        action: "handle_dialog",
        accept: false,
        text: "abc",
        repeat: 1,
        scroll_amount: 3,
        format: "jpeg",
        quality: 80,
      },
      ctx,
    );
    expect(request).toHaveBeenCalledWith(
      "dialog.handle",
      { tabId: 3, accept: false, text: "abc" },
      { timeoutMs: 5000 },
    );
    expect(text(result)).toBe('Dialog prompt "Name?" dismissed');
  });

  it("other actions are not implemented yet", async () => {
    const { ctx, request } = ctxWith({});
    const result = await dispatch("computer", { tabId: 3, action: "screenshot" }, ctx);
    expect(text(result)).toMatch(/^INTERNAL: not implemented/);
    expect(request).not.toHaveBeenCalled();
  });
});
