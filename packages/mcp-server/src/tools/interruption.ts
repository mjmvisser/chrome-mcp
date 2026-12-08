import { defaultHint, InterruptionSchema } from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { ProgressSender } from "../bridge/BridgeServer.js";
import type { BridgeLike } from "./context.js";
import { textResult } from "./format.js";

/** The start of the text of a dialog result (D-074). */
export const DIALOG_OPEN = "Dialog open: ";

/** The tool output for an `Interruption` result (TSD-03 section 3.3), or undefined for others. */
export function interruptionResult(raw: unknown): CallToolResult | undefined {
  const parsed = InterruptionSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  if ("fileChooser" in parsed.data) return textResult(parsed.data.fileChooser.note);
  const { type, message } = parsed.data.dialog;
  // Not an error: the action ran, and the agent answers the dialog (D-074).
  return textResult(
    `${DIALOG_OPEN}${type} ${JSON.stringify(message)}\nHint: ${defaultHint.DIALOG_OPEN}`,
  );
}

/** Thrown by `watchBridge` so that `dispatch` returns `result` in place of the tool output. */
export class Interrupted extends Error {
  constructor(readonly result: CallToolResult) {
    super("interrupted by a dialog or a file chooser");
    this.name = "Interrupted";
  }
}

/**
 * A bridge whose requests throw `Interrupted` when the extension returns an `Interruption`. Each
 * request carries `signal`, the cancel signal of the tool call, and `progress`, the sender of its
 * progress messages (TSD-03 section 3.3).
 */
export function watchBridge(
  bridge: BridgeLike,
  signal?: AbortSignal,
  progress?: ProgressSender,
): BridgeLike {
  return {
    get ready() {
      return bridge.ready;
    },
    waitReady: (graceMs) => bridge.waitReady(graceMs),
    request: async (method, params, options) => {
      const raw = await bridge.request(method, params, { ...options, signal, progress });
      const result = interruptionResult(raw);
      if (result) throw new Interrupted(result);
      return raw;
    },
  };
}
