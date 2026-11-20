# TSD-06: Input, capture, and JavaScript

Parent: [SDD](../SDD.md) · Files: `packages/extension/src/background/{input,capture,js}.ts`, `packages/shared/src/keys.ts` · Tools: `computer`, `javascript_tool`, `upload_image` (path variant) · Decisions: D-007, D-012, D-013, D-020

## 1. Coordinate spaces

| Space | Unit | Used by |
|---|---|---|
| CSS px | Layout viewport pixels (`innerWidth` × `innerHeight`) | CDP `Input.*`, content script geometry |
| Screenshot px | Pixels of the image returned to the agent | All agent-facing coordinates (TSD-02 section 1) |
| Device px | `captureVisibleTab` output | Internal only |

- `maxEdge = 1568`.
- Scale `s = max(1, max(innerWidth, innerHeight) / maxEdge)`. One screenshot px equals `s` CSS px.
- `s` is a pure function of the current viewport. The extension computes it on each call, so it needs no stored state. If the viewport changes between a screenshot and a click, the click uses the new scale, which matches what a new screenshot would show.
- Agent to CSS: `(x × s, y × s)`. CSS to agent (boxes in `find`, `read_page` header): divide by `s` and round.
- Effective device ratio `r = bitmap.width / innerWidth`. This includes page zoom and the Retina factor.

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
- Target by `ref`: `geom.resolveRef` scrolls the element into view if needed, then returns its center. After the click, `geom.hitTest` at the same point names the element. If the hit element is not the target or a descendant of it, the output adds `warning: covered by <description>`.
- Target by `coordinate`: convert to CSS px. If outside the viewport, return `INVALID_ARGUMENT`.

## 3. Keyboard

### 3.1 Parser (`shared/keys.ts`)

- `text` is split on spaces into combos. Each combo is split on `+`. The last part is the key; the others are modifiers.
- A literal plus key is `plus` (for example `ctrl+plus`). A literal space key is `Space`.
- Modifier aliases: `cmd`, `command`, `meta`, `super`, `win` → Meta; `ctrl`, `control` → Control; `alt`, `option`, `opt` → Alt; `shift` → Shift.
- Key aliases: `Return` → Enter, `Esc` → Escape, `Del` → Delete, `Up`/`Down`/`Left`/`Right` → `Arrow*`, `PgUp`/`PgDn` → `PageUp`/`PageDown`.
- Each key maps to `{ key, code, windowsVirtualKeyCode, text? }`. The table covers letters, digits, US punctuation, `F1`-`F12`, navigation keys, editing keys, and `Space`.
- An unknown key returns `INVALID_ARGUMENT` with the closest known name.

### 3.2 Dispatch

1. For each modifier in order: `rawKeyDown` with the modifier bitmask so far.
2. Main key: `keyDown` with `text` if the key is printable and neither Ctrl nor Meta is held; else `rawKeyDown` without text. Then `keyUp`.
3. Release modifiers in reverse order with `keyUp`.

### 3.3 macOS editing commands

On macOS, editing shortcuts come from the native menu, not from the renderer's keydown handling. Chrome needs the CDP `commands` field on the main key's `keyDown`. The table applies when `chrome.runtime.getPlatformInfo().os === "mac"`.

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

## 4. Scroll and drag

### 4.1 `scroll`

- `Input.dispatchMouseEvent { type: "mouseWheel", x, y, deltaX, deltaY }`. One tick is 100 px. `down` gives positive `deltaY`. `right` gives positive `deltaX`.
- The default point is the viewport center. The wheel scrolls the scrollable element under the point, so the agent can scroll inner panels.
- After 150 ms, report `scrollX`/`scrollY` from `geom.viewport`.

### 4.2 `scroll_to`

`geom.scrollToRef`: `el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })`.

### 4.3 `left_click_drag`

1. `Input.setInterceptDrags { enabled: true }`. Listen for `Input.dragIntercepted`.
2. `mouseMoved` to the start. `mousePressed` (left).
3. `mouseMoved` in 10 steps to the end, 16 ms apart.
4. If `dragIntercepted` arrived: `Input.dispatchDragEvent` with `dragEnter`, `dragOver`, and `drop` at the end point with the intercepted `data`. Then `mouseReleased`. Result `mode: "dnd"`.
5. Else `mouseReleased` at the end. Result `mode: "mouse"`.
6. Always `Input.setInterceptDrags { enabled: false }`.

## 5. Screenshots

### 5.1 `capture.screenshot`

1. Run the permission gate (TSD-04 section 6).
2. If the tab is not active in its window, `chrome.tabs.update(tabId, { active: true })`, then wait 100 ms for paint (D-020). The window is not focused or raised.
3. If the window is minimized, return `INVALID_ARGUMENT: window is minimized`.
4. Wait for the capture throttle (5.3).
5. `chrome.tabs.captureVisibleTab(windowId, { format, quality })` gives a data URL in device px.
6. Viewport: `chrome.scripting.executeScript({ func: () => [innerWidth, innerHeight] })`. This needs no content script.
7. `createImageBitmap` from the decoded bytes. Target size = viewport ÷ `s` (section 1), rounded.
8. Draw to an `OffscreenCanvas` with `imageSmoothingQuality = "high"`. `convertToBlob({ type, quality: quality / 100 })`.
9. Return `base64`, `mimeType`, `width`, `height`, `scale: s`.

The bridge method accepts an optional `maxEdge`. The GIF recorder uses 1280 to make smaller frames. Frames are not used for coordinates.

### 5.2 `capture.zoom`

1. Validate `region`: `x0 < x1`, `y0 < y1`, inside the viewport in screenshot px (viewport ÷ `s`).
2. Capture as in 5.1 steps 1-7.
3. Crop rectangle in device px = region × `s` × `r`.
4. Output size = crop size, scaled down (never up) to a long edge of 1568 px.
5. Return the image. Do not change `s`.

### 5.3 Capture throttle

Chrome limits `captureVisibleTab` to `MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND` (2). One global queue keeps 550 ms between calls. The queue is FIFO and is not dropped when the worker sleeps, because pending work keeps the worker alive.

## 6. `javascript_tool` (D-012)

1. `Runtime.evaluate` with `{ expression: code, awaitPromise: true, returnByValue: false, userGesture: true, replMode: true, timeout: timeoutMs }`.
2. If `exceptionDetails`: return `isError` with `exception.description` (it includes the stack), or else `exceptionDetails.text`.
3. Map the `RemoteObject`:

| Result | Output |
|---|---|
| `undefined`, primitives | The value (`type: number`, `value: 42`) |
| `subtype` is `node`, `function`, `error`, `regexp`, `date`, `promise`, `proxy`, `weakmap`, `weakset` | `description` |
| Other objects and arrays | `Runtime.callFunctionOn(objectId, safeStringify)`, where `safeStringify` handles cycles (`[Circular]`), depth 6, 2000 array items, and `BigInt` |

4. `Runtime.releaseObject` for each `objectId`.
5. Output: `type: <type>` then the value. Cap 20000 characters.

This flow evaluates the code once. A second evaluation to get a different serialization would repeat side effects.

## 7. File input by host path

`upload_image` with `path`:

1. `DOM.getDocument { depth: 0 }`.
2. Mark the target: the content script sets `data-lbm-target="<nonce>"` on the ref's element.
3. `DOM.querySelector { nodeId: root, selector: "[data-lbm-target='<nonce>']" }`.
4. `DOM.setFileInputFiles { files: [path], nodeId }`.
5. The content script removes the attribute.

## 8. Tests

| ID | Test | Level |
|---|---|---|
| IN-1 | Key parser: `cmd+shift+z`, `ctrl+plus`, `Return`, `Space`, unknown key | Unit |
| IN-2 | macOS command table lookup with and without shift | Unit |
| IN-3 | Click by ref on a button: fixture counter goes up by 1, and `event.isTrusted` is true | E2E |
| IN-4 | `double_click` selects a word. `triple_click` selects a paragraph. | E2E |
| IN-5 | Viewport 2000 px wide: screenshot is 1568 px wide, scale 1.2755. Click at a known screenshot point hits the expected element. | E2E |
| IN-6 | Device scale factor 2 (Playwright `deviceScaleFactor: 2`): screenshot width equals viewport CSS width | E2E |
| IN-7 | `zoom` on a 100 × 50 region at device scale factor 2 returns 200 × 100 | E2E |
| IN-8 | `left_click_drag` on an HTML5 drag-and-drop fixture moves the item (`mode: dnd`). On a pointer-events slider, it moves the slider (`mode: mouse`). | E2E |
| IN-9 | `type` with a newline into a `textarea` gives two lines | E2E |
| IN-10 | `javascript_tool` on a page with CSP `script-src 'self'` returns `document.title` | E2E |
| IN-11 | `javascript_tool` with `await new Promise(r => setTimeout(() => r(5), 100))` returns 5 | E2E |
| IN-12 | `javascript_tool` returning `document.body` gives `HTMLBodyElement`. A cyclic object gives `[Circular]`. | E2E |
| IN-13 | Five screenshots in a row do not hit the Chrome rate limit error | E2E |
