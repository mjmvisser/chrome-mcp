import type { Shortcut } from "@local-chrome-mcp/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouterError } from "../src/router.js";
import { shortcutsGet, shortcutsList, shortcutsSave } from "../src/shortcuts.js";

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
