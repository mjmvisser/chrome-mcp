import { describe, expect, it, vi } from "vitest";
import { screenshots } from "../src/media/screenshots.js";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";
import {
  decodedSize,
  fileFromBase64,
  MAX_UPLOAD_BYTES,
  sniffType,
  typeFromFilename,
  uploadImage,
} from "../src/tools/uploadImage.js";

function ctxWith(result: unknown): { ctx: DispatchContext; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(() => Promise.resolve(result));
  const ctx = {
    depth: 0,
    signal: new AbortController().signal,
    env: {
      config: { token: { ok: true }, connectGraceMs: 0 },
      log: { error: vi.fn() },
      bridge: { request, waitReady: vi.fn(() => Promise.resolve()) },
    },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";
const b64 = (bytes: number[] | string): string =>
  Buffer.from(typeof bytes === "string" ? bytes : Uint8Array.from(bytes)).toString("base64");

const PNG = b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = b64([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF = b64("GIF89a\x01\x00");
const WEBP = b64("RIFF\x24\x00\x00\x00WEBPVP8 ");

const inputResult = { target: 'button "Choose file" [ref_3]', fileCount: 1, mode: "input" };

describe("upload_image mimeType inference (D-110)", () => {
  it("takes the type from the filename extension, in any case", () => {
    expect(typeFromFilename("shot.PNG")).toBe("image/png");
    expect(typeFromFilename("a.b.jpeg")).toBe("image/jpeg");
    expect(typeFromFilename("photo.jpg")).toBe("image/jpeg");
    expect(typeFromFilename("noext")).toBeUndefined();
    expect(typeFromFilename("doc.xyz")).toBeUndefined();
  });

  it("detects PNG, JPEG, GIF, and WebP from the first bytes", () => {
    expect(sniffType(Buffer.from(PNG, "base64"))).toBe("image/png");
    expect(sniffType(Buffer.from(JPEG, "base64"))).toBe("image/jpeg");
    expect(sniffType(Buffer.from(GIF, "base64"))).toBe("image/gif");
    expect(sniffType(Buffer.from(WEBP, "base64"))).toBe("image/webp");
    expect(sniffType(Buffer.from("hello world!"))).toBeUndefined();
    expect(sniffType(new Uint8Array())).toBeUndefined();
  });

  it("uses mimeType first, then the filename, then the bytes", () => {
    expect(fileFromBase64(PNG, "image/x-test", "a.gif").mimeType).toBe("image/x-test");
    expect(fileFromBase64(PNG, undefined, "a.gif").mimeType).toBe("image/gif");
    expect(fileFromBase64(PNG, undefined, "a.unknown").mimeType).toBe("image/png");
    expect(fileFromBase64(WEBP)).toEqual({
      name: "upload.webp",
      mimeType: "image/webp",
      base64: WEBP,
    });
  });

  it("names the file upload.<ext>, and upload.bin for a type without an extension", () => {
    expect(fileFromBase64(JPEG).name).toBe("upload.jpg");
    expect(fileFromBase64(b64("plain"), "text/plain").name).toBe("upload.bin");
    expect(fileFromBase64(JPEG, undefined, "mine.dat").name).toBe("mine.dat");
  });

  it("fails with INVALID_ARGUMENT and asks for mimeType when both methods fail", async () => {
    const { ctx, request } = ctxWith(inputResult);
    const result = await dispatch(
      "upload_image",
      { tabId: 1, base64: b64("hello world!"), filename: "notes", ref: "ref_3" },
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*Give mimeType\./);
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects an empty base64, mimeType, or filename with INVALID_ARGUMENT before the bridge", async () => {
    const { ctx, request } = ctxWith(inputResult);
    const imageId = screenshots.add({
      tabId: 1,
      mimeType: "image/png",
      base64: PNG,
      width: 10,
      height: 10,
      scale: 1,
      createdAt: 0,
    });
    const empty = await dispatch(
      "upload_image",
      { tabId: 1, base64: "", mimeType: "image/png", ref: "ref_3" },
      ctx,
    );
    expect(text(empty)).toMatch(/^INVALID_ARGUMENT: base64 is empty\./);
    for (const source of [{ base64: PNG }, { imageId }]) {
      const result = await dispatch(
        "upload_image",
        { tabId: 1, ...source, filename: "", ref: "ref_3" },
        ctx,
      );
      expect(text(result), JSON.stringify(source)).toMatch(
        /^INVALID_ARGUMENT: filename is empty\./,
      );
    }
    const noType = await dispatch(
      "upload_image",
      { tabId: 1, base64: PNG, mimeType: "", ref: "ref_3" },
      ctx,
    );
    expect(text(noType)).toMatch(/^INVALID_ARGUMENT: mimeType is empty\./);
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects base64 that is not valid", () => {
    expect(() => fileFromBase64("data:image/png;base64,AAAA")).toThrow(/not valid base64/);
    expect(() => fileFromBase64("AAA")).toThrow(/not valid base64/);
  });
});

describe("upload_image size limit", () => {
  it("computes the decoded size from the base64 length", () => {
    for (const n of [0, 1, 2, 3, 4, 100]) {
      expect(decodedSize(Buffer.alloc(n).toString("base64"))).toBe(n);
    }
  });

  it("accepts 25 MiB and rejects one byte more", () => {
    const max = Buffer.alloc(MAX_UPLOAD_BYTES).toString("base64");
    expect(fileFromBase64(max, "image/png").base64).toBe(max);
    const over = Buffer.alloc(MAX_UPLOAD_BYTES + 1).toString("base64");
    expect(() => fileFromBase64(over, "image/png")).toThrow(/at most 25 MiB/);
  });
});

describe("upload_image sources and targets", () => {
  it("MS-10: two sources give INVALID_ARGUMENT before the bridge", async () => {
    const { ctx, request } = ctxWith(inputResult);
    const result = await dispatch(
      "upload_image",
      { tabId: 1, imageId: "img_1", path: "/a.png", ref: "ref_1" },
      ctx,
    );
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: .*exactly one source/);
    expect(request).not.toHaveBeenCalled();
  });

  it("gives INVALID_ARGUMENT for no target, two targets, and path with coordinate", async () => {
    const { ctx } = ctxWith(inputResult);
    const cases = [
      { tabId: 1, base64: PNG },
      { tabId: 1, base64: PNG, ref: "ref_1", coordinate: [1, 2] },
      { tabId: 1, path: "/a.png", coordinate: [1, 2] },
    ];
    for (const args of cases) {
      expect(text(await dispatch("upload_image", args, ctx))).toMatch(/^INVALID_ARGUMENT: /);
    }
  });

  it("gives INVALID_ARGUMENT: imageId expired for an evicted or unknown imageId", async () => {
    const { ctx, request } = ctxWith(inputResult);
    const result = await dispatch(
      "upload_image",
      { tabId: 1, imageId: "img_999999", ref: "ref_3" },
      ctx,
    );
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: imageId expired: img_999999\./);
    expect(request).not.toHaveBeenCalled();
  });

  it("sends a stored image as <imageId>.<ext> with its stored type", async () => {
    const imageId = screenshots.add({
      tabId: 1,
      mimeType: "image/jpeg",
      base64: JPEG,
      width: 10,
      height: 10,
      scale: 1,
      createdAt: 0,
    });
    const { ctx, request } = ctxWith(inputResult);
    const result = await uploadImage({ tabId: 1, imageId, ref: "ref_3" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "page.upload",
      {
        tabId: 1,
        ref: "ref_3",
        files: [{ name: `${imageId}.jpg`, mimeType: "image/jpeg", base64: JPEG }],
      },
      { timeoutMs: 20_000 },
    );
    expect(text(result)).toBe(
      `Uploaded ${imageId}.jpg (image/jpeg, 6 bytes) to file input button "Choose file" [ref_3]`,
    );
  });

  it("sends a drop on a coordinate and shows the accept warning", async () => {
    const { ctx, request } = ctxWith({
      target: 'generic "Drop files here" [ref_7]',
      fileCount: 1,
      mode: "drop",
      warning: "w",
    });
    const result = await uploadImage({ tabId: 2, base64: PNG, coordinate: [5, 6] }, ctx);
    expect(request).toHaveBeenCalledWith(
      "page.upload",
      {
        tabId: 2,
        coordinate: [5, 6],
        files: [{ name: "upload.png", mimeType: "image/png", base64: PNG }],
      },
      { timeoutMs: 20_000 },
    );
    expect(text(result)).toBe(
      'Dropped upload.png (image/png, 12 bytes) on generic "Drop files here" [ref_7]\nwarning: w',
    );
  });

  it("sends a host path as upload.path with a 10 s timeout", async () => {
    const { ctx, request } = ctxWith({ target: 'button "Choose file" [ref_3]' });
    const result = await uploadImage({ tabId: 4, path: "/Users/a/b.png", ref: "ref_3" }, ctx);
    expect(request).toHaveBeenCalledWith(
      "upload.path",
      { tabId: 4, ref: "ref_3", path: "/Users/a/b.png" },
      { timeoutMs: 10_000 },
    );
    expect(text(result)).toBe('Uploaded /Users/a/b.png to file input button "Choose file" [ref_3]');
  });
});
