# SDD: local-browser-mcp

| | |
|---|---|
| Status | Draft v1 |
| Date | 2026-11-20 |
| Inputs | [PRD](PRD.md), [DECISIONS](DECISIONS.md) |
| Details | [TSD-01 bridge](tsd/TSD-01-bridge-protocol.md) · [TSD-02 tools](tsd/TSD-02-tool-catalog.md) · [TSD-03 server](tsd/TSD-03-mcp-server.md) · [TSD-04 extension runtime](tsd/TSD-04-extension-runtime.md) · [TSD-05 DOM tools](tsd/TSD-05-content-script.md) · [TSD-06 input and capture](tsd/TSD-06-input-capture.md) · [TSD-07 console and network](tsd/TSD-07-observability.md) |

## 1. Scope

This document describes the components, the data flows, where each piece of state lives, the security model, and the error model. The TSDs give the field-level detail.

## 2. Topology

```
macOS host                                     Linux Dev Container
┌────────────────────────────────────┐         ┌───────────────────────────────────────┐
│ Google Chrome                      │         │ Claude Code (CLI or VS Code panel)    │
│ ┌────────────────────────────────┐ │         │   │ stdio (MCP JSON-RPC)              │
│ │ local-browser-mcp extension    │ │         │   ▼                                   │
│ │  service worker ── WebSocket ──┼─┼──┐      │ mcp-server (Node 22)                  │
│ │   │  client                    │ │  │      │   ├─ MCP tool layer (18 tools)        │
│ │   ├─ chrome.debugger (CDP)     │ │  │      │   ├─ bridge: ws server                │
│ │   ├─ chrome.scripting ─┐       │ │  │      │   │  127.0.0.1:18765                  │
│ │   └─ tabs / tabGroups  │       │ │  │      │   ├─ screenshot store, GIF encoder    │
│ │ content script (per page) ◄────┘ │  │      │   └─ shortcut runner, plan state      │
│ │ popup / options                │ │  │      └──────────────▲────────────────────────┘
│ └────────────────────────────────┘ │  │                     │
└────────────────────────────────────┘  │  VS Code port forward│
          ws://127.0.0.1:18765 ─────────┴─────────────────────┘
```

- The forward exists only while a VS Code window is attached to the container.
- If host port 18765 is busy, VS Code maps a different host port. The user then sets that port in the popup. The Ports panel shows the mapping.

## 3. Components

### 3.1 `packages/shared`

Pure TypeScript with no runtime dependencies except `zod`. Both other packages import it.

| Module | Content |
|---|---|
| `protocol.ts` | JSON-RPC 2.0 envelopes, method names, close codes, protocol version. |
| `methods.ts` | Zod schemas for the params and result of each bridge method. |
| `tools.ts` | Zod input schemas for the 18 MCP tools (one source for the server and the docs). |
| `errors.ts` | Error code enum and default hint text. |
| `refs.ts` | `ref_N` format and parser. |
| `keys.ts` | Key-combination parser and key definition table (TSD-06). |
| `allowlist.ts` | Domain pattern matcher. Pure, so both sides can test it. |
| `shortcuts.ts` | Shortcut definition schema and template interpolation. |

### 3.2 `packages/mcp-server`

| Module | Responsibility |
|---|---|
| `index.ts` | Load config, create `McpServer`, register tools, connect `StdioServerTransport`, start the bridge. |
| `config.ts` | Read and validate environment variables (section 8). |
| `log.ts` | Leveled logger to stderr only. |
| `bridge/BridgeServer.ts` | WebSocket server, auth, single extension connection, request correlation, timeouts, heartbeat. |
| `bridge/ownership.ts` | Bind at startup, takeover on use, release on request (D-008, D-018). |
| `tools/*.ts` | One file per tool: schema from `shared`, a handler that calls bridge methods, output formatting. |
| `media/screenshots.ts` | LRU store of captured images by `imageId`. |
| `media/gif.ts` | Recording state, frame store, GIF encoder. |
| `shortcuts/runner.ts` | Run a shortcut through the tool dispatcher. |
| `plan/state.ts` | Current plan from `update_plan`. |

### 3.3 `packages/extension`

| Entry | Responsibility |
|---|---|
| `background.ts` (service worker, ES module) | Connection manager, method router, badge, alarms, debugger manager, tab group manager, permission gate, screenshot pipeline. |
| `content.ts` (isolated world, injected on demand) | Ref registry, tree builder, `find`, page text, `form_input`, element geometry, upload via `DataTransfer`. |
| `popup.html` / `popup.ts` | Status, port, token, allowlist, "Allow any tab", current plan. |
| `options.html` / `options.ts` | Shortcut editor, import/export. |
| `manifest.json` | MV3, `minimum_chrome_version: "120"`. Permissions are in TSD-04. |

Build: esbuild bundles each entry. `background.js` is ESM. `content.js` is an IIFE. Static files are copied to `packages/extension/dist/`. The user loads that folder on macOS through the bind mount.

## 4. Main flows

### 4.1 Startup and connection

1. Claude Code spawns `node packages/mcp-server/dist/index.js`.
2. The server connects MCP over stdio. It then tries to bind `127.0.0.1:18765`.
   - Free port: it becomes the owner.
   - Busy port: it stays a non-owner and does not take over yet (D-018).
3. The service worker connects to `ws://127.0.0.1:18765` with subprotocols `["local-browser-mcp.v1", "lbm-token.<token>"]`.
4. The server checks the token and Origin during the upgrade. On failure it returns HTTP 401 or 403.
5. The extension sends `hello`. The server replies with its version and session label. The badge changes to `ON`.

### 4.2 Tool call

1. Claude calls a tool. The SDK validates input against the zod schema.
2. The handler ensures ownership (4.3). It then sends one or more bridge requests.
3. The service worker router validates params, applies the permission gate (MCP group, allowlist), and runs the operation through Chrome APIs, the content script, or CDP.
4. The response returns. The handler formats MCP content (text and/or image).
5. If GIF recording is active and the tool was `computer`, the server captures a frame.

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
- A's in-flight requests fail with `BRIDGE_TAKEN_OVER`. A's next tool call takes the bridge back.

### 4.4 Service worker lifecycle

- While connected, the extension sends an app-level `ping` every 20 s. Since Chrome 116, WebSocket messages reset the service worker idle timer, so a connected worker stays alive.
- A `chrome.alarms` alarm fires every 30 s. If the worker was stopped (no server, so no traffic), the alarm wakes it and it tries to connect once.
- On every wake (`onStartup`, `onInstalled`, alarm, popup open), the worker reloads state from `chrome.storage.session` and reconciles debugger attachments with `chrome.debugger.getTargets()`.

### 4.5 Debugger lifecycle

- The first CDP need on a tab calls `attach(tabId, "1.3")`. Concurrent callers share one promise.
- On attach, the worker enables `Runtime`, `Log`, `Network`, and `Page`, so the console and network buffers start.
- `chrome.debugger.onDetach` clears the tab state. The next CDP call attaches again.
- The worker detaches all tabs when the bridge has been disconnected for 60 s. This removes the infobar.

## 5. State ownership

| State | Owner | Storage | Survives |
|---|---|---|---|
| Settings (port, token, allowlist, flags) | Extension | `chrome.storage.local` | Browser restart |
| Shortcuts | Extension | `chrome.storage.local` | Browser restart |
| MCP group id, current plan, connection state | Extension | `chrome.storage.session` | Worker restart, not browser restart |
| Debugger attachment | Chrome | (queried with `getTargets`) | Worker restart |
| Console and network buffers | Extension | Worker memory (ring buffers) | Lost if the worker stops. The heartbeat keeps the worker alive while connected. |
| Ref registry | Content script | `Map<string, WeakRef<Element>>` and `WeakMap<Element, string>` | Until the document unloads |
| Screenshots by `imageId` | Server | Memory LRU (50) | Server process lifetime |
| GIF frames | Server | Memory (max 300 frames) | Server process lifetime |
| Plan | Server (source) and extension (display) | Memory and `storage.session` | Server process lifetime |

## 6. Security model

Threats and controls:

| Threat | Control |
|---|---|
| Another local process or container drives the browser | Token (256-bit, constant-time compare) checked at upgrade. Loopback bind (D-002). |
| A web page connects to the bridge from the browser | Origin must start with `chrome-extension://`. A page cannot get a token. Optional pin with `LOCAL_BROWSER_MCP_EXTENSION_ID`. |
| A second extension connection replaces the first silently | Only one extension socket. A new authenticated connection closes the old one with 4003, and the server logs it. |
| Agent acts on the user's private tabs | MCP group limit (D-006). |
| Agent goes to unexpected sites | Allowlist enforcement (D-009). |
| Data leaves the machine | No remote URLs in code. A lint rule flags `fetch`, `XMLHttpRequest`, and URL literals outside localhost. No remote resources in extension pages. |
| Token leak through logs | The logger redacts the subprotocol header and any `lbm-token.` string. |

The token lives in two places: the container environment (`LOCAL_BROWSER_MCP_TOKEN`) and `chrome.storage.local`. The user generates it in the popup or with `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`.

## 7. Error model

Tool execution errors return an MCP result with `isError: true` and the text `<CODE>: <message>` followed by a hint line. Protocol errors (bad input) come from the SDK.

| Code | Meaning | Hint to the agent |
|---|---|---|
| `NOT_CONNECTED` | No extension connection after the grace period | Ask the user to open Chrome and check the extension badge and port. |
| `PORT_IN_USE` | Port held by a process that is not a local-browser-mcp server | Ask the user to free the port or change `LOCAL_BROWSER_MCP_PORT`. |
| `BRIDGE_TAKEN_OVER` | Another session took the bridge during this call | Retry. The call takes the bridge back. |
| `CONFIG_MISSING_TOKEN` | `LOCAL_BROWSER_MCP_TOKEN` not set | Tell the user how to set it. |
| `TAB_NOT_FOUND` | No tab with that id | Call `tabs_context_mcp`. |
| `TAB_NOT_IN_GROUP` | Tab outside the MCP group | Use `tabs_create_mcp` or a tab from `tabs_context_mcp`. |
| `DOMAIN_NOT_ALLOWED` | URL blocked by the allowlist | Use `update_plan` to list the domain, and ask the user to approve it. |
| `RESTRICTED_URL` | `chrome://`, Web Store, or another extension's page | Navigate to a normal page. |
| `REF_NOT_FOUND` | Ref unknown or element removed | Call `read_page` or `find` again. |
| `ELEMENT_NOT_VISIBLE` | Element has no box or is hidden | Scroll, or wait for it to appear. |
| `DEBUGGER_DETACHED` | User cancelled the infobar, or DevTools took over | Ask the user before retrying. |
| `TIMEOUT` | Bridge request exceeded its timeout | Retry, or use a longer `timeout`. |
| `INVALID_ARGUMENT` | Valid by schema, but not valid for this action | Fix the arguments as the message says. |
| `INTERNAL` | Bug | Report the message to the user. |

## 8. Configuration

Server (environment variables):

| Variable | Default | Purpose |
|---|---|---|
| `LOCAL_BROWSER_MCP_TOKEN` | (required) | Shared secret, at least 32 characters, base64url characters only. |
| `LOCAL_BROWSER_MCP_PORT` | `18765` | Bridge port. |
| `LOCAL_BROWSER_MCP_HOST` | `127.0.0.1` | Bind address. |
| `LOCAL_BROWSER_MCP_EXTENSION_ID` | (unset) | If set, the Origin must be `chrome-extension://<id>`. |
| `LOCAL_BROWSER_MCP_OUTPUT_DIR` | `<cwd>/.local-browser-mcp` | GIF output (`recordings/`). Added to `.gitignore`. |
| `LOCAL_BROWSER_MCP_SESSION_LABEL` | `<basename of cwd>#<pid>` | Shown in the popup as the owner. |
| `LOCAL_BROWSER_MCP_CONNECT_GRACE_MS` | `5000` | How long a tool waits for the extension. |
| `LOCAL_BROWSER_MCP_LOG` | `info` | `error`, `warn`, `info`, `debug`. |

Extension (popup): port, token, allowlist mode and domains, "Allow any tab".

Claude Code `.mcp.json`:

```json
{
  "mcpServers": {
    "local-browser": {
      "type": "stdio",
      "command": "node",
      "args": ["packages/mcp-server/dist/index.js"],
      "env": {
        "LOCAL_BROWSER_MCP_TOKEN": "${LOCAL_BROWSER_MCP_TOKEN}",
        "LOCAL_BROWSER_MCP_PORT": "${LOCAL_BROWSER_MCP_PORT:-18765}"
      }
    }
  }
}
```

`.devcontainer/devcontainer.json` additions:

```jsonc
"forwardPorts": [18765],
"portsAttributes": { "18765": { "label": "local-browser-mcp bridge", "onAutoForward": "silent" } },
"containerEnv": { "LOCAL_BROWSER_MCP_TOKEN": "${localEnv:LOCAL_BROWSER_MCP_TOKEN}" }
```

## 9. Repository layout

```
.
├── CLAUDE.md
├── README.md                     setup and verification (M9)
├── package.json                  npm workspaces, root scripts
├── tsconfig.base.json
├── eslint.config.js
├── .mcp.json
├── .devcontainer/
├── docs/
├── packages/
│   ├── shared/        src/  package.json  tsconfig.json
│   ├── mcp-server/    src/  test/  package.json  tsconfig.json
│   └── extension/     src/  static/  scripts/build.mjs  package.json  tsconfig.json
└── e2e/               Playwright tests and fixture site
```

Root scripts: `build`, `typecheck`, `lint`, `test`, `test:e2e`, `dev:extension` (esbuild watch), `token` (prints a new token).

## 10. Test strategy

| Level | Tool | Scope |
|---|---|---|
| Unit | Vitest | `shared` schemas, key parser, allowlist matcher, template interpolation, ref registry and tree builder (happy-dom), GIF encoder. |
| Integration | Vitest + `ws` | Bridge auth, request correlation, timeouts, takeover between two server processes, fake extension client. |
| End-to-end | Playwright + Chromium in the container | Load the built extension in Chromium. An MCP SDK `Client` spawns the server over stdio. Each tool runs against a local fixture site. |
| Manual | Checklist | Real Chrome on macOS through the VS Code forward: badge, Retina scaling, `cmd+` keys, infobar, session switch. |

Playwright needs Chromium and system libraries in the image. The Dockerfile installs them, so a rebuild keeps them (PLAN M0).

## 11. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| CDP mouse events do not start HTML5 drag-and-drop | `left_click_drag` fails on DnD widgets | Use `Input.setInterceptDrags` and `Input.dispatchDragEvent` when a drag is intercepted (TSD-06). E2E test on a DnD fixture. |
| Extensions in headless Chromium behave differently from headed Chrome | E2E passes, real use fails | Run E2E with `--headless=new`. Do the manual macOS checklist for each milestone. |
| Worker stops while the debugger is attached | Console and network buffers are lost | Heartbeat keeps the worker alive while connected. Document the limit. Backlog: persist buffers in `storage.session`. |
| Output exceeds the MCP output budget | Claude Code truncates the output or warns | Character caps per tool, an explicit truncation marker, and `ref_id` scoping. |
| VS Code maps a different host port | Extension cannot connect | Popup shows the configured port and the last error. README explains the Ports panel. |
| Takeover ping-pong if two sessions are active together | Both sessions see `BRIDGE_TAKEN_OVER` | Not a supported use (PRD non-goal). The error text tells the agent why. |
