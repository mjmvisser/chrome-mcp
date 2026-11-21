import {
  ImageTierSchema,
  PageFindResultSchema,
  PageReadResultSchema,
  type ImageTier,
  type PageFindParams,
  type PageFindResult,
  type PageReadParams,
  type PageReadResult,
} from "@local-chrome-mcp/shared";
import type { FindParams } from "./content/find.js";
import type { ReadPageParams } from "./content/readPage.js";
import { sendToContent } from "./contentBridge.js";

/** The image tier from the server `hello` (TSD-06 section 1.1). */
export async function storedTier(): Promise<ImageTier> {
  const stored = await chrome.storage.session.get("imageTier");
  return ImageTierSchema.catch("standard").parse(stored["imageTier"]);
}

/**
 * `page.read` (TSD-05 section 4). The content script builds the whole output. It gets the image
 * tier from here, because the header shows the scale and only the service worker knows the tier.
 */
export async function pageRead(params: PageReadParams): Promise<PageReadResult> {
  const op: ReadPageParams = {
    filter: params.filter,
    depth: params.depth,
    refId: params.refId,
    maxChars: params.maxChars,
    tier: await storedTier(),
  };
  return PageReadResultSchema.parse(await sendToContent(params.tabId, "page.read", op));
}

/** `page.find` (TSD-05 section 5). The content script converts boxes to screenshot px with the tier. */
export async function pageFind(params: PageFindParams): Promise<PageFindResult> {
  const op: FindParams = { query: params.query, limit: params.limit, tier: await storedTier() };
  return PageFindResultSchema.parse(await sendToContent(params.tabId, "page.find", op));
}
