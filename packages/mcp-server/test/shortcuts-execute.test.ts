import { methodTimeoutMs, type Shortcut } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/BridgeError.js";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";

type Reply = (params: Record<string, unknown>) => unknown;

/**
 * A fake bridge that answers by method. `shortcuts.get` gives `stored`. A reply that throws
 * is a bridge error. Each call is in `calls`.
 */
function setup(
  stored: unknown,
  replies: Record<string, Reply> = {},
  depth = 0,
): {
  ctx: DispatchContext;
  calls: { method: string; params: Record<string, unknown> }[];
  abort: AbortController;
} {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const abort = new AbortController();
  const request = vi.fn((method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (method === "shortcuts.get") {
      if (stored === undefined) {
        return Promise.reject(
          new BridgeError(
            "INVALID_ARGUMENT",
            `no shortcut with id ${String(params.id)}`,
            "Call shortcuts_list to see the saved shortcut ids.",
          ),
        );
      }
      return Promise.resolve({ shortcut: stored });
    }
    const reply = replies[method];
    if (!reply) return Promise.reject(new Error(`unexpected method ${method}`));
    try {
      return Promise.resolve(reply(params));
    } catch (error) {
      return Promise.reject(error as Error);
    }
  });
  const ctx = {
    depth,
    signal: abort.signal,
    env: {
      config: {
        token: { ok: true, token: TOKEN },
        connectGraceMs: 50,
        dataDir: "/unused",
        imageTier: "standard",
      },
      log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
      bridge: { request, waitReady: vi.fn(() => Promise.resolve()) },
      ownership: { ensure: vi.fn(() => Promise.resolve()) },
    },
  } as unknown as DispatchContext;
  return { ctx, calls, abort };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

const navigated = (p: Record<string, unknown>) => ({
  url: String(p.url),
  title: "T",
  waited: "load",
  tabId: p.tabId,
});
const typed = (p: Record<string, unknown>) => ({ length: String(p.text).length });
const pressed = (p: Record<string, unknown>) => ({ pressed: [String(p.keys)] });

/** navigate, type {{email}}, key Enter. */
const login: Shortcut = {
  id: "login",
  name: "Log in",
  params: [
    { name: "email", required: true },
    { name: "url", default: "https://a.test/" },
  ],
  steps: [
    { tool: "navigate", args: { tabId: "{{tabId}}", url: "{{url}}" } },
    { tool: "computer", args: { tabId: "{{tabId}}", action: "type", text: "{{email}}" } },
    { tool: "computer", args: { tabId: "{{tabId}}", action: "key", text: "Enter" } },
  ],
};

const loginReplies = { "tabs.navigate": navigated, "input.type": typed, "input.key": pressed };

const bridgeCalls = (calls: { method: string }[]): string[] =>
  calls.map((c) => c.method).filter((m) => m !== "shortcuts.get");

describe("shortcuts_execute (TSD-03 section 6)", () => {
  it("runs each step through dispatch and prints one line per step", async () => {
    const { ctx, calls } = setup(login, loginReplies);
    const result = await dispatch(
      "shortcuts_execute",
      { id: "login", params: { email: "a@b.test" }, tabId: 7 },
      ctx,
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe("1 navigate ok\n2 computer ok\n3 computer ok");
    expect(calls[0]).toEqual({ method: "shortcuts.get", params: { id: "login" } });
    expect(calls[1]?.params).toEqual({
      tabId: 7,
      url: "https://a.test/",
      waitUntil: "load",
      timeoutMs: 30000,
    });
    expect(calls[2]?.params).toEqual({ tabId: 7, text: "a@b.test" });
  });

  it("MS-4: a {{tabId}} number placeholder reaches the bridge as a number", async () => {
    const { ctx, calls } = setup(login, loginReplies);
    await dispatch("shortcuts_execute", { id: "login", params: { email: "x" }, tabId: 42 }, ctx);
    const steps = calls.filter((c) => c.method !== "shortcuts.get");
    expect(steps).toHaveLength(3);
    for (const call of steps) {
      expect(call.params.tabId).toBe(42);
      expect(typeof call.params.tabId).toBe("number");
    }
  });

  it("MS-5: step 2 fails, step 3 does not run, and the output names step 2", async () => {
    const { ctx, calls } = setup(login, {
      ...loginReplies,
      "input.type": () => {
        throw new BridgeError("TAB_NOT_FOUND", "no tab 7");
      },
    });
    const result = await dispatch(
      "shortcuts_execute",
      { id: "login", params: { email: "x" }, tabId: 7 },
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      "1 navigate ok\n2 computer error TAB_NOT_FOUND no tab 7\nHint: Call `tabs_context_mcp`.",
    );
    expect(bridgeCalls(calls)).toEqual(["tabs.navigate", "input.type"]);
  });

  it("D-120: an unknown id gives INVALID_ARGUMENT with the shortcuts_list hint", async () => {
    const { ctx } = setup(undefined);
    const result = await dispatch("shortcuts_execute", { id: "nope" }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      "INVALID_ARGUMENT: no shortcut with id nope\nHint: Call shortcuts_list to see the saved shortcut ids.",
    );
  });

  it("D-120: an empty id gives INVALID_ARGUMENT before the bridge check", async () => {
    const { ctx, calls } = setup(login, loginReplies);
    const result = await dispatch("shortcuts_execute", { id: "" }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toBe(
      "INVALID_ARGUMENT: id is empty\nHint: Fix the arguments as the message says.",
    );
    expect(calls).toEqual([]);
    expect(ctx.env.ownership?.ensure).not.toHaveBeenCalled();
    expect(ctx.env.bridge?.waitReady).not.toHaveBeenCalled();
  });

  it("D-120: an empty id gives INVALID_ARGUMENT, not NOT_CONNECTED, with no bridge", async () => {
    const { ctx } = setup(login, loginReplies);
    const noBridge = { ...ctx, env: { ...ctx.env, bridge: undefined } } as DispatchContext;
    const result = await dispatch("shortcuts_execute", { id: "" }, noBridge);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: id is empty\n/);
    expect(ctx.env.ownership?.ensure).not.toHaveBeenCalled();
  });

  describe("D-128: an error without a known code", () => {
    const jsShortcut = (): Shortcut => ({
      id: "js",
      name: "Js",
      steps: [
        { tool: "navigate", args: { tabId: 1, url: "https://a.test/" } },
        { tool: "javascript_tool", args: { tabId: 1, code: "x" } },
      ],
    });
    const run = async (exception: string) => {
      const { ctx } = setup(jsShortcut(), {
        "tabs.navigate": navigated,
        "js.evaluate": () => ({ exception }),
      });
      return dispatch("shortcuts_execute", { id: "js" }, ctx);
    };
    const HINT =
      "Hint: The page code threw an exception. Run the step alone with javascript_tool to see the full stack.";

    it("shows the first line and the exception hint", async () => {
      const result = await run("Error: boom\n    at <anonymous>:1:1");
      expect(result.isError).toBe(true);
      expect(text(result)).toBe(`1 navigate ok\n2 javascript_tool error Error: boom\n${HINT}`);
    });

    it("cuts the first line to 200 characters", async () => {
      const result = await run("E".repeat(500));
      expect(text(result)).toBe(
        `1 navigate ok\n2 javascript_tool error ${"E".repeat(200)}\n${HINT}`,
      );
    });

    it("does not take a page text that starts with an error code as a code", async () => {
      const result = await run("TIMEOUT: y\n    at <anonymous>:1:1");
      expect(text(result)).toBe(`1 navigate ok\n2 javascript_tool error TIMEOUT: y\n${HINT}`);
    });

    it("uses the first non-empty line", async () => {
      const result = await run("\n  \nError: boom\n    at <anonymous>:1:1");
      expect(text(result)).toBe(`1 navigate ok\n2 javascript_tool error Error: boom\n${HINT}`);
    });

    it("says no message for an empty exception text", async () => {
      const result = await run("");
      expect(text(result)).toBe(`1 navigate ok\n2 javascript_tool error (no message)\n${HINT}`);
    });

    it("cuts by code points, so a surrogate pair stays whole", async () => {
      const result = await run("\u{1F600}".repeat(201));
      expect(text(result)).toBe(
        `1 navigate ok\n2 javascript_tool error ${"\u{1F600}".repeat(200)}\n${HINT}`,
      );
    });

    it("a text with an unknown upper-case prefix is not a code", async () => {
      const result = await run("FOO_BAR: y");
      expect(text(result)).toBe(`1 navigate ok\n2 javascript_tool error FOO_BAR: y\n${HINT}`);
    });
  });

  it("rejects depth > 1: a shortcut cannot run a shortcut", async () => {
    const { ctx, calls } = setup(login, loginReplies, 1);
    const result = await dispatch("shortcuts_execute", { id: "login" }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^INVALID_ARGUMENT: a shortcut cannot run a shortcut\n/);
    expect(calls).toEqual([]);
  });

  it("a stored step that calls a forbidden tool fails before step 1", async () => {
    const stored = {
      id: "nested",
      name: "Nested",
      steps: [
        { tool: "navigate", args: { tabId: 1, url: "https://a.test/" } },
        { tool: "shortcuts_execute", args: { id: "nested" } },
      ],
    };
    const { ctx, calls } = setup(stored, loginReplies);
    const result = await dispatch("shortcuts_execute", { id: "nested" }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(
      /^INVALID_ARGUMENT: stored shortcut nested is not valid: step 2 cannot call shortcuts_execute\n/,
    );
    expect(bridgeCalls(calls)).toEqual([]);
  });

  it("D-117: a parameter error fails before any step", async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ tabId: 1 }, /missing required parameter email/],
      [{ params: { email: "x", other: 1 }, tabId: 1 }, /unknown parameter other/],
      [{ params: { email: "x", tabId: 1 } }, /unknown parameter tabId/],
      [{ params: { email: "x" } }, /step 1 uses \{\{tabId\}\}, but the call has no tabId/],
    ];
    for (const [args, message] of cases) {
      const { ctx, calls } = setup(login, loginReplies);
      const result = await dispatch("shortcuts_execute", { id: "login", ...args }, ctx);
      expect(result.isError).toBe(true);
      expect(text(result)).toMatch(/^INVALID_ARGUMENT: /);
      expect(text(result)).toMatch(message);
      expect(bridgeCalls(calls)).toEqual([]);
    }
  });

  it("a substituted value that fails the tool schema fails that step with INVALID_ARGUMENT", async () => {
    const stored: Shortcut = {
      id: "scroll",
      name: "Scroll",
      params: [{ name: "amount", required: true }],
      steps: [
        { tool: "navigate", args: { tabId: 1, url: "https://a.test/" } },
        {
          tool: "computer",
          args: {
            tabId: 1,
            action: "scroll",
            scroll_direction: "down",
            scroll_amount: "{{amount}}",
          },
        },
      ],
    };
    const { ctx, calls } = setup(stored, loginReplies);
    const result = await dispatch(
      "shortcuts_execute",
      { id: "scroll", params: { amount: "many" } },
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(
      /^1 navigate ok\n2 computer error INVALID_ARGUMENT args\.scroll_amount: .*number.*\nHint: /,
    );
    expect(bridgeCalls(calls)).toEqual(["tabs.navigate"]);
  });

  it("D-123: a dialog stops the run without isError", async () => {
    const { ctx, calls } = setup(login, {
      ...loginReplies,
      "input.type": () => ({ dialog: { type: "alert", message: "Hi" } }),
    });
    const result = await dispatch(
      "shortcuts_execute",
      { id: "login", params: { email: "x" }, tabId: 7 },
      ctx,
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(
      '1 navigate ok\n2 computer dialog alert "Hi"\nHint: Use `computer` `handle_dialog`.',
    );
    expect(bridgeCalls(calls)).toEqual(["tabs.navigate", "input.type"]);
  });

  it("D-123: a file chooser does not stop the run", async () => {
    const { ctx, calls } = setup(login, {
      ...loginReplies,
      "input.type": () => ({ fileChooser: { note: "File chooser intercepted." } }),
    });
    const result = await dispatch(
      "shortcuts_execute",
      { id: "login", params: { email: "x" }, tabId: 7 },
      ctx,
    );
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(
      "1 navigate ok\n2 computer ok: File chooser intercepted.\n3 computer ok",
    );
    expect(bridgeCalls(calls)).toEqual(["tabs.navigate", "input.type", "input.key"]);
  });

  it("includes the image and its text when the last step returns an image", async () => {
    const stored: Shortcut = {
      id: "shot",
      name: "Shot",
      steps: [
        { tool: "navigate", args: { tabId: 3, url: "https://a.test/" } },
        { tool: "computer", args: { tabId: 3, action: "screenshot" } },
      ],
    };
    const { ctx, calls } = setup(stored, {
      "tabs.navigate": navigated,
      "capture.screenshot": () => ({
        base64: "AAAA",
        mimeType: "image/jpeg",
        width: 10,
        height: 5,
        scale: 1,
      }),
    });
    const result = await dispatch("shortcuts_execute", { id: "shot" }, ctx);
    expect(result.isError).toBeUndefined();
    expect(result.content).toHaveLength(3);
    expect(result.content[0]).toEqual({ type: "text", text: "1 navigate ok\n2 computer ok" });
    expect(result.content[1]).toEqual({ type: "image", data: "AAAA", mimeType: "image/jpeg" });
    expect(result.content[2]).toMatchObject({
      type: "text",
      text: expect.stringMatching(/^imageId=img_\d+ size=10x5 scale=1$/) as unknown,
    });
    expect(calls.find((c) => c.method === "capture.screenshot")).toBeDefined();
  });

  it("does not include an image from a step that is not the last", async () => {
    const stored: Shortcut = {
      id: "shot",
      name: "Shot",
      steps: [
        { tool: "computer", args: { tabId: 3, action: "screenshot" } },
        { tool: "navigate", args: { tabId: 3, url: "https://a.test/" } },
      ],
    };
    const { ctx } = setup(stored, {
      "tabs.navigate": navigated,
      "capture.screenshot": () => ({
        base64: "AAAA",
        mimeType: "image/jpeg",
        width: 10,
        height: 5,
        scale: 1,
      }),
    });
    const result = await dispatch("shortcuts_execute", { id: "shot" }, ctx);
    expect(result.content).toEqual([{ type: "text", text: "1 computer ok\n2 navigate ok" }]);
  });

  it("stops before the next step when the request is cancelled", async () => {
    const replies = { ...loginReplies };
    const { ctx, calls, abort } = setup(login, {
      ...replies,
      "tabs.navigate": (p) => {
        abort.abort();
        return navigated(p);
      },
    });
    const result = await dispatch(
      "shortcuts_execute",
      { id: "login", params: { email: "x" }, tabId: 7 },
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(text(result)).toBe("1 navigate ok\ncancelled before step 2");
    expect(bridgeCalls(calls)).toEqual(["tabs.navigate"]);
  });

  it("uses the shortcuts.get timeout", async () => {
    const { ctx } = setup(login, loginReplies);
    await dispatch("shortcuts_execute", { id: "login", params: { email: "x" }, tabId: 7 }, ctx);
    const request = ctx.env.bridge?.request as ReturnType<typeof vi.fn>;
    expect(request).toHaveBeenCalledWith(
      "shortcuts.get",
      { id: "login" },
      { timeoutMs: methodTimeoutMs("shortcuts.get") },
    );
  });
});
