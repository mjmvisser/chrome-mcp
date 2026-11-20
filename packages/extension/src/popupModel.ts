import { TOKEN_REGEX } from "@local-browser-mcp/shared";
import type { ConnectionStateName } from "./badge.js";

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

/** Shell command that writes the token to `.local-browser-mcp/token` with mode 0600. */
export function tokenCommand(token: string): string {
  return `mkdir -p .local-browser-mcp && (umask 077; printf '%s' '${token}' > .local-browser-mcp/token) && chmod 600 .local-browser-mcp/token`;
}
