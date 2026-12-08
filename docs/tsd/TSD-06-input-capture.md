# TSD-06: Input, capture, and JavaScript

Parent: [SDD](../SDD.md) · Files: `packages/extension/src/{input,capture,js,upload}.ts`, `packages/shared/src/{keys,imageScale}.ts` · Tools: `computer`, `javascript_tool`, `upload_image` (path variant) · Decisions: D-007, D-012, D-024, D-025, D-026, D-161, D-163

## 1. Coordinate spaces and scale

| Space | Unit | Used by |
|---|---|---|
| CSS px | Layout viewport pixels (`innerWidth` × `innerHeight`) | CDP `Input.*`, content script geometry |
| Screenshot px | Pixels of the image returned to the agent | All agent-facing coordinates (TSD-02 section 1) |
| Device px | `captureVisibleTab` output | Internal only |

### 1.1 Scale function (`shared/imageScale.ts`, D-025)

```ts
const TIERS = {
  standard: { maxEdge: 1568, maxTokens: 1568 },
  high:     { maxEdge: 2576, maxTokens: 4784 },
};
const imageTokens = (w: number, h: number) => Math.ceil(w / 28) * Math.ceil(h / 28);

function scaleFor(cssW: number, cssH: number, tier: Tier): number {
  // smallest s >= 1 with round(cssW/s), round(cssH/s) inside both limits
  let s = Math.max(1, Math.max(cssW, cssH) / tier.maxEdge);
  // binary search on s in [s, s * 4] until imageTokens(...) <= maxTokens; precision 0.001
}
```

- The server sends the tier (`LOCAL_CHROME_MCP_IMAGE_TIER`) in the `hello` result. The extension stores it in `chrome.storage.session` and uses it for screenshots, coordinate conversion, and the boxes in `find` and `read_page`, also before the first screenshot.
- `s` is a pure function of the viewport and the tier, so no per-tab state is stored. If the viewport changes between a screenshot and a click, the click uses the new scale, which matches what a new screenshot would show.
- Agent to CSS: `(x × s, y × s)`. CSS to agent (boxes in `find`, `read_page` header): divide by `s` and round.
- Effective device ratio `r = bitmap.width / innerWidth`. This includes page zoom and the Retina factor.
- B-055 checked the limit values against the Claude vision documentation (<https://platform.claude.com/docs/en/build-with-claude/vision>). The page gives the same tiers: standard 1568 px and 1568 visual tokens, high resolution 2576 px and 4784 visual tokens, with tokens = ⌈width / 28⌉ × ⌈height / 28⌉.

Examples (standard tier, values checked by test IN-5):

| Viewport (CSS px) | Tokens at s = 1 | Result |
|---|---|---|
| 1280 × 800 | 46 × 29 = 1334 | s = 1 |
| 1512 × 900 | 54 × 33 = 1782 | s = 1.071 |
| 1920 × 1080 | 69 × 39 = 2691 | s = 1.319 |

## 2. Mouse

CDP `Input.dispatchMouseEvent` with `x`, `y` in CSS px. Modifier bitmask: Alt 1, Ctrl 2, Meta 4, Shift 8 (`cmd` is Meta).

| Action | Event sequence |
|---|---|
| `hover` | `mouseMoved` |
| `left_click` | `mouseMoved`; `mousePressed` (left, clickCount 1); `mouseReleased` (left, clickCount 1) |
| `right_click` | Same with `button: "right"` |
| `double_click` | Press/release with clickCount 1, then press/release with clickCount 2 |
| `triple_click` | Press/release with clickCount 1, 2, 3 |

- `buttons` is set on `mousePressed` (left 1, right 2) and is 0 on release.
- Target by `ref`: `geom.resolveRef` scrolls the element into view if needed, then returns its center. If the element has no visible box, or its center is outside the viewport after the scroll, return `ELEMENT_NOT_VISIBLE`.
- After each action, `geom.hitTest` at the same point names the element. For a `ref` target: if the hit element is not the target or a descendant of it in the composed tree, the output adds `warning: covered by <description> [<ref>]`. The hit test does not inject the content script. After a click that navigated, the new document has no content script, so the hit test fails, and the output omits the hit element. An injection would compare the `ref` of the old page with an element of the new page and give a false warning. A page restored from the back-forward cache (bfcache) keeps its own content script, so it answers the hit test. `geom.resolveRef` and `geom.hitTest` return the `documentId` of their content script instance. If the two `documentId` values differ, another document answered. The output then omits the hit element and gives no warning.
- Target by `coordinate`: convert to CSS px. If outside the viewport, return `INVALID_ARGUMENT`.
- `ref` and `coordinate` together return `INVALID_ARGUMENT` (D-077).
- If a dialog or file chooser opens during the sequence, the call resolves with that event (TSD-04 section 8).

## 3. Keyboard

### 3.1 Parser (`shared/keys.ts`)

- `text` is split on spaces into combos. Each combo is split on `+`. The last part is the key; the others are modifiers.
- A literal plus key is `plus` (for example `ctrl+plus`). A literal space key is `Space`.
- Modifier aliases: `cmd`, `command`, `meta`, `super`, `win` → Meta; `ctrl`, `control` → Control; `alt`, `option`, `opt` → Alt; `shift` → Shift.
- Key aliases: `Return` → Enter, `Esc` → Escape, `Del` → Delete, `Up`/`Down`/`Left`/`Right` → `Arrow*`, `PgUp`/`PgDn` → `PageUp`/`PageDown`.
- Each key maps to `{ key, code, windowsVirtualKeyCode, text?, shiftText? }`. The table covers letters, digits, US punctuation, `F1`-`F12`, navigation keys, editing keys, and `Space`. `shiftText` gives the US shifted character (`1` → `!`, `/` → `?`), and `key` takes that value when Shift is held.
- `text` is set for every key that produces input: printable characters, `Space` (`" "`), and `Enter` and `NumpadEnter` (`"\r"`). Chrome needs `text: "\r"` on Enter to submit a form or insert a newline.
- `plus` maps to `{ key: "+", code: "Equal", windowsVirtualKeyCode: 187, text: "+" }`. It does not add Shift.
- A modifier name as the last part is the key itself, for example `ctrl+shift` presses the Shift key with Control held.
- Modifier names, modifier aliases, named keys, and key aliases match without case (`enter`, `CMD`). Single-character keys match with case: `A` and `!` are unknown keys.
- The parser ignores extra spaces between combos. A modifier that occurs two times counts one time.
- An unknown key returns `INVALID_ARGUMENT` with the closest known name. The closest name of a shifted character is `shift+<key>`, for example `!` gives `shift+1`. An unknown modifier and an empty part (`ctrl+`) also return `INVALID_ARGUMENT`.
- Exports: `parseKeys(text)` returns `{ ok: true, combos }` or `{ ok: false, message }`. Each `KeyCombo` has `modifiers` in text order, `mask` (Alt 1, Control 2, Meta 4, Shift 8), `def`, and the `key` and `text` values with Shift applied. `MODIFIER_KEYS` gives the key definitions of the modifier keys. `macCommandsFor(combo)` returns the section 3.3 `commands`, or `undefined`.

### 3.2 Dispatch

1. For each modifier in order: `rawKeyDown` with the modifier bitmask so far. The bitmask includes the bit of this modifier.
2. Main key: `keyDown` with `text` (or `shiftText`) if the key table gives a text and neither Ctrl nor Meta is held; else `rawKeyDown` without text. Then `keyUp`. If the main key is a modifier key, its `rawKeyDown` also includes its own bit.
3. Release modifiers in reverse order with `keyUp`. The bitmask of each `keyUp` does not include the bit of the released modifier.

Puppeteer sets the bits in the same way. Example for `shift+a`: `rawKeyDown Shift` (8), `keyDown A` (8, text `A`), `keyUp A` (8), `keyUp Shift` (0).

`repeat` presses each combo that number of times, in the order of the text. For `cmd+a Backspace` with `repeat: 2`: `cmd+a`, `cmd+a`, `Backspace`, `Backspace`.

### 3.3 macOS editing commands

On macOS, editing shortcuts come from the native menu, not from the renderer's keydown handling. Chrome needs the CDP `commands` field on the main key's `keyDown`. The table applies when `chrome.runtime.getPlatformInfo().os === "mac"`. The command names are not verified yet. IN-2 and the M5 manual check confirm them.

| Combo | `commands` |
|---|---|
| `cmd+a` | `selectAll` |
| `cmd+c` / `cmd+x` / `cmd+v` | `copy` / `cut` / `paste` |
| `cmd+z` / `cmd+shift+z` | `undo` / `redo` |
| `cmd+ArrowLeft` / `cmd+ArrowRight` | `moveToBeginningOfLine` / `moveToEndOfLine` |
| `cmd+ArrowUp` / `cmd+ArrowDown` | `moveToBeginningOfDocument` / `moveToEndOfDocument` |
| `alt+ArrowLeft` / `alt+ArrowRight` | `moveWordLeft` / `moveWordRight` |
| `alt+Backspace` / `cmd+Backspace` | `deleteWordBackward` / `deleteToBeginningOfLine` |
| Any arrow command above with `shift` added | The same name with `AndModifySelection` added |

Browser-level shortcuts (`cmd+t`, `cmd+w`, `cmd+l`, `cmd+q`) do not reach the browser UI through CDP. The tool description says so.

### 3.4 `type`

- `Input.insertText` for each line. Between lines, press `Enter` through 3.2.
- `insertText` fires `beforeinput` and `input`, but not per-character `keydown`. Per-key typing is backlog B-905.
- `Input.insertText` inserts the text into the focused element of the focused frame. If an iframe has the focus, the text goes into that frame, and the field of the top document gets no text. Verified in Chromium by IN-22 with a cross-origin iframe. A `chrome-extension://` frame of another extension (for example the 1Password inline menu, D-094) is not verified: the test browser cannot load that extension.
- Focus check (D-130): before the first `Input.insertText`, the service worker sends the content script op `focus.describe` (TSD-05 section 2) with `sendToContent`. The op follows open shadow roots from `document.activeElement`.
- These focused elements are editable:
  - A `textarea` that is not disabled or read-only.
  - An `input` of type `text`, `search`, `email`, `url`, `tel`, `password`, or `number` that is not disabled or read-only.
  - An element whose nearest valid `contenteditable` value (on the element or an ancestor) is `""`, `true`, or `plaintext-only` (TSD-05 section 4.2). The comparison ignores case. The value `false` makes the element not editable. Any other value is invalid and inherits from the parent element, as in HTML.
  - Any element when `document.designMode` is `on`.
- If the focused element is not editable (an iframe, the body, a button, or another element), `type` still inserts the text and returns success. The result adds `warning: focus is on <description> [<ref>], not on an editable element`. `<description>` and `<ref>` have the format of the `covered by` warning in section 2.
- If the content script cannot answer, `type` inserts the text without the check and without a warning.

## 4. Scroll and drag

### 4.1 `scroll`

- `Input.dispatchMouseEvent { type: "mouseWheel", x, y, deltaX, deltaY }`. One tick is 100 px. `down` gives positive `deltaY`. `right` gives positive `deltaX`.
- The default point is the viewport center. The wheel scrolls the scrollable element under the point, so the agent can scroll inner panels.
- After 150 ms, report `scrollX`/`scrollY` from `geom.viewport`. These values are page offsets in CSS px. The output says so.
- A `coordinate` outside the viewport returns `INVALID_ARGUMENT`.

### 4.2 `scroll_to`

`geom.scrollToRef`: `el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })`.

### 4.3 `left_click_drag`

1. Convert both points to CSS px. A point outside the viewport returns `INVALID_ARGUMENT`. `Input.setInterceptDrags { enabled: true }`. Listen for `Input.dragIntercepted`.
2. `mouseMoved` to the start. `mousePressed` (left).
3. `mouseMoved` in 10 steps to the end, 16 ms apart.
4. If `dragIntercepted` arrived: `Input.dispatchDragEvent` with `dragEnter`, `dragOver`, and `drop` at the end point with the intercepted `data`. Then `mouseReleased`. Result `mode: "dnd"`.
5. Else `mouseReleased` at the end. Result `mode: "mouse"`.
6. Always `Input.setInterceptDrags { enabled: false }`, also when a step fails.

`modifiers` sets the bitmask on all mouse and drag events. IN-8 checks both modes in Chromium.

## 5. Screenshots

### 5.1 `capture.screenshot`

1. Run the permission gate (TSD-04 section 6). Screenshots are allowed while a dialog is open.
2. If the tab is not active in its window, `chrome.tabs.update(tabId, { active: true })`, then wait 100 ms for paint. The window is not focused or raised (D-024). For an MCP tab this window is the agent window or a popup (D-030).
3. If the window is minimized, return `WINDOW_MINIMIZED`.
4. Wait for the capture throttle (5.3).
5. `chrome.tabs.captureVisibleTab(windowId, { format, quality })` gives a data URL in device px. The call has a time limit of 2000 ms (D-093). If it fails or passes the limit, use the CDP fallback below. The extension drops the late result of a call that passed the limit.
6. Viewport: `chrome.tabs.get(tabId)` gives `width` and `height`, and `chrome.tabs.getZoom(tabId)` gives the page zoom. CSS viewport = tab size ÷ zoom. These calls do not use the renderer, so they work while a dialog blocks the page. IN-20 checks the result against `innerWidth`/`innerHeight`.
7. Decode the data URL with `atob` into a `Blob` (not `fetch`, which the privacy lint rule bans). `createImageBitmap` from it.
8. Target size = viewport ÷ `s` (section 1), rounded.
9. Draw to an `OffscreenCanvas` with `imageSmoothingQuality = "high"`. `convertToBlob({ type, quality: quality / 100 })`.
10. If `imageScale` is below 1, draw the bitmap again at the smaller size, as in step 9. Smaller size: `max(1, round(width × imageScale))` × `max(1, round(height × imageScale))`. `shared/imageScale.ts` `scaledSize` gives it.
11. Return `base64`, `mimeType`, `width`, `height`, `scale: s` of the full-size image. With step 10, also return `scaled`: `base64`, `mimeType`, `width`, `height` of the smaller image.

The bridge method also accepts `maxEdge` instead of `tier`. The GIF recorder uses `maxEdge: 1280` for smaller frames. Frames are not used for coordinates.

**Scale option (D-161).** The server sends `imageScale` only when the `computer` option `scale` is below 1. The server keeps the full-size image in the screenshot store under the `imageId` (TSD-03 section 4). The agent gets the `scaled` image. The extension draws both images from the device px bitmap, so the server does not encode an image again. Screenshot px and `s` do not change.

**CDP fallback (D-093).** macOS paints no frames for an agent window that it does not show:

- On another Space, `captureVisibleTab` fails at once with `image readback failed`.
- On a covered window, the first captures after the debugging infobar appears get no answer.

The fallback asks the renderer for a new frame:

1. Attach the debugger with `attachIfPossible` (TSD-04 section 7). A `declined` tab stays declined (D-095). Without a session, fail with the error of step 5.
2. Send `Page.captureScreenshot { format, quality }`. Send `quality` for `jpeg` only. The command has a time limit of 2000 ms. While a dialog blocks the renderer, the command can get no answer.
3. Decode `data` as in step 7. The image is the viewport in device px, the same as the `captureVisibleTab` image, so steps 6-11 do not change.
4. If the command fails, fail with the code of the step 5 error. The message gives both errors.

The capture throttle (5.3) applies to `captureVisibleTab` only. The fallback runs in the capture queue, so the time limits keep a hung capture from holding the queue for more than 4000 ms plus the attach. The 2000 ms limit is an estimate: a normal capture takes less than 200 ms in Chromium. A minimized window still returns `WINDOW_MINIMIZED` (step 3).

**New tab.** In Chromium 1255, `captureVisibleTab` fails with `image readback failed` before the first paint of a new tab. A screenshot of a new tab can then attach the debugger through the fallback, and Chrome shows the debugging infobar.

### 5.2 `capture.zoom`

1. Capture as in 5.1 steps 1-7. The router queues `capture.zoom` in the tab queue, so gate step 6 fails it with `DIALOG_OPEN` while a dialog is open.
2. Validate `region` with the viewport of 5.1 step 6 (D-080): `x0 < x1`, `y0 < y1`, and inside the viewport in screenshot px (`round(viewport ÷ s)`). Else return `INVALID_ARGUMENT`. `shared/imageScale.ts` `zoomRegionError` does the check.
3. Crop rectangle in device px = region × `s` × `r`.
4. Output size = crop size, scaled down (never up) until it fits the tier limits (`scaleFor` on the crop size).
5. If `imageScale` is below 1, draw the crop again at the smaller size of 5.1 step 10. The full size is the output size of step 4.
6. Return the full-size image. With step 5, also return `scaled`, as in 5.1 step 11.

### 5.3 Capture throttle

Chrome limits `captureVisibleTab` to `MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND` (2). One global FIFO queue keeps 550 ms between calls. Steps 2-5 of 5.1 run in the queue, so a later capture cannot activate another tab before this capture. The open WebSocket keeps the worker alive while requests wait. Timers alone do not.

## 6. `javascript_tool` (D-012)

1. `Runtime.evaluate` with `{ expression: code, awaitPromise: true, returnByValue: false, userGesture: true, replMode: true, timeout: remainingMs }`. `remainingMs` is `timeoutMs` minus the time since the call arrived at the extension (D-096). If `remainingMs` is 0 or less, the call returns `TIMEOUT` and does not evaluate the code. The message says that the code did not run, and the extension sends its own hint (TSD-01 `data.hint`): the tab is not blocked, so call `javascript_tool` again.
2. If `exceptionDetails`: return `isError` with `exception.description` (it includes the stack), or else `exceptionDetails.text`.
3. Map the `RemoteObject`:

| Result | Output |
|---|---|
| `undefined`, primitives | The value as JSON (`type: number`, then `42`). `NaN`, `Infinity`, `-0`, and `BigInt` give `unserializableValue` (`10n`). |
| `type` is `function` or `symbol`. `subtype` is `node`, `error`, `regexp`, `date`, `promise`, `proxy`, `weakmap`, `weakset` | `description` (`document.body` gives `body`) |
| Other objects and arrays | `Runtime.callFunctionOn(objectId, safeStringify)`, where `safeStringify` handles cycles (`[Circular]`), depth 6, 2000 array items, and `BigInt` |

4. `Runtime.releaseObject` for each `objectId`, with `sendIfAttached` (TSD-04 section 7).
5. Output: `type: <type>`, then the value. `<type>` is the CDP `className` of an object (`HTMLBodyElement`), `null` for `null`, or else the CDP `type` (D-088). Cap 20000 characters.

Notes:

- This flow evaluates the code once. A second evaluation to get a different serialization would repeat side effects.
- The CDP `timeout` stops only synchronous code. Chrome then answers `Runtime.evaluate` with the protocol error `Internal error`, and the tab works again. A wait for a promise, and code that runs after an `await`, are not limited. Verified in Chromium 1255 by IN-18.
- The extension-side timer for `js.evaluate` fires after `remainingMs` (D-096). The time in the tab queue, the gate, the reload of a discarded tab, and the attach with its infobar wait thus count against `timeoutMs`. When the timer fires, the call returns `TIMEOUT`, and the extension drops the late CDP result. The bridge timeout is `timeoutMs` + 2 s.
- The timer also limits steps 2-5. If `Runtime.evaluate` returned but the mapping of its result has not finished when the timer fires, the call returns `TIMEOUT` with the message "The code finished, but its result was not ready within <timeoutMs> ms." (D-097). The tab is not marked as stuck. The extension sends its own hint: the code ran, so the agent must not run it again for the same effect, and can return a smaller value. The mapping continues and releases the objects when it ends.
- Chrome refuses `Runtime.terminateExecution` and `Debugger.resume { terminateOnResume: true }` from an extension ("not allowed for untrusted clients"). Thus a busy loop after an `await` continues to block the tab, and later calls on the tab return `TIMEOUT`. If the extension sends no hint with the `TIMEOUT`, the server adds a hint to reload the tab with `navigate` `reload`.
- When the extension-side timer fires before `Runtime.evaluate` of that call returns, the extension marks the tab as stuck. The mark stays until `Runtime.evaluate` of that call returns, or the debugger session of the tab ends. `tabs.navigate` on a stuck tab crashes its renderer first (D-089, TSD-04 section 10).
- A dialog opened by the code (`alert(1)`) resolves the call with `dialog` set.

## 7. Dialog answer

`computer` `handle_dialog` sends `dialog.handle { tabId, accept, text }`. The extension calls `Page.handleJavaScriptDialog { accept, promptText: text }` (TSD-04 section 8). Output: `Dialog <type> "<message>" accepted` or `dismissed`.

## 8. File input by host path

`upload_image` with `path` uses bridge method `upload.path`:

1. `DOM.getDocument { depth: 0 }`.
2. Mark the target: the content script op `upload.mark` sets `data-lcm-target="<nonce>"` on the ref's element. The nonce is a random UUID. If the element is not an `input[type=file]`, the call fails with `INVALID_ARGUMENT`.
3. `DOM.querySelector { nodeId: root, selector: '[data-lcm-target="<nonce>"]' }`. This command does not search shadow roots. If it gives node id 0, the call fails with `INVALID_ARGUMENT`, and the message tells the agent to use `imageId` or `base64`.
4. `DOM.setFileInputFiles { files: [path], nodeId }`. A "Not allowed" error maps to `FILE_ACCESS_REQUIRED`. Chrome needs "Allow access to file URLs" on the extension for host paths. Verified in Chromium 1255: Chrome sends "Not allowed" when file access is off, and sets the file when file access is on.
5. The content script op `upload.unmark` removes the attribute from the element that step 2 marked, also in an open shadow root. It runs also when step 3 or 4 fails. The service worker does not inject the content script for this op. If it fails, for example because a `change` handler loaded a new document, the call result does not change.

`upload.path` uses the default debugger attach of gate step 7 (TSD-04 section 6), so an attach failure fails the call.

## 9. Tests

The CDP behavior marked "not verified" in this document must have a test below before M5 is complete.

| ID | Test | Level |
|---|---|---|
| IN-1 | Key parser: `cmd+shift+z`, `ctrl+plus`, `shift+1` gives `!`, `Return`, `Space`, unknown key | Unit |
| IN-2 | macOS command table lookup with and without shift | Unit |
| IN-3 | Click by ref on a button: fixture counter goes up by 1, and `event.isTrusted` is true | E2E |
| IN-4 | `double_click` selects a word. `triple_click` selects a paragraph. `right_click` fires `contextmenu`. `hover` fires `mouseenter`. Modifier `shift` on click sets `event.shiftKey`. | E2E |
| IN-5 | `scaleFor` table: 1280 × 800, 1512 × 900, 1920 × 1080, 3000 × 2000 for both tiers. Each result fits both limits. When `s > 1`, `s × 0.999` does not fit. | Unit |
| IN-6 | Viewport 1920 × 1080: the screenshot size equals `scaleFor` output. A click at a known screenshot point hits the expected element. Chromium runs with `--screen-info={3840x2160}`, so the window can be that large. It also runs with `--silent-debugger-extension-api`: with the debugger infobar, the tab height from `chrome.tabs.get` and `innerHeight` sometimes differ by 1 px, and the exact sizes fail. | E2E |
| IN-7 | Chromium launched with `--force-device-scale-factor=2` and `viewport: null`, and the IN-6 flags: screenshot size equals the viewport CSS size (scale 1 at 1280 × 800). `zoom` on a 100 × 50 region returns 200 × 100. | E2E |
| IN-8 | `left_click_drag` on an HTML5 drag-and-drop fixture moves the item (`mode: dnd`). On a pointer-events slider, it moves the slider (`mode: mouse`). | E2E |
| IN-9 | `type` with a newline into a `textarea` gives two lines | E2E |
| IN-22 | A fixture page with a field and a cross-origin iframe: after a click into a field of the iframe, `type` reports success with the `focus is on iframe "<name>" [<ref>]` warning; the iframe field gets the text, and the field of the top document stays empty. After a click into the top field, `type` gives no warning. Unit: `focus.describe` for editable and non-editable focused elements, open shadow roots, `designMode`, the case of the `contenteditable` value, and an invalid value; `type` without a warning when the content script cannot answer (D-130). | E2E and Unit |
| IN-10 | `javascript_tool` on a page with CSP `script-src 'self'` returns `document.title` | E2E |
| IN-11 | `javascript_tool` with `await new Promise(r => setTimeout(() => r(5), 100))` returns 5 | E2E |
| IN-12 | `javascript_tool` returning `document.body` gives `type: HTMLBodyElement`, then `body`. A cyclic object gives `[Circular]`. | E2E |
| IN-13 | Five screenshots in a row do not hit the Chrome rate limit error | E2E |
| IN-14 | `javascript_tool` with `throw new Error("x")` returns `isError` with the message and a stack | E2E |
| IN-15 | `key` `Enter` submits a form; `Tab` moves focus; `Escape` closes a fixture modal | E2E |
| IN-16 | `scroll` down 3 ticks changes `scrollY` by 300; `scroll` on an inner panel scrolls only that panel; `scroll_to` brings an offscreen ref into the viewport. The fixture sets `scroll-behavior: auto`, and the test polls until `scrollY` is stable. | E2E |
| IN-17 | `wait` with `duration: 1` takes 1 s ± 100 ms; `duration: 40` takes 30 s | Unit (fake timers) |
| DL-1 | Click a button that calls `confirm()`: the call returns `Dialog open: confirm`. A `screenshot` works while the dialog is open. `form_input` on the tab returns `DIALOG_OPEN`. `handle_dialog accept: true` closes it, and the page sees `true`. | E2E |
| DL-2 | `prompt()` answered with `text: "abc"`: the page receives `abc` | E2E |
| DL-3 | `navigate` away from a page with a `beforeunload` handler: the call returns the dialog; `handle_dialog accept: true` completes the navigation | E2E |
| DL-4 | Trusted click on a file input: no native chooser opens; the output says to use `upload_image` | E2E |
| DL-5 | `upload_image` with a host `path` and no file access returns `FILE_ACCESS_REQUIRED`, and the target mark is removed. Chromium gives an unpacked extension file access, so the harness turns it off with the profile preference `extensions.settings.<id>.newAllowFileAccess: false` before the launch (`fileAccess: false`). A second test with file access on sets a container file, because Chromium runs in the container | E2E |
| IN-18 | `javascript_tool` with `while(true){}` and `timeoutMs: 500` returns `TIMEOUT` within 3 s, and a later `javascript_tool` on the tab works. A busy loop after an `await` with `timeoutMs: 500` returns `TIMEOUT` within 2.5 s. After that busy loop, `navigate` `reload` ends with `load`, and a later `javascript_tool` on the tab works (D-089). | E2E |
| IN-19 | Agent window minimized: `screenshot` returns `WINDOW_MINIMIZED` | E2E |
| IN-20 | Viewport from `chrome.tabs.get` ÷ zoom equals `innerWidth` × `innerHeight` (±1 px) at zoom 100% and 125% | E2E |
| IN-21 | Device scale factor 2, viewport 1280 × 800, `captureVisibleTab` replaced in the service worker: when it fails, `screenshot` (png) is 1280 × 800, `zoom` on 100 × 50 is 200 × 100, and jpeg works; when it never answers, two screenshots give 1280 × 800 and take at least 4000 ms. Unit: the time limit, the late result, the queue release, the no-session case, and the CDP time limit (D-093). | E2E and Unit (fake timers) |
| IN-23 | `scale` option (D-161, D-163). E2E, viewport 1920 × 1080 with the IN-6 flags: a png `screenshot` with `scale: 0.5` is 728 × 410, and its text has `full=1456x819 imageScale=0.5 scale=1` and the division line. A point read from the smaller image, divided by 0.5, gives a click that hits the button. A png `zoom` on a 100 × 50 region with `scale: 0.5` is 66 × 33, and its text has `full=132x66 imageScale=0.5`. Unit: `scaledSize`; the schema accepts 0.1 and 1 and refuses 0.09 and 1.01; the extension draws the second image at the smaller size; the server sends `imageScale` only below 1, returns the smaller image, stores the full-size image, and gives the D-163 text; a GIF frame of a `screenshot` with `scale: 0.5` is the full-size image; `scale` on a click is ignored (D-079). | E2E and Unit |
