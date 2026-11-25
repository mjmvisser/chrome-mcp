# TSD-05: Content script and DOM tools

Parent: [SDD](../SDD.md) · File: `packages/extension/src/content/` · Tools: `read_page`, `find`, `get_page_text`, `form_input`, `upload_image` (DataTransfer path), geometry for `computer` · Decisions: D-004, D-016, D-017

## 1. Execution context

- Isolated world, top frame only (`frameIds: [0]`). Same-origin and cross-origin iframes are out of scope for v1 (backlog B-901).
- Injected on demand (TSD-04 section 9). One instance per document. A navigation destroys it and its refs.
- Bundled as an IIFE with `dom-accessibility-api` and `@mozilla/readability`.

## 2. Operations

| Op | Used by | Result |
|---|---|---|
| `page.read` | `read_page` | `{ text, refCount, truncated }` |
| `page.find` | `find` | `{ matches: { ref, role, name, box, score, offscreen }[] }`, best first. `box` is `[x, y, width, height]` in screenshot px (the content script divides by `s` from the tier that the service worker passes) |
| `page.text` | `get_page_text` | `{ title, url, text, source, truncated }` |
| `page.formInput` | `form_input` | `{ description, finalValue }` |
| `page.upload` | `upload_image` | `{ target, fileCount, mode, warning? }`. `target` is `<role> "<name>" [ref_N]`. `mode` is `input` or `drop`. `warning` is set when a file does not match `accept` |
| `upload.mark` | `upload_image` with `path` | `{ target, selector }`. Sets `data-lcm-target="<nonce>"` on the file input of `ref` (TSD-06 section 8). `INVALID_ARGUMENT` if the element is not an `input[type=file]` |
| `upload.unmark` | `upload_image` with `path` | `null`. Removes the attribute with that nonce |
| `geom.viewport` | capture, input | `{ innerWidth, innerHeight, devicePixelRatio, scrollX, scrollY }` |
| `geom.resolveRef` | click/hover by ref | Scroll into view if needed, then `{ rect, center, description, documentId }` in CSS px. `documentId` is a random string that the content script instance creates when it starts. Each instance has a different `documentId`. `ELEMENT_NOT_VISIBLE` if the element has no visible box or its center is outside the viewport after the scroll |
| `geom.hitTest` | after click | `{ description, ref, documentId, matchesTarget }` for the deepest element at `(x, y)`: call `document.elementFromPoint`, then repeat `shadowRoot.elementFromPoint` while the hit element has an open shadow root. `matchesTarget` is true if the hit element is the optional target `ref` or below it in the composed tree (through shadow roots) |
| `geom.scrollToRef` | `scroll_to` | `{ rect }`. `ELEMENT_NOT_VISIBLE` if the element has no visible box |
| `focus.describe` | `type` | `{ editable: true }`, or `{ editable: false, description, ref }` for the focused element. It follows open shadow roots from `document.activeElement`. TSD-06 section 3.4 gives the rule for editable elements (D-130) |

The service worker converts between CSS px and screenshot px (TSD-06 section 1). The content script works in CSS px only.

If the click navigated the page, the hit test after it has no receiver. The service worker does not inject the content script for this hit test (TSD-06 section 2). That is not an error: the click result omits the hit description.

## 3. Ref registry

```ts
const refToEl = new Map<string, WeakRef<Element>>();
const elToRef = new WeakMap<Element, string>();
let next = 1;
function refFor(el: Element): string   // existing ref, or "ref_" + next++
function resolve(ref: string): Element // REF_NOT_FOUND if unknown, collected, or !el.isConnected
```

- Refs are assigned only to elements that appear in output (`read_page` lines, `find` matches).
- The same element keeps the same ref for the life of the document. Two `read_page` calls on an unchanged page give identical output.
- Ref numbers are assigned in document order during the walk, so output is deterministic for the same DOM.

## 4. `read_page` tree builder

### 4.1 Walk

- Root: `document.body`, or the element for `ref_id`.
- Depth-first, in document order. Enter open shadow roots (`el.shadowRoot`) before light-DOM children, and follow `slot.assignedElements()`.
- Skip `script`, `style`, `noscript`, `template`, `head`, `meta`, `link`.
- Visibility rules, per element:
  - `display: contents` (including `<slot>` by default): the element has no box of its own. Treat it as transparent: emit no line for it, and always walk its children.
  - `display: none`, `aria-hidden="true"`, or `inert`: skip the element and its subtree. Their descendants cannot be visible.
  - `visibility: hidden` or `collapse`: skip the element's own line, but walk its children, because a child can set `visibility: visible`.
  - Otherwise the element is visible if `el.checkVisibility({ checkVisibilityCSS: true })` is true and its box has a non-zero size.
- **File inputs:** most file inputs are visually hidden, often inside a hidden wrapper. After the walk, a separate `querySelectorAll('input[type=file]')` pass (including open shadow roots) adds every file input that the walk did not emit. Each one is listed under the root with the `hidden` flag.
- Stop at 20000 walked elements. An element that the walk skips (`script`, `style`, `display: none`, `aria-hidden`, `inert`, and their subtrees) does not count. Mark the output truncated. The walk is iterative, so a deeply nested page cannot overflow the stack. After the cap, the walk goes on without output. It counts the elements that it would walk, including those in open shadow roots. The `<n>` of the truncation marker adds this count.

### 4.2 Inclusion

| Category | Rule | In `interactive` | In `all` |
|---|---|---|---|
| Interactive | `a[href]`, `button`, `input` (not `type=hidden`), `select`, `textarea`, `summary`, `[contenteditable]` with the value `""`, `true`, or `plaintext-only`, `[tabindex]` ≥ 0, interactive ARIA roles (`button`, `link`, `checkbox`, `radio`, `switch`, `tab`, `menuitem`, `menuitemcheckbox`, `menuitemradio`, `option`, `combobox`, `textbox`, `searchbox`, `slider`, `spinbutton`, `treeitem`), `[onclick]`, `cursor: pointer` when the parent's cursor is not `pointer` | yes | yes |
| Structure | Landmarks (`main`, `nav`, `header`/`banner`, `footer`/`contentinfo`, `aside`, `form`, `search`, named `region`), `dialog`/`alertdialog`, headings | yes | yes |
| Content | `img`/`role=img` with a name, `p`, `li`, `td`, `th`, `label`, `figcaption`, `blockquote`, `pre`, other elements with direct text of 2 or more characters | no | yes |

- Elements that are not included produce no line. Their included descendants attach to the nearest included ancestor.
- `depth` counts included levels below the root.
- `cursor: pointer` needs `getComputedStyle`. Check it only for elements that have no other interactive signal, and only up to 3000 calls per walk.

### 4.3 Line format

```
<indent>[ref_N] <role> "<name>" <attrs...>
```

- `role`: from `dom-accessibility-api` `getRole`. A password input, which has no ARIA role, is `textbox` (D-060). Else the tag name.
- `name`: `computeAccessibleName`, whitespace collapsed, max 100 characters with `…`. Omitted if empty. Content nodes use their direct text (max 120 characters).
- Attributes, in this order, only when present:

| Attr | When |
|---|---|
| `type=` | `input` types other than `text`, `checkbox`, and `radio` (the role already names those, D-061) |
| `value=""` | Text-like inputs, `textarea` (max 80 chars), `select` (selected label). Always shown, also when empty. A password with text is shown as `value="•••"`, an empty one as `value=""` (D-059). |
| `placeholder=""` | If set |
| `checked=`, `selected=`, `expanded=`, `pressed=` | From the property or `aria-*` |
| `disabled`, `required`, `readonly`, `invalid`, `focused`, `hidden` | Flags |
| `level=` | Headings |
| `href=` | Links: path only if same origin, else the full URL, max 80 chars |
| `offscreen` | Bounding box fully outside the viewport |

- Role and attribute values from the page have whitespace collapsed and are cut: role at 40 characters, `aria-*` values at 20 (D-070).
- Indentation: 2 spaces per level.
- Header line: `url`, `title`, `viewport` (CSS px), `scale` (from the service worker).
- `max_chars`: stop adding lines at the cap. Append `[truncated: <n> more elements; use ref_id=<deepest open ancestor> or filter=interactive]`. If no included ancestor of the cut point is open and there is no `ref_id` root, omit the ref clause: `[truncated: <n> more elements; use filter=interactive]` (D-062).

## 5. `find`

### 5.1 Candidates

Visible elements (4.1 rules) that are interactive, or have an accessible name, or have direct text of 200 characters or less. Scan at most 10000 elements.

### 5.2 Query parsing

- Lowercase. Text in double quotes is a phrase that must appear.
- Role words map to roles:

| Words | Role |
|---|---|
| button, btn | `button` |
| link | `link` |
| input, field, textbox, text box, box | `textbox`, `searchbox` |
| search | `searchbox` (and boost names containing "search") |
| checkbox, check box | `checkbox` |
| radio | `radio` |
| dropdown, select, combo | `combobox`, `listbox` |
| tab | `tab` |
| menu, menu item | `menu`, `menuitem` |
| image, icon, logo | `img` |
| heading, title | `heading` |

- Remaining words are content terms. Stop words (`the`, `a`, `an`, `to`, `for`, `on`, `of`) are removed.
- Tokens: lowercase, split on every character that is not a letter or a digit, stop words removed. Fields use the same tokens (D-068).
- Two-word role words are checked before one-word role words.
- A quoted phrase must appear as consecutive tokens in at least one field of the element, or the element is dropped. Its words are content terms. Words inside quotes are never role words (D-068).
- `search`: not a content term. An element has a role match if its role is `searchbox` or its accessible name contains the token `search` (D-068).

### 5.3 Scoring

For each candidate, compute text fields with weights:

| Field | Weight |
|---|---|
| Accessible name | 1.0 |
| Visible text: the element's own direct text (D-068) | 0.8 |
| `placeholder`, `title`, `alt`, `aria-description` | 0.7 |
| `id`, `name`, `data-testid`, `aria-label` tokens split on `-_` and camelCase | 0.5 |

Field score: 1.0 for an exact normalized match of all content terms (field tokens equal the content terms, in order); 0.8 if the field contains the full content phrase (the content terms as consecutive tokens); otherwise 0.6 × (matched terms / content terms), where a term matches a whole field token (D-068). Element score is the maximum weighted field score, then:

- If the query has content terms and the element matches none of them in any field (all field scores 0), drop the element (D-067).
- Role match: +0.2 if the query names a role and the element has it. × 0.5 if the query names a role and the element does not.
- +0.05 if interactive (the section 4.2 test). +0.05 if inside the viewport: the box overlaps the viewport, the opposite of `offscreen` (D-068).
- Clamp to 0-1. Round to 6 decimals, then drop scores below 0.3. The output shows the score with 2 decimals (D-068).

Role-only query: the query names a role but has no content terms after stop words (`find "button"`, `find "text box"`). Return every candidate with a role match, offscreen ones included. Score = 0.2 + 0.05 if interactive + 0.05 if inside the viewport. No 0.3 cut and no dedupe (D-067).

A query with no content terms and no role words has no matches (D-067).

Dedupe: if an element and its descendant both match with the same matched text, keep the interactive one (else the descendant). If both are interactive, keep the descendant. The matched text is the tokens of the element's best field (D-068). Sort by score, then by document order. Return `limit` results.

Output name: the accessible name (max 100 characters). If it is empty, the direct text (max 120 characters), as for `read_page` content lines. If both are empty, omit the name (D-068).

## 6. `get_page_text`

1. `const clone = document.cloneNode(true)`, then `new Readability(clone, { charThreshold: 500 }).parse()`.
2. If the result is `null` or has less than 200 characters of text, use the fallback: root = first of `main`, `[role=main]`, `article`, `body`. Import a deep copy of it into `document.implementation.createHTMLDocument()`, so a `video`, an `audio`, or an `img` in the copy does not load again. Then remove `nav`, `header`, `footer`, `aside`, `script`, `style`, `noscript`, `svg`, `[aria-hidden=true]`, `[role=navigation]`, `[role=banner]`, `[role=contentinfo]`, `[role=complementary]`.
3. Convert to text. Parse Readability's HTML with `DOMParser` (it does not run scripts):
   - `h1`-`h6`: `#` × level, a space, the text.
   - `li`: `- ` prefix.
   - `pre`: keep whitespace.
   - Block elements: separate with a blank line.
   - Collapse other whitespace runs to one space.
4. Apply `max_chars`.

The conversion to text is iterative, so a deeply nested page cannot overflow the stack.

## 7. `form_input`

Common steps: resolve the ref. Reject `disabled` or `readonly` elements with `INVALID_ARGUMENT`. Then `el.focus()`.

| Element | Steps |
|---|---|
| Text-like `input`, `textarea` | Call the prototype setter: `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype /* or HTMLTextAreaElement */, "value").set.call(el, String(value))`. Dispatch `new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: value })`, then `new Event("change", { bubbles: true })`. Call `el.blur()`. |
| `select` | For each wanted value: match `option.value`, then exact label, then case-insensitive label. Set `option.selected`. Dispatch `input` and `change`. |
| checkbox | If `el.checked !== value`, call `el.click()`. |
| radio | `value` must be `true`. If not checked, call `el.click()`. |
| contenteditable | `document.execCommand("selectAll")`, then `document.execCommand("insertText", false, value)`. If that returns `false`, set `textContent` and dispatch `input`. |

Why the setter works with React and Vue: React replaces the `value` property on the element object in the **main world** to track changes. The content script has its own wrapper object for the same DOM node, so its `value` write skips React's tracker. When the `input` event arrives, React compares its tracked value with the real DOM value, finds a difference, and fires `onChange`. `click()` on checkboxes goes through the browser's own activation behavior, so all frameworks see it.

Result: `finalValue` is read back from the element after the events: `value` for text-like inputs and `textarea`, the selected option labels for `select` (a `string[]` for a multiple `select`), `checked` for checkbox and radio, `textContent` for contenteditable. A password `finalValue` is `"•••"`, or `""` when empty (D-059, D-064). Value type rules: TSD-02 section 3.8.

## 8. `upload_image` in the page (D-004)

```ts
const dt = new DataTransfer();
for (const f of files) dt.items.add(new File([base64ToBytes(f.base64)], f.name, { type: f.mimeType }));
```

| Target | Steps |
|---|---|
| `ref` is `input[type=file]` | `input.files = dt.files`. Dispatch `input` with `bubbles: true` and `composed: true`. Dispatch `change` with `bubbles: true` only (D-115). |
| `ref` is another element, or `coordinate` | Target = the element, or the deepest element at the coordinate (CSS px). The deep hit test is the same as in `geom.hitTest` (section 2): it goes into open shadow roots (D-132). Dispatch `dragenter`, `dragover`, `drop` as `DragEvent` with `dataTransfer: dt`, `bubbles: true`, `cancelable: true`, `composed: true` (D-115), and `clientX`/`clientY` at the target center or the coordinate. |

- A `coordinate` is always a drop target, also when the element at the point is a file input.
- The output names the target of a `coordinate` drop: the innermost element in open shadow roots, not the shadow host.
- The service worker converts the `coordinate` from screenshot px to CSS px, as `input.mouse` does (TSD-06 section 1). A point outside the viewport gives `INVALID_ARGUMENT`. If no element is at the point, the call fails with `INVALID_ARGUMENT`.
- If the input lacks `multiple` and more than one file is given, return `INVALID_ARGUMENT`. The server sends one file, so this check applies only to other callers of `page.upload`.
- The `accept` attribute is checked. A mismatch is a warning in the output, not an error. A token that starts with `.` matches the end of the filename. A token that ends with `/*` matches the start of the type. Other tokens match the full type. The comparison ignores case. An empty `accept` matches all files.

## 9. Tests

Unit tests run with Vitest and happy-dom. Visibility checks need a layout engine, so a test helper stubs `checkVisibility` and `getBoundingClientRect`. E2E tests use the fixture site in Chromium.

| ID | Test | Level |
|---|---|---|
| CS-1 | Same DOM twice: identical `read_page` output and refs | Unit |
| CS-2 | Element removed: its ref gives `REF_NOT_FOUND` | Unit |
| CS-3 | Open shadow root button appears with a ref and can be clicked | E2E |
| CS-4 | Hidden `input[type=file]` appears with `hidden` | Unit |
| CS-5 | `find "submit button"` ranks `<button>Submit</button>` above `<a>Submit a ticket</a>` | Unit |
| CS-6 | `form_input` on a React 18 controlled input updates React state (fixture shows state text) | E2E |
| CS-7 | `form_input` on a Vue 3 `v-model` input and on a `select` | E2E |
| CS-8 | `get_page_text` on the article fixture excludes nav and footer text | E2E |
| CS-9 | Upload to a hidden file input: the fixture's `change` handler shows the file name and size | E2E |
| CS-10 | Drop upload onto a drop zone: the fixture's `drop` handler receives one file | E2E |
| CS-11 | `max_chars` truncation marker appears and names a `ref_id` | Unit |
| CS-12 | `find "email field"` on the login fixture returns the email textbox first, with a box that matches its screen position in screenshot px | E2E |
| CS-13 | `read_page` with `filter: "all"`, `depth: 2`, and `ref_id` on the login fixture | E2E |
| CS-14 | Hit test inside an open shadow root names the inner button, with no "covered by" warning | E2E |
| CS-15 | Tree builder: slotted content inside `<slot>`, children of a `display: contents` wrapper, and a `visibility: visible` child of a `visibility: hidden` parent all appear; a file input inside a `display: none` wrapper appears with `hidden` | Unit |
| CS-16 | A `coordinate` drop on a drop zone whose listeners are on an element in an open shadow root: the drop handler receives the file, and the output names the inner element | E2E |
