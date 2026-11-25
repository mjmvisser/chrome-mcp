import {
  methodTimeoutMs,
  PlanSetResultSchema,
  validatePattern,
  type Plan,
  type PlanStepStatus,
} from "@local-chrome-mcp/shared";
import type { ToolHandler } from "./context.js";
import { textResult } from "./format.js";

/** The current plan (TSD-03 section 7). Each `update_plan` replaces it. */
let currentPlan: Plan | undefined;

/** The plan that the last `update_plan` stored, or undefined. */
export function storedPlan(): Plan | undefined {
  return currentPlan;
}

export const APPROVE_TEXT = "Ask the user to approve blocked domains in the extension popup.";
export const NOT_SENT_TEXT =
  "The extension is not connected to this server, so the popup does not show this plan and the domain check did not run.";

const MARKS: Record<PlanStepStatus, string> = {
  pending: "[ ]",
  in_progress: "[~]",
  done: "[x]",
  skipped: "[-]",
};
const STATUS_NOTE: Record<PlanStepStatus, string> = {
  pending: "",
  in_progress: " (in progress)",
  done: "",
  skipped: " (skipped)",
};

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

const list = (items: readonly string[]): string =>
  items.length > 0 ? items.map(oneLine).join(", ") : "none";

/** The plan as a checklist (TSD-02 section 3.18). */
function checklist(plan: Plan): string[] {
  const count = `${plan.steps.length} ${plan.steps.length === 1 ? "step" : "steps"}`;
  const head =
    plan.title === undefined ? `Plan (${count})` : `Plan: ${oneLine(plan.title)} (${count})`;
  return [
    head,
    ...plan.steps.map(
      (step) => `- ${MARKS[step.status]} ${oneLine(step.description)}${STATUS_NOTE[step.status]}`,
    ),
  ];
}

/** The domain lines after a `plan.set` (TSD-02 section 3.18). */
function domainLines(domains: readonly string[], blocked: ReadonlySet<string>): string[] {
  if (domains.length === 0) return ["Domains: none."];
  const allowed: string[] = [];
  const blockedList: string[] = [];
  const rejected: { domain: string; reason: string }[] = [];
  for (const domain of domains) {
    const check = validatePattern(domain);
    if (!check.ok) rejected.push({ domain, reason: check.reason });
    else if (blocked.has(domain)) blockedList.push(domain);
    else allowed.push(domain);
  }
  let line = `Domains: allowed: ${list(allowed)}. blocked: ${list(blockedList)}.`;
  if (rejected.length > 0) line += ` rejected: ${list(rejected.map((r) => r.domain))}.`;
  if (blockedList.length > 0) line += ` ${APPROVE_TEXT}`;
  return [line, ...rejected.map((r) => `Rejected ${oneLine(r.domain)}: ${r.reason}`)];
}

export const updatePlan: ToolHandler<"update_plan"> = async (args, ctx) => {
  const plan: Plan = {
    ...(args.title === undefined ? {} : { title: args.title }),
    steps: args.steps,
    domains: args.domains ?? [],
  };
  currentPlan = plan;
  const lines = checklist(plan);
  const bridge = ctx.env.bridge;
  // `needsBridge: optional` (TSD-03 section 3.2): no takeover. `ready` means this server owns
  // the port and the extension has completed `hello`.
  if (bridge?.ready !== true) {
    lines.push(NOT_SENT_TEXT);
    lines.push(
      plan.domains.length > 0
        ? `Domains (not checked): ${list(plan.domains)}. Call a browser tool such as tabs_context_mcp, then call update_plan again to check them.`
        : "Domains: none.",
    );
    return textResult(lines.join("\n"));
  }
  // A failed request throws a BridgeError, and `dispatch` returns it as an error (TSD-03 section 3.3).
  const raw = await bridge.request(
    "plan.set",
    { plan },
    { timeoutMs: methodTimeoutMs("plan.set") },
  );
  const { blockedDomains } = PlanSetResultSchema.parse(raw);
  lines.push(...domainLines(plan.domains, new Set(blockedDomains)));
  return textResult(lines.join("\n"));
};
