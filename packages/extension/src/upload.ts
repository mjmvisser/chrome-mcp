import {
  JSONRPC_ERRORS,
  PageUploadResultSchema,
  type PageUploadParams,
  type PageUploadResult,
  type UploadPathParams,
  type UploadPathResult,
} from "@local-chrome-mcp/shared";
import type { UploadOpParams } from "./content/upload.js";
import { sendToContent, sendToCurrentContent } from "./contentBridge.js";
import { send } from "./debugger.js";
import { toCss, viewportScale } from "./input.js";
import { RouterError } from "./router.js";
import { messageOf } from "./util.js";

/**
 * `page.upload` (TSD-05 section 8, D-004). It needs no CDP, so it works when the debugger
 * cannot attach (D-094). A coordinate goes to the content script in CSS px.
 */
export async function pageUpload(params: PageUploadParams): Promise<PageUploadResult> {
  const op: UploadOpParams = { ref: params.ref, files: params.files };
  if (params.coordinate) {
    const { viewport, s } = await viewportScale(params.tabId);
    const [x, y] = toCss(params.coordinate, viewport, s);
    op.point = { x, y };
  }
  return PageUploadResultSchema.parse(await sendToContent(params.tabId, "page.upload", op));
}

/** `upload.path` (TSD-06 section 8): CDP `DOM.setFileInputFiles` with a host path. */
export async function uploadPath(params: UploadPathParams): Promise<UploadPathResult> {
  const { tabId, ref, path } = params;
  const nonce = crypto.randomUUID();
  const { root } = await send<{ root: { nodeId: number } }>(tabId, "DOM.getDocument", {
    depth: 0,
  });
  const { target, selector } = (await sendToContent(tabId, "upload.mark", { ref, nonce })) as {
    target: string;
    selector: string;
  };
  try {
    const { nodeId } = await send<{ nodeId: number }>(tabId, "DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    // `DOM.querySelector` does not search shadow roots, and returns node id 0 for no match.
    if (nodeId === 0) {
      throw new RouterError(
        JSONRPC_ERRORS.APPLICATION,
        `upload_image with path cannot reach ${target}, for example in a shadow root. Use imageId or base64.`,
        "INVALID_ARGUMENT",
      );
    }
    try {
      await send(tabId, "DOM.setFileInputFiles", { files: [path], nodeId });
    } catch (err) {
      // Chrome refuses host paths unless the extension has file access.
      if (/not allowed/i.test(messageOf(err))) {
        throw new RouterError(
          JSONRPC_ERRORS.APPLICATION,
          `Chrome refused the host path: ${messageOf(err)}`,
          "FILE_ACCESS_REQUIRED",
        );
      }
      throw err;
    }
  } finally {
    // A `change` handler can navigate the page. The new document has no mark to remove, so
    // the unmark does not inject the content script there.
    await sendToCurrentContent(tabId, "upload.unmark", { nonce }).catch(() => undefined);
  }
  return { target };
}
