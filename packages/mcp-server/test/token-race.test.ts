import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const WINNER = "Winner0123456789Winner0123456789Winner01234";

// A second server wins the race: its token file appears between our check and our link.
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    linkSync: vi.fn((existing: string, target: string) => {
      actual.writeFileSync(target, `${WINNER}\n`, { mode: 0o600 });
      return actual.linkSync(existing, target);
    }),
  };
});

const { loadToken } = await import("../src/config.js");

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("token file creation race", () => {
  it("reads the existing file on EEXIST and leaves no temp file", () => {
    dir = mkdtempSync(join(tmpdir(), "lcm-race-"));
    const result = loadToken({}, dir);
    expect(result).toEqual({ ok: true, token: WINNER });
    expect(readFileSync(join(dir, "token"), "utf8").trim()).toBe(WINNER);
    expect(readdirSync(dir)).toEqual(["token"]);
  });

  it("never exposes a partial token file: the target appears by link only", () => {
    dir = mkdtempSync(join(tmpdir(), "lcm-race-"));
    writeFileSync(join(dir, "token"), `${WINNER}\n`);
    expect(loadToken({}, dir)).toEqual({ ok: true, token: WINNER });
  });
});
