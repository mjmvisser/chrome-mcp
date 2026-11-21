import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { windowResize } from "../src/window.js";

const AGENT_WINDOW = 9;
const GROUP = 50;

let local: Record<string, unknown>;
let session: Record<string, unknown>;
let windowState: string;
let scriptResult: unknown;
let scriptFails: boolean;
let calls: string[];
let chromeMock: ReturnType<typeof makeChrome>;

function makeChrome() {
  return {
    storage: {
      local: {
        get: vi.fn((key: string) => Promise.resolve(key in local ? { [key]: local[key] } : {})),
      },
      session: {
        get: vi.fn((keys: string | string[]) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Promise.resolve(
            Object.fromEntries(list.filter((k) => k in session).map((k) => [k, session[k]])),
          );
        }),
      },
    },
    tabs: {
      get: vi.fn((id: number) =>
        Promise.resolve({ id, windowId: id === 1 ? AGENT_WINDOW : 3, groupId: GROUP }),
      ),
    },
    windows: {
      get: vi.fn(() => Promise.resolve({ id: AGENT_WINDOW, state: windowState })),
      update: vi.fn((id: number, info: { state?: string; width?: number; height?: number }) => {
        calls.push(JSON.stringify(info));
        return Promise.resolve({ id, width: info.width ?? 1, height: info.height ?? 1 });
      }),
    },
    tabGroups: { get: vi.fn(() => Promise.resolve({ id: GROUP, windowId: AGENT_WINDOW })) },
    scripting: {
      executeScript: vi.fn(() =>
        scriptFails
          ? Promise.reject(new Error("No access"))
          : Promise.resolve([{ result: scriptResult }]),
      ),
    },
  };
}

beforeEach(() => {
  local = {};
  session = { agentWindowId: AGENT_WINDOW, groupId: GROUP };
  windowState = "normal";
  scriptResult = { width: 800, height: 513 };
  scriptFails = false;
  calls = [];
  chromeMock = makeChrome();
  vi.stubGlobal("chrome", chromeMock);
  // `findAgent` needs `windows.get` to succeed for the stored id.
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("window.resize", () => {
  it("resizes the agent window and reports the window and viewport sizes", async () => {
    const result = await windowResize({ tabId: 1, width: 800, height: 600 });
    expect(result).toEqual({
      windowId: AGENT_WINDOW,
      width: 800,
      height: 600,
      viewportWidth: 800,
      viewportHeight: 513,
    });
    expect(calls).toEqual([JSON.stringify({ width: 800, height: 600 })]);
  });

  it.each(["maximized", "minimized", "fullscreen"])(
    "sets the state to normal first when the window is %s",
    async (state) => {
      windowState = state;
      await windowResize({ tabId: 1, width: 800, height: 600 });
      expect(calls).toEqual([
        JSON.stringify({ state: "normal" }),
        JSON.stringify({ width: 800, height: 600 }),
      ]);
    },
  );

  it("omits the viewport when the script cannot run", async () => {
    scriptFails = true;
    const result = await windowResize({ tabId: 1, width: 800, height: 600 });
    expect(result).toEqual({ windowId: AGENT_WINDOW, width: 800, height: 600 });
  });

  it("refuses a tab in another window without allowAnyTab, and changes nothing", async () => {
    await expect(windowResize({ tabId: 2, width: 800, height: 600 })).rejects.toMatchObject({
      code: "TAB_NOT_IN_GROUP",
    });
    expect(chromeMock.windows.update).not.toHaveBeenCalled();
  });

  it("allowAnyTab resizes the tab's own window", async () => {
    local.settings = { allowAnyTab: true };
    const result = await windowResize({ tabId: 2, width: 800, height: 600 });
    expect(result.windowId).toBe(3);
    expect(chromeMock.windows.update).toHaveBeenCalledWith(3, { width: 800, height: 600 });
  });
});
