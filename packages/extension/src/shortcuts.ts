import {
  JSONRPC_ERRORS,
  type Shortcut,
  type ShortcutsGetResult,
  type ShortcutsListResult,
  type ShortcutsSaveParams,
  type ShortcutsSaveResult,
} from "@local-chrome-mcp/shared";
import {
  SHORTCUTS_KEY,
  storedShortcuts,
  type OptionsMessage,
  type OptionsReply,
} from "./optionsModel.js";
import { RouterError } from "./router.js";
import { messageOf } from "./util.js";

/** A copy of the stored list. An older build or a manual edit can leave a wrong entry in it. */
async function readRaw(): Promise<unknown[]> {
  const stored = await chrome.storage.local.get(SHORTCUTS_KEY);
  const value: unknown = stored[SHORTCUTS_KEY];
  return Array.isArray(value) ? [...(value as unknown[])] : [];
}

/** The stored entries that pass `ShortcutSchema`. An entry that fails is skipped. */
async function readValid(): Promise<Shortcut[]> {
  return storedShortcuts(await readRaw());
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

/** Put `shortcut` in `all`: in the place of the entry with the same id (D-121), else at the end. */
function merge(all: unknown[], shortcut: Shortcut): "created" | "replaced" {
  const index = all.findIndex((entry) => idOf(entry) === shortcut.id);
  if (index >= 0) all[index] = shortcut;
  else all.push(shortcut);
  return index >= 0 ? "replaced" : "created";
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
    const status = merge(all, params.shortcut);
    await chrome.storage.local.set({ [SHORTCUTS_KEY]: all });
    return { id: params.shortcut.id, status };
  });
}

/**
 * Save all shortcuts of an options page import in one storage write (D-126), so the import is
 * all or nothing. Each one is merged in file order, as a save of each one would do.
 */
export function shortcutsImport(
  shortcuts: readonly Shortcut[],
): Promise<{ created: number; replaced: number }> {
  return serialized(async () => {
    const all = await readRaw();
    const counts = { created: 0, replaced: 0 };
    for (const shortcut of shortcuts) counts[merge(all, shortcut)] += 1;
    await chrome.storage.local.set({ [SHORTCUTS_KEY]: all });
    return counts;
  });
}

const plural = (n: number): string => (n === 1 ? "1 shortcut" : `${n} shortcuts`);

/** Run an options page message (TSD-04 section 12). The reply never rejects. */
export async function handleOptionsMessage(message: OptionsMessage): Promise<OptionsReply> {
  try {
    switch (message.type) {
      case "options-save": {
        const { id, status } = await shortcutsSave({ shortcut: message.shortcut });
        return {
          ok: true,
          text: status === "replaced" ? `Replaced existing shortcut ${id}` : `Saved shortcut ${id}`,
        };
      }
      case "options-delete":
        await shortcutsSave({ id: message.id, delete: true });
        return { ok: true, text: `Deleted shortcut ${message.id}` };
      case "options-import": {
        const { created, replaced } = await shortcutsImport(message.shortcuts);
        return {
          ok: true,
          text: `Imported ${plural(message.shortcuts.length)}: ${created} new, ${replaced} replaced`,
        };
      }
    }
  } catch (err) {
    return { ok: false, message: messageOf(err) };
  }
}
