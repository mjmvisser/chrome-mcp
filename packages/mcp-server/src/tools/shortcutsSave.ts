import {
  methodTimeoutMs,
  ShortcutsSaveResultSchema,
  validateShortcut,
} from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { errorResult, textResult } from "./format.js";

const VERBS = { created: "Saved", replaced: "Replaced existing", deleted: "Deleted" } as const;

/** Exactly one of `shortcut` and `deleteId` is set. `dispatch` checked it (TSD-02 section 3.17). */
export const shortcutsSave: ToolHandler<"shortcuts_save"> = async (args, ctx) => {
  let params;
  if (args.deleteId !== undefined) {
    // The bridge schema needs at least 1 character. Fail here, not with INTERNAL from the bridge.
    if (args.deleteId === "") {
      return errorResult(
        "INVALID_ARGUMENT",
        "deleteId is empty",
        "Call shortcuts_list to see the saved shortcut ids.",
      );
    }
    params = { id: args.deleteId, delete: true };
  } else {
    const check = validateShortcut(args.shortcut);
    if (!check.ok) return errorResult("INVALID_ARGUMENT", check.errors.join("; "));
    params = { shortcut: check.shortcut };
  }
  const raw = await ctx.env.bridge?.request("shortcuts.save", params, {
    timeoutMs: methodTimeoutMs("shortcuts.save"),
  });
  const result = ShortcutsSaveResultSchema.parse(raw);
  return textResult(`${VERBS[result.status]} shortcut ${result.id}`);
};
