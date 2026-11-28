# TSD-04: Extension runtime

Parent: [SDD](../SDD.md) · Package: `packages/extension` · Decisions: D-006, D-016, D-024, D-026, D-030, D-031, D-032, D-034, D-040, D-082, D-083, D-126

## 1. Manifest

```json
{
  "manifest_version": 3,
  "name": "Agent Bridge",
  "version": "0.1.0",
  "description": "Local bridge between Chrome and a local MCP server.",
  "minimum_chrome_version": "120",
  "background": { "service_worker": "background.js", "type": "module" },
  "action": { "default_popup": "popup.html", "default_title": "Agent Bridge" },
  "options_page": "options.html",
  "permissions": ["tabs", "tabGroups", "scripting", "debugger", "storage", "alarms", "webNavigation", "declarativeNetRequest"],
  "host_permissions": ["<all_urls>"],
  "icons": { "16": "icons/16.png", "32": "icons/32.png", "48": "icons/48.png", "128": "icons/128.png" }
}
```

| Permission | Why |
|---|---|
| `tabs` | Read the URL of every tab, including `chrome://` pages, for the restricted-URL check. Host permissions do not cover `chrome://` URLs. |
| `tabGroups` | MCP group |
| `scripting` | Inject the content script; read the viewport size |
| `debugger` | CDP input, JavaScript, console, network, dialogs, file input |
| `storage` | Settings, shortcuts, session state |
| `alarms` | Wake the worker every 30 s |
| `webNavigation` | Wait for `DOMContentLoaded` and `load` |
| `declarativeNetRequest` | Allowlist enforcement for MCP tabs (D-032) |
| `<all_urls>` | `captureVisibleTab`, script injection, and network rules on any page the agent opens |

There is no `content_scripts` key (D-016) and no `key` field. Unpacked extension ids depend on the folder path, so the server does not pin the id by default.

## 2. Service worker modules

| Module | Responsibility |
|---|---|
| `background.ts` | Register all listeners synchronously at top level (MV3 rule), then call `boot()`. |
| `connection.ts` | WebSocket client, `hello`, heartbeat, reconnect (TSD-01 sections 4, 6, 7). |
| `router.ts` | Map bridge methods to handlers. Validate params with `shared/methods.ts`. Keep one FIFO queue per tab for gated methods; `dialog.handle` and `capture.screenshot` skip it (D-034). A queued call that starts after its deadline fails with `TIMEOUT` (D-051). Apply the permission gate: `permissions.ts` runs steps 1-5, the router runs steps 6 and 7. |
| `badge.ts` | Badge text and color. |
| `settings.ts` | Typed access to `chrome.storage.local`, change events. |
| `agentWindow.ts` | Agent window, MCP group, MCP tab set (section 5). |
| `permissions.ts` | Permission gate and restricted-URL check. |
| `netRules.ts` | `declarativeNetRequest` session rules (section 6.3). |
| `debugger.ts` | Attach, detach, send commands, route events (section 7). |
| `util.ts` | Helpers that more than one module uses: `delay(ms)` and `messageOf(err)`. |
| `dialogs.ts` | Dialog state per tab, file chooser events (section 8). |
| `contentBridge.ts` | Inject the content script and send messages to it. |
| `navigation.ts` | `tabs.navigate` with wait conditions. |
| `capture.ts` | Screenshot pipeline (TSD-06 section 5). |
| `input.ts` | CDP mouse and keyboard (TSD-06). |
| `upload.ts` | `page.upload` and `upload.path` for `upload_image` (TSD-05 section 8, TSD-06 section 8). |
| `observe.ts` | Console and network buffers (TSD-07). |
| `shortcuts.ts`, `plan.ts` | Storage-backed handlers. |
| `optionsModel.ts` | Options page messages and their sender check, which the worker uses; the page checks, export text, and import checks (section 12). |

## 3. Connection and badge

States: `disconnected`, `connecting`, `handshaking`, `connected`, `error`.

| State | Badge text | Badge color | Tooltip |
|---|---|---|---|
| `connected` | `ON` | `#1a7f37` (green) | `Connected to <sessionLabel> on port <p>` |
| any other | `OFF` | `#cf222e` (red) | `Not connected: <last error or "waiting for server">` |

- `boot()` reads settings. If a token is set, it connects, unless the last verified close was 4003 (TSD-01 section 6). A cold wake from the alarm runs `boot()` first, so `boot()` follows the alarm rule.
- Only one socket or connect attempt exists at a time. `connection.ts` gives each socket an id and ignores events from sockets that are no longer current. An alarm and a backoff timer that fire together cannot open two sockets, so the server never sends 4003 to the extension's own older socket.
- If no token is set, the badge is `OFF` and the tooltip says "Paste the token in the popup".
- The connection state and last error are mirrored to `chrome.storage.session`, so the popup can read them while the worker sleeps.
- On `hello` from a session label different from the last one, the extension clears the stored plan.

### 3.1 Keep-alive

- `chrome.alarms.create("lcm-keepalive", { periodInMinutes: 0.5 })` at install and startup.
- At each service worker start, `boot()` creates the alarm if `chrome.alarms.get("lcm-keepalive")` finds none (D-107). Chrome documents that alarms can be lost, for example at a browser restart.
- Alarm handler: if no socket or connect attempt exists, connect now, unless the last close was a 4003 from a verified socket (TSD-01 section 6, D-042). After 4002 the alarm retries, so a rebuilt server or extension reconnects without user action. If connected, do nothing. A connect attempt that hangs ends at the 10 s connect deadline (TSD-01 section 7, D-107). The next alarm or backoff step then connects.
- The stop code (4002 or 4003) is stored in `chrome.storage.session`, so the rules hold after a worker restart. An accepted `hello`, a settings change, and the popup "Save and reconnect" button clear it.

## 4. Settings

`chrome.storage.local` key `settings`:

```ts
{
  port: number = 18765,
  token: string = "",
  allowlistMode: "all" | "allowlist" = "allowlist",   // D-031
  allowlist: string[] = ["localhost", "127.0.0.1"],   // D-031
  allowAnyTab: boolean = false                        // D-006
}
```

Other keys: `shortcuts: Shortcut[]`.

At each worker start, before any other storage call, the worker calls `chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })`. Content scripts then cannot read the token (D-058).

`chrome.storage.session` keys: `agentWindowId`, `groupId`, `popupTabIds: number[]`, `attachedTabIds: number[]`, `dialogs: Record<tabId, Dialog>`, `plan` (`PlanSchema` in `shared/methods.ts`), `connection: { state, lastError, sessionLabel, serverVersion }`, `imageTier` (from the `hello` result, TSD-01 section 2).

A change to `port` or `token` closes the socket and reconnects at once. A change to the allowlist updates the network rules.

## 5. Agent window, MCP group, MCP tabs

### 5.1 Agent window (D-024)

- `ensureAgent()`:
  1. If `agentWindowId` and `groupId` from `storage.session` still exist, return them.
  2. Else look for a group titled `"MCP Agent"` in any window. Adopt that window as the agent window only if every tab in it belongs to the group. Otherwise ignore the group, so a user window is never adopted.
  3. Else `chrome.windows.create({ url: "about:blank", type: "normal", focused: false, width: 1280, height: 800 })`. Group its tab with `chrome.tabs.group`, then `chrome.tabGroups.update(gid, { title: "MCP Agent", color: "orange" })`.
- `tabs.create` opens tabs with `windowId: agentWindowId` and groups them at once.
- If the user closes the agent window, the group is gone. The next `createIfEmpty` or `tabs_create_mcp` opens a new agent window.
- The extension never focuses the agent window and never changes other windows.

### 5.2 MCP tabs (D-030)

A tab is an MCP tab if one of these is true:

- It is in the MCP group.
- Its `openerTabId` is an MCP tab. In a normal window, the extension adds it to the group (`chrome.tabs.onCreated`). In a popup window, it stores the id in `popupTabIds`.

The check for the MCP group reads `groupId` from `storage.session`. If `groupId` is missing (after an extension reload), the check runs the search of section 5.1, step 2, which never creates a window. A tab that is still in the MCP group is therefore an MCP tab with no call to `tabs_context_mcp` first.

`chrome.tabs.onRemoved` removes ids from `popupTabIds`. Every change to the MCP tab set updates the network rules (6.3).

A new tab from the opener rule can start loading before its id is in the rules. On `webNavigation.onCommitted` (main frame) in an MCP tab, in `allowlist` mode, if the host is not allowed, the extension calls `chrome.tabs.update(tabId, { url: "blocked.html?host=<host>" })`. The extension page `blocked.html` names the host and tells the user to approve it in the popup. Gated calls on that tab return `DOMAIN_NOT_ALLOWED` with the host (D-032). A main-frame `onErrorOccurred` with `net::ERR_BLOCKED_BY_CLIENT` in an MCP tab, in `allowlist` mode, also sends the tab to `blocked.html?host=<host>` (D-052).

## 6. Permission gate

Order of checks for each gated method:

1. `tabId` exists, else `TAB_NOT_FOUND`.
2. Tab is an MCP tab, or `allowAnyTab` is true, else `TAB_NOT_IN_GROUP`.
3. Tab URL is not restricted, else `RESTRICTED_URL`.
4. In `allowlist` mode, the tab URL matches the allowlist, else `DOMAIN_NOT_ALLOWED`. `about:blank` and `file://` (when file access is on) always pass. A tab on the extension's own `blocked.html` fails with `DOMAIN_NOT_ALLOWED` and the blocked host (section 5.2), in both modes, also after the user approves the host (D-050).
5. For `tabs.navigate` and `tabs.create`, steps 3 and 4 apply to the target URL before navigation. `tabs.navigate` skips steps 3 and 4 on the tab's current URL, so the agent can leave a blocked or restricted page. For the keywords: `reload` checks the current URL before it reloads, and `back` and `forward` check the committed URL (section 10, D-050).
6. If the tab has an open dialog and the method is not `dialog.handle` or `capture.screenshot`, fail with `DIALOG_OPEN`.
7. If the debugger is not attached to the tab, attach it (D-026). For `tabs.navigate`, an attach failure does not fail the call, and a `declined` tab stays declined (D-082). The agent can then leave a page that refuses a debugger. `page.read`, `page.find`, `page.text`, `page.formInput`, and `page.upload` attach in the same way, because they need no CDP (D-094). The other methods fail with the attach error. `capture.screenshot` and `capture.zoom` do not attach, and they leave a `declined` tab declined (D-095). They attach only for the CDP fallback of TSD-06 section 5.1, and only if possible.

Discarded tab (D-091): if `chrome.tabs.get` in step 1 gives `discarded: true`, step 7 changes:

- For `tabs.navigate`, the extension does not attach. The navigation of the call loads the tab.
- For `capture.screenshot` and `capture.zoom`, the extension does not attach or reload. The capture activates the tab, and Chrome loads it.
- For other methods, the extension calls `chrome.tabs.reload` before the attach. It waits for the main-frame `webNavigation.onCompleted` or `onErrorOccurred` of the tab (not `net::ERR_ABORTED`). The wait ends at the deadline of the call (D-051), with `TIMEOUT`.
- Chrome gives the tab a new id when it discards it, and fires `chrome.tabs.onReplaced` and `chrome.debugger.onDetach` (`target_closed`) for the old id. The new tab stays in the MCP group, so step 2 passes, and `onReplaced` adds it to `popupTabIds` when the old id was there (section 5.2). The `target_closed` detach drops the old id from `attachedTabIds` (section 7). Verified in Chromium 1255, also for the active tab. The reload keeps the new id.

### 6.1 Restricted URLs

`chrome://`, `chrome-untrusted://`, `chrome-error://`, `devtools://`, `edge://`, `view-source:`, `chrome-extension://` (any), `https://chromewebstore.google.com/`, `https://chrome.google.com/webstore`. `file://` is restricted unless `chrome.extension.isAllowedFileSchemeAccess()` is true. `about:` pages other than `about:blank` are restricted.

### 6.2 Allowlist patterns

Matcher in `shared/allowlist.ts`.

| Pattern | Matches |
|---|---|
| `example.com` | `example.com` and every subdomain, any scheme (`http`, `https`), any port |
| `*.example.com` | Subdomains only |
| `localhost:3000` | That host and port only |
| `127.0.0.1` | That IP, any port |

Hostnames are compared after lowercasing and IDNA conversion (`new URL().hostname`). The pattern `localhost` matches `*.localhost` by the first rule.

Grammar: `["*."] host [":" port]`, where `host` is a DNS name or an IPv4 address. No scheme, path, or other wildcard. IPv6 literals and IP ranges are not supported in v1.

Validation (D-032), applied when the user adds a pattern and when the popup approves plan domains:

- Reject a pattern that does not match the grammar.
- Reject a single-label host other than `localhost`.
- Reject a host (after removing `*.`) that equals an entry in the built-in public-suffix list in `shared/allowlist.ts`.
- The popup shows the reason for a rejection next to the input.

### 6.3 Network rules (D-032)

In `allowlist` mode, `netRules.ts` keeps these `declarativeNetRequest` session rules:

| Rule | Priority | Action | Condition |
|---|---|---|---|
| Block | 1 | `block` | `tabIds`: all MCP tabs; `resourceTypes`: `main_frame` |
| Allow, one per pattern | 2 | `allow` | `tabIds`: all MCP tabs; `resourceTypes`: `main_frame`; `regexFilter` (RE2 syntax, under 2 KB) compiled from the pattern by `shared/allowlist.ts` |

- With "Allow any tab" on, the rules apply to MCP tabs only. Other tabs are checked by step 4 of the gate only.
- In `all` mode there are no rules.
- While the MCP tab set is empty, there are no rules. Chrome rejects an empty `tabIds` list.
- Iframes and subresources are not blocked (D-032).
- Chrome allows at most 1000 regex rules, so the allowlist is limited to 900 patterns.
- Rules are replaced as one `updateSessionRules` call (remove all, add all), so there is no gap.
- A blocked load shows `net::ERR_BLOCKED_BY_CLIENT`. `navigation.ts` maps it to `DOMAIN_NOT_ALLOWED`.
- The regex compiler is unit tested against the matcher, so both give the same answer for the same URL (EX-9).

## 7. Debugger manager

```ts
attach(tabId): Promise<void>               // idempotent; shares one in-flight promise per tab
attachIfPossible(tabId): Promise<boolean>  // gate step 7 for tabs.navigate and the DOM tools (D-082, D-094); never rejects; true if the tab has a session
send<T>(tabId, method, params?): Promise<T> // attaches first if needed
sendIfAttached(tabId, method, params?): Promise<void> // cleanup commands; never attaches
reportDetached(err): void                  // the router gives it the error that the agent gets (B-108)
on(method, handler: (tabId, params) => void): () => void      // returns the unsubscribe function
onAttached(handler: (tabId) => void): () => void              // attach or adoption, after the enable commands
onDetached(handler: (tabId, reason) => void): () => void      // Chrome detach and detach(tabId)
isAttached(tabId): boolean
detach(tabId), detachAll(): Promise<void>
```

- `input.ts`, `capture.ts`, `observe.ts`, and `js.evaluate` use `send` for commands and `on` for events. Event handlers run synchronously. An error in one handler does not stop the others.
- Cleanup commands use `sendIfAttached`: `Input.setInterceptDrags { enabled: false }` at the end of a drag, `Runtime.releaseObject` in `js.evaluate`, and `Page.crash` for a stuck tab. If the tab has no session, `sendIfAttached` sends nothing and resolves. If Chrome says that the session is gone, or that the session ended during the command, it drops the tab state and resolves. A cleanup command thus does not attach again after the user cancels the infobar, and it does not use the one `DEBUGGER_DETACHED` result.
- Protocol version `"1.3"`.
- After attach: `Runtime.enable`, `Log.enable`, `Network.enable`, `Page.enable`, `Page.setInterceptFileChooserDialog { enabled: true }`. If one of these fails, the extension detaches, runs the `onDetached` handlers, and returns `DEBUGGER_ATTACH_FAILED`. TSD-07 owns the console and network handlers. Section 8 owns the dialog handlers.
- The ids of attached tabs are stored in `attachedTabIds`.
- `onDetach(source, reason)`:
  - `target_closed`: drop the tab state.
  - `canceled_by_user`: drop the tab state and mark it `declined`. The next gated call on that tab returns `DEBUGGER_DETACHED` once, so the agent asks the user. The call after that may attach again. The `declined` mark is in memory only.
  - `onDetach` also fires when DevTools opens on the tab. Any reason other than `target_closed` is treated like `canceled_by_user`.
- `detach(tabId)` runs the `onDetached` handlers itself, because Chrome fires no `onDetach` for a detach by the extension.
- The `onAttached` handlers run at the end of an attach, also when `attach` adopts a session of this extension. They run after the enable commands, so events of the session can come before them. The re-adoption on wake does not run them. `observe.ts` uses them to start the capture state, the page URL lookup (TSD-07 section 1), and the main frame id lookup (TSD-07 section 3.1).
- On wake: the ids in `attachedTabIds` count as attached at once. For each id, send `Runtime.evaluate { expression: "1" }` in the background. If it fails with a "not attached" error, drop the tab state. Else enable the domains again (enable calls are idempotent). `chrome.debugger.getTargets()` is not used for this, because its `attached` flag is true for any debugger client.
- No call waits for the probe. While a dialog is open, `Runtime.evaluate` gets no answer, and `dialog.handle` must still work.
- If `send` gets a "not attached" error, the session ended while the worker was stopped. Chrome did not run the command. `send` drops the tab state, attaches again, and sends the command one more time.
- If `send` gets the error `Detached while handling command`, Chrome ended the session while the command ran (D-100). The command can have taken effect, so `send` does not send it again. This also applies to the command that `send` sends one more time. The call returns `DEBUGGER_DETACHED` with the extension's own hint (TSD-01 `data.hint`): "The action may have run. Examine the page (for example with `computer` `screenshot` or `read_page`) before you repeat the action."
  - This result uses up the `declined` mark only if the agent gets it (B-108). Then the next gated call attaches again. If a frame of another extension ended the session, that attach gives `DEBUGGER_BLOCKED`. The extension does not attach again to find the cause.
  - The router decides if the agent gets the result. When a gated or ungated call fails, the router gives the error to `reportDetached(err)` of the debugger manager. It does not do this if a dialog or a file chooser already resolved the call (section 8, D-083), or if the call deadline passed (D-051). In those cases, the server already returned a result to the agent. `reportDetached` changes the marks only for a `DEBUGGER_DETACHED` error from `send`.
  - A late rejection that the agent does not get thus keeps the `declined` mark. Examples: a `js.evaluate` call that already returned `TIMEOUT` (TSD-06 section 6), and a call that a dialog resolved. The next gated call then gets the one `DEBUGGER_DETACHED` result, and the extension does not attach again without a request from the user.
  - `onDetach` can arrive before or after `reportDetached`. If it arrived before, `reportDetached` removes the `declined` mark. If it did not arrive, `reportDetached` marks the tab `detachReported`. Then `onDetach` removes that mark and does not mark the tab `declined`. Both orders thus give one `DEBUGGER_DETACHED` result. A successful attach also removes the `detachReported` mark.
  - The error text does not give the detach reason. A tab that closes during the command (`target_closed`) thus also gives `DEBUGGER_DETACHED`. The next call on the closed tab gets `TAB_NOT_FOUND` from gate step 1.
- If `chrome.debugger.attach` fails with "already attached", the session can be this extension's own, from a worker that lost its state. The probe above decides: an answer means the session is adopted.
- `detachAll()` runs after 60 s with no bridge connection. The connection state listener starts the timer when the state leaves `connected` and stops it on `connected`.
- Infobar wait (D-086): Chrome shows the debugging infobar when the first debugger session of the extension starts. The infobar appears some time after the attach and makes the viewport approximately 55 CSS px shorter. If no other tab has a session, `attach` reads the tab height from `chrome.tabs.get` before the attach. After the attach, it reads the height every 50 ms until the height changes, for at most 1000 ms. An adopted session does not wait.
- On a discarded tab, `chrome.debugger.attach` works, but no CDP command gets an answer until the tab loads. Then the commands that wait complete. Verified in Chromium 1255. Thus the gate loads a discarded tab before the attach (section 6, D-091).
- Attach failures map to these codes:
  - `DEBUGGER_BLOCKED`: the Chrome error text is "Cannot access a chrome-extension:// URL of different extension". Chrome refuses a debugger on a page that holds a frame of another extension (D-094). The same refusal of an enable command after the attach, or of a command in `send`, also gives `DEBUGGER_BLOCKED`. The frame can load after the attach.
  - `RESTRICTED_URL`: another Chrome error text that starts with "Cannot access".
  - `DEBUGGER_ATTACH_FAILED`: all other failures, for example another client or a page type that refuses.
- When a frame of another extension loads in a tab that has a session, Chromium ends the session. `attachedTabIds` loses the tab, and the next attach fails with `DEBUGGER_BLOCKED`. Verified in Chromium 1255 (EX-27). On Chrome 158 on macOS, the session ended during a CDP command, with the error `Detached while handling command` (D-094). That command returns `DEBUGGER_DETACHED`, and the next call returns `DEBUGGER_BLOCKED` (D-100).

## 8. Dialogs and file chooser (D-026)

| CDP event | Action |
|---|---|
| `Page.javascriptDialogOpening` | Store `{ type, message, defaultPrompt, url }` in `dialogs[tabId]`. Resolve every pending request on that tab with `{ dialog: { type, message, defaultPrompt? } }`. `defaultPrompt` is set for a `prompt` only. Abandon the underlying calls; drop their late results. |
| `Page.javascriptDialogClosed` | Delete `dialogs[tabId]`. |
| `Page.fileChooserOpened` | The pending request on that tab resolves with `{ fileChooser: { note } }`. The note is `File chooser intercepted. Use upload_image with the ref of the file input (read_page shows hidden file inputs).` No state is stored. |

- A pending request is a gated call in the tab queue, also one that did not start. A call that did not start when the dialog opened does not run (D-083). The queue does not wait for an abandoned call.
- `dialog.handle` and `capture.screenshot` are not resolved by these events.
- `capture.screenshot` uses `captureVisibleTab`, which works while a dialog is open. The CDP fallback (TSD-06 section 5.1) can get no answer while a dialog blocks the renderer, so its 2000 ms time limit ends it.
- A dialog that is open before a call arrives does not resolve the call. Gate step 6 fails it with `DIALOG_OPEN`.
- `dialogs` is also in memory. The worker reads `storage.session` once after a start, so gate step 6 holds after a worker restart.
- At the end of a debugger session, `dialogs[tabId]` is deleted, because no `javascriptDialogClosed` can arrive.

`dialog.handle` calls `Page.handleJavaScriptDialog { accept, promptText }`. It sends `promptText` only when `text` is set. The result is `{ type, message }` of the dialog. If no dialog is open, it returns `INVALID_ARGUMENT`. If Chrome answers "No dialog is showing" (the user closed the dialog first), it deletes the state and returns `INVALID_ARGUMENT`. After a successful answer, it deletes `dialogs[tabId]` at once, so the next call does not race the `javascriptDialogClosed` event. A dialog that opened during the answer is a different dialog and stays.

## 9. Content script bridge

- `ensureContent(tabId)`: `chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content.js"] })`. The script compares `globalThis.__lcmContent` with its own build id. If equal, it returns early. If different, it replaces the old instance.
- After an extension reload, Chrome runs the content script in a new isolated world. Verified in Chromium 159 by EX-14, for a new and for the same build id: the new injection does not see `__lcmContent` of the old instance, and `sendMessage` gets "Receiving end does not exist" from the old one. The inject-and-retry below loads the new build. The guard's replace branch does not run on a reload.
- Messages: `chrome.tabs.sendMessage(tabId, { op, params }, { frameId: 0 })`. The content script returns `{ ok: true, result } | { ok: false, code, message }`.
- If `sendMessage` fails with "Receiving end does not exist" (new document), inject and retry once.
- Exception: `sendToCurrentContent(tabId, op, params)` does not inject. The hit test after a click uses it (TSD-06 section 2).

## 10. Navigation

The extension trims `url` and compares it in lowercase with the keywords `back`, `forward`, and `reload` (D-055). Any other value is a URL.

| `url` | Chrome call |
|---|---|
| URL | `chrome.tabs.update(tabId, { url })` |
| `back` / `forward` | `chrome.tabs.goBack` / `chrome.tabs.goForward`. If Chrome rejects the call, run `history.back()` / `history.forward()` in the tab when `navigation.canGoBack` / `canGoForward` is true (D-048). Else `INVALID_ARGUMENT`. The Navigation API lists same-origin entries only, so a cross-origin entry that Chrome refuses gives `INVALID_ARGUMENT`. |
| `reload` | `chrome.tabs.reload(tabId)` |

Wait conditions (main frame only, `frameId === 0`), all bounded by `timeoutMs`:

| `waitUntil` | Done when |
|---|---|
| `domcontentloaded` | `webNavigation.onDOMContentLoaded` |
| `load` | `webNavigation.onCompleted` |
| `networkidle` | `onCompleted`, then 500 ms with zero in-flight requests (TSD-07 section 3.4) |

- Listeners are registered before the navigation call.
- `reload` checks the current URL with gate steps 3 and 4 before it reloads. For `back` and `forward`, the main-frame `onCommitted` URL is checked with steps 3 and 4. On failure the call returns `DOMAIN_NOT_ALLOWED` or `RESTRICTED_URL` without the page's URL or title, and in `allowlist` mode the tab goes to `blocked.html?host=<host>` (D-050).
- A request that waited in the per-tab queue gets only the rest of its time: the wait for the page uses `timeoutMs` minus the time in the queue. A request whose deadline passed in the queue fails with `TIMEOUT` and does not run (D-051).
- Only events after this call's own `webNavigation.onCommitted` count. An `onCompleted` from an earlier load is ignored.
- A load that started before the call (for example `tabs.create` with a `url`) can commit after the listeners exist. `onCommitted` counts only after the main-frame `onBeforeNavigate` of this call.
- If the tab already loads the target URL (`pendingUrl` equals it), the extension does not call `chrome.tabs.update`. Chrome rejects that call with `Navigation rejected.` The load in flight is the load of this call. If `chrome.tabs.update` rejects with that text and the tab then shows the target as `pendingUrl`, the extension treats the call the same way. Else the call fails with `INTERNAL`.
- `webNavigation.onErrorOccurred` for the main frame returns the error text with `waited: error`, as a successful call (D-049). `net::ERR_BLOCKED_BY_CLIENT` maps to `DOMAIN_NOT_ALLOWED`. `net::ERR_ABORTED` is ignored: Chrome sends it for a load that a newer navigation replaces. A URL that starts a download therefore ends with `waited: timeout`.
- A same-document navigation (hash change, `history.pushState`) fires no `onCommitted`. It completes on `onReferenceFragmentUpdated` or `onHistoryStateUpdated`, but only while this call has seen no `onCommitted`. After a cross-document commit, these events are ignored, so a page that calls `history.replaceState` while it loads does not end the wait early.
- `webNavigation.onTabReplaced` (prerender): continue with the new tab id, add it to the MCP tab set, and return the new id.
- A dialog during navigation (`beforeunload`) resolves the call with `dialog` set (section 8).
- `networkidle`: after this call's main-frame `onCompleted`, the extension waits until the tab had zero in-flight requests for 500 ms (`whenNetworkIdle`, TSD-07 section 3.4). A new request starts the 500 ms again. The document request of an iframe counts until its response arrives (D-108). If the tab has no debugger session at `onCompleted`, the call ends with `waited: load` (D-099). If the session ends during the 500 ms wait, the call also ends with `waited: load`. A tab that does not become idle ends with `waited: timeout`.
- A same-document navigation ends with `waited: load` for all `waitUntil` values, also for `networkidle`.
- A discarded tab (D-091): the gate does not attach the debugger (section 6). The Chrome call loads the tab.
- Stuck tab (D-089): a timed-out `js.evaluate` can leave the renderer in a busy loop (TSD-06 section 6). Then no load in that renderer finishes. If the tab is stuck, the extension sends CDP `Page.crash` after it registers the listeners and before the Chrome call. It waits for the CDP event `Inspector.targetCrashed` of the tab, or for the answer to `Page.crash`, or for the end of `timeoutMs`. Then it makes the Chrome call. The tab id, the MCP group, and the debugger session stay.
- Chrome answers `Page.crash` only when the next navigation starts, with the error "Target crashed". A Chrome call made before the crash starts a load that does not finish. Verified in Chromium 1255. `Inspector.targetCrashed` arrives without `Inspector.enable`.

## 11. Popup

Plain TypeScript and CSS. No framework, no remote resources. Width 360 px.

| Section | Content |
|---|---|
| Status | Colored dot, state text, port, owner session label, server version, last error |
| Connection | Port input; token input (password field) with Show; Save and reconnect button. The user pastes the token with the keyboard (D-038). |
| Token help | "Run `npm run token` in the Dev Container and paste the result." A Generate button makes a token and shows the command that writes it to `.local-chrome-mcp/token`, for users who prefer to start from the browser. |
| Permissions | Mode radio `All sites` / `Allowlist`; domain list with remove buttons and the effective scope of each pattern ("example.com and all subdomains"); add-domain input with validation messages; "Allow any tab" toggle |
| Plan | Plan title and step checklist (read only); blocked domains with their effective scope and "Approve" (adds them to the allowlist). Domains that fail validation are shown as rejected, with no Approve button. |
| Footer | Link to the options page (shortcuts) |

Plan section (`plan.ts`, `popupModel.ts`):

- `plan.set` stores the plan in `storage.session` key `plan` and returns the blocked domains. It does not change the settings (D-032). The domain classes are in TSD-02 section 3.18.
- The popup classifies the domains again from the stored plan and the current settings. The popup reads the plan when it opens, and again when `storage.session` key `plan` or the settings change.
- The section is hidden when no plan is stored, or when the stored value fails `PlanSchema`.
- Each step shows its status text (`To do`, `In progress`, `Done`, `Skipped`) and its description.
- Each blocked domain has its own Approve button. Approve adds the pattern with the same validation as the add-domain input (section 6.2). If the popup refuses the pattern, the reason shows below the blocked domains. After Approve, the allowlist covers the domain, so the popup no longer shows it as blocked.
- A rejected domain shows `Rejected: <reason>` and has no Approve button.
- In `all` mode no domain is blocked, so the section has no Approve button.

Token generation: 32 bytes from `crypto.getRandomValues`, base64url without padding.

## 12. Options page

Plain TypeScript and CSS (`options.ts`, `optionsModel.ts`, `options.css`). No framework, no remote resources. Decision: D-126.

| Section | Content |
|---|---|
| Shortcuts | One row for each stored shortcut that passes `ShortcutSchema`, in storage order: name, id, step count (`1 step`, `<n> steps`), Edit, Delete. An empty list shows "No shortcuts saved." |
| Editor | A `textarea` for the JSON of one shortcut, with New and Save. Edit puts the stored shortcut in the editor with a 2-space indent. New puts a template that passes validation: id `new-shortcut`, name `New shortcut`, and one `tabs_context_mcp` step. |
| Export and import | Export all button; file input for the import. |

Page behavior:

- Save:
  1. If the text is not JSON, the page shows `The text is not valid JSON: <parser message>`.
  2. The page checks the shortcut with `validateShortcut` (TSD-02 section 3.17). It shows each error as a list item and sends nothing.
  3. Else the page sends `options-save` and shows the reply: `Saved shortcut <id>` or `Replaced existing shortcut <id>` (D-121).
- Delete shows `confirm()` with the text `Delete the shortcut "<name>" (<id>)? You cannot undo this.` Cancel does nothing. OK sends `options-delete`. If the shortcut was already deleted, the page shows `no shortcut with id <id>` below the list (D-120).
- Export writes `shortcuts.json`: a JSON array of the listed shortcuts in storage order, with a 2-space indent and a line break at the end. The page uses a `Blob` URL and an `<a download>` element, so it needs no `downloads` permission. A stored entry that fails `ShortcutSchema` is not in the list and not in the export.
- Import reads the same format:
  1. If the file is not JSON, the page shows the parser message. If it is not an array, the page shows `The file must contain a JSON array of shortcuts.`
  2. The page checks each shortcut with `validateShortcut`. Each error has the form `shortcut <n> (id "<id>"): <error>`, where `<n>` starts at 1. A shortcut with no string id shows `id missing`.
  3. If one or more errors occur, the page imports nothing and shows each error.
  4. Else the page sends all shortcuts in one `options-import` message. The reply is `Imported <n> shortcuts: <c> new, <r> replaced`.
- The import merges in file order. A shortcut with a stored id replaces the stored one in its place (D-121). A new id goes at the end. Other stored shortcuts stay. If the file has the same id two times, the later shortcut replaces the earlier one in its place, as two saves in file order do.
- The page reads `chrome.storage.local` directly, because it is a trusted context (D-058). It listens to `chrome.storage.onChanged` for the key `shortcuts`, so a `shortcuts_save` of the agent shows in the list at once.

Writes:

- The page does not write `chrome.storage.local`. It sends each write to the service worker with `chrome.runtime.sendMessage`. The worker runs the write in the same queue as `shortcuts.save` (TSD-02 section 3.17). A write from the page and a save from the agent that arrive together both stay.

  | Message | Service worker action | Reply text |
  |---|---|---|
  | `{ type: "options-save", shortcut }` | `shortcutsSave({ shortcut })` | `Saved shortcut <id>` or `Replaced existing shortcut <id>` |
  | `{ type: "options-delete", id }` | `shortcutsSave({ id, delete: true })` | `Deleted shortcut <id>` |
  | `{ type: "options-import", shortcuts }` | `shortcutsImport(shortcuts)`: one read, the merge, one `chrome.storage.local.set` | `Imported <n> shortcuts: <c> new, <r> replaced` |

- The reply is `{ ok: true, text } | { ok: false, message }`. The page shows the message of a failed write. If no reply arrives, the page shows the Chrome error text, or `The service worker did not answer.`
- The worker accepts an options message only if `sender.id` is the extension id and `sender.url`, without its query and fragment, is `chrome-extension://<id>/options.html`. The options page runs in a tab, so `sender.tab` is set and the popup check (no `sender.tab`) does not apply. Verified by OP-1. The worker parses the message with `ShortcutSchema` and ignores a message that fails. It does not run `validateShortcut` again.
- One `chrome.storage.local.set` call writes the whole list after an import, so the import is all or nothing (D-126). If the worker stops before that call, nothing is stored. One save for each shortcut could leave a part of the import if the worker stopped between two saves.

## 13. Tests

Playwright cannot stop a service worker directly. EX-4 closes the worker target through a browser CDP session (`Target.closeTarget`). A stopped worker writes nothing, so an extension page that was open before the stop waits for the next `connected` state in `storage.session`. An extension-initiated detach does not fire `onDetach`, and Playwright cannot click the infobar "Cancel" button, so EX-8 is a unit test with a mocked `chrome.debugger`, and the manual checklist covers the real infobar.

| ID | Test | Level |
|---|---|---|
| EX-1 | Allowlist matcher table in 6.2, plus IDNA and port cases | Unit |
| EX-2 | Restricted URL list | Unit |
| EX-3 | Badge `ON` after `hello`, `OFF` after server stop | E2E |
| EX-4 | Worker target closed: it reconnects within 35 s (the 30 s keep-alive alarm period, plus 5 s for the restart and the connection) | E2E |
| EX-5 | Tool on a tab outside the MCP tabs returns `TAB_NOT_IN_GROUP` | E2E |
| EX-6 | Allowlist mode: `navigate` to a non-listed host returns `DOMAIN_NOT_ALLOWED` | E2E |
| EX-7 | User closes the agent window, then `tabs_context_mcp { createIfEmpty: true }` opens a new agent window and group | E2E |
| EX-8 | `onDetach` with `canceled_by_user`: next call returns `DEBUGGER_DETACHED`, the call after it attaches again | Unit |
| EX-9 | Regex compiler and matcher agree on 200 generated URLs per pattern type | Unit |
| EX-10 | Allowlist mode: a click on a link to a blocked host, a 302 redirect to a blocked host, and `javascript_tool` setting `location` all leave the tab on the allowed page or an error page; the next call returns `DOMAIN_NOT_ALLOWED` | E2E |
| EX-11 | `window.open` with features from an MCP tab: the popup tab is an MCP tab. If its first URL is a blocked host, the tab ends on `blocked.html?host=<host>` within 1 s, and a gated call returns `DOMAIN_NOT_ALLOWED`. | E2E |
| EX-12 | Fresh install: settings are `allowlist` with `localhost` and `127.0.0.1` | E2E |
| EX-13 | E2E: `hello` from a new session label clears the plan in the popup. Unit (mocked socket): the same label keeps the plan, also after a service worker restart. | E2E and Unit |
| EX-14 | Content script after an extension reload: new build replaces the old guard, messages work | E2E |
| EX-15 | Close 4002: alarm reconnects. Close 4003: alarm does not reconnect; a popup action does. | Unit (mocked socket and alarms) |
| EX-16 | Alarm and backoff timer fire in the same tick: one socket only | Unit |
| EX-17 | Empty MCP tab set: no rules installed; first MCP tab: rules installed with its id | Unit |
| EX-18 | A user window with a group titled "MCP Agent" plus other tabs is not adopted; a new agent window opens | E2E |
| EX-19 | Pattern validation: `com`, `co.uk`, `github.io`, `foo` rejected; `localhost`, `example.com`, `*.example.com`, `app.github.io`, `localhost:3000` accepted | Unit |
| EX-20 | Allowlist mode: an allowed fixture page with a cross-origin iframe from a blocked host still loads the iframe | E2E |
| EX-21 | `detachAll` after 60 s without the bridge | Unit (fake timers) |
| EX-22 | Attach refused: returns `DEBUGGER_ATTACH_FAILED` | Unit (mocked `chrome.debugger`) |
| EX-23 | Infobar wait: the first attach continues when the tab height changes, or after 1000 ms; an attach while another tab has a session, or an adopted session, does not wait | Unit (fake timers) |
| EX-24 | Discarded MCP tab, inactive and active: `javascript_tool` works after the gate reload; `navigate` `reload` ends with `load` | E2E |
| EX-25 | Gate on a discarded tab: reload, then attach after the main-frame load or load error of that tab; `TIMEOUT` at the call deadline; `tabs.navigate` neither reloads nor attaches | Unit (mocked events, fake timers) |
| EX-26 | A fixture page with a frame of a second extension: `read_page`, `find`, `get_page_text`, `form_input`, `upload_image` with `base64` (drop on a ref), and `screenshot` work; `left_click` and `javascript_tool` return `DEBUGGER_BLOCKED`. Unit: the Chrome error text maps to `DEBUGGER_BLOCKED` for the attach, an enable command, and a command in `send`; other "Cannot access" texts map to `RESTRICTED_URL`. | E2E and Unit (mocked `chrome.debugger`) |
| EX-27 | The frame of a second extension loads after the attach: the session ends; `key` returns `DEBUGGER_BLOCKED`, and `read_page` works | E2E |
| EX-28 | Gate step 7: the DOM tools run when `attachIfPossible` fails; `capture.screenshot` and `capture.zoom` do not attach and do not reload a discarded tab. E2E: a screenshot and a zoom on a painted new tab leave `attachedTabIds` empty (D-095). | Unit (mocked debugger) and E2E |
| EX-29 | A command that Chrome detaches (`Detached while handling command`), with `onDetach` before and after the rejection: the call returns `DEBUGGER_DETACHED` with the hint that the action may have run, the command is not sent again, and the next call attaches again. A cleanup command resolves and keeps the `declined` mark (D-100). The calls go through the router. | Unit |
| EX-30 | Router registrations in `background.ts`: `upload.path` is gated and has no `debugger` option, so it uses the default attach and an attach refusal gives `DEBUGGER_BLOCKED`. `page.upload` is gated and uses `ifPossible` (D-094). The test checks the registration options only. | Unit (stubbed `chrome`, `background.ts` loaded) |
| EX-31 | B-108: a late `Detached while handling command` rejection that the agent does not get keeps the `declined` mark, with `onDetach` before and after the rejection. Cases: a `js.evaluate` call that returned `TIMEOUT`, a call that a dialog resolved, and a call whose rejection comes after its deadline. The next gated call gets `DEBUGGER_DETACHED` once, and the call after it attaches again. | Unit (mocked `chrome.debugger`, real router) |
| TB-1 | `tabs_create_mcp` opens a tab in the agent window, in the group; the user's window tab count does not change | E2E |
| NV-1 | `navigate` to a fixture URL with `domcontentloaded` and with `load`; output has the final URL and title (`networkidle` is OB-10) | E2E |
| NV-2 | `back`, `forward`, `reload`; `back` with no history returns `INVALID_ARGUMENT` | E2E |
| NV-3 | Hash change completes without a full load | E2E |
| NV-4 | `javascript:alert(1)` and `data:` URLs return `INVALID_ARGUMENT` | E2E |
| NV-5 | Allowlist mode: the gate passes a `file://` URL when file access is on, and returns `RESTRICTED_URL` when it is off | Unit (mocked `isAllowedFileSchemeAccess`). In the test browser, an unpacked extension has file access. The harness option `fileAccess: false` turns it off (DL-5). |
| NV-6 | `onTabReplaced` during `navigate`: the result has the new tab id, and the new tab is an MCP tab | Unit (mocked events) |
| RW-1 | `resize_window` 800 × 600: window size matches; output gives the viewport size | E2E |
| OP-1 | Options page: an editor save, a list update after a `shortcuts_save` of the agent, Export, Delete with `confirm()` (cancel and OK), an invalid file that imports nothing, and an import of the exported file that gives the same stored list in the same order | E2E |
| OP-2 | Options page checks, import errors with index and id, export text, sender check, merge in one storage write, and the replies of the service worker | Unit |
