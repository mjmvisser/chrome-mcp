import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, openMcpTab, refOf, test } from "./harness.js";

/** Number of image descriptors in a GIF. Walks the blocks after the global color table. */
function gifFrameCount(buf: Buffer): number {
  expect(buf.toString("ascii", 0, 6)).toBe("GIF89a");
  const packed = buf[10] ?? 0;
  let pos = 13 + (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0);
  const skipSubBlocks = (): void => {
    while ((buf[pos] ?? 0) !== 0) pos += (buf[pos] ?? 0) + 1;
    pos++;
  };
  let frames = 0;
  for (;;) {
    const block = buf[pos++];
    if (block === 0x3b) return frames;
    if (block === 0x21) {
      pos++; // extension label
      skipSubBlocks();
    } else if (block === 0x2c) {
      frames++;
      const local = buf[pos + 8] ?? 0;
      pos += 9 + (local & 0x80 ? 3 * 2 ** ((local & 7) + 1) : 0) + 1;
      skipSubBlocks();
    } else {
      throw new Error(`unexpected block 0x${block?.toString(16)} at ${pos - 1}`);
    }
  }
}

test("GF-1: record three clicks and export a GIF to the data directory", async ({ harness }) => {
  const tabId = await openMcpTab(harness, "input.html");
  const tree = await harness.callTool("read_page", { tabId, filter: "all" });
  const ref = refOf(tree.text, /button "Count"/);

  const started = await harness.callTool("gif_creator", { action: "start_recording", tabId });
  expect(started.text).toBe(`Recording tabId ${tabId}: frames=1`);
  for (let i = 0; i < 3; i++) {
    const click = await harness.callTool("computer", { tabId, action: "left_click", ref });
    expect(click.isError, click.text).toBe(false);
  }
  const stopped = await harness.callTool("gif_creator", { action: "stop_recording" });
  expect(stopped.text).toBe(`Stopped recording tabId ${tabId}: frames=4 dropped=0`);

  const exported = await harness.callTool("gif_creator", {
    action: "export",
    filename: "gf-1.gif",
  });
  expect(exported.isError, exported.text).toBe(false);
  const path = join(harness.dataDir, "recordings", "gf-1.gif");
  expect(exported.text).toMatch(
    new RegExp(`^Exported ${path.replace(/[.\\]/g, "\\$&")}: frames=4 size=\\d+x\\d+ `),
  );
  const gif = await readFile(path);
  expect(gifFrameCount(gif)).toBeGreaterThanOrEqual(4);
  expect(gif.length).toBeLessThan(5 * 1024 * 1024);
});
