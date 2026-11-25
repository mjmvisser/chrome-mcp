import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyDomains, planSet } from "../src/plan.js";

const allowlist = { allowlistMode: "allowlist" as const, allowlist: ["localhost", "127.0.0.1"] };

describe("classifyDomains", () => {
  it("marks covered patterns allowed, others blocked, invalid ones rejected", () => {
    expect(
      classifyDomains(["localhost:5173", "blocked.test", "com", "*.app.localhost"], allowlist),
    ).toEqual([
      { pattern: "localhost:5173", status: "allowed" },
      { pattern: "blocked.test", status: "blocked" },
      {
        pattern: "com",
        status: "rejected",
        reason: '"com" has one label. Use a full domain name.',
      },
      { pattern: "*.app.localhost", status: "allowed" },
    ]);
  });

  it("all mode: every valid pattern is allowed; invalid ones stay rejected", () => {
    const checks = classifyDomains(["blocked.test", "github.io"], {
      allowlistMode: "all",
      allowlist: [],
    });
    expect(checks.map((c) => c.status)).toEqual(["allowed", "rejected"]);
  });
});

describe("plan.set", () => {
  let session: Record<string, unknown>;
  let local: Record<string, unknown>;

  beforeEach(() => {
    session = {};
    local = {};
    vi.stubGlobal("chrome", {
      storage: {
        session: {
          set: vi.fn((items: Record<string, unknown>) => {
            Object.assign(session, items);
            return Promise.resolve();
          }),
        },
        local: {
          get: vi.fn((key: string) => Promise.resolve(key in local ? { [key]: local[key] } : {})),
        },
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores the plan and returns the blocked domains; it changes no settings", async () => {
    const plan = {
      title: "T",
      steps: [{ description: "a", status: "pending" as const }],
      domains: ["localhost", "blocked.test", "com"],
    };
    expect(await planSet({ plan })).toEqual({ blockedDomains: ["blocked.test"] });
    expect(session["plan"]).toEqual(plan);
    expect(local).toEqual({});
  });

  it("uses the stored allowlist", async () => {
    local["settings"] = { allowlistMode: "allowlist", allowlist: ["blocked.test"] };
    const plan = {
      steps: [{ description: "a", status: "done" as const }],
      domains: ["blocked.test", "localhost"],
    };
    expect(await planSet({ plan })).toEqual({ blockedDomains: ["localhost"] });
  });
});
