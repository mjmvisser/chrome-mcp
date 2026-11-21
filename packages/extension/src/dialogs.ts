import type {
  DialogHandleParams,
  DialogHandleResult,
  Interruption,
} from "@local-chrome-mcp/shared";
import { on, onDetached, send } from "./debugger.js";
import { GateError } from "./permissions.js";

/** An open JavaScript dialog, as `chrome.storage.session` key `dialogs` stores it. */
export interface Dialog {
  type: string;
  message: string;
  defaultPrompt: string;
  url: string;
}

export const FILE_CHOOSER_NOTE =
  "File chooser intercepted. Use upload_image with the ref of the file input (read_page shows hidden file inputs).";

/** The `Page.javascriptDialogOpening` params that this module reads. */
interface DialogOpeningParams {
  type?: string;
  message?: string;
  defaultPrompt?: string;
  url?: string;
}

/** A watch on one tab for the events that interrupt its pending calls. */
export interface InterruptionWatch {
  /** Resolves with the first interruption after the watch started. Never rejects. */
  promise: Promise<Interruption>;
  /** True after `promise` resolved. */
  readonly fired: boolean;
  /** Stop the watch. Call it when the call ends. */
  cancel(): void;
}

const dialogs = new Map<number, Dialog>();
const watchers = new Map<number, Set<(interruption: Interruption) => void>>();
let loaded: Promise<void> | undefined;

/** Read the stored dialogs once per worker, so the gate holds after a worker restart. */
function load(): Promise<void> {
  loaded ??= (async () => {
    const stored = await chrome.storage.session.get("dialogs");
    const record = (stored["dialogs"] as Record<string, Dialog> | undefined) ?? {};
    for (const [id, dialog] of Object.entries(record)) {
      if (!dialogs.has(Number(id))) dialogs.set(Number(id), dialog);
    }
  })();
  return loaded;
}

async function persist(): Promise<void> {
  await chrome.storage.session.set({ dialogs: Object.fromEntries(dialogs) });
}

function interrupt(tabId: number, interruption: Interruption): void {
  for (const resolve of [...(watchers.get(tabId) ?? [])]) resolve(interruption);
}

/** What the agent sees of a dialog. `defaultPrompt` only for a `prompt`. */
function infoOf(dialog: Dialog): Interruption {
  return {
    dialog: {
      type: dialog.type,
      message: dialog.message,
      ...(dialog.type === "prompt" ? { defaultPrompt: dialog.defaultPrompt } : {}),
    },
  };
}

export async function handleDialogOpening(tabId: number, params: unknown): Promise<void> {
  const p = (params ?? {}) as DialogOpeningParams;
  const dialog: Dialog = {
    type: p.type ?? "alert",
    message: p.message ?? "",
    defaultPrompt: p.defaultPrompt ?? "",
    url: p.url ?? "",
  };
  await load();
  dialogs.set(tabId, dialog);
  interrupt(tabId, infoOf(dialog));
  await persist();
}

async function forget(tabId: number): Promise<void> {
  await load();
  if (dialogs.delete(tabId)) await persist();
}

export function handleDialogClosed(tabId: number): Promise<void> {
  return forget(tabId);
}

export function handleFileChooserOpened(tabId: number): void {
  interrupt(tabId, { fileChooser: { note: FILE_CHOOSER_NOTE } });
}

/** Subscribe to the CDP events of TSD-04 section 8. `background.ts` calls it at top level. */
export function initDialogs(): void {
  on("Page.javascriptDialogOpening", (tabId, params) => {
    void handleDialogOpening(tabId, params);
  });
  on("Page.javascriptDialogClosed", (tabId) => {
    void handleDialogClosed(tabId);
  });
  on("Page.fileChooserOpened", (tabId) => {
    handleFileChooserOpened(tabId);
  });
  // Without a session, no `javascriptDialogClosed` arrives: forget the dialog now.
  onDetached((tabId) => {
    void forget(tabId);
  });
}

export async function openDialog(tabId: number): Promise<Dialog | undefined> {
  await load();
  return dialogs.get(tabId);
}

/** Gate step 6 (TSD-04 section 6). */
export async function assertNoDialog(tabId: number): Promise<void> {
  const dialog = await openDialog(tabId);
  if (dialog) {
    throw new GateError(
      "DIALOG_OPEN",
      `A ${dialog.type} dialog is open on tab ${tabId}: ${JSON.stringify(dialog.message)}.`,
    );
  }
}

/** Watch the tab for a dialog or a file chooser. The router races each queued call with it. */
export function watchInterruptions(tabId: number): InterruptionWatch {
  let fired = false;
  let resolveWatch: (interruption: Interruption) => void = () => undefined;
  const promise = new Promise<Interruption>((resolve) => {
    resolveWatch = resolve;
  });
  let set = watchers.get(tabId);
  if (!set) {
    set = new Set();
    watchers.set(tabId, set);
  }
  const listener = (interruption: Interruption): void => {
    fired = true;
    cancel();
    resolveWatch(interruption);
  };
  const cancel = (): void => {
    const current = watchers.get(tabId);
    current?.delete(listener);
    if (current?.size === 0) watchers.delete(tabId);
  };
  set.add(listener);
  return {
    promise,
    get fired() {
      return fired;
    },
    cancel,
  };
}

/** Bridge method `dialog.handle` (TSD-04 section 8). */
export async function dialogHandle(params: DialogHandleParams): Promise<DialogHandleResult> {
  const { tabId, accept, text } = params;
  const dialog = await openDialog(tabId);
  if (!dialog) {
    throw new GateError("INVALID_ARGUMENT", `No dialog is open on tab ${tabId}.`);
  }
  try {
    await send(tabId, "Page.handleJavaScriptDialog", {
      accept,
      ...(text === undefined ? {} : { promptText: text }),
    });
  } catch (err) {
    // The user can close the dialog before the agent answers it.
    if (/no dialog is showing/i.test(err instanceof Error ? err.message : String(err))) {
      if (dialogs.get(tabId) === dialog) await forget(tabId);
      throw new GateError("INVALID_ARGUMENT", `No dialog is open on tab ${tabId}.`);
    }
    throw err;
  }
  // `javascriptDialogClosed` also clears it. Clear it now, so the next call does not race the
  // event. A dialog that opened since then is a new object and stays.
  if (dialogs.get(tabId) === dialog) await forget(tabId);
  return { type: dialog.type, message: dialog.message };
}

/** Forget all module state. Tests call it between cases. */
export function resetDialogsForTests(): void {
  dialogs.clear();
  watchers.clear();
  loaded = undefined;
}
