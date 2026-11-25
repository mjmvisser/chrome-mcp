import { defaultHint, InterruptionSchema, type Interruption } from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { BridgeLike } from "./context.js";
import { textResult } from "./format.js";

/** The interruption behind each result that `interruptionResult` made. The shortcut runner reads it (D-123). */
const interruptions = new WeakMap<CallToolResult, Interruption>();

/** The interruption that a tool result replaced the output with, or undefined. */
export function interruptionOf(result: CallToolResult): Interruption | undefined {
  return interruptions.get(result);
}

/** The tool output for an `Interruption` result (TSD-03 section 3.3), or undefined for others. */
export function interruptionResult(raw: unknown): CallToolResult | undefined {
  const parsed = InterruptionSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  let result: CallToolResult;
  if ("fileChooser" in parsed.data) {
    result = textResult(parsed.data.fileChooser.note);
  } else {
    const { type, message } = parsed.data.dialog;
    // Not an error: the action ran, and the agent answers the dialog (D-074).
    result = textResult(
      `Dialog open: ${type} ${JSON.stringify(message)}\nHint: ${defaultHint.DIALOG_OPEN}`,
    );
  }
  interruptions.set(result, parsed.data);
  return result;
}

/** Thrown by `watchBridge` so that `dispatch` returns `result` in place of the tool output. */
export class Interrupted extends Error {
  constructor(readonly result: CallToolResult) {
    super("interrupted by a dialog or a file chooser");
    this.name = "Interrupted";
  }
}

/** A bridge whose requests throw `Interrupted` when the extension returns an `Interruption`. */
export function watchBridge(bridge: BridgeLike): BridgeLike {
  return {
    get ready() {
      return bridge.ready;
    },
    waitReady: (graceMs) => bridge.waitReady(graceMs),
    request: async (method, params, options) => {
      const raw = await bridge.request(method, params, options);
      const result = interruptionResult(raw);
      if (result) throw new Interrupted(result);
      return raw;
    },
  };
}
