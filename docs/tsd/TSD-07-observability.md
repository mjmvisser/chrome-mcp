# TSD-07: Console and network capture

Parent: [SDD](../SDD.md) · File: `packages/extension/src/background/observe.ts` · Tools: `read_console_messages`, `read_network_requests`

## 1. Capture start

- Capture starts when the debugger attaches to a tab (TSD-04 section 7). The attach enables `Runtime`, `Log`, and `Network`.
- The debugger attaches on the first gated call to a tab (D-026), so capture starts with the agent's first action on that tab.
- If `read_console_messages` or `read_network_requests` is the first call on a tab, it attaches and returns what exists. `Runtime.enable` replays console messages that the page logged before the attach (Chrome keeps a limited number). Network requests from before the attach are not available. The output says `capture started at <time>; reload the page to capture page-load requests`.
- Buffers live in service worker memory per tab (SDD section 5). An attached debugger keeps the worker alive (Chrome ≥ 118), so buffers are lost only after `detachAll` (60 s without the bridge) lets the worker stop. The output then shows a new `captureSince` time.
- Buffers clear on tab close and on debugger detach. They do **not** clear on navigation, so the agent can see errors from a page that redirected. Each entry records the page URL at capture time.

## 2. Console

### 2.1 Sources

| CDP event | Entry |
|---|---|
| `Runtime.consoleAPICalled` | `level` from `type` (`log`, `info`, `warn` ← `warning`, `error`, `debug`; `assert`, `trace`, and others map to `log`); text from `args` |
| `Runtime.exceptionThrown` | `level: "error"`, `kind: "exception"`, text from `exceptionDetails.exception.description` or `text`; source location |
| `Log.entryAdded` | Browser messages (network errors, CSP violations, deprecations), `level` from `entry.level`, `source` from `entry.source` |

`Runtime.enable` replays old console messages as `consoleAPICalled` events. The `executionContextId` and `timestamp` values dedupe them against entries already in the buffer.

### 2.2 Argument formatting

| `RemoteObject` | Text |
|---|---|
| primitive | `value` as a string (strings without quotes) |
| object with `preview` | `{a: 1, b: "x", …}` from preview properties |
| other | `description` |

- `%s`, `%d`, `%i`, `%f`, `%o`, `%O`, `%c` in the first string argument are applied. `%c` is dropped.
- Entry text cap: 2000 characters.

### 2.3 Entry

```ts
{ ts: number, level: "log" | "info" | "warn" | "error" | "debug", kind: "console" | "exception" | "browser",
  text: string, url?: string, line?: number, column?: number, pageUrl: string }
```

### 2.4 Read

- Ring buffer: 1000 entries per tab. `dropped` counts the overflow.
- Filter order: `onlyErrors` (level `error`), then `pattern` (`new RegExp(pattern, "i")` on `text`; an invalid pattern gives `INVALID_ARGUMENT`), then the last `limit` entries.
- `clear: true` empties the buffer after the read.

Output line: `[HH:MM:SS.mmm] <level padded to 5> <text> (<file>:<line>:<col>)`. A header line gives `captureSince`, the total count, and `dropped`.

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
