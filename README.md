# local-chrome-mcp

`local-chrome-mcp` lets Claude Code drive your own Google Chrome. Claude Code runs in a VS Code Dev Container. Chrome runs on the macOS host. The project has two parts:

- **extension**: a Chrome Manifest V3 extension with the name "Agent Bridge", on the host.
- **server**: a local MCP server in the container. Claude Code starts it over `stdio`.

The two parts talk over a WebSocket on `127.0.0.1:18765`. VS Code forwards that port from the container to the host. No traffic leaves the machine.

```
macOS host                          Dev Container
Chrome + extension  ── ws://127.0.0.1:18765 ──►  server  ◄── stdio ──  Claude Code
                       (VS Code port forward)
```

## Status

All 17 tools have handlers and work. The full schemas are in [docs/tsd/TSD-02-tool-catalog.md](docs/tsd/TSD-02-tool-catalog.md).

| Group | Tools |
|---|---|
| Tabs | `tabs_context_mcp`, `tabs_create_mcp`, `tabs_close_mcp` |
| Page content | `read_page`, `find`, `get_page_text` |
| Actions | `computer`, `form_input`, `upload_image`, `navigate`, `resize_window`, `javascript_tool` |
| Console and network | `read_console_messages`, `read_network_requests` |
| Recording | `gif_creator` |
| Plan | `update_plan` |
| Batch | `browser_batch` (runs 1-20 calls of the other tools in one call) |

These functions also work:

- The bridge, with mutual HMAC authentication.
- Session takeover between Claude Code sessions.
- The domain allowlist, with an approval prompt in the tab for a blocked host, and the Approve buttons in the popup for the domains of `update_plan`.
- GIF recording of the agent's actions.

Development is in milestone M9 (release readiness). All M9 checks pass. See [docs/PLAN.md](docs/PLAN.md) and [docs/BACKLOG.md](docs/BACKLOG.md).

## Requirements

- macOS with Google Chrome 120 or later.
- VS Code with the Dev Containers extension, and Docker.
- A Claude account for Claude Code. The Dev Container installs the Claude Code VS Code extension and the CLI.

The container image includes Node 22 and Playwright Chromium for the E2E tests.

## Setup

Do these steps in this sequence.

### 1. Open the Dev Container

Warning: in the container, Claude Code starts in the `bypassPermissions` mode. It runs tools without a prompt.

1. Optional: set `CLAUDE_CODE_OAUTH_TOKEN` in the host environment before you start VS Code. Claude Code in the container then logs in with it. If you do not set it, run `/login` in Claude Code one time. The login stays on a Docker volume after a rebuild.
2. Clone the repository on the Mac and open the folder in VS Code.
3. Run the command **Dev Containers: Reopen in Container**.
4. Wait until the container setup is complete.

`.devcontainer/post-create.sh` sets the `bypassPermissions` mode in the Claude Code user settings on the volume and runs `npm ci`. `node_modules` is on a Docker volume, not in the checkout (D-073).

### 2. Build

In a terminal in the container:

```sh
npm run build
```

The build writes:

- `packages/mcp-server/dist/`: the server.
- `packages/extension/dist/`: the unpacked extension.

### 3. Get the token

Run `npm run build` before this command, because the command runs the built server code.

```sh
npm run token
```

The command prints a 43-character token. On the first run it creates `.local-chrome-mcp/token` with mode 0600. The folder is gitignored. The server reads the same file, so `.mcp.json` holds no secret.

### 4. Load the extension in Chrome

1. Open `chrome://extensions` on the Mac.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select `packages/extension/dist` in your checkout on the Mac. The Dev Container bind-mounts the checkout, so the build output is visible on the host.

After each extension rebuild, click the reload icon on the extension card.

### 5. Connect

1. Click the extension icon to open the popup. If Chrome hides the icon, open it from the extensions menu in the toolbar.
2. Paste the token into **Token** with the keyboard. The popup has no paste button (D-038).
3. Keep **Port** at `18765`. If VS Code forwards to a different host port, use that port (see [Troubleshooting](#troubleshooting)).
4. Click **Save and reconnect**.

### 6. Start Claude Code

Start Claude Code in the container, in the VS Code panel or with `claude` in a terminal. Claude Code then starts the server. [.mcp.json](.mcp.json) registers it as `local-chrome`. `.claude/settings.json` sets `enableAllProjectMcpServers`, so Claude Code does not ask for approval.

At start, the server sends instructions to Claude Code (D-162). They give the rules that apply to more than one tool, for example "Call tabs_context_mcp first". The text is `SERVER_INSTRUCTIONS` in [packages/shared/src/tools.ts](packages/shared/src/tools.ts). To see what Claude received, start a new session and ask Claude which instructions the `local-chrome` server gave.

If Claude Code ran before step 2, for example for `/login` in step 1, the server did not start, because its file did not exist. Run `/mcp` in Claude Code, select `local-chrome`, and click **Reconnect**.

### 7. Verify

1. Make sure that the extension badge shows `ON`. The popup shows "Connected" and the session label of the server.
2. In a terminal in the container, run `claude mcp list`. Make sure that `local-chrome` shows as connected.
3. Ask Claude to call `tabs_context_mcp` with `createIfEmpty: true`.
4. Make sure that a new Chrome window opens with an orange tab group named "MCP Agent". Your current window does not change, and the new window does not get the focus.

## Use

### Agent window and MCP group

The agent works only in the tabs of the MCP group, in its own agent window (D-024). It cannot read or change your other tabs. A tab that an MCP tab opens, for example with `window.open`, is also an MCP tab.

If you close the agent window, the MCP group closes too. The next `tabs_context_mcp` with `createIfEmpty: true`, or the next `tabs_create_mcp`, opens a new agent window.

### Allowlist

A new install uses the mode **Allowlist** with the patterns `localhost` and `127.0.0.1` (D-031). The `localhost` pattern also matches `*.localhost`. In MCP tabs, Chrome blocks page loads of other hosts at the network layer. A blocked tab shows the approval prompt, and the tool call waits for your answer (D-148).

| Pattern | Matches |
|---|---|
| `example.com` | `example.com` and all subdomains, all schemes, all ports |
| `*.example.com` | Subdomains only |
| `localhost:3000` | That host and port only |
| `127.0.0.1` | That IP address, all ports |

The popup rejects a public suffix such as `com` or `github.io`, and a single-label host other than `localhost`. Iframes and subresources are not blocked (D-032).

The approval prompt shows the host, the full blocked URL, and the pattern that **Allow Always** adds. Click one of the buttons in the tab:

| Button | Result |
|---|---|
| **Allow Once** | The tab loads the blocked URL, and the call continues. The host is permitted in all MCP tabs until the server process stops or a takeover occurs (D-149). The allowlist does not change. |
| **Allow Always** | The extension adds the host to the allowlist. The tab loads the blocked URL, and the call continues (D-150). |
| **Deny** | The call fails with `DOMAIN_NOT_ALLOWED`. The tab shows "Denied". Later calls to the host fail at once, until the server process stops (D-153). |

The wait has no time limit (D-151). Claude Code can cancel the call. Then the prompt stays open, and your answer applies to the next call. One answer applies to all the calls that wait for the host. The agent cannot click the buttons: gated tool calls do not act on the prompt page.

While an approval prompt is open, the extension badge shows `WAIT` in amber. The badge tooltip names the host. When a prompt opens, the extension brings its Chrome window to the front (D-154). It also makes the prompt tab the active tab (D-155). To stop this, clear the checkbox **Bring Chrome to the front for an approval** under **Permissions** in the popup. The badge shows `WAIT` with the checkbox on or off.

While a call waits, the server sends an MCP progress message each 60 s. Each message resets the Claude Code idle limit of 30 minutes, so the limit does not stop the call (D-152). The 60 s interval is an estimate. Claude Code does not show the message text.

To add a domain before a task:

1. Open the popup.
2. Under **Permissions**, type the pattern in **Add a domain**.
3. Click **Add**. The change applies immediately.

To approve the domains of a plan:

1. Ask Claude to call `update_plan` with the domains of the task. The tool output lists the blocked domains.
2. Open the popup. The **Plan** section shows the steps and the **Blocked domains**.
3. Click **Approve** next to each domain that you permit.

`update_plan` grants nothing. Only you can add a domain, in the popup or in the approval prompt. A domain that fails validation shows under **Rejected domains**, with no Approve button.

If you select **All sites**, the extension does not block hosts. Do this only if you accept the risk in [Security and privacy](#security-and-privacy).

### Debugging infobar

Most tools attach the Chrome debugger to the MCP tab. At the first attach, Chrome shows an infobar that says the extension "started debugging this browser". This is normal. The infobar makes the viewport approximately 55 CSS px shorter. The project does not hide it (D-007).

If you click **Cancel** in the infobar, the debugger detaches from the tab. The next tool call on that tab that needs the debugger fails with `DEBUGGER_DETACHED` one time, so that Claude asks you before it continues. Examples are a `computer` click, `type`, or `key`, and `javascript_tool`. Screenshots, `navigate`, `read_page`, `find`, `get_page_text`, and `form_input` do not attach the debugger after a Cancel, so they still work (D-094, D-095). The next call that needs the debugger after the failed call attaches again, and the infobar comes back. If you open DevTools on an MCP tab, the result is the same.

The extension detaches from all tabs after 60 s with no bridge connection. The infobar then closes.

### File uploads from the Mac

`upload_image` can put a file from the Mac into a file input. Give it `ref` and `path`, where `path` is an absolute path on the macOS host. Chrome refuses host paths until you give the extension file access:

1. Open `chrome://extensions`.
2. Click **Details** on the "Agent Bridge" card.
3. Turn on **Allow access to file URLs**.

Without this setting, the tool fails with `FILE_ACCESS_REQUIRED`. The other sources of `upload_image`, `imageId` and `base64`, do not need file access.

### GIF recordings

`gif_creator` records a frame after each `computer` action on one tab. The action `export` writes the GIF file to `.local-chrome-mcp/recordings/` in the checkout, with the name `recording-<time>.gif` or the `filename` that Claude gives. The folder is gitignored. An export replaces a file with the same name.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Badge `OFF`, popup says "Not connected: paste the token" | The popup has no token. | Do setup steps 3 and 5. |
| Badge `OFF`, popup says "Cannot connect: check the port, the token, and the VS Code port forward" | No VS Code window is attached to the container, so the port forward is down. | Open the Dev Container in VS Code. The extension tries again at intervals of up to approximately 30 s. |
| Badge `OFF` and the Dev Container is open | Port 18765 was busy on the Mac, so VS Code forwards the container port to a different host port. | Open the **Ports** panel in VS Code. Find the row "local-chrome-mcp bridge". Enter the port of its forwarded address in the popup **Port**, and click **Save and reconnect**. |
| Badge `OFF`, and the server log shows `rejected connection: wrong auth mac (HTTP 401)` | The token in the popup differs from `.local-chrome-mcp/token`. | Run `npm run token` again, paste the result, and click **Save and reconnect**. |
| Tool fails with `NOT_CONNECTED` | The extension did not connect within 5 s. | Check the badge and the port. Open Chrome if it is closed. |
| Tool fails with `PORT_IN_USE` | A process in the container that is not a local-chrome-mcp server holds port 18765. The server tries for a maximum of approximately 8 s. | Stop that process. Or change the port (see [Configuration](#configuration)). |
| Tool fails with `TOKEN_MISMATCH` | The server of a different checkout holds the port and uses a different token file. | Stop the other server, or use one token file. |
| Badge `OFF` after another Claude Code session, the benchmark, or the soak used the browser | That session or script took over the bridge and then ended. The server of this session does not listen again until its next tool call (D-008). A restarted server binds the free port at start (D-018). | Ask Claude for a browser tool call, or run `/mcp`, select `local-chrome`, and click **Reconnect**. |
| Tool fails with `BRIDGE_TAKEN_OVER` | A second Claude Code session took over the bridge during the call (D-008). | No action is necessary. The next tool call of this session takes the bridge back. |
| Tool fails with `PROTOCOL_MISMATCH` | The extension and the server come from different builds. | Run `npm run build` and reload the extension. |
| Tool fails with `CONFIG_INVALID_TOKEN` | The token file is missing, unreadable, or malformed, or `LOCAL_CHROME_MCP_TOKEN` is not valid. | Run `npm run token` and read its message. |
| Tool call does not return, the badge shows `WAIT`, and an MCP tab shows the approval prompt | The allowlist blocks the host, and the call waits for your answer. | Click **Allow Once**, **Allow Always**, or **Deny** in the tab (see [Allowlist](#allowlist)). |
| Tool fails with `DOMAIN_NOT_ALLOWED` | You selected **Deny** for the host in the approval prompt. | Add the domain in the popup (see [Allowlist](#allowlist)). An allowlist match comes before a Deny. |
| Tool fails with `TAB_NOT_FOUND` or `TAB_NOT_IN_GROUP` | You closed the agent window or the tab, or the tab is not in the MCP group. | Ask Claude to call `tabs_context_mcp` with `createIfEmpty: true`. It opens a new agent window. |
| Infobar "started debugging this browser" | The extension attached the debugger. | No action is necessary (see [Debugging infobar](#debugging-infobar)). |
| Tool fails with `DEBUGGER_DETACHED` | You clicked **Cancel** in the infobar, or opened DevTools on the tab. Or the session ended while an action ran: then the action can have run. | Tell Claude to continue. The next call that needs the debugger attaches again. |
| Tool fails with `DEBUGGER_BLOCKED` | Another extension has a frame in the page, for example the inline menu of a password manager. Chrome does not let an extension debug that page (D-094). | Turn off the inline menu of that extension for the site, or turn off that extension. `read_page`, `find`, `get_page_text`, `form_input`, and `computer` `screenshot` still work. |
| `computer` `type` output has the line `warning: focus is on ... not on an editable element` | No editable element has the focus. The text went to the focused element, for example the frame of another extension (D-130). | Ask Claude to click the field first and to check the field value. |
| Tool fails with `FILE_ACCESS_REQUIRED` | `upload_image` with `path`, and the extension has no file access. | Turn on **Allow access to file URLs** (see [File uploads from the Mac](#file-uploads-from-the-mac)). |
| Tool fails with `WINDOW_MINIMIZED` | The agent window is minimized, so the screenshot fails. | Restore the agent window. |
| Screenshots are slow | The agent window is on another macOS Space, so captures use the debugger fallback (D-093). | Keep the agent window visible on the current Space. |

The server logs to stderr. Set `LOCAL_CHROME_MCP_LOG=debug` for more detail.

## Configuration

The server reads optional environment variables. To set one, add an `env` object to the `local-chrome` entry in `.mcp.json`, or set it in the environment of Claude Code.

Warning: if you change `LOCAL_CHROME_MCP_PORT`, also change `forwardPorts` and `portsAttributes` in [.devcontainer/devcontainer.json](.devcontainer/devcontainer.json), and the port in the popup. Else the extension cannot connect.

| Variable | Default | Purpose |
|---|---|---|
| `LOCAL_CHROME_MCP_TOKEN` | (unset) | Token override. Must be 43 base64url characters. |
| `LOCAL_CHROME_MCP_DATA_DIR` | `<repository>/.local-chrome-mcp` | Folder for the token file and for the GIF files in `recordings/`. |
| `LOCAL_CHROME_MCP_PORT` | `18765` | Bridge port, 1-65535. |
| `LOCAL_CHROME_MCP_HOST` | `127.0.0.1` | Bind address. The server logs a warning for an address that is not loopback. |
| `LOCAL_CHROME_MCP_EXTENSION_ID` | (unset) | If set, the server accepts only the Origin `chrome-extension://<id>`. |
| `LOCAL_CHROME_MCP_IMAGE_TIER` | `standard` | Screenshot size limit: `standard` (long edge 1568 screenshot px) or `high` (2576 screenshot px) (D-025). |
| `LOCAL_CHROME_MCP_SESSION_LABEL` | `<client> <folder>#<pid>` | Owner name that the popup shows. Maximum 100 bytes. |
| `LOCAL_CHROME_MCP_CONNECT_GRACE_MS` | `5000` | How long a tool waits for the extension, 0-600000 ms. |
| `LOCAL_CHROME_MCP_LOG` | `info` | `error`, `warn`, `info`, or `debug`. |

For a value that is not valid, the server logs a warning and uses the default. The popup holds the extension settings: port, token, and allowlist mode and patterns. The full list is in [docs/SDD.md](docs/SDD.md) section 8.

## Security and privacy

- The server binds to loopback only.
- The extension and the server prove to each other that they know the token with an HMAC. The raw token never crosses the bridge (D-040).
- The server accepts only `chrome-extension://` origins, so a web page cannot connect.
- Content scripts cannot read the token in the extension storage (D-058).
- The agent acts only in MCP tabs.
- The code makes no network calls except the bridge. A lint rule rejects `fetch`, `XMLHttpRequest`, `EventSource`, and URL literals that are not localhost.

Warning: any process in the container that runs as your user can read the token file.

Warning: page text can try to steer the agent (prompt injection). The agent can act on allowed sites with your sign-ins. `javascript_tool` and the subresource requests of a page can send data to any host. Do not allow sites where that is not acceptable.

To check the privacy claims, run these commands in the container. The procedure is in [docs/PLAN.md section 5.2](docs/PLAN.md#52-privacy-check-b-094).

| Command | Check |
|---|---|
| `npm run privacy:bundles` | Checks the URL literals in the built bundles. Run `npm run build` first. |
| `npm run privacy:sockets` | Checks that each running server has only loopback sockets. |
| `npm run privacy:netlog -- <file> --extension-id <id>` | Checks that a Chrome net-log has no request of the extension to a host that is not loopback. |

The threat model is in [docs/SDD.md](docs/SDD.md) section 6.

## Development

| Command | Action |
|---|---|
| `npm run build` | Build all packages and typecheck. |
| `npm run typecheck` | Run `tsc -b`. |
| `npm run lint` | Run ESLint and Prettier check. |
| `npm test` | Run unit and integration tests (Vitest). |
| `npm run test:e2e` | Run E2E tests (Playwright with Chromium, headless, in the container). |
| `npm run bench` | Measure the NFR-3 latencies with Playwright Chromium and print a table. Run `npm run build` first. |
| `npm run soak` | Run the 60-minute soak test with Playwright Chromium. Run `npm run build` first. |
| `npm run privacy:bundles` | Scan the built bundles for URLs. |
| `npm run privacy:sockets` | Check the sockets of the running servers. |
| `npm run privacy:netlog -- <file> --extension-id <id>` | Check a Chrome net-log. |
| `npm run dev:extension` | Rebuild the extension on change. |
| `npm run token` | Print the token, and create the file if needed. |

The soak options and the procedure are in [docs/PLAN.md section 5.1](docs/PLAN.md#51-soak-test-b-092). The privacy procedure is in [docs/PLAN.md section 5.2](docs/PLAN.md#52-privacy-check-b-094).

### Runs with your Chrome

Warning: `npm run bench -- --real` and `npm run soak -- --real` take over the browser from the Claude Code session. Do not use browser tools in Claude Code during the run. The session gets the browser back on its next browser tool call.

`npm run bench -- --real` measures with your Chrome on port 18765. It starts 2 servers of its own. The benchmark uses the active tab in the MCP group, and opens the agent window if necessary. Show a page in that tab that the allowlist permits, for example `about:blank`. Keep the agent window visible: on another Space, captures use the slower debugger fallback (D-093).

`npm run soak -- --real` runs the 60-minute soak with your Chrome. Do the procedure in [docs/PLAN.md section 5.1](docs/PLAN.md#51-soak-test-b-092). It tells you when to stop the service worker.

### Repository layout

| Path | Content |
|---|---|
| `packages/shared` | Bridge protocol, tool schemas, error codes. |
| `packages/mcp-server` | MCP server and bridge. |
| `packages/extension` | Chrome extension. |
| `e2e/` | Playwright tests, fixtures, and the bench, soak, and privacy scripts. |
| `docs/` | Requirements, design, decisions, plan. |
| `.devcontainer/` | Dev Container image and setup script. |
| `.local-chrome-mcp/` | Gitignored: token, `recordings/`, soak logs. |

Read [CLAUDE.md](CLAUDE.md) before you change the code. It holds the project rules for Claude Code and for people. The design documents are:

- [docs/PRD.md](docs/PRD.md): what the product must do.
- [docs/SDD.md](docs/SDD.md): the system design.
- [docs/tsd/](docs/tsd/): technical specifications per subsystem.
- [docs/DECISIONS.md](docs/DECISIONS.md): the decision log.
- [docs/PLAN.md](docs/PLAN.md): the development plan and the manual checks.
- [docs/BACKLOG.md](docs/BACKLOG.md): tasks.
