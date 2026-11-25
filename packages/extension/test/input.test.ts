import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendToContent, sendToCurrentContent } from "../src/contentBridge.js";
import { on, send, sendIfAttached } from "../src/debugger.js";
import { inputDrag, inputKey, inputMouse, inputScroll, inputType } from "../src/input.js";
import type { RouterError } from "../src/router.js";

vi.mock("../src/debugger.js", () => ({
  on: vi.fn(() => () => undefined),
  send: vi.fn(() => Promise.resolve({})),
  sendIfAttached: vi.fn(() => Promise.resolve()),
}));
vi.mock("../src/contentBridge.js", () => ({
  sendToContent: vi.fn(),
  sendToCurrentContent: vi.fn(),
}));

const VIEWPORT = {
  innerWidth: 1280,
  innerHeight: 800,
  devicePixelRatio: 1,
  scrollX: 0,
  scrollY: 0,
};

let contentReplies: Record<string, unknown>;
let os: string;

/** The CDP calls of `send` and `sendIfAttached` in call order, as `[method, params]`. */
const calls = (): [string, Record<string, unknown>][] =>
  [vi.mocked(send).mock, vi.mocked(sendIfAttached).mock]
    .flatMap((mock) =>
      mock.calls.map(
        ([, method, params], i) =>
          [mock.invocationCallOrder[i] ?? 0, method, params ?? {}] as const,
      ),
    )
    .sort((a, b) => a[0] - b[0])
    .map(([, method, params]) => [method, params]);

/** The methods sent with `sendIfAttached`: cleanup commands that never attach (B-104). */
const cleanups = (): string[] => vi.mocked(sendIfAttached).mock.calls.map(([, method]) => method);

const keyEvents = (): string[] =>
  calls()
    .filter(([method]) => method === "Input.dispatchKeyEvent")
    .map(([, p]) => {
      const commands = p.commands ? ` ${String(p.commands)}` : "";
      const text = p.text === undefined ? "" : ` text=${JSON.stringify(p.text)}`;
      return `${String(p.type)} ${String(p.key)} m${String(p.modifiers)}${text}${commands}`;
    });

beforeEach(() => {
  vi.mocked(send).mockReset();
  vi.mocked(send).mockResolvedValue({});
  vi.mocked(sendIfAttached).mockReset();
  vi.mocked(sendIfAttached).mockResolvedValue(undefined);
  vi.mocked(on).mockReset();
  vi.mocked(on).mockReturnValue(() => undefined);
  contentReplies = { "geom.viewport": VIEWPORT, "focus.describe": { editable: true } };
  const reply = (_tabId: number, op: string): Promise<unknown> => {
    const value = contentReplies[op];
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  };
  vi.mocked(sendToContent).mockReset();
  vi.mocked(sendToContent).mockImplementation(reply);
  vi.mocked(sendToCurrentContent).mockReset();
  vi.mocked(sendToCurrentContent).mockImplementation(reply);
  os = "linux";
  vi.stubGlobal("chrome", {
    storage: { session: { get: vi.fn(() => Promise.resolve({ imageTier: "standard" })) } },
    runtime: { getPlatformInfo: vi.fn(() => Promise.resolve({ os })) },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("input.key dispatch (TSD-06 section 3.2)", () => {
  it("presses modifiers with their own bit, types with text, releases in reverse order", async () => {
    await inputKey({ tabId: 1, keys: "shift+a", repeat: 1 });
    expect(keyEvents()).toEqual([
      "rawKeyDown Shift m8",
      'keyDown A m8 text="A"',
      "keyUp A m8",
      "keyUp Shift m0",
    ]);
  });

  it("sends no text while Ctrl or Meta is held, and repeats each combo", async () => {
    const result = await inputKey({ tabId: 1, keys: "ctrl+shift+z  Enter", repeat: 2 });
    expect(result.pressed).toEqual(["ctrl+shift+z", "Enter"]);
    expect(keyEvents()).toEqual([
      "rawKeyDown Control m2",
      "rawKeyDown Shift m10",
      "rawKeyDown Z m10",
      "keyUp Z m10",
      "keyUp Shift m2",
      "keyUp Control m0",
      ...[
        "rawKeyDown Control m2",
        "rawKeyDown Shift m10",
        "rawKeyDown Z m10",
        "keyUp Z m10",
        "keyUp Shift m2",
        "keyUp Control m0",
      ],
      'keyDown Enter m0 text="\\r"',
      "keyUp Enter m0",
      'keyDown Enter m0 text="\\r"',
      "keyUp Enter m0",
    ]);
  });

  it("sends no macOS commands on other platforms", async () => {
    await inputKey({ tabId: 1, keys: "cmd+a", repeat: 1 });
    expect(keyEvents()).toEqual([
      "rawKeyDown Meta m4",
      "rawKeyDown a m4",
      "keyUp a m4",
      "keyUp Meta m0",
    ]);
  });

  it("an unknown key is INVALID_ARGUMENT", async () => {
    await expect(inputKey({ tabId: 1, keys: "ctrl+Foo", repeat: 1 })).rejects.toMatchObject({
      errorCode: "INVALID_ARGUMENT",
    } satisfies Partial<RouterError>);
  });
});

describe("input.key on macOS", () => {
  it("sends commands on the main key", async () => {
    os = "mac";
    await inputKey({ tabId: 1, keys: "cmd+shift+ArrowLeft", repeat: 1 });
    expect(keyEvents()).toContain(
      "rawKeyDown ArrowLeft m12 moveToBeginningOfLineAndModifySelection",
    );
  });
});

describe("input.type (TSD-06 section 3.4)", () => {
  it("inserts each line and presses Enter between lines", async () => {
    const result = await inputType({ tabId: 1, text: "one\n\ntwo" });
    expect(result).toEqual({ length: 8 });
    const sequence = calls().map(([method, p]) =>
      method === "Input.insertText"
        ? `insert ${String(p.text)}`
        : `${String(p.type)} ${String(p.key)}`,
    );
    expect(sequence).toEqual([
      "insert one",
      "keyDown Enter",
      "keyUp Enter",
      "keyDown Enter",
      "keyUp Enter",
      "insert two",
    ]);
  });

  it("D-130: checks the focus before the insert and gives no warning for an editable element", async () => {
    await inputType({ tabId: 1, text: "a" });
    const focusOrder = vi.mocked(sendToContent).mock.invocationCallOrder[0] ?? 0;
    expect(vi.mocked(sendToContent).mock.calls[0]).toEqual([1, "focus.describe"]);
    expect(focusOrder).toBeLessThan(vi.mocked(send).mock.invocationCallOrder[0] ?? 0);
  });

  it("D-130: inserts the text and warns when no editable element has the focus", async () => {
    contentReplies["focus.describe"] = {
      editable: false,
      description: 'iframe "Menu"',
      ref: "ref_4",
    };
    const result = await inputType({ tabId: 1, text: "a@b.test" });
    expect(result).toEqual({
      length: 8,
      warning: 'focus is on iframe "Menu" [ref_4], not on an editable element',
    });
    expect(calls()).toEqual([["Input.insertText", { text: "a@b.test" }]]);
  });

  it("D-130: inserts the text without a warning when the content script cannot answer", async () => {
    contentReplies["focus.describe"] = new Error("Cannot access contents of the page.");
    expect(await inputType({ tabId: 1, text: "hi" })).toEqual({ length: 2 });
    expect(calls()).toEqual([["Input.insertText", { text: "hi" }]]);
  });
});

describe("input.mouse (TSD-06 section 2)", () => {
  it("left_click: move, press, release with buttons and modifiers", async () => {
    contentReplies["geom.hitTest"] = {
      description: 'button "Go"',
      ref: "ref_3",
      matchesTarget: false,
    };
    const result = await inputMouse({
      tabId: 1,
      action: "left_click",
      coordinate: [100, 50],
      modifiers: ["shift", "cmd"],
    });
    expect(result).toEqual({ x: 100, y: 50, target: 'button "Go" [ref_3]' });
    expect(calls().map(([, p]) => p)).toEqual([
      { type: "mouseMoved", x: 100, y: 50, button: "none", buttons: 0, modifiers: 12 },
      {
        type: "mousePressed",
        x: 100,
        y: 50,
        button: "left",
        buttons: 1,
        clickCount: 1,
        modifiers: 12,
      },
      {
        type: "mouseReleased",
        x: 100,
        y: 50,
        button: "left",
        buttons: 0,
        clickCount: 1,
        modifiers: 12,
      },
    ]);
  });

  it("triple_click uses click counts 1, 2, 3; right_click uses buttons 2; hover only moves", async () => {
    contentReplies["geom.hitTest"] = new Error("Receiving end does not exist");
    await inputMouse({ tabId: 1, action: "triple_click", coordinate: [1, 1], modifiers: [] });
    expect(
      calls()
        .filter(([, p]) => p.type === "mousePressed")
        .map(([, p]) => p.clickCount),
    ).toEqual([1, 2, 3]);
    vi.mocked(send).mockClear();
    await inputMouse({ tabId: 1, action: "right_click", coordinate: [1, 1], modifiers: [] });
    expect(calls()[1]?.[1]).toMatchObject({ type: "mousePressed", button: "right", buttons: 2 });
    vi.mocked(send).mockClear();
    const hover = await inputMouse({
      tabId: 1,
      action: "hover",
      coordinate: [1, 1],
      modifiers: [],
    });
    expect(calls().map(([, p]) => p.type)).toEqual(["mouseMoved"]);
    // The hit test failed (for example after a navigation): no target, no error.
    expect(hover).toEqual({ x: 1, y: 1 });
  });

  it("converts screenshot px to CSS px with the scale", async () => {
    contentReplies["geom.viewport"] = { ...VIEWPORT, innerWidth: 1920, innerHeight: 1080 };
    contentReplies["geom.hitTest"] = { description: "div", ref: "ref_1", matchesTarget: false };
    const result = await inputMouse({
      tabId: 1,
      action: "hover",
      coordinate: [100, 100],
      modifiers: [],
    });
    expect(calls()[0]?.[1]).toMatchObject({ x: 131.9, y: 131.9 });
    expect(result).toMatchObject({ x: 100, y: 100 });
  });

  it("a coordinate outside the viewport is INVALID_ARGUMENT, and nothing is sent", async () => {
    await expect(
      inputMouse({ tabId: 1, action: "left_click", coordinate: [1280, 10], modifiers: [] }),
    ).rejects.toMatchObject({ errorCode: "INVALID_ARGUMENT" });
    await expect(
      inputMouse({ tabId: 1, action: "left_click", coordinate: [-1, 10], modifiers: [] }),
    ).rejects.toMatchObject({ errorCode: "INVALID_ARGUMENT" });
    expect(send).not.toHaveBeenCalled();
  });

  it("a ref target clicks the center and warns when another element covers it", async () => {
    contentReplies["geom.resolveRef"] = {
      rect: { x: 10, y: 20, width: 100, height: 40 },
      center: { x: 60, y: 40 },
      description: 'button "Save" [ref_2]',
    };
    contentReplies["geom.hitTest"] = { description: "div", ref: "ref_7", matchesTarget: false };
    const result = await inputMouse({
      tabId: 1,
      action: "left_click",
      ref: "ref_2",
      modifiers: [],
    });
    expect(calls()[0]?.[1]).toMatchObject({ x: 60, y: 40 });
    expect(sendToCurrentContent).toHaveBeenCalledWith(1, "geom.hitTest", {
      x: 60,
      y: 40,
      ref: "ref_2",
    });
    expect(result).toEqual({
      x: 60,
      y: 40,
      target: "div [ref_7]",
      warning: "covered by div [ref_7]",
    });
  });

  it("a ref target that the hit matches gives no warning", async () => {
    contentReplies["geom.resolveRef"] = {
      rect: { x: 0, y: 0, width: 10, height: 10 },
      center: { x: 5, y: 5 },
      description: "button [ref_2]",
    };
    contentReplies["geom.hitTest"] = { description: "button", ref: "ref_2", matchesTarget: true };
    const result = await inputMouse({
      tabId: 1,
      action: "left_click",
      ref: "ref_2",
      modifiers: [],
    });
    expect(result.warning).toBeUndefined();
  });

  it("B-105: a hit test from another document gives no warning and no hit", async () => {
    contentReplies["geom.resolveRef"] = {
      rect: { x: 0, y: 0, width: 10, height: 10 },
      center: { x: 5, y: 5 },
      description: 'button "Back" [ref_2]',
      documentId: "doc-a",
    };
    // A page restored from the bfcache answers with its own content script.
    contentReplies["geom.hitTest"] = {
      description: "div",
      ref: "ref_7",
      documentId: "doc-b",
      matchesTarget: false,
    };
    const other = await inputMouse({ tabId: 1, action: "left_click", ref: "ref_2", modifiers: [] });
    expect(other).toEqual({ x: 5, y: 5 });
    contentReplies["geom.hitTest"] = {
      description: "div",
      ref: "ref_7",
      documentId: "doc-a",
      matchesTarget: false,
    };
    const same = await inputMouse({ tabId: 1, action: "left_click", ref: "ref_2", modifiers: [] });
    expect(same.warning).toBe("covered by div [ref_7]");
  });

  it("B-104: after a click that navigated, the hit test does not inject, and the output has no hit", async () => {
    contentReplies["geom.resolveRef"] = {
      rect: { x: 0, y: 0, width: 10, height: 10 },
      center: { x: 5, y: 5 },
      description: 'link "Next" [ref_2]',
    };
    contentReplies["geom.hitTest"] = new Error(
      "Could not establish connection. Receiving end does not exist.",
    );
    const result = await inputMouse({
      tabId: 1,
      action: "left_click",
      ref: "ref_2",
      modifiers: [],
    });
    expect(result).toEqual({ x: 5, y: 5 });
    expect(sendToContent).not.toHaveBeenCalledWith(1, "geom.hitTest", expect.anything());
  });
});

describe("input.drag (TSD-06 section 4.3)", () => {
  it("without an intercepted drag: mouse mode, 10 steps 16 ms apart, intercept off at the end", async () => {
    vi.useFakeTimers();
    const pending = inputDrag({ tabId: 1, from: [10, 10], to: [110, 10], modifiers: [] });
    await vi.advanceTimersByTimeAsync(10 * 16);
    expect(await pending).toEqual({ mode: "mouse" });
    const methods = calls().map(([m, p]) =>
      m === "Input.dispatchMouseEvent" ? String(p.type) : m,
    );
    expect(methods).toEqual([
      "Input.setInterceptDrags",
      "mouseMoved",
      "mousePressed",
      ...Array<string>(10).fill("mouseMoved"),
      "mouseReleased",
      "Input.setInterceptDrags",
    ]);
    expect(calls()[0]?.[1]).toEqual({ enabled: true });
    expect(calls().at(-1)?.[1]).toEqual({ enabled: false });
    // B-104: the cleanup does not attach again after the user cancelled the infobar.
    expect(cleanups()).toEqual(["Input.setInterceptDrags"]);
    expect(calls().at(-2)?.[1]).toMatchObject({ x: 110, y: 10, buttons: 0 });
  });

  it("with an intercepted drag: dragEnter, dragOver, drop with the data, then release", async () => {
    let handler: ((tabId: number, params: unknown) => void) | undefined;
    vi.mocked(on).mockImplementation((_method, h) => {
      handler = h;
      return () => undefined;
    });
    vi.mocked(send).mockImplementation((_tabId, method, params) => {
      if (
        method === "Input.dispatchMouseEvent" &&
        params?.type === "mouseMoved" &&
        params.buttons === 1
      ) {
        handler?.(1, { data: { items: [], dragOperationsMask: 1 } });
      }
      return Promise.resolve({});
    });
    vi.useFakeTimers();
    const pending = inputDrag({ tabId: 1, from: [10, 10], to: [110, 10], modifiers: [] });
    await vi.advanceTimersByTimeAsync(10 * 16);
    expect(await pending).toEqual({ mode: "dnd" });
    const drags = calls().filter(([m]) => m === "Input.dispatchDragEvent");
    expect(drags.map(([, p]) => p.type)).toEqual(["dragEnter", "dragOver", "drop"]);
    expect(drags[2]?.[1]).toMatchObject({
      x: 110,
      y: 10,
      data: { items: [], dragOperationsMask: 1 },
    });
    const tail = calls()
      .slice(-2)
      .map(([m, p]) => (m === "Input.dispatchMouseEvent" ? p.type : m));
    expect(tail).toEqual(["mouseReleased", "Input.setInterceptDrags"]);
  });

  it("turns interception off when a step fails", async () => {
    vi.mocked(send).mockImplementation((_tabId, method, params) =>
      method === "Input.dispatchMouseEvent" && params?.type === "mousePressed"
        ? Promise.reject(new Error("boom"))
        : Promise.resolve({}),
    );
    await expect(inputDrag({ tabId: 1, from: [1, 1], to: [2, 2], modifiers: [] })).rejects.toThrow(
      "boom",
    );
    expect(calls().at(-1)).toEqual(["Input.setInterceptDrags", { enabled: false }]);
    expect(cleanups()).toEqual(["Input.setInterceptDrags"]);
  });
});

describe("input.scroll (TSD-06 section 4.1)", () => {
  it("wheels at the viewport center by 100 px per tick and reads the position after 150 ms", async () => {
    vi.useFakeTimers();
    let reads = 0;
    vi.mocked(sendToContent).mockImplementation(() =>
      Promise.resolve({ ...VIEWPORT, scrollY: reads++ === 0 ? 0 : 300 }),
    );
    const pending = inputScroll({ tabId: 1, direction: "down", amount: 3 });
    await vi.advanceTimersByTimeAsync(149);
    expect(reads).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ x: 640, y: 400, scrollX: 0, scrollY: 300 });
    expect(calls()[0]?.[1]).toEqual({ type: "mouseWheel", x: 640, y: 400, deltaX: 0, deltaY: 300 });
  });

  it("left gives a negative deltaX at the coordinate", async () => {
    vi.useFakeTimers();
    const pending = inputScroll({ tabId: 1, coordinate: [100, 200], direction: "left", amount: 1 });
    await vi.advanceTimersByTimeAsync(150);
    await pending;
    expect(calls()[0]?.[1]).toMatchObject({ x: 100, y: 200, deltaX: -100, deltaY: 0 });
  });
});
