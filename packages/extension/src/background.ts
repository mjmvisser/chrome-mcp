import { TabsContextParamsSchema, TabsCreateParamsSchema } from "@local-browser-mcp/shared";
import { handleTabCreated, handleTabRemoved, tabsContext, tabsCreate } from "./agentWindow.js";
import {
  connectUnlessReplaced,
  handleAlarm,
  handleSettingsChange,
  KEEPALIVE_ALARM,
  reconnectNow,
  setRequestHandler,
} from "./connection.js";
import { parsePopupMessage } from "./popupModel.js";
import { registerMethod, route } from "./router.js";
import { handleStorageChanged } from "./settings.js";

// MV3 rule: register every listener synchronously at top level.
function createKeepAlive(): void {
  void chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}

chrome.runtime.onInstalled.addListener(createKeepAlive);
chrome.runtime.onStartup.addListener(createKeepAlive);
chrome.alarms.onAlarm.addListener((alarm) => {
  void handleAlarm(alarm.name);
});
chrome.storage.onChanged.addListener((changes, area) => {
  handleStorageChanged(changes, area, ({ oldValue, newValue }) => {
    void handleSettingsChange(oldValue, newValue);
  });
});

chrome.tabs.onCreated.addListener((tab) => {
  void handleTabCreated(tab);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void handleTabRemoved(tabId);
});

registerMethod("tabs.context", {
  gated: false,
  params: TabsContextParamsSchema,
  handler: (p) => tabsContext(p.createIfEmpty),
});
// B-032 (M3) gates `tabs.create` with the allowlist on `url`.
registerMethod("tabs.create", {
  gated: false,
  params: TabsCreateParamsSchema,
  handler: (p) => tabsCreate(p),
});

setRequestHandler(route);

chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
  const message = parsePopupMessage(raw, sender, chrome.runtime.id);
  if (!message) return;
  void (message.type === "popup-open" ? connectUnlessReplaced() : reconnectNow());
});

/** Read settings and connect if a token is set. Otherwise show the no-token badge. */
export async function boot(): Promise<void> {
  await connectUnlessReplaced();
}

void boot();
