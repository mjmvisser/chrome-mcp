import {
  DialogHandleResultSchema,
  InputDragResultSchema,
  InputKeyResultSchema,
  InputMouseResultSchema,
  InputScrollResultSchema,
  InputScrollToResultSchema,
  InputTypeResultSchema,
  methodTimeoutMs,
  parseKeys,
  type TimedMethod,
  type ToolArgs,
} from "@local-chrome-mcp/shared";
import type { CallToolResult } from "@modelcontextprotocol/server";
import type { DispatchContext, ToolHandler } from "./context.js";
import { errorResult, textResult } from "./format.js";

/** `wait` longer than this is clamped (TSD-02 section 3.7, D-078). */
export const MAX_WAIT_S = 30;

type Args = ToolArgs<"computer">;
type Point = [number, number];

function request(ctx: DispatchContext, method: TimedMethod, params: object): Promise<unknown> {
  return (
    ctx.env.bridge?.request(method, params, { timeoutMs: methodTimeoutMs(method) }) ??
    Promise.reject(new Error("the bridge is not started"))
  );
}

const point = (p: readonly number[]): string => `(${p.join(",")})`;

/** `wait` runs in the server and needs no bridge. */
async function wait(args: Args): Promise<CallToolResult> {
  const asked = args.duration ?? 0;
  const seconds = Math.min(asked, MAX_WAIT_S);
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  return textResult(
    asked > MAX_WAIT_S ? `Waited ${seconds} s (clamped from ${asked} s)` : `Waited ${seconds} s`,
  );
}

async function mouse(args: Args, ctx: DispatchContext): Promise<CallToolResult> {
  const raw = await request(ctx, "input.mouse", {
    tabId: args.tabId,
    action: args.action,
    ...(args.ref === undefined ? { coordinate: args.coordinate } : { ref: args.ref }),
    modifiers: args.modifiers ?? [],
  });
  const result = InputMouseResultSchema.parse(raw);
  let text = `${args.action} at ${point([result.x, result.y])}`;
  if (result.target !== undefined) text += ` hit ${result.target}`;
  if (result.warning !== undefined) text += `\nwarning: ${result.warning}`;
  return textResult(text);
}

async function handleDialog(args: Args, ctx: DispatchContext): Promise<CallToolResult> {
  const accept = args.accept === true;
  const raw = await request(ctx, "dialog.handle", {
    tabId: args.tabId,
    accept,
    ...(args.text === undefined ? {} : { text: args.text }),
  });
  const result = DialogHandleResultSchema.parse(raw);
  // TSD-06 section 7.
  return textResult(
    `Dialog ${result.type} ${JSON.stringify(result.message)} ${accept ? "accepted" : "dismissed"}`,
  );
}

/**
 * `computer` (TSD-02 section 3.7). `dispatch` checked the cross-field rules: the fields that
 * each action needs are set. `screenshot` and `zoom` come with B-055 and B-056.
 */
export const computer: ToolHandler<"computer"> = async (args, ctx) => {
  switch (args.action) {
    case "wait":
      return wait(args);
    case "handle_dialog":
      return handleDialog(args, ctx);
    case "left_click":
    case "right_click":
    case "double_click":
    case "triple_click":
    case "hover":
      return mouse(args, ctx);
    case "left_click_drag": {
      const raw = await request(ctx, "input.drag", {
        tabId: args.tabId,
        from: args.start_coordinate,
        to: args.coordinate,
        modifiers: args.modifiers ?? [],
      });
      const { mode } = InputDragResultSchema.parse(raw);
      const from = args.start_coordinate as Point;
      const to = args.coordinate as Point;
      return textResult(`left_click_drag from ${point(from)} to ${point(to)} mode: ${mode}`);
    }
    case "type": {
      const raw = await request(ctx, "input.type", { tabId: args.tabId, text: args.text });
      const { length } = InputTypeResultSchema.parse(raw);
      return textResult(`type: inserted ${length} characters`);
    }
    case "key": {
      const keys = args.text ?? "";
      const parsed = parseKeys(keys);
      if (!parsed.ok) return errorResult("INVALID_ARGUMENT", parsed.message);
      const repeat = args.repeat ?? 1;
      const raw = await request(ctx, "input.key", { tabId: args.tabId, keys, repeat });
      const { pressed } = InputKeyResultSchema.parse(raw);
      return textResult(`key ${pressed.map((combo) => `${combo} x${repeat}`).join(", ")}`);
    }
    case "scroll": {
      const direction = args.scroll_direction;
      const amount = args.scroll_amount ?? 3;
      const raw = await request(ctx, "input.scroll", {
        tabId: args.tabId,
        direction,
        amount,
        ...(args.coordinate === undefined ? {} : { coordinate: args.coordinate }),
      });
      const r = InputScrollResultSchema.parse(raw);
      return textResult(
        `scroll ${direction} ${amount} at ${point([r.x, r.y])}: scrollX=${r.scrollX} scrollY=${r.scrollY} (CSS px)`,
      );
    }
    case "scroll_to": {
      const raw = await request(ctx, "input.scrollTo", { tabId: args.tabId, ref: args.ref });
      const { rect } = InputScrollToResultSchema.parse(raw);
      return textResult(`scroll_to ${args.ref}: box ${point(rect)}`);
    }
    default:
      return errorResult("INTERNAL", "not implemented");
  }
};
