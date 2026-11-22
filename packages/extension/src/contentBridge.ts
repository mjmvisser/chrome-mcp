import { JSONRPC_ERRORS } from "@local-chrome-mcp/shared";
import type { ContentReply } from "./content/guard.js";
import { RouterError } from "./router.js";

/** Chrome's message when no content script listens in the tab (for example, a new document). */
const NO_RECEIVER = "Receiving end does not exist";

/** Inject the content script into the top frame. A repeat injection of the same build is a no-op. */
export async function ensureContent(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content.js"] });
}

function send(tabId: number, op: string, params: unknown): Promise<ContentReply> {
  return chrome.tabs.sendMessage(tabId, { op, params }, { frameId: 0 });
}

function resultOf(reply: ContentReply): unknown {
  if (!reply.ok) throw new RouterError(JSONRPC_ERRORS.APPLICATION, reply.message, reply.code);
  return reply.result;
}

/**
 * Run `op` in the content script of the tab's top frame (TSD-04 section 9).
 * If no content script listens, inject it and retry once.
 */
export async function sendToContent(tabId: number, op: string, params?: unknown): Promise<unknown> {
  let reply: ContentReply;
  try {
    reply = await send(tabId, op, params);
  } catch (err) {
    if (!(err instanceof Error && err.message.includes(NO_RECEIVER))) throw err;
    await ensureContent(tabId);
    reply = await send(tabId, op, params);
  }
  return resultOf(reply);
}

/**
 * Run `op` only in a content script that already listens in the top frame. It does not inject,
 * so after a navigation it rejects: the new document has no content script (TSD-05 section 2).
 */
export async function sendToCurrentContent(
  tabId: number,
  op: string,
  params?: unknown,
): Promise<unknown> {
  return resultOf(await send(tabId, op, params));
}
