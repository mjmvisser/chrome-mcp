# TSD-04: Extension runtime

Parent: [SDD](../SDD.md) · Package: `packages/extension` · Decisions: D-003, D-006, D-009, D-016, D-019, D-020

## 1. Manifest

```json
{
  "manifest_version": 3,
  "name": "local-browser-mcp",
  "version": "0.1.0",
  "description": "Local bridge between Chrome and a local MCP server.",
  "minimum_chrome_version": "120",
  "background": { "service_worker": "background.js", "type": "module" },
  "action": { "default_popup": "popup.html", "default_title": "local-browser-mcp" },
  "options_page": "options.html",
  "permissions": ["tabs", "tabGroups", "scripting", "debugger", "storage", "alarms", "webNavigation"],
  "host_permissions": ["<all_urls>"],
  "icons": { "16": "icons/16.png", "32": "icons/32.png", "48": "icons/48.png", "128": "icons/128.png" }
}
```

| Permission | Why |
|---|---|
| `tabs` | Tab URLs and titles, `captureVisibleTab` |
| `tabGroups` | MCP group |
| `scripting` | Inject the content script |
| `debugger` | CDP input, JavaScript, console, network, file input |
| `storage` | Settings, shortcuts, session state |
| `alarms` | Wake the worker every 30 s |
| `webNavigation` | Wait for `DOMContentLoaded` and `load` |
| `<all_urls>` | Script injection and capture on any page the agent opens |

There is no `content_scripts` key (D-016) and no `key` field. Unpacked extension ids depend on the folder path, so the server does not pin the id by default.

## 2. Service worker modules

| Module | Responsibility |
|---|---|
| `background.ts` | Register all listeners synchronously at top level (MV3 rule), then call `boot()`. |
| `connection.ts` | WebSocket client, `hello`, heartbeat, reconnect (TSD-01 sections 4, 6, 7). |
| `router.ts` | Map bridge methods to handlers. Validate params with `shared/methods.ts`. Apply the permission gate. |
| `badge.ts` | Badge text and color. |
| `settings.ts` | Typed access to `chrome.storage.local`, change events. |
| `tabGroup.ts` | Find, create, and check the MCP group. |
| `permissions.ts` | Permission gate and restricted-URL check. |
| `debugger.ts` | Attach, detach, send commands, route events (section 7). |
| `contentBridge.ts` | Inject the content script and send messages to it. |
| `navigation.ts` | `tabs.navigate` with wait conditions. |
| `capture.ts` | Screenshot pipeline (TSD-06 section 6). |
| `input.ts` | CDP mouse and keyboard (TSD-06). |
| `observe.ts` | Console and network buffers (TSD-07). |
| `shortcuts.ts`, `plan.ts` | Storage-backed handlers. |

## 3. Connection and badge

States: `disconnected`, `connecting`, `handshaking`, `connected`, `error`.

| State | Badge text | Badge color | Tooltip |
|---|---|---|---|
| `connected` | `ON` | `#1a7f37` (green) | `Connected to <sessionLabel> on port <p>` |
| any other | `OFF` | `#cf222e` (red) | `Not connected: <last error or "waiting for server">` |

- `boot()` reads settings. If a token is set, it connects.
- If no token is set, the badge is `OFF` and the tooltip says "Set the token in the popup".
- The connection state and last error are mirrored to `chrome.storage.session`, so the popup can read them while the worker sleeps.

### 3.1 Keep-alive

- `chrome.alarms.create("lbm-keepalive", { periodInMinutes: 0.5 })` at install and startup.
- Alarm handler: if not connected, connect now. If connected, do nothing. The heartbeat keeps the worker alive.

## 4. Settings

`chrome.storage.local` key `settings`:

```ts
{
  port: number = 18765,
  token: string = "",
  allowlistMode: "all" | "allowlist" = "all",   // D-019
  allowlist: string[] = [],
  allowAnyTab: boolean = false                  // D-006
}
```

Other keys: `shortcuts: Shortcut[]`.

`chrome.storage.session` keys: `groupId`, `plan`, `connection: { state, lastError, sessionLabel, serverVersion }`.

A change to `port` or `token` closes the socket and reconnects at once.

## 5. MCP group

- Title `"MCP Agent"`, color `"orange"`.
- `getGroup()`:
  1. Read `groupId` from `storage.session`. If `chrome.tabGroups.get(groupId)` works, return it.
  2. Else query all groups with title `"MCP Agent"`. Use the first one. Store its id.
  3. Else return `null`.
- `ensureGroup()`: if `getGroup()` returns `null`, create a tab with `about:blank` in the last focused normal window, then `chrome.tabs.group({ tabIds: [id] })`, then `chrome.tabGroups.update(gid, { title, color })`.
- New tabs from `tabs.create` go into the group's window and get grouped at once.
- Chrome deletes a group when its last tab closes. `getGroup()` then returns `null`.

## 6. Permission gate

Order of checks for each gated method:

1. `tabId` exists, else `TAB_NOT_FOUND`.
2. Tab is in the MCP group, or `allowAnyTab` is true, else `TAB_NOT_IN_GROUP`.
3. Tab URL is not restricted, else `RESTRICTED_URL`.
4. In `allowlist` mode, the tab URL matches the allowlist, else `DOMAIN_NOT_ALLOWED`. `about:blank` always passes.
5. For `tabs.navigate` and `tabs.create`, step 4 also applies to the target URL before navigation.

### 6.1 Restricted URLs

`chrome://`, `chrome-untrusted://`, `devtools://`, `edge://`, `view-source:`, `chrome-extension://` (any), `https://chromewebstore.google.com/`, `https://chrome.google.com/webstore`. `file://` is restricted unless `chrome.extension.isAllowedFileSchemeAccess()` is true. `about:` pages other than `about:blank` are restricted.

### 6.2 Allowlist patterns

Matcher in `shared/allowlist.ts`.

| Pattern | Matches |
|---|---|
| `example.com` | `example.com` and every subdomain, any scheme (`http`, `https`), any port |
| `*.example.com` | Subdomains only |
| `localhost:3000` | That host and port only |
| `127.0.0.1` | That IP, any port |

Hostnames are compared after lowercasing and IDNA conversion (`new URL().hostname`).

## 7. Debugger manager

```ts
attach(tabId): Promise<void>           // idempotent; shares one in-flight promise per tab
send<T>(tabId, method, params): Promise<T>   // attaches first if needed
on(method, handler)                     // event routing by CDP method
detach(tabId), detachAll()
```

- Protocol version `"1.3"`.
- After attach: `Runtime.enable`, `Log.enable`, `Network.enable`, `Page.enable`. TSD-07 owns the event handlers.
- `onDetach(source, reason)`:
  - `target_closed`: drop the tab state.
  - `canceled_by_user`: drop the tab state and mark it `declined`. The next CDP call on that tab returns `DEBUGGER_DETACHED` once, so the agent asks the user, then the call after that may attach again.
  - Other reasons: drop the tab state.
- On wake, `chrome.debugger.getTargets()` gives tabs still attached by this extension. The worker re-adopts them and enables the domains again (enable calls are idempotent).
- `detachAll()` runs after 60 s with no bridge connection.
- Attach fails on restricted URLs and when DevTools for that tab is already attached by another client. Both map to clear errors.

## 8. Content script bridge

- `ensureContent(tabId)`: `chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content.js"] })`. The script sets `globalThis.__lbmContent` and returns early if it is already set.
- Messages: `chrome.tabs.sendMessage(tabId, { op, params }, { frameId: 0 })`. The content script returns `{ ok: true, result } | { ok: false, code, message }`.
- If `sendMessage` fails with "Receiving end does not exist" (new document), inject and retry once.

## 9. Navigation

| `url` | Chrome call |
|---|---|
| URL | `chrome.tabs.update(tabId, { url })` |
| `back` / `forward` | `chrome.tabs.goBack` / `chrome.tabs.goForward` |
| `reload` | `chrome.tabs.reload(tabId)` |

Wait conditions (main frame only, `frameId === 0`), all bounded by `timeoutMs`:

| `waitUntil` | Done when |
|---|---|
| `domcontentloaded` | `webNavigation.onDOMContentLoaded` |
| `load` | `webNavigation.onCompleted` |
| `networkidle` | `onCompleted`, then 500 ms with zero in-flight requests (from the debugger `Network` events; this attaches the debugger) |

- Listeners are registered before the navigation call, to avoid a race.
- `webNavigation.onErrorOccurred` for the main frame returns the error text with `waited: error`.
- A same-document navigation (hash change) completes on `onReferenceFragmentUpdated` or `onHistoryStateUpdated`.

## 10. Popup

Plain TypeScript and CSS. No framework, no remote resources. Width 360 px.

| Section | Content |
|---|---|
| Status | Colored dot, state text, port, owner session label, server version, last error |
| Connection | Port input; token input (password field) with Show, Generate, Copy; Save and reconnect button |
| Setup help | After Generate: the shell line `export LOCAL_BROWSER_MCP_TOKEN=<token>` and the note "Add to ~/.zshrc, quit VS Code fully, then reopen the Dev Container" |
| Permissions | Mode radio `All sites` / `Allowlist`; domain list with remove buttons; add-domain input; "Allow any tab" toggle |
| Plan | Plan title and step checklist (read only); blocked domains with "Approve" (adds them to the allowlist) |
| Footer | Link to the options page (shortcuts) |

Token generation: 32 bytes from `crypto.getRandomValues`, base64url without padding.

## 11. Options page

- List of shortcuts: name, id, step count, Delete.
- JSON editor (`textarea`) for one shortcut, with validation through `shared/shortcuts.ts` on Save.
- Export all as a `.json` download (a `Blob` URL; no `downloads` permission). Import from a file input.

## 12. Tests

| ID | Test | Level |
|---|---|---|
| EX-1 | Allowlist matcher table in 6.2, plus IDNA and port cases | Unit |
| EX-2 | Restricted URL list | Unit |
| EX-3 | Badge `ON` after `hello`, `OFF` after server stop | E2E |
| EX-4 | Worker stopped (Playwright: stop the service worker target): it reconnects within 30 s | E2E |
| EX-5 | Tool on a tab outside the group returns `TAB_NOT_IN_GROUP` | E2E |
| EX-6 | Allowlist mode blocks navigation to a non-listed host | E2E |
| EX-7 | User closes the group's last tab, then `tabs_context_mcp { createIfEmpty: true }` makes a new group | E2E |
| EX-8 | Debugger detached externally: next CDP call returns `DEBUGGER_DETACHED`, the call after it works | E2E |
