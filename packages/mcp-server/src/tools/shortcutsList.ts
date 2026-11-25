import {
  methodTimeoutMs,
  ShortcutsListResultSchema,
  type ShortcutSummary,
} from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult, truncationMarker } from "./format.js";

/** The text cap of TSD-02 section 1 (D-122). */
export const SHORTCUTS_LIST_MAX_CHARS = 80000;

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

type Param = NonNullable<ShortcutSummary["params"]>[number];

function formatParam(param: Param): string {
  const notes: string[] = [];
  if (param.required === true) notes.push("required");
  if (param.default !== undefined) notes.push(`default ${JSON.stringify(param.default)}`);
  const description = oneLine(param.description ?? "");
  if (description) notes.push(description);
  // A line break in a name must not start a new list line.
  const name = oneLine(param.name);
  return notes.length > 0 ? `${name} (${notes.join("; ")})` : name;
}

/** One line per shortcut (TSD-02 section 3.15). */
function formatShortcut(shortcut: ShortcutSummary): string {
  const parts = [`id: ${shortcut.id}`, `name: ${JSON.stringify(shortcut.name)}`];
  // A description of only whitespace counts as no description.
  const description = oneLine(shortcut.description ?? "");
  if (description) parts.push(`description: ${description}`);
  const params = shortcut.params ?? [];
  parts.push(`params: ${params.length > 0 ? params.map(formatParam).join(", ") : "none"}`);
  return `- ${parts.join(" | ")}`;
}

export const shortcutsList: ToolHandler<"shortcuts_list"> = async (_args, ctx) => {
  const raw = await ctx.env.bridge?.request(
    "shortcuts.list",
    {},
    { timeoutMs: methodTimeoutMs("shortcuts.list") },
  );
  const { shortcuts } = ShortcutsListResultSchema.parse(raw);
  if (shortcuts.length === 0) {
    return textResult("No shortcuts saved. Call shortcuts_save to create one.");
  }
  const lines = [`${shortcuts.length} ${shortcuts.length === 1 ? "shortcut" : "shortcuts"}`];
  // Keep whole lines. The text before the marker has at most the cap in characters.
  let length = lines[0]?.length ?? 0;
  let shown = 0;
  for (const shortcut of shortcuts) {
    const line = formatShortcut(shortcut);
    if (length + 1 + line.length > SHORTCUTS_LIST_MAX_CHARS) break;
    lines.push(line);
    length += 1 + line.length;
    shown++;
  }
  if (shown < shortcuts.length) {
    lines.push(
      truncationMarker(
        shortcuts.length - shown,
        "entries",
        "delete unused shortcuts with shortcuts_save deleteId",
      ),
    );
  }
  return textResult(lines.join("\n"));
};
