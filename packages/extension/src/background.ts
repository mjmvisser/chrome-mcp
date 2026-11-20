import {
  connectNow,
  handleAlarm,
  handleSettingsChange,
  KEEPALIVE_ALARM,
  reconnectNow,
  setRequestHandler,
} from "./connection.js";
import { isPopupMessage } from "./popupModel.js";
import { route } from "./router.js";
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

setRequestHandler(route);

chrome.runtime.onMessage.addListener((message: unknown) => {
  if (!isPopupMessage(message)) return;
  void (message.type === "popup-open" ? connectNow() : reconnectNow());
});

/** Read settings and connect if a token is set. Otherwise show the no-token badge. */
export async function boot(): Promise<void> {
  await connectNow();
}

void boot();
