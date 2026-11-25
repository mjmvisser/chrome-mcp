import {
  defaultHint,
  ERROR_CODES,
  methodTimeoutMs,
  resolveShortcutParams,
  ShortcutsGetResultSchema,
  substitutePlaceholders,
  toolDefinitions,
  validateShortcut,
  type ToolName,
} from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { ToolHandler } from "./context.js";
import { dispatch } from "./dispatch.js";
import { errorResult } from "./format.js";
import { interruptionOf } from "./interruption.js";

/** `<CODE>: <message>` then `Hint: <hint>` (TSD-02 section 1). */
const ERROR_TEXT = /^([A-Z_]+): (.*?)(?:\nHint: (.*))?$/s;

const firstText = (result: CallToolResult): string => {
  const item = result.content.find((c) => c.type === "text");
  return item?.type === "text" ? item.text : "";
};

/** The line cut for an error text that has no code (D-128). */
const NO_CODE_MAX_CHARS = 200;
const NO_CODE_HINT =
  "The page code threw an exception. Run the step alone with javascript_tool to see the full stack.";

const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, " ");

/**
 * The step args parsed with the tool schema (defaults applied), or an `INVALID_ARGUMENT` result.
 * The MCP SDK validates only the top-level call, so the runner parses each step here.
 * `dispatch` then checks the cross-field rules (TSD-03 section 6).
 */
function parseStepArgs(
  tool: ToolName,
  args: unknown,
): { ok: true; args: unknown } | CallToolResult {
  const parsed = toolDefinitions[tool].inputSchema.safeParse(args);
  if (parsed.success) return { ok: true, args: parsed.data };
  const problems = parsed.error.issues.map((i) =>
    i.path.length > 0 ? `args.${i.path.join(".")}: ${i.message}` : i.message,
  );
  return errorResult("INVALID_ARGUMENT", problems.join("; "));
}

/** The shortcut runner (TSD-03 section 6, D-015). Each step goes through `dispatch`. */
export const shortcutsExecute: ToolHandler<"shortcuts_execute"> = async (args, ctx) => {
  // A step runs at depth + 1. Only depth 1 is allowed, so a shortcut cannot run a shortcut.
  if (ctx.depth + 1 > 1) return errorResult("INVALID_ARGUMENT", "a shortcut cannot run a shortcut");
  // An unknown id fails in the extension with INVALID_ARGUMENT (D-120).
  const raw = await ctx.env.bridge?.request(
    "shortcuts.get",
    { id: args.id },
    { timeoutMs: methodTimeoutMs("shortcuts.get") },
  );
  // The options page also writes the storage, so check the stored definition again.
  const check = validateShortcut(ShortcutsGetResultSchema.parse(raw).shortcut);
  if (!check.ok) {
    return errorResult(
      "INVALID_ARGUMENT",
      `stored shortcut ${args.id} is not valid: ${check.errors.join("; ")}`,
      "Save a corrected shortcut with shortcuts_save.",
    );
  }
  const { steps } = check.shortcut;
  const resolved = resolveShortcutParams(check.shortcut, args.params, args.tabId);
  if (!resolved.ok) return errorResult("INVALID_ARGUMENT", resolved.message);

  const lines: string[] = [];
  let last: CallToolResult | undefined;
  for (const [index, step] of steps.entries()) {
    const n = index + 1;
    if (ctx.signal.aborted) {
      lines.push(`cancelled before step ${n}`);
      return { isError: true, content: [{ type: "text", text: lines.join("\n") }] };
    }
    const parsed = parseStepArgs(step.tool, substitutePlaceholders(step.args, resolved.values));
    const result =
      "ok" in parsed
        ? await dispatch(step.tool, parsed.args, { ...ctx, depth: ctx.depth + 1 })
        : parsed;
    if (result.isError) {
      const text = firstText(result);
      const match = ERROR_TEXT.exec(text);
      // A page exception can start with a code name (`e.name = "TIMEOUT"`). Only `errorResult` adds the hint line.
      if (
        match?.[1] !== undefined &&
        match[3] !== undefined &&
        (ERROR_CODES as readonly string[]).includes(match[1])
      ) {
        lines.push(`${n} ${step.tool} error ${match[1]} ${oneLine(match[2] ?? "")}`);
        lines.push(`Hint: ${match[3]}`);
      } else {
        // No known code: the exception text of `javascript_tool` (D-128).
        // The cut is by code points, so a surrogate pair stays whole. It has no marker (D-128).
        const first = text.split("\n").find((line) => line.trim() !== "");
        const shown =
          first === undefined
            ? "(no message)"
            : Array.from(first).slice(0, NO_CODE_MAX_CHARS).join("");
        lines.push(`${n} ${step.tool} error ${shown}`);
        lines.push(`Hint: ${NO_CODE_HINT}`);
      }
      return { isError: true, content: [{ type: "text", text: lines.join("\n") }] };
    }
    const interruption = interruptionOf(result);
    if (interruption && "dialog" in interruption) {
      // A dialog stops the run and is not an error (D-123, D-074).
      const { type, message } = interruption.dialog;
      lines.push(`${n} ${step.tool} dialog ${type} ${JSON.stringify(message)}`);
      lines.push(`Hint: ${defaultHint.DIALOG_OPEN}`);
      return { content: [{ type: "text", text: lines.join("\n") }] };
    }
    // A file chooser does not stop the run (D-123).
    lines.push(
      interruption
        ? `${n} ${step.tool} ok: ${interruption.fileChooser.note}`
        : `${n} ${step.tool} ok`,
    );
    last = result;
  }
  const text = { type: "text" as const, text: lines.join("\n") };
  // The image of the last step, with its metadata text (TSD-02 section 3.16).
  if (last?.content.some((c) => c.type === "image")) return { content: [text, ...last.content] };
  return { content: [text] };
};
