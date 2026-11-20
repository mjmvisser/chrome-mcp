import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../dist/token.js", import.meta.url));
let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "lbm-token-"));
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

function run(extra: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    LOCAL_BROWSER_MCP_DATA_DIR: dataDir,
    ...extra,
  };
  if (!("LOCAL_BROWSER_MCP_TOKEN" in extra)) delete env.LOCAL_BROWSER_MCP_TOKEN;
  const r = spawnSync(process.execPath, [script], { env, encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe("npm run token", () => {
  it("creates the file and prints the token", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
    const token = r.stdout.trim();
    const file = join(dataDir, "token");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8").trim()).toBe(token);
    expect(r.stderr).toContain(file);
    expect(r.stderr).not.toContain(token);
  });

  it("prints the same token on a second run without a creation message", () => {
    const first = run();
    const second = run();
    expect(second.status).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    expect(second.stderr).toBe("");
  });

  it("prints a valid token from the environment", () => {
    const token = "a".repeat(43);
    const r = run({ LOCAL_BROWSER_MCP_TOKEN: token });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${token}\n`);
  });

  it("fails on an invalid environment token", () => {
    const r = run({ LOCAL_BROWSER_MCP_TOKEN: "${LOCAL_BROWSER_MCP_TOKEN}" });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("LOCAL_BROWSER_MCP_TOKEN is not 43 base64url");
  });
});
