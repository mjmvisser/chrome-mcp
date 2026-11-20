# Decision log

Rules:

- Add an entry for each design decision. Do not delete entries. Mark an old entry as superseded and link the new one.
- Status values: **Accepted** (approved by the product owner), **Proposed** (made by Claude within the spec's latitude, waiting for review), **Open** (not decided; do not decide alone), **Superseded**.

| ID | Date | Title | Status |
|---|---|---|---|
| D-001 | 2026-11-20 | Default bridge port 18765 | Accepted |
| D-002 | 2026-11-20 | Bind to 127.0.0.1 by default | Accepted |
| D-003 | 2026-11-20 | Token in WebSocket subprotocol | Accepted |
| D-004 | 2026-11-20 | upload_image uses in-page DataTransfer | Accepted |
| D-005 | 2026-11-20 | Add shortcuts_save tool | Accepted |
| D-006 | 2026-11-20 | Tools act only on the MCP group | Accepted |
| D-007 | 2026-11-20 | CDP for all mouse and keyboard input | Accepted |
| D-008 | 2026-11-20 | Multi-session: take over on use | Accepted |
| D-009 | 2026-11-20 | Allowlist is enforced; update_plan only reports | Accepted |
| D-010 | 2026-11-20 | npm workspaces | Accepted |
| D-011 | 2026-11-20 | Repository-only project knowledge | Accepted |
| D-012 | 2026-11-20 | javascript_tool uses CDP Runtime.evaluate | Proposed |
| D-013 | 2026-11-20 | Screenshots scaled to CSS pixels | Proposed |
| D-014 | 2026-11-20 | GIF frames stored and encoded in the server | Proposed |
| D-015 | 2026-11-20 | Shortcuts run in the server | Proposed |
| D-016 | 2026-11-20 | Content script injected on demand | Proposed |
| D-017 | 2026-11-20 | Third-party libraries for accessible names and readable text | Proposed |
| D-018 | 2026-11-20 | Bind at startup if the port is free | Proposed |
| D-019 | 2026-11-20 | Default allowlist mode is `all` | Proposed |
| D-020 | 2026-11-20 | Screenshot activates the target tab | Proposed |

---

## D-001: Default bridge port 18765

- **Decision:** The bridge listens on port 18765 by default. `LOCAL_BROWSER_MCP_PORT` and the popup port setting change it.
- **Alternatives:** 9229 (original spec value); 9339.
- **Reason:** 9229 is the Node.js `--inspect` default port. VS Code's JavaScript debugger auto-attaches to it. The spec author chose 9229 arbitrarily.

## D-002: Bind to 127.0.0.1 by default

- **Decision:** The server binds to `127.0.0.1` inside the container. `LOCAL_BROWSER_MCP_HOST=0.0.0.0` is available.
- **Alternatives:** `0.0.0.0` (original spec value).
- **Reason:** VS Code port forwarding connects from the VS Code server inside the container, so a loopback bind works. Loopback keeps other containers on the Docker network out. With `0.0.0.0`, the token is the only protection.

## D-003: Token in WebSocket subprotocol

- **Decision:** The extension sends the token as the subprotocol `lbm-token.<token>`, next to `local-browser-mcp.v1`. The server also accepts `Authorization: Bearer <token>` for non-browser clients (tests, takeover control connections from Node).
- **Alternatives:** Header only; first-message auth.
- **Reason:** The browser `WebSocket` API cannot set request headers. Rejecting during the HTTP upgrade (401) is safer than first-message auth, because unauthenticated peers never get an open socket.

## D-004: upload_image uses in-page DataTransfer

- **Decision:** The content script builds a `File` from the bytes, puts it in a `DataTransfer`, sets `input.files`, and dispatches `input` and `change`. For drop targets, it dispatches `dragenter`, `dragover`, and `drop` with the same `DataTransfer`. CDP `DOM.setFileInputFiles` is used only when the caller gives a path on the macOS host.
- **Alternatives:** Write the bytes to `~/Downloads` with `chrome.downloads`, then call `DOM.setFileInputFiles`.
- **Reason:** `DOM.setFileInputFiles` accepts host paths only. The image bytes live in the container. The download method leaves files on disk and needs the `downloads` permission.

## D-005: Add shortcuts_save tool

- **Decision:** Add `shortcuts_save` (create, update, delete). The tool count is 18. The options page also has a JSON editor with import and export.
- **Alternatives:** Options page only (17 tools).
- **Reason:** The spec had no way to create shortcuts. The agent needs to save a workflow that it just did.

## D-006: Tools act only on the MCP group

- **Decision:** Tools reject a `tabId` outside the "MCP Agent" tab group with `TAB_NOT_IN_GROUP`. The popup toggle "Allow any tab" (default off) removes the limit.
- **Alternatives:** Any tab.
- **Reason:** It protects the user's other tabs (email, banking) from mistakes by the agent.

## D-007: CDP for all mouse and keyboard input

- **Decision:** Clicks, hover, drag, scroll, `type`, and `key` use `chrome.debugger` `Input.*` commands.
- **Alternatives:** Synthetic DOM events from the content script, with CDP for keys only.
- **Reason:** CDP events have `isTrusted=true`, real hover, and real focus. Many sites ignore synthetic events. Trade-off: Chrome shows the "started debugging this browser" infobar after the first input on a tab.

## D-008: Multi-session: take over on use

- **Decision:** Several Claude Code sessions can exist. They use the browser one at a time. When a server needs the bridge and another server holds the port, it sends a token-authenticated `bridge.release` request on the port. The holder closes the extension socket with code 4001 and releases the port. The new server binds the port. The session that most recently called a browser tool owns the browser.
- **Alternatives:** Clear error until the first session exits; hub and relay with leader election.
- **Reason:** The user switches between sessions (CLI and VS Code panel). An idle session must not block the active one. Simultaneous use is not a requirement, so a hub is more code than the need justifies. Relay mode stays in the backlog.

## D-009: Allowlist is enforced; update_plan only reports

- **Decision:** In `allowlist` mode, the extension rejects tools on tabs with a non-allowed URL, and navigation to a non-allowed URL, with `DOMAIN_NOT_ALLOWED`. `update_plan` grants nothing. It shows the plan in the popup and lists blocked domains. The user approves them in the popup.
- **Alternatives:** The plan grants domains after an approval prompt, and tool calls wait; advisory only.
- **Reason:** The user stays the only source of permission. No tool call blocks while it waits for a human.

## D-010: npm workspaces

- **Decision:** Use npm workspaces. Add the ESLint rule `import/no-extraneous-dependencies` to catch undeclared dependencies.
- **Alternatives:** pnpm.
- **Reason:** pnpm saves disk and time with hard links from its store. The workspace is a bind mount from macOS and the store is in the container filesystem. Hard links cannot cross file systems, so pnpm copies files and loses that advantage. npm ships with Node. The spec names npm.

## D-011: Repository-only project knowledge

- **Decision:** All rules and facts live in `CLAUDE.md`, `.claude/rules/`, and `docs/`. Claude does not use the global memory directory for this project.
- **Alternatives:** Global Claude memory.
- **Reason:** The project must be self-contained for any person or session that clones it.

## D-012: javascript_tool uses CDP Runtime.evaluate

- **Decision:** `javascript_tool` calls `Runtime.evaluate` with `awaitPromise: true`, `returnByValue: true`, `userGesture: true`, and `replMode: true`.
- **Alternatives:** `chrome.scripting.executeScript` with `world: "MAIN"` and `eval`.
- **Reason:** Pages with a strict CSP (for example github.com) block `eval` in the main world. `Runtime.evaluate` is not subject to page CSP. `replMode` allows top-level `await` and `const` re-declaration. The debugger is already attached for input (D-007).

## D-013: Screenshots scaled to CSS pixels

- **Decision:** The extension scales each screenshot so one image pixel equals one CSS pixel. If the viewport's long edge exceeds 1568 CSS px, it scales down more, with scale = long edge / 1568. The scale depends only on the current viewport, so no state is stored. Coordinates from the agent are in screenshot pixels. The extension converts them to CSS pixels before input.
- **Alternatives:** Return device-pixel images and make the agent divide by `devicePixelRatio`.
- **Reason:** On Retina displays `captureVisibleTab` returns 2x images. CDP input uses CSS pixels. A mismatch makes every click land at the wrong place. 1568 px is the long-edge size above which Claude's vision input downsamples images.

## D-014: GIF frames stored and encoded in the server

- **Decision:** The server stores recording frames (JPEG) in memory. On export, it decodes them with `jpeg-js`, encodes with `gifenc`, and writes the file to `LOCAL_BROWSER_MCP_OUTPUT_DIR`.
- **Alternatives:** Store frames and encode in the service worker.
- **Reason:** The service worker can stop at any time and lose frames. Frames already reach the server as screenshots. The output file is needed in the container, and the default output directory is in the bind-mounted workspace, so the user can also open it on macOS.

## D-015: Shortcuts run in the server

- **Decision:** Shortcut definitions are stored in `chrome.storage.local` (per spec). `shortcuts_execute` fetches the definition and runs each step through the server's own tool dispatcher.
- **Alternatives:** Run steps in the extension.
- **Reason:** Some steps are server-side (`wait`, `gif_creator`, screenshot storage). One dispatcher means one code path for validation, permissions, and recording.

## D-016: Content script injected on demand

- **Decision:** No `content_scripts` entry in the manifest. The extension injects `content.js` with `chrome.scripting.executeScript` before the first DOM tool call on a document. A global guard makes repeat injection a no-op.
- **Alternatives:** Declared content script on `<all_urls>`.
- **Reason:** It costs nothing on pages the agent never touches. It also works on tabs that were open before the extension loaded.

## D-017: Third-party libraries for accessible names and readable text

- **Decision:** Use `dom-accessibility-api` (MIT) for role and accessible name. Use `@mozilla/readability` (Apache-2.0) for `get_page_text`, with a fallback to `main`/`article` text.
- **Alternatives:** Write both from scratch.
- **Reason:** Accessible name computation and article extraction have many edge cases. Both libraries are open source, have no network code, and do not conflict with the clean-room rule, which covers proprietary Anthropic code only.

## D-018: Bind at startup if the port is free

- **Decision:** At startup, the server tries to bind the port. If the port is busy, it does not take over. It takes over only on its first browser tool call (D-008).
- **Alternatives:** Bind only on the first tool call.
- **Reason:** The badge shows `ON` as soon as one session is running. Starting a new session does not take the browser away from a session that is in use.

## D-019: Default allowlist mode is `all`

- **Decision:** A fresh install uses mode `all`. The MCP group limit (D-006) still applies.
- **Alternatives:** Default to `allowlist` with an empty list (secure by default, but every first task fails until the user adds domains).
- **Reason:** First-run usability. The tab-group limit already keeps the agent away from the user's other tabs. Review this before any public release.

## D-020: Screenshot activates the target tab

- **Decision:** Before `captureVisibleTab`, the extension makes the target tab the active tab in its window. It does not focus the window.
- **Alternatives:** CDP `Page.captureScreenshot` on background tabs; a dedicated agent window.
- **Reason:** `captureVisibleTab` captures only the active tab. Chrome does not render hidden tabs reliably, so CDP captures of background tabs can be blank or out of date. A dedicated agent window is in the backlog (B-904).
