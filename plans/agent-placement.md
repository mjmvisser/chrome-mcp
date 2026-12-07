# Plan: agent placement setting

Inputs: [PRD](../docs/PRD.md) sections 6.3 and 6.4, [TSD-02](../docs/tsd/TSD-02-tool-catalog.md) sections 3.2 and 3.11, [TSD-04](../docs/tsd/TSD-04-extension-runtime.md) sections 4, 5, 11, and 13, [TSD-06](../docs/tsd/TSD-06-input-capture.md) section 5.1, [DECISIONS](../docs/DECISIONS.md) D-024, D-030, D-053, D-086, D-091, and D-093.

This plan is a proposal. It adds no backlog entries and no decision entries. Step 2 adds them after the product owner approves the plan.

## 1. Goal

The user selects where the MCP group opens:

| Value | Label in the popup | Behavior |
|---|---|---|
| `separateWindow` (default) | "A separate window in the background" | The behavior of D-024 today. |
| `lastFocusedWindow` | "A tab group in my last used window" | The extension creates the MCP group in the normal window that the user focused last. |

The user selects `lastFocusedWindow` to watch the agent. Example: a page shows a CAPTCHA or a bot check, and the user must solve it.

These parts of the design stay the same:

- The tool schemas do not change. `packages/shared` and TSD-02 section 2 do not change.
- An MCP tab is a tab in the MCP group or a tab opened from an MCP tab (D-030).
- The allowlist and the network rules (D-032) do not change.
- The extension never focuses or raises a window.

## 2. Problem

| Today | Effect |
|---|---|
| The agent window opens with `focused: false` behind the user's windows (D-024). | The user does not see the agent work. To solve a CAPTCHA, the user must find the agent window first. |
| `findAgent()` adopts a group titled "MCP Agent" only in a window where all tabs are in the group (TSD-04 section 5.1, step 2). | A group in a user window is lost after an extension reload. |
| `findAgent()` rejects the stored group when its window is not the stored agent window. | If the user drags the group to another window, the next call opens a new agent window. |

## 3. Design

### 3.1 Setting

- New field in `Settings` (TSD-04 section 4): `agentPlacement: "separateWindow" | "lastFocusedWindow" = "separateWindow"`.
- The popup gets a new section "Agent tabs" with a radio group with the 2 labels of section 1. The setting is not a permission, so it is not in the Permissions section.
- A change applies to the next new MCP group. An MCP group that exists stays in its window and keeps its mode (section 4). The extension does not move it.
- `createAgent()` stores the mode of the new group: `agentPlacement` in `storage.session`, next to `agentWindowId` and `groupId`. It also stores `agentGroup: { groupId, placement }` in `storage.local`, because an extension reload clears `storage.session`. Group ids stay the same after an extension reload. They change after a Chrome restart.
- `findAgent()` and the other rules of sections 3.3 and 3.4 use the stored mode of the group, not the current setting. The current setting applies only in `createAgent()`, and in `findAgent()` step 2 when no stored mode matches the group.

### 3.2 Window heuristic

In `lastFocusedWindow` mode, `createAgent()` selects the window with this sequence:

1. `chrome.windows.getLastFocused({ windowTypes: ["normal"] })`. Use the result if it is not incognito and not minimized.
2. Else the first window from `chrome.windows.getAll({ windowTypes: ["normal"] })` that is not incognito and not minimized.
3. Else open a window as in `separateWindow` mode.

Then `createAgent()` creates a tab (`about:blank`, `active: false`) in that window, groups it, and sets the title and the colour as today.

`getLastFocused` returns the last focused Chrome window also while VS Code has the focus. Thus "last used window" means the Chrome window that the user used last.

Other heuristics and the reason not to use them:

| Heuristic | Reason not to use it |
|---|---|
| The window that has the focus at each `tabs_create_mcp` call | A tab group cannot span windows. The MCP group would move between windows. |
| The window with the most tabs | It does not follow the user. |
| A fixed window that the user selects in the popup | It needs a window picker. Window ids change after a Chrome restart. |

### 3.3 Agent window id

In `lastFocusedWindow` mode, `agentWindowId` is the window of the MCP group. It is not a separate window. The rules below apply only to a group with the stored mode `lastFocusedWindow` (section 3.1). For a group with the mode `separateWindow`, `findAgent()` does not change: a group that the user drags into a user window is not the MCP group (EX-18).

- `findAgent()` step 1: read the group with `chrome.tabGroups.get(groupId)`. If the group exists, return `{ windowId: group.windowId, groupId }` and store the new `windowId`. Thus the group follows the user when the user drags it to another window.
- `findAgent()` step 2: for each group titled "MCP Agent", read the mode from `agentGroup` in `storage.local` if its `groupId` matches. Else use the current setting.
  - Mode `lastFocusedWindow`: adopt the group in any normal window.
  - Mode `separateWindow`: adopt the group only if all tabs in its window are in the group, as today.
- `tabsCreate()` opens the tab in `group.windowId`.
- If the user closes all tabs of the group, the group is gone. The next `createIfEmpty` or `tabs_create_mcp` call creates a new group with the heuristic of section 3.2.

Risk: in `lastFocusedWindow` mode, step 2 can adopt a group of the user that has the title "MCP Agent". The extension sets this title, so the risk is low.

### 3.4 Effects on the user's window

In `lastFocusedWindow` mode, the agent shares a window with the user. Rule: the extension never changes the active tab of the user's window. The MCP tabs stay background tabs until the user clicks one. To watch the agent, the user clicks a tab in the MCP group.

The product owner saw this behavior in Claude in Chrome:

- It creates a tab group and a tab in the user's window with no change to the active tab.
- It captures a background tab with no visible change to the active tab. It is not known if the tab stays in the background, or if the tab becomes active for a time too short to see.

Thus the Chrome APIs permit this rule. This plan copies only the behavior, not code (clean-room rule of `CLAUDE.md`).

| Tool behavior today | Change in `lastFocusedWindow` mode |
|---|---|
| `createAgent()` makes the first tab | `chrome.tabs.create({ windowId, url: "about:blank", active: false })`, then `chrome.tabs.group`. Neither call changes the active tab. |
| `tabs_create_mcp` opens the tab with `active` (default `true`) | The extension ignores `active` and opens the tab with `active: false`. The schema does not change. The TSD-02 text of `active` says that `lastFocusedWindow` mode ignores it. |
| Screenshot and GIF frame capture activate the target tab (TSD-06 section 5.1, step 2) | If the MCP tab is not active, skip step 2 and step 5. Capture with CDP `Page.captureScreenshot` (the fallback of D-093) at once. If the user has the MCP tab open, `captureVisibleTab` works as today. The check "is the tab active" runs in the capture queue, immediately before the capture. If the user selects another tab after the check, `captureVisibleTab` captures the wrong tab, so the extension reads the active tab again after the capture. If it changed, the extension captures again with CDP. |
| `resize_window` | Fail with `INVALID_ARGUMENT` and the text "resize_window is not available when agent tabs open in your window." "Allow any tab" does not change this. |
| A page in an MCP tab opens a tab with a `target="_blank"` link or `window.open` (D-030) | Chrome makes the new tab active in the user's window. The extension makes the previous active tab of the window active again (section 3.4.1). |
| Chrome can discard a background tab (Memory Saver). An active tab in the agent window is never discarded. | `createAgent()`, `tabsCreate()`, and the opener rule set `chrome.tabs.update(tabId, { autoDiscardable: false })` on each MCP tab. |
| A capture of a discarded tab activates it, and Chrome loads it (D-091) | The capture does not activate the tab. It reloads a discarded tab first, as the other methods do (D-091). |
| `navigate`, input, and page reads | No change. They act on the tab, not on the window. |

A screenshot of an MCP tab in a minimized user window fails with `WINDOW_MINIMIZED` (TSD-06 section 5.1, step 3). This behavior does not change.

Not verified, for a background tab in a visible window:

- `Page.captureScreenshot` returns a current image of the tab, and not a blank or old image. Chrome does not paint a background tab, so the renderer must make a new frame.
- `chrome.tabs.get(tabId)` returns `width` and `height` for a background tab, so step 6 of TSD-06 section 5.1 works.
- CDP mouse and keyboard input reaches the page. Chrome throttles timers and stops `requestAnimationFrame` in background tabs. Pages that animate a control or wait for a frame can act differently.
- `type` and `key` work in a background tab. The page does not have the focus, so the focus check of D-130 and the keyboard events can act differently.
- `autoDiscardable: false` stops Memory Saver from discarding the tab.

Step 1 checks these points. It also checks a second capture method: activate the MCP tab, capture, and activate the user's tab again. The observed behavior of Claude in Chrome agrees with either method. Step 1 measures for each method:

- The time to capture.
- If the image is current.
- If a screen recording at 60 frames per second shows a frame with the MCP tab active.

The decision entry of step 2 selects the method:

- If the CDP capture gives current images, use it. It never changes the active tab.
- Else use the second method, also if the user can see the tab change (section 4).
- If neither method gives a current image, stop and tell the product owner.

### 3.4.1 Tabs that a page opens

In a normal window, Chrome makes a tab from a `target="_blank"` link or from `window.open` active. The rule of section 3.4 then fails. The extension restores the active tab:

1. On `chrome.tabs.onActivated`, store the active tab of each normal window that holds an MCP group with the mode `lastFocusedWindow`. The key is `lastUserTab` in `storage.session`. Store only tabs that are not MCP tabs.
2. On `chrome.tabs.onCreated`, the opener rule of D-030 adds the tab to the MCP group. If the new tab is active, call `chrome.tabs.update(lastUserTab, { active: true })`.

The user can see the new tab for a short time. Step 1 measures this time. The product owner accepts this short tab change as a known exception to the rule of section 3.4 (section 4).

A `window.open` call with window features opens a popup window (D-030). Chrome can give the popup window the focus. A popup window does not change the active tab of the user's window, so the rule of section 3.4 still holds. Step 1 records if the popup window takes the focus.

## 4. Answers of the product owner

| Question | Answer |
|---|---|
| Which heuristic selects the window? | The last focused normal window (section 3.2). |
| Does a setting change move the MCP group that exists? | No. The group stays in its window. The change applies to the next new group. |
| What does `resize_window` do in `lastFocusedWindow` mode? | It fails with `INVALID_ARGUMENT`. |
| A page in an MCP tab opens a tab, and the user can see the tab change before the extension restores the active tab (section 3.4.1). What occurs? | Accept the short tab change as a known exception. The extension restores the active tab. |
| The CDP capture of a background tab gives old or blank images. What does the extension do? | Activate the MCP tab, capture, and activate the user's tab again (section 3.4). |

## 5. Steps

Sizes are **estimates** (S ≈ 0.25 day, M ≈ 1 day, L ≈ 3 days).

| Step | Work | Check | Size (estimate) |
|---|---|---|---|
| 1 | Spike in the E2E harness and on real Chrome on macOS. Background tab in a visible window: check each "not verified" point of section 3.4 on a static page that changes only when the agent clicks, as in the M5 check of D-093. Capture immediately after each click. Do not use a page that paints all the time, because it can give a new frame when a static page does not (D-093). Also measure the time of the visible tab change of section 3.4.1. | A decision entry records each result. | M |
| 2 | Write the decision entries: the setting and the heuristic, the stored mode of the group, the agent window id in `lastFocusedWindow` mode, the capture method, the restore of the active tab (3.4.1), `autoDiscardable`, `resize_window`, and the answers of section 4. Mark D-024 as amended by the new entry, not superseded, because `separateWindow` keeps D-024. Add the backlog entries and a milestone in `docs/PLAN.md`. | The product owner accepts each entry. | S |
| 3 | Change the documents: PRD sections 6.3 and 6.4 (FR-U3), TSD-04 sections 4, 5.1, 5.2, 6 (discarded tabs), 11, and 13, TSD-06 section 5.1 steps 2 and 5, TSD-02 sections 3.2 and 3.11 (behavior text only), `README.md`. | The documents agree with the decision entries. `npm run lint` passes. | S |
| 4 | `settings.ts`: the new field and its default. `popup.ts`, `popupModel.ts`, and the popup HTML: the radio group. | Unit tests pass for the default, for a stored old settings object with no `agentPlacement`, and for the popup patch. | S |
| 5 | `agentWindow.ts`: the heuristic (3.2) in `createAgent()`, the stored mode (3.1), the `findAgent()` and `tabsCreate()` changes (3.3, 3.4), `autoDiscardable` (3.4), and the restore of the active tab (3.4.1). `capture.ts`: the CDP capture of a background tab and the reload of a discarded tab (3.4). `window.ts`: the `resize_window` rule (3.4). | Unit tests pass for each case of the list in section 3.2, for each `findAgent()` case, and for each mode that `agentGroup` stores. | M |
| 6 | E2E tests of section 6. | All tests pass. The tests of TSD-04 section 13 for `separateWindow` mode still pass. | M |
| 7 | Manual check (user) on real Chrome on macOS: select `lastFocusedWindow`, work in VS Code, and start a task on a page with a CAPTCHA. | The MCP group opens in the last used Chrome window, and the active tab does not change. The user clicks the MCP tab, solves the CAPTCHA, and the agent continues. | S |

Step 2 needs the result of step 1. If neither capture method of section 3.4 gives a current image, stop and tell the product owner.

## 6. E2E tests

| Test | Result that must occur |
|---|---|
| `separateWindow` mode, `tabs_context_mcp` with `createIfEmpty` | A new window opens with the MCP group, as today. |
| `lastFocusedWindow` mode, 2 normal windows, window B focused last | The MCP group is in window B. No new window opens. |
| `lastFocusedWindow` mode, the last focused window is minimized | The MCP group is in another normal window that is not minimized. |
| `lastFocusedWindow` mode, no normal window | A new window opens with the MCP group. |
| `lastFocusedWindow` mode, `tabs_create_mcp` 2 times | Both tabs are in the MCP group in the same window. |
| The user drags the MCP group to window C | The next `tabs_create_mcp` opens its tab in window C. `tabs_context_mcp` returns window C. |
| Extension reload with the MCP group in a user window, `lastFocusedWindow` mode | The next gated call on an MCP tab passes the gate. No new group is created. |
| Extension reload with a group titled "MCP Agent" in a user window, `separateWindow` mode | The extension does not adopt the group (EX-18). |
| `lastFocusedWindow` mode, `resize_window` on an MCP tab | The call fails with `INVALID_ARGUMENT`. The window size does not change. |
| `lastFocusedWindow` mode, `tabs_context_mcp` with `createIfEmpty` | The active tab of the user's window does not change. |
| `lastFocusedWindow` mode, `tabs_create_mcp` with `active: true` | The new tab is not active. The active tab of the user's window does not change. |
| `lastFocusedWindow` mode, screenshot of an MCP tab that is not active | The image shows the MCP tab. The active tab of the window does not change. |
| `lastFocusedWindow` mode, `left_click` on a button in an MCP tab that is not active | The click reaches the button. The active tab of the window does not change. |
| `lastFocusedWindow` mode, `gif_creator` recording with 3 clicks in a background MCP tab | Each frame shows the MCP tab. The active tab of the window does not change. |
| `lastFocusedWindow` mode, `left_click` on an input, then `type` in a background MCP tab | The input contains the text. The active tab of the window does not change. |
| `lastFocusedWindow` mode, `left_click` on a `target="_blank"` link in a background MCP tab | The new tab is in the MCP group. After the call, the active tab of the window is the tab that was active before. |
| `lastFocusedWindow` mode, `tabs_create_mcp` | The new tab has `autoDiscardable: false`. |
| `lastFocusedWindow` mode, screenshot of a discarded MCP tab | The extension reloads the tab. The image shows the page. The active tab of the window does not change. |
| The user selects the MCP tab, then another tab, during a screenshot | The image shows the MCP tab. |
| A setting change while an MCP group exists | The group stays in its window. The next new group uses the new mode. |
| Group created in `lastFocusedWindow` mode, setting changed to `separateWindow`, extension reload | The extension adopts the group in the user window. Its tabs are MCP tabs. No new window opens. |

## 7. Deferred

| Item | Reason to defer |
|---|---|
| Focus the window when the agent needs the user, for example on a CAPTCHA | The extension cannot detect a CAPTCHA. A focus change from the agent also takes the keyboard from the user. |
| Move the MCP group to the other placement when the setting changes (`chrome.tabGroups.move`) | The product owner selected no move (section 4). A move needs a check that the debugger session, the content script, and the buffers of each tab stay. |
| A `placement` parameter on `tabs_create_mcp` | It changes a tool schema. The user, not the agent, selects where the agent works. |
| Incognito windows | The extension does not run in incognito windows unless the user allows it. The heuristic skips them. |
