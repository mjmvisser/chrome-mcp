import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  getSettings,
  handleStorageChanged,
  updateSettings,
  type SettingsChange,
} from "../src/settings.js";

let local: Record<string, unknown>;

beforeEach(() => {
  local = {};
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: vi.fn((key: string) => Promise.resolve(key in local ? { [key]: local[key] } : {})),
        set: vi.fn((items: Record<string, unknown>) => {
          Object.assign(local, items);
          return Promise.resolve();
        }),
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("stored allowAnyTab key from an earlier build (D-143)", () => {
  it("getSettings drops the key and keeps the other stored values", async () => {
    local.settings = { allowAnyTab: true, port: 9999, allowlistMode: "all", extra: 1 };
    const settings = await getSettings();
    expect(settings).not.toHaveProperty("allowAnyTab");
    expect(settings).toEqual({
      ...DEFAULT_SETTINGS,
      port: 9999,
      allowlistMode: "all",
      extra: 1,
    });
  });

  it("updateSettings writes settings without the key", async () => {
    local.settings = { allowAnyTab: true, token: "t" };
    await updateSettings({ port: 9999 });
    expect(local.settings).not.toHaveProperty("allowAnyTab");
    expect(local.settings).toMatchObject({ port: 9999, token: "t" });
  });

  it("handleStorageChanged gives values without the key", () => {
    const listener = vi.fn<(change: SettingsChange) => void>();
    handleStorageChanged(
      {
        settings: { oldValue: { allowAnyTab: true }, newValue: { allowAnyTab: true, port: 9999 } },
      },
      "local",
      listener,
    );
    expect(listener).toHaveBeenCalledTimes(1);
    const { oldValue, newValue } = listener.mock.calls[0]![0];
    expect(oldValue).not.toHaveProperty("allowAnyTab");
    expect(newValue).not.toHaveProperty("allowAnyTab");
    expect(newValue.port).toBe(9999);
  });
});

describe("focusOnApproval (D-154)", () => {
  it("is on by default, also for settings that an earlier build stored without the key", async () => {
    expect(DEFAULT_SETTINGS.focusOnApproval).toBe(true);
    expect((await getSettings()).focusOnApproval).toBe(true);
    local.settings = { port: 9999 };
    expect((await getSettings()).focusOnApproval).toBe(true);
  });

  it("keeps a stored false", async () => {
    await updateSettings({ focusOnApproval: false });
    expect((await getSettings()).focusOnApproval).toBe(false);
  });
});
