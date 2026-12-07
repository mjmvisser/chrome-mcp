# Plan: remove the "Allow any tab" setting

Inputs: [PRD](../docs/PRD.md) sections 6.3, 6.4, and 9, [SDD](../docs/SDD.md), [TSD-02](../docs/tsd/TSD-02-tool-catalog.md) sections 1 and 3.11, [TSD-04](../docs/tsd/TSD-04-extension-runtime.md) sections 4, 6, 6.3, and 11, [TSD-06](../docs/tsd/TSD-06-input-capture.md) section 5.1, [DECISIONS](../docs/DECISIONS.md) D-006 and D-085.

The product owner approved this plan on 2026-12-07. The decision is D-143. The backlog entry is B-134.

## 1. Goal

Tools act only on MCP tabs, with no exception. An MCP tab is a tab in the MCP group or a tab opened from an MCP tab (D-030). The popup has no "Allow any tab" checkbox, and `settings` has no `allowAnyTab` key.

These parts of the design stay the same:

- Gate step 2 (TSD-04 section 6) still returns `TAB_NOT_IN_GROUP` for a tab that is not an MCP tab. The error code and its hint do not change.
- The MCP tab rules of D-030 do not change. A popup window that an MCP tab opens still holds MCP tabs.
- `resize_window` still acts only on the agent window. An MCP tab in a popup window still fails with `INVALID_ARGUMENT`.
- A screenshot still activates the target tab in its own window (D-085). Without the setting, this window is the agent window or a popup window of an MCP tab.
- The allowlist and the network rules of D-032 do not change.
- The bridge protocol does not change. `PROTOCOL_VERSION` stays 1.

## 2. Problem

| Today | Effect |
|---|---|
| With the setting on, the agent can act in each tab of the user, with the user's sign-ins. | One click in the popup removes the protection of D-006 for email and bank tabs. |
| A user tab has no network rules (TSD-04 section 6.3). Only gate step 4 checks its URL. | The allowlist is weaker in a user tab. D-047 and D-050 had to close gaps that came from this. |
| `resize_window` and screenshots can change a user window (D-085, TSD-02 section 3.11). | The agent can change the size of a window of the user, or change its active tab. |
| Each new feature must define its behavior in user tabs. `plans/activity-overlay.md` and `plans/agent-placement.md` both have rules for the setting. | More rules, more code, and more tests for a setting that is off by default. |

## 3. Design

### 3.1 Code

| File | Change |
|---|---|
| `packages/extension/src/settings.ts` | Remove `allowAnyTab` from `Settings` and from `DEFAULT_SETTINGS`. `withDefaults` drops a stored `allowAnyTab` key (section 3.2). |
| `packages/extension/src/permissions.ts` | Gate step 2: remove the `getSettings()` call and the `allowAnyTab` condition. The step checks only `isMcpTab(tabId)`. |
| `packages/extension/src/window.ts` | `windowResize`: remove the `allowAnyTab` condition. Change the comment, which names "Allow any tab". |
| `packages/extension/src/capture.ts` | Change the comment at the start of `captureTab`: the window is the agent window or a popup window of an MCP tab. No code change. |
| `packages/extension/src/navigation.ts` | Remove the second sentence of the comment before `wasMcpTab`. Keep the `wasMcpTab` check, because an MCP tab can leave the MCP tab set during a navigation (D-030). |
| `packages/extension/src/popupModel.ts` | Remove `allowAnyTabPatch`. Remove `allowAnyTab` from `PermissionPatch`. |
| `packages/extension/src/popup.ts` | Remove the import, the `Permissions` field, the checkbox code, and the `change` listener. |
| `packages/extension/static/popup.html` | Remove the `#allow-any-tab` label and checkbox. |
| `packages/shared/src/tools.ts` | `resize_window` description: remove "(or the tab window when Allow any tab is on)". |

After the change, `grep -rn "allowAnyTab\|allow-any-tab\|Allow any tab" packages e2e` finds only the code in `withDefaults` that drops the stored key, the tests that store the key, and the E2E check that `#allow-any-tab` does not exist.

### 3.2 Stored settings

A build before this change can have `allowAnyTab: true` in the stored `settings` object. `withDefaults` in `settings.ts` keeps unknown keys, and `updateSettings` writes them back.

After the change, `withDefaults` drops the `allowAnyTab` key at each read. `getSettings` and the values of `onSettingsChanged` then have no `allowAnyTab` key. The next `updateSettings` call writes `settings` without the key, so the key goes out of storage. Other unknown keys stay.

### 3.3 Documents

| Document | Change |
|---|---|
| `docs/PRD.md` FR-P1 | Remove the sentence about the popup toggle. |
| `docs/PRD.md` FR-U3 | Remove "and the "Allow any tab" toggle". |
| `docs/SDD.md` | Popup row of the module table: remove "Allow any tab". Threat table, row "Agent acts on the user's private tabs": remove the text in the last column. Settings list: remove "Allow any tab". |
| `docs/tsd/TSD-02-tool-catalog.md` section 1 | Tab scope: remove ", unless "Allow any tab" is on". |
| `docs/tsd/TSD-02-tool-catalog.md` section 3.11 | Remove ", or on the tab's own window when "Allow any tab" is on". Keep the text the same as `packages/shared/src/tools.ts` (rule in `CLAUDE.md`). |
| `docs/tsd/TSD-04-extension-runtime.md` section 4 | Remove the `allowAnyTab` line from `settings`. |
| `docs/tsd/TSD-04-extension-runtime.md` section 6 | Gate step 2: "Tab is an MCP tab, else `TAB_NOT_IN_GROUP`." |
| `docs/tsd/TSD-04-extension-runtime.md` section 6.3 | Remove the sentence about "Allow any tab". Each tab that a tool can use then has network rules in `allowlist` mode. |
| `docs/tsd/TSD-04-extension-runtime.md` section 11 | Permissions row: remove the "Allow any tab" toggle. |
| `docs/tsd/TSD-06-input-capture.md` section 5.1 | Step 2: remove the sentence about "Allow any tab" and the user window. |
| `README.md` | Remove the paragraph about the setting. Remove "and "Allow any tab"" from the settings sentence. In the security list, remove ", unless you turn on "Allow any tab"". |
| `docs/DECISIONS.md` | A new entry for the removal. Edit the text of D-006 and D-085 as described in section 3.4. |

These documents do not change:

- `docs/SPEC.md` and `docs/reference/`. They are records.
- The reason text of D-050 and the supersession note under D-047. They describe the cause of these decisions at that time.
- The manual check notes in `docs/PLAN.md`.

### 3.4 Decisions

The product owner decided these rows on 2026-12-07:

| Question | Decision | Alternatives that were not selected |
|---|---|---|
| D-006 | D-006 stays Accepted. The popup toggle sentence was an error. Step 1 deletes it from the D-006 text. Git keeps the old text. | A correction note under D-006; a new entry only, with no change to D-006 |
| D-085 | The same method as D-006. D-085 stays Accepted. Step 1 deletes the "Allow any tab" text from the D-085 text. | A note under D-085; no change |

These 2 edits are an exception to the rule in `CLAUDE.md` and at the top of `docs/DECISIONS.md` that entries do not change. The product owner approved the exception for D-006 and D-085 only.

The step 1 edits:

| Entry | Text to delete | Text to add |
|---|---|---|
| D-006, **Decision** | "The popup toggle "Allow any tab" (default off) removes the limit." | None |
| D-085, **Decision** | "With "Allow any tab" on, this can be a user window." | "The window is the agent window or a popup window of an MCP tab (D-030)." |
| D-085, **Reason** | "`resize_window` already acts on a user window in the same mode, and the user turned that mode on." | None |

The index table at the top of `docs/DECISIONS.md` does not change. The titles of D-006 and D-085 stay correct.

The product owner decided the rows below on 2026-12-07. Step 1 writes them in D-143.

| Question | Decision | Alternatives that were not selected |
|---|---|---|
| Remove the setting | Yes. Tools act only on MCP tabs. The entry names D-006 and D-085 as the entries whose text step 1 edits. | Keep the setting; keep it with a warning text in the popup |
| Stored `allowAnyTab` key | `withDefaults` drops the key at each read | Leave it in storage, as D-142 did for shortcuts; delete it once in `chrome.runtime.onInstalled` with the reason `update` |
| A user who needs the agent in a tab of their own window | Out of scope. `plans/agent-placement.md` covers this need with the `lastFocusedWindow` value: the MCP group opens in the user's window. | Add a way to move a user tab into the MCP group |

Reasons for the decisions:

- The setting is off by default, and nobody requested it in the SPEC. SPEC item 1 gives only the MCP group.
- Without the setting, each tab that a tool can use has network rules in `allowlist` mode. The allowlist then has one enforcement path.
- A key that `withDefaults` drops cannot come back into `settings` through `updateSettings`. A delete step in `chrome.runtime.onInstalled` adds a second code path.

## 4. Effect on other plans

| Plan | Change |
|---|---|
| `plans/activity-overlay.md` | Section 3.1: an overlay tab is an MCP tab with a gated call in the last 30 s. Remove the user tab bullet and "the user turns "Allow any tab" off" from the injection table. Section 3.5: remove the "Allow any tab" bullet. Section 3.6: remove the row "Overlay in a user tab". Section 5: remove the test "User tab with "Allow any tab" on". |
| `plans/agent-placement.md` | Section 3, `resize_window` row: remove the sentence ""Allow any tab" does not change this." |

Step 2 makes these changes, so the plans agree with the decision entry before any work on them starts.

## 5. Steps

Sizes are **estimates** (S ≈ 0.25 day, M ≈ 1 day, L ≈ 3 days).

| Step | Work | Check | Size (estimate) |
|---|---|---|---|
| 1 | Write the decision entry of section 3.4. Make the edits to D-006 and D-085 in section 3.4. Add a backlog entry. | The product owner accepts the entry. `grep -n "Allow any tab" docs/DECISIONS.md` finds only the new entry, the reason text of D-050, and the supersession note under D-047. | S |
| 2 | Change the documents of section 3.3 and the plans of section 4. | `grep -rn "Allow any tab\|allowAnyTab" README.md docs/PRD.md docs/SDD.md docs/tsd plans` finds nothing. `npm run lint` passes. | S |
| 3 | Change the code of section 3.1. | The grep of section 3.1 finds only the hits that section 3.1 gives. `npm run build` and `npm run lint` pass. | S |
| 4 | Change the tests of section 6. | `npm test` passes. | S |
| 5 | Run the E2E tests. | `npm run test:e2e` passes. | S |
| 6 | Manual check (user) on real Chrome on macOS: open the popup, then call a tool with the `tabId` of a tab outside the MCP group. | The popup has no "Allow any tab" checkbox. The call fails with `TAB_NOT_IN_GROUP`. | S |

Step 2 needs step 1. Step 3 and step 4 can run in one change. The total is about 1.5 days (an estimate).

## 6. Tests

Remove or change these tests:

| Test | Change |
|---|---|
| `packages/extension/test/permissions.test.ts`, "step 2: allowAnyTab lifts the group check but not steps 3 and 4" | Remove it. Keep the test that a tab outside the MCP group gives `TAB_NOT_IN_GROUP`. |
| `packages/extension/test/window.test.ts`, "allowAnyTab resizes the tab's own window" | Remove it. |
| `packages/extension/test/window.test.ts`, "refuses a tab in another window without allowAnyTab, and changes nothing" | Rename it to "refuses a tab in another window, and changes nothing". |
| `packages/extension/test/popup.test.ts`, the `allowAnyTabPatch` test | Remove it and its import. |
| `e2e/popup.spec.ts` | Remove `allowAnyTab` from the `Stored` type. Remove the `#allow-any-tab` check and its poll. Keep the mode check. |

Add these tests:

| Test | Result that must occur |
|---|---|
| Unit: `getSettings` with `allowAnyTab: true` in stored `settings` | The result has no `allowAnyTab` key. The other stored values stay. |
| Unit: `updateSettings` with `allowAnyTab: true` in stored `settings` | The written `settings` object has no `allowAnyTab` key. |
| Unit: gate step 2 with `allowAnyTab: true` in stored `settings` and a tab outside the MCP group | `TAB_NOT_IN_GROUP`. A stored key from an earlier build has no effect. |
| Unit: `windowResize` with `allowAnyTab: true` in stored `settings` and a tab outside the agent window | `INVALID_ARGUMENT`. `chrome.windows.update` is not called. |
| E2E: `popup.spec.ts` | The popup has no element `#allow-any-tab`. |
