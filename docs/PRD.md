# PRD: local-chrome-mcp

Related: [SPEC](SPEC.md) · [SDD](SDD.md) · [TSDs](tsd/) · [DECISIONS](DECISIONS.md) · [BACKLOG](BACKLOG.md) · [PLAN](PLAN.md)

## 1. Summary

`local-chrome-mcp` lets Claude Code inspect, automate, and debug the user's real Google Chrome. Claude Code runs inside a VS Code Dev Container, and Chrome runs on the macOS host. The project has two parts: a Chrome Manifest V3 extension named "Agent Bridge" on the host, and a Model Context Protocol (MCP) server inside the container. They connect over a WebSocket on localhost that VS Code forwards from the container. All functionality is exposed as standard MCP tools over `stdio`. No traffic leaves the machine.

## 2. Problem

Claude Code in a Dev Container cannot see or drive a browser:

- A headless browser inside the container cannot use the user's sessions, cookies, extensions, or the real rendering the user sees.
- Existing browser-agent integrations depend on proprietary extensions, cloud relays, or slash-command workflows. A user who needs offline work, privacy, or code they can audit cannot use them.

## 3. Goals

| ID | Goal |
|---|---|
| G1 | Give Claude Code full browser capability through MCP tools: read, find, click, type, navigate, screenshot, JavaScript, console, network, recordings. |
| G2 | **100% local.** Screenshots, DOM, and commands travel only over host↔container localhost. No telemetry and no remote endpoints. |
| G3 | Work in the **Dev Container on macOS** topology with only VS Code's port forwarding. No host-side daemons or native messaging hosts. |
| G4 | **Clean-room** implementation. No proprietary code, branding, IDs, or endpoints. |
| G5 | **Safe by default.** Shared-secret auth, a loopback bind, a dedicated agent window and tab group, a domain allowlist enforced at the network layer, and visible connection status. |
| G6 | Resilient to MV3 service-worker termination, debugger detaches, container restarts, and switching between Claude Code sessions. |
| G7 | Simple setup: `npm install && npm run build`, load the unpacked extension, paste the token, done. |

## 4. Non-goals (v1)

- Browsers other than Chrome. Chromium-family browsers will probably work, but they are not tested.
- Publishing to the Chrome Web Store.
- Linux or Windows hosts. The design does not prevent them, but they are not tested.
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
| S6 | "Upload this screenshot to the bug tracker form." | `computer` (screenshot), `upload_image` |
| S7 | "Plan: log in, go to settings, change the theme. These are the domains you'll need." | `update_plan` |
| S8 | The user switches from the VS Code Claude panel to a CLI session. The CLI session's first browser tool call succeeds with no user action. | (any tool; bridge takeover) |

## 6. Functional requirements

### 6.1 Connectivity

| ID | Requirement | Priority |
|---|---|---|
| FR-C1 | Claude Code spawns the MCP server over `stdio` from `.mcp.json`. | P0 |
| FR-C2 | The server hosts a WebSocket bridge on `${LOCAL_CHROME_MCP_HOST:-127.0.0.1}:${LOCAL_CHROME_MCP_PORT:-18765}`. It binds at startup if the port is free, else on the first browser tool call (D-018). | P0 |
| FR-C3 | The extension connects to `ws://127.0.0.1:<port>` and reconnects with exponential backoff (with jitter, capped at 30 s). It reconnects immediately when the service worker wakes or when a takeover is announced. | P0 |
| FR-C4 | The handshake proves knowledge of the shared token in both directions with HMAC proofs. The raw token is never sent (D-040). Unauthenticated connections are rejected before the upgrade completes. The extension runs no request until the server has proved that it knows the token. The server reads the token from `LOCAL_CHROME_MCP_TOKEN`, else from a gitignored token file that it creates on first start (D-021). | P0 |
| FR-C5 | The toolbar badge shows `ON` (green) when connected and authenticated, and `OFF` (red) otherwise. | P0 |
| FR-C6 | If the extension is not connected, tool calls return a clear, actionable MCP error within the connect grace period (default 5 s). They do not hang. | P0 |
| FR-C7 | A keep-alive (WebSocket heartbeat plus `chrome.alarms`) keeps the connection healthy and recovers from service-worker termination. | P0 |
| FR-C8 | **Take over on use.** When a session's server needs the bridge and another session's server holds the port, it sends a token-authenticated release request. The holder releases the port, and the new server binds it. The extension is back within about 1 s. The session that most recently used a browser tool owns the browser. | P0 |

### 6.2 Tools

There are 17 MCP tool names: the spec's 16 items without item 15 (D-142), `tabs_close_mcp` (D-159), and `browser_batch` (D-160). Full schemas are in [TSD-02](tsd/TSD-02-tool-catalog.md).

| # | Tool | Summary | Priority |
|---|---|---|---|
| 1 | `tabs_context_mcp` | List tabs in the MCP tab group. `createIfEmpty` creates the group. | P0 |
| 2 | `tabs_create_mcp` | Create a tab in the MCP group. | P0 |
| 3 | `read_page` | Accessibility/DOM tree with stable `ref_N` ids. Options: `filter`, `depth`, `ref_id`. | P0 |
| 4 | `find` | Heuristic element search with no model. Returns refs and bounding boxes. | P0 |
| 5 | `get_page_text` | Readable main text with navigation and boilerplate removed. | P0 |
| 6 | `javascript_tool` | Evaluate JavaScript in the page's main world (await supported). | P0 |
| 7 | `computer` | Screenshot, click variants, hover, drag, type, key, scroll, scroll_to, zoom, wait, handle_dialog. | P0 |
| 8 | `form_input` | Set form control values with framework-compatible events. | P0 |
| 9 | `upload_image` | Put a screenshot or base64 file into a file input or drop target. | P1 |
| 10 | `navigate` | Go to a URL, back, forward, or reload, then wait for the page to load. | P0 |
| 11 | `resize_window` | Resize the window that contains a tab. | P1 |
| 12 | `read_console_messages` | Buffered console logs and exceptions, with filters. | P0 |
| 13 | `read_network_requests` | Buffered requests with optional bodies, with filters. | P0 |
| 14 | `gif_creator` | Record frames after `computer` actions and export a GIF. | P1 |
| 16 | `update_plan` | Declare a plan and the domains it needs. Shows the plan in the popup and reports blocked domains. | P1 |
| 17 | `tabs_close_mcp` | Close a tab in the MCP group. | P1 |
| 18 | `browser_batch` | Run 1-20 tool calls in sequence in one call. Stops after the first error or `Dialog open:` result. | P1 |

P0 = required for the MVP milestone. P1 = required for v1.0.

### 6.3 Agent sandbox and permissions

| ID | Requirement | Priority |
|---|---|---|
| FR-P1 | Tools act only on MCP tabs: tabs in the `"MCP Agent"` group, and tabs opened from them (D-030). Other tab ids get `TAB_NOT_IN_GROUP`. | P0 |
| FR-P1a | The MCP group lives in a dedicated agent window that the extension opens. Agent actions never change the user's other windows (D-024). | P0 |
| FR-P2 | Domain allowlist with modes `all` and `allowlist`. The default is `allowlist` with `localhost` and `127.0.0.1` (D-031). In `allowlist` mode, page loads of other hosts in MCP tabs are blocked at the network layer, including link clicks, redirects, and script navigation. Iframes and subresources are not blocked. Over-broad patterns (`com`, `github.io`) are rejected (D-032). A tool on a tab with a blocked URL waits for an answer in the approval prompt in Chrome. `navigate` to a blocked URL also waits (D-148). The wait has no time limit (D-151). | P1 |
| FR-P3 | `update_plan` grants nothing. It shows the plan in the popup, reports which declared domains are blocked, and lets the user approve them there with one click, which adds them to the allowlist. | P1 |
| FR-P3a | The approval prompt is the extension page `blocked.html` in the tab that needs the host. It shows the host, the full blocked URL, and the scope of the pattern for Allow Always. It has the buttons Allow Once, Allow Always, and Deny (D-148, D-150). | P1 |
| FR-P3b | Allow Once approves the host for all MCP tabs until the server process stops or a takeover occurs (D-149). Allow Always adds the host to the allowlist (D-150). After Allow Once or Allow Always, the tab loads the blocked URL and the call continues. | P1 |
| FR-P3c | Deny fails the call with `DOMAIN_NOT_ALLOWED`. Later calls to that host fail with no prompt, until the server process stops or a takeover occurs. An allowlist pattern in the popup removes the Deny (D-153). | P1 |

### 6.4 Extension UI

| ID | Requirement | Priority |
|---|---|---|
| FR-U1 | The popup shows connection status (state, port, last error, server version, owning session label). | P0 |
| FR-U2 | The popup can set the port (default 18765) and paste the token. It can also generate a token and show the command that writes it to the server's token file. Settings persist in `chrome.storage.local`. | P0 |
| FR-U3 | The popup has the allowlist mode toggle and domain add/remove. | P1 |
| FR-U4 | The popup shows the current plan from `update_plan`, with an Approve button for each blocked domain (D-127). A host that the user approves there causes no approval prompt. | P1 |
| FR-U5 | The popup has the setting "Bring Chrome to the front for an approval". The default is on. The badge shows that an approval waits, with the setting on or off (D-154). | P1 |

## 7. Non-functional requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-1 | Privacy | The extension and the server make no network connections except the localhost bridge. Pages the agent opens are user-directed traffic and are not counted. Enforced by a lint rule in `npm run lint` plus code review. |
| NFR-2 | Security | Token is 256 bits (32 random bytes, 43 base64url characters) and compared in constant time. Origin must be `chrome-extension://…` (optionally pinned to one extension id). Only one extension connection at a time. Loopback bind by default. |
| NFR-3 | Latency | Bridge round-trip overhead under 20 ms p50. Screenshot under 500 ms p50 on a Retina MacBook. Takeover under 1.5 s end to end. Measured by benchmark task B-064. |
| NFR-4 | Output size | Text output stays within Claude Code's MCP output budget (default about 25k tokens; the user can raise it with `MAX_MCP_OUTPUT_TOKENS`). Text caps are at most 80000 characters. Larger results are truncated with an explicit marker and a hint for continuing. |
| NFR-5 | Resilience | Recovers without user action from: service-worker termination, container restart, MCP server restart, session switch, debugger detach, and tab close. |
| NFR-6 | Logging | The server never writes non-protocol bytes to stdout. Logs go to stderr, with level set by `LOCAL_CHROME_MCP_LOG`. |
| NFR-7 | Compatibility | Chrome ≥ 120 (MV3, 30 s `chrome.alarms`, WebSocket activity extends service-worker lifetime). Node ≥ 22 in the container (D-029). |
| NFR-8 | Quality | TypeScript strict. Zod validation on both ends of the bridge. Unit tests plus a Playwright end-to-end suite running in the container with Chromium. |

## 8. Constraints

- Clean-room: no proprietary Anthropic extension code, names, IDs, or endpoints. The project name is `local-chrome-mcp`, the extension name is "Agent Bridge", and the tab group is titled `"MCP Agent"`.
- MCP only. There are no slash commands.
- Topology: the server is in the Linux container and Chrome is on macOS. They connect only through VS Code's port forward.
- The monorepo uses npm workspaces with `packages/shared`, `packages/mcp-server`, and `packages/extension`.

## 9. Spec deviations

The product owner resolved these. See [DECISIONS.md](DECISIONS.md) for alternatives and reasons.

| Original spec | Resolution | Decision |
|---|---|---|
| Default port `9229` | `18765` | D-001 |
| Bind `0.0.0.0` | `127.0.0.1` by default | D-002 |
| Token via subprotocol or header | HMAC proof of the token in the subprotocol, in both directions. The raw token is never sent. | D-003, D-040 |
| `upload_image` via `DOM.setFileInputFiles` | In-page `DataTransfer` from bytes | D-004 |
| Item 15: shortcuts, list and execute | Not in the product: no shortcut tools and no options page | D-142 |
| Token via `LOCAL_CHROME_MCP_TOKEN` | Env var, else a gitignored token file | D-021 |
| `@modelcontextprotocol/sdk` | SDK v2 packages with zod v4 | D-022 |
| (unspecified) dialogs | Reported to the agent, `handle_dialog` action | D-026 |
| Debugger attaches for CDP tools only | Attaches on the first gated call to a tab | D-026 |
| (unspecified) tab scope | MCP tabs only: the MCP group and tabs opened from it | D-006, D-030, D-143 |
| (unspecified) window | Dedicated agent window | D-024 |
| CDP only for `key` | CDP for all input | D-007 |
| (unspecified) multi-session | Take over on use | D-008 |
| (unspecified) allowlist semantics | Page loads enforced at the network layer; default `allowlist` with localhost. `update_plan` reports. | D-031, D-032 |
| npm workspaces | Kept (pnpm considered) | D-010 |

## 10. Known platform realities

1. `chrome.debugger` shows a "started debugging this browser" infobar while attached. Only a Chrome launch flag hides it, and the project does not use it (D-007).
2. Retina screenshots are 2× CSS pixels, and Claude shrinks images above its size limits. Screenshots are scaled to fit those limits, and the extension converts coordinates (D-025).
3. Strict security policies (CSP) block `eval` in the page's main world, so `javascript_tool` uses CDP `Runtime.evaluate`, which is not subject to page CSP.
4. macOS editing shortcuts (`cmd+a`, `cmd+c`, …) need CDP `commands` alongside key events.
5. Restricted pages (`chrome://`, the Chrome Web Store, other extensions) cannot be scripted or debugged. Tools return `RESTRICTED_URL`.
6. `captureVisibleTab` captures only the active tab of a window, and is limited to about 2 calls per second.
7. JavaScript dialogs block the page until someone answers them (D-026).

## 11. Success metrics

- Each of the 17 tools, and each `computer` action, has a passing E2E test in the tool test matrix (PLAN section 6).
- Fresh-clone setup takes under 10 minutes by following the README.
- Zero unrecovered disconnects in a 60-minute soak (idle and active, with forced service-worker termination every 5 minutes and session switches every 10 minutes).
- During the soak, the Chrome net-log shows no request started by the extension except to `127.0.0.1`, and `ss` shows that the server process uses only loopback sockets.
