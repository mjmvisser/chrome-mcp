import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CAPTURE_INTERVAL_MS,
  CAPTURE_TIME_LIMIT_MS,
  captureScreenshot,
  captureZoom,
  dataUrlToBlob,
  enqueueCapture,
  resetCaptureQueueForTests,
} from "../src/capture.js";
import { attachIfPossible, send } from "../src/debugger.js";

vi.mock("../src/debugger.js", () => ({
  attachIfPossible: vi.fn(() => Promise.resolve(true)),
  send: vi.fn(() => Promise.resolve({ data: "QUJD" })),
}));

beforeEach(() => {
  resetCaptureQueueForTests();
  vi.mocked(attachIfPossible).mockReset().mockResolvedValue(true);
  vi.mocked(send).mockReset().mockResolvedValue({ data: "QUJD" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("capture throttle (TSD-06 section 5.3)", () => {
  it("keeps 550 ms between captures, in FIFO order", async () => {
    vi.useFakeTimers({ now: 10_000 });
    const at: [string, number][] = [];
    const capture = (name: string): Promise<void> =>
      enqueueCapture(async (throttle) => {
        await throttle();
        at.push([name, Date.now()]);
      });
    const all = Promise.all([capture("a"), capture("b"), capture("c")]);
    await vi.advanceTimersByTimeAsync(2 * CAPTURE_INTERVAL_MS);
    await all;
    expect(at).toEqual([
      ["a", 10_000],
      ["b", 10_550],
      ["c", 11_100],
    ]);
  });

  it("does not wait when the last capture was 550 ms or more ago", async () => {
    vi.useFakeTimers({ now: 0 });
    await enqueueCapture((throttle) => throttle());
    await vi.advanceTimersByTimeAsync(600);
    const start = Date.now();
    await enqueueCapture((throttle) => throttle());
    expect(Date.now()).toBe(start);
  });

  it("a failed task does not stop the queue", async () => {
    const failed = enqueueCapture(() => Promise.reject(new Error("x")));
    const next = enqueueCapture(() => Promise.resolve(5));
    await expect(failed).rejects.toThrow("x");
    await expect(next).resolves.toBe(5);
  });
});

describe("dataUrlToBlob", () => {
  it("decodes the base64 bytes and keeps the type", async () => {
    const blob = dataUrlToBlob("data:image/png;base64,QUJD");
    expect(blob.type).toBe("image/png");
    expect(await blob.text()).toBe("ABC");
  });
});

interface Fake {
  tab: { id: number; windowId: number; active: boolean; width: number; height: number };
  windowState: string;
  zoom: number;
  bitmap: { width: number; height: number };
  draws: unknown[][];
  canvasSize: number[][];
}

function stubChrome(fake: Fake): void {
  vi.stubGlobal("chrome", {
    tabs: {
      get: vi.fn(() => Promise.resolve({ ...fake.tab })),
      update: vi.fn(() => {
        fake.tab.active = true;
        return Promise.resolve();
      }),
      getZoom: vi.fn(() => Promise.resolve(fake.zoom)),
      captureVisibleTab: vi.fn(() => Promise.resolve("data:image/jpeg;base64,QUJD")),
    },
    windows: { get: vi.fn(() => Promise.resolve({ state: fake.windowState })) },
    storage: { session: { get: vi.fn(() => Promise.resolve({ imageTier: "standard" })) } },
  });
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(() => Promise.resolve({ ...fake.bitmap, close: () => undefined })),
  );
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(width: number, height: number) {
        fake.canvasSize.push([width, height]);
      }
      getContext(): unknown {
        return { drawImage: (...args: unknown[]) => fake.draws.push(args.slice(1)) };
      }
      convertToBlob(): Promise<Blob> {
        return Promise.resolve(new Blob(["img"]));
      }
    },
  );
}

function makeFake(overrides: Partial<Fake> = {}): Fake {
  return {
    tab: { id: 7, windowId: 3, active: true, width: 1280, height: 800 },
    windowState: "normal",
    zoom: 1,
    bitmap: { width: 2560, height: 1600 },
    draws: [],
    canvasSize: [],
    ...overrides,
  };
}

describe("capture.screenshot (TSD-06 section 5.1)", () => {
  it("activates an inactive tab, then captures its window at the viewport size", async () => {
    const fake = makeFake({ tab: { id: 7, windowId: 3, active: false, width: 1280, height: 800 } });
    stubChrome(fake);
    const result = await captureScreenshot({
      tabId: 7,
      format: "jpeg",
      quality: 80,
      tier: "standard",
    });
    expect(chrome.tabs.update).toHaveBeenCalledWith(7, { active: true });
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(3, { format: "jpeg", quality: 80 });
    expect(result).toMatchObject({ width: 1280, height: 800, scale: 1, mimeType: "image/jpeg" });
    expect(result.base64).toBe(btoa("img"));
  });

  it("divides the tab size by the page zoom and scales to the tier", async () => {
    const fake = makeFake({ tab: { id: 7, windowId: 3, active: true, width: 2400, height: 1350 } });
    fake.zoom = 1.25;
    stubChrome(fake);
    const result = await captureScreenshot({
      tabId: 7,
      format: "png",
      quality: 80,
      tier: "standard",
    });
    // 2400 x 1350 at zoom 1.25 is 1920 x 1080 CSS px: s = 1.319 (TSD-06 section 1.1).
    expect(result).toMatchObject({ width: 1456, height: 819, scale: 1.319 });
    expect(chrome.tabs.update).not.toHaveBeenCalled();
  });

  it("uses maxEdge instead of the tier", async () => {
    stubChrome(makeFake({ tab: { id: 7, windowId: 3, active: true, width: 1920, height: 1080 } }));
    const result = await captureScreenshot({
      tabId: 7,
      format: "jpeg",
      quality: 60,
      maxEdge: 1280,
    });
    expect(result).toMatchObject({ width: 1280, height: 720, scale: 1.5 });
  });

  it("IN-23: imageScale 0.5 adds the smaller image; the fields keep the full-size image (D-161)", async () => {
    const fake = makeFake();
    stubChrome(fake);
    const result = await captureScreenshot({
      tabId: 7,
      format: "jpeg",
      quality: 80,
      tier: "standard",
      imageScale: 0.5,
    });
    expect(result).toMatchObject({ width: 1280, height: 800, scale: 1, mimeType: "image/jpeg" });
    expect(result.scaled).toEqual({
      base64: btoa("img"),
      mimeType: "image/jpeg",
      width: 640,
      height: 400,
    });
    // Both images are drawn from the device px bitmap.
    expect(fake.canvasSize).toEqual([
      [1280, 800],
      [640, 400],
    ]);
    expect(fake.draws[1]).toEqual([0, 0, 2560, 1600, 0, 0, 640, 400]);
  });

  it("IN-23: without imageScale or at 1 there is no smaller image", async () => {
    const fake = makeFake();
    stubChrome(fake);
    const shot = { tabId: 7, format: "jpeg", quality: 80, tier: "standard" } as const;
    expect((await captureScreenshot(shot)).scaled).toBeUndefined();
    expect((await captureScreenshot({ ...shot, imageScale: 1 })).scaled).toBeUndefined();
    expect(fake.canvasSize).toHaveLength(2);
  });

  it("a minimized window gives WINDOW_MINIMIZED and no capture", async () => {
    stubChrome(makeFake({ windowState: "minimized" }));
    await expect(
      captureScreenshot({ tabId: 7, format: "jpeg", quality: 80, tier: "standard" }),
    ).rejects.toMatchObject({ code: "WINDOW_MINIMIZED" });
    expect(chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  });
});

describe("capture.zoom (TSD-06 section 5.2)", () => {
  it("crops region x s x r in device px and keeps the device resolution", async () => {
    const fake = makeFake();
    stubChrome(fake);
    const result = await captureZoom({
      tabId: 7,
      region: [100, 50, 200, 100],
      format: "jpeg",
      quality: 80,
    });
    expect(fake.draws[0]).toEqual([200, 100, 200, 100, 0, 0, 200, 100]);
    expect(result).toMatchObject({ width: 200, height: 100 });
  });

  it("IN-23: imageScale 0.5 on a 200 x 100 zoom adds a 100 x 50 image of the same crop", async () => {
    const fake = makeFake();
    stubChrome(fake);
    const result = await captureZoom({
      tabId: 7,
      region: [100, 50, 200, 100],
      format: "png",
      quality: 80,
      imageScale: 0.5,
    });
    expect(result).toMatchObject({ width: 200, height: 100 });
    expect(result.scaled).toMatchObject({ width: 100, height: 50, mimeType: "image/png" });
    expect(fake.draws[1]).toEqual([200, 100, 200, 100, 0, 0, 100, 50]);
  });

  it("scales a large crop down to the tier limits", async () => {
    const fake = makeFake();
    stubChrome(fake);
    const result = await captureZoom({
      tabId: 7,
      region: [0, 0, 1280, 800],
      format: "jpeg",
      quality: 80,
    });
    // 2560 x 1600 device px does not fit the standard tier.
    expect(result.width).toBeLessThan(2560);
    expect(Math.max(result.width, result.height)).toBeLessThanOrEqual(1568);
  });

  it("D-080: a region outside the viewport is INVALID_ARGUMENT", async () => {
    stubChrome(makeFake());
    await expect(
      captureZoom({ tabId: 7, region: [0, 0, 1281, 10], format: "jpeg", quality: 80 }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });
});

describe("D-093: time limit and CDP fallback", () => {
  const shot = { tabId: 7, format: "jpeg", quality: 80, tier: "standard" } as const;

  it("captureVisibleTab fails: captures with CDP Page.captureScreenshot and the same scaling", async () => {
    const fake = makeFake();
    stubChrome(fake);
    vi.mocked(chrome.tabs.captureVisibleTab).mockRejectedValue(new Error("image readback failed"));
    const result = await captureScreenshot(shot);
    expect(attachIfPossible).toHaveBeenCalledWith(7);
    expect(send).toHaveBeenCalledWith(7, "Page.captureScreenshot", { format: "jpeg", quality: 80 });
    expect(vi.mocked(createImageBitmap).mock.calls[0]?.[0]).toMatchObject({ type: "image/jpeg" });
    expect(fake.draws[0]).toEqual([0, 0, 2560, 1600, 0, 0, 1280, 800]);
    expect(result).toMatchObject({ width: 1280, height: 800, scale: 1, mimeType: "image/jpeg" });
  });

  it("png: the CDP capture gets no quality", async () => {
    stubChrome(makeFake());
    vi.mocked(chrome.tabs.captureVisibleTab).mockRejectedValue(new Error("image readback failed"));
    await captureScreenshot({ ...shot, format: "png" });
    expect(send).toHaveBeenCalledWith(7, "Page.captureScreenshot", { format: "png" });
    expect(vi.mocked(createImageBitmap).mock.calls[0]?.[0]).toMatchObject({ type: "image/png" });
  });

  it("zoom crops the CDP image as it crops the captureVisibleTab image", async () => {
    const fake = makeFake();
    stubChrome(fake);
    vi.mocked(chrome.tabs.captureVisibleTab).mockRejectedValue(new Error("image readback failed"));
    const result = await captureZoom({
      tabId: 7,
      region: [100, 50, 200, 100],
      format: "jpeg",
      quality: 80,
    });
    expect(fake.draws[0]).toEqual([200, 100, 200, 100, 0, 0, 200, 100]);
    expect(result).toMatchObject({ width: 200, height: 100 });
  });

  it("a hung captureVisibleTab ends after 2000 ms, releases the queue, and its late result is dropped", async () => {
    vi.useFakeTimers({ now: 0 });
    stubChrome(makeFake());
    let lateResult: (url: string) => void = () => undefined;
    vi.mocked(chrome.tabs.captureVisibleTab).mockImplementationOnce(
      () => new Promise<string>((resolve) => (lateResult = resolve)),
    );
    let done = false;
    const first = captureScreenshot(shot).finally(() => (done = true));
    const second = captureScreenshot(shot);
    await vi.advanceTimersByTimeAsync(CAPTURE_TIME_LIMIT_MS - 1);
    expect(done).toBe(false);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(first).resolves.toMatchObject({ width: 1280, height: 800 });
    expect(send).toHaveBeenCalledTimes(1);
    // The second capture runs in the queue after the first, with captureVisibleTab.
    await vi.advanceTimersByTimeAsync(CAPTURE_INTERVAL_MS);
    await expect(second).resolves.toMatchObject({ width: 1280, height: 800 });
    expect(chrome.tabs.captureVisibleTab).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(1);
    lateResult("data:image/jpeg;base64,QUJD");
    await vi.advanceTimersByTimeAsync(0);
    expect(createImageBitmap).toHaveBeenCalledTimes(2);
  });

  it("D-095: no debugger session (declined tab or attach failure) gives the captureVisibleTab error", async () => {
    stubChrome(makeFake());
    vi.mocked(chrome.tabs.captureVisibleTab).mockRejectedValue(new Error("image readback failed"));
    vi.mocked(attachIfPossible).mockResolvedValue(false);
    await expect(captureScreenshot(shot)).rejects.toThrow(/^image readback failed$/);
    expect(send).not.toHaveBeenCalled();
  });

  it("a hung CDP capture also ends after 2000 ms, with the code of the first error", async () => {
    vi.useFakeTimers({ now: 0 });
    stubChrome(makeFake());
    vi.mocked(chrome.tabs.captureVisibleTab).mockImplementation(() => new Promise(() => undefined));
    vi.mocked(send).mockImplementation(() => new Promise(() => undefined));
    const result = captureScreenshot(shot);
    const failed = expect(result).rejects.toMatchObject({
      code: "TIMEOUT",
      message:
        "captureVisibleTab did not answer within 2000 ms. The CDP capture failed too: Page.captureScreenshot did not answer within 2000 ms.",
    });
    await vi.advanceTimersByTimeAsync(2 * CAPTURE_TIME_LIMIT_MS);
    await failed;
    // The queue is free again.
    vi.mocked(chrome.tabs.captureVisibleTab).mockImplementation(() =>
      Promise.resolve("data:image/jpeg;base64,QUJD"),
    );
    const next = captureScreenshot(shot);
    await vi.advanceTimersByTimeAsync(CAPTURE_INTERVAL_MS);
    await expect(next).resolves.toMatchObject({ width: 1280 });
  });

  it("a failed CDP capture keeps the message of both errors", async () => {
    stubChrome(makeFake());
    vi.mocked(chrome.tabs.captureVisibleTab).mockRejectedValue(new Error("image readback failed"));
    vi.mocked(send).mockRejectedValue(new Error("Detached while handling command."));
    await expect(captureScreenshot(shot)).rejects.toThrow(
      "image readback failed The CDP capture failed too: Detached while handling command.",
    );
  });
});
