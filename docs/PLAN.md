# Development plan

| | |
|---|---|
| Date | 2026-11-20 |
| Inputs | [PRD](PRD.md), [SDD](SDD.md), [TSDs](tsd/), [DECISIONS](DECISIONS.md) |
| Tasks | [BACKLOG](BACKLOG.md) (B-xxx ids) |

## 1. Approach

- Build a thin vertical slice first: one tool working from Claude Code to real Chrome (M1-M3). Then add tool families on that path.
- Each milestone ends with automated checks that pass in the container, plus a short manual check in real Chrome on macOS where the milestone touches host behavior.
- Write the zod schema in `shared` before the handler, for each tool. Generate the MCP JSON schema from it, so TSD-02, the server, and the extension cannot drift.
- Use the E2E harness (B-036) as soon as it exists. Each later tool lands with its E2E test in the same change.

## 2. Milestones

Sizes are **estimates** in focused working days. They assume one developer working with Claude Code.

| Milestone | Result | Depends on | Size (estimate) |
|---|---|---|---|
| M0 Repository and tooling | Empty packages build, lint, and test. Chromium for E2E survives a container rebuild. | none | 1 |
| M1 Protocol and first connection | Badge `ON` in real Chrome through the VS Code forward. | M0 | 2-3 |
| M2 Session takeover | A second Claude Code session gets the browser on its first tool call. | M1 | 1-2 |
| M3 Tabs, permissions, navigation | `tabs_context_mcp`, `tabs_create_mcp`, `navigate`, `resize_window`. E2E harness runs. | M2 | 3-4 |
| M4 DOM tools | `read_page`, `find`, `get_page_text`, `form_input` | M3 | 3-4 |
| M5 CDP input, capture, JavaScript | `computer` (all actions), `javascript_tool` | M3 | 4-5 |
| M6 Console and network | `read_console_messages`, `read_network_requests`, `networkidle` | M5 | 2 |
| **MVP** | All P0 requirements | M0-M6 | |
| M7 Media | `upload_image`, `gif_creator` | M4, M5 | 2 |
| M8 Shortcuts and plan | `shortcuts_list`, `shortcuts_save`, `shortcuts_execute`, `update_plan`, options page | M3 (M7 for GIF steps) | 2-3 |
| M9 Release readiness | README, soak test, privacy check, manual checklist, decision review | all | 2 |

M4 and M5 both depend only on M3, so they can run in parallel. M5 is on the critical path because M6 needs its debugger manager.

## 3. Milestone details

Each milestone lists its tasks and the checks that show it is complete. Run every check before marking the milestone done in BACKLOG.md.

### M0: Repository and tooling

Tasks: B-001 to B-008.

Steps:

1. Create the workspaces and configs (B-001 to B-005).
2. Add Playwright Chromium to the Dockerfile (B-006). Warning: the Playwright version in the Dockerfile and in `package.json` must be identical. A mismatch makes Playwright look for a browser build that the image does not have.
3. Update `devcontainer.json` (B-007).
4. Check the SDK and zod compatibility (B-008).

Checks:

- [ ] `npm ci && npm run build && npm run lint && npm test` exits 0.
- [ ] After a container rebuild, `npx playwright --version` matches `package.json`, and a smoke test launches Chromium headless.
- [ ] A test file with `fetch("https://example.com")` in `packages/extension` fails lint.
- [ ] DECISIONS.md has the zod/SDK entry.

### M1: Protocol and first connection

Tasks: B-010 to B-016.

Steps:

1. Shared envelopes and schemas.
2. Server: stdio MCP with zero tools, then the bridge.
3. Extension: build, connection, badge, popup.
4. Integration tests with a Node WebSocket client acting as the extension.

Checks:

- [ ] BP-1 to BP-7 and BP-10 pass.
- [ ] Claude Code lists the `local-browser` server as connected (`claude mcp list`).
- [ ] **Manual (user):** load `packages/extension/dist` in Chrome on macOS, paste the token, and see `ON`. Stop the server and see `OFF` within 60 s. Start it and see `ON` within 30 s.

### M2: Session takeover

Tasks: B-020 to B-023.

Checks:

- [ ] BP-8, BP-9, MS-7, MS-8 pass.
- [ ] **Manual (user):** start Claude Code in a terminal and in the VS Code panel. Call a tool from each in turn. Each call works. The popup owner label changes each time.

### M3: Tabs, permissions, navigation

Tasks: B-030 to B-037.

Steps:

1. Tool layer skeleton and dispatch pipeline (B-030).
2. Tab group, then tools (B-031).
3. Permission gate (B-032).
4. Navigation, resize, popup permissions (B-033 to B-035).
5. E2E harness (B-036). This is the largest risk in M3: extension loading in headless Chromium. If `--headless=new` cannot load the extension, use `xvfb-run` with headed Chromium and add `xvfb` to the Dockerfile.

Checks:

- [ ] MS-1, MS-2, EX-1 to EX-3, EX-5 to EX-7 pass.
- [ ] `npm run test:e2e` runs in the container with no display attached.
- [ ] **Manual (user):** ask Claude "open example.com in the agent tab group" and see an orange "MCP Agent" group with the page.

### M4: DOM tools

Tasks: B-040 to B-047.

Checks:

- [ ] CS-1 to CS-8 and CS-11 pass.
- [ ] `read_page` on the long-list fixture (5000 items) returns in under 1 s and is truncated with a marker.
- [ ] **Manual (user):** `read_page` and `form_input` on a real React site sign-in form (any site the user picks).

### M5: CDP input, capture, JavaScript

Tasks: B-050 to B-058.

Checks:

- [ ] IN-1 to IN-13, EX-4, EX-8 pass.
- [ ] **Manual (user), on a Retina Mac:** a screenshot is the viewport's CSS size. A click at a point read from the screenshot hits that element. `cmd+a` then `Backspace` clears a text field. The debugging infobar appears, and cancelling it gives `DEBUGGER_DETACHED` once.

### M6: Console and network

Tasks: B-060 to B-063.

Checks:

- [ ] OB-1 to OB-10 pass.
- [ ] MVP review: every P0 row in PRD sections 6.1-6.4 has a passing test or a completed manual check. List any gaps in BACKLOG.md.

### M7: Media

Tasks: B-070 to B-072.

Checks:

- [ ] CS-9, CS-10, MS-6 pass.
- [ ] A recorded 10-action session exports a GIF under 5 MB at width 800, and it opens in macOS Preview from the bind-mounted `.local-browser-mcp/recordings/`.

### M8: Shortcuts and plan

Tasks: B-080 to B-085.

Checks:

- [ ] MS-4, MS-5 pass.
- [ ] E2E: save a 4-step login shortcut with `{{email}}`, list it, execute it against the fixture, and see the logged-in state.
- [ ] E2E: `update_plan` with a blocked domain lists it as blocked. After a simulated Approve in the popup, `navigate` to it succeeds.

### M9: Release readiness

Tasks: B-090 to B-095.

Checks:

- [ ] A fresh clone, set up by following README.md only, reaches `ON` in under 10 minutes (timed by the user).
- [ ] 60-minute soak: zero unrecovered disconnects.
- [ ] Net-export from the soak shows no host other than `127.0.0.1`.
- [ ] Each Proposed entry in DECISIONS.md is Accepted, changed, or superseded.

## 4. Risks to the plan

| Risk | Milestone | Response |
|---|---|---|
| Extensions do not load in headless Chromium in the container | M3 | `xvfb-run` with headed Chromium (one Dockerfile line). |
| Headless Chromium differs from Chrome on macOS for `captureVisibleTab`, device scale, or the `cmd` commands | M5 | These items have required manual checks. Do not mark M5 done on E2E alone. |
| `@modelcontextprotocol/sdk` API changes (tool registration, zod version) | M0, M3 | B-008 pins versions before any tool code exists. |
| VS Code maps a different host port | M1 | Popup shows the port and the last error. README covers the Ports panel. |
| The scope grows during build (pause switch, iframes, relay mode) | all | New ideas go to the BACKLOG "Later" section, and the user decides. |

## 5. Manual macOS checklist (B-093)

The user runs this in Chrome on macOS, with the Dev Container open in VS Code.

1. `npm run build` in the container.
2. In Chrome, open `chrome://extensions`, turn on Developer mode, click "Load unpacked", and select `<repo on Mac>/packages/extension/dist`.
3. Open the popup. Generate a token. Add `export LOCAL_BROWSER_MCP_TOKEN=<token>` to `~/.zshrc`.
4. Quit VS Code fully (Cmd+Q), reopen it, and reopen the folder in the container. Check that `echo $LOCAL_BROWSER_MCP_TOKEN` in the container prints the token.
5. Start Claude Code. Check that the badge shows `ON`. If it does not, check the VS Code Ports panel for the host port of 18765, and set that port in the popup.
6. Ask Claude: "Use tabs_context_mcp with createIfEmpty, open the fixture or example.com, take a screenshot, and click the first link."
7. Check the items in the M1, M2, and M5 manual checks.
8. Close the agent tab group. Ask Claude for a screenshot. The error is `TAB_NOT_FOUND` or `TAB_NOT_IN_GROUP` with a hint.

## 6. Definition of done (each task)

- Code, zod schema, and TSD agree.
- Unit or E2E test for the behavior. Manual check recorded if the task is in a manual checklist.
- `npm run build && npm run lint && npm test` pass.
- BACKLOG.md updated.
- DECISIONS.md entry for any new design decision.
