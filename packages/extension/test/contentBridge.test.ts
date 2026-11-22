import { JSONRPC_ERRORS } from "@local-chrome-mcp/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureContent, sendToContent, sendToCurrentContent } from "../src/contentBridge.js";

const NO_RECEIVER = "Could not establish connection. Receiving end does not exist.";

let executeScript: ReturnType<typeof vi.fn>;
let sendMessage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  executeScript = vi.fn(() => Promise.resolve([]));
  sendMessage = vi.fn();
  vi.stubGlobal("chrome", { scripting: { executeScript }, tabs: { sendMessage } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const injection = { target: { tabId: 7, frameIds: [0] }, files: ["content.js"] };

describe("ensureContent", () => {
  it("injects content.js into the top frame only", async () => {
    await ensureContent(7);
    expect(executeScript).toHaveBeenCalledWith(injection);
  });
});

describe("sendToContent", () => {
  it("sends the op to frame 0 and returns the result", async () => {
    sendMessage.mockResolvedValue({ ok: true, result: { n: 1 } });
    await expect(sendToContent(7, "page.read", { depth: 2 })).resolves.toEqual({ n: 1 });
    expect(sendMessage).toHaveBeenCalledWith(
      7,
      { op: "page.read", params: { depth: 2 } },
      { frameId: 0 },
    );
    expect(executeScript).not.toHaveBeenCalled();
  });

  it("injects and retries once when no content script listens", async () => {
    sendMessage
      .mockRejectedValueOnce(new Error(NO_RECEIVER))
      .mockResolvedValueOnce({ ok: true, result: "done" });
    await expect(sendToContent(7, "page.text")).resolves.toBe("done");
    expect(executeScript).toHaveBeenCalledTimes(1);
    expect(executeScript).toHaveBeenCalledWith(injection);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("does not retry a second time", async () => {
    sendMessage.mockRejectedValue(new Error(NO_RECEIVER));
    await expect(sendToContent(7, "page.text")).rejects.toThrow(NO_RECEIVER);
    expect(executeScript).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("does not inject on other send errors", async () => {
    sendMessage.mockRejectedValue(new Error("No tab with id: 7."));
    await expect(sendToContent(7, "page.text")).rejects.toThrow("No tab with id: 7.");
    expect(executeScript).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("maps an error reply to a router error with the same code", async () => {
    sendMessage.mockResolvedValue({ ok: false, code: "REF_NOT_FOUND", message: "ref_3 is gone." });
    await expect(sendToContent(7, "page.formInput")).rejects.toMatchObject({
      name: "RouterError",
      rpcCode: JSONRPC_ERRORS.APPLICATION,
      errorCode: "REF_NOT_FOUND",
      message: "ref_3 is gone.",
    });
  });
});

describe("sendToCurrentContent (B-104)", () => {
  it("returns the result of a content script that listens", async () => {
    sendMessage.mockResolvedValue({ ok: true, result: { ref: "ref_1" } });
    await expect(sendToCurrentContent(7, "geom.hitTest", { x: 1, y: 2 })).resolves.toEqual({
      ref: "ref_1",
    });
  });

  it("does not inject when no content script listens (a new document)", async () => {
    sendMessage.mockRejectedValue(new Error(NO_RECEIVER));
    await expect(sendToCurrentContent(7, "geom.hitTest")).rejects.toThrow(NO_RECEIVER);
    expect(executeScript).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});
