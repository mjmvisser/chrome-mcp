# TSD-02: MCP tool catalog

Parent: [SDD](../SDD.md) · Source of truth for schemas: `packages/shared/src/tools.ts`. Keep this file and that module the same.

## 1. Conventions

- **Names:** tool names and parameter names follow the original spec (`snake_case` where the spec used it, `tabId` where the spec used it).
- **Schemas:** each tool input schema is one `z.object` (MCP requires type `object`). Rules that involve more than one field, such as the required fields per `computer` action, are checked in the handler and fail with `INVALID_ARGUMENT` (D-022).
- **Integers:** ids, counts, sizes, character caps, and times in milliseconds are integers: `tabId`, `depth`, `max_chars`, `limit`, `timeoutMs`, `width`, `height`, `repeat`, `scroll_amount`, `quality`, `maxBodyBytes` (D-039). `duration` (seconds) can have a fraction.
- **Refs:** every `ref` and `ref_id` parameter matches `^ref_[1-9][0-9]*$` (D-056). A malformed ref fails schema validation. A well-formed ref that the page does not know fails with `REF_NOT_FOUND`.
- **Tuples:** `[number, number]` and the region `[x0, y0, x1, y1]` are arrays of exactly 2 or 4 numbers. In JSON Schema they have `minItems` and `maxItems` (D-039).
- **Coordinates:** all `[x, y]` values, regions, and bounding boxes that the agent sees or sends are in **screenshot pixels**: the pixels of a screenshot of the current viewport. Scale `s` (CSS px per screenshot px) is the smallest value ≥ 1 that fits the image tier limits (D-025, TSD-06 section 1). The screenshot text and the `read_page` header show `s`.
- **Tab scope:** every `tabId` must be an MCP tab (D-006, D-030), unless "Allow any tab" is on.
- **Dialogs:** any tool that acts on a tab can return `Dialog open: <type> "<message>"` instead of its normal output, if a JavaScript dialog opened during the call. Answer it with `computer` `handle_dialog` (D-026).
- **Errors:** `isError: true` with text `<CODE>: <message>\nHint: <hint>` (SDD section 7).
- **Text caps:** each tool has a `max_chars` or `limit`, at most 80000 characters. Truncated output ends with one marker format: `[truncated: <n> more <unit>; <how to see more>]`, where `<unit>` is `characters`, `elements`, `entries`, or `bytes`. Only the bodies of `read_network_requests` use `bytes`. The one exception is the cut of an error line in the output of `shortcuts_execute` (D-128, section 3.16), which has no marker.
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
| 15a | `shortcuts_list` | extension storage |
| 15b | `shortcuts_execute` | server runner |
| 15c | `shortcuts_save` | extension storage |
| 16 | `update_plan` | server + extension popup |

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
- `url` is subject to the allowlist and the restricted-URL check.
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
  quality?: number = 80                // jpeg only, 1-100
}
```

Required fields per action:

| Action | Required | Notes |
|---|---|---|
| `screenshot` | none | Returns an image plus `imageId=img_7 size=1280x800 scale=1`. Works while a dialog is open. |
| `zoom` | `region` | Captures the region at device resolution (2x on Retina), scaled down if needed to fit the image tier limits. Returns an image plus `imageId=img_8 size=200x100`. The region must have `x0 < x1` and `y0 < y1` and be inside the viewport, else `INVALID_ARGUMENT` (D-080). |
| `left_click`, `right_click`, `double_click`, `triple_click`, `hover` | `coordinate` or `ref`, not both (D-077) | `ref`: scroll into view, use the box center. Output names the element hit at that point. |
| `left_click_drag` | `start_coordinate`, `coordinate` | Uses HTML5 drag-and-drop interception if the page starts a drag (TSD-06 section 4). |
| `type` | `text` | Inserts text into the focused element (`Input.insertText`). An empty `text` returns `INVALID_ARGUMENT` (D-076). If no editable element has the focus, the output adds a warning line (TSD-06 section 3.4, D-130). |
| `key` | `text` | For example `"Enter"`, `"cmd+a Backspace"`, `"ctrl+shift+Tab"`. Each space-separated combo is pressed `repeat` times. |
| `scroll` | `scroll_direction` | `coordinate` defaults to the viewport center. |
| `scroll_to` | `ref` | `scrollIntoView({block: "center"})`. |
| `wait` | `duration` | Values above 30 are clamped to 30. Runs in the server. Does not need the bridge. |
| `handle_dialog` | `accept` | Answers the open dialog on the tab. `text` fills a `prompt`. Fails with `INVALID_ARGUMENT` if no dialog is open. |

Text output examples:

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
- The allowlist applies to the target URL. Redirects to a blocked host are stopped by the network rules (D-032) and return `DOMAIN_NOT_ALLOWED`.
- On timeout, the tool returns success with `waited: timeout` and the current URL. Pages that never go idle should not fail the call.
- Output: `Navigated to <final url> "<title>" (load, 840 ms)`.
- A network error (for example `net::ERR_CONNECTION_REFUSED`) is not a tool error. The output is `Navigation to <url> failed: <error> (error, <n> ms)` (D-049).
- `back` and `forward` fall back to the page's `history.back()` and `history.forward()` when Chrome refuses the call (D-048).

### 3.11 `resize_window`

```ts
{ tabId: number, width: number /* 200-10000 */, height: number /* 200-10000 */ }
```

- Acts only on the agent window (D-024), or on the tab's own window when "Allow any tab" is on. An MCP tab in another window (a popup, D-030) fails with `INVALID_ARGUMENT`.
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

### 3.15 `shortcuts_list`

```ts
{}
```

Output: a first line `<n> shortcuts` (`1 shortcut` for one). Then one line for each shortcut, in storage order:

```
- id: login | name: "Log in" | description: Sign in to the app | params: email (required; Account email), remember (default true)
- id: noop | name: "Nothing" | params: none
```

- The `description` field is not in the line if the shortcut has no description, or if the description has only whitespace. Line breaks in a description become one space.
- The `name` field is a JSON string. Line breaks in a parameter name and in a parameter description become one space, so each shortcut has exactly one line.
- A parameter shows `required`, `default <JSON value>`, and its description, in this order, in parentheses with `; ` between them. A parameter with none of these shows only its name. A parameter description of only whitespace is not shown.
- An empty list prints `No shortcuts saved. Call shortcuts_save to create one.`
- The tool has no `limit` parameter. The text before the truncation marker is at most 80000 characters. If more shortcuts exist, the server cuts after the last whole line that fits. It then adds the marker `[truncated: <n> more entries; delete unused shortcuts with shortcuts_save deleteId]`, where `<n>` is the number of shortcuts not shown (D-122).

### 3.16 `shortcuts_execute`

```ts
{ id: string, params?: Record<string, string | number | boolean>, tabId?: number }
```

- `tabId` is available to steps as `{{tabId}}`.
- Before step 1, the server checks the parameters (D-117). Each of these conditions fails with `INVALID_ARGUMENT` that names the parameter:
  - A required parameter is missing.
  - `params` has a name that is not declared. `tabId` in `params` is also not declared.
  - A step uses a placeholder that has no value. A parameter has no value if it is optional, has no `default`, and is not in `params`. `{{tabId}}` has no value if the call has no `tabId`.
- A parameter that is not in `params` takes its `default`.
- Steps run in order. The first failed step stops the run.
- A step cannot use a result of an earlier step (for example the `tabId` from `tabs_create_mcp`). Pass values in as parameters instead.
- An `id` that no stored shortcut has fails with `INVALID_ARGUMENT` and the message `no shortcut with id <id>`. The hint tells the agent to call `shortcuts_list` (D-120).
- An empty `id` fails in the server with `INVALID_ARGUMENT` and the message `id is empty`, before the bridge check. `dispatch` does this check with the cross-field rules, so the hint is the default hint of `INVALID_ARGUMENT`. (D-120).
- The server checks the stored shortcut again with the `shortcuts_save` rules before step 1, because the options page also writes the storage. A failure gives `INVALID_ARGUMENT: stored shortcut <id> is not valid: <errors>`, with the hint to save a corrected shortcut with `shortcuts_save`.
- A step that calls `shortcuts_execute`, `shortcuts_save`, or `update_plan` fails that check, so no step runs.
- A substituted value that does not match the tool schema fails that step with `INVALID_ARGUMENT`, for example a string parameter in a number field.
- Output: one line for each step that ran. Steps that did not run have no line (D-125).

  | Step result | Line |
  |---|---|
  | Success | `<n> <tool> ok` |
  | File chooser (D-123) | `<n> <tool> ok: <note>`. The next step runs. |
  | Error | `<n> <tool> error <CODE> <message>`, then a line `Hint: <hint>`. Line breaks in the message become one space. The run stops. The text must start with `<CODE>: ` and `<CODE>` must be in `ERROR_CODES`. |
  | Error without a known code (D-128) | The text has no known code if the text does not start with a code in `ERROR_CODES`, or if it has no `Hint: ` line. Every error of the server has a `Hint: ` line, and an exception of the page does not, also if its `name` is a code. The line is `<n> <tool> error <first non-empty line of the text>`, cut to 200 code points with no marker, or `<n> <tool> error (no message)` if no line has text. Then the line `Hint: The page code threw an exception. Run the step alone with javascript_tool to see the full stack.`. The run stops. Today only the exception of `javascript_tool` gives this result. |
  | Dialog (D-123) | `<n> <tool> dialog <type> "<message>"`, then a line ``Hint: Use `computer` `handle_dialog`.``. The message is a JSON string. The run stops. |

  ```
  1 navigate ok
  2 computer error REF_NOT_FOUND ref_4 is not on the page.
  Hint: Call `read_page` or `find` again.
  ```

- The result sets `isError` when a step failed. A dialog does not set `isError` (D-074).
- If the last step returns an image, the output adds the content of that step after the step lines: the image and its metadata text. The image of an earlier step is not included.
- If the MCP request is cancelled, the server runs no more steps. The output adds the line `cancelled before step <n>`, and the result sets `isError`.

### 3.17 `shortcuts_save`

```ts
{ shortcut?: Shortcut, deleteId?: string }   // exactly one; checked in the handler
```

The `Shortcut` schema:

```ts
{
  id: string,                       // [a-z0-9-]{1,64}
  name: string,                     // 1-100 characters
  description?: string,             // at most 1000 characters
  params?: { name: string,          // 1-64 characters
             description?: string,  // at most 500 characters
             required?: boolean,
             default?: string | number | boolean }[],  // string: at most 500 characters; at most 20 params
  steps: { tool: ToolName, args: Record<string, unknown> }[]  // 1-50 steps
}
```

- A value outside a limit fails `ShortcutSchema` with `INVALID_ARGUMENT` (D-133, D-138). With the limits, one line of `shortcuts_list` has at most about 23000 characters of plain text. The line writes `name` and each `default` as JSON, so control characters become 6-character escapes, and the worst case is about 73500 characters (an estimate). Each line fits in the 80000-character cap.
- String values in `args` can contain `{{param}}` placeholders. A value that is only a placeholder keeps the parameter type.
- Steps cannot call `shortcuts_execute`, `shortcuts_save`, or `update_plan`.
- `shortcuts_save` validates each step's `args` against that tool's schema and the cross-field rules, with placeholders replaced by type-correct sample values. An error names the step (1-based) and the problem.
- The sample search (D-124):
  - A placeholder that is a whole string gets a sample value. `{{tabId}}` is always the number 1. A placeholder inside a longer string is replaced by `1`.
  - For each placeholder, the search finds the scalars that the schema accepts at its path: `"sample"`, `"ref_1"`, `1`, `true`, and the enum values, minimum, and maximum that the schema issues show. A field that is not an enum takes the first value that the schema accepts. An enum field keeps each value that the schema accepts.
  - The search accepts a set of samples only if the tool schema and the cross-field rules both pass. It tries the sets in order, and the first set has the first value of each placeholder.
  - If no set passes, the error has the problems of the first set.
  - The search has a fixed bound: 1 first parse, at most 32 parses to find the values, and at most 64 sets. The number of placeholders does not change the number of parses.
- `required` is `false` when it is missing. A parameter with `required: true` and a `default` fails with `INVALID_ARGUMENT` (D-117).
- Each placeholder must be the name of a declared parameter or `tabId`. Other names fail with `INVALID_ARGUMENT` (D-117).
- `tabId` is a reserved name. A declared parameter with the name `tabId` fails with `INVALID_ARGUMENT` (D-117).
- A parameter name that is declared two or more times fails with `INVALID_ARGUMENT` and the message `parameter <name> is declared twice` (D-119).
- A save that fails validation returns `INVALID_ARGUMENT`. The message has all errors, separated by `; `. The server sends nothing to the extension.
- A save with the id of a stored shortcut replaces that shortcut and keeps its place in the list (D-121).
- An empty `deleteId` fails with `INVALID_ARGUMENT` and the message `deleteId is empty`. The check is a cross-field rule that `dispatch` runs before the bridge check, so the hint is the default hint of `INVALID_ARGUMENT`. The server sends nothing to the extension.
- `deleteId` with an id that no stored shortcut has fails with `INVALID_ARGUMENT` and the message `no shortcut with id <id>`. The hint tells the agent to call `shortcuts_list` (D-120).
- Output: `Saved shortcut <id>` for a new id, `Replaced existing shortcut <id>` for a stored id, `Deleted shortcut <id>` for `deleteId`.
- The extension stores the shortcuts in `chrome.storage.local` under the key `shortcuts`. It checks each `shortcut` with `ShortcutSchema` before it stores it. It skips a stored entry that fails `ShortcutSchema` when it lists or reads shortcuts, and it keeps that entry in storage. The options page sends its writes to the service worker, which stores them in the same key (TSD-04 section 12).
- The extension runs `shortcuts.save` calls and the options page writes one at a time, so two saves that arrive together both stay.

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
| blocked | Other domains. `navigate` to them fails with `DOMAIN_NOT_ALLOWED` until the user approves them. |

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
