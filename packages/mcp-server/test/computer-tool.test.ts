import { afterEach, describe, expect, it, vi } from "vitest";
import type { DispatchContext } from "../src/tools/context.js";
import { ScreenshotStore, screenshots } from "../src/media/screenshots.js";
import { dispatch } from "../src/tools/dispatch.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";

function ctxWith(result: unknown): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(() => Promise.resolve(result));
  const ctx = {
    signal: new AbortController().signal,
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
      { timeoutMs: 10_000, signal: ctx.signal },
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
      { timeoutMs: 10_000, signal: ctx.signal },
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
      { timeoutMs: 15_000, signal: ctx.signal },
    );
    expect(text(result)).toBe("type: inserted 7 characters");
  });

  it("D-130: type adds the warning line when no editable element has the focus", async () => {
    const warning = 'focus is on iframe "Menu" [ref_4], not on an editable element';
    const { ctx } = ctxWith({ length: 2, warning });
    const result = await dispatch("computer", { tabId: 3, action: "type", text: "hi" }, ctx);
    expect(text(result)).toBe(`type: inserted 2 characters\nwarning: ${warning}`);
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
      { timeoutMs: 5000, signal: ctx.signal },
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
      { timeoutMs: 10_000, signal: ctx.signal },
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

describe("computer screenshot and zoom", () => {
  const image = { base64: "QUJD", mimeType: "image/jpeg", width: 1280, height: 800 };

  it("screenshot sends the tier, returns the image, and stores it under an imageId", async () => {
    const { ctx, request } = ctxWith({ ...image, scale: 1 });
    const result = await dispatch("computer", { tabId: 3, action: "screenshot" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "capture.screenshot",
      { tabId: 3, format: "jpeg", quality: 80, tier: "standard" },
      { timeoutMs: 10_000, signal: ctx.signal },
    );
    const [img, meta] = result.content as [
      { type: string; data: string; mimeType: string },
      { text: string },
    ];
    expect(img).toEqual({ type: "image", data: "QUJD", mimeType: "image/jpeg" });
    const id = /^imageId=(img_\d+) size=1280x800 scale=1$/.exec(meta.text)?.[1];
    expect(id, meta.text).toBeDefined();
    expect(screenshots.get(id ?? "")).toMatchObject({ tabId: 3, base64: "QUJD", scale: 1 });
  });

  it("zoom sends the region, format, and quality", async () => {
    const { ctx, request } = ctxWith({ ...image, width: 200, height: 100 });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "zoom", region: [100, 50, 200, 100], format: "png", quality: 50 },
      ctx,
    );
    expect(request).toHaveBeenCalledWith(
      "capture.zoom",
      { tabId: 3, region: [100, 50, 200, 100], format: "png", quality: 50 },
      { timeoutMs: 10_000, signal: ctx.signal },
    );
    expect((result.content as { text?: string }[])[1]?.text).toMatch(
      /^imageId=img_\d+ size=200x100$/,
    );
  });

  it("IN-23: screenshot with scale 0.5 returns the smaller image and stores the full-size image (D-161, D-163)", async () => {
    const scaled = { base64: "U01BTEw=", mimeType: "image/jpeg", width: 640, height: 400 };
    const { ctx, request } = ctxWith({ ...image, scale: 1, scaled });
    const result = await dispatch("computer", { tabId: 3, action: "screenshot", scale: 0.5 }, ctx);
    expect(request).toHaveBeenCalledWith(
      "capture.screenshot",
      { tabId: 3, format: "jpeg", quality: 80, tier: "standard", imageScale: 0.5 },
      { timeoutMs: 10_000, signal: ctx.signal },
    );
    const [img, meta] = result.content as [
      { type: string; data: string; mimeType: string },
      { text: string },
    ];
    expect(img.data).toBe("U01BTEw=");
    const id = new RegExp(
      "^imageId=(img_\\d+) size=640x400 full=1280x800 imageScale=0.5 scale=1\n" +
        "Divide a position in this image by 0.5 to get screenshot px.$",
    ).exec(meta.text)?.[1];
    expect(id, meta.text).toBeDefined();
    const stored = screenshots.get(id ?? "");
    expect(stored).toMatchObject({ base64: "QUJD", width: 1280, height: 800, scale: 1 });
    expect(stored).not.toHaveProperty("scaled");
  });

  it("IN-23: zoom with scale 0.5 adds full and imageScale, and no division line (D-163)", async () => {
    const scaled = { base64: "U01BTEw=", mimeType: "image/png", width: 100, height: 50 };
    const { ctx, request } = ctxWith({ ...image, width: 200, height: 100, scaled });
    const result = await dispatch(
      "computer",
      { tabId: 3, action: "zoom", region: [100, 50, 200, 100], scale: 0.5 },
      ctx,
    );
    expect(request.mock.calls[0]?.[1]).toMatchObject({ imageScale: 0.5 });
    const [img, meta] = result.content as [
      { type: string; data: string; mimeType: string },
      { text: string },
    ];
    expect(img.data).toBe("U01BTEw=");
    const id = /^imageId=(img_\d+) size=100x50 full=200x100 imageScale=0.5$/.exec(meta.text)?.[1];
    expect(id, meta.text).toBeDefined();
    expect(screenshots.get(id ?? "")).toMatchObject({ base64: "QUJD", width: 200, height: 100 });
  });

  it("zoom without region is INVALID_ARGUMENT", async () => {
    const { ctx, request } = ctxWith({});
    const result = await dispatch("computer", { tabId: 3, action: "zoom" }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: /);
    expect(request).not.toHaveBeenCalled();
  });

  it("D-079: format, quality, and scale on a click are ignored", async () => {
    const { ctx, request } = ctxWith({ x: 1, y: 2 });
    const result = await dispatch(
      "computer",
      {
        tabId: 3,
        action: "left_click",
        coordinate: [1, 2],
        format: "png",
        quality: 5,
        scale: 0.5,
      },
      ctx,
    );
    expect(result.isError).toBeUndefined();
    expect(request).toHaveBeenCalledWith(
      "input.mouse",
      { tabId: 3, action: "left_click", coordinate: [1, 2], modifiers: [] },
      { timeoutMs: 10_000, signal: ctx.signal },
    );
  });
});

describe("ScreenshotStore (TSD-03 section 4)", () => {
  const entry = (tabId: number) => ({
    tabId,
    mimeType: "image/png",
    base64: "",
    width: 1,
    height: 1,
    scale: 1,
    createdAt: 0,
  });

  it("gives increasing img_<n> ids and evicts the least recently used entry", () => {
    const store = new ScreenshotStore(2);
    const a = store.add(entry(1));
    const b = store.add(entry(2));
    expect([a, b]).toEqual(["img_1", "img_2"]);
    store.get(a);
    const c = store.add(entry(3));
    expect(c).toBe("img_3");
    expect(store.get(b)).toBeUndefined();
    expect(store.get(a)?.tabId).toBe(1);
    expect(store.get(c)?.tabId).toBe(3);
  });
});
