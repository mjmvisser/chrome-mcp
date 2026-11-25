import {
  effectiveScope,
  MAX_ALLOWLIST_PATTERNS,
  PlanSchema,
  TOKEN_REGEX,
  validatePattern,
  type PlanStepStatus,
} from "@local-chrome-mcp/shared";
import type { ConnectionStateName } from "./badge.js";
import { classifyDomains } from "./plan.js";
import type { Settings } from "./settings.js";

export const TOKEN_HELP_TEXT = "Run `npm run token` in the Dev Container and paste the result.";
export const TOKEN_INVALID_TEXT = "The token must have 43 characters: letters, digits, - and _.";
export const PORT_INVALID_TEXT = "The port must be an integer from 1 to 65535.";

/** Messages from the popup to the service worker. */
export type PopupMessage = { type: "popup-open" } | { type: "popup-reconnect" };

export function isPopupMessage(value: unknown): value is PopupMessage {
  const type = (value as { type?: unknown } | null)?.type;
  return type === "popup-open" || type === "popup-reconnect";
}

/**
 * Accept a runtime message only from the extension's own pages (the popup).
 * A content script has `sender.tab`. Another extension has a different `sender.id`.
 */
export function parsePopupMessage(
  message: unknown,
  sender: { id?: string | undefined; tab?: unknown },
  extensionId: string,
): PopupMessage | null {
  if (sender.id !== extensionId || sender.tab !== undefined) return null;
  return isPopupMessage(message) ? message : null;
}

export interface StoredConnection {
  state: ConnectionStateName;
  lastError?: string | undefined;
  sessionLabel?: string | undefined;
  serverVersion?: string | undefined;
}

export type DotColor = "green" | "yellow" | "red" | "gray";

export interface StatusView {
  dot: DotColor;
  text: string;
  sessionLabel: string | undefined;
  serverVersion: string | undefined;
  lastError: string | undefined;
}

const STATE_TEXT: Record<ConnectionStateName, string> = {
  connected: "Connected",
  connecting: "Connecting",
  handshaking: "Connecting (handshake)",
  disconnected: "Not connected",
  error: "Error",
};

export function statusView(conn: StoredConnection | undefined, hasToken: boolean): StatusView {
  if (!hasToken) {
    return {
      dot: "gray",
      text: "Not connected: paste the token",
      sessionLabel: undefined,
      serverVersion: undefined,
      lastError: undefined,
    };
  }
  const state = conn?.state ?? "disconnected";
  const dot: DotColor =
    state === "connected"
      ? "green"
      : state === "connecting" || state === "handshaking"
        ? "yellow"
        : state === "error"
          ? "red"
          : "gray";
  const connected = state === "connected";
  return {
    dot,
    text: STATE_TEXT[state],
    sessionLabel: connected ? conn?.sessionLabel : undefined,
    serverVersion: connected ? conn?.serverVersion : undefined,
    lastError: conn?.lastError,
  };
}

/** Return the port as an integer from 1 to 65535, or undefined. */
export function parsePort(input: string): number | undefined {
  const text = input.trim();
  if (!/^\d{1,5}$/.test(text)) return undefined;
  const port = Number(text);
  return port >= 1 && port <= 65535 ? port : undefined;
}

export function isValidToken(token: string): boolean {
  return TOKEN_REGEX.test(token);
}

/** Return an error text for the token, or undefined when the token is valid or empty. */
export function tokenError(token: string): string | undefined {
  return token === "" || isValidToken(token) ? undefined : TOKEN_INVALID_TEXT;
}

/** 32 random bytes as base64url without padding: 43 characters. */
export function generateToken(
  fill: (bytes: Uint8Array<ArrayBuffer>) => void = (b) => void crypto.getRandomValues(b),
): string {
  const bytes = new Uint8Array(32);
  fill(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Shell command that writes the token to `.local-chrome-mcp/token` with mode 0600. */
export function tokenCommand(token: string): string {
  return `mkdir -p .local-chrome-mcp && (umask 077; printf '%s' '${token}' > .local-chrome-mcp/token) && chmod 600 .local-chrome-mcp/token`;
}

export const DUPLICATE_PATTERN_TEXT = "This pattern is already in the list.";

export const LIMIT_PATTERN_TEXT = `The list holds at most ${MAX_ALLOWLIST_PATTERNS} patterns. Remove one first.`;

export type AddPatternResult = { ok: true; allowlist: string[] } | { ok: false; reason: string };

/** Validate `input` and return the new list. The stored pattern is the trimmed input. */
export function addPattern(allowlist: readonly string[], input: string): AddPatternResult {
  const result = validatePattern(input);
  if (!result.ok) return { ok: false, reason: result.reason };
  const text = input.trim();
  const key = text.toLowerCase();
  if (allowlist.some((entry) => entry.trim().toLowerCase() === key)) {
    return { ok: false, reason: DUPLICATE_PATTERN_TEXT };
  }
  if (allowlist.length >= MAX_ALLOWLIST_PATTERNS) {
    return { ok: false, reason: LIMIT_PATTERN_TEXT };
  }
  return { ok: true, allowlist: [...allowlist, text] };
}

export function removePattern(allowlist: readonly string[], pattern: string): string[] {
  return allowlist.filter((entry) => entry !== pattern);
}

/** Each row of the domain list: the pattern and its scope text. */
export function allowlistRows(allowlist: readonly string[]): { pattern: string; scope: string }[] {
  return allowlist.map((pattern) => ({ pattern, scope: effectiveScope(pattern) }));
}

export function modePatch(mode: "all" | "allowlist"): Pick<Settings, "allowlistMode"> {
  return { allowlistMode: mode };
}

export function allowAnyTabPatch(value: boolean): Pick<Settings, "allowAnyTab"> {
  return { allowAnyTab: value };
}

export type PermissionPatch = Partial<
  Pick<Settings, "allowlistMode" | "allowlist" | "allowAnyTab">
>;
export type PermissionEdit = (current: Settings) => { patch: PermissionPatch } | { reason: string };
export type PermissionWrite = { ok: true; settings: Settings } | { ok: false; reason: string };

/**
 * Run permission edits one after another. Each edit reads fresh settings inside the chain, so two
 * edits issued back to back both reach storage. A failed edit does not stop the chain.
 */
export function createPermissionWriter(io: {
  getSettings: () => Promise<Settings>;
  updateSettings: (patch: PermissionPatch) => Promise<Settings>;
}): (edit: PermissionEdit) => Promise<PermissionWrite> {
  let chain: Promise<unknown> = Promise.resolve();
  return (edit) => {
    const run = async (): Promise<PermissionWrite> => {
      const outcome = edit(await io.getSettings());
      if ("reason" in outcome) return { ok: false, reason: outcome.reason };
      return { ok: true, settings: await io.updateSettings(outcome.patch) };
    };
    const result = chain.then(run);
    chain = result.catch(() => undefined);
    return result;
  };
}

export const STEP_STATUS_TEXT: Record<PlanStepStatus, string> = {
  pending: "To do",
  in_progress: "In progress",
  done: "Done",
  skipped: "Skipped",
};

export interface PlanView {
  title: string | undefined;
  steps: { description: string; status: PlanStepStatus; label: string }[];
  /** Domains that the user can approve, with the scope that Approve adds. */
  blocked: { pattern: string; scope: string }[];
  /** Domains that fail validation (D-032), with the reason. No Approve. */
  rejected: { pattern: string; reason: string }[];
}

/**
 * The Plan section of the popup (TSD-04 section 11) for the stored plan and the current settings.
 * Undefined when no valid plan is stored.
 */
export function planView(
  stored: unknown,
  settings: Pick<Settings, "allowlistMode" | "allowlist">,
): PlanView | undefined {
  const parsed = PlanSchema.safeParse(stored);
  if (!parsed.success) return undefined;
  const plan = parsed.data;
  const view: PlanView = {
    title: plan.title,
    steps: plan.steps.map((step) => ({ ...step, label: STEP_STATUS_TEXT[step.status] })),
    blocked: [],
    rejected: [],
  };
  for (const check of classifyDomains(plan.domains, settings)) {
    if (check.status === "blocked") {
      view.blocked.push({ pattern: check.pattern, scope: effectiveScope(check.pattern) });
    } else if (check.status === "rejected") {
      view.rejected.push({ pattern: check.pattern, reason: check.reason });
    }
  }
  return view;
}
