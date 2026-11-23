# local-chrome-mcp

`local-chrome-mcp` lets Claude Code drive your own Google Chrome. Claude Code runs in a VS Code Dev Container. Chrome runs on the macOS host. The project has two parts:

- **extension**: a Chrome Manifest V3 extension on the host.
- **server**: a local MCP server in the container. Claude Code starts it over `stdio`.

The two parts talk over a WebSocket on `127.0.0.1:18765`. VS Code forwards that port from the container to the host. No traffic leaves the machine.

```
macOS host                          Dev Container
Chrome + extension  ── ws://127.0.0.1:18765 ──►  server  ◄── stdio ──  Claude Code
                       (VS Code port forward)
```

## Status

Development is in milestone M1. See [docs/PLAN.md](docs/PLAN.md) and [docs/BACKLOG.md](docs/BACKLOG.md).

| Area | State |
|---|---|
| Bridge with mutual HMAC authentication | Works |
| Popup: status, port, token | Works |
| `tabs_context_mcp`, `tabs_create_mcp` | Work |
| The other 16 tools | Registered. Each returns `INTERNAL: not implemented`. |
| Session takeover between Claude Code sessions | Not built (M2) |
| Domain allowlist, `navigate` | Not built (M3) |

The full tool list is in [docs/tsd/TSD-02-tool-catalog.md](docs/tsd/TSD-02-tool-catalog.md).

## Requirements

- macOS with Google Chrome 120 or later.
- VS Code with the Dev Containers extension, and Docker.
- Claude Code. The Dev Container installs the VS Code extension and the CLI.

The container image includes Node 22 and Playwright Chromium for the E2E tests.

## Setup

### 1. Open the Dev Container

Warning: in the container, Claude Code starts in the `bypassPermissions` mode. It runs tools without a prompt.

1. Optional: set `CLAUDE_CODE_OAUTH_TOKEN` in the host environment before you start VS Code. Claude Code in the container then logs in with it. If you do not set it, run `/login` once. The login stays on a Docker volume after a rebuild.
2. Open the repository in VS Code and run **Dev Containers: Reopen in Container**.

`.devcontainer/post-create.sh` sets the `bypassPermissions` mode in the Claude Code user settings on the volume and runs `npm ci`. `node_modules` is on a Docker volume, not in the checkout (D-073).

### 2. Build

In the container:

```sh
npm run build
```

The build writes:

- `packages/mcp-server/dist/`: the server.
- `packages/extension/dist/`: the unpacked extension.

### 3. Get the token

```sh
npm run token
```

The command prints a 43-character token. On the first run it creates `.local-chrome-mcp/token` with mode 0600. The folder is gitignored. The server reads the same file, so `.mcp.json` holds no secret.

### 4. Load the extension in Chrome

1. Open `chrome://extensions` on the Mac.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select `packages/extension/dist` in your local checkout. The Dev Container bind-mounts the checkout, so the build output is visible on the host.

After each extension rebuild, click the reload icon on the extension card.

### 5. Connect

1. Click the extension icon to open the popup.
2. Paste the token into **Token**. Keep the port at `18765` unless step 6 says otherwise.
3. Click **Save and reconnect**.

The server starts when Claude Code starts in the repository. [.mcp.json](.mcp.json) registers it as `local-chrome`.

### 6. Verify

- The extension badge shows `ON`.
- In the container, `claude mcp list` shows `local-chrome` as connected.
- Ask Claude to call `tabs_context_mcp` with `createIfEmpty: true`. A new Chrome window opens with an orange "MCP Agent" tab group. Your current window does not change.

The agent works only in tabs in that group. Your other tabs stay out of its reach.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Badge `OFF`, popup error says the connection failed | No VS Code window is attached to the container, so the port forward is down. | Open the Dev Container in VS Code. The extension retries every 30 s. |
| Badge `OFF` and the forward is up | VS Code mapped the container port to a different host port, because 18765 was busy on the Mac. | Open the **Ports** panel in VS Code. Find the "local-chrome-mcp bridge" row. Enter its local port in the popup and save. |
| Popup error about the token, or the server log shows 401 | The token in the popup differs from `.local-chrome-mcp/token`. | Run `npm run token` again and paste the result. |
| Tool fails with `NOT_CONNECTED` | The extension did not connect within 5 s. | Check the badge and the port. Open Chrome if it is closed. |
| Tool fails with `PROTOCOL_MISMATCH` | The extension and the server come from different builds. | Run `npm run build` and reload the extension. |
| Tool fails with `CONFIG_INVALID_TOKEN` | The token file is missing, unreadable, or malformed. | Run `npm run token` and read its message. |

The server logs to stderr. Set `LOCAL_CHROME_MCP_LOG=debug` for more detail.

## Configuration

The server reads optional environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `LOCAL_CHROME_MCP_TOKEN` | (unset) | Token override. Must be 43 base64url characters. |
| `LOCAL_CHROME_MCP_DATA_DIR` | `<repository>/.local-chrome-mcp` | Folder for the token file and for the GIF files in `recordings/`. |
| `LOCAL_CHROME_MCP_PORT` | `18765` | Bridge port. |
| `LOCAL_CHROME_MCP_HOST` | `127.0.0.1` | Bind address. |
| `LOCAL_CHROME_MCP_EXTENSION_ID` | (unset) | If set, the server accepts only the Origin `chrome-extension://<id>`. |
| `LOCAL_CHROME_MCP_SESSION_LABEL` | `<client> <folder>#<pid>` | Owner name that the popup shows. |
| `LOCAL_CHROME_MCP_CONNECT_GRACE_MS` | `5000` | How long a tool waits for the extension. |
| `LOCAL_CHROME_MCP_LOG` | `info` | `error`, `warn`, `info`, or `debug`. |

Warning: if you change the port in the server, change the forward in [.devcontainer/devcontainer.json](.devcontainer/devcontainer.json) and the port in the popup too.

The full list is in [docs/SDD.md](docs/SDD.md) section 8.

## Security

- The server binds to loopback only.
- The extension and the server prove to each other that they know the token with an HMAC. The raw token never crosses the bridge (D-040).
- The server accepts only `chrome-extension://` origins, so a web page cannot connect.
- The code makes no network calls except the bridge. A lint rule rejects `fetch`, `XMLHttpRequest`, and non-localhost URL literals.

Warning: any process in the container that runs as your user can read the token file.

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
| `npm run dev:extension` | Rebuild the extension on change. |
| `npm run token` | Print the token, and create the file if needed. |

Warning: `npm run bench -- --real` takes over the browser from the Claude Code session. The session gets the browser back on its next browser tool call.

`npm run bench -- --real` measures with your Chrome on port 18765. It starts 2 servers of its own. The benchmark uses the active tab in the MCP group, and opens the agent window if necessary. Show a page in that tab that the allowlist permits, for example `about:blank`. Keep the agent window visible: on another Space, captures use the slower debugger fallback (D-093).

Repository layout:

| Path | Content |
|---|---|
| `packages/shared` | Bridge protocol, tool schemas, error codes. |
| `packages/mcp-server` | MCP server and bridge. |
| `packages/extension` | Chrome extension. |
| `e2e/` | Playwright tests and fixtures. |
| `docs/` | Requirements, design, decisions, plan. |

Read [CLAUDE.md](CLAUDE.md) before you change the code. It holds the project rules for Claude Code and for people. The design documents are:

- [docs/PRD.md](docs/PRD.md): what the product must do.
- [docs/SDD.md](docs/SDD.md): the system design.
- [docs/tsd/](docs/tsd/): technical specifications per subsystem.
- [docs/DECISIONS.md](docs/DECISIONS.md): the decision log.
