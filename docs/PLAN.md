# Development plan

Inputs: [SPEC](SPEC.md), [PRD](PRD.md), [SDD](SDD.md), [TSDs](tsd/), [DECISIONS](DECISIONS.md). Tasks: [BACKLOG](BACKLOG.md) (B-xxx ids).

## 1. Approach

- Build a thin vertical slice first: one real tool working from Claude Code to real Chrome in M1. Then add tool families on that path.
- Each milestone ends with automated checks that pass in the container, plus a short manual check in real Chrome on macOS where the milestone touches host behavior.
- Define all 18 tool schemas in `shared` in M1, with stub handlers (D-033). The MCP JSON schema comes from them. Test MS-13 compares them with TSD-02, so the code and the catalog cannot drift without a failing test.
- Use the E2E harness (B-036) as soon as it exists. Each later tool lands with its E2E test in the same change.
- Verify each "not verified" platform claim in the TSDs with a test before the milestone that depends on it is complete.

## 2. Milestones

Sizes are **estimates** in focused working days, summed from the task sizes in BACKLOG.md (S ≈ 0.25, M ≈ 1, L ≈ 3). They assume one developer working with Claude Code.

| Milestone | Result | Depends on | Size (estimate) |
|---|---|---|---|
| M0 Repository and tooling | Empty packages build, lint, and test. Chromium for E2E survives a container rebuild. | none | 3 |
| M1 Protocol, first connection, first tool | Badge `ON` in real Chrome through the VS Code forward. `tabs_context_mcp` works from Claude Code. | M0 | 9.75 |
| M2 Session takeover | A second Claude Code session gets the browser on its first tool call. | M1 | 2.5 |
| M3 Permissions, navigation, E2E harness | `navigate`, `resize_window`, network-layer allowlist. E2E harness runs. Capture spike done. | M1 | 7.75 |
| M4 DOM tools | `read_page`, `find`, `get_page_text`, `form_input` | M3 | 8.75 |
| M5 CDP input, capture, JavaScript, dialogs | `computer` (all actions), `javascript_tool`, dialog handling | M4 | 11.25 |
| M6 Console, network, benchmark | `read_console_messages`, `read_network_requests`, `networkidle`, NFR-3 numbers | M5 | 4.25 |
| **MVP** | All P0 requirements | M0-M6 | 47.25 |
| M7 Media | `upload_image`, `gif_creator` | M4, M5 | 2.25 |
| M8 Shortcuts and plan | `shortcuts_list`, `shortcuts_save`, `shortcuts_execute`, `update_plan`, options page | M5 | 3.75 |
| M9 Release readiness | README, soak test, privacy check, manual checklist, decision review | all | 3 |
| **v1.0** | All P0 and P1 requirements | M0-M9 | 56.25 |
| M10 Approval prompt | A call to a host that the allowlist does not match waits for Allow Once, Allow Always, or Deny in Chrome (D-148) | v1.0 | 5.25 |

M2 and M3 both depend only on M1, so they can run in parallel. The critical path is M0, M1, M3, M4, M5, M6. M5 depends on M4 because clicks by ref, `scroll_to`, and hit tests use the content script and ref registry from M4.

## 3. Milestone details

Each milestone lists its tasks and the checks that show it is complete. Run every check before marking the milestone done in BACKLOG.md.

### M0: Repository and tooling

Tasks: B-001 to B-009.

Steps:

1. Create the workspaces and configs (B-001 to B-005).
2. Warning: the Playwright version in the Dockerfile and in `package.json` must be identical. A mismatch makes Playwright look for a browser build that the image does not have. Add Playwright Chromium to the Dockerfile (B-006).
3. Update `devcontainer.json` and add `.mcp.json` (B-007, B-009).
4. Confirm the MCP SDK v2 API (B-008).

Checks:

- [x] `npm ci && npm run build && npm run lint && npm test` exits 0.
- [x] After a container rebuild, `npx playwright --version` matches `package.json`, and a smoke test launches Chromium with a trivial unpacked extension and reads its service worker URL.
- [x] A test file with `fetch("https://example.com")` in `packages/extension` fails lint.
- [x] TSD-03 section 3.1 names the confirmed v2 API.

### M1: Protocol, first connection, first tool

Tasks: B-010 to B-019, B-024, B-030, B-031.

Steps:

1. Shared envelopes and schemas.
2. Server: token loading, stdio MCP, the bridge, then the tool layer.
3. Extension: build, connection, badge, popup, agent window.
4. Tool `tabs_context_mcp` and `tabs_create_mcp` end to end.
5. Integration tests with a Node WebSocket client acting as the extension.

Checks:

- [x] All tests listed in B-016 and B-024 pass.
- [x] `claude mcp list` shows the `local-chrome` server as connected.
- [x] **Manual (user):** load `packages/extension/dist` in Chrome on macOS, run `npm run token`, paste the token, and see `ON`. Stop the server and see `OFF` within 60 s. Start it and see `ON` within 30 s.
- [x] **Manual (user):** ask Claude to call `tabs_context_mcp` with `createIfEmpty: true`. A new Chrome window opens behind the current one, with an orange "MCP Agent" group. The current window does not change.

### M2: Session takeover

Tasks: B-020 to B-023.

Checks:

- [x] All tests listed in B-023 pass.
- [x] **Manual (user):** start Claude Code in a terminal and in the VS Code panel. Call `tabs_context_mcp` from each in turn. Each call works. The popup owner label changes each time and tells the two sessions apart.

### M3: Permissions, navigation, E2E harness

Tasks: B-032 to B-039.

Steps:

1. Permission gate and MCP tab set (B-032).
2. Network rules (B-039).
3. Navigation, resize, popup permissions (B-033 to B-035).
4. E2E harness (B-036). Launch Chromium headless with `channel: "chromium"`. The M0 smoke test (`e2e/smoke.spec.ts`) shows that extensions load this way in the container without a display, so `xvfb` is not needed.
5. Capture spike on real Chrome (B-038), early in the milestone, because its result can change M5.

Checks:

- [x] All tests listed in B-037 pass.
- [x] `npm run test:e2e` runs in the container with no display attached (directly or under `xvfb-run`).
- [x] B-038 result is recorded in DECISIONS.md.
- [x] **Manual (user):** with the default allowlist, ask Claude to open example.com. The call fails with `DOMAIN_NOT_ALLOWED`. Approve example.com in the popup, and the next call works.

### M4: DOM tools

Tasks: B-040 to B-048.

Checks:

- [x] All tests listed in B-047 pass.
- [x] `read_page` on the long-list fixture (5000 items) returns in under 1 s and is truncated with a marker.
- [x] **Manual (user):** `read_page` and `form_input` on the sign-in form of a real React site the user picks (after approving its domain).

### M5: CDP input, capture, JavaScript, dialogs

Tasks: B-050 to B-059, B-097 to B-100, and the M4 follow-ups B-027 to B-029 and B-065 to B-068.

Checks:

- [x] All tests listed in B-058 pass.
- [x] The image tier limits in `shared/imageScale.ts` match the current Claude vision documentation.
- [x] **Manual (user), on a Retina Mac:**
  - A screenshot has the size that `scaleFor` gives for the viewport. A click at a point read from the screenshot hits that element.
  - `cmd+a` then `Backspace` clears a text field. `cmd+z` restores it.
  - The debugging infobar appears. Cancelling it gives `DEBUGGER_DETACHED` once.
  - The first screenshot after the first click on a page has the same size as a second screenshot (the infobar wait, D-086).
  - A screenshot taken while VS Code covers the agent window shows the current page.
  - `Page.crash` (D-089): after `javascript_tool` with `await new Promise(r => setTimeout(r, 50)); while (true) {}` and `timeoutMs: 500`, `navigate` `reload` ends with `load`, and a later `javascript_tool` on the tab works.

Manual check result (2026-11-22, Chrome 158.0.8127.37 arm64, Mac mini with an external non-Retina display, so device pixel ratio 1):

- Pass: screenshot size and click accuracy at scale 1 and 1.368; `cmd+a`, `Backspace`, and `cmd+z`; `DEBUGGER_DETACHED` once after Cancel; same screenshot size after the infobar wait; `Page.crash` (D-089); a covered window on the same Space.
- Retina part: covered by IN-7 (device pixel ratio 2 in the container) and the run at scale 1.368 on real Chrome. The product owner has no Retina display and accepted this on 2026-11-22. Real Retina hardware is not tested.
- Fail: capture on another Space, and capture of a covered window right after the infobar appears (B-101, D-093). Other findings: B-102 (D-094), B-103 (D-095). After the fixes, run the capture checks again on another Space and on a covered window.

Recheck after B-101 to B-104 (2026-11-22, same setup): all pass. Capture on another Space shows the current page. Capture of a covered window right after the infobar appears works. A screenshot right after Cancel gives an image, and the next click gets `DEBUGGER_DETACHED` once. With 1Password on, `type` gives `DEBUGGER_BLOCKED` and `read_page` still works. Finding: the call that is running when Chrome ends the session gives `INTERNAL: Detached while handling command` (B-106).

### M6: Console, network, benchmark

Tasks: B-060 to B-064.

Checks:

- [x] All tests listed in B-063 pass.
- [x] `npm run bench` prints the three NFR-3 numbers. The container numbers meet NFR-3. The user records the real Chrome numbers in the B-064 task.
- [x] MVP review: every P0 row in PRD sections 6.1-6.4 has a passing test or a completed manual check. Gaps go into BACKLOG.md.

MVP review result (2026-11-22): every P0 row in PRD sections 6.1-6.4 has at least one test that is not skipped, except FR-C1. The M6 manual check covers FR-C1: `/mcp` Reconnect started the server from `.mcp.json` as a child of the Claude Code session, and the tools worked. Gap: B-112 (the extension did not reconnect within 30 s after a normal close, FR-C3 and FR-C7). B-112 is fixed, and the recheck below passes. The M1 and M2 manual checks above were never ticked. Automated tests cover their requirements (EX-3, TB-1, BP-8, BP-13).

Manual check result (2026-11-22, Chrome 158 arm64, Mac mini with an external non-Retina display, device pixel ratio 1, fixture site on port 8080):

- Pass: `read_console_messages` on `console.html` gives the log, warning, error, info, and exception entries with UTC times and the page line; `onlyErrors` with `pattern: "^api"` gives one entry; `clear` empties the buffer. `read_network_requests` gives the page lines and the documents, and `includeBodies` with `maxBodyBytes: 200` cuts the bodies with the `bytes` marker. `navigate` with `networkidle` on `networkidle.html` waits for the delayed fetch (`Fetch Done`). The real Chrome benchmark meets NFR-3 (B-064).
- With 1Password on, CDP actions on `login.html` give `DEBUGGER_BLOCKED` with the hint, and `read_page` and `find` still work (D-094). A session end during a CDP command (B-106, D-100) did not occur, so the unit tests EX-29 are the only check of it.
- Findings: B-110, B-111, B-112.

Recheck after B-112 (2026-11-22, same setup, D-107): after `npm run bench -- --real` ended, the extension connected to the session server again within 21 s, without the popup. Before the fix, it did not connect within 60 s. The benchmark numbers of this run also meet NFR-3: bridge round trip p50 1.5 ms, screenshot p50 64.3 ms, takeover max 511.0 ms.

### M7: Media

Tasks: B-070 to B-072.

Checks:

- [x] CS-9, CS-10, DL-5, MS-6, GF-1 pass.
- [x] **Manual (user):** a GIF from a 10-action session opens in macOS Preview from the bind-mounted `.local-chrome-mcp/recordings/`.

Manual check result (2026-11-23, Chrome 158 arm64, Mac mini with an external non-Retina display, device pixel ratio 1, fixture site on port 8080, agent window visible on the current Space):

- Pass: `gif_creator` `start_recording` on `input.html`, then 10 `computer` actions: 5 `left_click`, 1 `hover`, 1 `screenshot`, 1 `right_click`, 1 `type`, and 1 `left_click` with `shift`. `export` wrote `recordings/m7-manual-check.gif` with 11 frames, 800 × 389 px, 103546 bytes, and 0 dropped frames. The file starts with `GIF89a`.
- macOS Preview opened the file from the local checkout and showed the actions: the counter goes to 3 and then 4, `mouseenter` appears, and the notes field shows the typed text.
- Findings: none.

### M8: Shortcuts and plan

Tasks: B-080 to B-085.

Checks:

- [x] MS-4, MS-5, SC-1, PL-1 pass.
- [x] The options page imports the JSON it exported, with no change. The E2E test OP-1 (`e2e/options.spec.ts`) does this check, so it is not a manual check.

D-142 removed the shortcut tools, the options page, and their tests MS-4, MS-5, SC-1, SC-2, OP-1, and OP-2.

Manual check result (2026-11-25, Chrome 158 arm64, Mac mini with an external non-Retina display, device pixel ratio 1, default allowlist without `example.org`):

- Pass: `update_plan` with `localhost` and `example.org` gave `allowed: localhost. blocked: example.org.` Before the approval, `navigate` to `https://example.org` failed with `DOMAIN_NOT_ALLOWED`. The user clicked Approve next to `example.org` in the popup Plan section, and the domain moved from the blocked list to the allowlist. The next `navigate` loaded "Example Domain" in 584 ms.
- Findings: none.

### M9: Release readiness

Tasks: B-090 to B-095.

Checks:

- [x] A fresh clone, set up by following README.md only, reaches `ON` in under 10 minutes (timed by the user).
- [x] 60-minute soak (B-092): zero unrecovered failures.
- [x] Privacy check (B-094) passes.
- [x] Each Proposed entry in DECISIONS.md is Accepted, changed, or superseded.
- [x] Every row in the tool test matrix (section 6) has a passing test.

Manual checklist result (B-093, 2026-11-26, Chrome 158 arm64, Mac mini with an external non-Retina display, device pixel ratio 1, fixture site on port 8080, default allowlist with `example.org`):

- Pass, steps 5-8: `tabs_context_mcp`, `navigate`, a screenshot, and a click on the first link reached "Fixture Page 2". A new agent window opened behind the window of the user, which kept the focus. After the user closed the agent window, a screenshot gave `TAB_NOT_FOUND` with the hint.
- Pass, M1: after the server stopped, the badge showed `OFF` at once. After `/mcp` Reconnect, it showed `ON` in less than 10 s. The new agent window had the orange "MCP Agent" group.
- Pass, M2: calls from the VS Code panel session and from a terminal session worked in turn. The popup Session row changed from `claude-code chrome-mcp#2538993` to `claude-code chrome-mcp#2541538` and back. Both sessions have the client name `claude-code`, so only the server pid tells them apart.
- Pass, M3: `navigate` to `https://example.com` gave `DOMAIN_NOT_ALLOWED`. After the user added `example.com` in the popup, the next call loaded "Example Domain" in 956 ms. After the user removed it, the call failed again.
- Pass, M5, on `input.html`: screenshots of 1280 × 623 px at scale 1 before and after the first click; click accuracy (`trusted: true`); `cmd+a`, `Backspace`, and `cmd+z`; a capture of a covered window shows the current page; `DEBUGGER_DETACHED` once after Cancel, then a normal click; `Page.crash` (D-089).
- Pass, M7: `recordings/m9-manual-check.gif` from 10 `computer` actions has 11 frames, 800 × 389 px, 73429 bytes, and 0 dropped frames. macOS Preview showed the actions.
- Not tested in this run: steps 1-4. The fresh-clone check covers them. 1Password did not block a call, because `input.html` has no sign-in form.
- Findings: none.

Soak result (B-092, 2026-11-26 to 2026-11-27, same setup, `npm run soak -- --real`, log `.local-chrome-mcp/soak-2026-11-26T19-17-00-652Z.log`):

- Pass: 360 calls in 60 min of soak time, 18 `NOT_CONNECTED` failures, all recovered, 0 unrecovered failures, 0 skipped ticks, 5 takeovers (p50 875.8 ms, maximum 1309.5 ms), 0 socket violations, clean server stdout. The longest outage was 30.0 s.
- The user stopped the service worker 12 times. 10 stops gave 1-3 `NOT_CONNECTED` failures each. After 2 stops, the next call succeeded, because the extension connected again within the 5 s wait of the call.
- The waits for Enter (D-141) took 13.6 s to 16638.9 s. The soak clock does not include them.
- Findings: the prompt problems of D-139 and D-140, which D-141 corrects, and B-125.

Privacy result (B-094, same setup): `npm run privacy:netlog` on the net-log of the soak gives PASS. The extension `cekhejicoohcmdokaobcdjhnhnabmemo` started 15 requests: 14 to `ws://127.0.0.1:18765` and 1 navigation to `http://localhost:8080`. Chrome on macOS writes the `initiator` field. The log ends at 23:31 UTC, so it covers the soak up to about 2840 s of soak time, with 9 of the 12 service worker stops. In the container, `npm run privacy:bundles` and `npm run privacy:sockets` pass, and the soak socket check had 0 violations.

Soak prompt recheck (2026-11-28, same setup): the line reader of D-141 (one reader for the soak, a line counts only while a prompt waits) ran in a real 3-minute soak with a stop at 1 min. An Enter pressed before the prompt did not count, the prompt waited 10.9 s, and the 2 `NOT_CONNECTED` failures after the stop recovered: `RESULT: PASS`. After the cleanup change, a 1-minute real soak under a pseudo-terminal gave `RESULT: PASS` and exited after the summary while stdin was still open. Without a terminal on stdin, the real soak stops with exit code 1 before it writes a log file.

Fresh-clone result (2026-11-28, same setup): a clone of `m9-release` at commit 820e04c in a new folder, with a new Dev Container and new Docker volumes, reached `ON` in less than 10 min. The user followed README.md only, after removing the old extension. Finding: the user ran `/login` in step 1, so Claude Code started before the build, and the server did not start. `/mcp` Reconnect started it, and the badge showed `ON` at once. README step 6 now names this case and the `/mcp` Reconnect step.

### M10: Approval prompt

Plan: `plans/approval-prompt.md`. Decisions: D-146 to D-154.

Tasks: B-135 to B-143.

Checks:

- [x] The E2E tests AP-1 to AP-12 (TSD-04 section 13) pass.
- [x] Manual check (B-143) on real Chrome on macOS with Claude Code in VS Code: each answer gives the result of D-148, D-153, and D-149, and Chrome comes to the front (D-154).
- [ ] An approval wait of more than 30 minutes gives the result of the answer. The Claude Code idle limit does not stop it (D-152).

Manual check result (B-143, 2026-12-07, Chrome on macOS, Claude Code in VS Code, VS Code in front at the start of each call):

- Pass, Allow Once: `navigate` to `https://example.com`, `https://www.w3.org`, `https://www.wikipedia.org`, and `https://developer.mozilla.org` returned the page after 3.4-19.2 s. The allowlist did not change.
- Pass, Deny: `navigate` to `https://example.net` failed with `DOMAIN_NOT_ALLOWED` and "The user denied example.net in the approval prompt." The second call to the host failed at once, with no new approval prompt.
- Pass, Allow Always: `navigate` to `https://example.org` returned the page after 12.7 s, and the allowlist contained `example.org`.
- Pass, long wait: `navigate` to `https://www.iana.org` waited 113 s, more than the `navigate` default timeout of 30 s, and returned the page after Allow Once.
- Pass, notice and page: Chrome came to the front on the prompt tab, and the badge showed `WAIT`. The page showed the host, the full URL, and the scope, with no button focused. Tab and Space worked.
- Not tested: a wait of more than 30 minutes.
- Findings: none.

## 4. Risks to the plan

| Risk | Milestone | Response |
|---|---|---|
| Extensions do not load in the container's Chromium without a display | M0, M3 | The M0 smoke test loads an extension headless with `channel: "chromium"`, so this does not occur with Playwright 1.65.1. If a later version breaks it: `xvfb-run` with headed Chromium (one Dockerfile line). |
| macOS does not paint a covered agent window | M3 | Spike B-038 decides between `captureVisibleTab` and the CDP fallback before M5 starts. |
| Container Chromium differs from Chrome on macOS for capture, device scale, or the `cmd` commands | M5 | These items have required manual checks. Do not mark M5 done on E2E alone. |
| MCP SDK v2 API differs from what the docs assume | M0, M1 | B-008 confirms the API before any tool code exists. |
| VS Code maps a different host port | M1 | Popup shows the port and the last error. README covers the Ports panel. |
| New ideas grow the scope during the build | all | New ideas go to the BACKLOG "Later" section, and the user decides. |

## 5. Manual macOS checklist (B-093)

The user runs this in Chrome on macOS, with the Dev Container open in VS Code.

1. `npm run build` in the container.
2. In Chrome, open `chrome://extensions`, turn on Developer mode, click "Load unpacked", and select `<repo on Mac>/packages/extension/dist`.
3. In the container, run `npm run token`. Paste the token into the extension popup and click Save.
4. Start Claude Code. Check that the badge shows `ON`. If it does not, check the VS Code Ports panel for the host port of 18765, and set that port in the popup.
5. Ask Claude: "Use tabs_context_mcp with createIfEmpty, open localhost or the fixture site, take a screenshot, and click the first link."
6. Check that the agent window opened without taking focus, and that your own windows did not change.
7. Do the manual checks of M1, M2, M3, M5, and M7.
8. Close the agent window. Ask Claude for a screenshot. The error is `TAB_NOT_FOUND` or `TAB_NOT_IN_GROUP` with a hint.

### 5.1 Soak test (B-092)

`npm run soak` runs 2 servers of its own and makes one tool call each 10 s. The calls rotate through `tabs_context_mcp`, `computer` `screenshot`, and `read_page` on one MCP tab. The active server changes each 10 min, so each change is a takeover. The script runs one call at a time. If a call is still running at the next 10 s mark, the script skips that call and logs `skipped`.

Options:

| Option | Default | Purpose |
|---|---|---|
| `--real` | off | Use your Chrome on the port of the server configuration. Without it, the script uses Playwright Chromium in the container. |
| `--minutes <n>` | 60 | Planned run time. |
| `--switch-minutes <n>` | 10 | Time between server changes. |
| `--stop-minutes <n>` | 5 | Time between service worker stops. The first stop is at half this time (D-135). |
| `--log <file>` | `.local-chrome-mcp/soak-<time>.log` | Log file. It gets one line for each call and the summary. |

With `--real`, the soak tab shows the fixture page `http://localhost:8080/article.html` (D-137). `read_page` needs a content script, and `about:blank` has none. If the page does not load at the start, the script stops with exit code 1 before the first soak call. The message then tells you to start the fixture server and to forward port 8080. Without `--real`, the soak uses the fixture site of the E2E harness.

Failure rule (D-135, D-137):

- A failure is a tool result with `isError`, or an error from the MCP client. A client timeout (60 s, the MCP SDK default) has the code `CLIENT_TIMEOUT`.
- A failure with `NOT_CONNECTED`, `TIMEOUT`, `BRIDGE_TAKEN_OVER`, or `CLIENT_TIMEOUT` is recovered if a call of either server succeeds and starts within 60 s after the failed call ended. Example: a `CLIENT_TIMEOUT` that starts at 0 s ends at 60 s. The script skips the 60 s mark, so a success at 70 s recovers it.
- A failure with another code is unrecovered at once.
- After the planned end, the calls continue until the first success, for a maximum of 60 s. This applies only while a failure has no result yet. A failure that has no result after the 60 s is unrecovered.
- The soak passes with 0 unrecovered failures, 0 socket violations (section 5.2), and clean server stdout (MS-3). The exit code is 0 for a pass and 1 for a fail.

A service worker stop gives some `NOT_CONNECTED` failures. Each one takes 5 s, because a call waits that long for the extension. The keep-alive alarm (30 s) starts the service worker again, and the next call succeeds. In the container, the script stops the service worker itself with CDP `Target.closeTarget`, as EX-4 does.

Container check: `npm run soak -- --minutes 4 --switch-minutes 2 --stop-minutes 2`. The service worker stops at 1 min and 3 min, and the takeover is at 2 min.

Procedure on macOS, with the net-log of section 5.2:

1. Run `npm run build` in the container. Reload the extension in `chrome://extensions`.
2. Copy the extension ID from the extension card in `chrome://extensions`.
3. Start the net-log (section 5.2, steps 1-3).
4. Make sure that the agent window is visible and not minimized. On another Space, screenshots use the slower debugger fallback (D-093).

   Caution: the soak takes over the browser from the Claude Code session (D-008). Do not use browser tools in Claude Code during the soak, because each takeover changes the results.

5. In a terminal in the container, start the fixture server: `python3 -m http.server 8080 -d e2e/fixtures/site`.
6. Make sure that VS Code forwards port 8080. The **Ports** view shows the forwarded ports.
7. In another terminal in the container, run `npm run soak -- --real`. The script needs a terminal on stdin for its messages. Without one, it stops before the first call.
8. When the script writes `>>> Stop the service worker now`, open `chrome://serviceworker-internals`. Find the entry whose scope is `chrome-extension://<id>/`, with the extension ID of step 2, and click **Stop**. Then press Enter in the soak terminal at once. The keep-alive alarm starts the service worker again, and it connects within 35 s (TSD-04 EX-4). A call after that does not see the outage. The script writes this message at 2.5 min of soak time, and then each 5 min of soak time. The script makes no calls until you press Enter, and its soak clock stops while it waits. The run therefore takes 60 min plus the time of the waits (D-141). An Enter that you press between two messages does not count. If stdin closes (Ctrl+D), the soak ends and prints the summary.
9. When the script ends, read the summary. This is after 60 min of soak time plus the waits. It ends with `RESULT: PASS` or `RESULT: FAIL`.
10. Stop the net-log and do its check (section 5.2, steps 4-6).
11. Stop the fixture server: press Ctrl+C in its terminal.

### 5.2 Privacy check (B-094)

The privacy check has 3 parts (D-136). NFR-1 is the requirement.

| Command | Where | Check | Result |
|---|---|---|---|
| `npm run privacy:bundles` | Container, after `npm run build` | URL literals in `packages/extension/dist`, `packages/mcp-server/dist`, and `packages/shared/dist`. The server loads `@local-chrome-mcp/shared` from `packages/shared/dist` at run time. In the server and the shared package, the scan reads only the `.js` files, without `dist/test`. | PASS, or FAIL (exit code 1) for each URL that is not loopback, not of a non-network scheme such as `chrome://`, and not in the `REVIEWED` list of `e2e/privacy-bundles.ts`. |
| `npm run privacy:sockets` | Container, while a server runs | The TCP and UDP sockets (`ss -tunap`) of each process that runs `mcp-server/dist/index.js`. | PASS, or FAIL (exit code 1) for an address that is not loopback, or if no server socket exists. The soak does this check after each call. |
| `npm run privacy:netlog -- <file> --extension-id <id>` | Container, with a net-log from Chrome | The requests in the net-log whose `initiator` is `chrome-extension://<id>`. | PASS (exit code 0). FAIL (exit code 1) for a host that is not loopback. INCONCLUSIVE (exit code 2) if no request of the extension exists, because the bridge request is the positive control. |

The bundle scan parses each JavaScript file. A URL in a comment cannot cause a request, so the scan lists it as `comment` and ignores it. Add a `REVIEWED` entry only after you read the code that uses the string. The scan does not include the npm dependencies of the server, because the socket check covers them at run time.

The net-log check fails on each navigation of an MCP tab to a host that is not loopback. Chrome gives such a navigation the extension as its `initiator`, with the request type `main frame`. With `--real`, the soak makes one navigation: the soak tab opens `http://localhost:8080/article.html`. Its host is loopback, so the check accepts it.

Net-log procedure on macOS:

1. Open `chrome://net-export`.
2. Keep the default option "Strip private information". The log then keeps the URLs, but not the cookies and credentials.
3. Click **Start Logging to Disk**. Save the file as `.local-chrome-mcp/netlog.json` in your checkout. The Dev Container can then read it.
4. After the soak, click **Stop Logging**.
5. In the container, run `npm run privacy:netlog -- .local-chrome-mcp/netlog.json --extension-id <id>`.
6. Make sure that the output lists the bridge request `ws://127.0.0.1:<port>`, and that it ends with `RESULT: PASS`.

If you cannot use `chrome://net-export`, quit Chrome and start it with a net-log flag:

```sh
open -a "Google Chrome" --args --log-net-log=<checkout>/.local-chrome-mcp/netlog.json
```

## 6. Tool test matrix

Each row must have at least one passing E2E test before v1.0. Test IDs are defined in the TSDs.

| Tool / action | Tests |
|---|---|
| `tabs_context_mcp` | EX-7, M1 manual |
| `tabs_create_mcp` | TB-1 |
| `read_page` | CS-13 (E2E), CS-1, CS-4, CS-11 (unit) |
| `find` | CS-12 (E2E), CS-5 (unit) |
| `get_page_text` | CS-8 |
| `javascript_tool` | IN-10, IN-11, IN-12, IN-14, IN-18 |
| `computer` `screenshot` | IN-6, IN-7, IN-13, IN-19, IN-20, IN-23, DL-1 |
| `computer` `zoom` | IN-7, IN-23 |
| `computer` `left_click` | IN-3 |
| `computer` `right_click`, `double_click`, `triple_click`, `hover`, modifiers | IN-4 |
| `computer` `left_click_drag` | IN-8 |
| `computer` `type` | IN-9 |
| `computer` `key` | IN-15, M5 manual (`cmd` keys) |
| `computer` `scroll`, `scroll_to` | IN-16 |
| `computer` `wait` | MS-9 (E2E), IN-17 (unit) |
| `computer` `handle_dialog` | DL-1, DL-2, DL-3 |
| `form_input` | CS-6, CS-7 |
| `upload_image` | CS-9, CS-10, DL-5 |
| `navigate` | NV-1 to NV-4, EX-6, EX-10, OB-10, DL-3 |
| `resize_window` | RW-1 |
| `read_console_messages` | OB-1 to OB-4 |
| `read_network_requests` | OB-5 to OB-7 |
| `gif_creator` | GF-1 (E2E), MS-6 (unit) |
| `update_plan` | PL-1, MS-12 |
| `tabs_close_mcp` | TB-2 to TB-6 |
| `browser_batch` | BT-1 (E2E), MS-15 (unit) |

## 7. Definition of done (each task)

- Code, zod schema, and TSD agree.
- Unit or E2E test for the behavior. Manual check recorded if the task is in a manual checklist.
- `npm run build && npm run lint && npm test` pass.
- BACKLOG.md updated.
- DECISIONS.md entry for any new design decision.
