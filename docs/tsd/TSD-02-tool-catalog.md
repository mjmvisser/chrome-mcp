# TSD-02: MCP tool catalog

Parent: [SDD](../SDD.md) · Source of truth for schemas: `packages/shared/src/tools.ts`. Keep this file and that module the same.

## 1. Conventions

- **Names:** tool names and parameter names follow the original spec (`snake_case` where the spec used it, `tabId` where the spec used it).
- **Schemas:** each tool input schema is one `z.object` (MCP requires type `object`). Rules that involve more than one field, such as the required fields per `computer` action, are checked in the handler and fail with `INVALID_ARGUMENT` (D-022).
- **Integers:** ids, counts, sizes, character caps, and times in milliseconds are integers: `tabId`, `depth`, `max_chars`, `limit`, `timeoutMs`, `width`, `height`, `repeat`, `scroll_amount`, `quality`, `maxBodyBytes` (D-039). `duration` (seconds) can have a fraction.
- **Refs:** every `ref` and `ref_id` parameter matches `^ref_[1-9][0-9]*$` (D-056). A malformed ref fails schema validation. A well-formed ref that the page does not know fails with `REF_NOT_FOUND`.
- **Tuples:** `[number, number]` and the region `[x0, y0, x1, y1]` are arrays of exactly 2 or 4 numbers. In JSON Schema they have `minItems` and `maxItems` (D-039).
- **Coordinates:** all `[x, y]` values, regions, and bounding boxes that the agent sees or sends are in **screenshot pixels**: the pixels of a screenshot of the current viewport. Scale `s` (CSS px per screenshot px) is the smallest value ≥ 1 that fits the image tier limits (D-025, TSD-06 section 1). The screenshot text and the `read_page` header show `s`. A smaller image from the `computer` `scale` option does not change screenshot px (section 3.7, D-161).
- **Tab scope:** every `tabId` must be an MCP tab (D-006, D-030).
- **Dialogs:** any tool that acts on a tab can return `Dialog open: <type> "<message>"` instead of its normal output, if a JavaScript dialog opened during the call. Answer it with `computer` `handle_dialog` (D-026).
- **Server instructions:** the rules that apply to more than one tool are also in the MCP `instructions` text (TSD-03 section 3.5, D-162).
- **Errors:** `isError: true` with text `<CODE>: <message>\nHint: <hint>` (SDD section 7).
- **Approval:** in `allowlist` mode, the allowlist can refuse the host of a tool call. The call then waits for an answer in the approval prompt in Chrome (D-148). The wait has no time limit (D-151). After Allow Once or Allow Always, the call continues. After Deny, it fails with `DOMAIN_NOT_ALLOWED` (TSD-04 section 6.4).
- **Text caps:** each tool has a `max_chars` or `limit`, at most 80000 characters. Truncated output ends with one marker format: `[truncated: <n> more <unit>; <how to see more>]`, where `<unit>` is `characters`, `elements`, `entries`, or `bytes`. Only the bodies of `read_network_requests` use `bytes`.
- **Images:** returned as MCP `ImageContent` (`type: "image"`, `data`, `mimeType`) plus a text item with metadata.

## 2. Tool list

| # | Tool | Runs in |
|---|---|---|
| 1 | `tabs_context_mcp` | extension |
| 2 | `tabs_create_mcp` | extension |
| 3 | `read_page` | content script |
| 4 | `find` | content script |
| 5 | `get_page_text` | content script |
| 6 | `javascript_tool` | extension (CDP) |
| 7 | `computer` | extension (CDP, capture); `wait` in server |
| 8 | `form_input` | content script |
| 9 | `upload_image` | server (bytes) + content script |
| 10 | `navigate` | extension |
| 11 | `resize_window` | extension |
| 12 | `read_console_messages` | extension (CDP) |
| 13 | `read_network_requests` | extension (CDP) |
| 14 | `gif_creator` | server |
| 16 | `update_plan` | server + extension popup |
| 17 | `tabs_close_mcp` | extension |
| 18 | `browser_batch` | server (runs the other tools) |

## 3. Tools

### 3.1 `tabs_context_mcp`

List the tabs in the MCP group.

```ts
{ createIfEmpty?: boolean = false }
```

- If no group exists and `createIfEmpty` is true, open the agent window (D-024) with one `about:blank` tab, group it, and name the group "MCP Agent" (color `orange`).
- If no group exists and `createIfEmpty` is false, return an empty list with a hint to use `createIfEmpty: true`.

Output (text):

```
MCP group 412 in agent window 77 (3 tabs)
- tabId 1093 [active] "Login - Acme" https://app.acme.test/login
- tabId 1101 "Docs" https://docs.acme.test/
- tabId 1102 "about:blank" about:blank
```

### 3.2 `tabs_create_mcp`

```ts
{ url?: string = "about:blank" /* min length 1 */, active?: boolean = true }
```

- Creates the agent window and group if they do not exist. Opens the new tab in the agent window and adds it to the group.
- `url` follows the `navigate` URL rules (section 3.10): the same default scheme and the same allowed schemes (D-044). An empty string fails schema validation (D-045).
- `url` is subject to the allowlist and the restricted-URL check. If the allowlist does not match the host, the call waits for an answer in the approval prompt (section 1).
- Output: `Created tabId 1104 in MCP group 412: <url>`.

### 3.3 `read_page`

Return a compact accessibility tree with refs.

```ts
{
  tabId: number,
  filter?: "interactive" | "all" = "interactive",
  depth?: number = 30,          // 1-100, levels below the root
  ref_id?: string,              // "ref_12": use this element as the root
  max_chars?: number = 40000    // 1000-80000
}
```

Output header, then one line per node, indented by depth (format in TSD-05 section 4):

```
url: https://app.acme.test/login  title: "Login - Acme"  viewport: 1280x800  scale: 1
[ref_1] main
  [ref_2] heading "Sign in" level=1
  [ref_3] textbox "Email" value="" placeholder="you@example.com"
  [ref_4] textbox "Password" type=password value=""
  [ref_5] checkbox "Remember me" checked=false
  [ref_6] button "Continue"
  [ref_7] link "Forgot password?" href=/reset offscreen
```

Errors: `REF_NOT_FOUND` for an unknown `ref_id`.

### 3.4 `find`

```ts
{ tabId: number, query: string, limit?: number = 10 /* 1-50 */ }
```

- Heuristic search. It does not use a model (TSD-05 section 5).
- Output: one line per match, best first:

```
[ref_6] button "Continue" box=(560,412,160,40) score=0.94
[ref_9] link "Continue as guest" box=(560,470,140,20) score=0.71 offscreen
```

`box` is `(x, y, width, height)` of the element, in screenshot pixels. `offscreen` is appended when the box is fully outside the viewport. The score has 2 decimals. The name is omitted when it is empty.

- No match: a normal (non-error) result with the text `No elements match "<query>".` (D-066).

### 3.5 `get_page_text`

```ts
{ tabId: number, max_chars?: number = 40000 /* 1000-80000 */ }
```

Output: three header lines, a blank line, then the text (D-063). Headings start with `#` marks, list items with `- `.

```
title: Release notes
url: https://app.acme.test/notes
source: readability

# Release notes
...
```

- `title` is `document.title`.
- Truncated text ends with `[truncated: <n> more characters; use read_page or find for a part of the page]`.

### 3.6 `javascript_tool`

```ts
{ tabId: number, code: string /* min length 1 */, timeoutMs?: number = 10000 /* 100-60000 */ }
```

- Evaluates `code` in the page main world with CDP `Runtime.evaluate` (D-012). Top-level `await` works. The value of the last expression is the result.
- An empty `code` fails schema validation (D-081).
- Output: `type: <type>`, then the value on the next line. For an object, `<type>` is the CDP `className` (D-088).
- Serializable results are returned as JSON. DOM nodes, functions, and other non-serializable values return the CDP `description` string. Example: `document.body` gives `type: HTMLBodyElement`, then `body`.
- An exception returns `isError: true` with the exception text and the stack.
- After `timeoutMs`, the call returns `TIMEOUT`. Code that runs after an `await` can continue to run and block the tab. The hint tells the agent to reload the tab with `navigate` `reload`. `navigate` first crashes the renderer of a blocked tab (D-089, TSD-04 section 10). Two `TIMEOUT` cases leave the tab not blocked and have their own hint: the code did not run because no time was left after the wait in the tab queue (D-096), or the code ran but its result was not ready in time (D-097).
- Output cap: 20000 characters. Truncated output ends with `[truncated: <n> more characters; return a smaller value or a part of it]`.

### 3.7 `computer`

```ts
{
  tabId?: number,                      // required for every action except "wait" (cross-field check)
  action:
    | "screenshot" | "zoom"
    | "left_click" | "right_click" | "double_click" | "triple_click" | "hover"
    | "left_click_drag"
    | "type" | "key"
    | "scroll" | "scroll_to"
    | "wait"
    | "handle_dialog",
  coordinate?: [number, number],       // click/hover target, drag end, scroll position
  ref?: string,                        // alternative target for click/hover/scroll_to
  start_coordinate?: [number, number], // drag start
  modifiers?: ("shift" | "ctrl" | "alt" | "meta" | "cmd")[],
  text?: string,                       // "type": text to insert; "key": combos, space separated; "handle_dialog": prompt text
  accept?: boolean,                    // "handle_dialog": true = OK/accept, false = Cancel/dismiss
  repeat?: number = 1,                 // "key": 1-50
  scroll_direction?: "up" | "down" | "left" | "right",
  scroll_amount?: number = 3,          // 1-20 wheel ticks of 100 px
  region?: [number, number, number, number], // "zoom": x0, y0, x1, y1
  duration?: number,                   // "wait": seconds, ≥ 0 (values above 30 are clamped)
  format?: "jpeg" | "png" = "jpeg",    // "screenshot", "zoom"
  quality?: number = 80,               // jpeg only, 1-100
  scale?: number = 1                   // "screenshot", "zoom": image size factor, 0.1-1 (D-161)
}
```

Required fields per action:

| Action | Required | Notes |
|---|---|---|
| `screenshot` | none | Returns an image plus `imageId=img_7 size=1280x800 scale=1`. Works while a dialog is open. With `scale` below 1, see "Scale option" below. |
| `zoom` | `region` | Captures the region at device resolution (2x on Retina), scaled down if needed to fit the image tier limits. Returns an image plus `imageId=img_8 size=200x100`. The region must have `x0 < x1` and `y0 < y1` and be inside the viewport, else `INVALID_ARGUMENT` (D-080). With `scale` below 1, see "Scale option" below. |
| `left_click`, `right_click`, `double_click`, `triple_click`, `hover` | `coordinate` or `ref`, not both (D-077) | `ref`: scroll into view, use the box center. Output names the element hit at that point. |
| `left_click_drag` | `start_coordinate`, `coordinate` | Uses HTML5 drag-and-drop interception if the page starts a drag (TSD-06 section 4). |
| `type` | `text` | Inserts text into the focused element (`Input.insertText`). An empty `text` returns `INVALID_ARGUMENT` (D-076). If no editable element has the focus, the output adds a warning line (TSD-06 section 3.4, D-130). |
| `key` | `text` | For example `"Enter"`, `"cmd+a Backspace"`, `"ctrl+shift+Tab"`. Each space-separated combo is pressed `repeat` times. |
| `scroll` | `scroll_direction` | `coordinate` defaults to the viewport center. |
| `scroll_to` | `ref` | `scrollIntoView({block: "center"})`. |
| `wait` | `duration` | Values above 30 are clamped to 30. Runs in the server. Does not need the bridge. |
| `handle_dialog` | `accept` | Answers the open dialog on the tab. `text` fills a `prompt`. Fails with `INVALID_ARGUMENT` if no dialog is open. |

Scale option (D-161, D-163):

- `screenshot` and `zoom` take `scale`, 0.1-1. The default is 1.
- The returned image is the full-size image × `scale`. TSD-06 section 5.1 gives the rounding.
- Coordinates, regions, and boxes stay in screenshot px of the full-size image. To get screenshot px, divide a position in a smaller screenshot by `scale`.
- The `imageId` refers to the full-size image. `upload_image` sends the full-size image.
- With `scale` below 1, the text adds `full=<w>x<h>` and `imageScale=<scale>`. `full` is the size of the full-size image.
- For `screenshot`, a second line gives the division rule. A position in a zoom image is not in screenshot px, so `zoom` has no second line.
- With `scale` at 1, the text does not change.
- `computer` ignores `scale` on the other actions, as it ignores `format` and `quality` (D-079).

Text output examples:

- `imageId=img_9 size=640x400 full=1280x800 imageScale=0.5 scale=1` and a second line `Divide a position in this image by 0.5 to get screenshot px.`
- `imageId=img_10 size=100x50 full=200x100 imageScale=0.5`
- `left_click at (612,431) hit button "Continue" [ref_6]`
- `left_click at (612,431) hit div [ref_9]` and a second line `warning: covered by div [ref_9]`
- `left_click_drag from (10,10) to (200,10) mode: dnd`
- `type: inserted 12 characters`
- `type: inserted 8 characters` and a second line `warning: focus is on iframe "Sign in" [ref_4], not on an editable element`
- `key cmd+a x1, Backspace x1`
- `scroll down 3 at (640,400): scrollX=0 scrollY=300 (CSS px)`
- `scroll_to ref_5: box (10,300,100,20)`
- `Waited 30 s (clamped from 40 s)`

### 3.8 `form_input`

```ts
{ tabId: number, ref: string, value: string | number | boolean | string[] }
```

| Element | `value` | Behavior |
|---|---|---|
| `input` (text-like, number, date, range, color) | string or number | Native value setter, then `input` and `change`, then `blur` |
| `textarea` | string | Same as text input |
| `select` | string or `string[]` (multiple) | Match option `value`, then option label text (exact, then case-insensitive) |
| checkbox | boolean | `click()` if the state differs |
| radio | `true` | `click()` if not checked |
| contenteditable | string | Focus, select all, `insertText` |

Value types are strict (D-064). Any other type fails with `INVALID_ARGUMENT`:

- `textarea` and contenteditable take a string only.
- A single `select` takes a string only. A multiple `select` takes a string or a `string[]`. An empty array clears the selection. If one value has no match, nothing changes.
- A checkbox takes a boolean only.
- `input` types `file`, `hidden`, `button`, `submit`, `reset`, and `image`, and elements that are not form controls, are rejected. The `file` error names `upload_image`.
- A `disabled` or `readonly` element is rejected.

Output: `Set [ref_N] <role> "<name>" = <final value as JSON>`, for example `Set [ref_3] textbox "Email" = "a@b.test"`, `Set [ref_5] checkbox "Remember me" = true`, `Set [ref_8] listbox "Tags" = ["Beta","Gamma"]`. A `select` shows the selected option labels. A password shows `"•••"`, or `""` when empty; the typed password never crosses the bridge. Errors: `INVALID_ARGUMENT` for a wrong value type, no matching option, or a rejected element.

### 3.9 `upload_image`

```ts
{
  tabId: number,
  // exactly one source
  imageId?: string,                 // from a computer screenshot or zoom
  base64?: string, mimeType?: string, filename?: string,
  path?: string,                    // absolute path on the macOS host (CDP DOM.setFileInputFiles)
  // exactly one target
  ref?: string,                     // a file input, or an element to drop on
  coordinate?: [number, number]     // drop target
}
```

- `imageId` and `base64` use the in-page `DataTransfer` method (D-004). This method needs no debugger, so it works when a frame of another extension blocks the debugger (D-094).
- `path` is valid only with `ref` on an `input[type=file]`. Chrome refuses host paths unless "Allow access to file URLs" is on for the extension; the error is `FILE_ACCESS_REQUIRED`. The `path` variant uses CDP, so it can give `DEBUGGER_BLOCKED`. It does not use `mimeType` or `filename`.
- `mimeType` (D-110): with `base64`, it is optional. If it is missing, the server takes the type from the extension of `filename` (`png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`, `bmp`, `avif`, any case). If there is no `filename` or its extension is not in this list, the server detects PNG, JPEG, GIF, or WebP from the first bytes. If both fail, the call fails with `INVALID_ARGUMENT` and asks for `mimeType`. An `imageId` file has the type of the stored image, and the server does not use `mimeType`.
- `filename` names the file for `base64` and for `imageId`. Default filename: `<imageId>.<ext>` or `upload.<ext>`. `<ext>` comes from the type, for example `jpg` for `image/jpeg`. A type that is not in the list above gives `bin`.
- `base64` must be standard base64 without a `data:` URL prefix, else `INVALID_ARGUMENT`.
- With `base64` or `imageId`: an empty `base64`, an empty `mimeType` (with `base64`), or an empty `filename` gives `INVALID_ARGUMENT`.
- Size limit: 25 MiB (26214400 bytes) decoded. A larger file gives `INVALID_ARGUMENT`.
- An `imageId` that the screenshot store does not have gives `INVALID_ARGUMENT: imageId expired: <imageId>` (TSD-03 section 4).

Output:

- File input: `Uploaded <name> (<type>, <n> bytes) to file input <role> "<name>" [ref_N]`.
- Drop target: `Dropped <name> (<type>, <n> bytes) on <role> "<name>" [ref_N]`.
- `path`: `Uploaded <path> to file input <role> "<name>" [ref_N]`.
- If the file does not match the `accept` attribute of the file input, a second line `warning: <text>` follows (TSD-05 section 8).

### 3.10 `navigate`

```ts
{
  tabId: number,
  url: string,                      // URL, or "back" | "forward" | "reload"; min length 1
  waitUntil?: "domcontentloaded" | "load" | "networkidle" = "load",
  timeoutMs?: number = 30000        // 1000-120000
}
```

- A URL without a scheme gets `https://`, except `localhost`, `127.0.0.1`, and `*.localhost`, which get `http://`.
- Allowed schemes: `http`, `https`, `about:blank`, and `file` if the extension has file access. `file` URLs have no host, so they pass the allowlist like `about:blank`. Other schemes (`javascript:`, `data:`, `blob:`, `chrome:`) fail with `INVALID_ARGUMENT`.
- An empty `url` fails schema validation (D-045). `tabs_create_mcp` uses the same URL rules (D-044).
- The keywords `back`, `forward`, and `reload` ignore case and surrounding spaces (D-055).
- `back` or `forward` with no history entry fails with `INVALID_ARGUMENT`.
- If Chrome replaces the tab (prerender), the output gives the new `tabId`.
- The allowlist applies to the target URL. If the allowlist does not match the target host, the call waits for an approval (section 1). After the approval, the call loads the target URL.
- The network rules stop a redirect to a blocked host (D-032). The call then waits for an approval of that host (D-155). After the approval, the call loads the redirect target. After Deny, it fails with `DOMAIN_NOT_ALLOWED`.
- On timeout, the tool returns success with `waited: timeout` and the current URL. Pages that never go idle should not fail the call.
- Output: `Navigated to <final url> "<title>" (load, 840 ms)`.
- A network error (for example `net::ERR_CONNECTION_REFUSED`) is not a tool error. The output is `Navigation to <url> failed: <error> (error, <n> ms)` (D-049).
- `back` and `forward` fall back to the page's `history.back()` and `history.forward()` when Chrome refuses the call (D-048).

### 3.11 `resize_window`

```ts
{ tabId: number, width: number /* 200-10000 */, height: number /* 200-10000 */ }
```

- Acts only on the agent window (D-024). An MCP tab in another window (a popup, D-030) fails with `INVALID_ARGUMENT`.
- Sets the window `state` to `normal` first if it is maximized, minimized, or fullscreen.
- Output: `Window 77 resized to 1280x800 (viewport 1280x713)`.

### 3.12 `read_console_messages`

```ts
{
  tabId: number,
  pattern?: string,                 // JavaScript regular expression, matched against text
  onlyErrors?: boolean = false,     // error level and uncaught exceptions only
  limit?: number = 100,             // 1-1000, newest last
  clear?: boolean = false           // clear the buffer after reading
}
```

Output: a header line, then `[12:03:44.120] error Uncaught TypeError: x is undefined (app.js:41:7)`, one line per entry. A `page: <url>` line comes before the first entry and at each change of page (D-102). Times are in UTC (D-101). The first call on a tab notes when capture started (TSD-07 section 2.4).

### 3.13 `read_network_requests`

```ts
{
  tabId: number,
  urlPattern?: string,              // JavaScript regular expression
  limit?: number = 100,             // 1-1000
  clear?: boolean = false,
  includeBodies?: boolean = false,
  maxBodyBytes?: number = 10000     // per body, 0-1000000
}
```

Output: a header line, then one line per request, `GET 200 Fetch 142ms 3.1kB https://api.acme.test/me`. With `includeBodies`, request and response bodies follow each line, indented. A `page: <url>` line comes before the first request and at each change of page (D-102). The first call on a tab notes when capture started. `maxBodyBytes: 0` shows only the size of each body (D-098). TSD-07 section 3.3 gives the format.

### 3.14 `gif_creator`

```ts
{
  action: "start_recording" | "stop_recording" | "export",
  tabId?: number,                   // required for start_recording
  filename?: string,                // export; default "recording-<timestamp>.gif"; D-111 rules
  width?: number = 800              // export; 200-1600, keeps aspect ratio
}
```

- `start_recording` clears old frames, captures one frame, and records a frame after each later `computer` action on that tab. Output: `Recording tabId 5: frames=1`.
- `stop_recording` keeps the frames for export. Output: `Stopped recording tabId 5: frames=4 dropped=0`, or `No recording runs: frames=4 dropped=0`.
- `export` writes `<data dir>/recordings/<filename>` and returns the container path, frame count, size in px, and byte size. Example: `Exported /workspaces/chrome-mcp/.local-chrome-mcp/recordings/run.gif: frames=4 size=800x500 bytes=48211 dropped=0`.
- `filename` has 1-100 characters from `A-Z`, `a-z`, `0-9`, `.`, `_`, and `-`. It does not start with `.`, and it ends in `.gif` (any case). Else `INVALID_ARGUMENT` (D-111).
- `export` replaces a file with the same name. The output then has a second line: `replaced an existing file` (D-112).
- `export` during a recording writes the frames so far. The recording continues (D-113).
- The export width is the smaller of `width` and the frame width. Frames are not scaled up (D-114).
- `export` with no frames fails with `INVALID_ARGUMENT`.

Section numbers 3.15, 3.16, and 3.17 are not used (D-142).

### 3.18 `update_plan`

```ts
{
  title?: string,                   // 1-200 characters
  steps: { description: string, status?: "pending" | "in_progress" | "done" | "skipped" = "pending" }[],  // 1-50 steps; description 1-500 characters
  domains?: string[]                // 0-20 patterns, each 1-253 characters; same syntax as the allowlist
}
```

- A value outside a limit fails schema validation (D-118).
- Replaces the current plan. The popup shows it.
- `update_plan` grants nothing. Only the user can add a domain to the allowlist, in the popup (D-032).
- The tool does not take over (TSD-03 section 3.2). It sends `plan.set` only if this server owns the port and the extension has completed `hello`.
- If `plan.set` fails, the tool fails with the bridge error (TSD-03 section 3.3).

The extension puts each domain in one class (D-127):

| Class | Condition |
|---|---|
| rejected | The pattern fails validation (TSD-04 section 6.2, D-032). The popup has no Approve button for it. |
| allowed | The mode is `all`, or one allowlist pattern matches every URL that the domain pattern matches. |
| blocked | Other domains. A `navigate` call to them waits for an approval (section 1). The user can also approve them in the popup first. |

Output: line 1 is `Plan: <title> (<n> steps)`, or `Plan (<n> steps)` without a title. Then one line for each step:

| `status` | Line |
|---|---|
| `pending` | `- [ ] <description>` |
| `in_progress` | `- [~] <description> (in progress)` |
| `done` | `- [x] <description>` |
| `skipped` | `- [-] <description> (skipped)` |

The server changes each run of white space in the title, the descriptions, and the domains to one space, so each item stays on one line. The domain lines follow:

| Case | Domain lines |
|---|---|
| `plan.set` sent, no domains | `Domains: none.` |
| `plan.set` sent, domains | `Domains: allowed: a, b. blocked: c.` An empty class shows `none`. If one or more domains are blocked, the line ends with ` Ask the user to approve blocked domains in the extension popup.` |
| `plan.set` sent, rejected domains | The `Domains:` line has ` rejected: d.` after the blocked list. Then one line for each rejected domain: `Rejected <domain>: <reason>`, with the validation reason. |
| Not sent (no takeover, extension not connected, or token not valid) | `The extension is not connected to this server, so the popup does not show this plan and the domain check did not run.` Then `Domains (not checked): a, b. Call a browser tool such as tabs_context_mcp, then call update_plan again to check them.`, or `Domains: none.` |

Example:

```
Plan: Check out (2 steps)
- [x] Open the cart
- [~] Pay (in progress)
Domains: allowed: localhost. blocked: shop.example. rejected: com. Ask the user to approve blocked domains in the extension popup.
Rejected com: "com" has one label. Use a full domain name.
```

### 3.19 `tabs_close_mcp`

Close a tab in the MCP group (D-159).

```ts
{ tabId: number }
```

- The tab must be an MCP tab (section 1). Errors: `TAB_NOT_FOUND`, `TAB_NOT_IN_GROUP`.
- The tool does not use the debugger. It has no restricted-URL check and no allowlist check, so it can close a tab that shows the approval prompt.
- The call does not wait in the tab queue, and it works while a dialog is open (TSD-04 section 6).
- A call that waits for an approval on the tab fails with `TAB_NOT_FOUND`, as when the user closes the tab (TSD-04 section 6.4).
- The agent can close the last tab of the MCP group. Then no MCP group exists. The next `tabs_context_mcp` with `createIfEmpty: true` makes a new group (section 3.1).
- Output: `Closed tabId 1104: <url>`. `<url>` is the URL of the tab before it closed.

### 3.20 `browser_batch`

Run 1-20 tool calls in sequence in one call (D-160).

```ts
{
  actions: { name: string, input: Record<string, unknown> }[]  // 1-20 items
}
```

- `name` is the name of a tool in section 2. `input` is the input of that tool.
- The server runs the items in sequence. Each item is one call of its tool through `dispatch` (TSD-03 section 3.3), so the bridge protocol does not change.
- Each item gets the same validation, bridge checks, approval prompt, and timeout as a single call. The server parses `input` with the schema of the tool and applies its defaults. Then `dispatch` runs the cross-field checks.
- The batch itself does no bridge check (`needsBridge: never`). For example, a batch of `computer` `wait` items works with no extension.
- These items fail with `INVALID_ARGUMENT`:
  - An unknown `name`: `item <n>: unknown tool "<name>"`.
  - The name `browser_batch`: `item <n>: browser_batch cannot be an item`.
  - An `input` that fails the schema of the tool: `item <n>: invalid input for <name>: <path>: <message>`. A comma and a space separate two or more issues, as in the SDK input validation error.
- The server checks an item when the item starts, so the items before an invalid item run.
- The batch stops after the first item that returns an error or a `Dialog open:` result. The items after it do not run. A file chooser result does not stop the batch.
- A cancel of the batch call cancels the item that runs. The server starts no more items.
- Coordinates in the items refer to the last screenshot before the batch. A `screenshot` item gives an image that the agent sees only after the batch.

Output: the content items of each item that ran, in sequence. A line `[<n>] <name>` comes before the content of item `<n>`. The content items of an item keep their sequence, so each image stays in its position. If the batch stops before the last item, a last line gives the stop: `Batch stopped after item <n> of <total>: items <n+1>-<total> did not run.`, or `item <total> did not run.` for one item.

The server joins adjacent text items into one text item, with a newline between them (D-164). Only an image starts a new content item. Reason: Claude Code joins adjacent text items with no separator, so a label and a result show on one line.

The batch result does not set `isError`, also when an item returns an error. The error text of the item and the stop line show the error. A `Dialog open:` result is not an error (D-074).

Reason: Claude Code can keep only the text items of an error result. Then the images of the items before the stop are lost. This behavior is not verified. It comes from a read of the Claude Code 2.1.337 program.

The output has no cap of its own. Each item keeps the cap of its tool.

Example: a click, a text, a key, and a screenshot:

```
[1] computer
left_click at (180,412) hit textbox "First" [ref_8]
[2] computer
type: inserted 3 characters
[3] computer
key Enter x1
[4] computer
<image>
imageId=img_4 size=1280x800 scale=1
```

Example: the second item fails:

```
[1] computer
left_click at (180,412) hit textbox "First" [ref_8]
[2] computer
INVALID_ARGUMENT: computer action key needs a text that is not empty
Hint: Fix the arguments as the message says.
Batch stopped after item 2 of 3: item 3 did not run.
```
