import { build, context } from "esbuild";
import { deflateSync, crc32 } from "node:zlib";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = `${root}dist`;
const watch = process.argv.includes("--watch");

// The content script compares this id with the one in the page, so a reloaded
// extension replaces an older content script (TSD-04 section 9).
const buildId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const entries = [
  { entry: "src/background.ts", format: "esm" },
  { entry: "src/popup.ts", format: "esm" },
  { entry: "src/options.ts", format: "esm" },
  { entry: "src/blocked.ts", format: "esm" },
  {
    entry: { in: "src/content/index.ts", out: "content" },
    format: "iife",
    define: { __LCM_BUILD_ID__: JSON.stringify(buildId) },
  },
];

const common = {
  absWorkingDir: root,
  outdir: "dist",
  bundle: true,
  target: "chrome120",
  platform: "browser",
  sourcemap: false,
  logLevel: "info",
};

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// Square icon: blue background, white diamond.
function png(size) {
  const bg = [0x1f, 0x6f, 0xeb];
  const fg = [0xff, 0xff, 0xff];
  const half = size / 2;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    for (let x = 0; x < size; x++) {
      const inside = Math.abs(x + 0.5 - half) + Math.abs(y + 0.5 - half) <= size * 0.35;
      const c = inside ? fg : bg;
      raw[row + 1 + x * 3] = c[0];
      raw[row + 2 + x * 3] = c[1];
      raw[row + 3 + x * 3] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function copyStatic() {
  await cp(`${root}static`, dist, { recursive: true });
  await mkdir(`${dist}/icons`, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    await writeFile(`${dist}/icons/${size}.png`, png(size));
  }
}

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await copyStatic();

const configs = entries.map(({ entry, ...rest }) => ({ ...common, entryPoints: [entry], ...rest }));
if (watch) {
  const contexts = await Promise.all(configs.map((c) => context(c)));
  await Promise.all(contexts.map((c) => c.watch()));
  console.error("watching src/ for changes");
} else {
  await Promise.all(configs.map((c) => build(c)));
}
