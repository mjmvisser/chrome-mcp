# Backlog

Put each entry under the heading of its milestone. Milestones are defined in [PLAN.md](PLAN.md). Write each entry on one line in this format:

`- [<status>] B-<number> <task>. (<size>)`

| Status | Meaning |
| :-- | :-- |
| `[ ]` | Open |
| `[~]` | In progress |
| `[x]` | Done |

- IDs are stable. Give each new entry the next free number. Do not use a number again.
- A task keeps its ID when it moves to another milestone.
- Sizes are **estimates**: S ≈ 0.25 day, M ≈ 1 day, L ≈ 3 days, XL more than 3 days. Split an XL entry into smaller entries before you start it.
- Do not delete entries. To drop an entry, set its status to `[ ]` and put the rest of the line in strikethrough: `- [-] ~~B-001 <task>. (S)~~`

## M0: Repository and tooling

- [x] B-001 Root `package.json` with npm workspaces and scripts `build`, `typecheck`, `lint`, `test`, `test:e2e`, `bench`, `dev:extension`, `token`. Commit `package-lock.json`. (S)
- [x] B-002 `tsconfig.base.json` (strict, ES2022, `moduleResolution: bundler` for the extension, `node16` for the server) and project references. (S)
- [x] B-003 ESLint flat config: `import/no-extraneous-dependencies`, `no-console` in `mcp-server`, `no-restricted-syntax` for `fetch`/`XMLHttpRequest` and non-localhost URL literals. Prettier. (M)
- [x] B-004 Vitest workspace config. (S)
- [x] B-005 `.gitignore`: `node_modules`, `dist`, `.local-chrome-mcp/`, `test-results`, `playwright-report`. (S)
- [x] B-006 Dockerfile: install Playwright's full Chromium build (not the headless shell) and its system libraries at image build, with the same exact version as `@playwright/test` in `package.json`. Set `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`. (S)
- [x] B-007 `devcontainer.json`: replace the 9229 forward and its `portsAttributes` entry with 18765, and add `postCreateCommand: npm ci`. No token variables (D-021). (S)
- [x] B-008 Confirm the MCP SDK v2 package names, class names, and tool registration API, and the zod v4 version it needs. Pin both. Write the names in TSD-03 section 3.1. (S)
- [x] B-009 `.mcp.json` for Claude Code (SDD section 8). (S)
- [x] B-096 Merge the claude-template tooling: hooks, skills, `search` subagent, `.editorconfig`, `.gitattributes`, and the dev container changes on the Debian image (D-071, D-072, D-073). (M)

## M1: Protocol, first connection, first tool

- [x] B-010 `shared`: protocol envelopes, error codes, close codes, `hello` schema. (S)
- [x] B-011 `mcp-server`: config, token loading and token file creation, stderr logger with redaction, MCP server over stdio. (M)
- [x] B-017 `npm run token`: print the token, and create the file if needed. (S)
- [x] B-012 `BridgeServer`: `verifyClient` auth (subprotocol and Bearer), explicit `handleProtocols`, Origin check, single connection, `hello`, heartbeat, request correlation, timeouts. (M)
- [x] B-013 Extension build script (esbuild, static copy, generated PNG icons). (M)
- [x] B-014 Extension `connection.ts` (one socket at a time, socket ids), `badge.ts`, `settings.ts` (with the D-031 defaults), keep-alive alarm. (M)
- [x] B-019 `router.ts` with one FIFO queue per tab for gated methods (D-034). (S)
- [x] B-015 Popup: status, port, token (show, keyboard paste, generate with command), help text. (M) No Paste button (D-038).
- [x] B-030 `shared/tools.ts` with the schemas, descriptions, and cross-field rules of all 18 tools; registration with `INTERNAL: not implemented` stubs; dispatch pipeline with `needsBridge`; formatter helpers. (D-028, D-033) (M)
- [x] B-031 `agentWindow.ts` (agent window, group, MCP tab set) and tools `tabs_context_mcp`, `tabs_create_mcp`. (D-028) (M)
- [x] B-016 Tests BP-1 to BP-7, BP-10, BP-11, BP-15, MS-7, MS-11, EX-16. (M)
- [x] B-024 Mutual HMAC authentication (D-040): `lcm-auth` subprotocol with time window and replay cache in the server, `serverProof` in the `hello` result, the extension runs no request before the proof checks out. Tests BP-16, BP-17, and BP-1, BP-2, BP-10, BP-11 updated. (M)

## M2: Session takeover

- [x] B-020 `ownership.ts`: bind at startup, `acquiring` state, `bridge.release` control role, retry bind, second release on a lost race, `TOKEN_MISMATCH`. (M)
- [x] B-021 Close code 4001 with fast reconnect, and the 4002/4003 no-reconnect rule, in the extension. (S) Review notes (M1): keep the last close code in `chrome.storage.session`, and gate `boot()` as well as the alarm, because a cold wake runs `boot()` before `handleAlarm`. Show the 4002 text in the popup.
- [x] B-022 Graceful shutdown on stdin end and signals. (S)
- [x] B-023 Tests BP-8, BP-9, BP-12 to BP-14, MS-8, EX-15. (M)

## M3: Permissions, navigation, E2E harness

- [x] B-032 `permissions.ts`: MCP tab check (including opener tabs, D-030), restricted URLs, dialog gate hook. `shared/allowlist.ts`: pattern grammar, matcher, validation with the built-in public-suffix list (D-032). `shared/url.ts`: the URL normalizer that `navigate` and `tabs_create_mcp` share (D-044), and `min(1)` on `url` in both schemas (D-045). (M)
- [x] B-039 `netRules.ts` (`main_frame` only, no rules for an empty tab set), the pattern-to-regex compiler, and the popup first-load fallback with `blocked.html` (D-032). (M)
- [x] B-033 `navigation.ts` and tool `navigate` (`domcontentloaded`, `load`; `networkidle` lands in M6). (M) Review notes (M3): the keywords now ignore case and surrounding spaces (D-055).
- [x] B-034 Tool `resize_window`. (S)
- [x] B-035 Popup permissions section with effective scope and validation messages. (S)
- [x] B-036 E2E harness: Playwright launches full Chromium with the extension (`launchPersistentContext`), an MCP client spawns the server, the fixture site is served locally, and the token is injected into extension storage. (L)
- [x] B-038 Spike (manual, user): on real Chrome on macOS, open the agent window with `tabs_context_mcp`. In the extension service worker DevTools console, run `chrome.tabs.captureVisibleTab(<agentWindowId>)` while VS Code covers the window completely and while it is on another Space, and open the data URLs. Record the result in DECISIONS.md, and switch to the CDP capture fallback if captures are blank or old (TSD-06 section 5.1). (S)
- [x] B-037 Tests MS-1, MS-2, MS-10, MS-13, EX-1 to EX-3, EX-5 to EX-7, EX-9, EX-11, EX-12, EX-17 to EX-20, TB-1, NV-1 to NV-6, RW-1. MS-13 also compares types, enum members, and integer versus number (D-046). (M)
- [x] B-026 Server tests that spawn `dist/index.js` stop the child process when a test times out or fails. Under load, timed-out tests in `tools.test.ts` and `server.test.ts` left orphan servers running with deleted data directories. (S)

## M4: DOM tools (content script)

- [x] B-040 Content script injection with build-id guard, and messaging (`contentBridge.ts`). (S) Check result: yes in Chromium 159. Call it at each worker start (D-058).
- [x] B-041 Ref registry. (S)
- [x] B-042 Tree builder and tool `read_page`. (L) Refs match `ref_N` (D-056).
- [x] B-043 Tool `find`. (M)
- [x] B-044 Tool `get_page_text` (Readability and fallback). (M)
- [x] B-045 Tool `form_input`. (M)
- [x] B-046 Fixture pages: login form, React 18 controlled form, Vue 3 form, shadow DOM, article, long list, dialogs, drag-and-drop, file input, drop zone. (M)
- [x] B-048 `shared/imageScale.ts` (`scaleFor`, tier constants) and test IN-5. Needed by the boxes in `find` and the `read_page` header. (S)
- [x] B-047 Tests CS-1, CS-2, CS-4 to CS-8, CS-11 to CS-13, CS-15, EX-14. (M)
- [x] B-049 Rename the identifiers that contain `local-browser` to `local-chrome` (D-054): package scope `@local-chrome-mcp/*`, subprotocols `local-chrome-mcp.v1` and `local-chrome-mcp.control.v1`, token prefix, `LOCAL_CHROME_MCP_TOKEN`, data directory `.local-chrome-mcp/`, MCP server name `local-chrome` and its `bin`, tool permissions in `.claude/settings.json`, and the TSDs, tests, and README. The user pairs the extension again. Do it after M3 merges. (M) The short prefix `lbm` became `lcm` (D-057).

## M5: CDP input, capture, JavaScript, dialogs

- [x] B-027 `navigate` to the URL the tab already shows (for example right after `tabs_create_mcp` with that `url`) returns `INTERNAL: Navigation rejected.` Find the cause and fix it, with a test. Found in M4 by B-042. (S)
- [x] B-028 After an extension reload, `storage.session` is empty, so the first gated call on a tab that is still in the MCP group returns `TAB_NOT_IN_GROUP` until `tabs_context_mcp` adopts the window again. The MCP tab check finds the agent window and group again when `groupId` is missing (TSD-04 sections 5.1, 5.2). Then remove the extra `tabs_context_mcp` call from EX-14. Found in M4 by B-047. (S)
- [x] B-029 `read_page` marker after the 20000-element cap: `<n>` adds every raw light-DOM element not visited (spans, scripts, `display: none` subtrees) and ignores shadow DOM. Count only what the walk would include, or change the marker words. Found in the M4 code review. (S)
- [x] B-065 `get_page_text` fallback clones the root into the live document, so a `<video>`, `<audio>`, or no-store `<img>` in the clone may load again. Clone into `document.implementation.createHTMLDocument()`. Found in the M4 code review; not verified. (S)
- [x] B-066 `walkVisible`, `deepQueryAll`, and `toText` recurse. A page that nests about 10000 elements with `appendChild` can overflow the stack (`INTERNAL`). Make the walks iterative or cap the depth. Found in the M4 code review; not verified. (S)
- [x] B-067 Doc gaps: TSD-04 section 4 does not list the `storage.session` key `imageTier`; TSD-05 section 4.2 lists only `[contenteditable=true]`, but the code also accepts `""` and `plaintext-only`. Found in the M4 code review. (S)
- [x] B-068 Cleanup: `cssToScreenshotPoint` and `screenshotToCss` in `shared/imageScale.ts` are used only by tests until M5; `shared/index.ts` re-exports the generic name `tokens`; the ref regex is written in `methods.ts` three times and in `tools.ts` once. Use one exported constant. Found in the M4 code review. (S)
- [x] B-050 `debugger.ts`: attach on the first gated call, detach, re-adoption by probe command, event routing. (M)
- [x] B-059 `dialogs.ts`: dialog state, `DIALOG_OPEN` gate, `dialog.handle`, file chooser interception (D-026). (M) Decide: does the `Dialog open` result set `isError`? Decided in D-074. The `computer` `handle_dialog` action is also done here.
- [x] B-051 `shared/keys.ts` parser, key table with shifted text, macOS command table. (M) Decide: are `meta` and `cmd` the same modifier? Is an empty `text` valid for `key` and `type`? Decided in D-075 and D-076.
- [x] B-052 Mouse actions with ref targets and shadow-aware hit-test warnings. (M) Decide: is giving both `ref` and `coordinate` an error, or which one wins? Decided in D-077.
- [x] B-053 `type`, `key`, `scroll`, `scroll_to`, `wait`, `handle_dialog` (B-059 did `handle_dialog`). (M) Decide: the maximum of `duration` in the schema (TSD-02 clamps above 30). Decided in D-078.
- [x] B-054 `left_click_drag` with drag interception. (M)
- [x] B-055 Screenshot pipeline with scaling (B-048), viewport from `chrome.tabs.get`, throttle, and tab activation in the agent window. Screenshot store in the server. Re-check the image limits against the Claude vision documentation. (M) Decide: are `format` and `quality` on a non-screenshot action an error? Decided in D-079.
- [x] B-056 `zoom`. (S) Decide: validation of the zoom region (x0 < x1, y0 < y1, inside the viewport). Decided in D-080.
- [x] B-057 Tool `javascript_tool`. (M) Decide: is an empty `code` valid? Decided in D-081, D-087, D-088.
- [x] B-058 Tests IN-1 to IN-4, IN-6 to IN-20, DL-1 to DL-4, EX-4, EX-8, EX-10, EX-21, EX-22, CS-3, CS-14, MS-9. (L) B-050 and B-059 added the EX-8, EX-21, and EX-22 unit tests and the DL-3 E2E test. B-052 to B-054 added IN-3, IN-4, IN-8, IN-9, IN-15, IN-16, CS-3, CS-14, DL-2, DL-4, and the click part of EX-10 (E2E), IN-17 (unit), MS-9, and DL-1 without its screenshot check. B-055 and B-056 added IN-6, IN-7, IN-13, IN-19, IN-20, and the DL-1 screenshot check (E2E), and unit tests for the capture throttle, the screenshot and zoom pipeline, the screenshot store, and the zoom region check. B-057 added IN-10, IN-11, IN-12, IN-14, IN-18, the `javascript_tool` and redirect parts of EX-10, the `alert` dialog test, and the after-`await` timeout test (E2E), EX-4 (E2E), and unit tests for the value mapping and the timeout. Every listed test exists and passes.
- [x] B-097 Wait for the debugging infobar after the first debugger attach (D-086), with a test. Found in M5 by B-055. (S) Test EX-23 (unit). IN-6 and IN-7 keep `--silent-debugger-extension-api`: with the infobar, the tab height and `innerHeight` sometimes differ by 1 px, and their exact sizes fail.
- [x] B-098 A tool call while the extension checks the `serverProof` of a new connection fails with `INTERNAL: Hello is not complete`. The server counts the bridge as ready when it sends the `hello` result, but the extension runs requests only after the check (D-040). Found in M5 by the EX-4 work. (S)
- [x] B-099 The D-087 hint does not free the tab: after a busy loop after an `await`, `navigate` `reload` and a navigation to another site end with `waited: timeout`, and later `javascript_tool` calls still return `TIMEOUT` (Chromium 1255, E2E harness). Decide the hint, or another way to free the tab. Found in M5 by B-057. (S)
- [x] B-100 A discarded MCP tab (`chrome.tabs.discard`, or Chrome under memory pressure) makes `javascript_tool` wait until the bridge timeout, and later calls on the tab wait behind it. Find the cause and fix it, with an E2E test. Found in M5 by the B-099 work. Cause (Chromium 1255): `chrome.debugger.attach` on a discarded tab works, but each CDP command gets no answer until the tab loads, so gate step 7 waits in `enableDomains`. `navigate` waits there too, and later calls share the pending attach. A `chrome.tabs.reload` of the tab makes the waiting commands complete. Fixed by D-091: the gate reloads a discarded tab before the attach, and `navigate` does not attach. (S)
- [x] B-101 Capture of an agent window that macOS does not paint: on another Space it fails with `image readback failed`; while covered, the first captures after the debugging infobar appears hang and hold the global capture queue. Fix it as D-093 says, with tests. Found in the M5 manual check. (M)
- [x] B-102 A frame of another extension (1Password) ends the debugger session, and each later attach fails with a wrong `RESTRICTED_URL` error. Fix it as D-094 says, with tests. Found in the M5 manual check. (S)
- [x] B-103 `screenshot` goes through the gate debugger attach, so after the user cancels the infobar, a screenshot gets the one `DEBUGGER_DETACHED` result and no image. Fix it as D-095 says, with tests. Found in the M5 manual check. (S)
- [x] B-104 M5 code review fixes: cleanup CDP commands must not attach the debugger again after the user cancels the infobar (`input.ts` drag cleanup, `js.ts` release); a `javascript_tool` call that succeeded must not mark the tab as stuck; a click that navigates must not report a false "covered by" warning; the `javascript_tool` timer uses the remaining time (D-096); remove the unused exports and duplicate helpers that M5 added. With regression tests. (M)

## M6: Console, network, benchmark

- [x] B-060 `observe.ts` console buffer and formatting. Tool `read_console_messages`. (M)
- [x] B-061 Network buffer, bodies. Tool `read_network_requests`. (M) Decide: does `maxBodyBytes: 0` mean no body or no limit? Decided in D-098.
- [x] B-062 In-flight counter and `networkidle` for `navigate`. (S)
- [x] B-063 Tests OB-1 to OB-11. (M) OB-1 to OB-4, OB-8, OB-9, and OB-11 are done (B-060). OB-5 to OB-7 are done (B-061). OB-10 is done (B-062).
- [x] B-064 Benchmark script (`npm run bench`) for NFR-3: bridge round trip p50 over 1000 `tabs_context_mcp` calls, screenshot p50 over 20 captures spaced 600 ms apart (outside the 550 ms capture throttle), takeover time over 10 switches. Prints a table. Run in the container for the first two numbers, and on real Chrome for the manual record. (M) Script: `e2e/bench.ts` (D-104). Each time is one MCP tool call over stdio, from the call to its result. The screenshot spacing is a 600 ms wait before each capture. The takeover time is a `tabs_context_mcp` call on the server that does not own the port. Container numbers (2026-11-22, this Dev Container, Playwright Chromium 1255 headless, device scale factor 2, 2 runs): bridge round trip p50 0.9 ms and 0.9 ms; screenshot p50 28.3 ms and 33.2 ms; takeover p50 270.9 ms and 270.4 ms, max 1486.6 ms and 341.9 ms. All meet NFR-3. One takeover of 20 took 1486.6 ms, near the 1500 ms limit. Real Chrome numbers (2026-11-22, `npm run bench -- --real`, Chrome 158 on a Mac mini, device pixel ratio 1, agent window visible): bridge round trip p50 1.8 ms; screenshot p50 61.6 ms; takeover p50 393.6 ms, max 506.1 ms. All meet NFR-3. NFR-3 names a Retina MacBook for the screenshot time; no Retina display was available.

**MVP checkpoint after M6:** all P0 tools work end to end.
- [x] B-105 A page restored from the back-forward cache keeps its old content script, so a click that runs `history.back()` can still give a false "covered by" warning. Compare a per-document identity in the hit test. Found in M5 by B-104. (S)
- [x] B-106 A CDP command that is running when Chrome ends the debugger session gives `INTERNAL: Detached while handling command`, although the action can have taken effect (`type` inserted its text). Map it to the error of the detach reason (`DEBUGGER_BLOCKED` or `DEBUGGER_DETACHED`), with a hint that the action may have run. Found in the M5 manual recheck. (S) Decided in D-100.
- [x] B-107 Server processes started by tests still leak: after the M5 agent runs, 2 `dist/index.js` processes had parent pid 1, one with a test `--import` hook. Find the test that does not stop its child (B-026). Found in the M5 manual recheck. (S) Cause: not a test. When a client dies with its pipes unread, the stdio transport closes on a stdin or stdout error and pauses stdin. No stdin `end` follows, and the bridge listener keeps the server running with parent pid 1. An E2E test that timed out during harness start showed it. The server now shuts down when the transport closes (`index.ts`; TSD-03 section 2). Test: `shutdown.test.ts` B-107.
- [x] B-109 A cross-site iframe's document request never ends in the tab session, so `networkidle` ends at `timeoutMs` on such pages. Count an iframe document request in the in-flight count only until its response, and count it as ended at its response (D-108). Found in M6 by the code review. (S)
- [x] B-112 After `npm run bench -- --real` ended and its servers closed the socket with 1000, the extension did not connect to the session server again for more than 60 s, and tool calls gave `NOT_CONNECTED`. It connected when the user opened the popup. FR-C3 and FR-C7 expect a reconnect by backoff (at most 30 s) or by the 30 s keep-alive alarm. Find the cause. Found in the M6 manual check. (M) Cause: a connection attempt had no time limit, and the alarm, the backoff, and the popup start no attempt while one exists. A port forward that keeps the socket open stops all reconnects. Fix (D-107): a 10 s connect deadline, and a check of the keep-alive alarm at each service worker start. Only a verified `hello` resets the failure count (D-109). Test: BP-18.

## M7: Media

- [x] B-070 Tool `upload_image`: DataTransfer path for `imageId` and `base64`; CDP path for host `path` with `FILE_ACCESS_REQUIRED`. (M) Decide: is `mimeType` required with `base64`? Decided in D-110. Also D-115.
- [x] B-071 GIF recorder hooks, frame store, export with `gifenc`. Tool `gif_creator`. (M) Decide: allowed characters in `filename`, so the file stays in `recordings/`. Decided in D-111. Also D-112 to D-114.
- [x] B-072 Tests CS-9, CS-10, DL-5, MS-6, GF-1. (S) CS-9, CS-10, and DL-5 are in `e2e/upload.spec.ts`. MS-6 is in `packages/mcp-server/test/gif-creator-tool.test.ts`. GF-1 is in `e2e/gif.spec.ts`.

## M8: Shortcuts and plan

- [x] B-080 `shared/shortcuts.ts`: schema, placeholder interpolation, type-preserving substitution. (S) Decide: rules for `params[].required` and `default`, and whether each `{{x}}` must be a declared param. Decided in D-117. Also D-119.
- [x] B-081 Tools `shortcuts_list`, `shortcuts_save`. Extension storage handlers. (S) Also D-120 to D-122.
- [x] B-082 Shortcut runner and tool `shortcuts_execute`. (M) Also D-123 and D-125.
- [x] B-083 Options page: list, JSON editor, import, export. (M) Also D-126. The export and import round trip is the E2E test OP-1 in `e2e/options.spec.ts`.
- [x] B-084 Tool `update_plan`, `plan.set`, popup plan section with Approve. (M) Decide: length limits for `title`, `steps`, and `domains`. Decided in D-118. Also D-127.
- [x] B-085 Tests MS-4, MS-5, MS-12, SC-1, PL-1, EX-13. (S) MS-4 and MS-5 are in `packages/mcp-server/test/shortcuts-execute.test.ts`. SC-1 is in `e2e/shortcuts.spec.ts`. MS-12 is in `packages/mcp-server/test/tools.test.ts`. PL-1 and EX-13 are in `e2e/plan.spec.ts`.

## M9: Release readiness

- [~] B-090 `README.md`: setup on macOS, token, `.mcp.json`, Load unpacked, verification, troubleshooting (Ports panel, infobar, port conflicts, file access for uploads). (M)
- [x] B-091 Test MS-3 (clean stdout) over the full E2E run. (S) Test: `startServer` taps the raw stdout of each server (`e2e/stdout-check.ts`) and fails `close`, the harness fixture, and `e2e/bench.ts` on a line that is not JSON-RPC 2.0. The SDK drops non-JSON lines silently, so it cannot do this check. `e2e/stdout-check.spec.ts` shows that a bad line fails.
- [ ] B-092 Soak test: a Node script in the container runs two MCP client processes against real Chrome on macOS for 60 minutes. It alternates the clients every 10 minutes (session switch) and runs a tool call every 10 s. The user stops the service worker every 5 minutes from `chrome://serviceworker-internals`. The script reports unrecovered failures. (M) Script: `npm run soak` (`e2e/soak.ts`, D-104 pattern). Failure rule and stop schedule: D-135, D-137 (recovery window from the end of the failed call, tail calls for 60 s at most, fixture page `http://localhost:8080/article.html` with `--real`). Procedure: PLAN section 5.1. Container runs (2026-11-26, Playwright Chromium, 4 min, service worker stops with CDP `Target.closeTarget`): with a switch and a stop each 1 min, 24 calls, 12 `NOT_CONNECTED` failures, all recovered, 4 takeovers with a maximum of 704.7 ms, 0 socket violations, clean stdout. With a switch and a stop each 2 min (stops at 1 min and 3 min), 24 calls, 6 `NOT_CONNECTED` failures, all recovered by the same server after 30.0 s (keep-alive alarm), 1 takeover of 440.0 ms, 0 socket violations, clean stdout. Open: the 60-minute run of the user with `--real` on macOS.
- [x] B-093 Manual macOS checklist (PLAN section 5), done by the user. (S) Done on 2026-11-26. Result: PLAN section 3, M9.
- [ ] B-094 Privacy check: grep the built bundles for URLs. During the soak, record a Chrome net-log and filter it to requests started by the extension; only `127.0.0.1` may appear. In the container, `ss -tanp` shows the server process uses only loopback sockets. (S) Scope and results: D-136. The bundle scan also reads `packages/shared/dist`, because the server loads the shared package from it at run time. Procedure: PLAN section 5.2. Scripts: `npm run privacy:bundles`, `npm run privacy:sockets` (the soak also runs this check after each call), `npm run privacy:netlog`. Container results (2026-11-26): the bundle scan passes with 0 unreviewed URLs (4 reviewed zod strings, 5 comment URLs in `content.js`). The socket check passes. In a Playwright Chromium net-log, the bridge request is a `URL_REQUEST_START_JOB` with the initiator `chrome-extension://<id>`. The filter gives PASS on a normal run, FAIL on an extension `fetch` to `example.test`, INCONCLUSIVE with another extension ID, and PASS on a log that Chrome did not close. A `navigate` of an MCP tab also has the extension as initiator (request type `main frame`), so a navigation to a host that is not loopback during the log fails the check. Open: the net-log of the user during the soak on macOS. Not verified: Chrome on macOS writes the same `initiator` field.
- [x] B-095 Review all Proposed decisions with the product owner. (S) The product owner accepted D-036, D-037, D-039, D-082 to D-084, D-103, and D-104 on 2026-11-25.
- [x] B-108 A call whose result the agent does not get (a `javascript_tool` call that already returned `TIMEOUT`, or a call abandoned for a dialog) can use up the one `DEBUGGER_DETACHED` result when its late CDP rejection arrives (D-100). The next call then attaches again without the result, and the infobar comes back after a user cancel. Use up the `declined` mark only for a call that the agent still waits for. Found in M6 by B-106. (S) Cause: `send` used up the mark when the rejection arrived, also for a call whose result the server had already given to the agent. Fix: the router gives the error of a call that the agent still waits for to `reportDetached`, and only that function uses up the mark. A call that a dialog resolved, or whose deadline passed, does not report (TSD-04 section 7). Test: EX-31.
- [x] B-110 In the M6 manual check, `computer` `type` into an email field returned `type: inserted 18 characters`, but the field value stayed empty. The 1Password inline menu was open at the field, and the next CDP call gave `DEBUGGER_BLOCKED`. Possible cause: the menu frame had the focus, so `Input.insertText` went into it. Find the cause. If `type` can report success while the page gets no text, decide how the result shows it. Found in the M6 manual check. (S) Decided in D-130. Cause: `Input.insertText` inserts into the focused frame. IN-22 shows it in Chromium with a cross-origin iframe: the iframe field gets the text, the top field stays empty, and `type` reports success. The `chrome-extension://` frame of 1Password is not verified. Fix (D-130): the content script op `focus.describe` checks the focused element before the insert. If it is not editable, the result adds `warning: focus is on <description> [<ref>], not on an editable element` (TSD-06 section 3.4). Test: IN-22.
- [x] B-111 `read_console_messages` in real Chrome also shows the messages of other extensions' content scripts (for example `Enkrypt: Hello from IN (inject.js)` and `ObjectMultiplex` warnings from `contentscript.js`). These are not page messages. Decide: drop console entries from the execution contexts of extensions, as the network buffer drops their requests? Found in the M6 manual check. (S) Decided in D-131. Fix: `observe.ts` tracks the extension contexts from `Runtime.executionContextCreated` (`auxData.type` `isolated` or a `chrome-extension:` origin) and drops their entries. It also drops entries whose stack frames all have `chrome-extension:` URLs (TSD-07 section 2.1.1). The network buffer uses the same stack rule for the initiator stack (D-134, TSD-07 section 3.1). Tests: OB-12, OB-13, OB-15 (unit), OB-14 (E2E with a second test extension).
- [x] B-113 Unit test flake: one `npx vitest run --maxWorkers=2` run of 5 during M7 (after B-070) had 1 failed test, and the output did not keep the test name. My 7 later runs passed. It occurred again on 2026-11-23: `packages/extension/test/connection.test.ts` "sets the popup error after 3 failures before open" failed at line 355, because `lastError` was already "Cannot connect: check the port, the token, and the VS Code port forward" before the loop. The test comes from M6 (B-112, commit c4ae2d2). In M8 on 2026-11-25 it failed in 3 of 4 first runs (after B-082, and twice after the review fixes of B-080 and B-081), and each rerun passed. It failed again after the follow-up review fixes (commit 350b9e2). Find the cause. Found in M7. (S) Cause: the test, not the source. The test advanced the fake clock by 31 s after each close. The next connect waits on real WebCrypto, so its socket opened either during or after the advance. When it opened during the advance, its 10 s connect deadline (D-107) fired in the same advance and counted a second failure. CPU load made this more frequent. Fix: the test advances by the backoff step only and checks the socket count. Test: "sets the popup error after 3 failures before open".
- [x] B-114 The TSD-04 NV-5 row says that Playwright cannot turn on file access. In the test browser, an unpacked extension has file access by default, and `e2e/launch.ts` option `fileAccess: false` turns it off (DL-5). Correct the NV-5 row, and check that NV-5 still tests what it says. Found in M7 by B-070. (S)
- [x] B-115 No test checks the router registrations in `packages/extension/src/background.ts`: `upload.path` must use the default debugger attach (an attach refusal gives `DEBUGGER_BLOCKED`), and `page.upload` must use `ifPossible` (D-094). A test needs chrome API stubs that load `background.ts`. Found in the M7 code review. (S)
- [x] B-116 `gifenc` `quantize` blocks the event loop on frames with many colors, also with the 250000-pixel palette input (TSD-03 section 5). For 8 JPEG noise frames of 1280x800 px, the longest block was 0.46-0.58 s at export width 800 and 1.4-2.5 s at width 1280. The time follows the number of distinct colors, not the pixel count. Measured options: `quantize` option `format: "rgb444"` (at most 4096 color bins) gave 0.03-0.17 s; a worker thread would also work. Decide which, because `rgb444` changes the palette quality. Found in the M7 code review. (S) Decided in D-116.
- [x] B-117 `upload_image` with a `coordinate` finds the drop target with `document.elementFromPoint`, which stops at the shadow host. A drop zone that listens inside an open shadow root does not get the drop, and the output still says `Dropped ... on <host>`. A `ref` drop on the inner element works. Decide: use the deep hit test of `geom.hitTest` (TSD-05 section 8, D-115)? Found in the second M7 code review. (S) Decided in D-132. Fix: `page.upload` uses the deep hit test of `geom.hitTest` for a coordinate (TSD-05 section 8). Test: CS-16 (E2E, shadow drop zone in `drop-zone.html`).
- [x] B-118 `shortcuts_list` stops at the first shortcut line that does not fit in the 80000-character cap (D-122). `ShortcutSchema` has no length limit on `name`, `description`, or parameter descriptions. So one imported shortcut with a description of about 80000 characters hides itself and all later shortcuts, and the agent cannot see their ids to delete them. Decide: limit those lengths in the schema, or skip a line that does not fit and show the later ones. Found in the M8 code reviews (twice). (S) Decided in D-133 and D-138 (a string parameter `default` has at most 500 characters).
- [x] B-119 The test "4001 retries every 250 ms for 5 s, then uses the backoff" in `packages/extension/test/connection.test.ts` advances the fake clock by 31 s while a socket is pending. The 10 s connect deadline (D-107) of that socket then fires, so some of the 3 failures that the test counts are deadline failures, not the close failures that its comment describes. Make the test count only close failures, as B-113 did. Found in M9 by B-113. (S) Fix: after the fast window, the test advances by the backoff step only (`BACKOFF_DELAYS_MS`) and checks the socket count, so only close failures count.
- [ ] B-120 If the late CDP rejection of an abandoned call arrives before `onDetach`, a new gated call that starts between the two can attach the debugger again, and the infobar comes back after a user cancel. The gap is probably one IPC round trip (an estimate). Found in M9 by B-108. (S)
- [ ] B-121 When the service worker starts again and takes over an existing debugger session, Chrome may not report the existing execution contexts again (TSD-07 section 2.1.1, not verified). The console buffer then drops content script entries by the stack rule only (D-134) until the next navigation. Verify it, and change the debugger setup (TSD-04) if needed. Found in M9 by B-111. (S)
- [ ] B-122 The B-108 check "the agent still waits" (`router.ts` `runAndReport`) misses two cases. When a takeover or a reconnect replaces the socket, `connection.ts` drops the reply, but `reportDetached` already ran. The server timer starts at send and the extension deadline at `arrivedAt`, so in the transit time the server has returned `TIMEOUT` while the extension still reports. In both cases a detach during the call uses up the `declined` mark that the agent never got. Found in the M9 code review. (S)
- [ ] B-123 TSD-05 section 4.2 gives the `contenteditable` values that `read_page` counts as editable. Check that the code compares the value without case and that an invalid value takes the state of the parent, as the `type` focus check does (D-130, TSD-06 section 3.4). Found in M9 by the review fixes. (S)
- [ ] B-124 Soak tail gap (D-137): tail calls after the planned end start only in the first 60 s. A client timeout that starts at the last tick before the end ends after the tail, so it counts as unrecovered and the soak gives a false FAIL. It needs a 60 s hang on 1 of 360 ticks. If a real soak shows it, read the log line of that call. Found in the second M9 code review. (S)
- [ ] B-125 The real soak setup fails with `NOT_CONNECTED: no extension connected within 5000 ms` if no server listens on the bridge port before the start. The extension is then in its reconnect backoff, which can take more than 5 s (TSD-01 section 7). Found on 2026-11-26: two 1-minute real soaks after another soak failed this way. Workaround: make one browser tool call in Claude Code before the soak, so that a server listens and the extension connects. (S)

## Later (not planned for v1)

- [ ] B-901 Iframe support in DOM tools: same-origin first, then cross-origin through `allFrames` injection and frame-relative coordinates.
- [ ] B-902 Relay mode for simultaneous sessions (hub with leader election). Replaces or extends D-008.
- [ ] B-903 Interactive domain approval (notification with buttons) instead of popup-only approval.
- [x] B-904 Dedicated agent window: covered by B-031 (D-024).
- [ ] B-905 Per-key typing mode for `type` (`keyDown`/`keyUp` per character) for sites that listen to key events.
- [ ] B-906 Pause switch in the popup that rejects all tool calls (`AGENT_PAUSED`). Not in v1 scope because nobody requested it.
- [ ] B-907 Persist console and network buffers in `chrome.storage.session` to survive worker restarts.
- [ ] B-908 Stable extension id through a manifest `key`, so the server can pin the Origin by default.
- [ ] B-909 Click markers drawn on GIF frames.
- [ ] B-910 `resize_window` option to set the viewport size instead of the window size.
- [ ] B-911 Linux and Windows host testing.
- [ ] B-912 HAR export from the network buffer.
- [ ] B-913 CI workflow that runs build, lint, unit tests, and E2E on each push (needs a hosted remote).
