# Backlog

Status: `[ ]` to do, `[~]` in progress, `[x]` done. IDs are stable. Do not reuse an ID. Milestones are defined in [PLAN.md](PLAN.md).

Sizes are **estimates**: S (under half a day), M (half a day to two days), L (more than two days).

## M0: Repository and tooling

- [ ] B-001 Root `package.json` with npm workspaces and scripts `build`, `typecheck`, `lint`, `test`, `test:e2e`, `dev:extension`, `token`. (S)
- [ ] B-002 `tsconfig.base.json` (strict, ES2022, `moduleResolution: bundler` for the extension, `node16` for the server) and project references. (S)
- [ ] B-003 ESLint flat config: `import/no-extraneous-dependencies`, `no-console` in `mcp-server`, a custom rule or `no-restricted-syntax` for `fetch`/`XMLHttpRequest` and non-localhost URL literals. Prettier. (M)
- [ ] B-004 Vitest workspace config. (S)
- [ ] B-005 `.gitignore`: `node_modules`, `dist`, `.local-browser-mcp/`, `test-results`, `playwright-report`. (S)
- [ ] B-006 Dockerfile: install Playwright Chromium and its system libraries at image build, with the same exact version as `@playwright/test` in `package.json`. Set `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`. (S)
- [ ] B-007 `devcontainer.json`: port 18765, `LOCAL_BROWSER_MCP_TOKEN` from `localEnv`, `postCreateCommand: npm ci`. (S)
- [ ] B-008 Check which `zod` major version the current `@modelcontextprotocol/sdk` accepts. Pin both. Record the result in DECISIONS.md. (S)

## M1: Protocol, bridge, and first connection

- [ ] B-010 `shared`: protocol envelopes, error codes, close codes, `hello` schema. (S)
- [ ] B-011 `mcp-server`: config, stderr logger with redaction, `McpServer` over stdio with zero tools. (S)
- [ ] B-012 `BridgeServer`: `verifyClient` auth (subprotocol and Bearer), Origin check, single connection, `hello`, heartbeat, request correlation, timeouts. (M)
- [ ] B-013 Extension build script (esbuild, static copy, generated PNG icons). (M)
- [ ] B-014 Extension `connection.ts`, `badge.ts`, `settings.ts`, keep-alive alarm. (M)
- [ ] B-015 Popup: status, port, token (show, generate, copy, setup help). (M)
- [ ] B-016 Tests BP-1 to BP-7, BP-10. (M)

## M2: Session takeover

- [ ] B-020 `ownership.ts`: bind at startup, `acquiring` state, `bridge.release` control role, retry bind. (M)
- [ ] B-021 Close code 4001 with fast reconnect in the extension. (S)
- [ ] B-022 Graceful shutdown on stdin end and signals. (S)
- [ ] B-023 Tests BP-8, BP-9, MS-7, MS-8. (M)

## M3: Tabs, permissions, navigation

- [ ] B-030 `shared/tools.ts` skeleton, tool registration, dispatch pipeline, formatter helpers. (M)
- [ ] B-031 `tabGroup.ts` and tools `tabs_context_mcp`, `tabs_create_mcp`. (M)
- [ ] B-032 `permissions.ts`: MCP group check, restricted URLs, allowlist matcher in `shared`. (M)
- [ ] B-033 `navigation.ts` and tool `navigate` (`domcontentloaded`, `load`; `networkidle` lands in M6). (M)
- [ ] B-034 Tool `resize_window`. (S)
- [ ] B-035 Popup permissions section. (S)
- [ ] B-036 E2E harness: Playwright launches Chromium with the extension, an MCP `Client` spawns the server, the fixture site is served locally, and the token is injected into extension storage. (L)
- [ ] B-037 Tests MS-1, MS-2, EX-1 to EX-3, EX-5 to EX-7. (M)

## M4: DOM tools (content script)

- [ ] B-040 Content script injection and messaging (`contentBridge.ts`). (S)
- [ ] B-041 Ref registry. (S)
- [ ] B-042 Tree builder and tool `read_page`. (L)
- [ ] B-043 Tool `find`. (M)
- [ ] B-044 Tool `get_page_text` (Readability and fallback). (M)
- [ ] B-045 Tool `form_input`. (M)
- [ ] B-046 Fixture pages: login form, React 18 controlled form, Vue 3 form, shadow DOM, article, long list. (M)
- [ ] B-047 Tests CS-1 to CS-8, CS-11. (M)

## M5: CDP input, capture, JavaScript

- [ ] B-050 `debugger.ts`: attach, detach, `getTargets` re-adoption, event routing. (M)
- [ ] B-051 `shared/keys.ts` parser, key table, macOS command table. (M)
- [ ] B-052 Mouse actions with ref targets and hit-test warnings. (M)
- [ ] B-053 `type`, `key`, `scroll`, `scroll_to`, `wait`. (M)
- [ ] B-054 `left_click_drag` with drag interception. (M)
- [ ] B-055 Screenshot pipeline with scaling, throttle, tab activation. Screenshot store in the server. (M)
- [ ] B-056 `zoom`. (S)
- [ ] B-057 Tool `javascript_tool`. (M)
- [ ] B-058 Tests IN-1 to IN-13, EX-4, EX-8. (L)

## M6: Console and network

- [ ] B-060 `observe.ts` console buffer and formatting. Tool `read_console_messages`. (M)
- [ ] B-061 Network buffer, bodies. Tool `read_network_requests`. (M)
- [ ] B-062 In-flight counter and `networkidle` for `navigate`. (S)
- [ ] B-063 Tests OB-1 to OB-10. (M)

**MVP checkpoint after M6:** all P0 tools work end to end.

## M7: Media

- [ ] B-070 Tool `upload_image`: DataTransfer path for `imageId` and `base64`; CDP path for host `path`. (M)
- [ ] B-071 GIF recorder hooks, frame store, export with `gifenc`. Tool `gif_creator`. (M)
- [ ] B-072 Tests CS-9, CS-10, MS-6. (S)

## M8: Shortcuts and plan

- [ ] B-080 `shared/shortcuts.ts`: schema, placeholder interpolation, type-preserving substitution. (S)
- [ ] B-081 Tools `shortcuts_list`, `shortcuts_save`. Extension storage handlers. (S)
- [ ] B-082 Shortcut runner and tool `shortcuts_execute`. (M)
- [ ] B-083 Options page: list, JSON editor, import, export. (M)
- [ ] B-084 Tool `update_plan`, `plan.set`, popup plan section with Approve. (M)
- [ ] B-085 Tests MS-4, MS-5, plan approval E2E. (S)

## M9: Release readiness

- [ ] B-090 `README.md`: setup on macOS, token, `.mcp.json`, Load unpacked, verification, troubleshooting (Ports panel, infobar, port conflicts). (M)
- [ ] B-091 Test MS-3 (clean stdout) over the full E2E run. (S)
- [ ] B-092 Soak test script: 60 minutes, worker stops every 5 minutes, session switch every 10 minutes. (M)
- [ ] B-093 Manual macOS checklist (PLAN section 5), done by the user. (S)
- [ ] B-094 Privacy check: grep the built bundles for URLs; Chrome net-export during the soak shows only `127.0.0.1`. (S)
- [ ] B-095 Review all Proposed decisions with the product owner. (S)

## Later (not planned for v1)

- [ ] B-901 Iframe support in DOM tools: same-origin first, then cross-origin through `allFrames` injection and frame-relative coordinates.
- [ ] B-902 Relay mode for simultaneous sessions (hub with leader election). Replaces or extends D-008.
- [ ] B-903 Interactive domain approval (notification with buttons) instead of popup-only approval.
- [ ] B-904 Dedicated agent window, so screenshots do not change the active tab in the user's window.
- [ ] B-905 Per-key typing mode for `type` (`keyDown`/`keyUp` per character) for sites that listen to key events.
- [ ] B-906 Pause switch in the popup that rejects all tool calls (`AGENT_PAUSED`). Removed from v1 scope because nobody requested it.
- [ ] B-907 Persist console and network buffers in `chrome.storage.session` to survive worker restarts.
- [ ] B-908 Stable extension id through a manifest `key`, so the server can pin the Origin by default.
- [ ] B-909 Click markers drawn on GIF frames.
- [ ] B-910 `resize_window` option to set the viewport size instead of the window size.
- [ ] B-911 Linux and Windows host testing.
- [ ] B-912 HAR export from the network buffer.
