import {
  allowlistCovers,
  validatePattern,
  type PlanSetParams,
  type PlanSetResult,
} from "@local-chrome-mcp/shared";
import { getSettings, type Settings } from "./settings.js";

/** `chrome.storage.session` key of the plan (TSD-04 section 4). */
export const PLAN_KEY = "plan";

export type DomainCheck =
  | { pattern: string; status: "allowed" | "blocked" }
  | { pattern: string; status: "rejected"; reason: string };

/**
 * Classify each plan domain (TSD-02 section 3.18). `rejected`: the pattern fails validation
 * (D-032). `allowed`: `all` mode, or the allowlist covers the pattern. `blocked`: the user must
 * approve it.
 */
export function classifyDomains(
  domains: readonly string[],
  settings: Pick<Settings, "allowlistMode" | "allowlist">,
): DomainCheck[] {
  return domains.map((pattern) => {
    const check = validatePattern(pattern);
    if (!check.ok) return { pattern, status: "rejected", reason: check.reason };
    const allowed =
      settings.allowlistMode === "all" || allowlistCovers(settings.allowlist, pattern);
    return { pattern, status: allowed ? "allowed" : "blocked" };
  });
}

/** `plan.set`: store the plan for the popup and return the blocked domains. It grants nothing (D-032). */
export async function planSet({ plan }: PlanSetParams): Promise<PlanSetResult> {
  await chrome.storage.session.set({ [PLAN_KEY]: plan });
  const checks = classifyDomains(plan.domains, await getSettings());
  return {
    blockedDomains: checks.filter((c) => c.status === "blocked").map((c) => c.pattern),
  };
}
