// `upload_image` in the page (TSD-05 section 8, D-004) and the target mark of the path
// variant (TSD-06 section 8).
import type { PageUploadResult, UploadFile } from "@local-chrome-mcp/shared";
import { describe } from "./describe.js";
import { ContentError } from "./error.js";
import { deepElementFromPoint } from "./geom.js";
import { refFor, resolve } from "./refs.js";

export interface UploadOpParams {
  ref?: string;
  /** The drop point in CSS px. The service worker converts it from screenshot px. */
  point?: { x: number; y: number };
  files: UploadFile[];
}

/** The attribute that marks the file input of the path variant for `DOM.querySelector`. */
const TARGET_ATTRIBUTE = "data-lcm-target";

/**
 * The marked file input of each nonce. `upload.unmark` uses it, because `querySelectorAll`
 * does not search shadow roots.
 */
const marked = new Map<string, Element>();

function invalid(message: string): ContentError {
  return new ContentError("INVALID_ARGUMENT", message);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isFileInput(el: Element): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.type === "file";
}

/**
 * True if the file matches one token of an `accept` value: an extension (`.png`), a type with
 * a wildcard subtype (`image/*`), or a full type (`image/png`). An empty value accepts all.
 */
export function acceptMatches(accept: string, file: { name: string; mimeType: string }): boolean {
  const tokens = accept
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token !== "");
  if (tokens.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.mimeType.toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith(".")) return name.endsWith(token);
    if (token.endsWith("/*")) return type.startsWith(token.slice(0, -1));
    return type === token;
  });
}

/** The warning for the files that do not match `accept`, or undefined if all match. */
function acceptWarning(input: HTMLInputElement, files: UploadFile[]): string | undefined {
  const misses = files.filter((file) => !acceptMatches(input.accept, file));
  if (misses.length === 0) return undefined;
  const listed = misses.map((file) => `${file.name} (${file.mimeType})`).join(", ");
  return `the file input accepts ${JSON.stringify(input.accept)}, and ${listed} does not match`;
}

function setFiles(input: HTMLInputElement, dt: DataTransfer): void {
  input.files = dt.files;
  // D-115: `input` is composed, as the native event is. The native `change` is not composed.
  input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function drop(target: Element, dt: DataTransfer, x: number, y: number): void {
  for (const type of ["dragenter", "dragover", "drop"]) {
    target.dispatchEvent(
      new DragEvent(type, {
        dataTransfer: dt,
        bubbles: true,
        cancelable: true,
        // D-115: a listener on a shadow host or on the document gets the drop.
        composed: true,
        clientX: x,
        clientY: y,
      }),
    );
  }
}

/** `page.upload` (TSD-05 section 8). */
export function upload(params: unknown): PageUploadResult {
  const { ref, point, files } = params as UploadOpParams;
  let target: Element;
  if (ref !== undefined) {
    target = resolve(ref);
  } else if (point) {
    // D-132: the deep hit test goes into open shadow roots, as `geom.hitTest` does.
    const hit = deepElementFromPoint(point.x, point.y);
    if (!hit) throw invalid("No element is at the drop point.");
    target = hit;
  } else {
    throw invalid("page.upload needs ref or point.");
  }
  const name = `${describe(target)} [${refFor(target)}]`;
  const dt = new DataTransfer();
  for (const file of files) {
    dt.items.add(new File([base64ToBytes(file.base64)], file.name, { type: file.mimeType }));
  }

  // A coordinate is always a drop target (TSD-05 section 8).
  if (ref !== undefined && isFileInput(target)) {
    if (!target.multiple && files.length > 1) {
      throw invalid(`[${ref}] ${describe(target)} takes one file, and ${files.length} were given.`);
    }
    const warning = acceptWarning(target, files);
    setFiles(target, dt);
    return { target: name, fileCount: files.length, mode: "input", ...(warning && { warning }) };
  }
  let x: number;
  let y: number;
  if (point) {
    ({ x, y } = point);
  } else {
    const rect = target.getBoundingClientRect();
    x = rect.x + rect.width / 2;
    y = rect.y + rect.height / 2;
  }
  drop(target, dt, x, y);
  return { target: name, fileCount: files.length, mode: "drop" };
}

/**
 * `upload.mark`: set the target attribute on the file input of `ref` (TSD-06 section 8, step 2).
 * Returns `<role> "<name>" [ref_N]` and the selector of the mark. Any other element is
 * `INVALID_ARGUMENT`.
 */
export function markTarget(params: unknown): { target: string; selector: string } {
  const { ref, nonce } = params as { ref: string; nonce: string };
  const el = resolve(ref);
  if (!isFileInput(el)) {
    throw invalid(
      `[${ref}] ${describe(el)} is not an input[type=file]. upload_image with path needs a file input; use imageId or base64 to drop on other elements.`,
    );
  }
  el.setAttribute(TARGET_ATTRIBUTE, nonce);
  marked.set(nonce, el);
  return { target: `${describe(el)} [${ref}]`, selector: `[${TARGET_ATTRIBUTE}="${nonce}"]` };
}

/** `upload.unmark`: remove the target attribute (TSD-06 section 8, step 5). */
export function unmarkTarget(params: unknown): null {
  const { nonce } = params as { nonce: string };
  const el = marked.get(nonce);
  marked.delete(nonce);
  if (el?.getAttribute(TARGET_ATTRIBUTE) === nonce) el.removeAttribute(TARGET_ATTRIBUTE);
  return null;
}
