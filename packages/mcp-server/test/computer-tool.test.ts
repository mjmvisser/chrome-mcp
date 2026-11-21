import { afterEach, describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";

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

afterEach(() => {
  vi.useRealTimers();
});

describe("IN-17: computer wait", () => {
  it("duration 1 waits 1 s; duration 40 waits 30 s", async () => {
    vi.useFakeTimers();
    const { ctx, request } = ctxWith({});

    let done = false;
    const one = dispatch("computer", { action: "wait", duration: 1 }, ctx).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(text(await one)).toBe("Waited 1 s");

    done = false;
    const forty = dispatch("computer", { action: "wait", duration: 40 }, ctx).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(text(await forty)).toBe("Waited 30 s (clamped from 40 s)");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("computer mouse actions", () => {
  it("sends input.mouse with the ref and names the hit element", async () => {
    const { ctx, request } = ctxWith({ x: 612, y: 431, target: 'button "Continue" [ref_6]' });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "left_click", ref: "ref_6", modifiers: ["shift"] },
      ctx,
    );
    expect(request).toHaveBeenCalledWith(
      "input.mouse",
      { tabId: 3, action: "left_click", ref: "ref_6", modifiers: ["shift"] },
      { timeoutMs: 10_000 },
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe('left_click at (612,431) hit button "Continue" [ref_6]');
  });

  it("adds the covered-by warning", async () => {
    const { ctx } = ctxWith({
      x: 5,
      y: 6,
      target: "div [ref_9]",
      warning: "covered by div [ref_9]",
    });
    const result = await dispatch("computer", { tabId: 3, action: "hover", ref: "ref_2" }, ctx);
    expect(text(result)).toBe("hover at (5,6) hit div [ref_9]\nwarning: covered by div [ref_9]");
  });

  it("sends the coordinate and omits the hit when the extension gives none", async () => {
    const { ctx, request } = ctxWith({ x: 10, y: 20 });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "double_click", coordinate: [10, 20] },
      ctx,
    );
    expect(request.mock.calls[0]?.[1]).toEqual({
      tabId: 3,
      action: "double_click",
      coordinate: [10, 20],
      modifiers: [],
    });
    expect(text(result)).toBe("double_click at (10,20)");
  });

  it("D-077: ref and coordinate together give INVALID_ARGUMENT without a bridge call", async () => {
    const { ctx, request } = ctxWith({});
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "left_click", ref: "ref_1", coordinate: [1, 1] },
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*not both/);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("computer keyboard, scroll, and drag", () => {
  it("key sends input.key and reports each combo with the repeat count", async () => {
    const { ctx, request } = ctxWith({ pressed: ["cmd+a", "Backspace"] });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "key", text: "cmd+a Backspace" },
      ctx,
    );
    expect(request).toHaveBeenCalledWith(
      "input.key",
      { tabId: 3, keys: "cmd+a Backspace", repeat: 1 },
      { timeoutMs: 10_000 },
    );
    expect(text(result)).toBe("key cmd+a x1, Backspace x1");
  });

  it("key with an unknown key gives INVALID_ARGUMENT without a bridge call", async () => {
    const { ctx, request } = ctxWith({});
    const result = await dispatch("computer", { tabId: 3, action: "key", text: "ctrl+Foo" }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: Unknown key "Foo"/);
    expect(request).not.toHaveBeenCalled();
  });

  it("D-076: an empty text for type and key gives INVALID_ARGUMENT", async () => {
    const { ctx, request } = ctxWith({});
    for (const action of ["type", "key"]) {
      const result = await dispatch("computer", { tabId: 3, action, text: "" }, ctx);
      expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*not empty/);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("type sends input.type with a 15 s timeout", async () => {
    const { ctx, request } = ctxWith({ length: 7 });
    const result = await dispatch("computer", { tabId: 3, action: "type", text: "a\nbcdef" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "input.type",
      { tabId: 3, text: "a\nbcdef" },
      { timeoutMs: 15_000 },
    );
    expect(text(result)).toBe("type: inserted 7 characters");
  });

  it("scroll sends the direction and amount and reports the scroll position", async () => {
    const { ctx, request } = ctxWith({ x: 640, y: 400, scrollX: 0, scrollY: 300 });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "scroll", scroll_direction: "down" },
      ctx,
    );
    expect(request).toHaveBeenCalledWith(
      "input.scroll",
      { tabId: 3, direction: "down", amount: 3 },
      { timeoutMs: 5000 },
    );
    expect(text(result)).toBe("scroll down 3 at (640,400): scrollX=0 scrollY=300 (CSS px)");
  });

  it("scroll_to reports the box", async () => {
    const { ctx } = ctxWith({ rect: [10, 300, 100, 20] });
    const result = await dispatch("computer", { tabId: 3, action: "scroll_to", ref: "ref_4" }, ctx);
    expect(text(result)).toBe("scroll_to ref_4: box (10,300,100,20)");
  });

  it("left_click_drag sends from and to and reports the mode", async () => {
    const { ctx, request } = ctxWith({ mode: "dnd" });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "left_click_drag", start_coordinate: [1, 2], coordinate: [30, 40] },
      ctx,
    );
    expect(request).toHaveBeenCalledWith(
      "input.drag",
      { tabId: 3, from: [1, 2], to: [30, 40], modifiers: [] },
      { timeoutMs: 10_000 },
    );
    expect(text(result)).toBe("left_click_drag from (1,2) to (30,40) mode: dnd");
  });

  it("a dialog during a click gives Dialog open", async () => {
    const { ctx } = ctxWith({ dialog: { type: "confirm", message: "Sure?" } });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "left_click", ref: "ref_1" },
      ctx,
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toMatch(/^Dialog open: confirm "Sure\?"/);
  });
});
