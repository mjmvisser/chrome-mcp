# TSD-04: Extension runtime

Parent: [SDD](../SDD.md) · Package: `packages/extension` · Decisions: D-006, D-016, D-024, D-026, D-030, D-031, D-032, D-034, D-040, D-082, D-083, D-143, D-148, D-149, D-150, D-151, D-152, D-153, D-154, D-155, D-156, D-157, D-158, D-159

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
| `storage` | Settings, session state |
| `alarms` | Wake the worker every 30 s |
| `webNavigation` | Wait for `DOMContentLoaded` and `load` |
| `declarativeNetRequest` | Allowlist enforcement for MCP tabs (D-032) |
| `<all_urls>` | `captureVisibleTab`, script injection, and network rules on any page the agent opens |

There is no `content_scripts` key (D-016) and no `key` field. Unpacked extension ids depend on the folder path, so the server does not pin the id by default.

## 2. Service worker modules

| Module | Responsibility |
|---|---|
| `background.ts` | Register all listeners synchronously at top level (MV3 rule), then call `boot()`. |
| `connection.ts` | WebSocket client, `hello`, heartbeat, reconnect (TSD-01 sections 4, 6, 7). Approval wait notifications and `request.cancel` (TSD-01 sections 9.1 and 9.2). |
| `router.ts` | Map bridge methods to handlers. Validate params with `shared/methods.ts`. Keep one FIFO queue per tab for gated methods; `dialog.handle`, `capture.screenshot`, and `tabs.close` skip it (D-034, D-159). A queued call that starts after its deadline fails with `TIMEOUT` (D-051). The deadline does not include the time while the tab has an approval wait (section 6.4, D-152). Apply `request.cancel` to queued calls (D-155). Apply the permission gate: `permissions.ts` runs steps 1-5, the router runs steps 6 and 7. |
| `badge.ts` | Badge text and color. `WAIT` while an approval prompt is open (section 3). |
| `settings.ts` | Typed access to `chrome.storage.local`, change events. |
| `agentWindow.ts` | Agent window, MCP group, MCP tab set (section 5). |
| `permissions.ts` | Permission gate and restricted-URL check. The approval wait of a call, and the load of the blocked URL after the approval (section 6.4). |
| `approvals.ts` | Approval waits, Allow Once hosts, denied hosts, and the answers from the approval prompt (section 6.4). The time that each tab had an approval wait (D-152). The notice: the open approval prompts for the badge, and the focus of the prompt tab (section 6.4, "Notice"). |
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
| `plan.ts` | Storage-backed handler. |

## 3. Connection and badge

States: `disconnected`, `connecting`, `handshaking`, `connected`, `error`.

| State | Badge text | Badge color | Tooltip |
|---|---|---|---|
| `connected` | `ON` | `#1a7f37` (green) | `Connected to <sessionLabel> on port <p>` |
| `connected`, and one or more approval prompts are open (section 6.4) | `WAIT` | `#9a6700` (amber) | `Approval needed in Chrome: <host>` (the host of the first open approval prompt) |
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
  focusOnApproval: boolean = true                     // D-154
}
```

At each worker start, before any other storage call, the worker calls `chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })`. Content scripts then cannot read the token (D-058).

`chrome.storage.session` keys: `agentWindowId`, `groupId`, `popupTabIds: number[]`, `attachedTabIds: number[]`, `dialogs: Record<tabId, Dialog>`, `plan` (`PlanSchema` in `shared/methods.ts`), `connection: { state, lastError, sessionLabel, serverVersion }`, `imageTier` (from the `hello` result, TSD-01 section 2), `approvals: { sessionId, allowOnce: string[], denied: string[] }` (section 6.4).

A change to `port` or `token` closes the socket and reconnects at once. A change to the allowlist updates the network rules.

## 5. Agent window, MCP group, MCP tabs

### 5.1 Agent window (D-024)

- `ensureAgent()`:
  1. If `agentWindowId` and `groupId` from `storage.session` still exist, return them.
  2. Else look for a group titled `"MCP Agent"` in any window. Adopt that window as the agent window only if every tab in it belongs to the group. Otherwise ignore the group, so a user window is never adopted.
  3. Else `chrome.windows.create({ url: "about:blank", type: "normal", focused: false, width: 1280, height: 800 })`. Group its tab with `chrome.tabs.group`, then `chrome.tabGroups.update(gid, { title: "MCP Agent", color: "orange" })`.
- `tabs.create` opens tabs with `windowId: agentWindowId` and groups them at once.
- `tabs.close` closes an MCP tab with `chrome.tabs.remove` (D-159). After it closes the last tab of the MCP group, the next `createIfEmpty` or `tabs_create_mcp` makes a new group.
- If the user closes the agent window, the group is gone. The next `createIfEmpty` or `tabs_create_mcp` opens a new agent window.
- The extension focuses a window only when an approval prompt opens and `focusOnApproval` is on (section 6.4). It never changes other windows.

### 5.2 MCP tabs (D-030)

A tab is an MCP tab if one of these is true:

- It is in the MCP group.
- Its `openerTabId` is an MCP tab. In a normal window, the extension adds it to the group (`chrome.tabs.onCreated`). In a popup window, it stores the id in `popupTabIds`.

The check for the MCP group reads `groupId` from `storage.session`. If `groupId` is missing (after an extension reload), the check runs the search of section 5.1, step 2, which never creates a window. A tab that is still in the MCP group is therefore an MCP tab with no call to `tabs_context_mcp` first.

`chrome.tabs.onRemoved` removes ids from `popupTabIds`. Every change to the MCP tab set updates the network rules (6.3).

A new tab from the opener rule can start loading before its id is in the rules. The extension sends an MCP tab to the approval prompt in `allowlist` mode on these events:

- A main-frame `webNavigation.onCommitted` with a host that does not pass the host check of section 6.4.
- A main-frame `onErrorOccurred` with `net::ERR_BLOCKED_BY_CLIENT` (D-052).

Rules for the approval prompt:

- The approval prompt is the extension page `blocked.html?host=<host>&url=<url>`. `url` is the blocked URL, encoded with `encodeURIComponent` (section 6.4).
- The extension sends the tab there with `chrome.tabs.update(tabId, { url })`.
- The next gated call on that tab waits for the answer (D-148). A denied host fails the call with `DOMAIN_NOT_ALLOWED` (D-153).
- A host that passes the host check opens no approval prompt. An example is a host with Allow Once.

## 6. Permission gate

Order of checks for each gated method:

1. `tabId` exists, else `TAB_NOT_FOUND`.
2. Tab is an MCP tab, else `TAB_NOT_IN_GROUP`.
3. Tab URL is not restricted, else `RESTRICTED_URL`.
4. In `allowlist` mode, the host of the tab URL must pass the host check of section 6.4. If it does not pass, the call waits for an approval. `about:blank` and `file://` (when file access is on) always pass.
   - The agent never acts on `blocked.html` (D-050). On a tab with the approval prompt, the gate checks the blocked host of the prompt, in both modes.
   - In `all` mode, the blocked host passes. In `allowlist` mode, it gets the host check, and the call can wait (D-148).
   - If the blocked host passes, the extension loads the blocked URL in the tab (section 6.4). Then the gate starts again at step 1.
5. For `tabs.navigate` and `tabs.create`, steps 3 and 4 apply to the target URL before navigation. `tabs.navigate` skips steps 3 and 4 on the tab's current URL, so the agent can leave a blocked or restricted page. For the keywords: `reload` checks the current URL before it reloads, and `back` and `forward` check the committed URL (section 10, D-050).
   - For `tabs.navigate`, an approval wait sends the tab to the approval prompt for the target URL. After the approval, the navigation of the call loads the target URL.
   - For `tabs.create`, the extension creates the MCP tab first. Then the new tab goes to the approval prompt for the target URL, and the call waits (D-155).
   - `tabs.close` has no target URL. It skips steps 3 and 4, so it can close a tab on the approval prompt or on a restricted page (D-159).
6. If the tab has an open dialog and the method is not `dialog.handle`, `capture.screenshot`, or `tabs.close`, fail with `DIALOG_OPEN`.
7. If the debugger is not attached to the tab, attach it (D-026). For `tabs.navigate`, an attach failure does not fail the call, and a `declined` tab stays declined (D-082). The agent can then leave a page that refuses a debugger. `page.read`, `page.find`, `page.text`, `page.formInput`, and `page.upload` attach in the same way, because they need no CDP (D-094). The other methods fail with the attach error. `capture.screenshot` and `capture.zoom` do not attach, and they leave a `declined` tab declined (D-095). They attach only for the CDP fallback of TSD-06 section 5.1, and only if possible. `tabs.close` does not attach (D-159).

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
| Allow, one per Allow Once host | 2 | `allow` | The same as the pattern rule, with a `regexFilter` for that host only, any port (D-149) |

- In `all` mode there are no rules.
- While the MCP tab set is empty, there are no rules. Chrome rejects an empty `tabIds` list.
- Iframes and subresources are not blocked (D-032).
- Chrome allows at most 1000 regex rules, so the allowlist is limited to 900 patterns.
- Rules are replaced as one `updateSessionRules` call (remove all, add all), so there is no gap.
- A change of the Allow Once hosts also replaces the rules. After an approval, the extension updates the rules before the tab loads the blocked URL.
- A blocked load shows `net::ERR_BLOCKED_BY_CLIENT`. The tab then goes to the approval prompt (section 5.2, D-052). A `tabs.navigate` call that gets this error waits for the approval (section 10, D-155).
- The regex compiler is unit tested against the matcher, so both give the same answer for the same URL (EX-9).

### 6.4 Approval prompt (D-148)

In `allowlist` mode, a gated call can find a host that does not pass the host check. The call then waits for an answer of the user. The wait has no time limit (D-151).

Host check, in this order:

1. The allowlist matches the host: pass.
2. The host is in the denied hosts: fail with `DOMAIN_NOT_ALLOWED`. The message is `The user denied <host> in the approval prompt.` No approval prompt opens (D-153).
3. The host is in the Allow Once hosts: pass (D-149).
4. Else the call waits for an approval.

Approval state (`approvals.ts`):

- `chrome.storage.session` key `approvals: { sessionId, allowOnce: string[], denied: string[] }`. The lists hold hosts, lowercased and after IDNA conversion (section 6.2).
- On each verified `hello` result, the extension compares `sessionId` (TSD-01 section 2.3). If the value is different, it stores the new value with two empty lists (D-149).
- A reconnect of the same server process thus keeps the lists. A server restart or a takeover clears them.
- The approval waits are in memory: call id, tab id, and host.
- `connection.ts` gives each server request a call id. The call id is unique in the service worker, also across sockets. The server starts its request ids at 1 on each socket (TSD-01 section 3).
- `connection.ts` keeps the socket and the request id of each call. It sends `approval.waitStarted` and `approval.waitStopped` with the request id, and only on the socket of the call.

Approval wait:

1. If no tab shows the approval prompt for this host, the extension sends the tab of the call to it (section 5.2). Calls for the same host use one approval prompt and get the same answer.
2. The extension sends `approval.waitStarted` (TSD-01 section 9.1). While the tab has an approval wait, the deadlines (D-051) of all gated calls on that tab stop. After the last wait on the tab stops, each deadline continues with the time that remained (D-152).
3. The call waits in its place in the tab queue (D-034). Calls behind it on the same tab wait in the queue.
4. When the wait stops, the extension sends `approval.waitStopped`, if the socket is open.

These events stop a wait:

| Event | Result |
|---|---|
| Allow Once or Allow Always for the host, in any approval prompt | The tab of the call loads the blocked URL, and the call continues (see "Answers"). |
| A change of the allowlist in the popup that matches the host | The same as Allow Always. |
| A change of the mode in the popup to `all` | The same as Allow Once, but the Allow Once hosts do not change (D-157). |
| Deny for the host | The call fails with `DOMAIN_NOT_ALLOWED` and the message of step 2 of the host check. |
| The tab closes, also from `tabs.close` | The call fails with `TAB_NOT_FOUND`. |
| `request.cancel` for the request (TSD-01 section 9.2) | The wait stops. The request gets no response. The approval prompt stays open. |
| The socket closes (session stop or takeover) | The wait stops. The server fails the call with the bridge error for that event. The approval prompt stays open. |

- After an approval, the tab of a `tabs.navigate` call loads the URL with the navigation of the call. For other methods, the extension calls `chrome.tabs.update(tabId, { url })` with the blocked URL. It waits for the main-frame `webNavigation.onCompleted` or `onErrorOccurred` of the tab (not `net::ERR_ABORTED`), as for a discarded tab (section 6). The wait ends at the deadline of the call, with `TIMEOUT`. Then the gate starts again at step 1.
- The tab with the approval prompt can close while other calls wait for the same host. The extension then sends the tab of the next waiting call to the approval prompt.

Answers:

- `blocked.html` sends `chrome.runtime.sendMessage({ type: "approval.answer", answer })`. `answer` is `allowOnce`, `allowAlways`, or `deny`.
- The service worker accepts the message only from the extension's own `blocked.html` (`sender.url`) in an MCP tab (`sender.tab`). It reads the host and the URL from `sender.url`, not from the message.
- Allow Once adds the host to `allowOnce`.
- Allow Always adds the host to the allowlist as a pattern, with the validation of section 6.2 (D-150). If the validation rejects the host, the page shows the reason, and the page has no Allow Always button.
- Deny adds the host to `denied`.
- After Allow Once or Allow Always, each MCP tab with the approval prompt for that host loads its blocked URL. This also occurs when no call waits. The answer then applies to the next call.
- A tab loads the blocked URL one time. While the gate, `tabs.navigate`, or `tabs.create` runs on a tab, only that call loads the tab. If the tab still shows the approval prompt when the last call ends, the answer loads the tab then.
- Before a call loads a blocked URL whose host passes, the extension updates the network rules (section 6.3).
- After Deny, the tab stays on `blocked.html`. The page shows the text "Denied" and no buttons (D-153). `navigate` can go to a different page (D-050).
- An allowlist match comes before the denied hosts. If the user adds the host in the popup, the Deny has no effect.
- A host that the user approves from `update_plan` (D-127) matches the allowlist, so it causes no approval prompt.

The page `blocked.html` (`blocked.ts`):

- It shows the host, the full blocked URL, and the scope of the pattern that Allow Always adds. The scope text is the same as in the popup ("example.com and all subdomains").
- It has the buttons Allow Once, Allow Always, and Deny, in this order. No button has the default focus: the page has no `autofocus` attribute and calls no `focus()`.
- All three buttons work with only the keyboard.
- On load, the page reads `approvals` from `chrome.storage.session`. If the host is in `denied`, it shows the text "Denied". It updates when the key changes.
- The page is not in `web_accessible_resources`, so a web page cannot load or frame it.
- The agent cannot use the buttons, because gated calls do not act on `blocked.html` (section 6, D-050).

Notice (D-154):

- An approval prompt is open while an MCP tab shows `blocked.html` for a host that is not in `denied`.
- When the extension sends a tab to the approval prompt, it reads `focusOnApproval`. If the setting is on, it calls `chrome.windows.update(windowId, { focused: true })` for the window of the tab.
- The extension does not use `drawAttention`. It has no visible effect on macOS (D-147).
- The badge shows `WAIT` while an approval prompt is open (section 3), with the setting on or off.
- The server progress messages (TSD-01 section 9.1) are not a notice to the user. Claude Code does not show their text (D-146).
- With the setting on, the extension also makes the tab of the approval prompt the active tab of its window, with `chrome.tabs.update(tabId, { active: true })` (D-155).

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
- `dialog.handle`, `capture.screenshot`, and `tabs.close` are not resolved by these events.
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
- `reload` checks the current URL with gate steps 3 and 4 before it reloads. For `back` and `forward`, the main-frame `onCommitted` URL is checked with steps 3 and 4 (D-050).
  - A restricted URL fails the call with `RESTRICTED_URL`, without the page's URL or title.
  - In `allowlist` mode, a host that does not pass the host check sends the tab to the approval prompt. The call waits (section 6.4).
  - After the approval, the extension loads the blocked URL in the tab. The wait condition of the call applies to that load.
  - A denied host fails the call with `DOMAIN_NOT_ALLOWED`, without the page's URL or title.
- A request that waited in the per-tab queue gets only the rest of its time: the wait for the page uses `timeoutMs` minus the time in the queue. The time while the tab has an approval wait does not count (D-152). A request whose deadline passed in the queue fails with `TIMEOUT` and does not run (D-051).
- Only events after this call's own `webNavigation.onCommitted` count. An `onCompleted` from an earlier load is ignored.
- A load that started before the call (for example `tabs.create` with a `url`) can commit after the listeners exist. `onCommitted` counts only after the main-frame `onBeforeNavigate` of this call.
- If the tab already loads the target URL (`pendingUrl` equals it), the extension does not call `chrome.tabs.update`. Chrome rejects that call with `Navigation rejected.` The load in flight is the load of this call. If `chrome.tabs.update` rejects with that text and the tab then shows the target as `pendingUrl`, the extension treats the call the same way. Else the call fails with `INTERNAL`.
- `webNavigation.onErrorOccurred` for the main frame returns the error text with `waited: error`, as a successful call (D-049). `net::ERR_BLOCKED_BY_CLIENT`, for example after a redirect to a blocked host, starts an approval wait for the host of `details.url` (section 6.4, D-155). After the approval, the tab loads `details.url`, and the wait condition of the call applies to that load. After Deny, the call fails with `DOMAIN_NOT_ALLOWED`. If the host passes the host check, another extension blocked the load, and the call returns the error. `net::ERR_ABORTED` is ignored: Chrome sends it for a load that a newer navigation replaces. A URL that starts a download therefore ends with `waited: timeout`.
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
| Permissions | Mode radio `All sites` / `Allowlist`; domain list with remove buttons and the effective scope of each pattern ("example.com and all subdomains"); add-domain input with validation messages; checkbox "Bring Chrome to the front for an approval" (`focusOnApproval`, default on, D-154) |
| Plan | Plan title and step checklist (read only); blocked domains with their effective scope and "Approve" (adds them to the allowlist). Domains that fail validation are shown as rejected, with no Approve button. |

Plan section (`plan.ts`, `popupModel.ts`):

- `plan.set` stores the plan in `storage.session` key `plan` and returns the blocked domains. It does not change the settings (D-032). The domain classes are in TSD-02 section 3.18.
- The popup classifies the domains again from the stored plan and the current settings. The popup reads the plan when it opens, and again when `storage.session` key `plan` or the settings change.
- The section is hidden when no plan is stored, or when the stored value fails `PlanSchema`.
- Each step shows its status text (`To do`, `In progress`, `Done`, `Skipped`) and its description.
- Each blocked domain has its own Approve button. Approve adds the pattern with the same validation as the add-domain input (section 6.2). If the popup refuses the pattern, the reason shows below the blocked domains. After Approve, the allowlist covers the domain, so the popup no longer shows it as blocked.
- A rejected domain shows `Rejected: <reason>` and has no Approve button.
- In `all` mode no domain is blocked, so the section has no Approve button.

Token generation: 32 bytes from `crypto.getRandomValues`, base64url without padding.

## 12. Not used

Section number 12 is not used (D-142).

## 13. Tests

Playwright cannot stop a service worker directly. EX-4 closes the worker target through a browser CDP session (`Target.closeTarget`). A stopped worker writes nothing, so an extension page that was open before the stop waits for the next `connected` state in `storage.session`. An extension-initiated detach does not fire `onDetach`, and Playwright cannot click the infobar "Cancel" button, so EX-8 is a unit test with a mocked `chrome.debugger`, and the manual checklist covers the real infobar.

| ID | Test | Level |
|---|---|---|
| EX-1 | Allowlist matcher table in 6.2, plus IDNA and port cases | Unit |
| EX-2 | Restricted URL list | Unit |
| EX-3 | Badge `ON` after `hello`, `OFF` after server stop | E2E |
| EX-4 | Worker target closed: it reconnects within 35 s (the 30 s keep-alive alarm period, plus 5 s for the restart and the connection) | E2E |
| EX-5 | Tool on a tab outside the MCP tabs returns `TAB_NOT_IN_GROUP` | E2E |
| EX-6 | Allowlist mode: `navigate` to a non-listed host sends the tab to the approval prompt, and the call waits | E2E |
| EX-7 | User closes the agent window, then `tabs_context_mcp { createIfEmpty: true }` opens a new agent window and group | E2E |
| EX-8 | `onDetach` with `canceled_by_user`: next call returns `DEBUGGER_DETACHED`, the call after it attaches again | Unit |
| EX-9 | Regex compiler and matcher agree on 200 generated URLs per pattern type | Unit |
| EX-10 | Allowlist mode: a click on a link to a blocked host, a 302 redirect to a blocked host, and `javascript_tool` setting `location` all leave the tab on the allowed page or the approval prompt; the next gated call waits for an approval | E2E |
| EX-11 | `window.open` with features from an MCP tab: the popup tab is an MCP tab. If its first URL is a blocked host, the tab ends on `blocked.html?host=<host>&url=<url>` within 1 s. A gated call then waits for an approval. | E2E |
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
| AP-1 | `navigate` to a blocked host, then Allow Once: the call returns the page of that host. The allowlist in `chrome.storage.local` does not change. | E2E |
| AP-2 | `navigate` to a blocked host, then Allow Always: the call returns the page. The allowlist contains the host. | E2E |
| AP-3 | `navigate` to a blocked host, then Deny: the call fails with `DOMAIN_NOT_ALLOWED`, and the message says that the user denied the host. The tab shows "Denied". | E2E |
| AP-4 | No answer for longer than the default timeout of `navigate`: the call continues to wait. After Allow Once, it returns the page. | E2E |
| AP-5 | The MCP client cancels a call that waits: the wait stops. The approval prompt stays open. After Allow Once, a new `navigate` call returns the page with no new approval prompt. | E2E |
| AP-6 | The tab closes while a call waits: the call fails with `TAB_NOT_FOUND`. | E2E |
| AP-7 | Deny, then a second `navigate` to the same host: the second call fails at once with `DOMAIN_NOT_ALLOWED`. No new approval prompt opens. | E2E |
| AP-8 | Allow Once, then a connection with a different session ID: `navigate` to the host shows a new approval prompt. | E2E |
| AP-9 | Link click to a blocked host, then `read_page`: `read_page` waits. After Allow Once, it returns the page of that host. | E2E |
| AP-10 | Two parallel `navigate` calls to one blocked host in two tabs: one approval prompt opens. One answer completes the two calls. | E2E |
| AP-11 | `computer` click on a button of the approval prompt: the click does not run, and no host is approved. | E2E |
| AP-12 | A host approved from `update_plan`: `navigate` shows no approval prompt. | E2E |
| AP-13 | Approval state: each answer; each event that stops a wait; a new session ID clears the lists, the same session ID keeps them; two calls for one host; an allowlist match before a denied host; an answer from a sender that is not `blocked.html` in an MCP tab is ignored | Unit (mocked `chrome`) |
| AP-14 | `blocked.html`: host, full URL, and scope shown; three buttons; no button has the focus after load; each button works with the keyboard; "Denied" and no buttons for a denied host; no Allow Always button for a host that fails validation | Unit (happy-dom) |
| AP-15 | Badge `WAIT` while an approval prompt is open, with `focusOnApproval` on and off; `chrome.windows.update` with `focused: true` only when the setting is on; no `drawAttention` | Unit (mocked `chrome`) |
| TB-1 | `tabs_create_mcp` opens a tab in the agent window, in the group; the user's window tab count does not change | E2E |
| TB-2 | `tabs_close_mcp` closes an MCP tab: the tab does not exist, and `tabs_context_mcp` does not list it | E2E |
| TB-3 | `tabs_close_mcp` on a tab outside the MCP tabs returns `TAB_NOT_IN_GROUP`, and the tab stays open; an unknown tab id returns `TAB_NOT_FOUND` | E2E |
| TB-4 | `tabs_close_mcp` closes the last tab of the MCP group; then `tabs_context_mcp` with `createIfEmpty: true` makes a new group | E2E |
| TB-5 | `tabs_close_mcp` on a tab with a call that waits for an approval: the close succeeds, and the waiting call fails with `TAB_NOT_FOUND` | E2E |
| TB-6 | `tabs_close_mcp` on a tab with an open dialog closes the tab | E2E |
| NV-1 | `navigate` to a fixture URL with `domcontentloaded` and with `load`; output has the final URL and title (`networkidle` is OB-10) | E2E |
| NV-2 | `back`, `forward`, `reload`; `back` with no history returns `INVALID_ARGUMENT` | E2E |
| NV-3 | Hash change completes without a full load | E2E |
| NV-4 | `javascript:alert(1)` and `data:` URLs return `INVALID_ARGUMENT` | E2E |
| NV-5 | Allowlist mode: the gate passes a `file://` URL when file access is on, and returns `RESTRICTED_URL` when it is off | Unit (mocked `isAllowedFileSchemeAccess`). In the test browser, an unpacked extension has file access. The harness option `fileAccess: false` turns it off (DL-5). |
| NV-6 | `onTabReplaced` during `navigate`: the result has the new tab id, and the new tab is an MCP tab | Unit (mocked events) |
| RW-1 | `resize_window` 800 × 600: window size matches; output gives the viewport size | E2E |
