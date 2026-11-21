import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { on, onDetached, send } from "../src/debugger.js";
import {
  assertNoDialog,
  dialogHandle,
  FILE_CHOOSER_NOTE,
  handleDialogClosed,
  handleDialogOpening,
  handleFileChooserOpened,
  initDialogs,
  openDialog,
  resetDialogsForTests,
  watchInterruptions,
} from "../src/dialogs.js";
import type { GateError } from "../src/permissions.js";

vi.mock("../src/debugger.js", () => ({
  on: vi.fn(),
  onDetached: vi.fn(),
  send: vi.fn(() => Promise.resolve({})),
}));

let session: Record<string, unknown>;

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    return (err as GateError).code;
  }
  return "NONE";
}

beforeEach(() => {
  resetDialogsForTests();
  vi.mocked(send).mockReset();
  vi.mocked(send).mockResolvedValue({});
  vi.mocked(on).mockReset();
  vi.mocked(onDetached).mockReset();
  session = {};
  vi.stubGlobal("chrome", {
    storage: {
      session: {
        get: vi.fn((key: string) => Promise.resolve(key in session ? { [key]: session[key] } : {})),
        set: vi.fn((items: Record<string, unknown>) => {
          Object.assign(session, structuredClone(items));
          return Promise.resolve();
        }),
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dialog state", () => {
  it("stores an opening dialog per tab in storage.session and deletes it on close", async () => {
    await handleDialogOpening(4, {
      type: "confirm",
      message: "Sure?",
      defaultPrompt: "",
      url: "http://localhost/a",
    });
    expect(session.dialogs).toEqual({
      4: { type: "confirm", message: "Sure?", defaultPrompt: "", url: "http://localhost/a" },
    });
    expect(await openDialog(4)).toMatchObject({ type: "confirm" });
    expect(await openDialog(5)).toBeUndefined();
    await handleDialogClosed(4);
    expect(session.dialogs).toEqual({});
    expect(await openDialog(4)).toBeUndefined();
  });

  it("step 6: assertNoDialog fails with DIALOG_OPEN while a dialog is open", async () => {
    await expect(assertNoDialog(4)).resolves.toBeUndefined();
    await handleDialogOpening(4, { type: "alert", message: "Hi" });
    expect(await codeOf(assertNoDialog(4))).toBe("DIALOG_OPEN");
    await expect(assertNoDialog(5)).resolves.toBeUndefined();
  });

  it("reads the stored dialogs after a worker restart", async () => {
    session.dialogs = { 4: { type: "alert", message: "Hi", defaultPrompt: "", url: "" } };
    expect(await codeOf(assertNoDialog(4))).toBe("DIALOG_OPEN");
  });

  it("initDialogs subscribes to the three CDP events and to detach", async () => {
    initDialogs();
    const handlers = new Map(
      vi.mocked(on).mock.calls.map(([method, handler]) => [method, handler] as const),
    );
    expect([...handlers.keys()].sort()).toEqual([
      "Page.fileChooserOpened",
      "Page.javascriptDialogClosed",
      "Page.javascriptDialogOpening",
    ]);
    handlers.get("Page.javascriptDialogOpening")?.(4, { type: "alert", message: "Hi" });
    await vi.waitFor(async () => expect(await openDialog(4)).toBeDefined());
    // A detached tab gets no javascriptDialogClosed: its dialog is forgotten.
    const detached = vi.mocked(onDetached).mock.calls[0]?.[0];
    detached?.(4, "canceled_by_user");
    await vi.waitFor(async () => expect(await openDialog(4)).toBeUndefined());
  });
});

describe("interruptions", () => {
  it("a dialog resolves every watch on that tab, with defaultPrompt only for a prompt", async () => {
    const a = watchInterruptions(4);
    const b = watchInterruptions(4);
    const other = watchInterruptions(5);
    await handleDialogOpening(4, { type: "alert", message: "Hi", defaultPrompt: "" });
    expect(a.fired).toBe(true);
    await expect(a.promise).resolves.toEqual({ dialog: { type: "alert", message: "Hi" } });
    await expect(b.promise).resolves.toEqual({ dialog: { type: "alert", message: "Hi" } });
    expect(other.fired).toBe(false);
    const c = watchInterruptions(4);
    await handleDialogOpening(4, { type: "prompt", message: "Name?", defaultPrompt: "x" });
    await expect(c.promise).resolves.toEqual({
      dialog: { type: "prompt", message: "Name?", defaultPrompt: "x" },
    });
    other.cancel();
  });

  it("a file chooser resolves the watch with the note and stores no state", async () => {
    const a = watchInterruptions(4);
    handleFileChooserOpened(4);
    await expect(a.promise).resolves.toEqual({ fileChooser: { note: FILE_CHOOSER_NOTE } });
    await expect(assertNoDialog(4)).resolves.toBeUndefined();
  });

  it("a cancelled watch does not fire", async () => {
    const a = watchInterruptions(4);
    a.cancel();
    await handleDialogOpening(4, { type: "alert", message: "Hi" });
    expect(a.fired).toBe(false);
  });
});

describe("dialog.handle", () => {
  it("fails with INVALID_ARGUMENT when no dialog is open", async () => {
    expect(await codeOf(dialogHandle({ tabId: 4, accept: true }))).toBe("INVALID_ARGUMENT");
    expect(send).not.toHaveBeenCalled();
  });

  it("accepts with Page.handleJavaScriptDialog, returns type and message, and clears the state", async () => {
    await handleDialogOpening(4, { type: "confirm", message: "Sure?" });
    await expect(dialogHandle({ tabId: 4, accept: true })).resolves.toEqual({
      type: "confirm",
      message: "Sure?",
    });
    expect(send).toHaveBeenCalledWith(4, "Page.handleJavaScriptDialog", { accept: true });
    await expect(assertNoDialog(4)).resolves.toBeUndefined();
  });

  it("sends the prompt text", async () => {
    await handleDialogOpening(4, { type: "prompt", message: "Name?", defaultPrompt: "x" });
    await dialogHandle({ tabId: 4, accept: false, text: "abc" });
    expect(send).toHaveBeenCalledWith(4, "Page.handleJavaScriptDialog", {
      accept: false,
      promptText: "abc",
    });
  });

  it("keeps a dialog that opened while the answer was in flight", async () => {
    await handleDialogOpening(4, { type: "confirm", message: "First" });
    vi.mocked(send).mockImplementationOnce(async () => {
      await handleDialogOpening(4, { type: "alert", message: "Second" });
      return {};
    });
    await dialogHandle({ tabId: 4, accept: true });
    expect(await openDialog(4)).toMatchObject({ message: "Second" });
  });

  it("a dialog that the user closed first gives INVALID_ARGUMENT and clears the state", async () => {
    await handleDialogOpening(4, { type: "alert", message: "Hi" });
    vi.mocked(send).mockRejectedValueOnce(new Error("No dialog is showing"));
    expect(await codeOf(dialogHandle({ tabId: 4, accept: true }))).toBe("INVALID_ARGUMENT");
    expect(await openDialog(4)).toBeUndefined();
  });

  it("passes other errors through", async () => {
    await handleDialogOpening(4, { type: "alert", message: "Hi" });
    vi.mocked(send).mockRejectedValueOnce(new Error("Target crashed"));
    await expect(dialogHandle({ tabId: 4, accept: true })).rejects.toThrow("Target crashed");
  });
});
