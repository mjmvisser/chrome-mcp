import type { Page } from "@playwright/test";
import { expect, openMcpTab, test, type Harness, type ToolResult } from "./harness.js";

/** The Playwright page of a fixture that an MCP tab shows. */
function pageOf(harness: Harness, path: string): Page {
  const page = harness.context.pages().find((p) => p.url() === harness.fixtureUrl(path));
  expect(page, `no page for ${path}`).toBeDefined();
  return page as Page;
}

interface Image {
  data: string;
  mimeType: string;
  /** The text item: `imageId=... size=WxH ...`. */
  meta: string;
}

function imageOf(result: ToolResult): Image {
  expect(result.isError, result.text).toBe(false);
  const [image, meta] = result.content as [
    { type: string; data: string; mimeType: string },
    { text: string },
  ];
  expect(image.type).toBe("image");
  return { data: image.data, mimeType: image.mimeType, meta: meta.text };
}

/** Width and height from the IHDR chunk of a PNG. */
function pngSize(base64: string): [number, number] {
  const bytes = Buffer.from(base64, "base64");
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

async function innerSize(page: Page): Promise<[number, number]> {
  return (await page.evaluate("[innerWidth, innerHeight]")) as [number, number];
}

/** Resize the window of the tab so that the viewport is `width` × `height` CSS px. */
async function setViewport(
  harness: Harness,
  tabId: number,
  page: Page,
  width: number,
  height: number,
): Promise<void> {
  // The window frame: the window size from Chrome minus the viewport. In headless Chromium,
  // outerHeight - innerHeight does not give it.
  const win = await harness.worker.evaluate(async (id) => {
    const w = await chrome.windows.get((await chrome.tabs.get(id)).windowId);
    return [w.width ?? 0, w.height ?? 0];
  }, tabId);
  const [iw, ih] = await innerSize(page);
  const w = (win[0] ?? 0) - iw;
  const h = (win[1] ?? 0) - ih;
  const resized = await harness.callTool("resize_window", {
    tabId,
    width: width + w,
    height: height + h,
  });
  expect(resized.isError, resized.text).toBe(false);
  await expect.poll(() => innerSize(page)).toEqual([width, height]);
}

/**
 * Headless Chromium has an 800 x 600 screen, and Chrome keeps a window at least 50% on the
 * screen. A large screen lets `resize_window` set the viewports of IN-6 and IN-7. With the
 * debugger infobar, the tab height from `chrome.tabs.get` and `innerHeight` sometimes differ by
 * 1 px, and the exact sizes of these tests fail. So these tests turn the infobar off (B-097).
 */
const LARGE_SCREEN = ["--screen-info={3840x2160}", "--silent-debugger-extension-api"];

test.describe("large screen", () => {
  test.use({ harnessOptions: { browserArgs: LARGE_SCREEN } });

  test("IN-6: at a 1920 x 1080 viewport the screenshot has the scaleFor size, and a click at a screenshot point hits", async ({
    harness,
  }) => {
    const tabId = await openMcpTab(harness, "input.html");
    const page = pageOf(harness, "input.html");
    await setViewport(harness, tabId, page, 1920, 1080);

    // The scaleFor output for 1920 x 1080 in the standard tier (TSD-06 section 1.1, IN-5).
    const s = 1.319;
    const width = 1456;
    const height = 819;
    const shot = imageOf(await harness.callTool("computer", { tabId, action: "screenshot" }));
    expect(shot.meta).toMatch(new RegExp(`^imageId=img_\\d+ size=${width}x${height} scale=${s}$`));
    expect(shot.mimeType).toBe("image/jpeg");

    const png = imageOf(
      await harness.callTool("computer", { tabId, action: "screenshot", format: "png" }),
    );
    expect(png.mimeType).toBe("image/png");
    expect(pngSize(png.data)).toEqual([width, height]);

    const center = (await page.evaluate(`(() => {
    const r = document.getElementById("counter").getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as number[];
    const coordinate = center.map((v) => Math.round(v / s));
    const clicked = await harness.callTool("computer", { tabId, action: "left_click", coordinate });
    expect(clicked.text).toMatch(/hit button "Count"/);
    await expect(page.locator("#count")).toHaveText("1");
  });

  test("IN-23: a point read from a screenshot with scale 0.5, divided by 0.5, gives a click that hits (D-161, D-163)", async ({
    harness,
  }) => {
    const tabId = await openMcpTab(harness, "input.html");
    const page = pageOf(harness, "input.html");
    await setViewport(harness, tabId, page, 1920, 1080);

    // The full-size screenshot is 1456 x 819 at s = 1.319 (IN-6). The smaller image is
    // round(1456 × 0.5) x round(819 × 0.5) (TSD-06 section 5.1, step 10).
    const s = 1.319;
    const shot = imageOf(
      await harness.callTool("computer", {
        tabId,
        action: "screenshot",
        format: "png",
        scale: 0.5,
      }),
    );
    expect(shot.meta).toMatch(
      new RegExp(
        `^imageId=img_\\d+ size=728x410 full=1456x819 imageScale=0.5 scale=${s}\n` +
          "Divide a position in this image by 0.5 to get screenshot px.$",
      ),
    );
    expect(pngSize(shot.data)).toEqual([728, 410]);

    // The center of the button in the smaller image, then divided by 0.5.
    const center = (await page.evaluate(`(() => {
    const r = document.getElementById("counter").getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  })()`)) as number[];
    const inSmall = center.map((v) => Math.round((v / s) * 0.5));
    const coordinate = inSmall.map((v) => v / 0.5);
    const clicked = await harness.callTool("computer", { tabId, action: "left_click", coordinate });
    expect(clicked.text).toMatch(/hit button "Count"/);
    await expect(page.locator("#count")).toHaveText("1");

    // 100 x 50 screenshot px is 132 x 66 device px at s = 1.319 and device ratio 1.
    const zoomed = imageOf(
      await harness.callTool("computer", {
        tabId,
        action: "zoom",
        region: [100, 50, 200, 100],
        format: "png",
        scale: 0.5,
      }),
    );
    expect(zoomed.meta).toMatch(/^imageId=img_\d+ size=66x33 full=132x66 imageScale=0.5$/);
    expect(pngSize(zoomed.data)).toEqual([66, 33]);
  });
});

test.describe("device scale factor 2", () => {
  test.use({ harnessOptions: { browserArgs: ["--force-device-scale-factor=2", ...LARGE_SCREEN] } });

  test("IN-7: the screenshot has the CSS size; zoom on 100 x 50 gives 200 x 100", async ({
    harness,
  }) => {
    const tabId = await openMcpTab(harness, "input.html");
    const page = pageOf(harness, "input.html");
    expect(await page.evaluate("devicePixelRatio")).toBe(2);
    await setViewport(harness, tabId, page, 1280, 800);

    const shot = imageOf(
      await harness.callTool("computer", { tabId, action: "screenshot", format: "png" }),
    );
    expect(shot.meta).toMatch(/^imageId=img_\d+ size=1280x800 scale=1$/);
    expect(pngSize(shot.data)).toEqual([1280, 800]);

    const zoomed = imageOf(
      await harness.callTool("computer", {
        tabId,
        action: "zoom",
        region: [100, 50, 200, 100],
        format: "png",
      }),
    );
    expect(zoomed.meta).toMatch(/^imageId=img_\d+ size=200x100$/);
    expect(pngSize(zoomed.data)).toEqual([200, 100]);
  });

  test("IN-21: when captureVisibleTab fails or hangs, the CDP capture gives the same sizes (D-093)", async ({
    harness,
  }) => {
    const tabId = await openMcpTab(harness, "input.html");
    const page = pageOf(harness, "input.html");
    await setViewport(harness, tabId, page, 1280, 800);

    // As on another macOS Space: `captureVisibleTab` fails at once.
    await harness.worker.evaluate(() => {
      chrome.tabs.captureVisibleTab = () => Promise.reject(new Error("image readback failed"));
    });
    const shot = imageOf(
      await harness.callTool("computer", { tabId, action: "screenshot", format: "png" }),
    );
    expect(shot.meta).toMatch(/^imageId=img_\d+ size=1280x800 scale=1$/);
    expect(pngSize(shot.data)).toEqual([1280, 800]);
    const zoomed = imageOf(
      await harness.callTool("computer", {
        tabId,
        action: "zoom",
        region: [100, 50, 200, 100],
        format: "png",
      }),
    );
    expect(pngSize(zoomed.data)).toEqual([200, 100]);
    const jpeg = imageOf(await harness.callTool("computer", { tabId, action: "screenshot" }));
    expect(jpeg.mimeType).toBe("image/jpeg");
    expect(jpeg.meta).toMatch(/ size=1280x800 /);

    // As on a covered window after the infobar appears: `captureVisibleTab` never answers.
    await harness.worker.evaluate(() => {
      chrome.tabs.captureVisibleTab = () => new Promise(() => undefined);
    });
    const start = Date.now();
    const shots = await Promise.all(
      [0, 1].map(() =>
        harness.callTool("computer", { tabId, action: "screenshot", format: "png" }),
      ),
    );
    for (const result of shots) expect(pngSize(imageOf(result).data)).toEqual([1280, 800]);
    // Each capture waits 2000 ms for `captureVisibleTab`, one after the other in the queue.
    expect(Date.now() - start).toBeGreaterThanOrEqual(4000);
  });
});

test("B-056: zoom with a reversed or outside region is INVALID_ARGUMENT (D-080)", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "input.html");
  const reversed = await harness.callTool("computer", {
    tabId,
    action: "zoom",
    region: [200, 50, 100, 100],
  });
  expect(reversed.isError).toBe(true);
  expect(reversed.text).toMatch(/^INVALID_ARGUMENT: .*needs x0 < x1 and y0 < y1/);
  const outside = await harness.callTool("computer", {
    tabId,
    action: "zoom",
    region: [0, 0, 100000, 10],
  });
  expect(outside.isError).toBe(true);
  expect(outside.text).toMatch(/^INVALID_ARGUMENT: .*outside the viewport/);
});

test("IN-13: five screenshots in a row do not hit the Chrome rate limit", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  const results = await Promise.all(
    Array.from({ length: 5 }, () => harness.callTool("computer", { tabId, action: "screenshot" })),
  );
  for (const result of results) imageOf(result);
  for (let i = 0; i < 5; i++) {
    imageOf(await harness.callTool("computer", { tabId, action: "screenshot" }));
  }
});

test("a screenshot activates an inactive MCP tab in the agent window", async ({ harness }) => {
  const first = await openMcpTab(harness, "input.html");
  await openMcpTab(harness, "page2.html");
  imageOf(await harness.callTool("computer", { tabId: first, action: "screenshot" }));
  const active = await harness.worker.evaluate(
    async (id) => (await chrome.tabs.get(id)).active,
    first,
  );
  expect(active).toBe(true);
});

test("IN-19: a minimized agent window gives WINDOW_MINIMIZED", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  await harness.worker.evaluate(async (id) => {
    const tab = await chrome.tabs.get(id);
    await chrome.windows.update(tab.windowId, { state: "minimized" });
  }, tabId);
  await expect
    .poll(() =>
      harness.worker.evaluate(
        async (id) => (await chrome.windows.get((await chrome.tabs.get(id)).windowId)).state,
        tabId,
      ),
    )
    .toBe("minimized");
  const result = await harness.callTool("computer", { tabId, action: "screenshot" });
  expect(result.isError).toBe(true);
  expect(result.text).toMatch(/^WINDOW_MINIMIZED: /);
});

test("IN-20: tab size divided by the zoom equals innerWidth x innerHeight at 100% and 125%", async ({
  harness,
}) => {
  const tabId = await openMcpTab(harness, "input.html");
  const page = pageOf(harness, "input.html");
  const fromTab = (): Promise<[number, number]> =>
    harness.worker.evaluate(async (id) => {
      const tab = await chrome.tabs.get(id);
      const zoom = await chrome.tabs.getZoom(id);
      return [(tab.width ?? 0) / zoom, (tab.height ?? 0) / zoom] as [number, number];
    }, tabId);

  for (const zoom of [1, 1.25]) {
    await harness.worker.evaluate(([id, z]) => chrome.tabs.setZoom(id, z), [tabId, zoom] as const);
    await expect.poll(() => page.evaluate("devicePixelRatio")).toBe(zoom);
    const [w, h] = await fromTab();
    const [iw, ih] = await innerSize(page);
    expect(Math.abs(w - iw), `zoom ${zoom}: ${w} vs ${iw}`).toBeLessThanOrEqual(1);
    expect(Math.abs(h - ih), `zoom ${zoom}: ${h} vs ${ih}`).toBeLessThanOrEqual(1);
  }
});

test("D-095: screenshot and zoom do not attach the debugger", async ({ harness }) => {
  const created = await harness.callTool("tabs_create_mcp", {
    url: harness.fixtureUrl("input.html"),
  });
  const tabId = Number(/^Created tabId (\d+) /.exec(created.text)?.[1]);
  expect(tabId, created.text).toBeGreaterThan(0);
  await expect
    .poll(() => harness.context.pages().some((p) => p.url() === harness.fixtureUrl("input.html")))
    .toBe(true);
  // Wait for the first paint of the new tab.
  await pageOf(harness, "input.html").evaluate(
    "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
  );
  imageOf(await harness.callTool("computer", { tabId, action: "screenshot" }));
  imageOf(await harness.callTool("computer", { tabId, action: "zoom", region: [0, 0, 100, 50] }));
  const attached = await harness.worker.evaluate(
    async () => (await chrome.storage.session.get("attachedTabIds"))["attachedTabIds"] ?? [],
  );
  expect(attached).toEqual([]);
});
