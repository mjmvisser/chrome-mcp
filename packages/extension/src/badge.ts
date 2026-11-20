/// <reference types="chrome" />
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
const RED = "#cf222e";

export function badgeFor(info: BadgeInfo): { text: string; color: string; title: string } {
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
  const { text, color, title } = badgeFor(info);
  await Promise.all([
    chrome.action.setBadgeText({ text }),
    chrome.action.setBadgeBackgroundColor({ color }),
    chrome.action.setTitle({ title }),
  ]);
}
