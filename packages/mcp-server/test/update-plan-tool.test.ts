import { methodTimeoutMs, type ToolArgs } from "@local-chrome-mcp/shared";
import { describe, expect, it, vi } from "vitest";
import { BridgeError } from "../src/bridge/BridgeError.js";
import type { DispatchContext } from "../src/tools/context.js";
import { dispatch } from "../src/tools/dispatch.js";
import { APPROVE_TEXT, NOT_SENT_TEXT, storedPlan, updatePlan } from "../src/tools/updatePlan.js";

type Args = ToolArgs<"update_plan">;

function ctxWith(bridge: { ready?: boolean; request?: () => Promise<unknown> } | undefined): {
  ctx: DispatchContext;
  request: ReturnType<typeof vi.fn>;
} {
  const request = vi.fn(bridge?.request ?? (() => Promise.resolve({ blockedDomains: [] })));
  const ensure = vi.fn(() => Promise.reject(new Error("update_plan must not take over")));
  const ctx = {
    depth: 0,
    signal: new AbortController().signal,
    env: {
      config: { token: { ok: true, token: "t" }, connectGraceMs: 50 },
      log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
      bridge: bridge && { ready: bridge.ready, request, waitReady: vi.fn() },
      ownership: { ensure },
    },
  } as unknown as DispatchContext;
  return { ctx, request };
}

const text = (r: { content: unknown }): string => (r.content as { text: string }[])[0]?.text ?? "";

const steps: Args["steps"] = [
  { description: "Open the cart", status: "done" },
  { description: "Fill the\nform", status: "in_progress" },
  { description: "Pay", status: "pending" },
  { description: "Print", status: "skipped" },
];
const checklist = [
  "Plan: Check out (4 steps)",
  "- [x] Open the cart",
  "- [~] Fill the form (in progress)",
  "- [ ] Pay",
  "- [-] Print (skipped)",
];

describe("update_plan", () => {
  it("owner and connected: sends plan.set and lists allowed and blocked domains", async () => {
    const { ctx, request } = ctxWith({
      ready: true,
      request: () => Promise.resolve({ blockedDomains: ["shop.example"] }),
    });
    const args: Args = { title: "Check out", steps, domains: ["localhost", "shop.example"] };
    const result = await updatePlan(args, ctx);
    expect(request).toHaveBeenCalledWith(
      "plan.set",
      { plan: { title: "Check out", steps, domains: ["localhost", "shop.example"] } },
      { timeoutMs: methodTimeoutMs("plan.set") },
    );
    expect(text(result)).toBe(
      [...checklist, `Domains: allowed: localhost. blocked: shop.example. ${APPROVE_TEXT}`].join(
        "\n",
      ),
    );
    expect(storedPlan()).toEqual(args);
  });

  it("no blocked domains: no request to approve", async () => {
    const { ctx } = ctxWith({ ready: true });
    const result = await updatePlan({ steps: [steps[2]!], domains: ["localhost"] }, ctx);
    expect(text(result)).toBe(
      ["Plan (1 step)", "- [ ] Pay", "Domains: allowed: localhost. blocked: none."].join("\n"),
    );
  });

  it("no domains: sends an empty list and says none", async () => {
    const { ctx, request } = ctxWith({ ready: true });
    const result = await updatePlan({ steps: [steps[2]!] }, ctx);
    expect(request.mock.calls[0]?.[1]).toEqual({ plan: { steps: [steps[2]], domains: [] } });
    expect(text(result)).toBe(["Plan (1 step)", "- [ ] Pay", "Domains: none."].join("\n"));
  });

  it("rejected domains: listed with the validation reason", async () => {
    const { ctx } = ctxWith({
      ready: true,
      request: () => Promise.resolve({ blockedDomains: ["shop.example"] }),
    });
    const result = await updatePlan(
      { steps: [steps[2]!], domains: ["shop.example", "com", "a/b"] },
      ctx,
    );
    expect(text(result)).toBe(
      [
        "Plan (1 step)",
        "- [ ] Pay",
        `Domains: allowed: none. blocked: shop.example. rejected: com, a/b. ${APPROVE_TEXT}`,
        'Rejected com: "com" has one label. Use a full domain name.',
        "Rejected a/b: Use the form host, *.host, or host:port. No scheme, path, IPv6, or other wildcard.",
      ].join("\n"),
    );
  });

  it("connected but not ready (not owner or no extension): no request, the check did not run", async () => {
    const { ctx, request } = ctxWith({ ready: false });
    const result = await updatePlan({ title: "Check out", steps, domains: ["shop.example"] }, ctx);
    expect(request).not.toHaveBeenCalled();
    expect(text(result)).toBe(
      [
        ...checklist,
        NOT_SENT_TEXT,
        "Domains (not checked): shop.example. Call a browser tool such as tabs_context_mcp, then call update_plan again to check them.",
      ].join("\n"),
    );
  });

  it("no bridge (invalid token) and no domains: succeeds", async () => {
    const { ctx } = ctxWith(undefined);
    const result = await updatePlan({ steps: [steps[2]!] }, ctx);
    expect(result.isError).toBeUndefined();
    expect(text(result)).toBe(
      ["Plan (1 step)", "- [ ] Pay", NOT_SENT_TEXT, "Domains: none."].join("\n"),
    );
    expect(storedPlan()).toEqual({ steps: [steps[2]], domains: [] });
  });

  it("through dispatch: no takeover, and a failed plan.set gives the bridge error", async () => {
    const { ctx } = ctxWith({
      ready: true,
      request: () => Promise.reject(new BridgeError("TIMEOUT", "plan.set timed out after 5000 ms")),
    });
    const result = await dispatch("update_plan", { steps: [steps[2]] }, ctx);
    expect(result.isError).toBe(true);
    expect(text(result)).toMatch(/^TIMEOUT: plan\.set timed out after 5000 ms\nHint: /);
    expect(ctx.env.ownership?.ensure).not.toHaveBeenCalled();
  });

  it("through dispatch: the watched bridge passes ready on", async () => {
    const { ctx, request } = ctxWith({ ready: true });
    const result = await dispatch("update_plan", { steps: [steps[2]] }, ctx);
    expect(result.isError).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
