import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  badgeFor,
  resetBadgeForTests,
  setPromptHost,
  updateBadge,
  type BadgeInfo,
} from "../src/badge.js";

// AP-15 and TSD-04 section 3: the badge states.
const CONNECTED: BadgeInfo = { state: "connected", sessionLabel: "S", port: 18765, hasToken: true };

let setBadgeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetBadgeForTests();
  setBadgeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal("chrome", {
    action: {
      setBadgeText,
      setBadgeBackgroundColor: vi.fn(() => Promise.resolve()),
      setTitle: vi.fn(() => Promise.resolve()),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("badgeFor", () => {
  it("connected with an open approval prompt: WAIT, amber, with the host", () => {
    expect(badgeFor(CONNECTED, "blocked.test")).toEqual({
      text: "WAIT",
      color: "#9a6700",
      title: "Approval needed in Chrome: blocked.test",
    });
  });

  it("connected with no prompt: ON", () => {
    expect(badgeFor(CONNECTED)).toEqual({
      text: "ON",
      color: "#1a7f37",
      title: "Connected to S on port 18765",
    });
  });

  it("not connected: OFF, also with an open prompt", () => {
    expect(badgeFor({ ...CONNECTED, state: "connecting" }, "blocked.test").text).toBe("OFF");
  });
});

describe("setPromptHost", () => {
  it("shows the badge again with the last connection state", async () => {
    await setPromptHost("blocked.test");
    // No connection state yet: nothing to show.
    expect(setBadgeText).not.toHaveBeenCalled();
    await updateBadge(CONNECTED);
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: "WAIT" });
    await setPromptHost(undefined);
    expect(setBadgeText).toHaveBeenLastCalledWith({ text: "ON" });
    await setPromptHost(undefined);
    expect(setBadgeText).toHaveBeenCalledTimes(2);
  });
});
