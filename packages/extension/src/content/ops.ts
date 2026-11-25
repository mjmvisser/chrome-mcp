import { readPage, type ReadPageParams } from "./readPage.js";
import { pageText } from "./text.js";
import { formInput } from "./formInput.js";
import { find, type FindParams } from "./find.js";
import { focusDescribe } from "./focus.js";
import { hitTest, resolveRef, scrollToRef, viewport } from "./geom.js";
import { markTarget, unmarkTarget, upload } from "./upload.js";

/** One content script operation (TSD-05 section 2). Each DOM tool task adds one entry. */
export type Op = (params: unknown) => unknown;

export const ops: Record<string, Op> = {
  "page.read": (params) => readPage(params as ReadPageParams),
  "page.text": pageText,
  "page.formInput": formInput,
  "page.find": (params) => find(params as FindParams),
  "page.upload": upload,
  "upload.mark": markTarget,
  "upload.unmark": unmarkTarget,
  "geom.viewport": viewport,
  "geom.resolveRef": (params) => resolveRef(params as { ref: string }),
  "geom.hitTest": (params) => hitTest(params as { x: number; y: number; ref?: string }),
  "geom.scrollToRef": (params) => scrollToRef(params as { ref: string }),
  "focus.describe": focusDescribe,
};
