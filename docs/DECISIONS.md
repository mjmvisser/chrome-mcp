# Decision log

Rules:

- Add an entry for each design decision. Do not delete entries. Mark an old entry as superseded and link the new one.
- Status values: **Accepted** (approved by the product owner), **Proposed** (made by Claude within the spec's latitude, waiting for review), **Open** (not decided; do not decide alone), **Superseded**.

| ID | Date | Title | Status |
|---|---|---|---|
| D-001 | 2026-11-20 | Default bridge port 18765 | Accepted |
| D-002 | 2026-11-20 | Bind to 127.0.0.1 by default | Accepted |
| D-003 | 2026-11-20 | Token in WebSocket subprotocol | Superseded by D-040 |
| D-004 | 2026-11-20 | upload_image uses in-page DataTransfer | Accepted |
| D-005 | 2026-11-20 | Add shortcuts_save tool | Superseded by D-142 |
| D-006 | 2026-11-20 | Tools act only on the MCP group | Accepted |
| D-007 | 2026-11-20 | CDP for all mouse and keyboard input | Accepted |
| D-008 | 2026-11-20 | Multi-session: take over on use | Accepted |
| D-009 | 2026-11-20 | Allowlist is enforced; update_plan only reports | Superseded by D-023 |
| D-010 | 2026-11-20 | npm workspaces | Accepted |
| D-011 | 2026-11-20 | Repository-only project knowledge | Accepted |
| D-012 | 2026-11-20 | javascript_tool uses CDP Runtime.evaluate | Accepted |
| D-013 | 2026-11-20 | Screenshots scaled to CSS pixels | Superseded by D-025 |
| D-014 | 2026-11-20 | GIF frames stored and encoded in the server | Accepted |
| D-015 | 2026-11-20 | Shortcuts run in the server | Superseded by D-142 |
| D-016 | 2026-11-20 | Content script injected on demand | Accepted |
| D-017 | 2026-11-20 | Third-party libraries for accessible names and readable text | Accepted |
| D-018 | 2026-11-20 | Bind at startup if the port is free | Accepted |
| D-019 | 2026-11-20 | Default allowlist mode is `all` | Superseded by D-031 |
| D-020 | 2026-11-20 | Screenshot activates the target tab | Superseded by D-024 |
| D-021 | 2026-11-20 | Token from a gitignored file, env override | Accepted |
| D-022 | 2026-11-20 | MCP SDK v2 with zod v4 | Accepted |
| D-023 | 2026-11-20 | Allowlist enforced at the network layer | Superseded by D-032 |
| D-024 | 2026-11-20 | Dedicated agent window | Accepted |
| D-025 | 2026-11-20 | Screenshot size fits the standard image tier | Accepted |
| D-026 | 2026-11-20 | Dialogs reported to the agent; file chooser intercepted | Accepted |
| D-027 | 2026-11-20 | Original spec kept as docs/SPEC.md | Accepted |
| D-028 | 2026-11-20 | Tool layer and first tool move to M1 | Accepted |
| D-029 | 2026-11-20 | Node 22 as the minimum | Accepted |
| D-030 | 2026-11-20 | Tabs opened by MCP tabs count as MCP tabs | Accepted |
| D-031 | 2026-11-20 | Default allowlist mode is `allowlist`, seeded with localhost | Accepted |
| D-032 | 2026-11-20 | Allowlist: page loads only, popup fallback, validated patterns | Accepted, partly superseded by D-148 |
| D-033 | 2026-11-20 | All 18 tool schemas defined in M1 | Accepted |
| D-034 | 2026-11-20 | Gated calls on one tab run one at a time | Accepted |
| D-035 | 2026-11-20 | Branch `main`, one branch per milestone | Superseded by D-145 |
| D-036 | 2026-11-20 | TypeScript 6.0, ESLint 10 with `eslint-plugin-import-x` | Accepted |
| D-037 | 2026-11-20 | Scope of the privacy and stdout lint rules | Accepted |
| D-038 | 2026-11-20 | No Paste button in the popup | Accepted |
| D-039 | 2026-11-20 | Integer and tuple types in tool schemas | Accepted |
| D-040 | 2026-11-20 | Mutual HMAC authentication, no raw token on the wire | Accepted |
| D-041 | 2026-11-21 | Takeover race: "not the owner" reply and control idle limit | Superseded by D-043 |
| D-042 | 2026-11-21 | Close 4003 counts only from a verified server; stop-code triggers | Accepted |
| D-043 | 2026-11-21 | Takeover race: transient release failures go to the bind retries | Accepted |
| D-044 | 2026-11-21 | `tabs_create_mcp` uses the `navigate` URL rules | Accepted |
| D-045 | 2026-11-21 | An empty `url` fails schema validation | Accepted |
| D-046 | 2026-11-21 | MS-13 compares parameter types, enums, and integers | Accepted |
| D-047 | 2026-11-21 | `navigate` checks only the target URL | Superseded by D-050 |
| D-048 | 2026-11-21 | `back` and `forward` fall back to the page history | Accepted |
| D-049 | 2026-11-21 | A failed page load is a successful `navigate` call | Accepted |
| D-050 | 2026-11-21 | `navigate` checks the target URL, or the committed URL for history keywords | Accepted, partly superseded by D-148 |
| D-051 | 2026-11-21 | Queued gated calls have a deadline | Accepted, changed by D-152 |
| D-052 | 2026-11-21 | A blocked main-frame load in an MCP tab ends on `blocked.html` | Accepted, partly superseded by D-148 |
| D-053 | 2026-11-21 | Screenshots keep `captureVisibleTab` for a covered agent window | Superseded by D-093 |
| D-054 | 2026-11-21 | Project name `local-chrome-mcp`, extension name "Agent Bridge" | Accepted |
| D-055 | 2026-11-21 | `navigate` keywords ignore case and surrounding spaces | Accepted |
| D-056 | 2026-11-21 | Refs match `ref_N` in the tool schemas | Accepted |
| D-057 | 2026-11-21 | Short prefix `lcm` replaces `lbm` | Accepted |
| D-058 | 2026-11-21 | Settings storage is closed to content scripts | Accepted |
| D-059 | 2026-11-21 | `read_page` always shows the value of a password input | Accepted |
| D-060 | 2026-11-21 | A password input has the role `textbox` | Accepted |
| D-061 | 2026-11-21 | `read_page` omits `type=` for checkbox and radio | Accepted |
| D-062 | 2026-11-21 | `read_page` marker without an open ancestor | Accepted |
| D-063 | 2026-11-21 | `get_page_text` output format | Accepted |
| D-064 | 2026-11-21 | `form_input` value types and output | Accepted |
| D-065 | 2026-11-21 | `form_input` has no visibility check | Accepted |
| D-066 | 2026-11-21 | `find` with no match is not an error | Accepted |
| D-067 | 2026-11-21 | `find` role-only scoring only for role-only queries | Accepted |
| D-068 | 2026-11-21 | `find` matching details | Accepted |
| D-069 | 2026-11-21 | Store a neutralized copy of the reference extension's session instructions | Accepted |
| D-070 | 2026-11-21 | Role and ARIA values from the page are cut and collapsed | Accepted |
| D-071 | 2026-11-21 | Template tooling on the Debian image, without uv | Accepted |
| D-072 | 2026-11-21 | Claude Code config on a Docker volume | Accepted |
| D-073 | 2026-11-21 | `node_modules` on a Docker volume | Accepted |
| D-074 | 2026-11-21 | A `Dialog open` result is not an error | Accepted |
| D-075 | 2026-11-21 | `meta` and `cmd` are the same modifier | Accepted |
| D-076 | 2026-11-21 | An empty `text` for `key` and `type` is an error | Accepted |
| D-077 | 2026-11-21 | `ref` and `coordinate` together are an error | Accepted |
| D-078 | 2026-11-21 | `duration` has no maximum in the schema | Accepted |
| D-079 | 2026-11-21 | `format` and `quality` on other actions are ignored | Accepted |
| D-080 | 2026-11-21 | The zoom region must be ordered and inside the viewport | Accepted |
| D-081 | 2026-11-21 | An empty `code` fails schema validation | Accepted |
| D-082 | 2026-11-21 | Debugger attach for `tabs.navigate` does not fail the call | Accepted |
| D-083 | 2026-11-21 | A dialog also resolves queued calls, and they do not run | Accepted |
| D-084 | 2026-11-21 | A file chooser result is not an error | Accepted |
| D-085 | 2026-11-21 | A screenshot activates the target tab in its own window | Accepted |
| D-086 | 2026-11-21 | Wait for the debugging infobar after the first attach | Accepted |
| D-087 | 2026-11-21 | A `javascript_tool` timeout cannot stop code after an `await` | Superseded by D-089 |
| D-088 | 2026-11-21 | `javascript_tool` output for objects names the class | Accepted |
| D-089 | 2026-11-22 | `navigate` crashes a renderer that a timed-out `javascript_tool` call blocks | Accepted |
| D-090 | 2026-11-22 | The extension holds requests during the `serverProof` check | Accepted |
| D-091 | 2026-11-22 | The gate reloads a discarded tab before the debugger attach | Accepted |
| D-092 | 2026-11-22 | EX-4 allows 35 s for the reconnect | Accepted |
| D-093 | 2026-11-22 | Capture of an agent window that macOS does not paint | Accepted |
| D-094 | 2026-11-22 | Frames of other extensions end the debugger session | Accepted |
| D-095 | 2026-11-22 | Screenshots do not attach the debugger on their own | Accepted |
| D-096 | 2026-11-22 | The `javascript_tool` timer uses the remaining time | Accepted |
| D-097 | 2026-11-22 | A `javascript_tool` result that is not ready at the deadline gives `TIMEOUT` | Accepted |
| D-098 | 2026-11-22 | `maxBodyBytes: 0` means no body | Accepted |
| D-099 | 2026-11-22 | `networkidle` without a debugger session waits for `load` | Accepted |
| D-100 | 2026-11-22 | A command that ends with the debugger session gives `DEBUGGER_DETACHED` | Accepted |
| D-101 | 2026-11-22 | Console times are UTC | Accepted |
| D-102 | 2026-11-22 | Console and network output show the page URL when it changes | Accepted |
| D-103 | 2026-11-22 | The truncation marker unit `bytes` for network bodies | Accepted |
| D-104 | 2026-11-22 | The benchmark is a TypeScript file in `e2e/` that Node runs directly | Accepted |
| D-105 | 2026-11-22 | `clear` keeps the network requests that are still pending | Accepted |
| D-106 | 2026-11-22 | Iframe document requests do not hold `networkidle` | Superseded by D-108 |
| D-107 | 2026-11-22 | A connection attempt has a 10 s deadline, and each worker start checks the keep-alive alarm | Accepted |
| D-108 | 2026-11-22 | Iframe document requests count until their response | Accepted |
| D-109 | 2026-11-22 | The connection failure count resets only on a verified `hello` | Accepted |
| D-110 | 2026-11-22 | `upload_image` infers a missing `mimeType` | Accepted |
| D-111 | 2026-11-22 | `gif_creator` filenames are strict basenames that end in `.gif` | Accepted |
| D-112 | 2026-11-22 | `gif_creator` export replaces an existing file | Accepted |
| D-113 | 2026-11-22 | `gif_creator` export during a recording keeps the recording | Accepted |
| D-114 | 2026-11-22 | `gif_creator` export does not upscale frames | Accepted |
| D-115 | 2026-11-23 | `upload_image` input and drag events are composed | Accepted |
| D-116 | 2026-11-23 | GIF palette from RGB444 bins | Accepted |
| D-117 | 2026-11-23 | Shortcut parameters and placeholders are strict | Superseded by D-142 |
| D-118 | 2026-11-23 | Length limits of `update_plan` | Accepted |
| D-119 | 2026-11-23 | Duplicate shortcut parameter names fail | Superseded by D-142 |
| D-120 | 2026-11-23 | An unknown shortcut id fails | Superseded by D-142 |
| D-121 | 2026-11-23 | `shortcuts_save` with an existing id replaces the shortcut | Superseded by D-142 |
| D-122 | 2026-11-24 | `shortcuts_list` output has a fixed 80000-character cap | Superseded by D-142 |
| D-123 | 2026-11-24 | A dialog stops a shortcut run; a file chooser does not | Superseded by D-142 |
| D-124 | 2026-11-25 | Save-time sample search also checks the cross-field rules | Superseded by D-142 |
| D-125 | 2026-11-25 | `shortcuts_execute` output: skipped steps, hints, images, cancel | Superseded by D-142 |
| D-126 | 2026-11-25 | Options page: import merges all or nothing, export is a plain array, delete asks first | Superseded by D-142 |
| D-127 | 2026-11-25 | `update_plan` domain classes and output | Accepted |
| D-128 | 2026-11-25 | A shortcut step error without a code shows its first line | Superseded by D-142 |
| D-129 | 2026-11-25 | The server keeps no plan state | Accepted |
| D-130 | 2026-11-25 | `type` warns when no editable page element has the focus | Accepted |
| D-131 | 2026-11-25 | The console buffer drops entries from extension contexts | Accepted |
| D-132 | 2026-11-25 | An `upload_image` coordinate drop uses the deep hit test | Accepted |
| D-133 | 2026-11-25 | Length limits in the shortcut schema | Superseded by D-138 |
| D-134 | 2026-11-25 | An entry or request counts as from an extension only when all its stack frames are extension frames | Accepted |
| D-135 | 2026-11-26 | Soak test: unrecovered failures and the stop schedule | Superseded by D-137 |
| D-136 | 2026-11-26 | Privacy check: scope and results | Accepted |
| D-137 | 2026-11-26 | Soak test: recovery window from the end of the failed call, fixture page in real mode | Accepted |
| D-138 | 2026-11-26 | Length limits in the shortcut schema, with the parameter default | Superseded by D-142 |
| D-139 | 2026-11-26 | Soak test: the real mode waits for Enter after each stop prompt | Superseded by D-140 |
| D-140 | 2026-11-26 | Soak test: the calls continue while a stop prompt waits for Enter | Superseded by D-141 |
| D-141 | 2026-11-26 | Soak test: the soak clock stops while a stop prompt waits for Enter | Accepted |
| D-142 | 2026-11-28 | Remove the shortcuts feature | Accepted |
| D-143 | 2026-12-07 | Remove the "Allow any tab" setting | Accepted |
| D-144 | 2026-12-06 | Take the claude-template rule changes after D-071 | Accepted |
| D-145 | 2026-12-07 | One branch per plan, commits directly on `main` | Accepted |
| D-146 | 2026-12-07 | Spike: Claude Code time limits and progress messages for an MCP tool call | Accepted |
| D-147 | 2026-12-07 | Spike: `chrome.windows.update` notices on macOS | Accepted |
| D-148 | 2026-12-07 | Approval prompt: a gated call waits for the user | Accepted |
| D-149 | 2026-12-07 | Allow Once lasts for one server process, identified by a random session ID | Accepted |
| D-150 | 2026-12-07 | Allow Always adds the host that the approval prompt shows | Accepted |
| D-151 | 2026-12-07 | An approval wait has no time limit | Accepted |
| D-152 | 2026-12-07 | Clocks stop during an approval wait; the server sends progress messages | Accepted |
| D-153 | 2026-12-07 | Deny blocks the host for one server process | Accepted |
| D-154 | 2026-12-07 | Approval notice: Chrome comes to the front, and the badge shows the wait | Accepted |
| D-155 | 2026-12-07 | Approval prompt for `tabs.create` and redirects, cancel of queued calls, active prompt tab | Accepted |
| D-156 | 2026-12-07 | Approval prompt details: progress for queued calls, prompt tabs, Allow Always validation | Accepted |
| D-157 | 2026-12-07 | A change to `all` mode stops each approval wait | Accepted |
| D-158 | 2026-12-07 | Network allow rules for Allow Once hosts; a block by another extension is a load error | Accepted |
| D-159 | 2026-12-07 | Add the `tabs_close_mcp` tool | Accepted |
| D-160 | 2026-12-07 | Add the `browser_batch` tool; the server runs the items | Accepted |
| D-161 | 2026-12-07 | `scale` option for `screenshot` and `zoom` | Accepted |
| D-162 | 2026-12-07 | The server sends MCP `instructions` | Accepted |
| D-163 | 2026-12-08 | Screenshot text fields for the `scale` option | Accepted |
| D-164 | 2026-12-08 | `browser_batch` joins adjacent text items | Accepted |

---

## D-001: Default bridge port 18765

- **Decision:** The bridge listens on port 18765 by default. `LOCAL_BROWSER_MCP_PORT` and the popup port setting change it.
- **Alternatives:** 9229 (original spec value); 9339.
- **Reason:** 9229 is the Node.js `--inspect` default port, so any `node --inspect` process in the container would conflict with the bridge. The spec author chose 9229 arbitrarily.

## D-002: Bind to 127.0.0.1 by default

- **Decision:** The server binds to `127.0.0.1` inside the container. `LOCAL_BROWSER_MCP_HOST=0.0.0.0` is available.
- **Alternatives:** `0.0.0.0` (original spec value).
- **Reason:** VS Code port forwarding connects from the VS Code server inside the container, so a loopback bind works. Loopback keeps other containers on the Docker network out. With `0.0.0.0`, the token is the only protection.

## D-003: Token in WebSocket subprotocol

**Superseded by D-040.** A process that binds the port while the VS Code forward is down received the raw token, and the extension served its requests.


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

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-006: Tools act only on the MCP group

- **Decision:** Tools reject a `tabId` outside the "MCP Agent" tab group with `TAB_NOT_IN_GROUP`.
- **Alternatives:** Any tab.
- **Reason:** It protects the user's other tabs (email, banking) from mistakes by the agent.

## D-007: CDP for all mouse and keyboard input

- **Decision:** Clicks, hover, drag, scroll, `type`, and `key` use `chrome.debugger` `Input.*` commands.
- **Alternatives:** Synthetic DOM events from the content script, with CDP for keys only.
- **Reason:** CDP events have `isTrusted=true`, real hover, and real focus. Many sites ignore synthetic events. Trade-off: Chrome shows the "started debugging this browser" infobar while the debugger is attached. The Chrome flag `--silent-debugger-extension-api` hides it, but it needs a custom Chrome launch and hides a security warning, so the project does not use or recommend it.

## D-008: Multi-session: take over on use

- **Decision:** Several Claude Code sessions can exist. They use the browser one at a time. When a server needs the bridge and another server holds the port, it sends a token-authenticated `bridge.release` request on the port. The holder closes the extension socket with code 4001 and releases the port. The new server binds the port. The session that most recently called a browser tool owns the browser.
- **Alternatives:** Clear error until the first session exits; hub and relay with leader election.
- **Reason:** The user switches between sessions (CLI and VS Code panel). An idle session must not block the active one. Simultaneous use is not a requirement, so a hub is more code than the need justifies. Relay mode stays in the backlog.

## D-009: Allowlist is enforced; update_plan only reports

**Superseded by D-023.** Tool-level checks miss link clicks, redirects, and script navigation.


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

- **Decision:** `javascript_tool` calls `Runtime.evaluate` with `awaitPromise: true`, `returnByValue: false`, `userGesture: true`, and `replMode: true`. Objects are serialized afterwards with `Runtime.callFunctionOn` (TSD-06 section 6), so cyclic objects and DOM nodes do not fail.
- **Alternatives:** `chrome.scripting.executeScript` with `world: "MAIN"` and `eval`.
- **Reason:** Pages with a strict CSP (for example github.com) block `eval` in the main world. `Runtime.evaluate` is not subject to page CSP. `replMode` allows top-level `await` and `const` re-declaration. The debugger is already attached for input (D-007).

## D-013: Screenshots scaled to CSS pixels

**Superseded by D-025.** The formula ignored the image token limit.


- **Decision:** The extension scales each screenshot so one image pixel equals one CSS pixel. If the viewport's long edge exceeds 1568 CSS px, it scales down more, with scale = long edge / 1568. The scale depends only on the current viewport, so no state is stored. Coordinates from the agent are in screenshot pixels. The extension converts them to CSS pixels before input.
- **Alternatives:** Return device-pixel images and make the agent divide by `devicePixelRatio`.
- **Reason:** On Retina displays `captureVisibleTab` returns 2x images. CDP input uses CSS pixels. A mismatch makes every click land at the wrong place. 1568 px is the long-edge size above which Claude's vision input downsamples images.

## D-014: GIF frames stored and encoded in the server

- **Decision:** The server stores recording frames (JPEG) in memory. On export, it decodes them with `jpeg-js`, encodes with `gifenc`, and writes the file to `<data dir>/recordings/` (`LOCAL_BROWSER_MCP_DATA_DIR`).
- **Alternatives:** Store frames and encode in the service worker.
- **Reason:** The service worker can stop at any time and lose frames. Frames already reach the server as screenshots. The output file is needed in the container, and the default output directory is in the bind-mounted workspace, so the user can also open it on macOS.

## D-015: Shortcuts run in the server

- **Decision:** Shortcut definitions are stored in `chrome.storage.local` (per spec). `shortcuts_execute` fetches the definition and runs each step through the server's own tool dispatcher.
- **Alternatives:** Run steps in the extension.
- **Reason:** Some steps are server-side (`wait`, `gif_creator`, screenshot storage). One dispatcher means one code path for validation, permissions, and recording.

**Superseded by D-142.** The product owner removed the shortcuts feature.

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

**Superseded by D-031.**


- **Decision:** A fresh install uses mode `all`. The MCP group limit (D-006) still applies.
- **Alternatives:** Default to `allowlist` with an empty list (secure by default, but every first task fails until the user adds domains).
- **Reason:** First-run usability. The tab-group limit already keeps the agent away from the user's other tabs. Review this before any public release.

## D-020: Screenshot activates the target tab

**Superseded by D-024.**


- **Decision:** Before `captureVisibleTab`, the extension makes the target tab the active tab in its window. It does not focus the window.
- **Alternatives:** CDP `Page.captureScreenshot` on background tabs; a dedicated agent window.
- **Reason:** `captureVisibleTab` captures only the active tab. Chrome does not render hidden tabs reliably, so CDP captures of background tabs can be blank or out of date. A dedicated agent window is in the backlog (B-904).

## D-021: Token from a gitignored file, env override

- **Decision:** The server reads the token from `LOCAL_BROWSER_MCP_TOKEN` if it is set and well formed. Else it reads `<data dir>/token`, where the data directory is `<repository root>/.local-browser-mcp/` (gitignored). If the file does not exist, the server makes a new token, writes the file with mode 0600, and logs where it is. The user copies the token into the popup (`npm run token` prints it). `.mcp.json` does not pass the token.
- **Alternatives:** `containerEnv` from `${localEnv:...}` (first design); `remoteEnv`.
- **Reason:** `containerEnv` is fixed when the container is built, so a new token needs a rebuild. `remoteEnv` still needs a shell profile edit and a full VS Code restart. The file is in the bind mount, so it survives rebuilds and the user can also open it on macOS. Also, an unset `${VAR}` in `.mcp.json` reaches the server as literal text, which the file method avoids.

## D-022: MCP SDK v2 with zod v4

- **Decision:** Use the v2 line of the MCP TypeScript SDK (`@modelcontextprotocol/server`, and `@modelcontextprotocol/client` for tests) with zod v4. Each tool input schema is one `z.object`. Rules that involve more than one field (required fields per `computer` action, exactly one source in `upload_image`) are checked in the handler and fail with `INVALID_ARGUMENT`.
- **Alternatives:** SDK v1 (`@modelcontextprotocol/sdk`).
- **Reason:** v2 has been the stable line since 2026-07-27. v1 gets fixes for at least six months after that, which ends near this project's v1.0. MCP tool input schemas must be type `object`, so unions at the top level do not work in either version. B-008 confirms the exact v2 API names before tool code starts.

## D-023: Allowlist enforced at the network layer

**Superseded by D-032.** Blocking `sub_frame` broke third-party iframes on allowed sites, popup first loads escaped the rules, and patterns were not validated.


- **Decision:** In `allowlist` mode, the extension adds `chrome.declarativeNetRequest` session rules for the MCP tabs: one rule blocks `main_frame` and `sub_frame` requests, and one higher-priority allow rule per allowlist pattern. The rules are updated when MCP tabs are added or removed, and when the allowlist changes. Tool-level checks (D-009) stay, so the agent gets a clear `DOMAIN_NOT_ALLOWED` error. `update_plan` still grants nothing. It shows the plan and the blocked domains, and the user approves domains in the popup.
- **Alternatives:** Tool-level checks only, with the limit documented.
- **Reason:** Tool-level checks miss link clicks, redirects, `window.open`, and `location` changes from `javascript_tool`. Network rules catch all page loads in MCP tabs. Subresources (scripts, images, `fetch`) are not blocked, because sites load them from CDNs. The SDD threat model lists this as a remaining risk.

## D-024: Dedicated agent window

- **Decision:** When the MCP group is created, the extension opens a new normal window (`focused: false`, 1280 × 800) and creates the group there. Tabs from `tabs_create_mcp` open in that window. Screenshots activate tabs only in that window. `resize_window` changes only that window.
- **Alternatives:** The group lives in the user's last focused window (D-020).
- **Reason:** Screenshots and recordings switch the active tab, and `resize_window` changes window size and state. In the user's own window this changes what the user sees. Risk: if the agent window is covered by other windows, macOS can stop painting it, so a capture can be blank or old. Spike B-038 checks this in M3 and selects the fallback (CDP `Page.captureScreenshot`) if needed.

## D-025: Screenshot size fits the standard image tier

- **Decision:** Screenshots must fit both image limits of the selected tier. Standard tier (default): long edge ≤ 1568 px and ≤ 1568 image tokens, where tokens = ceil(width / 28) × ceil(height / 28). High tier (`LOCAL_BROWSER_MCP_IMAGE_TIER=high`): 2576 px and 4784 tokens. Scale `s` (CSS px per screenshot px) is the smallest value ≥ 1 for which both limits hold. It depends only on the viewport and the tier, so no state is stored.
- **Alternatives:** High tier as the default; long-edge limit only (D-013).
- **Reason:** If an image exceeds a limit, Claude shrinks it without telling the tool. Claude then gives coordinates in the shrunk image, so clicks miss. Example: a 1512 × 900 viewport is 54 × 33 = 1782 tokens, over the standard limit, although the long edge is under 1568. The standard tier is safe for every model that Claude Code can use. The limit values come from the Claude vision documentation. Keep them as named constants and check them again at M5.

## D-026: Dialogs reported to the agent; file chooser intercepted

- **Decision:** The extension handles `Page.javascriptDialogOpening`. The tool call that caused the dialog returns at once with the dialog type and text. While a dialog is open, other calls on that tab fail with `DIALOG_OPEN`. The agent answers with the `computer` action `handle_dialog` (`accept`, optional `text`). After attach, the extension enables `Page.setInterceptFileChooserDialog`. When a file chooser would open, the tool output tells the agent to use `upload_image`. To catch dialogs from any tool, the debugger attaches on the first gated call to a tab, not only on the first CDP call.
- **Alternatives:** Auto-dismiss all dialogs.
- **Reason:** A JavaScript dialog blocks the page, so every later call on that tab would wait until the timeout. A trusted click on a file input opens the macOS file chooser, which the agent cannot use. The agent must be able to answer a `confirm` with OK. Attaching on the first gated call shows the infobar slightly earlier. In practice the first call on a tab is usually input, which attaches anyway (D-007).

## D-027: Original spec kept as docs/SPEC.md

- **Decision:** The original request is committed without changes as `docs/SPEC.md`. The PRD is correct where the two differ.
- **Alternatives:** Remove references to the spec.
- **Reason:** The documents refer to the original spec. D-011 requires a self-contained repository.

## D-028: Tool layer and first tool move to M1

- **Decision:** The tool registration and dispatch pipeline (B-030) and `tabs_context_mcp` (B-031) move from M3 to M1.
- **Alternatives:** A test-only entry point for ownership in M2; M3 before M2.
- **Reason:** Takeover (M2) runs on a tool call. Without a real tool, the M2 checks cannot run. One real tool in M1 also gives an end-to-end check from Claude Code to Chrome earlier.

## D-029: Node 22 as the minimum

- **Decision:** The server targets Node 22 (`engines.node: ">=22"`, `target: node22`).
- **Alternatives:** Node 20.
- **Reason:** Node 20 reached end of life in April 2026. The Dev Container image ships Node 22.

## D-030: Tabs opened by MCP tabs count as MCP tabs

- **Decision:** A tab whose `openerTabId` is an MCP tab is also an MCP tab, including tabs in popup windows (`window.open` with features, OAuth sign-in). If it is in a normal window, the extension adds it to the group. Popup windows cannot hold tab groups, so the extension tracks those tabs by id in `chrome.storage.session`.
- **Alternatives:** Only grouped tabs count, and such tabs return `TAB_NOT_IN_GROUP`.
- **Reason:** OAuth and payment flows often open a popup. Without this rule the agent cannot finish them. The allowlist rules (D-023) also apply to these tabs.

## D-031: Default allowlist mode is `allowlist`, seeded with localhost

- **Decision:** A fresh install uses mode `allowlist` with the patterns `localhost` and `127.0.0.1`. The `localhost` pattern also matches `*.localhost` (TSD-04 section 6.2). Other sites fail with `DOMAIN_NOT_ALLOWED` until the user approves them in the popup, directly or from the blocked domains of an `update_plan`.
- **Alternatives:** Mode `all` (D-019); `allowlist` with an empty list.
- **Reason:** With network-layer enforcement (D-023) the allowlist is a real control. Page content can try to steer the agent (prompt injection) while the user is signed in to real sites. The main use is local development, which the seed covers. An empty list would make every first task fail.

## D-032: Allowlist: page loads only, popup fallback, validated patterns

**Partly superseded by D-148.** In the `onCommitted` fallback, the agent no longer gets `DOMAIN_NOT_ALLOWED` at once. The next gated call on the tab waits for the approval prompt. The other parts stay.

- **Decision:** In `allowlist` mode:
  - `declarativeNetRequest` session rules for the MCP tabs block `main_frame` requests to hosts that are not allowed. One block rule, plus one higher-priority allow rule per pattern. Iframes (`sub_frame`) and subresources are not blocked. While the MCP tab set is empty, no rules are installed (Chrome rejects an empty `tabIds` list).
  - A new MCP tab (opener rule, D-030) can start loading before its id is in the rules. On `webNavigation.onCommitted` in such a tab, if the host is not allowed, the extension navigates it to the extension page `blocked.html?host=<host>`. The agent gets `DOMAIN_NOT_ALLOWED`.
  - Patterns are validated in `shared/allowlist.ts` before they are saved or approved. A pattern is rejected if it has one label (except `localhost`), or if it equals an entry in a built-in list of common public suffixes (`com`, `net`, `org`, `io`, `dev`, `app`, `co.uk`, `com.au`, `github.io`, `vercel.app`, `netlify.app`, `pages.dev`, `herokuapp.com`, `azurewebsites.net`, `cloudfront.net`, `appspot.com`, and country codes). The popup shows the effective scope next to each pattern ("example.com and all subdomains") before Approve.
  - Tool-level checks stay, so the agent gets clear errors. `update_plan` still grants nothing.
- **Alternatives:** Also block `sub_frame` (D-023); close blocked popups instead of replacing the page; the full Public Suffix List (about 200 KB, needs updates); a two-label minimum only.
- **Reason:** Third-party iframes (payment, CAPTCHA, sign-in, video) are part of many allowed sites. `fetch` and images can already reach any host, so blocking iframes adds little security. Replacing a blocked popup page keeps the tab, so an OAuth flow can continue after the user approves the host. A short built-in suffix list stops the common over-broad patterns that a prompt-injected `update_plan` could ask for, without a large data file. Remaining risk: the blocked page can run briefly before it is replaced, and suffixes missing from the list pass validation.

## D-033: All 18 tool schemas defined in M1

- **Decision:** B-030 defines the zod schemas, descriptions, and cross-field rules for all 18 tools. Tools without a handler yet return `INTERNAL: not implemented`. Test MS-13 compares the tool names and parameters in `shared/tools.ts` with TSD-02.
- **Alternatives:** Add each schema with its tool.
- **Reason:** Tests MS-1 and MS-10 need all schemas. One early pass over all schemas finds conflicts between tools before handlers depend on them.

## D-034: Gated calls on one tab run one at a time

- **Decision:** The extension router keeps one FIFO queue per tab for gated methods. Calls on different tabs run in parallel. `dialog.handle` and `capture.screenshot` skip the queue, so they work while a call waits on a dialog.
- **Alternatives:** No ordering; a lock in the server.
- **Reason:** Claude Code can send parallel tool calls. Two input sequences on one tab, or a click during `navigate`, would interleave CDP events. The extension is the one place that sees all calls for a tab.

## D-035: Branch `main`, one branch per milestone

- **Decision:** The default branch is `main`. Each milestone is built on its own branch, named `m<N>-<topic>` (for example `m0-tooling`, `m1-bridge`). The user merges it into `main` after the milestone checks in PLAN.md pass.
- **Alternatives:** Commit directly to `main`; keep `master`.
- **Reason:** One branch per milestone gives a review point and an easy rollback at each milestone boundary, where the plan also runs its checks. The development environment expects `main`.

**Superseded by D-145.** The milestones in PLAN.md are complete. Work now follows the plans in `plans/`.

## D-036: TypeScript 6.0, ESLint 10 with `eslint-plugin-import-x`

- **Decision:** Pin TypeScript `6.0.3` (exact). Use ESLint 10 with `typescript-eslint` 8. Use `eslint-plugin-import-x` for `import/no-extraneous-dependencies`, registered under the plugin name `import` so the rule name stays the same as in D-010 and B-003. `npm run lint` runs ESLint and then `prettier --check`. Prettier does not format Markdown files, `.claude/`, or `.devcontainer/`.
- **Alternatives:** TypeScript 7 (the latest release); ESLint 9 with `eslint-plugin-import`.
- **Reason:** `typescript-eslint` 8.73 requires TypeScript `<6.1.0`, so TypeScript 7 breaks lint. `eslint-plugin-import` 2.32 supports ESLint up to 9 only, and ESLint 9 is out of maintenance. Prettier would reformat the hand-written tables in the docs, so Markdown stays out of the format check.
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-037: Scope of the privacy and stdout lint rules

- **Decision:**
  - In all package files (all JavaScript and TypeScript extensions), lint rejects `fetch`, `XMLHttpRequest`, `EventSource`, and `navigator.sendBeacon`.
  - In package files outside `packages/*/test/`, lint rejects URL literals that are not localhost, anywhere in a string, including protocol-relative URLs. It also rejects imports of `http`, `https`, `net`, `tls`, `dgram`, `http2`, and `undici`, except in `packages/mcp-server/src/bridge/`.
  - In `packages/shared` and `packages/mcp-server`, lint rejects `console` and `process.stdout`, because `shared` also runs in the server process.
    The token CLI `packages/mcp-server/src/token.ts` (`npm run token`) may use `process.stdout`, because its output is the token.
  - In `packages/*/src/`, imports of dev dependencies fail lint.
- **Alternatives:** URL literal and network-module rules in tests too; `no-console` in the server only.
- **Reason:** Allowlist tests need remote URL literals, and port tests need `node:net`. The bridge is the one server module that needs a socket API. Lint cannot catch every pattern (for example `Reflect.get(globalThis, "fetch")`), so NFR-1 also depends on code review and the bundle check in B-094.
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-038: No Paste button in the popup

- **Decision:** The popup token field has no Paste button. The user pastes the token with the keyboard (cmd+V). The manifest permissions stay as in TSD-04 section 1.
- **Alternatives:** Add the `clipboardRead` permission and a Paste button that calls `navigator.clipboard.readText()`.
- **Reason:** Reading the clipboard from an extension page needs the `clipboardRead` permission, which Chrome shows to the user at install. Keyboard paste into the field already works, so the button does not justify an extra permission.

## D-039: Integer and tuple types in tool schemas

- **Decision:** In `shared/tools.ts` and TSD-02, ids, counts, sizes, character caps, and times in milliseconds are integers. Coordinates are arrays of exactly 2 numbers, and the zoom region is an array of exactly 4 numbers.
- **Alternatives:** Plain numbers as TSD-02 wrote them; JSON Schema tuples with `prefixItems`.
- **Reason:** A fractional tab id or count is always a caller error, and the schema rejects it before the handler runs. Zod arrays with a fixed length give `minItems`/`maxItems`, which all MCP clients understand. `prefixItems` is newer JSON Schema, and clients may not support it.
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-040: Mutual HMAC authentication, no raw token on the wire

- **Decision:**
  - Every client (extension and control role) offers the subprotocol `lbm-auth.<ts>.<nonce>.<mac>` next to its role subprotocol. `mac` is an HMAC-SHA256 with the token as the key over the role, the time, and the nonce (TSD-01 section 2.1). The raw token is never sent.
  - The server accepts a proof only within a time window and only once (replay cache). It no longer accepts `lbm-token.<token>` or `Authorization: Bearer`.
  - The server proves that it knows the token: the `hello` result (and the `bridge.release` result) carries `serverProof`, an HMAC over the client's nonce. The extension runs no server request until it has checked `serverProof`. On a wrong proof it closes the socket.
- **Alternatives:** Keep D-003 and record the risk in SDD section 6; first-message challenge-response after the upgrade.
- **Reason:** On the macOS host, port 18765 is free whenever the VS Code port forward is down. Any process of the user could bind it, receive the raw token from the extension, and then drive the browser, also through the real server later. With HMAC proofs such a process learns nothing that it can reuse, and the extension serves nothing to it. Checking the client proof in the subprotocol keeps the rejection before the upgrade (D-003), so unauthenticated peers still never get an open socket. Trade-off: the extension and the container must have clocks within 120 s of each other. Docker Desktop keeps the VM clock in sync with the host.

## D-041: Takeover race: "not the owner" reply and control idle limit

**Superseded by D-043.** A requester whose handshake was still in progress at the release failed with HTTP 503 or ECONNRESET, and the delay bound was 8 s, not 4 s.


- **Decision:**
  - A server that has already released the port answers a later `bridge.release` with the application error `not the owner`. The requester then goes to the bind retries, as after "connect refused", and runs the second release round if it loses the bind race.
  - The server closes a control connection that sends nothing for 5 s.
- **Alternatives:** Treat any reply that is not `released: true` as a failure (`PORT_IN_USE`); no idle limit on control connections.
- **Reason:** When two servers call tools at the same moment, both send `bridge.release` to the owner. The second request reaches a server that no longer owns the port. Without the `not the owner` reply, the second server fails with `PORT_IN_USE`, which BP-13 forbids. A holder that is not a local-browser-mcp server and sends the same text only delays its `PORT_IN_USE` result by the bind window (about 4 s). The idle limit stops an authenticated peer that never sends a request from keeping a socket open.

## D-042: Close 4003 counts only from a verified server; stop-code triggers

- **Decision:**
  - The extension obeys close 4003 (stop, store the stop code, no reconnect) only from a socket whose server passed the `serverProof` check. A 4003 from any other socket is a normal close with backoff.
  - After a verified 4003, nothing reconnects except a settings change or the popup "Save and reconnect" button: not the alarm, not a worker start, not opening the popup.
  - After 4002, the alarm, a worker start, and opening the popup retry.
  - The stop code is stored in `chrome.storage.session`. An accepted `hello`, a settings change, and "Save and reconnect" clear it.
- **Alternatives:** Obey 4003 from any socket; retry after 4002 from the alarm only.
- **Reason:** A process without the token that holds the port could send 4003 and stop the extension for the whole browser session, even after a real server binds the port. A real server sends 4003 only to an older socket that completed a verified `hello`, so the condition costs nothing. A cold wake from the alarm runs `boot()` before the alarm handler, so a worker start must follow the alarm rule, or the 4002 retry never happens.

## D-043: Takeover race: transient release failures go to the bind retries

- **Decision:**
  - The requester treats these results of `bridge.release` like "connect refused" and goes to the bind retries: the application error `not the owner`, HTTP 503 or 426 during the upgrade, ECONNRESET, and a close 1000 with no reply.
  - A server that has already released the port answers `bridge.release` with `not the owner`.
  - The server closes a control connection that sends nothing for 5 s.
  - `requesterLabel` has at most 256 characters. The holder cuts it to 100 bytes before it logs it or builds the 4001 reason.
  - A control message has at most 4096 bytes in both directions. The holder closes a larger first message with 1009.
- **Alternatives:** Only `not the owner` and "connect refused" go to the bind retries (D-041); the old owner keeps accepting control upgrades until in-flight handshakes finish.
- **Reason:** When two servers call tools at the same moment, the second control handshake can still be in progress when the owner closes its listener. The `ws` library then answers HTTP 503, resets the connection, or closes the socket without a reply. All of these mean that the port is being freed. Without this rule, the second server fails with `PORT_IN_USE`, which BP-13 forbids. A holder that is not a local-browser-mcp server ends in `PORT_IN_USE` after at most about 8 s (two rounds of the 2 s release timeout and the 2 s bind window).

## D-044: `tabs_create_mcp` uses the `navigate` URL rules

- **Decision:** `tabs_create_mcp` and `navigate` share one URL normalizer in `shared`. A URL without a scheme gets `https://`, or `http://` for `localhost`, `127.0.0.1`, and `*.localhost`. Allowed schemes: `http`, `https`, `about:blank`, and `file` if the extension has file access. Other schemes fail with `INVALID_ARGUMENT`. The allowlist and the restricted-URL check apply to the normalized URL.
- **Alternatives:** `http`, `https`, and `about:blank` only for `tabs_create_mcp`; no scheme check (the M1 behavior, which opened `chrome://` and `data:` URLs).
- **Reason:** A tab opened on a `data:` or `javascript:` URL escapes the allowlist, because these URLs have no host for the network rules to match. One rule for both tools gives the agent one behavior to learn and one function to test.

## D-045: An empty `url` fails schema validation

- **Decision:** The `url` parameter of `navigate` and `tabs_create_mcp` has `min(1)` in the zod schema. An empty string fails before the handler runs. An omitted `url` in `tabs_create_mcp` still defaults to `about:blank`.
- **Alternatives:** In `tabs_create_mcp`, treat `""` as an omitted `url`.
- **Reason:** An empty string is a caller error in both tools. A schema rule shows the limit in the JSON Schema that the agent reads, so the agent does not need a failed call to learn it.

## D-046: MS-13 compares parameter types, enums, and integers

- **Decision:** Test MS-13 compares each tool parameter in `shared/tools.ts` with TSD-02: the name, whether it is optional, the type, the enum members, and integer versus number (D-039).
- **Alternatives:** Compare tool names and parameter names only.
- **Reason:** CLAUDE.md requires `tools.ts` and TSD-02 to stay the same. A changed enum member or a number that should be an integer is drift that a name check does not find.

## D-047: `navigate` checks only the target URL

**Superseded by D-050.** `back`, `forward`, and `reload` had no URL check. A back-forward-cache restore makes no network request, and with "Allow any tab" on a non-MCP tab has no network rules, so a page that is not allowed could load and its title reached the agent.


- **Decision:**
  - For `tabs.navigate`, the gate skips steps 3 and 4 (restricted URL, allowlist) on the tab's current URL. It checks the target URL (step 5). Steps 1 and 2 (tab exists, MCP tab) still apply.
  - Every other gated method on a tab that shows `blocked.html` fails with `DOMAIN_NOT_ALLOWED` and the blocked host. This also holds after the user approves the host, until the tab loads another page.
- **Alternatives:** Skip only step 4 for `navigate`, so a restricted page still fails with `RESTRICTED_URL`; let `blocked.html` pass once the user approves the host, and keep `navigate` blocked until then.
- **Reason:** The gate checked the current URL first, so `navigate` could not leave `blocked.html` or a page whose host the user had removed from the allowlist. The agent then had to open a new tab. Leaving a page cannot reach a new host, because the target URL is checked and the network rules block page loads. `back` and `forward` have no known target before the call, so the network rules (D-032) cover them.

## D-048: `back` and `forward` fall back to the page history

- **Decision:** `navigate` with `back` or `forward` calls `chrome.tabs.goBack` or `chrome.tabs.goForward`. If Chrome rejects the call, the extension runs a script in the tab: if `navigation.canGoBack` (or `canGoForward`) is true, it calls `history.back()` (or `history.forward()`), and the call waits as usual. Else the call fails with `INVALID_ARGUMENT`.
- **Alternatives:** CDP `Page.getNavigationHistory` and `Page.navigateToHistoryEntry` in M5; keep `chrome.tabs.goBack` and document the limit.
- **Reason:** In Playwright Chromium, `chrome.tabs.goBack` rejects with "Cannot find a next page in history" when the earlier entries were made without a user gesture, for example by earlier `navigate` calls. Chrome skips such entries for browser back (history manipulation intervention), and the page's own `history.back()` does not skip them. The `scripting` permission already exists. Limit: the Navigation API lists same-origin entries only, so a cross-origin entry that Chrome refuses still gives `INVALID_ARGUMENT`. Not yet checked on real Chrome on macOS.

## D-049: A failed page load is a successful `navigate` call

- **Decision:** When the main-frame load fails with a network error other than `net::ERR_BLOCKED_BY_CLIENT` (for example `net::ERR_CONNECTION_REFUSED`), `navigate` returns a result without `isError`, with `waited: error` and the text `Navigation to <url> failed: <error> (error, <n> ms)`. `net::ERR_BLOCKED_BY_CLIENT` stays `DOMAIN_NOT_ALLOWED`.
- **Alternatives:** `isError: true` with a new error code `NAVIGATION_FAILED`.
- **Reason:** The tool did its work: the tab went to the URL, and the page failed to load. This is the same rule as `waited: timeout`. A stopped dev server is a normal case in local development, and the text names the network error. No new error code is needed.

## D-050: `navigate` checks the target URL, or the committed URL for history keywords

**Partly superseded by D-148.** A target URL or a committed URL that the allowlist does not match no longer fails at once. The call waits for the approval prompt. A gated call on a tab that shows `blocked.html` also waits, but the agent still cannot act on the page. `RESTRICTED_URL` and the other parts stay.

- **Decision:**
  - For `tabs.navigate`, the gate skips steps 3 and 4 on the tab's current URL. Steps 1 and 2 still apply.
  - A URL target is checked with steps 3 and 4 before the navigation (step 5).
  - `reload` checks the current URL with steps 3 and 4 before it reloads.
  - `back` and `forward` check the committed main-frame URL with steps 3 and 4. On failure the call returns `DOMAIN_NOT_ALLOWED` or `RESTRICTED_URL` with no URL or title of that page. In `allowlist` mode the extension also sends the tab to `blocked.html?host=<host>`.
  - Every other gated method on a tab that shows `blocked.html` fails with `DOMAIN_NOT_ALLOWED` and the blocked host, in both modes, also after the user approves the host.
- **Alternatives:** Check only the final URL before the result is returned (the page loads and runs first); keep D-047 and record the gap in the SDD threat model.
- **Reason:** D-047 relied on the network rules for `back` and `forward`. A back-forward-cache restore makes no network request, so the rules do not apply. With "Allow any tab" on, a non-MCP tab has no rules at all (TSD-04 section 6.3). A check on the commit stops the page at the first point where its URL is known, and the agent gets no text from it.

## D-051: Queued gated calls have a deadline

**Changed by D-152.** The deadline does not include the time that a gated call waits for an approval on its tab.

- **Decision:** The default timeout of each bridge method (TSD-01 section 5.2) is a constant in `packages/shared`, and both the server and the extension use it. The extension records the arrival time of each request. A gated call that waited in the per-tab queue (D-034) and starts after its deadline fails with `TIMEOUT` and does not run. `navigate` waits only for the time that remains of `timeoutMs`.
- **Alternatives:** The server sends a deadline with each gated request (a protocol change); accept that a call can run after the server reported `TIMEOUT`, and document it.
- **Reason:** The server starts its timer when it sends a request. A call queued behind a slow call on the same tab got `TIMEOUT` and then ran later, so the agent could retry an action that still happened. Requests are not retried because input actions are not idempotent (TSD-01 section 9), and a late run breaks the same rule. Both sides use the same constants, so no protocol change is needed. The clocks are in the same process on each side, so clock skew does not matter.

## D-052: A blocked main-frame load in an MCP tab ends on `blocked.html`

**Partly superseded by D-148.** `blocked.html` is the approval prompt. The next gated call on the tab waits for the answer and does not fail with `DOMAIN_NOT_ALLOWED` at once.

- **Decision:** In `allowlist` mode, a main-frame `webNavigation.onErrorOccurred` with `net::ERR_BLOCKED_BY_CLIENT` in an MCP tab sends the tab to `blocked.html?host=<host>`, the same page as the `onCommitted` fallback (D-032).
- **Alternatives:** Keep Chrome's error page when the network rule blocks the load.
- **Reason:** A popup that opens a blocked host is caught either by the network rule (Chrome's error page) or by the `onCommitted` fallback (`blocked.html`), depending on which runs first. One result page tells the user the same thing each time: which host to approve in the popup. Gated calls return `DOMAIN_NOT_ALLOWED` in both cases.

## D-053: Screenshots keep `captureVisibleTab` for a covered agent window

Superseded by [D-093](#d-093-capture-of-an-agent-window-that-macos-does-not-paint).

- **Decision:** `capture.screenshot` uses `chrome.tabs.captureVisibleTab` for the agent window in all cases (TSD-06 section 5.1). The CDP fallback `Page.captureScreenshot` is not built.
- **Alternatives:** CDP `Page.captureScreenshot { fromSurface: true }` for the agent window.
- **Reason:** Spike B-038, run by the product owner on 2026-11-21 on Chrome 158.0.8127.37 (arm64) and macOS 26.4.1 (25E253). The agent window showed a clock with seconds. `captureVisibleTab` gave a current image while VS Code covered the window completely, and while the window was on another Space. No call returned an error. A minimized window was not tested: TSD-06 step 3 returns `WINDOW_MINIMIZED` for it.

## D-054: Project name `local-chrome-mcp`, extension name "Agent Bridge"

- **Decision:** The project is named `local-chrome-mcp`. The extension display name (manifest `name`, action title, page titles) is "Agent Bridge". The identifiers that contain `local-browser` (package scope, subprotocols, token prefix, environment variable, data directory, MCP server name, `bin`) keep their names until B-049 renames them.
- **Alternatives:**
  - `local-browser-mcp` (the SPEC name): the tool works only with Chrome, and the name does not say so.
  - "Chrome MCP": in `chrome://extensions` every entry is a Chrome extension, so "Chrome" tells the user nothing.
  - "Claude MCP": any MCP client can use the server, and the clean-room rule bans Anthropic names.
  - "Remote Agent": "remote" suggests network access, the extension is not the agent, and Firefox uses the name for its CDP and WebDriver BiDi implementation.
  - "Local Chrome MCP" and "MCP Access" for the extension.
- **Reason:** The product owner chose the names on 2026-11-21. The project name says the tool is local, for Chrome, and an MCP server. The extension name says what the extension does: it connects an agent to the browser. The identifier rename waits for B-049 so that the M3 branch does not change the protocol or the token location. The extension is private and is not published to the Chrome Web Store.

## D-055: `navigate` keywords ignore case and surrounding spaces

- **Decision:** The extension trims the `url` of `tabs.navigate` and compares it in lowercase with `back`, `forward`, and `reload`. `Back` and ` reload ` are keywords. Any other value goes to the URL rules (D-044).
- **Alternatives:** Keep the exact match and say "lowercase" in the tool description; keep the exact match and fail a case or space variant with `INVALID_ARGUMENT` that names the keyword.
- **Reason:** The product owner chose it on 2026-11-21. With the exact match, `Back` became `https://back/` and failed with `DOMAIN_NOT_ALLOWED`, which does not tell the agent what is wrong. Hostnames are case-insensitive, and a single-label host named `back`, `forward`, or `reload` is not a real target, so no URL is lost.

## D-056: Refs match `ref_N` in the tool schemas

- **Decision:** The shared `ref` schema and `read_page` `ref_id` have the pattern `^ref_[1-9][0-9]*$`. This covers `ref` in `computer`, `form_input`, and `upload_image`. A malformed ref fails MCP schema validation. A well-formed ref that the page does not know fails with `REF_NOT_FOUND`.
- **Alternatives:** The pattern on `ref_id` only; no pattern, and `REF_NOT_FOUND` for every bad ref.
- **Reason:** The product owner chose it on 2026-11-21. The pattern tells the agent the format in the JSON schema, and a typo such as `12` or `ref-12` fails before the call reaches the browser. One shared schema keeps all four parameters the same.

## D-057: Short prefix `lcm` replaces `lbm`

- **Decision:** B-049 renames the short prefix `lbm` to `lcm`: the `lcm-auth.` subprotocol, the HMAC messages `lcm-client|...` and `lcm-server|...`, the `lcm-keepalive` alarm, the `__lcmContent` guard, `data-lcm-target`, and test temp directories.
- **Alternatives:** The full name `local-chrome-mcp` in each identifier.
- **Reason:** The product owner chose it on 2026-11-21. B-049 named the long identifiers only. `lcm` keeps the subprotocol short and matches `local-chrome-mcp`. The HMAC message change breaks old pairings, which B-049 already accepts.

## D-058: Settings storage is closed to content scripts

- **Decision:** At each worker start, the service worker calls `chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })` before any other storage call. An E2E test checks that a content script cannot read `settings`.
- **Alternatives:** Keep the default access level.
- **Reason:** The product owner chose it on 2026-11-21. By default a content script can read `chrome.storage.local`, which holds the token. Check result (B-040), in the E2E Chromium 159 on 2026-11-21: the call succeeds on `storage.local`. After it, `chrome.storage.local.get` in a content script injected with `chrome.scripting.executeScript` fails with "Access to storage is not allowed from this context". With the default level, or with `TRUSTED_AND_UNTRUSTED_CONTEXTS`, the same call returns the value. The popup and options page are trusted contexts and keep access. Not verified on Chrome for macOS; the E2E test covers the same Chromium code.

## D-059: `read_page` always shows the value of a password input

- **Decision:** A password input shows `value=""` when it is empty and `value="•••"` when it has text, like other text-like inputs. The TSD-02 `read_page` example shows `value=""` on the empty password.
- **Alternatives:** Omit `value` on an empty password.
- **Reason:** The product owner chose it on 2026-11-21. TSD-05 and the TSD-02 example disagreed. One rule for all text-like inputs lets the agent see that a password field is still empty.

## D-060: A password input has the role `textbox`

- **Decision:** `roleOf` in `content/describe.ts` returns `textbox` for `input[type=password]`. `read_page`, `find`, and `form_input` name it `textbox "Password"`.
- **Alternatives:** Keep the tag name fallback (`input "Password"`) and change the TSD-02 example.
- **Reason:** The product owner chose it on 2026-11-21. `dom-accessibility-api` gives a password input no role, because ARIA defines none. The agent should see it as a text field like the TSD-02 example shows, and `type=password` still tells it apart.

## D-061: `read_page` omits `type=` for checkbox and radio

- **Decision:** `read_page` shows `type=` for `input` types other than `text`, `checkbox`, and `radio`. Attribute order stays as in TSD-05 section 4.3 (`value` before `placeholder`). The TSD-02 example follows this order.
- **Alternatives:** Show `type=checkbox` and `type=radio` as TSD-05 said, and fix only the example.
- **Reason:** The product owner chose it on 2026-11-21. The role already says checkbox or radio, so `type=` repeats it and costs characters on long forms. TSD-05 and the TSD-02 example disagreed on both points.

## D-062: `read_page` marker without an open ancestor

- **Decision:** If the `max_chars` cap cuts the output where no included ancestor is open and there is no `ref_id` root, the marker is `[truncated: <n> more elements; use filter=interactive]`.
- **Alternatives:** Name the last printed ref, which is not an ancestor of the cut elements.
- **Reason:** The product owner chose it on 2026-11-21. Example: the 5000 `li` of the long-list fixture sit directly under `body`, which has no ref. A ref that is not an ancestor would point the agent at the wrong subtree.

## D-063: `get_page_text` output format

- **Decision:** The output is three lines `title: <document.title>`, `url: <url>`, `source: readability|fallback`, a blank line, then the text. Truncated text ends with `[truncated: <n> more characters; use read_page or find for a part of the page]`. The content script cuts the text and adds the marker.
- **Alternatives:** One header line in the `read_page` style.
- **Reason:** The product owner chose it on 2026-11-21. TSD-02 listed the fields but not the format. Only the content script knows how many characters it cut.

## D-064: `form_input` value types and output

- **Decision:** Value types are strict (TSD-02 section 3.8): `textarea` and contenteditable take a string; a single `select` takes a string; a multiple `select` takes a string or a `string[]`, and an empty array clears it; a checkbox takes a boolean; `file`, `hidden`, `button`, `submit`, `reset`, and `image` inputs and non-form elements are rejected. Any other type fails with `INVALID_ARGUMENT`. Output: `Set [ref_N] <role> "<name>" = <final value as JSON>`. A `select` shows option labels. A password shows `"•••"` or `""`, and the content script masks it, so the typed password never crosses the bridge.
- **Alternatives:** Coerce safe cases (a number for a `textarea`, `"true"` for a checkbox).
- **Reason:** The product owner chose it on 2026-11-21. TSD-02 and TSD-05 left these cases open. A strict error tells the agent what to send, and coercion can hide a wrong target. Labels match the `select` `value=` in `read_page`.

## D-065: `form_input` has no visibility check

- **Decision:** `form_input` sets values on hidden elements too. Its tool description no longer lists `ELEMENT_NOT_VISIBLE`, and it now lists disabled and readonly elements under `INVALID_ARGUMENT`.
- **Alternatives:** Reject elements with no box with `ELEMENT_NOT_VISIBLE`.
- **Reason:** The product owner chose it on 2026-11-21. Neither TSD-02 section 3.8 nor TSD-05 section 7 has a visibility rule, and the value setter works without a box. The description listed an error that the tool never returned.

## D-066: `find` with no match is not an error

- **Decision:** When no element scores high enough, `find` returns the text `No elements match "<query>".` without `isError`.
- **Alternatives:** An error result with a hint to use `read_page`.
- **Reason:** The product owner chose it on 2026-11-21. TSD-02 did not say. An empty search is a valid answer, and the call did not fail.

## D-067: `find` role-only scoring only for role-only queries

- **Decision:** If the query has content terms, an element that matches none of them is dropped, whatever its role. If the query has only role words, `find` returns every candidate with that role, also offscreen ones, with score 0.2 + 0.05 if interactive + 0.05 if in the viewport, no 0.3 cut, and no dedupe (the matches have no matched text to compare). A query with neither gives no match.
- **Alternatives:** The literal TSD-05 5.3 rule: role 0.2 + interactive 0.05 + viewport 0.05 reaches the 0.3 cut with no matched term.
- **Reason:** The product owner chose it on 2026-11-21. With the literal rule, `find "email field"` also returned the password textbox at 0.30, and `find "button"` dropped every offscreen button at 0.25.

## D-068: `find` matching details

- **Decision:** TSD-05 section 5 records the B-043 choices: the output name falls back to the direct text; the "visible text" field is the element's own direct text; tokens split on non-alphanumerics and match as whole tokens; a quoted phrase must appear in a row in one field, and its words are not role words; the `search` role word matches `searchbox` or a name containing "search"; "in the viewport" means the box overlaps it; dedupe keeps the descendant when both are interactive; the score is rounded to 6 decimals before the cut and shown with 2.
- **Alternatives:** Whole `textContent` as visible text, prefix matching, and "fully inside the viewport".
- **Reason:** The product owner accepted them on 2026-11-21. TSD-05 left them open. Whole `textContent` would make every large clickable wrapper match every query.

## D-069: Store a neutralized copy of the reference extension's session instructions

- **Decision:** `docs/reference/agent-session-instructions.md` holds the session instructions that a comparable proprietary extension injects into the agent session. The product name is replaced with "the reference extension" and the MCP tool prefix with `mcp__<server>__`. The rest of the text is unchanged. The file is a record, like `docs/SPEC.md`.
- **Alternatives:** Store the text verbatim with an exception to the clean-room rule. Store it outside the repository.
- **Reason:** The product owner chose it on 2026-11-21. The text helps when the server instructions and tool descriptions are written. The clean-room rule (PRD G4) bans proprietary names, so the copy removes them. A copy outside the repository breaks the self-contained project rule.

## D-070: Role and ARIA values from the page are cut and collapsed

- **Decision:** The content script collapses whitespace in the role and in each printed `aria-*` attribute value, and cuts the role at 40 characters and an `aria-*` value at 20. TSD-05 section 4.3 states the rule.
- **Alternatives:** Print only known tokens (`true`, `false`, `mixed`, digits) and drop other values.
- **Reason:** The product owner chose the fix on 2026-11-21, after the M4 code review. `getRole` returns the first token of the `role` attribute after splitting on spaces only, so a role or an `aria-level` value with a newline let a page forge extra `[ref_N]` lines in `read_page`, `find`, and `form_input` output. Names, values, and hrefs already went through the same cut.

## D-071: Template tooling on the Debian image, without uv

- **Decision:** The project takes the claude-template tooling: the writing and co-author hooks, the skills, the `search` subagent, `.editorconfig`, `.gitattributes`, and the dev container changes. The image stays `typescript-node:22-trixie`. It adds `jq`, `bats`, `shellcheck`, and the Claude Code CLI. It does not add uv, the uv volumes, or `.venv`.
- **Alternatives:** The template Alpine image; keep uv as the template has it.
- **Reason:** The product owner chose it on 2026-11-21. Playwright and its Chromium build need glibc, and Alpine uses musl. The project has no Python code, so uv adds a binary and 3 volumes for no use. `editorconfig-checker` and `gh` are not added: Debian trixie has no `editorconfig-checker` package, and the project has no hosted remote (B-913).

## D-072: Claude Code config on a Docker volume

- **Decision:** `/home/node/.claude` is the Docker volume `claude-code-config-${devcontainerId}`, not a bind mount of the host `~/.claude`. `.devcontainer/post-create.sh` sets `bypassPermissions` in the user settings on the volume. `containerEnv` still passes `CLAUDE_CODE_OAUTH_TOKEN` from the host.
- **Alternatives:** Keep the bind mount and remove the bypass step; keep the bind mount and write bypass mode into the host settings.
- **Reason:** The product owner chose it on 2026-11-21. With the bind mount, the bypass step would change the host user settings for all host projects. Trade-off: the container does not share sessions, plugins, or user settings with the host. The token lets a new volume log in without `/login`.

## D-073: `node_modules` on a Docker volume

- **Decision:** The root `node_modules` is the Docker volume `node-modules-${devcontainerId}`. `.devcontainer/post-create.sh` gives it to the `node` user and runs `npm ci`.
- **Alternatives:** Keep `node_modules` in the bind mount from macOS.
- **Reason:** The product owner chose it on 2026-11-21. The packages are Linux builds, and the macOS host does not use them. File access on a volume is faster than on the bind mount. `packages/*/node_modules` hold only tool caches and stay in the bind mount. The build output in `packages/extension/dist` stays in the bind mount, so Chrome on the host can load it.

## D-074: A `Dialog open` result is not an error

- **Decision:** When a JavaScript dialog opens during a call, the result `Dialog open: <type> "<message>"` does not set `isError` (B-059).
- **Alternatives:** Set `isError: true`.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. The action ran, and the dialog is a normal page state that the agent answers with `handle_dialog`.

## D-075: `meta` and `cmd` are the same modifier

- **Decision:** The `modifiers` values `meta` and `cmd`, and the key aliases `cmd`, `command`, `meta`, `super`, and `win`, all give the CDP Meta modifier (bitmask 4) (B-051).
- **Alternatives:** Map `meta` to a different key on non-macOS platforms.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. TSD-06 section 3.1 already lists them as aliases. One meaning for each name keeps the parser and the tool description simple.

## D-076: An empty `text` for `key` and `type` is an error

- **Decision:** `computer` `key` and `type` with an empty `text` fail with `INVALID_ARGUMENT` (B-051).
- **Alternatives:** Accept an empty `text` as a call that does nothing.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. An empty `text` is almost always an agent error. A call that does nothing and reports success hides it.

## D-077: `ref` and `coordinate` together are an error

- **Decision:** A `computer` mouse action with both `ref` and `coordinate` fails with `INVALID_ARGUMENT` (B-052).
- **Alternatives:** Let `ref` win; let `coordinate` win.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. The two targets can point at different elements. An error makes the agent choose one.

## D-078: `duration` has no maximum in the schema

- **Decision:** The `computer` `duration` schema has a minimum of 0 and no maximum. The server clamps values above 30 to 30 s (B-053).
- **Alternatives:** Set a schema maximum of 30, which rejects larger values.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. TSD-02 says values above 30 are clamped, and test IN-17 sends `duration: 40`.

## D-079: `format` and `quality` on other actions are ignored

- **Decision:** `computer` ignores `format` and `quality` on actions other than `screenshot` and `zoom` (B-055).
- **Alternatives:** Fail with `INVALID_ARGUMENT`.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. These fields cannot change the result of other actions, so an extra value is not ambiguous. An error would fail calls for no gain.

## D-080: The zoom region must be ordered and inside the viewport

- **Decision:** `computer` `zoom` fails with `INVALID_ARGUMENT` unless `x0 < x1`, `y0 < y1`, and the region is fully inside the viewport in screenshot px (B-056).
- **Alternatives:** Clamp the region to the viewport; swap reversed corners.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. TSD-06 section 5.2 gives these rules. A clamped or swapped region would return an image of an area that the agent did not ask for.

## D-081: An empty `code` fails schema validation

- **Decision:** The `javascript_tool` `code` schema has a minimum length of 1 (B-057).
- **Alternatives:** Accept an empty `code` and return `undefined`.
- **Reason:** The product owner chose it on 2026-11-21, at the start of M5. The rule is the same as for an empty `url` (D-045).

## D-082: Debugger attach for `tabs.navigate` does not fail the call

- **Decision:** For `tabs.navigate`, gate step 7 tries to attach the debugger, but an attach failure does not fail the call. A tab marked `declined` stays declined, and the next other gated call returns `DEBUGGER_DETACHED` (B-050, TSD-04 sections 6 and 7).
- **Alternatives:** Fail `tabs.navigate` when the attach fails; skip the attach for `tabs.navigate`.
- **Reason:** `tabs.navigate` skips the URL checks on the current page, so the agent can leave a restricted page or the block page (D-047). Chrome refuses a debugger on some of these pages, so a failed attach would block the way out. Without any attach, a `beforeunload` dialog on the first call to a tab would not reach the extension (DL-3).
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-083: A dialog also resolves queued calls, and they do not run

- **Decision:** When a dialog opens, every gated call in the tab queue resolves with the dialog, also the calls that did not start. A call that did not start does not run later. The queue does not wait for the abandoned call (B-059, TSD-04 section 8).
- **Alternatives:** Resolve only the running call, and let the queued calls fail with `DIALOG_OPEN` when they start.
- **Reason:** SDD section 4.6 says that any pending call on the tab resolves at once. If a queued call ran after the agent answered the dialog, it would do an action that the agent saw as not done. If the queue waited for the abandoned call, a `navigate` interrupted by `beforeunload` would block the tab until its timeout.
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-084: A file chooser result is not an error

- **Decision:** When a file chooser opens during a call, the result is `{ fileChooser: { note } }`, and the server returns the note without `isError` (B-059, TSD-03 section 3.3).
- **Alternatives:** Return an error code with the note as the message.
- **Reason:** The action ran, as for a dialog (D-074). The note tells the agent the next step: `upload_image`. The error model has no code for this event.
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-085: A screenshot activates the target tab in its own window

- **Decision:** If the target tab of `screenshot` or `zoom` is not active, the extension activates it in the window that holds it. The window is the agent window or a popup window of an MCP tab (D-030). The window is not focused or raised. This extends D-024.
- **Alternatives:** Return an error for an inactive tab outside the agent window.
- **Reason:** The product owner chose it on 2026-11-21, during M5. `captureVisibleTab` captures only the active tab of a window.

## D-086: Wait for the debugging infobar after the first attach

- **Decision:** After a debugger attach while no other tab has a debugger session, the extension waits until the tab height from `chrome.tabs.get` changes, for at most 1000 ms. Then the call continues.
- **Alternatives:** Do nothing and check it manually; launch Chromium with `--silent-debugger-extension-api` (not possible for the Chrome of the user); a cap of 500 ms or 2000 ms.
- **Reason:** The product owner chose it on 2026-11-21, during M5. In Chromium the infobar appears about 300 ms after the first attach and makes the viewport about 55 CSS px shorter. A screenshot taken before that has an old viewport size and can have an old scale. Trade-off: up to 1 s more on the first gated call of a debugging session. The cap is an estimate, about 3 times the measured delay.

## D-087: A `javascript_tool` timeout cannot stop code after an `await`

Superseded by [D-089](#d-089-navigate-crashes-a-renderer-that-a-timed-out-javascript_tool-call-blocks).

- **Decision:** The CDP `timeout` stops synchronous code. Code that runs after an `await` is not stopped: the call returns `TIMEOUT` with a hint to reload the tab with `navigate` `reload`. IN-18 tests the synchronous case.
- **Alternatives:** Reload the tab automatically on a timeout; keep it open.
- **Reason:** The product owner chose it on 2026-11-21, during M5. Chromium refuses `Runtime.terminateExecution` and `Debugger.resume { terminateOnResume }` from an extension ("not allowed for untrusted clients"). Verified in Chromium 1255 with Playwright 1.65.1. An automatic reload would lose page state, and it is not verified that a reload works on a busy page.

## D-088: `javascript_tool` output for objects names the class

- **Decision:** For an object result, the `type:` line is the CDP `className`, and the value is the CDP `description`. `document.body` gives `type: HTMLBodyElement` and then `body`.
- **Alternatives:** The `type:` line is the CDP subtype (`node`), and the value is the class name only.
- **Reason:** The product owner chose it on 2026-11-21, during M5. Chromium gives `description: "body"` and `className: "HTMLBodyElement"` for `document.body`, so the TSD example was wrong. The description keeps the id and class detail, for example `button#submit.primary`.

## D-089: `navigate` crashes a renderer that a timed-out `javascript_tool` call blocks

- **Decision:** The CDP `timeout` stops synchronous code. Code that runs after an `await` is not stopped, and the call returns `TIMEOUT` with a hint to reload the tab with `navigate` `reload`. If a `js.evaluate` on the tab timed out and its `Runtime.evaluate` has not returned, `navigate` sends CDP `Page.crash`, then waits for the CDP event `Inspector.targetCrashed` or the `Page.crash` reply, at most until the end of its `timeoutMs`, then navigates. Chromium answers `Page.crash` only when the next navigation starts. A navigation that starts before the crash ends with an error, and the page does not load. The tab id, the MCP group, and the debugger session stay.
- **Alternatives:** Change the hint only (open a new tab and ask the user to close the blocked tab); add a tool that closes a tab; crash and reload automatically on the `TIMEOUT`.
- **Reason:** The product owner chose it on 2026-11-22, during M5. Chromium refuses `Runtime.terminateExecution` from an extension (D-087). A reload or a same-site navigation uses the blocked renderer and does not finish. `Page.crash` is allowed for extensions and frees the tab: the reload took 88 ms in Chromium 1255 (B-099). Trade-offs: the crash stops all pages in that renderer process, and the tab shows the crash page until the reload. Not verified in Chrome on macOS; the M5 manual check covers it.

## D-090: The extension holds requests during the `serverProof` check

- **Decision:** A server request that arrives after the `hello` result, while the extension checks the `serverProof` of the same socket, waits for the check. If the check passes, the request runs. If it fails, the socket closes with 1008 and the request gets no answer. A request before the `hello` result still gets -32600.
- **Alternatives:** The server retries a request that got -32600 "Hello is not complete".
- **Reason:** The product owner chose it on 2026-11-22, during M5. The server counts the bridge as ready when it sends the `hello` result, so a waiting tool call can arrive before the check ends and fail with `INTERNAL` (B-098). The extension still runs no request before the check passes (D-040). A retry in the server would conflict with TSD-01 section 9, which says that requests are not retried automatically.

## D-091: The gate reloads a discarded tab before the debugger attach

- **Decision:** If `chrome.tabs.get` gives `discarded: true` for the target tab, the gate reloads the tab before the debugger attach. `navigate` does not attach for a discarded tab, so its own load wakes the tab.
- **Alternatives:** Fail with a new error code and a hint to run `navigate` `reload`; stop waiting for the CDP domain commands in the attach (TSD-04 section 7).
- **Reason:** The product owner chose it on 2026-11-22, during M5. On a discarded tab, `chrome.debugger.attach` works, but no CDP command gets an answer until the tab loads, so every tool call on the tab waited until its timeout (B-100, Chromium 1255). Chrome also reloads a discarded tab when the user clicks it. The page state is already lost when Chrome discards the tab.

## D-092: EX-4 allows 35 s for the reconnect

- **Decision:** Test EX-4 passes when the extension reconnects within 35 s after its service worker stops: the 30 s keep-alive alarm period, plus 5 s for the restart and the connection.
- **Alternatives:** 32 s; keep 30 s and record the test as unstable.
- **Reason:** The product owner chose it on 2026-11-22, during M5. Only the keep-alive alarm starts a stopped service worker, and 30 s is the shortest alarm period in Chrome 120 and later (NFR-7). With a 30 s limit, one run failed at 30004 ms.

## D-093: Capture of an agent window that macOS does not paint

- **Decision:** Each `captureVisibleTab` call has a time limit of 2000 ms, so one hung call does not hold the global capture queue. When `captureVisibleTab` fails or passes the limit, the extension captures with CDP `Page.captureScreenshot` and the same scaling. The CDP path has the same time limit. The M5 manual check verifies the CDP path on another Space and on a covered window after the debugging infobar appears. The 2000 ms limit is an estimate: a normal capture takes less than 200 ms in Chromium.
- **Question:** How does `capture.screenshot` get a current image when macOS does not paint the agent window?
- **Facts:** The M5 manual check on 2026-11-22 used Chrome 158.0.8127.37 (arm64) with a static page:
  - With the agent window on another Space, `captureVisibleTab` fails at once with `image readback failed`. The agent window opened on another Space when `tabs_context_mcp` created it.
  - With the window covered on the same Space, captures work, also right after a click changed the page.
  - With the window covered, the first captures after the debugging infobar appears hang. Each call returns `TIMEOUT` after 10000 ms, and the global capture queue (TSD-06 section 5.3) holds every later capture. When the user uncovers the window, the next capture works at once.
  - The B-038 spike (D-053) passed on another Space with a page that showed a clock with seconds. A page that paints all the time probably gives Chrome a new frame. This is not verified.
- **Options:**
  - CDP `Page.captureScreenshot { fromSurface: true }` for the agent window, the alternative in D-053.
  - A time limit on each `captureVisibleTab` call, so that one hung capture does not hold the queue, and a hint to show the agent window.
  - Create the agent window on the current Space, if Chrome allows it.
- **Alternatives:** CDP capture for every screenshot; a time limit and a hint to show the agent window, without CDP.
- **Reason:** The product owner chose it on 2026-11-22. `captureVisibleTab` reads the last frame of the window, and macOS paints no frames for a window that it does not show. CDP asks the renderer for a new frame. `captureVisibleTab` stays the first choice because it needs no debugger, so it works on pages with frames of other extensions (D-094) and while a dialog is open. An extension cannot choose the Space of a new window.

## D-094: Frames of other extensions end the debugger session

- **Decision:** An attach or a CDP command that Chrome refuses with "Cannot access a chrome-extension:// URL of different extension" gives the new error code `DEBUGGER_BLOCKED`. A command can get this refusal after a successful attach, when the frame loads later. Its hint says that another extension has a frame in the page, and asks the user to turn off that extension's inline menu for the site. `read_page`, `find`, `get_page_text`, `form_input`, and screenshots run without the debugger when the attach fails, as `navigate` does (D-082). Only the actions that need CDP fail.
- **Question:** What does the extension do when another extension puts a frame into an MCP tab?
- **Facts:** In the M5 manual check on 2026-11-22, a click into a text field made 1Password (8.12.46.29) add its frame to the page. During the next `type` call, Chrome ended the debugger session (`Detached while handling command`). Each later attach failed with `Cannot access a chrome-extension:// URL of different extension`, which the extension maps to `RESTRICTED_URL` with the hint "Navigate to a normal page". With 1Password off, the same steps worked.
- **Options:**
  - A separate error code and hint that name the cause and tell the user to turn off the other extension for the site.
  - Attach only for the calls that need CDP, so that DOM tools still work.
  - Record the limit in the README and make no code change.
- **Alternatives:** The new error code only; a README note only.
- **Reason:** The product owner chose it on 2026-11-22. Chrome does not let an extension debug a page that holds a frame of another extension, so no code can avoid the failure. Password managers are common. The DOM tools and screenshots need no CDP, so they keep working. Trade-off: those calls do not see a dialog that opens during them (D-026) while the debugger is not attached.

## D-095: Screenshots do not attach the debugger on their own

- **Decision:** `capture.screenshot` and `capture.zoom` do not attach the debugger in the gate, and they do not use up the one `DEBUGGER_DETACHED` result after the user cancels the infobar. They use the debugger only for the CDP fallback of D-093, and only if an attach is possible.
- **Alternatives:** Keep the gate attach for screenshots, and document that a screenshot can return `DEBUGGER_DETACHED`.
- **Reason:** The product owner chose it on 2026-11-22, after the M5 manual check (B-103). A screenshot only reads the page. After the user cancelled the infobar, a screenshot returned `DEBUGGER_DETACHED` and no image, and the next CDP action then attached without the warning.

## D-096: The `javascript_tool` timer uses the remaining time

- **Decision:** The extension timer for `js.evaluate` runs for `timeoutMs` minus the time since the call arrived at the extension: the wait in the tab queue, the gate, the reload of a discarded tab, and the attach with its infobar wait. If no time is left, the call returns `TIMEOUT` and does not evaluate the code.
- **Alternatives:** Keep the timer at the full `timeoutMs` from the start of the handler, and write the gap into TSD-06 section 6.
- **Reason:** The product owner chose it on 2026-11-22, after the M5 code review. With the full `timeoutMs`, page code could start after the server had already returned `TIMEOUT`, and change the page after the agent saw the failure. D-051 has the same rule for queued calls, and `navigate` already uses the remaining time.

## D-097: A `javascript_tool` result that is not ready at the deadline gives `TIMEOUT`

- **Decision:** The `js.evaluate` timer (D-096) also limits the mapping of the result (TSD-06 section 6, steps 2-5). If `Runtime.evaluate` returned before the timer fires, but the mapping has not finished, the call returns `TIMEOUT` with the message "The code finished, but its result was not ready within <timeoutMs> ms." The tab is not marked as stuck (D-089).
- **Alternatives:** Return the result when the mapping ends, after the deadline.
- **Reason:** The product owner accepted it on 2026-11-22. The server stops its wait at `timeoutMs` + 2 s, so a late result can arrive after the server has returned `TIMEOUT`. The message tells the agent that the code ran, so the agent does not run it again. The renderer is not blocked, because `Runtime.evaluate` returned, so `navigate` must not crash it.

## D-098: `maxBodyBytes: 0` means no body

- **Decision:** In `read_network_requests`, `maxBodyBytes: 0` truncates each body to 0 bytes. With `includeBodies: true`, the output shows only the body marker with the full size, for example `<body omitted, 3120 bytes>` (B-061).
- **Alternatives:** 0 means no limit for each body. The 40000-character tool output cap still applies.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M6. A byte limit of 0 has this meaning in usual use. The schema maximum of 1000000 stays the only upper limit, so the schema has no special value.

## D-099: `networkidle` without a debugger session waits for `load`

- **Decision:** If `navigate` with `waitUntil: "networkidle"` runs on a tab without a debugger session, it waits for `load` only and returns `waited: "load"`. This occurs when the user cancelled the infobar, when Chrome refuses the debugger (`DEBUGGER_BLOCKED`, D-094), or on a page that refuses a debugger (B-062).
- **Alternatives:** Fail with the debugger error; wait for `load` and then 500 ms, and report `networkidle`.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M6. The in-flight count (TSD-07 section 3.4) needs the CDP `Network` events. `navigate` must work without a debugger session, so the agent can leave a blocked page (D-082). The `waited` value tells the agent that network idle was not checked.

## D-100: A command that ends with the debugger session gives `DEBUGGER_DETACHED`

- **Decision:** If a CDP command fails because Chrome ended the debugger session during the command (`Detached while handling command`), the call returns `DEBUGGER_DETACHED`. The hint says that the action may have run, and that the agent must examine the page before it repeats the action. This result uses up the one `DEBUGGER_DETACHED` result of the `declined` mark (TSD-04 section 7), so the next gated call attaches again. If a frame of another extension ended the session, that attach gives `DEBUGGER_BLOCKED` with its own hint. The extension does not attach again to find the cause (B-106). A tab that closes during the command also gives this result, because Chrome gives the same error text. The next call on the closed tab gets `TAB_NOT_FOUND` from gate step 1. The product owner confirmed this on 2026-11-22.
- **Alternatives:** Attach again at once to find the cause: a refusal gives `DEBUGGER_BLOCKED`, a success gives `DEBUGGER_DETACHED`.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M6. The `onDetach` reason is only `target_closed` or `canceled_by_user`, so it cannot identify a frame of another extension. An attach after a user cancel would show the infobar again without a request from the user. In the M5 manual check, `type` inserted its text and then returned `INTERNAL`, so an agent could insert the text two times.

## D-101: Console times are UTC

- **Decision:** `read_console_messages` formats the `[HH:MM:SS.mmm]` time of each entry in UTC. The header line says `times in UTC` (B-060).
- **Alternatives:** Format in the local time of the Mac. The extension sends its UTC offset in the `console.read` result.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M6. The server formats the lines in the container, which has no information about the time zone of the Mac. UTC needs no protocol field, and the server log also uses UTC.

## D-102: Console and network output show the page URL when it changes

- **Decision:** In the output of `read_console_messages` and `read_network_requests`, the server writes the line `page: <url>` before the first entry, and before each entry whose `pageUrl` differs from the entry before it. The entry line formats of TSD-07 do not change (B-060, B-061).
- **Alternatives:** Do not show `pageUrl`; add the page URL to each entry line.
- **Reason:** The product owner chose it on 2026-11-22, during M6. The buffers stay after a navigation (TSD-07 section 1), so the agent must see which page logged an entry or sent a request. One line for each change of page uses less of the 40000-character output cap than a URL on each line.

## D-103: The truncation marker unit `bytes` for network bodies

- **Decision:** A body that `maxBodyBytes` cuts in `read_network_requests` ends with `[truncated: <n> more bytes; use a larger maxBodyBytes]`. TSD-02 section 1 adds `bytes` to the units of the one marker format (B-061).
- **Alternatives:** A second marker format for bodies; the unit `characters`, which gives a wrong count for text that is not ASCII.
- **Reason:** `maxBodyBytes` counts UTF-8 bytes (TSD-07 section 3.3), so the marker must count the same unit. One marker format for all tools stays.
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-104: The benchmark is a TypeScript file in `e2e/` that Node runs directly

- **Decision:** The benchmark (B-064) is `e2e/bench.ts`. It uses the E2E harness to start Playwright Chromium, the extension, and the servers. The root script `bench` runs it with `node --import ./e2e/ts-loader.mjs e2e/bench.ts`. Node 22 removes the TypeScript types. `e2e/ts-loader.mjs` maps the `./name.js` imports to `./name.ts`. The `mcp-server` workspace has no `bench` script.
- **Alternatives:** A script in `packages/mcp-server`, which cannot use the harness without a copy of it; an esbuild bundle, which breaks the harness paths that come from `import.meta.url`; a `tsx` dependency; a Playwright test file, which cannot take the `--real` argument.
- **Reason:** One harness for the E2E tests and the benchmark. No new dependency. The `e2e/` TypeScript project typechecks the file.
- **Review:** The product owner accepted it on 2026-11-25 (B-095).

## D-105: `clear` keeps the network requests that are still pending

- **Decision:** `read_network_requests` with `clear: true` removes only the requests that finished or failed. A request that is still pending stays in the buffer. The next read shows it again, with its result if it ended (B-061).
- **Alternatives:** `clear` removes all requests, also the pending ones, and TSD-07 states that their results are lost.
- **Reason:** The product owner chose it on 2026-11-22, after the M6 code review. A read shows a pending request with `…` for the status and the duration. If `clear` removed it, its later events would find no entry, and the agent would never see the result.

## D-106: Iframe document requests do not hold `networkidle`

Superseded by [D-108](#d-108-iframe-document-requests-count-until-their-response).

- **Decision:** The in-flight count (TSD-07 section 3.4) does not count a `Document` request of an iframe. In the network buffer, such a request counts as ended when its response arrives: `clear` removes it (D-105), and the output shows its status. If `loadingFinished` arrives later, the entry gets its duration and size. The requests that a cross-site iframe makes stay invisible, and TSD-07 states this limit.
- **Alternatives:** Only a backlog task, and `networkidle` ends at `timeoutMs` on pages with a cross-site iframe; attach to the iframe targets with `Target.setAutoAttach` to capture their requests (a larger change to the debugger manager).
- **Reason:** The product owner chose it on 2026-11-22, after the M6 code review. In Chromium 1255, a tab debugger session gets the response of a cross-site iframe's document request but no `loadingFinished`, because the iframe runs in another process. Thus `navigate` with `networkidle` ended at `timeoutMs` (default 30 s) on any page with a cross-site iframe, for example an advertisement or a video. The main-frame `onCompleted` already waits for the iframes to load.

## D-107: A connection attempt has a 10 s deadline, and each worker start checks the keep-alive alarm

- **Decision:** If the extension has not verified the `hello` result of a socket within 10 s after it created the socket, it closes the socket. The attempt counts as a failure, and the backoff continues (TSD-01 section 7). At each service worker start, the extension creates the keep-alive alarm if it does not exist (TSD-04 section 3.1). The 10 s value is an estimate: a handshake through the local port forward takes less than 1 s (B-112).
- **Alternatives:** The deadline only; the 30 s alarm closes an attempt that is older than 30 s (recovery in up to 60 s); a test of the VS Code host forward before the decision.
- **Reason:** The product owner chose it on 2026-11-22, after the M6 manual check. After the benchmark servers stopped, the extension did not connect again for more than 60 s, until the user opened the popup. An attempt has no time limit, and the alarm, the backoff, and the popup do nothing while an attempt exists. A stand-in for the port forward that keeps the socket open reproduced this in the container. That the VS Code host forward does the same is not verified. Chrome documents that alarms can be lost, so the check at the worker start covers the other possible cause.

## D-108: Iframe document requests count until their response

- **Decision:** A `Document` request of an iframe counts in the in-flight count (TSD-07 section 3.4) until its response arrives. Then it leaves the count. In the network buffer, it counts as ended when its response arrives: `clear` removes it (D-105), and the output shows its status. If `loadingFinished` arrives later, the entry gets its duration and size. The requests that a cross-site iframe makes stay invisible, and TSD-07 states this limit. This replaces D-106 (B-109).
- **Alternatives:** Keep D-106, which does not count iframe document requests at all, and state its trade-off.
- **Reason:** The product owner chose it on 2026-11-22, after the review of B-109. Under D-106, a same-site iframe that a page adds after the load could end `networkidle` while its document still loaded. A cross-site iframe's document request gets its response but no `loadingFinished` (Chromium 1255), so the rule still stops it from holding `networkidle` until `timeoutMs`. The count and the buffer use the same rule.

## D-109: The connection failure count resets only on a verified `hello`

- **Decision:** The extension resets the count of failed connection attempts only when it verifies the `hello` result, not when the socket opens. Thus 3 attempts that end at the D-107 deadline after the socket opened also show the popup hint "Cannot connect" (TSD-01 section 7). This extends D-107 (B-112).
- **Alternatives:** Keep the reset at `open`, and state that the 3-failure rule counts only attempts that fail before `open`.
- **Reason:** The product owner chose it on 2026-11-22, after the review of B-112. A server or a port forward that accepts the upgrade but never answers `hello` made the extension fail every 10 s with no hint, so the user could not see why the badge stayed `OFF`.

## D-110: `upload_image` infers a missing `mimeType`

- **Decision:** With `base64`, `mimeType` is optional. If it is missing, the server takes the type from the extension of `filename`. Without a `filename`, it detects PNG, JPEG, GIF, or WebP from the first bytes of the decoded data. If both fail, the call fails with `INVALID_ARGUMENT` and asks for `mimeType` (B-070).
- **Alternatives:** `mimeType` is required with `base64`; a missing `mimeType` gives a file with an empty type and the name `upload.bin`.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M7. Agents usually upload images, so most calls need no `mimeType`. The default filename `upload.<ext>` (TSD-02 section 3.9) needs a known type.

## D-111: `gif_creator` filenames are strict basenames that end in `.gif`

- **Decision:** The `filename` of `gif_creator` `export` has 1-100 characters from `A-Z`, `a-z`, `0-9`, `.`, `_`, and `-`. It does not start with `.`, and it ends in `.gif` (any case). Any other value fails with `INVALID_ARGUMENT` (B-071).
- **Alternatives:** Keep only the last path segment of any string and add `.gif` if it is missing; allow relative subfolders and reject a path that leaves `recordings/`.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M7. A name without path separators cannot leave `<data dir>/recordings/`. The file has the name that the agent asked for, or the call fails.

## D-112: `gif_creator` export replaces an existing file

- **Decision:** If `<data dir>/recordings/<filename>` exists, `export` replaces it, and the output says that it replaced an existing file (B-071).
- **Alternatives:** Fail with `INVALID_ARGUMENT` and name the existing file.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M7. An agent that exports again after more actions gets the new GIF under the same name. The default name has a timestamp, so it rarely matches an existing file.

## D-113: `gif_creator` export during a recording keeps the recording

- **Decision:** `export` while a recording runs writes the frames captured so far. The recording continues, and a later `export` also includes the later frames (B-071).
- **Alternatives:** Fail with `INVALID_ARGUMENT` until `stop_recording`; stop the recording, then export.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M7. The agent can save an intermediate GIF without a restart of the recording, which would clear the frames (TSD-02 section 3.14).

## D-114: `gif_creator` export does not upscale frames

- **Decision:** The export width is the smaller of `width` and the width of the recorded frames. The output gives the real size (B-071).
- **Alternatives:** Resize each frame to exactly `width`, also above the frame size.
- **Reason:** The product owner chose it on 2026-11-22, at the start of M7. An upscaled frame has no more detail, and it makes the file larger. GF-1 requires a file under 5 MiB.

## D-115: `upload_image` input and drag events are composed

- **Decision:** The content script dispatches the synthetic `input`, `dragenter`, `dragover`, and `drop` events of `upload_image` with `composed: true` and `bubbles: true`. The `change` event has `bubbles: true` only (B-070, TSD-05 section 8).
- **Alternatives:** Keep `bubbles: true` only on all events; also set `composed: true` on `change`.
- **Reason:** The product owner chose it on 2026-11-23, after the M7 code review. Without `composed`, a drop on an element in a shadow root does not reach a listener on the shadow host or on the document. Chrome dispatches native `input` and drag events as composed, and native `change` as not composed. The synthetic events then behave as the native events do.

## D-116: GIF palette from RGB444 bins

- **Decision:** The GIF export builds its palette with `gifenc` `quantize(…, 256, { format: "rgb444" })`, from at most 250000 sample pixels (B-116, TSD-03 section 5). The palette has 256 colors, chosen from 4096 RGB444 color bins. `applyPalette` maps each pixel to the nearest palette color with an RGB565 lookup (65536 bins).
- **Alternatives:** Run `quantize` in a `worker_thread` with the full RGB565 bins; keep the event-loop block and leave B-116 open.
- **Reason:** The product owner chose it on 2026-11-23, after the second M7 code review. With RGB565 bins, `quantize` blocked the server event loop for up to 2.5 s on 8 frames of JPEG noise at 1280 × 800 px, and a bridge request that runs at the same time can then return `TIMEOUT`. With RGB444 bins, the measured block was 24-166 ms. Trade-off: color gradients are a little coarser. The RGB565 lookup halves the text error: on text on white, the mean channel error (0-255) was 2.08 with RGB565 for both steps, 6.18 with RGB444 for both, and 3.43 with an RGB444 palette and an RGB565 lookup. The longest `applyPalette` call was 30 ms on a 1280 × 800 px frame. A worker thread keeps the full palette quality, but adds a second execution context to the server.

## D-117: Shortcut parameters and placeholders are strict

- **Decision:** Rules for the `Shortcut` schema (B-080, TSD-02 sections 3.16 and 3.17):
  - `required` is `false` when it is missing. A parameter with `required: true` and a `default` fails `shortcuts_save` with `INVALID_ARGUMENT`.
  - Each `{{x}}` placeholder in the step `args` must be the name of a declared parameter or `tabId`. Else `shortcuts_save` fails with `INVALID_ARGUMENT`.
  - `tabId` is a reserved name. A declared parameter with the name `tabId` fails `shortcuts_save`. The `tabId` argument of `shortcuts_execute` gives the value of `{{tabId}}`.
  - `shortcuts_execute` checks the parameters before step 1. These conditions fail with `INVALID_ARGUMENT` that names the parameter: a required parameter is missing; `params` has a name that is not declared; a placeholder that a step uses has no value. A placeholder has no value when its parameter is optional, has no `default`, and is not in `params`, or when it is `{{tabId}}` and the call has no `tabId`.
- **Alternatives:** The same rules, but `tabId` can be a declared parameter and `params.tabId` is rejected; lenient rules, where an undeclared placeholder takes its value from `params` and a placeholder with no value becomes an empty string.
- **Reason:** The product owner chose it on 2026-11-23, at the start of M8. A mistyped placeholder fails at save, not later during a run. A run with a missing value fails before step 1, so no step runs with an empty or wrong value.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-118: Length limits of `update_plan`

- **Decision:** The `update_plan` schema has these limits (B-084, TSD-02 section 3.18): `title` has 1-200 characters; `steps` has 1-50 items; each step `description` has 1-500 characters; `domains` has 0-20 items; each domain has 1-253 characters. A value outside a limit fails schema validation.
- **Alternatives:** The same limits with 0-50 steps, so that `steps: []` clears the plan; larger limits (`title` 500, 200 steps with descriptions of 2000 characters, 100 domains).
- **Reason:** The product owner chose it on 2026-11-23, at the start of M8. The step limit is the same as the shortcut step limit (1-50). The limits keep the plan readable in the 360 px popup. A DNS name has at most 253 characters.

## D-119: Duplicate shortcut parameter names fail

- **Decision:** A shortcut that declares the same parameter name two or more times fails validation with `INVALID_ARGUMENT` and the message `parameter <name> is declared twice` (B-080, TSD-02 section 3.17). The rule applies to `shortcuts_save` and to the options page, because both use `validateShortcut` in `packages/shared`. This extends D-117.
- **Alternatives:** Also limit parameter names to a pattern, which changes the `Shortcut` schema; allow duplicates, and the last declaration wins.
- **Reason:** The product owner chose it on 2026-11-23, after the B-080 work. With duplicates, the `required` and `default` values of the first declaration had no effect, and no message told the author.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-120: An unknown shortcut id fails

- **Decision:** `shortcuts_execute { id }` and `shortcuts_save { deleteId }` with an id that no stored shortcut has fail with `INVALID_ARGUMENT` and the message `no shortcut with id <id>`. The hint tells the agent to call `shortcuts_list` (B-081, B-082, TSD-02 sections 3.16 and 3.17).
- **Alternatives:** `execute` fails, but `deleteId` of an unknown id succeeds, and the output says that nothing was deleted.
- **Reason:** The product owner chose it on 2026-11-23, before B-081. The agent sees a wrong id at once, also for a delete.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-121: `shortcuts_save` with an existing id replaces the shortcut

- **Decision:** `shortcuts_save { shortcut }` with the id of a stored shortcut replaces that shortcut. The output says that it replaced an existing shortcut (B-081, TSD-02 section 3.17).
- **Alternatives:** Fail with `INVALID_ARGUMENT` (`shortcut <id> exists`), so the agent must delete it first.
- **Reason:** The product owner chose it on 2026-11-23, before B-081. D-005 makes `shortcuts_save` the tool for create, update, and delete, and it has no other update path. D-112 uses the same rule for GIF files.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-122: `shortcuts_list` output has a fixed 80000-character cap

- **Decision:** `shortcuts_list` cuts its output at 80000 characters, at the end of a whole line. It then adds the shared marker `[truncated: <n> more entries; delete unused shortcuts with shortcuts_save deleteId]`, where `<n>` is the number of shortcuts not shown (B-081, TSD-02 sections 1 and 3.15). The schema does not change.
- **Alternatives:** No cap, with an exception in TSD-02 section 1; a new `limit` parameter.
- **Reason:** The product owner chose it on 2026-11-24, after the B-081 work. TSD-02 section 1 caps the text of each tool at 80000 characters. The tool has no `limit` or `max_chars` parameter, and a shortcut list is usually short, so a fixed cap is sufficient.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-123: A dialog stops a shortcut run; a file chooser does not

- **Decision:** In `shortcuts_execute` (B-082, TSD-03 section 6, TSD-02 section 3.16):
  - A step that returns a `dialog` interruption stops the run. The step line is `<n> <tool> dialog <type> "<message>"`, and the output adds the hint to use `computer` `handle_dialog`. Later steps do not run. The result does not set `isError`, as D-074 says for the dialog result of a single tool.
  - A step that returns a `fileChooser` interruption does not stop the run. The step line has the note, and the next step runs.
- **Alternatives:** Both interruptions stop the run; both continue, and the next step after a dialog fails with `DIALOG_OPEN`.
- **Reason:** The product owner chose it on 2026-11-24, before B-082. After a dialog, each later step fails with `DIALOG_OPEN`, so the agent must answer the dialog first. After a file chooser, the next step is usually `upload_image`, which needs no other action.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-124: Save-time sample search also checks the cross-field rules

- **Decision:** When `validateShortcut` replaces a placeholder with a sample value (TSD-02 section 3.17), it accepts a set of samples only if the tool schema and `checkToolArgs` both pass. For a placeholder in an enum field, it tries each enum value. If no sample passes, it reports the errors of the first sample. The search has a fixed bound, so a shortcut with many placeholders cannot block the server (B-080, review of B-080 and B-081).
- **Alternatives:** Skip `checkToolArgs` at save when a placeholder is in a field that a cross-field rule reads, and let the runner check at run time; keep the first value that the schema accepts, and document the false rejects.
- **Reason:** The product owner chose it on 2026-11-25, after the code review of B-080 and B-081. With the first enum value as the sample, `computer` `action: "{{a}}"` failed with `computer action screenshot needs tabId`, an action that the author did not write. The new search rejects a step only when no value of the placeholder can pass.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-125: `shortcuts_execute` output: skipped steps, hints, images, cancel

- **Decision:** The `shortcuts_execute` output (B-082, TSD-02 section 3.16):
  - A step that did not run has no line.
  - An error step line is followed by a line `Hint: <hint>`.
  - If the last step returns an image, the output adds the content of that step after the step lines: the image and its metadata text. Images of earlier steps are not included.
  - If the MCP request is cancelled, no more steps run. The output adds `cancelled before step <n>`, and the result sets `isError`.
- **Alternatives:** List each step that did not run as `<n> <tool> not run`; no hint line, so each step has exactly one line.
- **Reason:** The product owner chose it on 2026-11-25, after the B-082 work. The output stays short, and the last line names the step that stopped the run (MS-5). The hint line gives the next action, as the error format of TSD-02 section 1 does.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-126: Options page: import merges all or nothing, export is a plain array, delete asks first

- **Decision:** On the options page (B-083, TSD-04 section 12):
  - Export writes `shortcuts.json`: a JSON array of `Shortcut` objects in storage order, with a 2-space indent. Import reads the same format.
  - Import validates each shortcut in the file with `validateShortcut`. If one or more fail, it imports nothing and shows each error with the index and the id of the shortcut. If all pass, it saves each one. A shortcut with a stored id replaces the stored one (D-121). Other stored shortcuts stay.
  - Delete shows a `confirm()` dialog that names the shortcut before it deletes it.
- **Alternatives:** Import replaces the whole stored list; import saves the valid shortcuts and lists the others. A versioned export object (`{ "version": 1, "shortcuts": [...] }`). Delete with no confirmation.
- **Reason:** The product owner chose it on 2026-11-25, before B-083. An import with an error changes nothing, so the user can correct the file and import it again. The export array has the same objects that `shortcuts_save` takes. A delete cannot be undone, except from an earlier export.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-127: `update_plan` domain classes and output

- **Decision:** (B-084, TSD-02 section 3.18, TSD-04 section 11)
  - Each plan domain is `rejected` (fails validation), `allowed` (the mode is `all`, or one allowlist pattern matches every URL of the domain pattern), or `blocked`.
  - The server finds the rejected domains itself with `validatePattern`. The `plan.set` result keeps its one field `blockedDomains` (TSD-01 section 5.2).
  - The output is a checklist with the marks `[ ]`, `[~]`, `[x]`, and `[-]`, then the domain lines of TSD-02 section 3.18. Without a `plan.set`, the output says that the popup does not show the plan and that the domain check did not run.
  - A failed `plan.set` fails the tool with the bridge error (TSD-03 section 3.3). The server does not send a stored plan again after a later takeover.
  - The popup has one Approve button for each blocked domain. It classifies the domains again from the current settings, so an approved domain is no longer blocked.
- **Alternatives:** In `all` mode, classify by the allowlist anyway; a `plan.set` result with all three classes; one Approve button for all blocked domains; on a failed `plan.set`, succeed with the not-sent text.
- **Reason:** The product owner accepted it on 2026-11-25, after the B-084 work. D-031 calls the domains that fail with `DOMAIN_NOT_ALLOWED` blocked. In `all` mode no domain fails, so a blocked domain would make the agent ask the user for an approval that has no effect. The same `validatePattern` runs in the server and in the extension, so the two give the same rejected set, and TSD-01 does not change. One button for each domain lets the user read the scope of each pattern before Approve.

## D-128: A shortcut step error without a code shows its first line

- **Decision:** In the `shortcuts_execute` output (TSD-02 section 3.16), the runner reads `<CODE>: ` at the start of an error result as a code only if `<CODE>` is in `ERROR_CODES`. An error result without such a code (today the exception of `javascript_tool`) gives the line `<n> <tool> error <first line of the text>`, cut to 200 characters. The next line is `Hint: The page code threw an exception. Run the step alone with javascript_tool to see the full stack.` No new error code is added. This extends D-125.
- **Alternatives:** Show the error as `INVALID_ARGUMENT` with its hint; show the whole exception text (up to 20000 characters) on one line.
- **Reason:** The product owner chose it on 2026-11-25, after the M8 code review. Before, a page exception showed as `error INTERNAL` with the whole stack and no hint line, and the agent read it as a server bug. A check against `ERROR_CODES` stops page text such as `NOT_FOUND: ...` from showing as a code.

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-129: The server keeps no plan state

- **Decision:** `update_plan` does not store the plan in the server. The extension stores the plan in `chrome.storage.session` key `plan` (TSD-04 section 4), and the popup reads it there. TSD-03 section 7 says this.
- **Alternatives:** Keep the plan in server memory, as TSD-03 section 7 said.
- **Reason:** The product owner chose it on 2026-11-25, after the M8 code review. D-127 says that the server does not send a stored plan again after a takeover, so no code read the plan in server memory.

## D-130: `type` warns when no editable page element has the focus

- **Decision:** Before `computer` `type` inserts text, the extension checks the focused element of the page. If no editable element has the focus, `type` still inserts the text and returns success. The result then adds a warning line that names the focused element, for example an iframe of another extension (B-110).
- **Alternatives:** Fail with an error code when no editable element has the focus; no code change, and a note in TSD-06 and README only.
- **Reason:** The product owner chose it on 2026-11-25, at the start of M9. In the M6 manual check, `type` reported 18 inserted characters while the field stayed empty, because the 1Password inline menu frame probably had the focus. A warning tells the agent to check the field. An error would block pages where text goes to a focused element that the check does not count as editable.

## D-131: The console buffer drops entries from extension contexts

- **Decision:** `read_console_messages` does not keep console messages and exceptions that come from the execution contexts of extensions: content script isolated worlds and `chrome-extension://` scripts (B-111, TSD-07).
- **Alternatives:** Keep the entries and mark each with the extension source; keep the entries with no change.
- **Reason:** The product owner chose it on 2026-11-25, at the start of M9. In the M6 manual check, the buffer showed messages of other extensions (Enkrypt, `ObjectMultiplex`). They are not page messages. The network buffer already drops the requests of extensions, so both buffers then follow one rule.

## D-132: An `upload_image` coordinate drop uses the deep hit test

- **Decision:** `upload_image` with a `coordinate` finds the drop target with the deep hit test of `geom.hitTest`, which goes into open shadow roots (B-117, TSD-05 section 8).
- **Alternatives:** Keep `document.elementFromPoint`, and document that a coordinate drop targets the shadow host.
- **Reason:** The product owner chose it on 2026-11-25, at the start of M9. `elementFromPoint` stops at the shadow host, so a drop zone that listens inside an open shadow root does not get the drop, and the output names the host. Clicks and `ref` drops already reach the inner element, and the drop events are composed (D-115).

## D-133: Length limits in the shortcut schema

- **Decision:** `ShortcutSchema` has these limits (B-118, TSD-02): `name` has 1-100 characters; `description` has at most 1000 characters; `params` has at most 20 items; each parameter `name` has 1-64 characters; each parameter `description` has at most 500 characters. A value outside a limit fails schema validation.
- **Alternatives:** No schema change, and `shortcuts_list` skips a line that does not fit in the 80000-character cap (D-122) and shows the later shortcuts; both the limits and the skip rule.
- **Reason:** The product owner chose it on 2026-11-25, at the start of M9. Without limits, one shortcut with a description of about 80000 characters hides itself and all later shortcuts, so the agent cannot see their ids to delete them. With the limits, one line has at most about 12000 characters (an estimate), so each line fits. The style is the same as the `update_plan` limits (D-118).
**Superseded by D-138.** A parameter `default` had no length limit, so one long default still hid later shortcuts.

## D-134: An entry or request counts as from an extension only when all its stack frames are extension frames

- **Decision:** The console buffer and the network buffer use one stack rule (B-111, TSD-07). A console entry, an exception, or a request counts as from an extension, and the buffer drops it, when every frame of its stack (or initiator stack) has a `chrome-extension:` URL. The console buffer also drops each entry from an extension execution context (D-131).
- **Alternatives:** The top frame decides in both buffers; the console buffer uses all frames and the network buffer keeps the top frame.
- **Reason:** The product owner chose it on 2026-11-25, after the B-111 work. Some extensions wrap `console` or `fetch` in the main world, for example React DevTools. With a top-frame rule, their frame is on top of each page call, so the buffers would hide page messages and page requests. The cost: an extension listener that page code calls synchronously still shows, because its stack also has a page frame.

## D-135: Soak test: unrecovered failures and the stop schedule

- **Decision:** The soak script (B-092) counts failures as follows:
  - A failure is a result with `isError` or a thrown client error.
  - A failure with the code `NOT_CONNECTED`, `TIMEOUT`, or `BRIDGE_TAKEN_OVER`, or a client timeout, is recovered if a call of either client succeeds within 60 s after the start of the failed call. Else it is unrecovered.
  - A failure with any other code is unrecovered at once.
  - After the planned end, the script continues the 10 s calls until the first success or for 60 s, so a late failure also gets a result.
  - The script tells the user to stop the service worker at 2.5 min, 7.5 min, 12.5 min, and then each 5 min. The client switches are at each 10 min, so no stop falls on a switch.
- **Alternatives:** Only a later success of the same client recovers a failure; every code can recover; stops at each 5 min, so every second stop falls on a switch.
- **Reason:** The product owner chose it on 2026-11-26, at the start of the B-092 work. 60 s covers the longest reconnect: the backoff maximum of 36 s with jitter (TSD-01 section 7), the 10 s connect deadline (D-107), and the 10 s call interval. A worker restart or a takeover must not give other codes, so one such code fails the soak. A success of the other client shows that the bridge and the extension recovered. With the offset stops, each failure has one cause.
**Superseded by D-137.** A client timeout could not recover in a window from the start of the call, and `read_page` failed on the `about:blank` tab of the real soak.

## D-136: Privacy check: scope and results

- **Decision:** The privacy check (B-094) has three parts:
  - A static scan of the built bundles in `packages/extension/dist` and `packages/mcp-server/dist` for URL literals. The npm dependencies of the server in `node_modules` are not scanned. A URL that is not loopback and not in the reviewed list of the scan fails.
  - A filter of a Chrome net-log to the requests that the extension started. A host that is not loopback fails. If the log has no request of the extension at all, the result is INCONCLUSIVE (exit code 2), because the bridge request is the positive control of the filter.
  - A check of the server sockets with `ss -tunap` (TCP and UDP) after each soak call. An address that is not loopback fails.
- **Alternatives:** Also scan the production dependencies of the server; one `ss -tanp` check (TCP only), as the B-094 text says; a net-log without extension requests passes.
- **Reason:** The product owner chose it on 2026-11-26, at the start of the B-094 work. The socket check at run time covers the dependencies of the server, so a static scan of `node_modules` adds many reviewed entries and little coverage. UDP shows a DNS lookup. One `ss` check can miss a short socket. A log without the bridge request cannot show that the filter works.
- **Scope note:** The bundle scan also covers `packages/shared/dist`, because the server loads the `shared` package from it at run time. The product owner accepted this scope on 2026-11-26, after the M9 code review.

## D-137: Soak test: recovery window from the end of the failed call, fixture page in real mode

- **Decision:** D-135 stays, with these changes (B-092):
  - The 60 s recovery window starts at the end of the failed call, not at its start. A failure with `NOT_CONNECTED`, `TIMEOUT`, `BRIDGE_TAKEN_OVER`, or a client timeout is recovered if a call of either client succeeds and starts within 60 s after the failed call ended.
  - After the planned end, the calls continue until the first success, for a maximum of 60 s in total.
  - With `--real`, the soak tab shows the fixture page `http://localhost:8080/article.html`. The user serves `e2e/fixtures/site` on port 8080 and forwards that port in VS Code.
- **Alternatives:** Keep the window from the start of the call, and set the soak client timeout to 30 s; keep `about:blank` in real mode and replace `read_page` with a tool that needs no content script.
- **Reason:** The product owner chose it on 2026-11-26, after the M9 code review. The MCP client timeout is 60 s, and the script runs one call at a time, so with a window from the call start a client timeout could never recover. A 30 s timeout could count a slow valid call as a failure. `read_page` fails on `about:blank` with `INTERNAL`, so each third call of the real soak failed. `localhost` is in the default allowlist (D-031), and the net-log check accepts loopback hosts (D-136).

## D-138: Length limits in the shortcut schema, with the parameter default

- **Decision:** The limits of D-133 stay. A string parameter `default` also has at most 500 characters (B-118, TSD-02). A value outside a limit fails schema validation.
- **Alternatives:** A limit of 100 characters; a limit of 1000 characters.
- **Reason:** The product owner chose it on 2026-11-26, after the M9 code review. `shortcuts_list` shows each default, so without a limit one long default still hid later shortcuts. 500 characters is the limit of a parameter description. One line then has at most about 23000 characters of plain text. `shortcuts_list` writes `name` and each `default` as JSON, so control characters become 6-character escapes, and the worst case is about 73500 characters (an estimate). Each line still fits in the 80000-character cap (D-122).

**Superseded by D-142.** The product owner removed the shortcuts feature.

## D-139: Soak test: the real mode waits for Enter after each stop prompt

- **Decision:** With `--real`, the soak waits for Enter after each prompt to stop the service worker (B-092). It makes no calls while it waits, and it logs each missed 10 s mark as `skipped`. The log line `worker-stop: the user confirmed the stop` gives the time of the stop. The stop schedule of D-135 gives the earliest time of each prompt.
- **Alternatives:** Only print the prompt, and do not wait; wait for Enter, and continue the calls while the script waits.
- **Reason:** The product owner asked for it on 2026-11-26, after a real soak in which the user missed the prompts, so no stop occurred. A pause keeps the script at one call at a time. With calls during the wait, the log cannot show when the stop occurred.

**Superseded by D-140.** In a real soak, the user pressed Enter 37 min after the first prompt. After that, the script skipped the missed 10 s marks, and the stops that were due gave one prompt after another. Two `NOT_CONNECTED` failures had no later call within 60 s, so the soak failed because of the script.

## D-140: Soak test: the calls continue while a stop prompt waits for Enter

- **Decision:** With `--real`, the soak shows the prompt to stop the service worker and waits for Enter, as in D-139. The 10 s calls continue while the prompt waits. If more stop times come due before Enter, the script drops them and shows no other prompt. The log line `worker-stop: the user confirmed the stop` gives the time of each Enter. After Ctrl+C, the script makes no more calls.
- **Alternatives:** Pause the calls while the prompt waits, and after Enter restart the call schedule and the stop schedule from the time of the Enter.
- **Reason:** The product owner chose it on 2026-11-26, after the failed soak of D-139. A late Enter cannot cause a failure, and the run stays at 60 min. The time of a stop is the time of its Enter, within the few seconds that the user needs to press it.

**Superseded by D-141.** In the next real soak, the later call lines moved the prompt out of view, and the user did not see it. No service worker stop occurred in 60 min.

## D-141: Soak test: the soak clock stops while a stop prompt waits for Enter

- **Decision:** With `--real`, the soak shows the prompt to stop the service worker and waits for Enter for an unlimited time. It makes no calls while it waits, so the prompt stays the last line in the terminal. The soak clock stops during the wait: the call schedule, the stop schedule, the planned run time, and the recovery windows of D-137 do not include it. The log line of the stop gives the wait time. In the container, the script stops the service worker itself, so the wait is a few ms.
- **Alternatives:** Repeat the prompt with a terminal bell each 30 s until Enter, while the calls continue; keep D-140 and ask the user to watch the terminal.
- **Reason:** The product owner chose it on 2026-11-26. The user does not watch the terminal during the soak, and the terminal bell is off. A paused soak cannot fail because of a late Enter, and the run takes 60 min plus the waits.

## D-142: Remove the shortcuts feature

- **Decision:** Remove the shortcuts feature from the code and the documents:
  - The tools `shortcuts_list`, `shortcuts_execute`, and `shortcuts_save`. The server has 15 tools.
  - The bridge methods `shortcuts.list`, `shortcuts.get`, and `shortcuts.save`. `PROTOCOL_VERSION` stays 1, because the server and the extension come from the same build.
  - The extension options page, which held only the shortcut list, the JSON editor, and import and export. The manifest has no `options_page`.
  - The shortcut schema, the template code, and the shortcut runner.
  - The extension does not delete shortcuts that a build saved before under the `chrome.storage.local` key `shortcuts`. v1 is not released, and removing the extension deletes them.
- **Alternatives:** Keep the three tools (SPEC item 15, D-005); keep `shortcuts_list` and `shortcuts_execute` without `shortcuts_save`; keep an empty options page for later settings; bump `PROTOCOL_VERSION` to 2; delete the stored shortcuts on update.
- **Reason:** The product owner chose it on 2026-11-28, after M9. The feature is P1, not part of the MVP. Claude Code can keep a repeated workflow in a skill or a script. Fixed steps stop working when a page changes, because refs change on each render. The feature used 3 of 18 tools, a template engine, an options page, and 13 decisions. This decision changes SPEC item 15, which stays as a record.

## D-143: Remove the "Allow any tab" setting

- **Decision:** Tools act only on MCP tabs (D-030), with no exception (B-134):
  - The popup has no "Allow any tab" checkbox, and `settings` has no `allowAnyTab` key. Gate step 2 returns `TAB_NOT_IN_GROUP` for each tab that is not an MCP tab.
  - `resize_window` acts only on the agent window. A screenshot activates the target tab in the agent window or in a popup window of an MCP tab.
  - `withDefaults` in `settings.ts` drops a stored `allowAnyTab` key at each read. The next write of `settings` removes the key from storage.
  - A user who needs the agent in a tab of their own window is out of scope. The `lastFocusedWindow` value of `plans/agent-placement.md` opens the MCP group in the window of the user.
  - The text of D-006 and D-085 no longer names the setting. The product owner approved this edit as an exception to the rule that entries do not change.
- **Alternatives:** Keep the setting; keep it with a warning text in the popup; leave the stored key in storage, as D-142 did for shortcuts; delete the stored key once in `chrome.runtime.onInstalled` with the reason `update`; add a way to move a user tab into the MCP group.
- **Reason:** The product owner chose it on 2026-12-07 (`plans/remove-allow-any-tab.md`). With the setting on, the agent can act in each tab of the user, with the sign-ins of the user. A user tab has no network rules, so only gate step 4 checks its URL (D-047, D-050). Without the setting, each tab that a tool can use has network rules in `allowlist` mode. Each new feature also had to define its behavior in user tabs. SPEC item 1 gives only the MCP group.

## D-144: Take the claude-template rule changes after D-071

- **Decision:** The project takes these claude-template changes:
  - The STE rules do not apply to responses. The AI writing patterns, the banned terms, and the banned patterns still apply to responses.
  - Descriptive sentences have 20 words maximum, not 25. The `writing-docs` skill adds the other limits on the ste100-writer skill.
  - A path rule in `.claude/rules/writing-docs.md` loads the `writing-docs` skill for each `.md` file.
  - The project version of the `mom-test` skill replaces the third-party version. It is not in `skills-lock.json`.
  - `CLAUDE.md` adds the "Approvals" section, the effort levels, the response style rules, and the "Finish the task" rules.
  - The conditions in "Stop and escalate" are deliberate blockers for the "Finish the task" rules.
  - The project keeps `CLAUDE_CODE_OAUTH_TOKEN` in `devcontainer.json`, the decision log format, and AI writing patterns 5 and 10.
- **Alternatives:** Keep the rules from D-071; take the template `CLAUDE.md` with no project changes; move the decision log to the template format.
- **Reason:** The product owner chose it on 2026-12-06. The template got these changes from sovscan, from the Fable 5.2 prompting guide, and from a prompt audit. The decision log has more than 140 entries, so a format change costs more than it gives.

## D-145: One branch per plan, commits directly on `main`

- **Decision:** The default branch stays `main`.
  - The work for one plan in `plans/` goes on its own branch, created from `main`.
  - Other commits can go directly on `main`.
  - No rule gives the branch names.
  - A merge into `main` can be a fast-forward or a merge commit.
  - The user tells when to merge into `main`.
- **Alternatives:** Keep one branch per milestone (D-035); a branch for each change; a fixed branch name format.
- **Reason:** The product owner chose it on 2026-12-07. The milestones in PLAN.md are complete, so D-035 had no milestone to name a branch for. A small change, for example a fix of one sentence, does not need a branch or a merge commit.

## D-146: Spike: Claude Code time limits and progress messages for an MCP tool call

- **Decision:** These results of the spike (`plans/approval-prompt.md` step 1, Claude Code 2.1.337) are the basis for D-151 and D-152:
  - Claude Code has a total time limit for each MCP tool call. The default is about 28 hours.
  - The `MCP_TOOL_TIMEOUT` variable changes the total limit, also in the `env` of a settings file. A `timeout` field on the server entry in `.mcp.json` also changes it. Each of the three stopped a 30 s call at 10 s.
  - At the total limit, the server gets `notifications/cancelled` with the reason "Request timed out".
  - Claude Code also has an idle limit. It stops a call that sends no progress message and no result for 30 minutes (stdio default). `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT` changes it, and `0` turns it off.
  - Claude Code checks the idle limit each 30 s. At the idle limit, the server gets no `notifications/cancelled`.
  - A progress message resets the idle limit. It does not reset the total limit.
  - Claude Code sends a `progressToken` in `_meta` on each tool call.
  - Claude Code in VS Code does not show the text of a progress message. The `claude -p` stream and the debug log also do not show it.
  - In VS Code, a call of 150 s stayed in the foreground until it returned. It did not move to a background task.
- **Alternatives:** None. This entry records test results. The product owner accepted it on 2026-12-07.
- **Reason:** The plan stops before step 3 if no notice reaches the user. It also stops if the project cannot change the time limit. Sources:
  - The Claude Code MCP documentation, section "Time limits on MCP tool calls" (<https://code.claude.com/docs/en/mcp>).
  - Test runs in the container.
  - A check by the user in VS Code on 2026-12-07.

## D-147: Spike: `chrome.windows.update` notices on macOS

- **Decision:** On real Chrome on macOS with VS Code in front, `chrome.windows.update` on the agent window gave these results:
  - `focused: true` brings Chrome and the agent window to the front.
  - `drawAttention: true` has no visible effect.
- **Alternatives:** None. This entry records test results. The product owner accepted it on 2026-12-07.
- **Reason:** The user did the check (`plans/approval-prompt.md` step 2) from the service worker console on 2026-12-07. D-154 uses the result.

## D-148: Approval prompt: a gated call waits for the user

- **Decision:** In `allowlist` mode, a gated call to a host that the allowlist does not match waits for an answer of the user:
  - The approval prompt is the extension page `blocked.html` in the tab that needs the host. It is not a popover in the web page.
  - The page shows the host, the full blocked URL, and the scope of the pattern that Allow Always adds. It has the buttons Allow Once, Allow Always, and Deny. No button has the default focus.
  - Gate step 4 (TSD-04 section 6) sends the tab to the approval prompt. If the tab shows it already, the tab stays. Then the call waits.
  - On Allow Once or Allow Always, the extension loads the blocked URL in the tab, and the call continues.
  - On Deny, the call fails with `DOMAIN_NOT_ALLOWED`, and the error text says that the user denied the host. The tab stays on `blocked.html` with the text "Denied".
  - If the user closes the tab, the call fails with `TAB_NOT_FOUND`.
  - A cancel of the tool call stops the wait. The approval prompt stays open. The server tells the extension about the cancel.
  - A stop of the session or a takeover stops the wait with the bridge error for that event. The approval prompt stays open.
  - A link click, a redirect, or a script can start a load of a blocked host. The tab then shows the approval prompt, and the next gated call on the tab waits.
  - Calls for the same host use one approval prompt and get the same answer.
  - Calls on one tab stay in the queue of D-034.
  - The user can answer an approval prompt that has no call. The answer applies to the next call.
  - The agent cannot use the buttons. Gated calls do not act on a tab that shows `blocked.html` (D-050).
  - A host that the user approves from `update_plan` (D-127) causes no approval prompt.
- **Alternatives:** A popover in the web page; a small extension window in front of all windows; keep the immediate `DOMAIN_NOT_ALLOWED` of D-009 and D-032.
- **Reason:** The product owner chose it on 2026-12-07 (`plans/approval-prompt.md`). With the immediate error, the agent must ask the user, wait, and call again. Scripts of a web page can click or copy a popover, but they cannot reach an extension page. The approval prompt in the tab shows the user which page needs the host.

## D-149: Allow Once lasts for one server process, identified by a random session ID

- **Decision:**
  - Allow Once approves the host for all MCP tabs, for the server process that owns the bridge.
  - The server makes a random session ID at start. It sends the ID in the `hello` result (TSD-01).
  - The extension keeps the Allow Once hosts with the session ID in `chrome.storage.session`. A reconnect of the same server process keeps them.
  - A different session ID, for example after a server restart or a takeover, removes them.
  - The session label (TSD-03 section 8) does not change. The popup shows it, and it is not a key.
- **Alternatives:** Until Chrome closes; only this tab; the session label as the key; the session label with `#<pid>` always added.
- **Reason:** The product owner chose it on 2026-12-07. Chrome on macOS can stay open for weeks, so "until Chrome closes" is almost the same as Allow Always. The session label is not unique. `LOCAL_CHROME_MCP_SESSION_LABEL` sets a fixed text, and a container restart can use a pid again.

## D-150: Allow Always adds the host that the approval prompt shows

- **Decision:** Allow Always adds the host that the approval prompt shows to the allowlist. The pattern rules and the validation of TSD-04 section 6.2 apply. The approval prompt shows the scope of the pattern before the user selects Allow Always.
- **Alternatives:** The host without `www.`; the registrable domain and all subdomains.
- **Reason:** The product owner chose it on 2026-12-07. The registrable domain needs the full public suffix list. D-032 uses a short built-in list to avoid that data file.

## D-151: An approval wait has no time limit

- **Decision:** A gated call waits for an approval until the user answers. Only the events of D-148 stop the wait without an answer. The extension and the server set no time limit on the wait.
- **Alternatives:** 120 s; 300 s; 600 s.
- **Reason:** The product owner chose it on 2026-12-07. The product owner is normally at the computer when the agent uses the browser. The Claude Code total limit of about 28 hours (D-146) is the only limit. At that limit, Claude Code sends a cancel, and the cancel rule of D-148 applies.

## D-152: Clocks stop during an approval wait; the server sends progress messages

- **Decision:**
  - When a tab gets an approval that waits, the extension tells the server. When the wait stops, the extension tells the server again.
  - While a tab has an approval that waits, the clocks of all gated calls on that tab stop. This applies to the server timeout (TSD-01 section 5.2) and to the deadline of D-051.
  - After the wait, each clock continues with the time that remained.
  - While a call waits for an approval, the server sends an MCP progress message on that tool call each 60 s. The interval is an estimate.
  - The progress message text names the host and says that the user must answer in Chrome.
  - The server sends a progress message only if the request has a `progressToken`.
  - TSD-01 gives the message names and fields.
- **Alternatives:** A large `timeout` on the server entry in `.mcp.json`; `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT=0` in `.claude/settings.json`; no progress messages.
- **Reason:** Without progress messages, the Claude Code idle limit stops a wait after 30 minutes. The server then gets no cancel, so the extension continues to wait for a call that has no result (D-146). A progress message each 60 s resets the idle limit, and it needs no change in the user settings. Calls behind a waiting call on the same tab cannot run before the wait stops, so their clocks also stop. Without this, they fail with `TIMEOUT` while the user reads the approval prompt. The product owner accepted it on 2026-12-07.

## D-153: Deny blocks the host for one server process

- **Decision:**
  - After Deny, later calls to that host fail at once with `DOMAIN_NOT_ALLOWED`, for the same session ID (D-149). No new approval prompt opens.
  - The extension keeps the denied hosts with the session ID in `chrome.storage.session`.
  - An allowlist match comes before the denied hosts. If the user adds the host in the popup, the Deny has no effect.
  - After Deny, the tab stays on `blocked.html` with the text "Denied". `navigate` can go to a different page (D-050).
- **Alternatives:** A new approval prompt for each call; Deny until Chrome closes; the tab goes back to the page before.
- **Reason:** The product owner chose it on 2026-12-07. A page with a prompt injection can make the agent try a denied host many times. A new approval prompt for each call interrupts the user each time. `chrome.tabs.goBack` is not reliable for history entries that `navigate` made.

## D-154: Approval notice: Chrome comes to the front, and the badge shows the wait

- **Decision:**
  - The popup has a new setting, "Bring Chrome to the front for an approval". The default is on.
  - With the setting on, the extension calls `chrome.windows.update` with `focused: true` on the window of the tab when an approval prompt opens.
  - The badge shows that an approval waits, with the setting on or off.
  - The extension does not use `drawAttention`.
  - The progress messages of D-152 are not a notice to the user.
- **Alternatives:** Default off; always on, with no setting; `drawAttention: true`.
- **Reason:** The product owner chose the default on 2026-12-07. Only `focused: true` reached the user on macOS (D-147). Claude Code does not show the text of progress messages (D-146). With the setting off, only the badge shows the wait, and the user can miss it.

## D-155: Approval prompt for `tabs.create` and redirects, cancel of queued calls, active prompt tab

- **Decision:** These rules add to D-148 and D-154:
  - `tabs.create` with a blocked URL creates the MCP tab first. The new tab goes to the approval prompt, and the call waits.
  - A `tabs.navigate` call whose load ends with `net::ERR_BLOCKED_BY_CLIENT` waits for an approval for that host. An example is a redirect to a blocked host. After the approval, the tab loads the blocked URL, and the call returns that page.
  - `request.cancel` removes a request that waits in the tab queue (D-034). That request does not run.
  - `request.cancel` does not stop a request that runs. The request continues to its end, and the extension sends no response.
  - With "Bring Chrome to the front for an approval" on, the extension also makes the prompt tab the active tab of its window.
- **Alternatives:** `tabs.create` and a redirect in `navigate` fail at once with `DOMAIN_NOT_ALLOWED`, and the next call waits; `request.cancel` stops only an approval wait; Chrome comes to the front with no change of the active tab.
- **Reason:** The product owner chose it on 2026-12-07, after the B-138 document review. The same wait rule for each gated call is simpler for the agent. An input action that is half done cannot be undone, so a running call continues. A queued call that the user cancelled must not act later. Without the active tab, Chrome can come to the front on a different tab, and the user does not see the prompt.

## D-156: Approval prompt details: progress for queued calls, prompt tabs, Allow Always validation

- **Decision:** These rules add to D-148 to D-154:
  - The server sends progress messages (D-152) for each request whose clock is stopped. This includes requests in the queue behind the waiting request.
  - A prompt that opens with no waiting call, for example after a link click, also shows the badge and uses the focus setting.
  - A popup change of the allowlist that matches the host stops a wait in the same way as Allow Always.
  - After Allow Once or Allow Always, each MCP tab with the prompt for that host loads its blocked URL.
  - If the prompt tab closes while other calls wait for the host, the tab of the next waiting call gets the prompt.
  - After Deny, the page shows "Denied" and no buttons.
  - If the host fails the pattern validation (TSD-04 section 6.2), the page shows the reason and has no Allow Always button.
  - In `all` mode, a gated call on a prompt tab loads the blocked URL.
- **Alternatives:** Progress messages only for the waiting request; no notice for a prompt with no waiting call; a popup change has no effect on a wait; only the tab of the call loads the URL; a disabled Allow Always button.
- **Reason:** A queued request with a stopped clock still has an open tool call in Claude Code. Without progress messages, the idle limit stops it after 30 minutes, and the server gets no cancel (D-146). The other rules give one result for one host in all MCP tabs. The B-138 document work found these questions. The product owner accepted it on 2026-12-07.

## D-157: A change to `all` mode stops each approval wait

- **Decision:** If the popup mode changes from `allowlist` to `all`, each approval wait stops in the same way as Allow Once. The tab loads the blocked URL, and the call continues. The Allow Once hosts and the denied hosts do not change.
- **Alternatives:** The call continues to wait until the user answers the approval prompt.
- **Reason:** The product owner chose it on 2026-12-07, after the B-139 work. In `all` mode each host passes the gate. D-156 already loads the blocked URL for a gated call on a prompt tab in `all` mode.

## D-158: Network allow rules for Allow Once hosts; a block by another extension is a load error

- **Decision:**
  - Each Allow Once host gets one network allow rule for that host only (TSD-04 section 6.3). Subdomains do not match.
  - A `tabs.navigate` load can end with `net::ERR_BLOCKED_BY_CLIENT` on a host that passes the host check. The call then returns the error with `waited: error` (D-049). No approval prompt opens.
- **Alternatives:** No allow rule, so the network rules block the load after Allow Once; an approval prompt for each `net::ERR_BLOCKED_BY_CLIENT`.
- **Reason:** The product owner accepted it on 2026-12-07, after the B-141 work. Without an allow rule, the load after Allow Once fails again. A host that passes the host check is not blocked by the rules of this extension. Another extension, for example an ad blocker, blocked the load, and an approval cannot change that.

## D-159: Add the `tabs_close_mcp` tool

- **Decision:**
  - A new tool `tabs_close_mcp` takes `{ tabId: number }` and closes that tab.
  - The tab must be in the MCP group (D-006). Errors: `TAB_NOT_FOUND`, `TAB_NOT_IN_GROUP`.
  - The tool does not use the debugger, and it has no host check.
  - A call that waits for approval on the tab fails with `TAB_NOT_FOUND`, as when the user closes the tab (D-155).
  - The agent can close the last tab of the MCP group. The next `tabs_context_mcp` with `createIfEmpty: true` makes a new group.
- **Alternatives:** No tool, and the user closes the tabs; a `close` option in `tabs_context_mcp`; the tool refuses to close the last tab.
- **Reason:** Each `tabs_create_mcp` call leaves a tab in the agent window, and no tool removes it. D-089 rejected a close tool only as the fix for a blocked renderer. The product owner accepted it on 2026-12-07 (B-914).

## D-160: Add the `browser_batch` tool; the server runs the items

- **Decision:**
  - A new tool `browser_batch` takes `{ actions: { name: string, input: object }[] }` with 1-20 items.
  - `name` is the name of a tool in TSD-02. `input` is the input of that tool. An item cannot be `browser_batch`.
  - The server runs the items in sequence. Each item is one bridge request, so the bridge protocol does not change.
  - Each item gets the same validation, gate, approval prompt, and timeout as a single call.
  - The batch stops after the first item that returns an error or a `Dialog open:` result. The items after it do not run.
  - The output gives the result of each item that ran, in sequence, with the item number. Images stay in their positions.
  - Coordinates in the items refer to the last screenshot before the batch.
- **Alternatives:** No batch tool; a batch request in the bridge protocol that the extension runs; a batch that continues after an error.
- **Reason:** A batch decreases the number of model turns. For example, click, type, key, and screenshot use 1 turn instead of 4. The bridge is not the limit: its round trip p50 is 1.5 ms (PLAN section 3, M6), so a bridge batch gives no gain. An item after a failed item can act on a page in an unknown state. The product owner chose the limit of 20 items and accepted it on 2026-12-07 (B-915).

## D-161: `scale` option for `screenshot` and `zoom`

- **Decision:**
  - The `computer` actions `screenshot` and `zoom` take `scale`, a number from 0.1 to 1. The default is 1.
  - The width and the height of the returned image are the full-size values multiplied by `scale`.
  - Coordinates, regions, and boxes stay in screenshot pixels of the full-size image (D-025). The screenshot text shows the full size and `scale`.
  - The agent divides a position in the smaller image by `scale` to get screenshot pixels.
  - The `imageId` refers to the full-size image, so `upload_image` sends the full-size image.
- **Alternatives:** No option; a lower image tier for all screenshots of the session; `quality` only.
- **Reason:** Image tokens depend on the pixel size only (D-025). A `scale` of 0.5 gives about 25% of the image tokens. This is sufficient when the agent only examines the page layout. JPEG `quality` changes the byte size but not the tokens. Trade-off: the agent must convert positions, and a conversion error makes a click miss. The product owner accepted it on 2026-12-07 (B-916).

## D-162: The server sends MCP `instructions`

- **Decision:**
  - The server sends an `instructions` text in the MCP `initialize` result. The text is a constant in `packages/shared`.
  - The text has a maximum of 2000 characters. This limit is an estimate. The length that Claude Code accepts is not verified.
  - The text gives the rules that apply to more than one tool:
    - Call `tabs_context_mcp` first, and again after `TAB_NOT_FOUND` or `TAB_NOT_IN_GROUP`.
    - Answer a `Dialog open:` result with the `computer` action `handle_dialog`.
    - After `DOMAIN_NOT_ALLOWED`, do not try the host again.
    - Send `update_plan` with the domains before work on new hosts.
    - Refs change when the page changes. After `REF_NOT_FOUND`, call `read_page` again.
  - The tool schemas do not change.
- **Alternatives:** The tool descriptions only; a skill file that the user installs in each project.
- **Reason:** These rules have no home in one tool description. The dialog sentence appears in 11 tool descriptions. An agent sees the `instructions` text before its first call, so it makes fewer failed calls. The product owner accepted it on 2026-12-07 (B-917).

## D-163: Screenshot text fields for the `scale` option

- **Decision:**
  - The screenshot text keeps the field `scale=<s>`. `s` is CSS px per screenshot px (D-025).
  - If the `scale` option of D-161 is below 1, the text adds `full=<w>x<h>` and `imageScale=<value>`. `full` is the full-size image in screenshot px.
  - For `screenshot`, a second line follows: `Divide a position in this image by <value> to get screenshot px.`
  - For `zoom`, the text adds only `full` and `imageScale`. A position in a zoom image is not in screenshot px, so the line does not apply.
  - With the `scale` option at 1, the text does not change.
  - Example: `imageId=img_9 size=640x400 full=1280x800 imageScale=0.5 scale=1`.
- **Alternatives:** rename the field `scale=<s>` to `cssScale=<s>` in the screenshot text and the `read_page` header, and use `scale=<value>` for the option; keep `scale=<s>` and give the option in words in a second line.
- **Reason:** D-161 names the option `scale`, and the screenshot text already uses `scale=<s>` for a different value. One field cannot show both values. New field names keep the output, tests, and documents of scale 1 the same. The product owner chose it on 2026-12-08 (B-916).

## D-164: `browser_batch` joins adjacent text items

- **Decision:**
  - The `browser_batch` result joins adjacent text items into one text item, with a newline between them.
  - An image starts a new content item, so each image stays in its position.
  - Each label `[<n>] <name>` and the stop line are lines in that text.
- **Alternatives:** keep one text item for each label and add newlines around each label and the stop line; no change, and a backlog entry.
- **Reason:** Claude Code joins adjacent text items with no separator. A manual check on real Chrome showed `[1] computerleft_click at (84,399) ...` on one line. Newlines in separate items give blank lines in clients that show each item separately, for example the MCP Inspector. The product owner chose it on 2026-12-08 (B-915).
