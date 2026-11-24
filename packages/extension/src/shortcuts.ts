import {
  JSONRPC_ERRORS,
  ShortcutSchema,
  type Shortcut,
  type ShortcutsGetResult,
  type ShortcutsListResult,
  type ShortcutsSaveParams,
  type ShortcutsSaveResult,
} from "@local-chrome-mcp/shared";
import { RouterError } from "./router.js";

export const SHORTCUTS_KEY = "shortcuts";

/** The options page (B-083) writes the same key, so a stored entry can be wrong. */
async function readRaw(): Promise<unknown[]> {
  const stored = await chrome.storage.local.get(SHORTCUTS_KEY);
  const value: unknown = stored[SHORTCUTS_KEY];
  return Array.isArray(value) ? (value as unknown[]) : [];
}

/** The stored entries that pass `ShortcutSchema`. An entry that fails is skipped. */
async function readValid(): Promise<Shortcut[]> {
  const found: Shortcut[] = [];
  for (const entry of await readRaw()) {
    const parsed = ShortcutSchema.safeParse(entry);
    if (parsed.success) found.push(parsed.data);
  }
  return found;
}

const idOf = (entry: unknown): unknown => (entry as { id?: unknown } | null)?.id;

function unknownId(id: string): RouterError {
  return new RouterError(
    JSONRPC_ERRORS.APPLICATION,
    `no shortcut with id ${id}`,
    "INVALID_ARGUMENT",
    "Call shortcuts_list to see the saved shortcut ids.",
  );
}

// A write is read, change, write. The tail runs the writes one at a time, so two saves that
// arrive together both stay.
let writeTail: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const result = writeTail.then(task);
  writeTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export async function shortcutsList(): Promise<ShortcutsListResult> {
  // Wait for a write that runs now, so a list after a save shows the save.
  await writeTail;
  const shortcuts = await readValid();
  return {
    shortcuts: shortcuts.map(({ id, name, description, params }) => ({
      id,
      name,
      ...(description !== undefined && { description }),
      ...(params !== undefined && { params }),
    })),
  };
}

export async function shortcutsGet(params: { id: string }): Promise<ShortcutsGetResult> {
  await writeTail;
  const shortcut = (await readValid()).find((s) => s.id === params.id);
  if (!shortcut) throw unknownId(params.id);
  return { shortcut };
}

/** A save with an existing id replaces that shortcut (D-121). A delete of an unknown id fails (D-120). */
export function shortcutsSave(params: ShortcutsSaveParams): Promise<ShortcutsSaveResult> {
  return serialized(async () => {
    const all = await readRaw();
    if ("delete" in params) {
      if (!all.some((entry) => idOf(entry) === params.id)) throw unknownId(params.id);
      await chrome.storage.local.set({
        [SHORTCUTS_KEY]: all.filter((entry) => idOf(entry) !== params.id),
      });
      return { id: params.id, status: "deleted" };
    }
    const { shortcut } = params;
    const index = all.findIndex((entry) => idOf(entry) === shortcut.id);
    const next = [...all];
    if (index >= 0) next[index] = shortcut;
    else next.push(shortcut);
    await chrome.storage.local.set({ [SHORTCUTS_KEY]: next });
    return { id: shortcut.id, status: index >= 0 ? "replaced" : "created" };
  });
}
