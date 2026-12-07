# Plan: Markdown output for `get_page_text`

Inputs: [TSD-02](../docs/tsd/TSD-02-tool-catalog.md) section 3.5, [TSD-05](../docs/tsd/TSD-05-content-script.md) section 6, [TSD-01](../docs/tsd/TSD-01-bridge-protocol.md) section 5.2, [DECISIONS](../docs/DECISIONS.md) D-017 and D-063.

This plan is a proposal. It adds no backlog entries and no decision entries. Step 2 adds them after the product owner approves the plan.

## 1. Goal

`get_page_text` gets an optional parameter `format`. With `format: "markdown"`, the tool returns the readable text as Markdown, with links, tables, emphasis, and code. The default stays `"text"`, and the default output does not change.

These parts of the design stay the same:

- Readability selects the content, and the fallback root applies when Readability finds less than 200 characters (TSD-05 section 6, steps 1 and 2).
- The `max_chars` limit and the truncation marker (D-063).
- The extension bundles all code. It makes no network calls.

## 2. Problem

| Today | Effect |
|---|---|
| `toText` keeps the link text and drops the URL. | An agent that follows references or cites a source must also call `read_page` and match the links by their text. Two links with the same text cannot be matched. |
| `toText` puts each table row on one line, with the cells separated by spaces. | Wikipedia infoboxes and data tables are hard to read. The column of each value is lost. |
| `toText` drops emphasis, inline code, and the language of code blocks. | Small loss. It is not the reason for this change. |

`read_page` gives each link with its `href`, but not its position in the text. `javascript_tool` can return `outerHTML`, but the output is long and contains the page chrome.

## 3. Design

### 3.1 Schema

```ts
{ tabId: number, max_chars?: number = 40000 /* 1000-80000 */, format?: "text" | "markdown" = "text" }
```

- Bridge method `page.text`: new parameter `format`, with the same values (TSD-01 section 5.2).
- `PageTextParamsSchema` in `packages/shared/src/methods.ts` and the tool schema in `packages/shared/src/tools.ts` get the parameter.
- The tool description tells the agent that `markdown` keeps links and tables but gives longer output.

### 3.2 Conversion

- `extractText` selects the root as now: the parsed Readability HTML, or the fallback root.
- For `"text"`, `toText` converts the root, as now.
- For `"markdown"`, a `TurndownService` with the GFM plugin converts the same root. Turndown accepts a DOM node and converts a clone of it, so the content script does not serialize the root to HTML again.
- Readability changes relative URLs to absolute URLs. The fallback root does not, and its inert document has the base URL `about:blank`. A Turndown rule thus reads the `href` attribute and makes it absolute with `new URL(href, document.baseURI)`, where `document` is the page.

Turndown settings:

| Setting | Value | Reason |
|---|---|---|
| `headingStyle` | `atx` | The same `#` marks as `toText`. |
| `bulletListMarker` | `-` | The same marker as `toText`. |
| `codeBlockStyle` | `fenced` | Fences keep the language class of a code block. |

Turndown rules of this project:

| Element | Output | Reason |
|---|---|---|
| `a` with an `href` that starts with `#` | The link text only | Wikipedia has a footnote link `[1]` for each reference. These links add length and the agent cannot use them. |
| `a` with a `javascript:` or empty `href` | The link text only | The URL has no use for the agent. |
| `a` with an `href` that `new URL()` cannot parse | The link text only | The exception must not fail the tool call. |
| `img` | The `alt` text in brackets, or nothing when `alt` is empty | A `data:` URL can contain more than 10000 characters. The agent can use `computer` `screenshot` to see an image. |
| `table` with no heading row | A GFM table with an empty heading row, then all rows | `turndown-plugin-gfm` 1.0.2 keeps such a table as raw HTML (`keep` rule). Wikipedia infoboxes have no heading row. |
| Content of a table cell | One line: line breaks and blocks become one space, and `\|` becomes `\\|` | A line break or a `\|` in a cell breaks the GFM row. Wikipedia cells often contain `br`. Step 1 finds if the selected plugin does this already. |

Escapes: Turndown adds a backslash before `[`, `]`, `_`, `*`, and other Markdown characters in text. The Wikipedia footnote `[1]` thus becomes `\[1\]`. Section 3.5 has a decision row for the escapes. Step 1 measures the output with the default escapes and with fewer escapes.

### 3.3 Output

```
title: Ada Lovelace
url: https://en.wikipedia.org/wiki/Ada_Lovelace
source: readability
format: markdown

# Ada Lovelace
...
```

- The `format:` line appears only for `markdown`. The `text` output does not change, so the existing tests and D-063 stay valid.
- The server writes the header line from its `format` argument. `PageTextResultSchema` does not change.
- `max_chars` can cut the text in a link or in a table row. The truncation marker shows the cut, as for `text`.

### 3.4 Dependencies

- `turndown` (MIT) in `packages/extension`, at an exact version, as D-017 pins `@mozilla/readability`.
- A GFM plugin for tables. `turndown-plugin-gfm` (MIT) had its last release in 2018. Step 1 compares it with a maintained fork and selects one.
- esbuild must use the browser build of Turndown. The Node build includes `@mixmark-io/domino`, a DOM written in JavaScript, which makes the bundle larger. The `browser` field of Turndown 7.2.5 maps `@mixmark-io/domino` to `false`.
- Vitest runs in Node and can load the Node build. The Node build also accepts a DOM node (`canConvert` checks `nodeType`). Step 1 finds the build that the unit tests load.
- A new decision entry records the libraries and links to D-017. D-017 does not change.

### 3.5 Decisions of the product owner

The product owner selected these answers on 2026-12-07. Step 2 writes each row as a decision entry. Two rows wait for the result of step 1.

| Question | Decision | Alternatives that were not selected |
|---|---|---|
| Parameter | `format: "text" \| "markdown"` | `links: boolean`; a new tool `get_page_markdown` |
| Default | `"text"` | `"markdown"` |
| Header line | `format: markdown`, only for `markdown` | Always present; no line |
| Links that keep only their text | `#` fragment links, `javascript:` links, empty `href`, and an `href` that `new URL()` cannot parse | Only `javascript:` and invalid links; keep all links |
| Images | `alt` text in brackets, or nothing when `alt` is empty | `![alt](src)` with `data:` URLs as `alt` text; drop all images |
| Tables with no heading row | GFM table with an empty heading row, then all rows | The first row as the heading row; `toText` rows |
| Bundle size limit for step 1 | 100000 bytes | 50000 bytes; no limit |
| Escapes | Waits for step 1. Step 2 proposes the default escapes or escapes only at the start of a line, with the lengths from step 1. | |
| GFM plugin | Waits for step 1 | |
| Libraries | A new entry that links to D-017 | |

Reasons:

- A new tool adds a 16th tool to each agent context for an output mode of a tool that exists.
- `links: boolean` does not cover tables. Tables are the larger problem of the two.
- `"markdown"` as the default makes each read longer, also when the agent needs only the prose. `max_chars` then cuts the page earlier.

## 4. Steps

Sizes are **estimates** (S ≈ 0.25 day, M ≈ 1 day, L ≈ 3 days).

| Step | Work | Check | Size (estimate) |
|---|---|---|---|
| 1 | Spike: convert a saved copy of a Wikipedia article and the fixture `e2e/fixtures/site/article.html` with Turndown and each GFM plugin. Keep the Wikipedia copy in the scratchpad. Do not commit it. Compare the plugins for tables with no heading row and for cells with `br`, lists, and `\|`. Measure the output length for `text`, and for `markdown` with the default escapes and with fewer escapes. Bundle each option with esbuild for the browser. Find the Turndown build that Vitest loads. | A short note in the decision entry gives the lengths, the bundle size increase in bytes, the table results, the selected plugin, and the build that Vitest loads. The bundle does not contain `domino`. | S |
| 2 | Write the decision entries for section 3.5. Ask the product owner to accept the escape and plugin rows. D-063 and D-017 stay Accepted, because the `text` output and the existing libraries do not change. The new entries link to them. Add the backlog entry under a new milestone in `docs/BACKLOG.md` and `docs/PLAN.md`. | Each entry has the status Accepted. | S |
| 3 | Change the documents: TSD-02 section 3.5, TSD-05 section 6, TSD-01 section 5.2. | The documents agree with the decision entries. `npm run lint` passes. | S |
| 4 | Change `packages/shared`: `PageTextParamsSchema` and the `get_page_text` tool schema and description. | `npm run build` and the shared unit tests pass. The schema agrees with TSD-02. | S |
| 5 | Change the extension: add the dependencies, the Markdown branch in `extractText`, and the Turndown rules of section 3.2, including the table rules. | The unit tests of section 5 pass. `npm run privacy:bundles` passes, or each new URL in the bundle is reviewed as in D-136. | M-L |
| 6 | Change the server: pass `format` to `page.text`, and write the `format:` header line from the argument. | `packages/mcp-server/test/page-text-tool.test.ts` passes with a new case for `markdown`. | S |
| 7 | Add the fixture page `e2e/fixtures/site/table.html`: no `article` and no `main` element, a table with a heading row, a table with no heading row, and a cell with `br`. Write the E2E tests of section 5. | The tests pass. CS-8 passes with no change. | S |
| 8 | Manual check (user) on real Chrome on macOS: `get_page_text` with `format: "markdown"` on a Wikipedia article. | The links in the text are absolute URLs. The infobox and the data tables are Markdown tables. | S |

If step 1 shows that the bundle increase is larger than 100000 bytes, or that the browser build cannot be used, stop and tell the product owner before step 2.

## 5. Tests

Unit tests in `packages/extension/test/pageText.test.ts`:

| Test | Result that must occur |
|---|---|
| A link with an absolute `href` | `[text](https://...)` |
| A link with a relative `href` in the fallback root | The URL is absolute. |
| A link with `href="#cite_note-1"` | The link text only |
| A link with `href="javascript:void(0)"` | The link text only |
| A link with an `href` that `new URL()` cannot parse, for example `http://[` | The link text only. The call does not fail. |
| A table with a heading row | A GFM table with the same cells |
| A table with no heading row | A GFM table with an empty heading row and all rows. No HTML tags in the output. |
| A table cell with `br`, a `ul`, and a `\|` | The row stays on one line. The `\|` is escaped. |
| Text with `[1]` and a name with `_` | The escapes agree with the escape decision of section 3.5. |
| An `img` with `alt` and a `data:` URL | `[alt]`, and no `data:` text |
| `format` not given | The output is the same as before the change. |
| `markdown` output longer than `max_chars` | The truncation marker of D-063 ends the text. |

E2E tests in `e2e/page-text.spec.ts`:

| Test | Result that must occur |
|---|---|
| `get_page_text` with `format: "markdown"` on the article fixture | The header has `format: markdown`. The text has the article links as Markdown links. The header, the navigation, and the footer are not in the text. |
| `get_page_text` with `format: "markdown"` on `table.html` (fallback) | The header has `source: fallback`. The two tables are GFM tables. The output has no HTML tags. |

## 6. Deferred

| Item | Reason to defer |
|---|---|
| Markdown output for `read_page` with `ref_id` | `read_page` returns an accessibility tree, not text. Examine it again if agents use `javascript_tool` to get the HTML of one element. |
| A setting for the Turndown rules, for example to keep fragment links | Nobody asked for it. |
