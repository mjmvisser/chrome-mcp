import { ShortcutSchema, validateShortcut, type Shortcut } from "@local-chrome-mcp/shared";
import { z } from "zod";

/** The `chrome.storage.local` key of the shortcut list. */
export const SHORTCUTS_KEY = "shortcuts";

/**
 * Messages from the options page to the service worker. The worker does all shortcut writes, so
 * they run one at a time with the `shortcuts.save` calls of the agent (TSD-04 section 12).
 */
export const OptionsMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("options-save"), shortcut: ShortcutSchema }),
  z.object({ type: z.literal("options-delete"), id: z.string().min(1) }),
  z.object({ type: z.literal("options-import"), shortcuts: z.array(ShortcutSchema) }),
]);
export type OptionsMessage = z.infer<typeof OptionsMessageSchema>;

/** The answer of the service worker to an options message. */
export type OptionsReply = { ok: true; text: string } | { ok: false; message: string };

/**
 * Accept a runtime message only from the options page of this extension. The page runs in a tab,
 * so `sender.tab` is set and the popup check does not apply. A content script has the URL of its
 * web page. Another extension has a different `sender.id`.
 */
export function parseOptionsMessage(
  message: unknown,
  sender: { id?: string | undefined; url?: string | undefined },
  extensionId: string,
): OptionsMessage | null {
  const page = sender.url?.split(/[?#]/)[0];
  if (sender.id !== extensionId || page !== `chrome-extension://${extensionId}/options.html`) {
    return null;
  }
  const parsed = OptionsMessageSchema.safeParse(message);
  return parsed.success ? parsed.data : null;
}

export type ShortcutsCheck = { ok: true; shortcuts: Shortcut[] } | { ok: false; errors: string[] };
export type EditorCheck = { ok: true; shortcut: Shortcut } | { ok: false; errors: string[] };

/** The text that "New" puts in the editor. It passes validation. */
export const EDITOR_TEMPLATE = `${JSON.stringify(
  {
    id: "new-shortcut",
    name: "New shortcut",
    steps: [{ tool: "tabs_context_mcp", args: {} }],
  },
  null,
  2,
)}\n`;

export const NOT_ARRAY_TEXT = "The file must contain a JSON array of shortcuts.";

function parseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (err) {
    return { ok: false, error: `The text is not valid JSON: ${(err as Error).message}` };
  }
}

/** Check the editor text with the `shortcuts_save` rules (`validateShortcut`). */
export function checkEditorText(text: string): EditorCheck {
  const json = parseJson(text);
  if (!json.ok) return { ok: false, errors: [json.error] };
  return validateShortcut(json.value);
}

/**
 * Check an import file (D-126). Each error starts with the 1-based index and the id of its
 * shortcut. One error fails the whole file.
 */
export function checkImportText(text: string): ShortcutsCheck {
  const json = parseJson(text);
  if (!json.ok) return { ok: false, errors: [json.error] };
  if (!Array.isArray(json.value)) return { ok: false, errors: [NOT_ARRAY_TEXT] };
  const shortcuts: Shortcut[] = [];
  const errors: string[] = [];
  for (const [index, entry] of (json.value as unknown[]).entries()) {
    const check = validateShortcut(entry);
    if (check.ok) {
      shortcuts.push(check.shortcut);
      continue;
    }
    const id: unknown = (entry as { id?: unknown } | null)?.id;
    const label = `shortcut ${index + 1} (id ${typeof id === "string" ? JSON.stringify(id) : "missing"})`;
    for (const error of check.errors) errors.push(`${label}: ${error}`);
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, shortcuts };
}

/** The stored entries that pass `ShortcutSchema`, in storage order, as the service worker reads them. */
export function storedShortcuts(value: unknown): Shortcut[] {
  if (!Array.isArray(value)) return [];
  const found: Shortcut[] = [];
  for (const entry of value as unknown[]) {
    const parsed = ShortcutSchema.safeParse(entry);
    if (parsed.success) found.push(parsed.data);
  }
  return found;
}

/** The content of `shortcuts.json` (D-126): a JSON array with a 2-space indent. */
export function exportText(shortcuts: readonly Shortcut[]): string {
  return `${JSON.stringify(shortcuts, null, 2)}\n`;
}

export function stepCountText(shortcut: Shortcut): string {
  return shortcut.steps.length === 1 ? "1 step" : `${shortcut.steps.length} steps`;
}

/** The `confirm()` text before a delete (D-126). */
export function deleteQuestion(shortcut: Shortcut): string {
  return `Delete the shortcut "${shortcut.name}" (${shortcut.id})? You cannot undo this.`;
}
