import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ToolArgs } from "@local-chrome-mcp/shared";
import { encodeGif } from "../media/gif.js";
import { captureFrame, recorder } from "../media/recorder.js";
import type { DispatchContext, ToolHandler } from "./context.js";
import { errorResult, textResult } from "./format.js";

/** D-111: 1-100 characters from `A-Z a-z 0-9 . _ -`, not first `.`, ends in `.gif`. */
const FILENAME = /^(?!\.)[A-Za-z0-9._-]{1,100}$/;

export function filenameError(filename: string): string | undefined {
  if (FILENAME.test(filename) && /\.gif$/i.test(filename)) return undefined;
  return (
    `filename ${JSON.stringify(filename)} is not allowed: use 1-100 characters from ` +
    'A-Z a-z 0-9 . _ -, do not start with ".", and end in ".gif"'
  );
}

/** The default name `recording-<timestamp>.gif`. It passes the D-111 check. */
function defaultFilename(): string {
  return `recording-${new Date().toISOString().replace(/[:.]/g, "-")}.gif`;
}

async function exportGif(args: ToolArgs<"gif_creator">, ctx: DispatchContext) {
  const filename = args.filename ?? defaultFilename();
  const invalid = filenameError(filename);
  if (invalid) return errorResult("INVALID_ARGUMENT", invalid);
  // A copy: a recording that runs keeps its frames, and frames added during the export wait
  // for the next export (D-113). The dropped count belongs to the same copy.
  const frames = recorder.frames.slice();
  const dropped = recorder.dropped;
  if (frames.length === 0) {
    return errorResult(
      "INVALID_ARGUMENT",
      "nothing to export",
      "Call gif_creator with action start_recording first.",
    );
  }
  const gif = await encodeGif(frames, args.width ?? 800);
  const dir = join(ctx.env.config.dataDir, "recordings");
  const path = join(dir, filename);
  await mkdir(dir, { recursive: true });
  const replaced = existsSync(path);
  await writeFile(path, gif.bytes);
  let text =
    `Exported ${path}: frames=${frames.length} size=${gif.width}x${gif.height} ` +
    `bytes=${gif.bytes.length} dropped=${dropped}`;
  // D-112.
  if (replaced) text += "\nreplaced an existing file";
  return textResult(text);
}

/** `gif_creator` (TSD-02 section 3.14, TSD-03 section 5). */
export const gifCreator: ToolHandler<"gif_creator"> = async (args, ctx) => {
  switch (args.action) {
    case "start_recording": {
      const tabId = args.tabId as number;
      recorder.start(tabId, await captureFrame(ctx.env.bridge, tabId));
      return textResult(`Recording tabId ${tabId}: frames=1`);
    }
    case "stop_recording": {
      const was = recorder.recording;
      recorder.stop();
      const counts = `frames=${recorder.frames.length} dropped=${recorder.dropped}`;
      return textResult(
        was
          ? `Stopped recording tabId ${recorder.tabId}: ${counts}`
          : `No recording runs: ${counts}`,
      );
    }
    case "export":
      return exportGif(args, ctx);
  }
};
