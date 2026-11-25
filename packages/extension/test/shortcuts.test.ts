import type { Shortcut } from "@local-chrome-mcp/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterError } from "../src/router.js";
import {
  handleOptionsMessage,
  shortcutsGet,
  shortcutsImport,
  shortcutsList,
  shortcutsSave,
} from "../src/shortcuts.js";

let store: Record<string, unknown>;
let setDelayMs = 0;

beforeEach(() => {
  store = {};
  setDelayMs = 0;
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: vi.fn((key: string) => Promise.resolve(key in store ? { [key]: store[key] } : {})),
        set: vi.fn(async (items: Record<string, unknown>) => {
          if (setDelayMs > 0) await new Promise((r) => setTimeout(r, setDelayMs));
          Object.assign(store, items);
        }),
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const make = (id: string, name = id): Shortcut => ({
  id,
  name,
  description: `about ${id}`,
  params: [{ name: "url", required: true }],
  steps: [{ tool: "navigate", args: { tabId: "{{tabId}}", url: "{{url}}" } }],
});

async function failure(promise: Promise<unknown>): Promise<RouterError> {
  const error: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RouterError);
  return error as RouterError;
}

describe("shortcuts.save", () => {
  it("creates a shortcut", async () => {
    expect(await shortcutsSave({ shortcut: make("a") })).toEqual({ id: "a", status: "created" });
    expect(store.shortcuts).toEqual([make("a")]);
  });

  it("replaces a shortcut with the same id and keeps its place (D-121)", async () => {
    await shortcutsSave({ shortcut: make("a") });
    await shortcutsSave({ shortcut: make("b") });
    const result = await shortcutsSave({ shortcut: make("a", "New name") });
    expect(result).toEqual({ id: "a", status: "replaced" });
    expect(store.shortcuts).toEqual([make("a", "New name"), make("b")]);
  });

  it("keeps both of two saves that arrive together", async () => {
    setDelayMs = 5;
    const results = await Promise.all([
      shortcutsSave({ shortcut: make("a") }),
      shortcutsSave({ shortcut: make("b") }),
      shortcutsSave({ shortcut: make("a", "Again") }),
    ]);
    expect(results.map((r) => r.status)).toEqual(["created", "created", "replaced"]);
    expect(store.shortcuts).toEqual([make("a", "Again"), make("b")]);
  });

  it("keeps a later save after a failed delete", async () => {
    const [deleted, saved] = await Promise.allSettled([
      shortcutsSave({ id: "x", delete: true }),
      shortcutsSave({ shortcut: make("a") }),
    ]);
    expect(deleted.status).toBe("rejected");
    expect(saved.status).toBe("fulfilled");
    expect(store.shortcuts).toEqual([make("a")]);
  });

  it("deletes a shortcut", async () => {
    await shortcutsSave({ shortcut: make("a") });
    await shortcutsSave({ shortcut: make("b") });
    expect(await shortcutsSave({ id: "a", delete: true })).toEqual({ id: "a", status: "deleted" });
    expect(store.shortcuts).toEqual([make("b")]);
  });

  it("fails to delete an unknown id with INVALID_ARGUMENT and a hint (D-120)", async () => {
    const error = await failure(shortcutsSave({ id: "nope", delete: true }));
    expect(error.errorCode).toBe("INVALID_ARGUMENT");
    expect(error.message).toBe("no shortcut with id nope");
    expect(error.hint).toContain("shortcuts_list");
    expect(store.shortcuts).toBeUndefined();
  });

  it("keeps a stored entry that fails the schema", async () => {
    store.shortcuts = [{ id: "bad" }];
    await shortcutsSave({ shortcut: make("a") });
    expect(store.shortcuts).toEqual([{ id: "bad" }, make("a")]);
  });
});

describe("shortcuts.list and shortcuts.get", () => {
  it("lists a summary of each shortcut, without the steps", async () => {
    await shortcutsSave({ shortcut: make("a") });
    await shortcutsSave({ shortcut: { id: "b", name: "B", steps: make("b").steps } });
    expect(await shortcutsList()).toEqual({
      shortcuts: [
        { id: "a", name: "a", description: "about a", params: [{ name: "url", required: true }] },
        { id: "b", name: "B" },
      ],
    });
  });

  it("lists nothing when the key is missing or is not an array", async () => {
    expect(await shortcutsList()).toEqual({ shortcuts: [] });
    store.shortcuts = "broken";
    expect(await shortcutsList()).toEqual({ shortcuts: [] });
  });

  it("skips a stored entry that fails the schema", async () => {
    store.shortcuts = [{ id: "bad" }, make("a")];
    expect((await shortcutsList()).shortcuts.map((s) => s.id)).toEqual(["a"]);
    await expect(shortcutsGet({ id: "bad" })).rejects.toBeInstanceOf(RouterError);
  });

  it("gets a whole shortcut", async () => {
    await shortcutsSave({ shortcut: make("a") });
    expect(await shortcutsGet({ id: "a" })).toEqual({ shortcut: make("a") });
  });

  it("fails to get an unknown id with INVALID_ARGUMENT and a hint (D-120)", async () => {
    const error = await failure(shortcutsGet({ id: "nope" }));
    expect(error.errorCode).toBe("INVALID_ARGUMENT");
    expect(error.message).toBe("no shortcut with id nope");
    expect(error.hint).toContain("shortcuts_list");
  });
});

describe("shortcuts import (D-126)", () => {
  it("merges in one storage write: same id replaces in place, new ids at the end, others stay", async () => {
    await shortcutsSave({ shortcut: make("a") });
    await shortcutsSave({ shortcut: make("b") });
    const set = vi.mocked(chrome.storage.local.set);
    set.mockClear();
    const counts = await shortcutsImport([make("c"), make("a", "New a"), make("d")]);
    expect(counts).toEqual({ created: 2, replaced: 1 });
    expect(set).toHaveBeenCalledTimes(1);
    expect(store.shortcuts).toEqual([make("a", "New a"), make("b"), make("c"), make("d")]);
  });

  it("gives a later duplicate id in the file the place of the first, as saves in file order do", async () => {
    expect(await shortcutsImport([make("a"), make("b"), make("a", "Second")])).toEqual({
      created: 2,
      replaced: 1,
    });
    expect(store.shortcuts).toEqual([make("a", "Second"), make("b")]);
  });

  it("stores nothing when the write fails", async () => {
    store.shortcuts = [make("a")];
    vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error("quota"));
    await expect(shortcutsImport([make("b"), make("c")])).rejects.toThrow("quota");
    expect(store.shortcuts).toEqual([make("a")]);
  });

  it("runs after a save that started first, so both stay", async () => {
    setDelayMs = 5;
    await Promise.all([shortcutsSave({ shortcut: make("a") }), shortcutsImport([make("b")])]);
    expect(store.shortcuts).toEqual([make("a"), make("b")]);
  });
});

describe("options page messages", () => {
  it("saves and replaces with the shortcuts_save texts", async () => {
    expect(await handleOptionsMessage({ type: "options-save", shortcut: make("a") })).toEqual({
      ok: true,
      text: "Saved shortcut a",
    });
    expect(await handleOptionsMessage({ type: "options-save", shortcut: make("a", "B") })).toEqual({
      ok: true,
      text: "Replaced existing shortcut a",
    });
    expect(store.shortcuts).toEqual([make("a", "B")]);
  });

  it("deletes, and replies with the error for an unknown id", async () => {
    await shortcutsSave({ shortcut: make("a") });
    expect(await handleOptionsMessage({ type: "options-delete", id: "a" })).toEqual({
      ok: true,
      text: "Deleted shortcut a",
    });
    expect(await handleOptionsMessage({ type: "options-delete", id: "a" })).toEqual({
      ok: false,
      message: "no shortcut with id a",
    });
    expect(store.shortcuts).toEqual([]);
  });

  it("imports and counts the new and the replaced shortcuts", async () => {
    await shortcutsSave({ shortcut: make("a") });
    expect(
      await handleOptionsMessage({ type: "options-import", shortcuts: [make("a"), make("b")] }),
    ).toEqual({ ok: true, text: "Imported 2 shortcuts: 1 new, 1 replaced" });
    expect(await handleOptionsMessage({ type: "options-import", shortcuts: [make("c")] })).toEqual({
      ok: true,
      text: "Imported 1 shortcut: 1 new, 0 replaced",
    });
  });

  it("replies with the error when the storage write fails", async () => {
    vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error("quota"));
    expect(await handleOptionsMessage({ type: "options-import", shortcuts: [make("a")] })).toEqual({
      ok: false,
      message: "quota",
    });
    expect(store.shortcuts).toBeUndefined();
  });
});
