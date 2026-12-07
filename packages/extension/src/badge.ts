export type ConnectionStateName =
  "disconnected" | "connecting" | "handshaking" | "connected" | "error";

export interface BadgeInfo {
  state: ConnectionStateName;
  lastError?: string | undefined;
  sessionLabel?: string | undefined;
  port: number;
  hasToken: boolean;
}

const GREEN = "#1a7f37";
const AMBER = "#9a6700";
const RED = "#cf222e";

/** The last connection info, so a change of the approval prompts can show the badge again. */
let lastInfo: BadgeInfo | undefined;
/** The host of the first open approval prompt (TSD-04 section 6.4), or undefined. */
let promptHost: string | undefined;

/** `prompt` is the host of the first open approval prompt, or undefined (TSD-04 section 3). */
export function badgeFor(
  info: BadgeInfo,
  prompt?: string,
): { text: string; color: string; title: string } {
  if (info.state === "connected" && prompt !== undefined) {
    return { text: "WAIT", color: AMBER, title: `Approval needed in Chrome: ${prompt}` };
  }
  if (info.state === "connected") {
    return {
      text: "ON",
      color: GREEN,
      title: `Connected to ${info.sessionLabel ?? "server"} on port ${info.port}`,
    };
  }
  return {
    text: "OFF",
    color: RED,
    title: info.hasToken
      ? `Not connected: ${info.lastError ?? "waiting for server"}`
      : "Paste the token in the popup",
  };
}

export async function updateBadge(info: BadgeInfo): Promise<void> {
  lastInfo = info;
  await render(info);
}

/**
 * Set the host of the first open approval prompt, or undefined when no prompt is open. The badge
 * shows `WAIT` while a prompt is open and the state is `connected` (TSD-04 section 3, D-154).
 */
export async function setPromptHost(host: string | undefined): Promise<void> {
  if (host === promptHost) return;
  promptHost = host;
  if (lastInfo) await render(lastInfo);
}

async function render(info: BadgeInfo): Promise<void> {
  const { text, color, title } = badgeFor(info, promptHost);
  await Promise.all([
    chrome.action.setBadgeText({ text }),
    chrome.action.setBadgeBackgroundColor({ color }),
    chrome.action.setTitle({ title }),
  ]);
}

/** Forget the stored state. Tests call it between cases. */
export function resetBadgeForTests(): void {
  lastInfo = undefined;
  promptHost = undefined;
}
