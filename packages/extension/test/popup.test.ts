import { describe, expect, it } from "vitest";
import { TOKEN_REGEX } from "@local-chrome-mcp/shared";
import { MAX_ALLOWLIST_PATTERNS, validatePattern } from "@local-chrome-mcp/shared";
import { DEFAULT_SETTINGS, type Settings } from "../src/settings.js";
import {
  addPattern,
  allowAnyTabPatch,
  allowlistRows,
  createPermissionWriter,
  DUPLICATE_PATTERN_TEXT,
  LIMIT_PATTERN_TEXT,
  type PermissionEdit,
  modePatch,
  removePattern,
  generateToken,
  isPopupMessage,
  parsePopupMessage,
  parsePort,
  planView,
  statusView,
  tokenCommand,
  tokenError,
  TOKEN_INVALID_TEXT,
} from "../src/popupModel.js";
import { PROTOCOL_MISMATCH_TEXT, REPLACED_TEXT } from "../src/connection.js";

describe("generateToken", () => {
  it("makes 43 base64url characters", () => {
    for (let i = 0; i < 20; i++) expect(generateToken()).toMatch(TOKEN_REGEX);
  });
  it("encodes all-0xff bytes without padding or + and /", () => {
    const token = generateToken((b) => void b.fill(0xff));
    expect(token).toBe("_".repeat(42) + "8");
    expect(token).toHaveLength(43);
  });
  it("makes different tokens", () => {
    expect(generateToken()).not.toBe(generateToken());
  });
});

describe("validation", () => {
  it("accepts ports 1 to 65535", () => {
    expect(parsePort("1")).toBe(1);
    expect(parsePort(" 18765 ")).toBe(18765);
    expect(parsePort("65535")).toBe(65535);
  });
  it("rejects bad ports", () => {
    for (const bad of ["", "0", "65536", "1.5", "-1", "abc", "1e3", "123456"]) {
      expect(parsePort(bad)).toBeUndefined();
    }
  });
  it("checks the token", () => {
    expect(tokenError("")).toBeUndefined();
    expect(tokenError("a".repeat(43))).toBeUndefined();
    expect(tokenError("short")).toBe(TOKEN_INVALID_TEXT);
    expect(tokenError("a".repeat(42) + "+")).toBe(TOKEN_INVALID_TEXT);
  });
});

describe("statusView", () => {
  it("shows the no-token state", () => {
    const v = statusView(undefined, false);
    expect(v.dot).toBe("gray");
    expect(v.text).toContain("paste the token");
  });
  it("shows connected details", () => {
    const v = statusView(
      { state: "connected", sessionLabel: "Claude Code", serverVersion: "0.1.0" },
      true,
    );
    expect(v).toMatchObject({ dot: "green", text: "Connected", sessionLabel: "Claude Code" });
    expect(v.serverVersion).toBe("0.1.0");
  });
  it("shows the 4002 and 4003 texts", () => {
    expect(statusView({ state: "error", lastError: PROTOCOL_MISMATCH_TEXT }, true).lastError).toBe(
      "Protocol mismatch: rebuild the extension or the server",
    );
    const replaced = statusView({ state: "error", lastError: REPLACED_TEXT }, true);
    expect(replaced).toMatchObject({ dot: "red", lastError: "Another browser profile connected" });
  });
  it("maps the other states", () => {
    expect(statusView({ state: "connecting" }, true).dot).toBe("yellow");
    expect(statusView({ state: "handshaking" }, true).dot).toBe("yellow");
    expect(statusView({ state: "disconnected" }, true)).toMatchObject({
      dot: "gray",
      text: "Not connected",
    });
    expect(statusView(undefined, true).text).toBe("Not connected");
    const err = statusView({ state: "error", lastError: "boom" }, true);
    expect(err).toMatchObject({ dot: "red", text: "Error", lastError: "boom" });
  });
});

describe("tokenCommand", () => {
  it("writes the token with mode 0600", () => {
    const token = "a".repeat(43);
    const cmd = tokenCommand(token);
    expect(cmd).toContain(token);
    expect(cmd).toContain(".local-chrome-mcp/token");
    expect(cmd).toContain("umask 077");
    expect(cmd).toContain("chmod 600");
  });
});

describe("isPopupMessage", () => {
  it("accepts the two messages only", () => {
    expect(isPopupMessage({ type: "popup-open" })).toBe(true);
    expect(isPopupMessage({ type: "popup-reconnect" })).toBe(true);
    expect(isPopupMessage({ type: "other" })).toBe(false);
    expect(isPopupMessage(null)).toBe(false);
  });
});

describe("parsePopupMessage", () => {
  const msg = { type: "popup-open" };
  it("accepts a message from an extension page", () => {
    expect(parsePopupMessage(msg, { id: "me" }, "me")).toEqual(msg);
  });
  it("rejects a message from a content script (sender.tab)", () => {
    expect(parsePopupMessage(msg, { id: "me", tab: { id: 1 } }, "me")).toBeNull();
  });
  it("rejects a message from another extension", () => {
    expect(parsePopupMessage(msg, { id: "other" }, "me")).toBeNull();
    expect(parsePopupMessage(msg, {}, "me")).toBeNull();
  });
  it("rejects an unknown message", () => {
    expect(parsePopupMessage({ type: "x" }, { id: "me" }, "me")).toBeNull();
  });
});

describe("permissions model", () => {
  const base = ["localhost", "127.0.0.1"];
  it("adds a valid pattern, trimmed", () => {
    expect(addPattern(base, "  example.com ")).toEqual({
      ok: true,
      allowlist: [...base, "example.com"],
    });
  });
  it("rejects public suffixes and one-label hosts with the reason", () => {
    for (const bad of ["com", "co.uk", "foo", "github.io"]) {
      const expected = validatePattern(bad);
      expect(expected.ok).toBe(false);
      const r = addPattern(base, bad);
      expect(r.ok).toBe(false);
      if (!r.ok && !expected.ok) expect(r.reason).toBe(expected.reason);
    }
  });
  it("rejects a duplicate after trimming and lowercasing", () => {
    expect(addPattern(["example.com"], " EXAMPLE.com ")).toEqual({
      ok: false,
      reason: DUPLICATE_PATTERN_TEXT,
    });
  });
  it("rejects an add when the list holds the limit of patterns", () => {
    const full = Array.from({ length: MAX_ALLOWLIST_PATTERNS }, (_, i) => `h${i}.example.com`);
    expect(addPattern(full, "new.example.com")).toEqual({ ok: false, reason: LIMIT_PATTERN_TEXT });
    expect(addPattern(full.slice(1), "new.example.com").ok).toBe(true);
  });
  it("removes a pattern", () => {
    expect(removePattern(base, "localhost")).toEqual(["127.0.0.1"]);
  });
  it("shows the scope per pattern", () => {
    expect(allowlistRows(["example.com", "*.example.com", "127.0.0.1"])).toEqual([
      { pattern: "example.com", scope: "example.com and all subdomains" },
      { pattern: "*.example.com", scope: "Subdomains of example.com only" },
      { pattern: "127.0.0.1", scope: "127.0.0.1 only" },
    ]);
  });
  it("builds settings patches", () => {
    expect(modePatch("all")).toEqual({ allowlistMode: "all" });
    expect(allowAnyTabPatch(true)).toEqual({ allowAnyTab: true });
  });
});

describe("createPermissionWriter", () => {
  function makeStore() {
    let stored: Settings = { ...DEFAULT_SETTINGS, allowlist: ["localhost"] };
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    return {
      get stored() {
        return stored;
      },
      io: {
        getSettings: async () => {
          const snapshot = stored;
          await tick();
          return snapshot;
        },
        updateSettings: async (patch: Partial<Settings>) => {
          await tick();
          stored = { ...stored, ...patch };
          return stored;
        },
      },
    };
  }
  const add =
    (input: string): PermissionEdit =>
    (current) => {
      const result = addPattern(current.allowlist, input);
      return result.ok ? { patch: { allowlist: result.allowlist } } : { reason: result.reason };
    };

  it("keeps both of two adds issued back to back", async () => {
    const store = makeStore();
    const write = createPermissionWriter(store.io);
    await Promise.all([write(add("a.example.com")), write(add("b.example.com"))]);
    expect(store.stored.allowlist).toEqual(["localhost", "a.example.com", "b.example.com"]);
  });

  it("keeps an add and a remove issued back to back", async () => {
    const store = makeStore();
    const write = createPermissionWriter(store.io);
    await Promise.all([
      write(add("a.example.com")),
      write((c) => ({ patch: { allowlist: removePattern(c.allowlist, "localhost") } })),
    ]);
    expect(store.stored.allowlist).toEqual(["a.example.com"]);
  });

  it("reports a refused edit and continues with the next one", async () => {
    const store = makeStore();
    const write = createPermissionWriter(store.io);
    const results = await Promise.all([write(add("com")), write(add("b.example.com"))]);
    expect(results[0]).toMatchObject({ ok: false });
    expect(results[1]).toMatchObject({ ok: true });
    expect(store.stored.allowlist).toEqual(["localhost", "b.example.com"]);
  });
});

describe("planView", () => {
  const settings = { allowlistMode: "allowlist" as const, allowlist: ["localhost"] };
  const plan = {
    title: "Check out",
    steps: [
      { description: "Open", status: "done" },
      { description: "Pay", status: "in_progress" },
      { description: "Wait", status: "pending" },
      { description: "Print", status: "skipped" },
    ],
    domains: ["localhost:3000", "shop.example", "*.example.com", "co.uk"],
  };

  it("shows the title, the steps, the blocked domains with scope, and the rejected ones", () => {
    expect(planView(plan, settings)).toEqual({
      title: "Check out",
      steps: [
        { description: "Open", status: "done", label: "Done" },
        { description: "Pay", status: "in_progress", label: "In progress" },
        { description: "Wait", status: "pending", label: "To do" },
        { description: "Print", status: "skipped", label: "Skipped" },
      ],
      blocked: [
        { pattern: "shop.example", scope: "shop.example and all subdomains" },
        { pattern: "*.example.com", scope: "Subdomains of example.com only" },
      ],
      rejected: [
        {
          pattern: "co.uk",
          reason: '"co.uk" is a public suffix. It would allow every site under it.',
        },
      ],
    });
  });

  it("an approved domain is no longer blocked", () => {
    const after = planView(plan, { ...settings, allowlist: ["localhost", "shop.example"] });
    expect(after?.blocked.map((b) => b.pattern)).toEqual(["*.example.com"]);
  });

  it("all mode: nothing is blocked", () => {
    expect(planView(plan, { allowlistMode: "all", allowlist: [] })?.blocked).toEqual([]);
  });

  it("no plan or an invalid stored value gives undefined", () => {
    expect(planView(undefined, settings)).toBeUndefined();
    expect(planView({ steps: ["b"] }, settings)).toBeUndefined();
  });
});
