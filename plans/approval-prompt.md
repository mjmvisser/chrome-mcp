# Plan: approval prompt for sites that are not on the allowlist

Inputs: [PRD](../docs/PRD.md) section 6.3, [TSD-01](../docs/tsd/TSD-01-bridge-protocol.md), [TSD-04](../docs/tsd/TSD-04-extension-runtime.md) sections 5 and 6, [DECISIONS](../docs/DECISIONS.md).

Decisions: D-146 to D-154. Milestone: M10 in `docs/PLAN.md`. Tasks: B-135 to B-143.

## 1. Goal

When a tool call needs a site that is not on the allowlist, the extension shows an approval prompt in Chrome. The tool call waits for the answer. The user selects Allow Once, Allow Always, or Deny. The user does not click or type in the Claude session to continue.

These parts of the design stay the same:

- The allowlist stays in the extension (`chrome.storage.local`). The agent cannot write to it.
- The network rules of D-032 continue to block page loads.
- The MCP group stays in the dedicated agent window (D-024).
- `update_plan` continues to show the blocked domains with an Approve button for each (D-127). A site that the user approves from a plan causes no approval prompt.

## 2. Problem

| Today | Effect |
|---|---|
| A call to a blocked site fails immediately with `DOMAIN_NOT_ALLOWED` (D-009, D-032). | The agent must ask the user, wait, and try again. |
| `blocked.html` has no button. | The user must open the popup and type the host. |
| The agent window opens in the background. | The user does not see that a site is blocked. |
| After approval, the tab stays on `blocked.html` (D-050). | The agent must call `navigate` again. |

## 3. Design

### 3.1 Approval prompt

- The approval prompt is the extension page `blocked.html`, shown in the tab that needs the site.
- The page shows the host, the full blocked URL, and the scope of the pattern that Allow Always adds.
- The page has three buttons: Allow Once, Allow Always, and Deny. No button has the default focus.
- The page is not a popover in the web page. Scripts of a web page can click or copy a popover.
- The agent cannot use the buttons. Gated calls on `blocked.html` do not run (D-050), and this rule stays.

### 3.2 Gate

Gate step 4 (TSD-04 section 6) changes from "fail" to "wait":

1. A gated call finds a tab URL or a target URL that the allowlist does not match.
2. The extension sends the tab to the approval prompt, if the tab does not show it already.
3. The call waits for the answer. The wait has no time limit.
4. On Allow Once or Allow Always, the extension loads the blocked URL in the tab. The call then continues.
5. On Deny, the call fails with `DOMAIN_NOT_ALLOWED`. The error text says that the user denied the host. The tab stays on `blocked.html` with the text "Denied".

Only these events stop a wait without an answer:

| Event | Result |
|---|---|
| The user closes the tab. | The call fails with `TAB_NOT_FOUND`. |
| The user cancels the tool call in the Claude session. | The server tells the extension, and the wait stops. The approval prompt stays open. |
| The session stops or a takeover occurs. | The call fails with the bridge error for that event. The approval prompt stays open. |
| Claude Code stops the tool call at its total time limit of about 28 hours (D-146). | The same as a cancel. |

Other rules:

- A link click, a redirect, or a script can start a load of a blocked site. The network rule blocks the load and the tab shows the approval prompt. The next gated call on that tab waits.
- Calls for the same host use one approval prompt and get the same answer.
- Calls on the same tab stay in the queue of D-034. The deadline of D-051 does not include the time that a call waits for an answer.
- An allowlist match is checked before the denied hosts. The user can thus undo a Deny in the popup.
- The user can answer an approval prompt that has no call. The answer then applies to the next call.

### 3.3 Notice to the user

- A new popup setting, "Bring Chrome to the front for an approval", calls `chrome.windows.update` with `focused: true`. The default is on (D-154).
- The badge shows that an approval waits.
- The extension does not use `drawAttention`. It has no effect on macOS (D-147).
- When an approval prompt opens, the extension sends a message to the server. The server then sends an MCP progress message each 60 s on the tool call that waits (D-152). Claude Code does not show the text (D-146). The messages reset the Claude Code idle limit of 30 minutes.

### 3.4 Decisions of the product owner

Step 3 writes each row as a decision entry.

| Question | Decision | Alternatives that were not selected |
|---|---|---|
| Scope of Allow Once | All MCP tabs, for the server process that owns the bridge. A random session ID in the `hello` result identifies the process, so a reconnect keeps the approval. The approval stops when the server process stops or a takeover occurs. | Until Chrome closes; only this tab; the session label as the key |
| Pattern that Allow Always adds | The host that the prompt shows, with the pattern rules of TSD-04 section 6.2 | The host without `www.`; the registrable domain and all subdomains |
| Wait limit | None. The agent does not continue until the user answers. | 120 s; 300 s; 600 s |
| Effect of Deny | Later calls to that host fail immediately, for the same session ID. An allowlist match in the popup removes the effect. | A new approval prompt for each call; until Chrome closes |
| Position of the approval prompt | In the tab that needs the site | A small extension window in front of all windows |
| Tab after Deny | The tab stays on `blocked.html` with the text "Denied". `navigate` can go to a different page (D-050). | The tab goes back to the page before |

Reasons:

- Chrome on macOS can stay open for weeks. An approval "until Chrome closes" is then almost the same as Allow Always.
- The registrable domain needs the full public suffix list. D-032 uses a short built-in list to avoid that data file.
- The product owner is normally at the computer when the agent uses the browser.
- A page with a prompt injection can make the agent try a denied host again and again. A new approval prompt for each call interrupts the user each time.
- `chrome.tabs.goBack` is not reliable for history entries that `navigate` made. Thus the tab does not go back after Deny.

## 4. Steps

Sizes are **estimates** (S ≈ 0.25 day, M ≈ 1 day, L ≈ 3 days).

| Step | Work | Check | Size (estimate) |
|---|---|---|---|
| 1 | Spike: write a temporary MCP server with one tool that waits 30 s and sends a progress message each 5 s. Call the tool from Claude Code in VS Code. Then find the time limit of Claude Code for one MCP tool call, and how to change it. | A decision entry records if the session shows the progress message. It also records the time limit. | S |
| 2 | Spike (manual, user): on real Chrome on macOS, put VS Code in front. In the DevTools console of the service worker, call `chrome.windows.update` on the agent window with `focused: true`, then with `drawAttention: true`. | A decision entry records the result of each call. | S |
| 3 | Write the decision entries for section 3 and section 3.4. Mark the replaced parts of D-032 and D-050 as superseded. Change D-051. Add a random session ID to the `hello` result, because the session label is not unique. Add the backlog entries and a milestone in `docs/PLAN.md`. | The product owner accepts each entry. | S |
| 4 | Change the documents: PRD FR-P2, FR-P3, and FR-U4; the SDD error table; TSD-01 (the message for an approval that waits, the cancel message, and the timeouts); TSD-04 sections 5.2 and 6; the `DOMAIN_NOT_ALLOWED` hint in TSD-02. | The documents agree with the decision entries. `npm run lint` passes. | M |
| 5 | Approval state in the extension: approvals that wait, hosts with Allow Once, denied hosts. | Unit tests pass for each answer, for each event that stops a wait, for a new session ID, and for two calls on one host. | M |
| 6 | Approval prompt page: three buttons, the full URL, the pattern scope, no default focus. | Unit tests pass. The page is operable with only the keyboard. | S |
| 7 | Gate and queue: step 4 waits with no time limit, a cancel stops the wait, the tab loads the blocked URL after approval, and the D-051 deadline excludes the wait. | The E2E tests of section 5 pass. | M |
| 8 | Notice: the message from the extension to the server, the progress message, the badge, and the popup setting. | E2E: the server sends a progress message while a call waits. Unit tests pass for the badge and the setting. | M |
| 9 | Manual check (user) on real Chrome on macOS with Claude Code in VS Code. | Each answer gives the result of section 3.2. The notice of section 3.3 is visible. | S |

Step 1 and step 2 are independent. Step 3 needs the results of the two spikes. If a spike shows that no notice reaches the user, stop and tell the product owner before step 3. Also stop if Claude Code has a time limit for a tool call that the project cannot change. The wait has no time limit, so these two results change the design.

## 5. E2E tests

| Test | Result that must occur |
|---|---|
| `navigate` to a blocked host, then Allow Once | The call returns the page of that host. The allowlist in `chrome.storage.local` does not change. |
| `navigate` to a blocked host, then Allow Always | The call returns the page. The allowlist contains the host. |
| `navigate` to a blocked host, then Deny | The call fails with `DOMAIN_NOT_ALLOWED`, and the text says that the user denied the host. |
| No answer for longer than the default timeout of `navigate` | The call continues to wait. After Allow Once it returns the page. |
| The MCP client cancels a call that waits | The wait stops. The approval prompt stays open. After Allow Once, a new `navigate` call returns the page with no new prompt. |
| The tab closes while a call waits | The call fails with `TAB_NOT_FOUND`. |
| Deny, then a second `navigate` to the same host | The second call fails immediately with `DOMAIN_NOT_ALLOWED`. No new prompt opens. |
| Allow Once, then a connection with a different session ID | `navigate` to the host shows a new approval prompt. |
| Link click to a blocked host, then `read_page` | `read_page` waits. After Allow Once it returns the page of that host. |
| Two parallel `navigate` calls to one blocked host in two tabs | One answer completes the two calls. |
| `computer` click on a button of the approval prompt | The click does not run, and no host is approved. |
| A host approved from `update_plan` | `navigate` shows no approval prompt. |

## 6. Deferred

These items are not part of this plan. Each one needs its own decision entry before work starts.

| Item | Reason to defer |
|---|---|
| MCP group in an existing window of the user, as a setting (the reverse of D-024) | It needs screenshots without a tab switch, a rule for `resize_window`, and correct page behavior in hidden tabs. The window, capture, and recording tests must then run in two modes. The approval prompt removes the main cost of the agent window. Examine this item again after the user works with the approval prompt. |
| Approval in the Claude session through MCP elicitation | The user must click in the Claude session. The bridge also needs a method that approves sites, and the agent can read the bridge token. |
| Allowlist in a Claude Code settings file, or the same rules as the Anthropic Chrome integration | The agent can write the file. The rule format of that integration is not public, and the clean-room rule in `CLAUDE.md` applies. Claude Code ignores `mcp__` rules with parentheses. |
| `PreToolUse` hook that makes Claude Code show its permission prompt for each site | It sees only the URL arguments of tools. It does not see link clicks or redirects. |
