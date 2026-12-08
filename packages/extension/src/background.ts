import {
  CaptureScreenshotParamsSchema,
  CaptureZoomParamsSchema,
  ConsoleReadParamsSchema,
  DialogHandleParamsSchema,
  InputDragParamsSchema,
  InputKeyParamsSchema,
  InputMouseParamsSchema,
  InputScrollParamsSchema,
  InputScrollToParamsSchema,
  InputTypeParamsSchema,
  JsEvaluateParamsSchema,
  NetworkReadParamsSchema,
  PageFindParamsSchema,
  PageReadParamsSchema,
  PageTextParamsSchema,
  PageFormInputParamsSchema,
  PageUploadParamsSchema,
  PlanSetParamsSchema,
  TabsCloseParamsSchema,
  TabsContextParamsSchema,
  TabsCreateParamsSchema,
  TabsNavigateParamsSchema,
  UploadPathParamsSchema,
  WindowResizeParamsSchema,
} from "@local-chrome-mcp/shared";
import {
  handleTabCreated,
  handleTabRemoved,
  handleTabReplaced,
  tabsClose,
  tabsContext,
} from "./agentWindow.js";
import {
  APPROVALS_KEY,
  handleApprovalMessage,
  handleApprovalSettingsChange,
  handleSocketClosed,
  handleTabClosed,
  refreshPromptBadge,
  setWaitNotifier,
} from "./approvals.js";
import { captureScreenshot, captureZoom } from "./capture.js";
import {
  connectUnlessReplaced,
  createKeepAlive,
  ensureKeepAlive,
  handleAlarm,
  handleSettingsChange,
  reconnectNow,
  sendNotification,
  setCancelHandler,
  setRequestHandler,
  setStateListener,
} from "./connection.js";
import { sendToContent } from "./contentBridge.js";
import {
  bridgeConnectionChanged,
  handleDebuggerDetach,
  handleDebuggerEvent,
  restoreAttached,
} from "./debugger.js";
import { dialogHandle, initDialogs } from "./dialogs.js";
import { inputDrag, inputKey, inputMouse, inputScroll, inputScrollTo, inputType } from "./input.js";
import { initJs, jsEvaluate } from "./js.js";
import { tabsNavigate } from "./navigation.js";
import { consoleRead, initObserve, networkRead } from "./observe.js";
import {
  handleCommitted,
  handleNavigationError,
  handleRulesSettingsChange,
  handleTabGroupChanged,
  refreshNetRules,
} from "./netRules.js";
import { pageFind, pageRead } from "./pageRead.js";
import { planSet } from "./plan.js";
import { tabsCreateChecked } from "./permissions.js";
import { parsePopupMessage } from "./popupModel.js";
import { cancelRequest, registerMethod, route } from "./router.js";
import { handleStorageChanged } from "./settings.js";
import { pageUpload, uploadPath } from "./upload.js";
import { windowResize } from "./window.js";

// D-058: close `storage.local` to content scripts before any other storage call.
void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

// MV3 rule: register every listener synchronously at top level.
chrome.runtime.onInstalled.addListener(() => void createKeepAlive());
chrome.runtime.onStartup.addListener(() => void createKeepAlive());
chrome.alarms.onAlarm.addListener((alarm) => {
  void handleAlarm(alarm.name);
});
chrome.storage.onChanged.addListener((changes, area) => {
  handleStorageChanged(changes, area, (change) => {
    void handleSettingsChange(change.oldValue, change.newValue);
    handleRulesSettingsChange(change);
    void handleApprovalSettingsChange(change.newValue);
  });
  // The Allow Once hosts have allow rules (TSD-04 section 6.3, D-149). A denied host has no
  // open approval prompt (TSD-04 section 6.4).
  if (area === "session" && APPROVALS_KEY in changes) {
    refreshNetRules();
    void refreshPromptBadge();
  }
});

chrome.tabs.onCreated.addListener((tab) => {
  void handleTabCreated(tab);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void handleTabRemoved(tabId);
  void handleTabClosed(tabId);
  void refreshPromptBadge();
});

chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  void handleTabReplaced(addedTabId, removedTabId);
});
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  handleTabGroupChanged(changeInfo);
  // The badge shows WAIT while an MCP tab shows the approval prompt (TSD-04 section 3).
  if (changeInfo.url !== undefined || "groupId" in changeInfo) void refreshPromptBadge();
});
chrome.webNavigation.onCommitted.addListener((details) => {
  void handleCommitted(details);
});
chrome.webNavigation.onErrorOccurred.addListener((details) => {
  void handleNavigationError(details);
});
chrome.debugger.onEvent.addListener(handleDebuggerEvent);
chrome.debugger.onDetach.addListener(handleDebuggerDetach);
initDialogs();
initJs();
initObserve();
setStateListener((state) => {
  bridgeConnectionChanged(state === "connected");
  // A closed socket stops all approval waits (TSD-04 section 6.4).
  if (state !== "connected") handleSocketClosed();
});

registerMethod("tabs.context", {
  gated: false,
  params: TabsContextParamsSchema,
  handler: (p) => tabsContext(p.createIfEmpty),
});
// `tabs.create` has no `tabId`. It checks the target URL instead (TSD-04 section 6, step 5).
registerMethod("tabs.create", {
  gated: false,
  params: TabsCreateParamsSchema,
  handler: (p, context) => tabsCreateChecked(p, context),
});
// `tabs.close` has no host check and needs no debugger (D-159). It skips the tab queue, so it
// does not wait behind a call that waits for an approval, and it works while a dialog is open.
registerMethod("tabs.close", {
  gated: true,
  skipUrlChecks: true,
  debugger: "none",
  params: TabsCloseParamsSchema,
  handler: (p) => tabsClose(p.tabId),
});
// `tabs.navigate` checks the target URL itself, so the gate skips the current URL (D-047).
// It must work on a page that refuses a debugger (D-082).
registerMethod("tabs.navigate", {
  gated: true,
  checksTargetUrl: true,
  debugger: "ifPossible",
  params: TabsNavigateParamsSchema,
  handler: tabsNavigate,
});
// `update_plan` grants nothing: the plan only reports the domains (D-032).
registerMethod("plan.set", {
  gated: false,
  params: PlanSetParamsSchema,
  handler: planSet,
});
registerMethod("window.resize", {
  gated: true,
  params: WindowResizeParamsSchema,
  handler: windowResize,
});
// The DOM tools need no CDP, so they work when a frame of another extension blocks the
// debugger (D-094).
registerMethod("page.read", {
  gated: true,
  debugger: "ifPossible",
  params: PageReadParamsSchema,
  handler: pageRead,
});
registerMethod("page.find", {
  gated: true,
  debugger: "ifPossible",
  params: PageFindParamsSchema,
  handler: pageFind,
});
registerMethod("page.text", {
  gated: true,
  debugger: "ifPossible",
  params: PageTextParamsSchema,
  handler: (p) => sendToContent(p.tabId, "page.text", { maxChars: p.maxChars }),
});
registerMethod("page.formInput", {
  gated: true,
  debugger: "ifPossible",
  params: PageFormInputParamsSchema,
  handler: (p) => sendToContent(p.tabId, "page.formInput", { ref: p.ref, value: p.value }),
});
registerMethod("page.upload", {
  gated: true,
  debugger: "ifPossible",
  params: PageUploadParamsSchema,
  handler: pageUpload,
});
// The host path needs CDP `DOM.setFileInputFiles` (D-004), so an attach failure fails the call.
registerMethod("upload.path", { gated: true, params: UploadPathParamsSchema, handler: uploadPath });
registerMethod("input.mouse", { gated: true, params: InputMouseParamsSchema, handler: inputMouse });
registerMethod("input.drag", { gated: true, params: InputDragParamsSchema, handler: inputDrag });
registerMethod("input.type", { gated: true, params: InputTypeParamsSchema, handler: inputType });
registerMethod("input.key", { gated: true, params: InputKeyParamsSchema, handler: inputKey });
registerMethod("input.scroll", {
  gated: true,
  params: InputScrollParamsSchema,
  handler: inputScroll,
});
registerMethod("input.scrollTo", {
  gated: true,
  params: InputScrollToParamsSchema,
  handler: inputScrollTo,
});
registerMethod("js.evaluate", { gated: true, params: JsEvaluateParamsSchema, handler: jsEvaluate });
// The gate attaches the debugger, so a first read on a tab starts the capture (TSD-07 section 1).
registerMethod("console.read", {
  gated: true,
  params: ConsoleReadParamsSchema,
  handler: consoleRead,
});
registerMethod("network.read", {
  gated: true,
  params: NetworkReadParamsSchema,
  handler: networkRead,
});

// `capture.screenshot` skips the tab queue and works while a dialog is open (TSD-04 section 6).
// Screenshots attach the debugger only for the CDP fallback (D-093, D-095).
registerMethod("capture.screenshot", {
  gated: true,
  debugger: "none",
  params: CaptureScreenshotParamsSchema,
  handler: captureScreenshot,
});
registerMethod("capture.zoom", {
  gated: true,
  debugger: "none",
  params: CaptureZoomParamsSchema,
  handler: captureZoom,
});

// `dialog.handle` skips the tab queue and works while a dialog is open (D-034).
registerMethod("dialog.handle", {
  gated: true,
  params: DialogHandleParamsSchema,
  handler: dialogHandle,
});

setRequestHandler(route);
setCancelHandler(cancelRequest);
setWaitNotifier(sendNotification);

chrome.runtime.onMessage.addListener((raw: unknown, sender) => {
  void handleApprovalMessage(raw, sender);
  const message = parsePopupMessage(raw, sender, chrome.runtime.id);
  if (!message) return;
  void (message.type === "popup-open" ? connectUnlessReplaced() : reconnectNow());
});

/** Check the keep-alive alarm (D-107). Read settings and connect if a token is set, else show the no-token badge. */
export async function boot(): Promise<void> {
  void ensureKeepAlive();
  refreshNetRules();
  void restoreAttached();
  void refreshPromptBadge();
  await connectUnlessReplaced();
}

void boot();
