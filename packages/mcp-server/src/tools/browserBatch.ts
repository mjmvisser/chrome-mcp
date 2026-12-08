import {
  isToolName,
  toolDefinitions,
  type ToolArgs,
  type ToolDefinition,
} from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { DispatchContext } from "./context.js";
import { dispatch } from "./dispatch.js";
import { errorResult } from "./format.js";
import { DIALOG_OPEN } from "./interruption.js";

type Content = CallToolResult["content"];

/**
 * Runs one item like a single call: the schema parse with defaults that the SDK does for a
 * single call, then `dispatch` (TSD-03 section 3.3, D-160).
 */
async function runItem(
  n: number,
  name: string,
  input: Record<string, unknown>,
  ctx: DispatchContext,
): Promise<CallToolResult> {
  if (name === "browser_batch") {
    return errorResult("INVALID_ARGUMENT", `item ${n}: browser_batch cannot be an item`);
  }
  if (!isToolName(name)) {
    return errorResult("INVALID_ARGUMENT", `item ${n}: unknown tool ${JSON.stringify(name)}`);
  }
  const schema: ToolDefinition["inputSchema"] = toolDefinitions[name].inputSchema;
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    // The issue format of the SDK input validation: `<path>: <message>`, joined by ", ".
    const issues = parsed.error.issues
      .map((issue) =>
        issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
      )
      .join(", ");
    return errorResult("INVALID_ARGUMENT", `item ${n}: invalid input for ${name}: ${issues}`);
  }
  return dispatch(name, parsed.data, ctx);
}

const stopsBatch = (result: CallToolResult): boolean =>
  result.isError === true ||
  (result.content[0]?.type === "text" && result.content[0].text.startsWith(DIALOG_OPEN));

/**
 * Adds an item to the batch content. A text item after a text item joins it with a newline,
 * because Claude Code joins adjacent text items with no separator.
 */
function append(content: Content, item: Content[number]): void {
  const last = content.at(-1);
  if (item.type === "text" && last?.type === "text") last.text += `\n${item.text}`;
  else content.push({ ...item });
}

function notRunText(n: number, total: number): string {
  const rest = n + 1 === total ? `item ${total} did` : `items ${n + 1}-${total} did`;
  return `Batch stopped after item ${n} of ${total}: ${rest} not run.`;
}

/**
 * Runs the items in sequence and stops after the first error or `Dialog open:` result (D-160).
 * The batch result does not set `isError`: Claude Code keeps only the text of an error result,
 * and the images of the items before the stop must stay (TSD-02 section 3.20).
 * A function declaration, not a const: this module and `handlers.ts` import each other through
 * `dispatch.ts`, and a declaration has its value before the modules run.
 */
export async function browserBatch(
  args: ToolArgs<"browser_batch">,
  ctx: DispatchContext,
): Promise<CallToolResult> {
  const content: Content = [];
  const total = args.actions.length;
  for (const [index, { name, input }] of args.actions.entries()) {
    // A cancel of the batch call runs no more items.
    if (ctx.signal.aborted) break;
    const n = index + 1;
    append(content, { type: "text", text: `[${n}] ${name}` });
    const result = await runItem(n, name, input, ctx);
    for (const item of result.content) append(content, item);
    if (stopsBatch(result)) {
      if (n < total) append(content, { type: "text", text: notRunText(n, total) });
      break;
    }
  }
  return { content };
}
