import { DEFAULT_PORT } from "@local-chrome-mcp/shared";

export interface Settings {
  port: number;
  token: string;
  allowlistMode: "all" | "allowlist";
  allowlist: string[];
  /** Bring Chrome to the front when an approval prompt opens (D-154). */
  focusOnApproval: boolean;
}

// D-031: the default mode is "allowlist", seeded with localhost.
export const DEFAULT_SETTINGS: Settings = {
  port: DEFAULT_PORT,
  token: "",
  allowlistMode: "allowlist",
  allowlist: ["localhost", "127.0.0.1"],
  focusOnApproval: true,
};

export const SETTINGS_KEY = "settings";

function withDefaults(value: unknown): Settings {
  // D-143: drop the `allowAnyTab` key of an earlier build. The next write removes it from storage.
  const stored: Record<string, unknown> = { ...(value as object | undefined) };
  delete stored.allowAnyTab;
  return {
    ...DEFAULT_SETTINGS,
    allowlist: [...DEFAULT_SETTINGS.allowlist],
    ...stored,
  };
}

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return withDefaults(stored[SETTINGS_KEY]);
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export interface SettingsChange {
  oldValue: Settings;
  newValue: Settings;
}

/** Call `listener` when a `chrome.storage.onChanged` event changed the `settings` key in `local`. */
export function handleStorageChanged(
  changes: Record<string, chrome.storage.StorageChange>,
  area: string,
  listener: (change: SettingsChange) => void,
): void {
  const change = changes[SETTINGS_KEY];
  if (area !== "local" || !change) return;
  listener({ oldValue: withDefaults(change.oldValue), newValue: withDefaults(change.newValue) });
}

/** Subscribe to settings changes. Returns an unsubscribe function. */
export function onSettingsChanged(listener: (change: SettingsChange) => void): () => void {
  const handler = (changes: Record<string, chrome.storage.StorageChange>, area: string): void =>
    handleStorageChanged(changes, area, listener);
  chrome.storage.onChanged.addListener(handler);
  return () => chrome.storage.onChanged.removeListener(handler);
}
