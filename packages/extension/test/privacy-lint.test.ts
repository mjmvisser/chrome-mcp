import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

// NFR-1 and the server stdout rule: the lint rules must reject these patterns.
const rootDir = fileURLToPath(new URL("../../..", import.meta.url));
const eslint = new ESLint({ cwd: rootDir });
// The first lint call loads the whole config and plugins, which takes seconds under load.
vi.setConfig({ testTimeout: 30_000 });

async function ruleIds(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${rootDir}${file}` });
  return (result?.messages ?? []).map((m) => m.ruleId ?? "fatal");
}

describe("privacy lint rules", () => {
  it.each([
    ['fetch("https://example.com");', "no-restricted-globals"],
    ['globalThis.fetch("/x");', "no-restricted-properties"],
    ["new XMLHttpRequest();", "no-restricted-globals"],
    ['new EventSource("/x");', "no-restricted-globals"],
    ['navigator.sendBeacon("/x");', "no-restricted-properties"],
    ['export const u = "https://example.com/a";', "no-restricted-syntax"],
    ["export const u = `wss://example.com/${1}`;", "no-restricted-syntax"],
    ['export const u = "http://localhost.example.com/";', "no-restricted-syntax"],
    ['export const u = "//cdn.example.com/x.js";', "no-restricted-syntax"],
    ["export const u = '<link href=\"https://fonts.example.com/css\">';", "no-restricted-syntax"],
  ])("rejects %s in the extension", async (code, rule) => {
    expect(await ruleIds(code, "packages/extension/src/probe.ts")).toContain(rule);
  });

  it.each(["tsx", "cts", "cjs"])("checks .%s files", async (ext) => {
    expect(await ruleIds('fetch("/x");', `packages/extension/src/probe.${ext}`)).toContain(
      "no-restricted-globals",
    );
  });

  it.each([
    ['fetch("https://example.com");', "no-restricted-globals"],
    ['import https from "node:https"; https.get("x");', "no-restricted-imports"],
    ['import net from "net"; net.connect(443);', "no-restricted-imports"],
  ])("rejects %s in the server", async (code, rule) => {
    expect(await ruleIds(code, "packages/mcp-server/src/probe.ts")).toContain(rule);
  });

  it("allows node:http in the server bridge", async () => {
    const code = 'import http from "node:http"; export const s = http.createServer();';
    expect(await ruleIds(code, "packages/mcp-server/src/bridge/probe.ts")).toEqual([]);
  });

  it.each([
    'export const u = "ws://127.0.0.1:18765";',
    'export const u = "http://localhost:3000/x";',
    'export const u = "http://[::1]/";',
    "export const u = `ws://127.0.0.1:${1}`;",
    'export const c = "a // b.c";',
  ])("accepts %s", async (code) => {
    expect(await ruleIds(code, "packages/extension/src/probe.ts")).toEqual([]);
  });

  it("accepts URL literals in tests", async () => {
    const code = 'export const u = "https://example.com/a";';
    expect(await ruleIds(code, "packages/shared/test/probe.test.ts")).toEqual([]);
  });
});

describe("server stdout lint rules", () => {
  it.each(["shared", "mcp-server"])("rejects console and process.stdout in %s", async (pkg) => {
    const file = `packages/${pkg}/src/probe.ts`;
    expect(await ruleIds('console.log("x");', file)).toContain("no-console");
    expect(await ruleIds('process.stdout.write("x");', file)).toContain("no-restricted-properties");
  });
});

describe("token CLI stdout exception", () => {
  it("allows process.stdout only in mcp-server/src/token.ts", async () => {
    const code = 'process.stdout.write("x");';
    expect(await ruleIds(code, "packages/mcp-server/src/token.ts")).toEqual([]);
    expect(await ruleIds(code, "packages/mcp-server/src/other.ts")).toContain(
      "no-restricted-properties",
    );
  });

  it("keeps the other rules for token.ts", async () => {
    expect(await ruleIds('console.log("x");', "packages/mcp-server/src/token.ts")).toContain(
      "no-console",
    );
  });
});

describe("dependency lint rules", () => {
  it("rejects a dev dependency in server src", async () => {
    const code = 'import { Client } from "@modelcontextprotocol/client"; export { Client };';
    expect(await ruleIds(code, "packages/mcp-server/src/probe.ts")).toContain(
      "import/no-extraneous-dependencies",
    );
  });
});
