import { ESLint } from "eslint";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// NFR-1: the lint rules must reject network calls and remote URL literals.
const rootDir = fileURLToPath(new URL("../../..", import.meta.url));
const eslint = new ESLint({ cwd: rootDir });

async function ruleIds(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${rootDir}${file}` });
  return (result?.messages ?? []).map((m) => m.ruleId ?? "fatal");
}

describe("privacy lint rules", () => {
  it.each([
    ['fetch("https://example.com");', "no-restricted-globals"],
    ['globalThis.fetch("/x");', "no-restricted-properties"],
    ["new XMLHttpRequest();", "no-restricted-globals"],
    ['export const u = "https://example.com/a";', "no-restricted-syntax"],
    ["export const u = `wss://example.com/${1}`;", "no-restricted-syntax"],
    ['export const u = "http://localhost.example.com/";', "no-restricted-syntax"],
  ])("rejects %s in the extension", async (code, rule) => {
    expect(await ruleIds(code, "packages/extension/src/probe.ts")).toContain(rule);
  });

  it("rejects fetch in the server", async () => {
    expect(
      await ruleIds('fetch("https://example.com");', "packages/mcp-server/src/probe.ts"),
    ).toContain("no-restricted-globals");
  });

  it.each([
    'export const u = "ws://127.0.0.1:18765";',
    'export const u = "http://localhost:3000/x";',
    'export const u = "http://[::1]/";',
  ])("accepts %s", async (code) => {
    expect(await ruleIds(code, "packages/extension/src/probe.ts")).toEqual([]);
  });
});
