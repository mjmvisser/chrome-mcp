import {
  methodTimeoutMs,
  PageUploadResultSchema,
  UploadPathResultSchema,
  type ToolArgs,
  type UploadFile,
} from "@local-chrome-mcp/shared";
import { BridgeError } from "../bridge/BridgeError.js";
import { screenshots } from "../media/screenshots.js";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** The largest decoded file that `upload_image` sends (TSD-02 section 3.9). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Image types by filename extension (D-110). */
const TYPE_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  avif: "image/avif",
};

/** The extension of the default filename by type. Other types get `bin`. */
const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/avif": "avif",
};

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function invalid(message: string): BridgeError {
  return new BridgeError("INVALID_ARGUMENT", message);
}

/** The type for the extension of `filename`, or undefined for an unknown extension. */
export function typeFromFilename(filename: string): string | undefined {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return undefined;
  return TYPE_BY_EXTENSION[filename.slice(dot + 1).toLowerCase()];
}

/** PNG, JPEG, GIF, or WebP from the first bytes of the file, else undefined (D-110). */
export function sniffType(bytes: Uint8Array): string | undefined {
  const ascii = (start: number, end: number): string =>
    String.fromCharCode(...bytes.subarray(start, end));
  if (bytes[0] === 0x89 && ascii(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return undefined;
}

/** The decoded size of a valid base64 string, without decoding it. */
export function decodedSize(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

function checkSize(bytes: number): void {
  if (bytes > MAX_UPLOAD_BYTES) {
    throw invalid(
      `The file has ${bytes} bytes. upload_image takes at most 25 MiB (26214400 bytes).`,
    );
  }
}

/**
 * The file of a `base64` source (D-110). A missing `mimeType` comes from the `filename`
 * extension, then from the first bytes. Throws `INVALID_ARGUMENT`.
 */
export function fileFromBase64(base64: string, mimeType?: string, filename?: string): UploadFile {
  if (base64.length % 4 !== 0 || !BASE64.test(base64)) {
    throw invalid("base64 is not valid base64. Send the bytes only, without a data: URL prefix.");
  }
  checkSize(decodedSize(base64));
  // 16 characters decode to 12 bytes, enough for the WebP signature.
  const type =
    mimeType ??
    (filename !== undefined ? typeFromFilename(filename) : undefined) ??
    sniffType(Buffer.from(base64.slice(0, 16), "base64"));
  if (type === undefined) {
    throw invalid(
      "Cannot tell the type of the file from the filename or from its first bytes. Give mimeType.",
    );
  }
  return { name: filename ?? `upload.${EXTENSION_BY_TYPE[type] ?? "bin"}`, mimeType: type, base64 };
}

/** The file of an `imageId` source from the screenshot store (TSD-03 section 4). */
export function fileFromImageId(imageId: string, filename?: string): UploadFile {
  const image = screenshots.get(imageId);
  if (!image) {
    throw invalid(`imageId expired: ${imageId}. Take a new screenshot with computer.`);
  }
  checkSize(decodedSize(image.base64));
  return {
    name: filename ?? `${imageId}.${EXTENSION_BY_TYPE[image.mimeType] ?? "bin"}`,
    mimeType: image.mimeType,
    base64: image.base64,
  };
}

function fileOf(args: ToolArgs<"upload_image">): UploadFile {
  if (args.filename === "") throw invalid("filename is empty. Give a name or leave it out.");
  if (args.base64 === "") throw invalid("base64 is empty. Send the bytes of the file.");
  if (args.base64 !== undefined && args.mimeType === "") {
    throw invalid("mimeType is empty. Give a type or leave it out.");
  }
  if (args.imageId !== undefined) return fileFromImageId(args.imageId, args.filename);
  return fileFromBase64(args.base64 ?? "", args.mimeType, args.filename);
}

/**
 * TSD-02 section 3.9. The dispatcher has checked that the call has exactly one source and one
 * target, and that `path` comes with `ref`.
 */
export const uploadImage: ToolHandler<"upload_image"> = async (args, ctx) => {
  const { tabId, ref, coordinate, path } = args;
  if (path !== undefined && ref !== undefined) {
    const raw = await ctx.env.bridge?.request(
      "upload.path",
      { tabId, ref, path },
      { timeoutMs: methodTimeoutMs("upload.path") },
    );
    const result = UploadPathResultSchema.parse(raw);
    return textResult(`Uploaded ${path} to file input ${result.target}`);
  }
  const file = fileOf(args);
  const raw = await ctx.env.bridge?.request(
    "page.upload",
    { tabId, ...(ref !== undefined ? { ref } : { coordinate }), files: [file] },
    { timeoutMs: methodTimeoutMs("page.upload") },
  );
  const result = PageUploadResultSchema.parse(raw);
  const bytes = decodedSize(file.base64);
  const what = `${file.name} (${file.mimeType}, ${bytes} bytes)`;
  let text =
    result.mode === "input"
      ? `Uploaded ${what} to file input ${result.target}`
      : `Dropped ${what} on ${result.target}`;
  if (result.warning !== undefined) text += `\nwarning: ${result.warning}`;
  return textResult(text);
};
