import type { WindowResizeParams, WindowResizeResult } from "@local-browser-mcp/shared";
import { findAgent } from "./agentWindow.js";
import { GateError } from "./permissions.js";
import { getSettings } from "./settings.js";

/** Upper bound for the wait for the renderer to apply the new size. */
const VIEWPORT_WAIT_MS = 1000;

/**
 * Read the viewport size in the tab. Undefined when the extension cannot run a script there.
 * `windows.update` resolves before the renderer applies the size, and macOS animates it. The
 * injected function waits until `outerWidth` and `outerHeight` equal the window size, checked on
 * each `resize` event, then one animation frame. The wait ends after `VIEWPORT_WAIT_MS`.
 */
async function readViewport(
  tabId: number,
  width: number,
  height: number,
): Promise<{ width: number; height: number } | undefined> {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [width, height, VIEWPORT_WAIT_MS],
      func: (wantWidth: number, wantHeight: number, maxWait: number) =>
        new Promise<{ width: number; height: number }>((resolve) => {
          const read = (): { width: number; height: number } => ({
            width: window.innerWidth,
            height: window.innerHeight,
          });
          const applied = (): boolean =>
            window.outerWidth === wantWidth && window.outerHeight === wantHeight;
          let timer = 0;
          const finish = (): void => {
            window.removeEventListener("resize", onResize);
            clearTimeout(timer);
            resolve(read());
          };
          const settle = (): void => void requestAnimationFrame(finish);
          const onResize = (): void => {
            if (applied()) settle();
          };
          window.addEventListener("resize", onResize);
          timer = window.setTimeout(finish, maxWait);
          if (applied()) settle();
        }),
    });
    return injection?.result as { width: number; height: number } | undefined;
  } catch {
    return undefined;
  }
}

/**
 * `window.resize` (TSD-02 section 3.11). The gate has checked the tab. The window must be the
 * agent window, unless "Allow any tab" is on (D-024).
 */
export async function windowResize(params: WindowResizeParams): Promise<WindowResizeResult> {
  const tab = await chrome.tabs.get(params.tabId);
  if (!(await getSettings()).allowAnyTab && (await findAgent())?.windowId !== tab.windowId) {
    throw new GateError(
      "INVALID_ARGUMENT",
      `Tab ${params.tabId} is not in the agent window. resize_window acts only on the agent window.`,
    );
  }
  const current = await chrome.windows.get(tab.windowId);
  // Chrome ignores the size while the state is not normal: set the state first.
  if (current.state !== undefined && current.state !== "normal") {
    await chrome.windows.update(tab.windowId, { state: "normal" });
  }
  const resized = await chrome.windows.update(tab.windowId, {
    width: params.width,
    height: params.height,
  });
  const width = resized.width ?? params.width;
  const height = resized.height ?? params.height;
  const viewport = await readViewport(params.tabId, width, height);
  return {
    windowId: tab.windowId,
    width,
    height,
    ...(viewport ? { viewportWidth: viewport.width, viewportHeight: viewport.height } : {}),
  };
}
