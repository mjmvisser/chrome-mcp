import type { WindowResizeParams, WindowResizeResult } from "@local-browser-mcp/shared";
import { findAgent } from "./agentWindow.js";
import { GateError } from "./permissions.js";
import { getSettings } from "./settings.js";

/** Read the viewport size in the tab. Undefined when the extension cannot run a script there. */
async function readViewport(tabId: number): Promise<{ width: number; height: number } | undefined> {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({ width: window.innerWidth, height: window.innerHeight }),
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
      "TAB_NOT_IN_GROUP",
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
  const viewport = await readViewport(params.tabId);
  return {
    windowId: tab.windowId,
    width,
    height,
    ...(viewport ? { viewportWidth: viewport.width, viewportHeight: viewport.height } : {}),
  };
}
