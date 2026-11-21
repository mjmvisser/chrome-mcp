import {
  ImageTierSchema,
  PageReadResultSchema,
  type PageReadParams,
  type PageReadResult,
} from "@local-chrome-mcp/shared";
import type { ReadPageParams } from "./content/readPage.js";
import { sendToContent } from "./contentBridge.js";

/**
 * `page.read` (TSD-05 section 4). The content script builds the whole output. It gets the image
 * tier from here, because the header shows the scale and only the service worker knows the tier.
 */
export async function pageRead(params: PageReadParams): Promise<PageReadResult> {
  const stored = await chrome.storage.session.get("imageTier");
  const tier = ImageTierSchema.catch("standard").parse(stored["imageTier"]);
  const op: ReadPageParams = {
    filter: params.filter,
    depth: params.depth,
    refId: params.refId,
    maxChars: params.maxChars,
    tier,
  };
  return PageReadResultSchema.parse(await sendToContent(params.tabId, "page.read", op));
}
