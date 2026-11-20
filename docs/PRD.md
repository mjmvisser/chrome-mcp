# PRD: local-browser-mcp

| | |
|---|---|
| Status | Draft v1 |
| Date | 2026-11-20 |
| Related | [SDD](SDD.md) · [TSDs](tsd/) · [DECISIONS](DECISIONS.md) · [BACKLOG](BACKLOG.md) · [PLAN](PLAN.md) |

## 1. Summary

`local-browser-mcp` lets Claude Code inspect, automate, and debug the user's real Google Chrome. Claude Code runs inside a VS Code Dev Container, and Chrome runs on the macOS host. The project has two parts: a Chrome Manifest V3 extension on the host, and a Model Context Protocol (MCP) server inside the container. They connect over a WebSocket on localhost that VS Code forwards from the container. All functionality is exposed as standard MCP tools over `stdio`. No traffic leaves the machine.

## 2. Problem

Claude Code in a Dev Container cannot see or drive a browser:

- A headless browser inside the container can't use the user's sessions, cookies, extensions, or the real rendering the user sees.
- Existing browser-agent integrations depend on proprietary extensions, cloud relays, or slash-command workflows. These are unsuitable for privacy-sensitive or offline work, and for anyone who wants an auditable stack they control.

## 3. Goals

| ID | Goal |
|---|---|
| G1 | Give Claude Code full browser capability through MCP tools: read, find, click, type, navigate, screenshot, JavaScript, console, network, recordings, macros. |
| G2 | **100% local.** Screenshots, DOM, and commands travel only over host↔container localhost. No telemetry and no remote endpoints. |
| G3 | Work in the **Dev Container on macOS** topology with only VS Code's port forwarding. No host-side daemons or native messaging hosts. |
| G4 | **Clean-room** implementation. No proprietary code, branding, IDs, or endpoints. |
| G5 | **Safe by default.** Shared-secret auth, a loopback bind, an agent sandbox inside a dedicated tab group, an enforced domain allowlist, and visible connection status. |
| G6 | Resilient to MV3 service-worker termination, debugger detaches, container restarts, and switching between Claude Code sessions. |
| G7 | Simple setup: `npm install && npm run build`, load the unpacked extension, paste the token, done. |

## 4. Non-goals (v1)

- Browsers other than Chrome. Chromium-family browsers will probably work, but they are not tested.
- Publishing to the Chrome Web Store.
- Linux or Windows hosts. The design shouldn't preclude them, but they aren't tested.
- Remote access to the browser from another machine.
- Custom slash commands, or any non-MCP control surface for the agent.
- Cross-origin iframe content in DOM tools (see [BACKLOG](BACKLOG.md)).
- **Simultaneous** browser control by multiple Claude Code sessions. Sessions taking turns *is* in scope (FR-C8).

## 5. Users and scenarios

**Primary user:** a developer running Claude Code (CLI and/or the VS Code panel, often several sessions) inside a Dev Container on a Mac. They want Claude to work with a web app they're building, or with any website, in their own Chrome.

| # | Scenario | Tools used |
|---|---|---|
| S1 | "Open localhost:3000 and tell me why the login form doesn't submit." | `tabs_context_mcp`, `navigate`, `read_page`, `form_input`, `computer`, `read_console_messages`, `read_network_requests` |
| S2 | "Check the checkout page at mobile width and screenshot each step." | `resize_window`, `computer` (screenshot/zoom), `gif_creator` |
| S3 | "Find the 'Export CSV' button on this dashboard and click it." | `find`, `computer` (left_click) |
| S4 | "Summarize the article in the agent tab." | `get_page_text` |
| S5 | "Save that login flow as a macro, then run it against staging." | `shortcuts_save`, `shortcuts_list`, `shortcuts_execute` |
| S6 | "Upload this screenshot to the bug tracker form." | `computer` (screenshot), `upload_image` |
| S7 | "Plan: log in, go to settings, change the theme. These are the domains you'll need." | `update_plan` |
| S8 | The user switches from the VS Code Claude panel to a CLI session. The CLI session's first browser tool call just works. | (any tool; bridge takeover) |

## 6. Functional requirements

### 6.1 Connectivity

| ID | Requirement | Priority |
|---|---|---|
| FR-C1 | Claude Code spawns the MCP server over `stdio` from `.mcp.json`. | P0 |
| FR-C2 | The server hosts a WebSocket bridge on `${LOCAL_BROWSER_MCP_HOST:-127.0.0.1}:${LOCAL_BROWSER_MCP_PORT:-18765}`. It binds at startup if the port is free, else on the first browser tool call (D-018). | P0 |
| FR-C3 | The extension connects to `ws://127.0.0.1:<port>` and reconnects with exponential backoff (with jitter, capped at 30 s). It reconnects immediately when the service worker wakes or when a takeover is announced. | P0 |
| FR-C4 | The handshake requires the shared token `LOCAL_BROWSER_MCP_TOKEN`, sent as a WebSocket subprotocol or as an `Authorization: Bearer` header. Unauthenticated connections are rejected before the upgrade completes. | P0 |
| FR-C5 | The toolbar badge shows `ON` (green) when connected and authenticated, and `OFF` (red) otherwise. | P0 |
| FR-C6 | If the extension isn't connected, tool calls return a clear, actionable MCP error within the connect grace period (default 5 s). They don't hang. | P0 |
| FR-C7 | A keep-alive (WebSocket heartbeat plus `chrome.alarms`) keeps the connection healthy and recovers from service-worker termination. | P0 |
| FR-C8 | **Take over on use.** When a session's server needs the bridge and another session's server holds the port, it sends a token-authenticated release request. The holder releases the port, and the new server binds it. The extension is back within about 1 s. The session that most recently used a browser tool owns the browser. | P0 |

### 6.2 Tools

There are 18 MCP tool names: the spec's 16 items, with item 15 expanded to three shortcut tools (`shortcuts_save` was added to the spec). Full schemas are in [TSD-02](tsd/TSD-02-tool-catalog.md).

| # | Tool | Summary | Priority |
|---|---|---|---|
| 1 | `tabs_context_mcp` | List tabs in the MCP tab group. `createIfEmpty` creates the group. | P0 |
| 2 | `tabs_create_mcp` | Create a tab in the MCP group. | P0 |
| 3 | `read_page` | Accessibility/DOM tree with stable `ref_N` ids. Options: `filter`, `depth`, `ref_id`. | P0 |
| 4 | `find` | Natural-language element search returning refs and bounding boxes. | P0 |
| 5 | `get_page_text` | Readable main text with navigation and boilerplate removed. | P0 |
| 6 | `javascript_tool` | Evaluate JavaScript in the page's main world (await supported). | P0 |
| 7 | `computer` | Screenshot, click variants, hover, drag, type, key, scroll, scroll_to, zoom, wait. | P0 |
| 8 | `form_input` | Set form control values with framework-compatible events. | P0 |
| 9 | `upload_image` | Put a screenshot or base64 file into a file input or drop target. | P1 |
| 10 | `navigate` | Go to a URL, back, forward, or reload, then wait for the page to load. | P0 |
| 11 | `resize_window` | Resize the window that contains a tab. | P1 |
| 12 | `read_console_messages` | Buffered console logs and exceptions, with filters. | P0 |
| 13 | `read_network_requests` | Buffered requests with optional bodies, with filters. | P0 |
| 14 | `gif_creator` | Record frames after `computer` actions and export a GIF. | P1 |
| 15a | `shortcuts_list` | List saved macros. | P1 |
| 15b | `shortcuts_execute` | Run a saved macro with parameters. | P1 |
| 15c | `shortcuts_save` | Create, update, or delete a macro. | P1 |
| 16 | `update_plan` | Declare a plan and the domains it needs. Shows the plan in the popup and reports blocked domains. | P1 |

P0 = required for the MVP milestone. P1 = required for v1.0.

### 6.3 Agent sandbox and permissions

| ID | Requirement | Priority |
|---|---|---|
| FR-P1 | Tools act only on tabs in the `"MCP Agent"` tab group. Other tab ids get `TAB_NOT_IN_GROUP`. The popup toggle "Allow any tab" (off by default) lifts this. | P0 |
| FR-P2 | Domain allowlist with modes `all` (default for first-run usability) and `allowlist`. In `allowlist` mode the extension **enforces** the list: tools on a tab whose URL isn't allowed, and navigation to a non-allowed URL, fail with `DOMAIN_NOT_ALLOWED`. | P1 |
| FR-P3 | `update_plan` doesn't grant anything. It shows the plan in the popup, reports which declared domains are blocked, and lets the user approve them there with one click, which adds them to the allowlist. | P1 |

### 6.4 Extension UI

| ID | Requirement | Priority |
|---|---|---|
| FR-U1 | The popup shows connection status (state, port, last error, server version, owning session label). | P0 |
| FR-U2 | The popup can set the port (default 18765) and paste or generate the token. Settings persist in `chrome.storage.local`. | P0 |
| FR-U3 | The popup has the allowlist mode toggle, domain add/remove, and the "Allow any tab" toggle. | P1 |
| FR-U4 | The popup shows the current plan from `update_plan`, with an "Approve blocked domains" button. | P1 |
| FR-U5 | An options page shows shortcuts: list, JSON editor with validation, delete, import/export. | P1 |

## 7. Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-1 | Privacy | No outbound network calls other than the localhost WebSocket. Enforced by a CI lint rule plus code review. |
| NFR-2 | Security | Token is at least 128 bits and compared in constant time. Origin must be `chrome-extension://…` (optionally pinned to one extension id). Only one extension connection at a time. Loopback bind by default. |
| NFR-3 | Latency | Bridge round-trip overhead under 20 ms p50. Screenshot under 500 ms p50 on a Retina MacBook. Takeover under 1.5 s end to end. |
| NFR-4 | Output size | Text output stays within Claude Code's MCP output budget (default ~25k tokens). Larger results are truncated with an explicit marker and a hint for continuing. |
| NFR-5 | Resilience | Recovers without user action from: service-worker termination, container restart, MCP server restart, session switch, debugger detach, and tab close. |
| NFR-6 | Logging | The server never writes non-protocol bytes to stdout. Logs go to stderr, with level set by `LOCAL_BROWSER_MCP_LOG`. |
| NFR-7 | Compatibility | Chrome ≥ 120 (MV3, 30 s `chrome.alarms`, WebSocket activity extends service-worker lifetime). Node ≥ 20 in the container (image ships 22). |
| NFR-8 | Quality | TypeScript strict. Zod validation on both ends of the bridge. Unit tests plus a Playwright end-to-end suite running in the container with Chromium. |

## 8. Constraints

- Clean-room: no proprietary Anthropic extension code, names, IDs, or endpoints. The project name is `local-browser-mcp`, and the tab group is titled `"MCP Agent"`.
- MCP only. There are no slash commands.
- Topology: the server is in the Linux container and Chrome is on macOS. They connect only through VS Code's port forward.
- The monorepo uses npm workspaces with `packages/shared`, `packages/mcp-server`, and `packages/extension`.

## 9. Spec deviations

The product owner resolved these on 2026-11-20. See [DECISIONS.md](DECISIONS.md) for alternatives and reasons.

| Original spec | Resolution | Decision |
|---|---|---|
| Default port `9229` | `18765` | D-001 |
| Bind `0.0.0.0` | `127.0.0.1` by default | D-002 |
| Token via subprotocol or header | Extension uses the subprotocol. Server accepts both. | D-003 |
| `upload_image` via `DOM.setFileInputFiles` | In-page `DataTransfer` from bytes | D-004 |
| Shortcuts: list and execute only | Added `shortcuts_save` (18 tools) | D-005 |
| (unspecified) tab scope | MCP group only by default | D-006 |
| CDP only for `key` | CDP for all input | D-007 |
| (unspecified) multi-session | Take over on use | D-008 |
| (unspecified) allowlist semantics | Enforced. `update_plan` reports. | D-009 |
| npm workspaces | Kept after review | D-010 |

## 10. Known platform realities

1. `chrome.debugger` shows a "started debugging this browser" infobar. This is unavoidable and is documented in setup.
2. Retina screenshots are 2× CSS pixels, so screenshots are scaled so that image coordinates are the same as click coordinates.
3. Strict security policies (CSP) block `eval` in the page's main world, so `javascript_tool` uses CDP `Runtime.evaluate`, which isn't subject to page CSP.
4. macOS editing shortcuts (`cmd+a`, `cmd+c`, …) need CDP `commands` alongside key events.
5. Restricted pages (`chrome://`, the Chrome Web Store, other extensions) can't be scripted or debugged. Tools return `RESTRICTED_URL`.
6. `captureVisibleTab` captures only the active tab of a window, and is limited to about 2 calls per second.

## 11. Success metrics

- All 18 tools pass the end-to-end suite against the fixture site.
- Fresh-clone setup takes under 10 minutes by following the README.
- Zero unrecovered disconnects in a 60-minute soak (idle and active, with forced service-worker termination every 5 minutes and session switches every 10 minutes).
- Zero outbound non-localhost connections (checked with Chrome's net-export during the soak).
