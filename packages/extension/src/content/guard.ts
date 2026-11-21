import type { ErrorCode } from "@local-chrome-mcp/shared";
import { ContentError } from "./error.js";
import { ops } from "./ops.js";

export interface ContentMessage {
  op: string;
  params?: unknown;
}

export type ContentReply =
  { ok: true; result: unknown } | { ok: false; code: ErrorCode; message: string };

/** The content script instance that receives messages in this document. */
interface ContentInstance {
  buildId: string;
  stop(): void;
}

declare global {
  var __lcmContent: ContentInstance | undefined;
}

/** Run one op and turn its result or error into a reply. */
export async function handleMessage(message: ContentMessage): Promise<ContentReply> {
  const op = ops[message.op];
  if (!op) return { ok: false, code: "INTERNAL", message: `Unknown content op: ${message.op}` };
  try {
    return { ok: true, result: await op(message.params) };
  } catch (err) {
    if (err instanceof ContentError) return { ok: false, code: err.code, message: err.message };
    return {
      ok: false,
      code: "INTERNAL",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Start the content script unless this build already runs in the document (TSD-04 section 9).
 * An instance of an older build (after an extension reload) stops, and its refs go with it.
 */
export function startContent(buildId: string): void {
  const old = globalThis.__lcmContent;
  if (old?.buildId === buildId) return;
  old?.stop();
  const onMessage = chrome.runtime.onMessage;
  const listener = (
    message: ContentMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (reply: ContentReply) => void,
  ): true => {
    void handleMessage(message).then(sendResponse);
    return true;
  };
  onMessage.addListener(listener);
  globalThis.__lcmContent = { buildId, stop: () => onMessage.removeListener(listener) };
}
