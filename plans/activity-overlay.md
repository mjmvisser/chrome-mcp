# Plan: activity overlay in MCP tabs

Inputs: [PRD](../docs/PRD.md) section 6.4, [TSD-04](../docs/tsd/TSD-04-extension-runtime.md) sections 4, 5, and 9, [TSD-05](../docs/tsd/TSD-05-content-script.md) sections 1 and 4, [TSD-06](../docs/tsd/TSD-06-input-capture.md) sections 2, 4, and 5, [DECISIONS](../docs/DECISIONS.md).

This plan is a proposal. It adds no backlog entries and no decision entries. Step 3 adds them after the product owner approves the plan.

## 1. Goal

When the agent uses an MCP tab, the page shows that the agent works there. The user can see each action before it occurs.

The overlay has 4 parts:

| Part | Function |
|---|---|
| Frame | A blue inner glow on the 4 edges of the viewport. |
| Status tab | A small blue tab at the top center of the viewport with the text "Agent Bridge is working here". |
| Agent pointer | An arrow that moves to the target point before each mouse action. It shows a short ring at the point of a click and at the start of a drag. |
| Action label | A label next to the agent pointer that names the current action, for example "Clicking" or "Opening a page". |

These parts of the design stay the same:

- The overlay is not a security control. A page script can find it, hide it, or remove it. The allowlist and the network rules of D-032 do not change.
- Screenshots, zoom images, and GIF frames do not show the overlay. The agent sees the page as it is without the overlay.
- `read_page`, `find`, and `get_page_text` do not show the overlay.
- The content script stays on demand (D-016). The overlay is a different script.
- Input stays CDP input (D-007). The agent pointer is only a picture. It does not send events.
- The clean-room rule of `CLAUDE.md` applies. The name, the text, the colours, and the shapes are our own. They do not copy another product. Section 3.6 gives the remaining risk of a design that looks like Claude in Chrome.

## 2. Problem

| Today | Effect |
|---|---|
| The agent window opens in the background (D-024). Only the tab group title "MCP Agent" and the Chrome debugging infobar show the agent. | The user does not see which tab the agent uses. |
| CDP input moves no visible cursor. | The user sees a click only after its result, for example a new page. |
| A screen recording of a session shows pages that change with no visible cause. | A recording is hard to follow. |

## 3. Design

### 3.1 Overlay script

- A new bundle `overlay.js` in `packages/extension/src/overlay/`. It is an IIFE, as `content.js` is.
- The service worker injects it with `chrome.scripting.executeScript({ files: ["overlay.js"] })` into the top frame of an MCP tab.
- It runs in the isolated world of the extension. `content.js` runs in the same isolated world, so the two scripts share one global object. `overlay.js` uses its own guard name, `globalThis.__lcmOverlay`, and does not read or change `globalThis.__lcmContent`. A repeat injection of the same build is a no-op.
- `overlay.js` adds no `chrome.runtime.onMessage` listener. The service worker calls the functions of `globalThis.__lcmOverlay` with `chrome.scripting.executeScript({ func, args })`. `executeScript` returns the result of the function, and it waits for a returned promise.

Reason for the last rule: `sendToContent` in `contentBridge.ts` injects `content.js` only when `chrome.tabs.sendMessage` fails with "Receiving end does not exist". A second listener in the frame stops this error. `content.js` then never loads, and the hit test after a click that navigated (TSD-06 section 2) gets a wrong answer.

An overlay tab is a tab that shows the overlay:

- An MCP tab (TSD-04 section 5.2) with a gated call in the last 30 s.
- With "Allow any tab" on (D-006), also a user tab with a gated call in the last 30 s.

The service worker keeps the set of overlay tabs in memory. A restart of the service worker loses the set. The idle timer of section 3.5 then hides each overlay.

Injection times:

| Event | Action |
|---|---|
| A gated call starts on a tab, the call passes gate step 2 (TSD-04 section 6), and `showOverlay` is on | Inject `overlay.js` if `globalThis.__lcmOverlay` is not set. Then call `show`. Add the tab to the overlay tabs. |
| `webNavigation.onCommitted`, main frame, in an overlay tab | Inject `overlay.js`. Then call `show` with the last label of the tab (3.3). `executeScript` runs at `document_idle`, so the frame shows when the new document is ready. |
| An MCP tab leaves the MCP tab set, the user turns "Allow any tab" off, or the user turns `showOverlay` off | Call `hide` in each overlay tab that is not an MCP tab any more, or in all overlay tabs for `showOverlay`. Remove these tabs from the overlay tabs. |

The extension cannot inject into restricted URLs (TSD-04 section 6.1). These pages show no overlay. The `blocked.html` page shows no overlay.

### 3.2 Elements

- One host element `<agent-bridge-overlay>` on `document.documentElement`, not on `document.body`. The `read_page` walk starts at `document.body` (TSD-05 section 4.1), so it does not enter the host.
- A closed shadow root holds all parts. Page CSS cannot change them, and `find` does not enter closed shadow roots.
- The host has `pointer-events: none` on itself and on each part. `document.elementFromPoint` ignores the host, so clicks and `geom.hitTest` see the page element below.
- The host uses `popover="manual"` and `showPopover()`, so it is in the top layer above page content with any `z-index`. Step 1 finds if a top-layer element of the page, for example a modal `<dialog>`, covers it.
- Styles go into the shadow root as a constructed `CSSStyleSheet` (`adoptedStyleSheets`). Step 1 finds if a page `style-src` CSP blocks this from an isolated world. The fixture `csp.html` is the test page.
- The tree builder, `find`, and `get_page_text` also skip the host by its tag name. This rule protects the result if a later change moves the host.

### 3.3 Agent pointer and action label

The service worker calls these functions of `globalThis.__lcmOverlay` with `executeScript` (3.1). All points are in CSS px.

| Function | Parameters | Result |
|---|---|---|
| `show` | `label?` | Shows the frame and the status tab. If `label` is set, it shows the action label at the last position of the agent pointer. Restarts the idle timer (3.5). |
| `hide` | none | Removes all parts from the view. Stops the idle timer. |
| `point` | `x`, `y`, `label`, `mark?: "click" \| "drag"`, `wait: boolean` | Moves the agent pointer to the point and shows the label. If `wait` is true, it returns when the move ends. Else it returns at once. Restarts the idle timer. |
| `label` | `label` | Shows the label at the last position of the agent pointer, with no move. Restarts the idle timer. |
| `capture` | `phase: "before" \| "after"` | `before` hides all parts and returns after the next paint. `after` shows them again. |

Rules for `point`:

- The move takes 250 ms (section 3.6). TSD-06 gives the value, because each mouse action becomes slower by this time.
- `point` returns from a `setTimeout` of the move time, not from the `transitionend` event. A window that Chrome reports as visible but does not paint fires no `transitionend` event.
- If `document.visibilityState` is not `visible`, the overlay moves the agent pointer at once and returns at once. A hidden window shows no move, so the agent does not wait for it.
- The service worker waits for the result with a time limit of 1000 ms (an estimate). After the limit, the action continues. A missing result is not an error.
- If a dialog is open, the renderer cannot run the function. The service worker does not call the overlay while a dialog is open (TSD-04 section 8).

The service worker keeps the last label of each tab in memory. After a navigation, `show` gets this label, so the new document shows "Opening a page" until the next action.

Where the service worker calls the overlay:

| Tool or action | Call before the action |
|---|---|
| `computer` `left_click`, `right_click`, `double_click`, `triple_click` | `point` with `mark: "click"` and `wait: true` |
| `computer` `hover` | `point` with no mark and `wait: true` |
| `computer` `left_click_drag` | `point` to the start with `mark: "drag"` and `wait: true`. Then, at the start of the CDP move steps, one `point` to the end with `wait: false`. The move steps do not call the overlay. |
| `computer` `scroll` | `point` to the scroll point with no mark and `wait: true` |
| `computer` `scroll_to` | After `geom.scrollToRef`, `point` to the center of the returned `rect` with `wait: false` |
| `computer` `type`, `key` | `label` |
| `navigate` with a URL, `back`, or `forward` | `label` before the load. After the load, `show` with the same label (3.1). |
| `form_input`, `upload_image` | `label`. These tools do not call `point`, because `point` needs `geom.resolveRef`, and `geom.resolveRef` scrolls the element into view. `form_input` does not scroll today (TSD-05 section 7). |
| `computer` `screenshot`, `zoom`, `wait`; `read_page`, `find`, `get_page_text`, `read_console_messages`, `read_network_requests`, `javascript_tool`, `tabs_context_mcp`, `tabs_create_mcp`, `resize_window`, `gif_creator`, `update_plan` | No call. These tools do not act on page elements, or the extension cannot know the element (section 6). |

The label text comes from a fixed table in `packages/extension`, one entry for each row above. The agent cannot set the text. A page cannot read it, because it is in the closed shadow root.

### 3.4 Capture without the overlay

Each capture of TSD-06 section 5.1 adds 2 steps. The 2 steps run in the capture queue (TSD-06 section 5.3), so the steps of 2 captures cannot mix:

1. Before step 5, call `capture` with `phase: "before"`. The overlay sets `display: none` on the host, waits for 2 `requestAnimationFrame` callbacks, and returns.
2. After the capture or the CDP fallback, call `capture` with `phase: "after"`. The queue waits for the result before the next capture starts.

Rules:

- The wait for the `before` result has a time limit of 300 ms (an estimate). After the limit, the capture continues.
- Chrome does not run `requestAnimationFrame` in a window that macOS does not paint (D-093). The time limit then ends the wait. The CDP fallback asks the renderer for a new frame, so its image has no overlay. Step 1 finds if a `captureVisibleTab` image of a covered window can still show the overlay.
- While a dialog is open, the service worker does not call the overlay. The image can then show the overlay. TSD-06 records this limit.
- The GIF recorder uses the same capture, so GIF frames also have no overlay.

The user sees the overlay go off and come back at each capture. The gap is the `before` wait plus the capture time, less than 500 ms (an estimate). A GIF recording makes 1 capture for each action, so the overlay flashes after each action. The product owner accepts this (section 3.6). Step 9 checks the flash in a screen recording.

The time limits in this section and in 3.3 are time limits on a result, not fixed waits. TSD-06 must specify them before step 6 starts (the "Stop and escalate" rule in `CLAUDE.md`, condition 4).

### 3.5 When the overlay shows

- The frame and the status tab show from the first gated call on a tab until the tab is idle for 30 s (section 3.6), or until the bridge disconnects.
- The overlay keeps the idle timer itself. Each call of `show`, `point`, or `label` restarts it. When it ends, the overlay hides itself. A restart of the service worker therefore cannot leave the overlay on.
- When the bridge disconnects, the service worker calls `hide` in each MCP tab. If the service worker stops before this call, the idle timer hides the overlay.
- A takeover (D-008) keeps the overlay, because a session uses the tab.
- With "Allow any tab" on (D-006), the overlay also shows in a user tab that the agent uses.
- A new popup setting `showOverlay: boolean = true` turns the overlay on and off. TSD-04 section 4 adds it to `settings`.

### 3.6 Decisions of the product owner

The product owner answered these questions on 2026-12-07. Step 3 writes each row as a decision entry.

| Question | Decision | Alternatives that were not selected |
|---|---|---|
| Parts to build | All 4 parts | Frame and status tab only; agent pointer and action label only |
| Text of the status tab | "Agent Bridge is working here" | "Automated by Agent Bridge"; "Agent Bridge"; no text, only a colour |
| Colour of the overlay | Blue | The orange of the MCP group; a colour that the user selects in the popup |
| Colour of the MCP group | Blue (`chrome.tabGroups` color `blue`). This changes D-024 and TSD-04 section 5.1. | Orange, as today |
| Shape of the frame | Inner glow on the 4 edges | A solid 3 px line on the 4 edges; a line on the top edge only |
| Default of `showOverlay` | On | Off |
| End of the overlay | 30 s with no call on the tab, or a disconnect | At the end of each call; only at a disconnect |
| Move time of the agent pointer | 250 ms | No animation (the agent pointer jumps); 500 ms |
| Overlay flash at each capture (3.4) | Accept | Keep the frame in screenshots and GIF frames, and hide only the agent pointer and the label; no hide |
| Overlay in a user tab with "Allow any tab" on | Yes | No |
| Stop button on the status tab | No (section 6) | Yes |

Reasons:

- Blue is not the colour of Claude in Chrome. The MCP group also changes to blue, so the tab group and the overlay agree.
- An overlay that goes off at the end of each call flashes between calls. That is more distracting than a constant frame.
- 250 ms is long enough for the eye to follow a move. With 50 mouse actions in a session, it adds 12.5 s.
- A screenshot that shows the overlay can make the agent click the status tab or read the label as page text. A short flash is a smaller cost.
- The Cancel button of the debugging infobar already detaches the debugger, and the tab then gets no CDP input (TSD-04 section 7). A second stop control needs its own design.

Remaining risk: the inner glow, the status tab text, and the agent pointer with a label are near to the design of Claude in Chrome. The clean-room rule in `CLAUDE.md` covers code, names, extension IDs, and endpoints, not ideas for a user interface. The blue colour and the name "Agent Bridge" make the difference clear. Step 2 checks the look again.

## 4. Steps

Sizes are **estimates** (S ≈ 0.25 day, M ≈ 1 day, L ≈ 3 days).

| Step | Work | Check | Size (estimate) |
|---|---|---|---|
| 1 | Spike in the E2E harness and on real Chrome on macOS: a test page with a top-layer host, closed shadow root, and `adoptedStyleSheets`. Check `csp.html`, a modal `<dialog>`, and `elementFromPoint` through the host. Check the capture of a covered agent window and of an agent window on another Space after `display: none`. Measure the time of one `executeScript` call with `func`. | A decision entry records each result. | M |
| 2 | Manual check (user): watch a 1-minute recording of the spike page with all 4 parts in blue, with the decisions of section 3.6. | The product owner accepts the look, or changes a decision of section 3.6. | S |
| 3 | Write the decision entries for section 3 and section 3.6. Mark the group colour in D-024 as superseded. Add the backlog entries and a milestone in `docs/PLAN.md`. | The product owner accepts each entry. | S |
| 4 | Change the documents: PRD section 6.4 (a new requirement for the overlay), the SDD module list, TSD-02 section 3.1 and TSD-04 section 5.1 (group colour `blue`), TSD-04 sections 1, 4, 9, and 13, TSD-05 sections 1 and 4, TSD-06 sections 2, 4, 5, and 9. TSD-04 section 9 gives the rule that `overlay.js` adds no message listener. TSD-06 gives the time limits of sections 3.3 and 3.4. | The documents agree with the decision entries. `npm run lint` passes. | M |
| 5 | `overlay.js`: the host, the shadow root, the 4 parts, the functions of section 3.3, and the idle timer of section 3.5. The build adds the bundle. | Unit tests pass for each function, for the guard, for a hidden document, for the idle timer, and for the label table. A unit test shows that `overlay.js` adds no `chrome.runtime.onMessage` listener. | M |
| 6 | Service worker: injection and show rules (3.1, 3.5), the calls of section 3.3, the capture steps (3.4), the popup setting. The group colour in `agentWindow.ts` and `e2e/tabs.spec.ts` changes to `blue`. | The E2E tests of section 5 pass. | M |
| 7 | Tree builder, `find`, and `get_page_text` skip the host. | Unit tests pass with a host in the test document. | S |
| 8 | Bench: run `e2e/bench.ts` with the overlay on and off. | The report gives the time of each action with and without the overlay. The difference for a click is the move time plus less than 50 ms (an estimate). | S |
| 9 | Manual check (user) on real Chrome on macOS: record a session on the fixture site, as in the Claude in Chrome comparison. | The 4 parts show and agree with section 3. No screenshot from the session shows the overlay. The product owner accepts the flash of section 3.4 in the recording. | S |

Step 2 needs the result of step 1. Step 3 needs the result of step 2. If step 1 shows that a capture of a covered window always contains the overlay, stop and tell the product owner before step 3. The design of section 3.4 then does not work.

## 5. E2E tests

Screenshot tests in this section use `format: "png"`. A JPEG image of the same page can have different bytes.

| Test | Result that must occur |
|---|---|
| `tabs_context_mcp` with `createIfEmpty: true` | The MCP group has the title "MCP Agent" and the colour `blue`. |
| `navigate` in an MCP tab with the overlay on | The page has one `agent-bridge-overlay` element on `document.documentElement` after the load. |
| `navigate` to a second page | The new document has one host. The status tab and the label of the `navigate` row show. |
| `navigate` with the overlay on, then `read_page` | `read_page` returns the page tree. `overlay.js` did not stop the injection of `content.js`. |
| `left_click` that navigates, with the overlay on | The click result omits the hit element, as without the overlay (TSD-06 section 2). |
| `screenshot` with the overlay on | The image has no pixel of the frame colour on the 4 edges. The same test with the overlay off gives an identical image. |
| Two `screenshot` calls at the same time | Each image has no overlay pixel. After the 2 calls, the overlay shows. |
| `gif_creator` recording with 3 clicks | No frame has a pixel of the frame colour on the edges. |
| `read_page`, `find` with the query "working", `get_page_text` | No output contains the status tab text or a ref to the host. |
| `left_click` by `coordinate` on a button | The click reaches the button. `geom.hitTest` names the button, not the host. |
| `left_click` by `ref` | The agent pointer ends at the center of the element before `mousePressed`. The test records the order of the overlay call and the CDP events. |
| `left_click_drag` on `drag.html` | The drop and the slider value are the same as without the overlay. The overlay gets 2 `point` calls. |
| `form_input` on an element below the viewport | `scrollY` does not change. The label shows. |
| `scroll_to` | The agent pointer ends at the center of the element. |
| `csp.html` | The overlay shows, or the result of step 1 is recorded in TSD-04 and the test checks that result. |
| Tab idle for longer than the end time of section 3.5 | The host is not visible. The next gated call shows it again. |
| Stop the service worker while the overlay shows (as in EX-4) | The overlay hides itself at the end of the idle time. |
| `showOverlay` off | No MCP tab gets `overlay.js`. |
| A page script removes the host | The next gated call injects a new host. |
| Tab with a `beforeunload` dialog open | `screenshot` returns an image. The service worker does not call the overlay while the dialog is open. |
| User tab with "Allow any tab" on | The overlay shows in the user tab. |

## 6. Deferred

These items are not part of this plan. Each one needs its own decision entry before work starts.

| Item | Reason to defer |
|---|---|
| Stop button on the status tab | A page script can click a button in the page, unless the button is in a closed shadow root and the extension checks `event.isTrusted`. The Cancel button of the debugging infobar already stops CDP input on the tab. B-906 (pause switch) is a related backlog item. |
| Overlay in iframes | DOM tools work in the top frame only (B-901). |
| Click markers in GIF frames | B-909 draws them in the server. That is a different method from the overlay, which the capture hides. |
| Agent pointer for `javascript_tool` | The extension cannot know which element a script changes. |
| Agent pointer for `form_input` and `upload_image` | `point` needs the element center without a scroll. This needs a new content script op that does not scroll. |
