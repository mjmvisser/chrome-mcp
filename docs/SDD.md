# SDD: local-chrome-mcp

Inputs: [SPEC](SPEC.md), [PRD](PRD.md), [DECISIONS](DECISIONS.md)

Details: [TSD-01 bridge](tsd/TSD-01-bridge-protocol.md) · [TSD-02 tools](tsd/TSD-02-tool-catalog.md) · [TSD-03 server](tsd/TSD-03-mcp-server.md) · [TSD-04 extension runtime](tsd/TSD-04-extension-runtime.md) · [TSD-05 DOM tools](tsd/TSD-05-content-script.md) · [TSD-06 input and capture](tsd/TSD-06-input-capture.md) · [TSD-07 console and network](tsd/TSD-07-observability.md)

## 1. Scope

This document describes the components, the data flows, where each piece of state lives, the security model, and the error model. The TSDs give the field-level detail.

## 2. Topology

```
macOS host                                     Linux Dev Container
┌────────────────────────────────────┐         ┌───────────────────────────────────────┐
│ Google Chrome                      │         │ Claude Code (CLI or VS Code panel)    │
│ ┌────────────────────────────────┐ │         │   │ stdio (MCP JSON-RPC)              │
│ │ Agent Bridge extension         │ │         │   ▼                                   │
│ │  service worker ── WebSocket ──┼─┼──┐      │ mcp-server (Node 22)                  │
│ │   │  client                    │ │  │      │   ├─ MCP tool layer (15 tools)        │
│ │   ├─ chrome.debugger (CDP)     │ │  │      │   ├─ bridge: ws server                │
│ │   ├─ chrome.scripting ─┐       │ │  │      │   │  127.0.0.1:18765                  │
│ │   ├─ declarativeNetRequest     │ │  │      │   ├─ screenshot store, GIF encoder    │
│ │   └─ tabs / tabGroups  │       │ │  │      │   └─ token file (.local-chrome-mcp/) │
│ │ content script (per page) ◄────┘ │  │      └──────────────▲────────────────────────┘
│ │ popup                          │ │  │                     │
│ └────────────────────────────────┘ │  │                     │
│ Agent window: "MCP Agent" group    │  │  VS Code port forward│
└────────────────────────────────────┘  │                     │
          ws://127.0.0.1:18765 ─────────┴─────────────────────┘
```

- The forward exists only while a VS Code window is attached to the container.
- If host port 18765 is busy, VS Code maps a different host port. The user then sets that port in the popup. The Ports panel shows the mapping.
- The agent works in its own Chrome window (D-024). The user's other windows do not change.

## 3. Components

### 3.1 `packages/shared`

Pure TypeScript with no runtime dependencies except `zod` (v4).

| Module | Content |
|---|---|
| `protocol.ts` | JSON-RPC 2.0 envelopes, method names, close codes, protocol version. |
| `methods.ts` | Zod schemas for the params and result of each bridge method. |
| `tools.ts` | Zod input schemas and descriptions for the 15 MCP tools. |
| `errors.ts` | Error code enum and default hint text. |
| `refs.ts` | `ref_N` format and parser. |
| `keys.ts` | Key-combination parser, key definition table, and macOS command table (TSD-06). |
| `allowlist.ts` | Domain pattern matcher, and the compiler from patterns to `declarativeNetRequest` rules. |
| `url.ts` | URL normalizer and scheme check for `navigate` and `tabs_create_mcp` (D-044). |
| `imageScale.ts` | Screenshot scale function for the image tiers (D-025). |

### 3.2 `packages/mcp-server`

| Module | Responsibility |
|---|---|
| `index.ts` | Load config, create the MCP server, register tools, connect the stdio transport, start the bridge. |
| `config.ts` | Read and validate environment variables and the token file (section 8). |
| `log.ts` | Leveled logger to stderr only. |
| `bridge/BridgeServer.ts` | WebSocket server, auth, single extension connection, request correlation, timeouts, heartbeat. |
| `bridge/ownership.ts` | Bind at startup, takeover on use, release on request (D-008, D-018). |
| `tools/*.ts` | One file per tool: schema from `shared`, a handler that calls bridge methods, output formatting. |
| `media/screenshots.ts` | LRU store of captured images by `imageId`. |
| `media/gif.ts` | Recording state, frame store, GIF encoder. |
| `tools/updatePlan.ts` | Handler of `update_plan`. Send the plan to the extension. The server keeps no plan (D-129). |

### 3.3 `packages/extension`

| Entry | Responsibility |
|---|---|
| `background.ts` (service worker, ES module) | Connection manager, method router, badge, alarms, debugger manager, agent window and group manager, permission gate, network rules, dialog tracking, screenshot pipeline. |
| `content.ts` (isolated world, injected on demand) | Ref registry, tree builder, `find`, page text, `form_input`, element geometry, upload via `DataTransfer`. |
| `popup.html` / `popup.ts` | Status, port, token, allowlist, current plan, the approval notice setting. |
| `blocked.html` / `blocked.ts` | Approval prompt for a host that the allowlist does not match (D-148). |
| `manifest.json` | MV3, `minimum_chrome_version: "120"`. Permissions are in TSD-04. |

Build: esbuild bundles each entry. `background.js` is ESM. `content.js` is an IIFE. Static files are copied to `packages/extension/dist/`. The user loads that folder on macOS through the bind mount.

## 4. Main flows

### 4.1 Startup and connection

1. Claude Code spawns `node packages/mcp-server/dist/index.js`.
2. The server loads the token: `LOCAL_CHROME_MCP_TOKEN` if set, else the token file. It creates the file on first start (D-021).
3. The server connects MCP over stdio. It then tries to bind `127.0.0.1:18765`.
   - Free port: it becomes the owner.
   - Busy port: it stays a non-owner and does not take over yet (D-018).
4. The service worker connects to `ws://127.0.0.1:18765` with subprotocols `["local-chrome-mcp.v1", "lcm-auth.<ts>.<nonce>.<mac>"]`. The `mac` proves the token without sending it (D-040).
5. The server checks the proof and Origin during the upgrade. On failure it returns HTTP 401 or 403.
6. The extension sends `hello`. The server replies with its version, its session label, its session ID (D-149), and `serverProof`. The extension checks the proof. The badge changes to `ON`.

### 4.2 Tool call

1. Claude calls a tool. The SDK validates input against the zod schema. The handler checks rules that involve more than one field (D-022).
2. If the tool needs the bridge (TSD-03 section 3.2), the handler ensures ownership (4.3). It then sends one or more bridge requests.
3. The service worker router validates params, queues the call behind earlier gated calls on the same tab (D-034), and applies the permission gate (MCP tab, restricted URL, allowlist, open dialog). If the allowlist does not match the host, the call waits for an answer in the approval prompt (4.7). On the first gated call to a tab, it attaches the debugger (D-026).
4. The operation runs through Chrome APIs, the content script, or CDP. If a JavaScript dialog opens during the operation, the call returns at once with the dialog details.
5. The response returns. The handler formats MCP content (text and/or image).
6. If GIF recording is active and the tool was `computer`, the server captures a frame.

### 4.3 Takeover (D-008)

```
Session B server                 Session A server (owner)           Extension
      │ tool call, not owner            │                               │
      │── WS connect (control subprotocol + token) ──►                  │
      │── bridge.release {label: B} ───►│                               │
      │                                 │── close(4001, "takeover") ───►│
      │◄── {released: true} ────────────│ close server, owner=false     │
      │ bind port (retry ≤ 2 s)         │                               │
      │◄────────────────────────── WS connect (fast retry 250 ms) ──────│
      │ hello / ready, run tool call    │                               │
```

- If the port holder does not speak the control protocol (for example a Node inspector), the tool fails with `PORT_IN_USE`.
- If the holder rejects the token, the tool fails with `TOKEN_MISMATCH`. Two servers in different checkouts can have different token files.
- A's in-flight requests fail with `BRIDGE_TAKEN_OVER`. A's next tool call takes the bridge back.

### 4.4 Service worker lifecycle

- While connected, the extension sends an app-level `ping` every 20 s. Since Chrome 116, WebSocket messages reset the service worker idle timer. Since Chrome 118, an attached debugger session also keeps the worker alive.
- A `chrome.alarms` alarm fires every 30 s. If the worker was stopped (no server, so no traffic), the alarm wakes it and it tries to connect once.
- On every wake (`onStartup`, `onInstalled`, alarm, popup open), the worker reloads state from `chrome.storage.session` and re-checks debugger attachments (TSD-04 section 7).

### 4.5 Debugger lifecycle

- The first gated call on a tab attaches the debugger (`"1.3"`). Concurrent callers share one promise.
- `navigate` and the DOM tools continue without the debugger when the attach fails (D-082, D-094). Screenshots attach only for the CDP capture fallback (D-093, D-095).
- On attach, the worker enables `Runtime`, `Log`, `Network`, and `Page`, turns on file chooser interception, and starts the console and network buffers.
- `chrome.debugger.onDetach` clears the tab state. The next gated call attaches again.
- The worker detaches all tabs when the bridge has been disconnected for 60 s. This removes the infobar and lets the worker sleep.

### 4.6 Dialogs (D-026)

1. `Page.javascriptDialogOpening` arrives for a tab. The worker stores it as the tab's open dialog.
2. Any pending call on that tab resolves at once with `dialog: { type, message, defaultPrompt }`. Its underlying CDP or content-script call is abandoned.
3. Later calls on that tab fail with `DIALOG_OPEN`, except `computer` `handle_dialog`, `tabs_context_mcp`, and `computer` `screenshot`.
4. `handle_dialog` calls `Page.handleJavaScriptDialog { accept, promptText }`. `Page.javascriptDialogClosed` clears the state.

### 4.7 Approval prompt (D-148)

1. In `allowlist` mode, a gated call finds a URL that the allowlist does not match.
2. The extension sends the tab to `blocked.html`, the approval prompt. The call waits, with no time limit (D-151).
3. The extension tells the server. The extension and the server stop the clocks of all gated calls on that tab (D-152).
4. While the call waits, the server sends an MCP progress message each 60 s (an estimate). It sends them only if the tool call has a `progressToken`. They reset the Claude Code idle limit of 30 minutes (D-146).
5. With the setting on, the extension brings the window of the tab to the front. The badge shows the wait (D-154).
6. The user selects Allow Once, Allow Always, or Deny in the tab.
7. On Allow Once or Allow Always, the tab loads the blocked URL, and the call continues. On Deny, the call fails with `DOMAIN_NOT_ALLOWED`.

A tab close, a cancel of the tool call, a session stop, and a takeover also stop the wait. TSD-04 section 6.4 gives the full rules.

## 5. State ownership

| State | Owner | Storage | Survives |
|---|---|---|---|
| Token (server side) | Server | `<repo>/.local-chrome-mcp/token`, mode 0600, gitignored | Container rebuild (bind mount) |
| Settings (port, token, allowlist, flags) | Extension | `chrome.storage.local` | Browser restart |
| Agent window id, group id, popup-window MCP tab ids, current plan, connection state, attached tab ids, open dialogs | Extension | `chrome.storage.session` | Worker restart, not browser restart |
| Network rules for the allowlist | Chrome | `declarativeNetRequest` session rules | Worker restart, not browser restart |
| Console and network buffers | Extension | Worker memory (ring buffers) | Lost if the worker stops. An attached debugger and the heartbeat keep it running. |
| Ref registry | Content script | `Map<string, WeakRef<Element>>` and `WeakMap<Element, string>` | Until the document unloads |
| Screenshots by `imageId` | Server | Memory LRU (50) | Server process lifetime |
| GIF frames | Server | Memory (max 300 frames) | Server process lifetime |
| Plan | Extension | `chrome.storage.session` (D-129) | Worker restart, not browser restart. The extension clears it on `hello` from a different session. |
| Allow Once hosts and denied hosts, with the session ID | Extension | `chrome.storage.session` (D-149, D-153) | Worker restart and reconnect of the same server process. The extension clears them on `hello` with a different session ID. |

## 6. Security model

| Threat | Control | Remaining risk |
|---|---|---|
| Another local process or container drives the browser | HMAC proof of the 256-bit token (time window, replay cache, constant-time compare) checked at upgrade (D-040). Loopback bind (D-002). Token file mode 0600. | Processes in the same container as the same user can read the token file. |
| A web page connects to the bridge from the browser | Origin must start with `chrome-extension://`. A page cannot get the token. Optional pin with `LOCAL_CHROME_MCP_EXTENSION_ID`. | None known. |
| A second extension connection replaces the first silently | Only one extension socket. A newer connection closes the old one with 4003, and the server logs it. | None known. |
| Agent acts on the user's private tabs | MCP tabs only (D-006, D-030). Dedicated agent window (D-024). | None known. |
| **Prompt injection:** page text tells the agent to do something the user did not ask for | Page loads enforced at the network layer, default `localhost` only, over-broad patterns rejected (D-031, D-032). MCP tabs only. Only the user can answer the approval prompt. The agent cannot act on `blocked.html` (D-050), and a web page cannot reach an extension page. After Deny, calls to that host fail with no new prompt (D-153). | The agent can still act inside allowed sites with the user's sign-ins. `javascript_tool` and subresource requests (`fetch`, images) can send data to any host. The user must not allow sites where that is unacceptable. The user can approve a host that a prompt injection asked for. The approval prompt shows the full URL to help the user decide. |
| Agent goes to unexpected sites | Network rules block page loads of hosts that are not allowed in MCP tabs, including clicks, redirects, and script navigation. A new popup tab that loads a blocked host first is replaced with the approval prompt `blocked.html`. | Iframes and subresources are not blocked. A blocked popup page can run briefly before it is replaced. Public suffixes missing from the built-in list pass validation. |
| Data leaves the machine through this software | No remote URLs in code. A lint rule flags `fetch`, `XMLHttpRequest`, and URL literals outside localhost. No remote resources in extension pages. | Pages the agent opens make their own requests. This is user-directed. |
| A process on the macOS host binds the bridge port while the VS Code forward is down, and poses as the server | The extension never sends the raw token, only a one-time HMAC proof (D-040). It runs no request until the server proves that it knows the token. | The process can make connection attempts fail, so the badge stays `OFF`. |
| Token leak through logs | The raw token never crosses the bridge. The logger never prints the subprotocol or `Authorization` header and redacts the token value and any `lcm-token.` or `Bearer` string. | None known. |

The extension stores the token in `chrome.storage.local`. The server stores it in the token file, or reads it from the environment.

## 7. Error model

Tool execution errors return an MCP result with `isError: true` and the text `<CODE>: <message>` followed by a hint line. Protocol errors (bad input by schema) come from the SDK.

| Code | Meaning | Hint to the agent |
|---|---|---|
| `NOT_CONNECTED` | No extension connection after the grace period | Ask the user to open Chrome and check the extension badge and port. |
| `PORT_IN_USE` | Port held by a process that is not a local-chrome-mcp server | Ask the user to free the port or change `LOCAL_CHROME_MCP_PORT`. |
| `TOKEN_MISMATCH` | The server that holds the port uses a different token | Ask the user to use one token file, or to stop the other server. |
| `BRIDGE_TAKEN_OVER` | Another session took the bridge during this call | Retry. The call takes the bridge back. |
| `PROTOCOL_MISMATCH` | Extension and server protocol versions differ (close 4002) | Ask the user to rebuild and reload the extension. |
| `CONFIG_INVALID_TOKEN` | The token is not 43 base64url characters, or the token file cannot be read or written | Ask the user to run `npm run token` and check the message. |
| `TAB_NOT_FOUND` | No tab with that id | Call `tabs_context_mcp`. |
| `TAB_NOT_IN_GROUP` | Tab is not an MCP tab | Use `tabs_create_mcp` or a tab from `tabs_context_mcp`. |
| `DOMAIN_NOT_ALLOWED` | The user selected Deny in the approval prompt for this host (D-148, D-153) | The user denied this host. Do not try the host again. Ask the user how to continue. |
| `RESTRICTED_URL` | `chrome://`, Chrome error page, Web Store, or another extension's page | Navigate to a normal page. |
| `DIALOG_OPEN` | A JavaScript dialog is open on the tab | Use `computer` `handle_dialog`. |
| `WINDOW_MINIMIZED` | The agent window is minimized, so capture fails | Ask the user to restore the agent window. |
| `REF_NOT_FOUND` | Ref unknown or element removed | Call `read_page` or `find` again. |
| `ELEMENT_NOT_VISIBLE` | Element has no box or is hidden | Scroll, or wait for it to appear. |
| `DEBUGGER_DETACHED` | User cancelled the infobar, or DevTools took over. Also a session that ended while a CDP command ran: then the extension's hint says that the action may have run, and that the agent must examine the page before it repeats the action (D-100). | Ask the user before retrying. |
| `DEBUGGER_ATTACH_FAILED` | Attach refused (another debugger, or a page type that does not allow it) | Close DevTools on that tab, or use another page. |
| `DEBUGGER_BLOCKED` | Attach refused because another extension has a frame in the page (D-094) | Another extension, for example a password manager, has a frame in the page. Ask the user to turn off the inline menu of that extension for this site. `read_page`, `find`, `get_page_text`, `form_input`, and `computer` `screenshot` still work. |
| `FILE_ACCESS_REQUIRED` | `DOM.setFileInputFiles` refused a host path | Ask the user to turn on "Allow access to file URLs" for the extension, or use `imageId`/`base64`. |
| `TIMEOUT` | Bridge request exceeded its timeout. The time of an approval wait does not count (D-152). | Retry, or use a longer `timeout`. |
| `INVALID_ARGUMENT` | Valid by schema, but not valid for this action | Fix the arguments as the message says. |
| `INTERNAL` | Bug | Report the message to the user. |

## 8. Configuration

Server (environment variables, all optional):

| Variable | Default | Purpose |
|---|---|---|
| `LOCAL_CHROME_MCP_TOKEN` | (unset) | Token override. If set, it must be 43 base64url characters. |
| `LOCAL_CHROME_MCP_DATA_DIR` | `<repository root>/.local-chrome-mcp` | Holds `token` and `recordings/`. The default comes from the server file's own path, not from the working directory. Gitignored. |
| `LOCAL_CHROME_MCP_PORT` | `18765` | Bridge port. |
| `LOCAL_CHROME_MCP_HOST` | `127.0.0.1` | Bind address. |
| `LOCAL_CHROME_MCP_EXTENSION_ID` | (unset) | If set, the Origin must be `chrome-extension://<id>`. |
| `LOCAL_CHROME_MCP_IMAGE_TIER` | `standard` | `standard` or `high` (D-025). |
| `LOCAL_CHROME_MCP_SESSION_LABEL` | `<clientInfo.name> <cwd basename>#<pid>` | Shown in the popup as the owner. Max 100 bytes. `clientInfo.name` comes from the MCP `initialize` request, so the CLI and the VS Code panel get different labels. Before `initialize`, the label is `<cwd basename>#<pid>`. |
| `LOCAL_CHROME_MCP_CONNECT_GRACE_MS` | `5000` | How long a tool waits for the extension. |
| `LOCAL_CHROME_MCP_LOG` | `info` | `error`, `warn`, `info`, `debug`. |

Extension (popup): port, token, allowlist mode and domains.

Claude Code `.mcp.json` (no token; D-021):

```json
{
  "mcpServers": {
    "local-chrome": {
      "type": "stdio",
      "command": "node",
      "args": ["packages/mcp-server/dist/index.js"]
    }
  }
}
```

`.devcontainer/devcontainer.json` additions:

```jsonc
"forwardPorts": [18765],
"portsAttributes": { "18765": { "label": "local-chrome-mcp bridge", "onAutoForward": "silent" } },
"postCreateCommand": ".devcontainer/post-create.sh"
```

`.devcontainer/post-create.sh` runs `npm ci`, which needs `package-lock.json`. B-001 commits the lockfile before B-007 adds the command.

## 9. Repository layout

```
.
├── CLAUDE.md
├── README.md                     setup and verification (M9)
├── package.json                  npm workspaces, root scripts
├── tsconfig.base.json
├── eslint.config.js
├── .mcp.json
├── .local-chrome-mcp/           gitignored: token, recordings/
├── .devcontainer/
├── docs/                         SPEC, PRD, SDD, DECISIONS, BACKLOG, PLAN, tsd/
├── packages/
│   ├── shared/        src/  package.json  tsconfig.json
│   ├── mcp-server/    src/  test/  package.json  tsconfig.json
│   └── extension/     src/  static/  scripts/build.mjs  package.json  tsconfig.json
└── e2e/               Playwright tests and fixture site
```

Root scripts: `build`, `typecheck`, `lint`, `test`, `test:e2e`, `bench`, `soak`, `privacy:bundles`, `privacy:sockets`, `privacy:netlog`, `dev:extension` (esbuild watch), `token` (prints the token, and creates the file if needed).

## 10. Test strategy

| Level | Tool | Scope |
|---|---|---|
| Unit | Vitest | `shared` schemas, key parser, allowlist matcher and rule compiler, image scale function, template interpolation, ref registry and tree builder (happy-dom), dialog and detach handlers with a mocked `chrome` API, GIF encoder. |
| Integration | Vitest + `ws` | Bridge auth, request correlation, timeouts, takeover between two server processes, fake extension client. |
| End-to-end | Playwright + Chromium in the container | Load the built extension in Playwright's full Chromium with `launchPersistentContext`. An MCP client spawns the server over stdio. Each tool and each `computer` action runs against a local fixture site (matrix in PLAN section 6). |
| Benchmark | Node script `e2e/bench.ts` with the E2E harness (D-104) | NFR-3 latency numbers (B-064). Playwright Chromium in the container, or the real Chrome with `--real`. |
| Soak | Node script `e2e/soak.ts` with the E2E harness (D-104, D-135) | One tool call each 10 s for 60 min through two servers that take over from each other, with service worker stops (B-092). Playwright Chromium in the container, or the real Chrome with `--real`. |
| Privacy | Node scripts `e2e/privacy-*.ts` (D-136) | URL literals in the built bundles, the server sockets, and a Chrome net-log filtered to the requests of the extension (B-094, NFR-1). |
| Manual | Checklist | Real Chrome on macOS through the VS Code forward: badge, Retina scaling, `cmd` keys, infobar, session switch, covered agent window. |

Playwright needs Chromium and system libraries in the image. The Dockerfile installs them, so a rebuild keeps them (PLAN M0).

## 11. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| macOS stops painting the agent window when other windows cover it | Blank or old screenshots, failed or hung captures | The M5 manual check found `image readback failed` on another Space, and hung captures on a covered window after the infobar appeared. Each `captureVisibleTab` call has a 2000 ms time limit, with a CDP `Page.captureScreenshot` fallback (D-093). The M5 manual check repeats the capture checks. |
| CDP mouse events do not start HTML5 drag-and-drop | `left_click_drag` fails on DnD widgets | Drag interception (TSD-06 section 4). E2E test on a DnD fixture. |
| Extensions in headless Chromium behave differently from headed Chrome | E2E passes, real use fails | Run E2E with Playwright's full Chromium. Do the manual macOS checklist for each milestone. |
| Claude's image limits change | Silent downscaling, clicks miss | Limits are named constants in `shared/imageScale.ts`. M5 re-checks them against the vision documentation. |
| Output exceeds the MCP output budget | Claude Code truncates the output or warns | Character caps per tool (max 80000), an explicit truncation marker, `ref_id` scoping. |
| VS Code maps a different host port | Extension cannot connect | Popup shows the configured port and the last error. README explains the Ports panel. |
| Takeover ping-pong if two sessions are active together | Both sessions see `BRIDGE_TAKEN_OVER` | Not a supported use (PRD non-goal). The error text tells the agent why. |
