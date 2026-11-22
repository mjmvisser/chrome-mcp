# TSD-07: Console and network capture

Parent: [SDD](../SDD.md) · File: `packages/extension/src/observe.ts` · Tools: `read_console_messages`, `read_network_requests`

## 1. Capture start

- Capture starts when the debugger attaches to a tab (TSD-04 section 7). The attach enables `Runtime`, `Log`, and `Network`.
- The debugger attaches on the first gated call to a tab (D-026), so capture starts with the agent's first action on that tab.
- The capture state of a tab starts at the first CDP event or the first read after the attach. Events come only from tabs with a session, so `captureSince` is the attach time.
- If `read_console_messages` or `read_network_requests` is the first call on a tab, it attaches and returns what exists. `Runtime.enable` replays console messages and exceptions that the page logged before the attach (Chrome keeps a limited number). Verified in Chromium 1255 (E2E test "a first read attaches"). Network requests from before the attach are not available. The output says `capture started at <time>; reload the page to capture page-load requests`.
- Buffers live in service worker memory per tab (SDD section 5). An attached debugger keeps the worker alive (Chrome ≥ 118), so buffers are lost only after `detachAll` (60 s without the bridge) lets the worker stop. The output then shows a new `captureSince` time.
- Buffers clear on tab close and on debugger detach. They do **not** clear on navigation, so the agent can see errors from a page that redirected. Each entry records the page URL at capture time.
- The page URL comes from `chrome.tabs.get` when the capture state starts, and from each main-frame `Page.frameNavigated` event. Same-document navigations do not change it.

## 2. Console

### 2.1 Sources

| CDP event | Entry |
|---|---|
| `Runtime.consoleAPICalled` | `level` from `type` (`log`, `info`, `warn` ← `warning`, `error`, `debug`; `assert`, `trace`, and others map to `log`); text from `args` |
| `Runtime.exceptionThrown` | `level: "error"`, `kind: "exception"`, text is `exceptionDetails.text` (for example `Uncaught`), a space, and the text of `exceptionDetails.exception` (section 2.2); only `exceptionDetails.text` if there is no exception object; source location |
| `Log.entryAdded` | Browser messages (network errors, CSP violations, deprecations), `kind: "browser"`, `level` from `entry.level` (`verbose` → `debug`, `warning` → `warn`) |

`Runtime.enable` replays old console messages as `consoleAPICalled` events, and old exceptions as `exceptionThrown` events. The `executionContextId` and `timestamp` values dedupe both against entries already in the buffer. `timestamp` has a fraction of a ms: 1500 `console.log` calls in one loop give 1500 different keys (verified in Chromium 1255).

CDP lines and columns start at 0. Entries add 1, as DevTools shows them. For `Log.entryAdded`, the start at 0 is not verified.

### 2.2 Argument formatting

| `RemoteObject` | Text |
|---|---|
| primitive | `value` as a string (strings without quotes) |
| plain object with `preview` | `{a: 1, b: "x", …}` from preview properties |
| array with `preview` | `[1, "x", …]` from preview properties |
| other (errors, nodes, dates, functions, and other subtypes) | `description` |

- `%s`, `%d`, `%i`, `%f`, `%o`, `%O`, `%c` in the first string argument are applied. `%c` is dropped with its argument. `%d` and `%i` give the integer part of a number, else `NaN`. A specifier without an argument stays in the text. The arguments that are left follow, separated by spaces.
- Entry text cap: 2000 characters, then ` [truncated: <n> more characters; read the value with javascript_tool]`.

### 2.3 Entry

```ts
{ ts: number, level: "log" | "info" | "warn" | "error" | "debug", kind: "console" | "exception" | "browser",
  text: string, url?: string, line?: number, column?: number, pageUrl: string }
```

### 2.4 Read

- Ring buffer: 1000 entries per tab. `dropped` counts the overflow.
- Filter order: `onlyErrors` (level `error`), then `pattern` (`new RegExp(pattern, "i")` on `text`; an invalid pattern gives `INVALID_ARGUMENT`), then the last `limit` entries.
- `clear: true` empties the buffer and sets `dropped` to 0 after the read. `captureSince` does not change.

Output line: `[HH:MM:SS.mmm] <level padded to 5> <text> (<file>:<line>:<col>)`. Times are in UTC (D-101). `<file>` is the last path segment of the URL, without the query; the full URL if that segment is empty. An entry without a URL has no location part.

The server writes the output:

```
entries: 3; dropped: 0; captureSince: 12:03:40.120; times in UTC
Capture started at 12:03:40.120 when the debugger attached. Earlier messages show only if Chrome kept them. Reload the page to capture all page-load messages.
page: https://app.acme.test/login
[12:03:41.002] log   plain log 42 (app.js:12:15)
[12:03:41.002] warn  API warning (app.js:13:15)
page: https://app.acme.test/home
[12:03:44.120] error Uncaught TypeError: x is undefined (app.js:41:7)
```

- The header line gives the number of entries in the output, `dropped`, and `captureSince`.
- The second line shows only on the first read of a capture: the server has no earlier read of this `captureSince` for the tab.
- The line `page: <url>` comes before the first entry, and before each entry whose `pageUrl` differs from the entry before it (D-102). The entry lines do not change.
- The entry text can have more lines, for example the stack of an exception.

## 3. Network

### 3.1 Sources

| CDP event | Action |
|---|---|
| `Network.requestWillBeSent` | Create an entry: `requestId`, `url`, `method`, `resourceType` (`type`), `startTime` (`wallTime`), `hasPostData`. A redirect (`redirectResponse` present) closes the previous entry with that status and opens a new one. |
| `Network.responseReceived` | `status`, `statusText`, `mimeType`, `remoteAddress`, `fromCache`, `timing` |
| `Network.loadingFinished` | `encodedDataLength`, `endTime`, `finished: true` |
| `Network.loadingFailed` | `failed: true`, `errorText`, `canceled`, `blockedReason` |

Data URLs and requests from extensions are ignored.

### 3.2 Entry

```ts
{ requestId: string, url: string, method: string, resourceType: string, status?: number,
  mimeType?: string, startTime: number, durationMs?: number, encodedBytes?: number,
  fromCache?: boolean, failed?: boolean, errorText?: string, pageUrl: string }
```

### 3.3 Read

- Ring buffer: 1000 entries per tab.
- Filter: `urlPattern` (`RegExp`, case-insensitive) on `url`, then the last `limit` entries.
- `includeBodies`, for each entry in the result:
  - Request body: `Network.getRequestPostData` if `hasPostData`.
  - Response body: `Network.getResponseBody` if `finished` and the type is not `Image`, `Media`, `Font`, or `Stylesheet`. Base64 bodies are shown as `<binary, n bytes>`.
  - Truncate each body to `maxBodyBytes` (in UTF-8 bytes) with a marker.
  - Chrome discards bodies after some time or memory use. Then the body shows as `<body not available>`. This is not an error.
- `clear: true` empties the buffer after the read.

Output line: `<METHOD> <status or ERR> <resourceType> <duration>ms <size> <url>`. Pending requests show `…` for status and duration. Failed requests show `ERR <errorText>`.

### 3.4 Network idle (used by `navigate`)

`observe.ts` keeps an in-flight count per tab: +1 on `requestWillBeSent` (not redirects), -1 on `loadingFinished` or `loadingFailed`. TSD-04 section 10 uses it for `networkidle`. WebSocket and EventSource connections are excluded, because they never finish.

## 4. Limits

| Item | Limit |
|---|---|
| Console entries per tab | 1000 |
| Network entries per tab | 1000 |
| Console entry text | 2000 characters |
| Body size per entry | `maxBodyBytes` (default 10000, max 1000000) |
| Tool text output | 40000 characters, then the truncation marker |

## 5. Tests

| ID | Test | Level |
|---|---|---|
| OB-1 | Fixture logs `log`, `warn`, `error`, and throws: all four appear with the correct levels | E2E |
| OB-2 | `onlyErrors` returns the `console.error` entry and the exception only | E2E |
| OB-3 | `pattern: "^api"` filters by text, case-insensitive | E2E |
| OB-4 | `clear: true`, then read again: zero entries | E2E |
| OB-5 | Fixture `fetch("/api/data")` with a JSON reply: method, status 200, type `Fetch`, and body with `includeBodies` | E2E |
| OB-6 | Request to a closed port: `failed`, `errorText` contains `ERR_CONNECTION_REFUSED` | E2E |
| OB-7 | 302 redirect gives two entries: 302, then 200 | E2E |
| OB-8 | `%s`/`%d` format strings and `%c` removal | Unit |
| OB-9 | 1500 logs: 1000 kept, `dropped: 500` | Unit |
| OB-10 | `navigate { waitUntil: "networkidle" }` on a page with a 1 s delayed fetch waits for that fetch | E2E |
| OB-11 | `Runtime.enable` replays messages already in the buffer: no duplicates (dedupe by `executionContextId` and `timestamp`) | Unit |
