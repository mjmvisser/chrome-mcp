# TSD-07: Console and network capture

Parent: [SDD](../SDD.md) · File: `packages/extension/src/observe.ts` · Tools: `read_console_messages`, `read_network_requests`

## 1. Capture start

- Capture starts when the debugger attaches to a tab (TSD-04 section 7). The attach enables `Runtime`, `Log`, and `Network`.
- The debugger attaches on the first gated call to a tab (D-026), so capture starts with the agent's first action on that tab.
- The capture state of a tab starts at the first CDP event of the session or at the end of the attach (`onAttached`, TSD-04 section 7), whichever occurs first. Both occur during the attach, so `captureSince` is the attach time.
- A service worker that adopted a session on wake has no attach. Then the first CDP event or the first read creates the capture state, and `captureSince` is that time.
- If `read_console_messages` or `read_network_requests` is the first call on a tab, it attaches and returns what exists. `Runtime.enable` replays console messages and exceptions that the page logged before the attach (Chrome keeps a limited number). Verified in Chromium 1255 (E2E test "a first read attaches"). Network requests from before the attach are not available. The output says `capture started at <time>; reload the page to capture page-load requests`.
- Buffers live in service worker memory per tab (SDD section 5). An attached debugger keeps the worker alive (Chrome ≥ 118), so buffers are lost only after `detachAll` (60 s without the bridge) lets the worker stop. The output then shows a new `captureSince` time.
- Buffers clear on tab close and on debugger detach. They do **not** clear on navigation, so the agent can see errors from a page that redirected. Each entry records the page URL at capture time.
- The page URL comes from `chrome.tabs.get` at the end of the attach, and from each main-frame `Page.frameNavigated` event. Same-document navigations do not change it. After `Page.enable`, each commit sends `Page.frameNavigated`, so the `chrome.tabs.get` value is not older than the events. A service worker that adopted a session calls `chrome.tabs.get` at the first read.
- The main frame id lookup (section 3.1) starts at the same times: at the end of the attach, or at the first read of `read_network_requests` after a service worker adopted a session. The read waits for both lookups.

## 2. Console

### 2.1 Sources

| CDP event | Entry |
|---|---|
| `Runtime.consoleAPICalled` | `level` from `type` (`log`, `info`, `warn` ← `warning`, `error`, `debug`; `assert`, `trace`, and others map to `log`); text from `args` |
| `Runtime.exceptionThrown` | `level: "error"`, `kind: "exception"`, text is `exceptionDetails.text` (for example `Uncaught`), a space, and the text of `exceptionDetails.exception` (section 2.2); only `exceptionDetails.text` if there is no exception object; source location |
| `Log.entryAdded` | Browser messages (network errors, CSP violations, deprecations), `kind: "browser"`, `level` from `entry.level` (`verbose` → `debug`, `warning` → `warn`) |

`Runtime.enable` replays old console messages as `consoleAPICalled` events, and old exceptions as `exceptionThrown` events. The `executionContextId` and `timestamp` values dedupe both against entries already in the buffer. `timestamp` has a fraction of a ms: 1500 `console.log` calls in one loop give 1500 different keys (verified in Chromium 1255).

CDP lines and columns start at 0. Entries add 1, as DevTools shows them. For `Log.entryAdded`, the start at 0 is not verified.

### 2.1.1 Entries from extensions

The buffer does not keep the entries of extensions (D-131). An entry is from an extension if one of these conditions is true:

- Its `executionContextId` is the id of an extension context. `Log.entryAdded` has no context id.
- Each frame of its stack trace has a URL that starts with `chrome-extension:` (D-134). The network buffer uses the same rule (section 3.1). If the entry has no stack frames, its `url` is the only frame. An entry with no frames and no `url` stays.

An extension context is a context from `Runtime.executionContextCreated` whose `auxData.type` is `isolated` or whose `origin` starts with `chrome-extension:`. Content scripts run in isolated worlds. `Runtime.executionContextDestroyed` removes the id. `Runtime.executionContextsCleared` removes all ids of the tab.

- The context rule drops a content script entry also when page code called the content script, for example through a DOM event dispatch.
- An extension can add a `<script>` with a `chrome-extension:` URL to the page. That script runs in the main world of the page. The stack rule drops its entries when only its frames are on the stack, for example at its start or in a listener that Chrome calls.
- The stack rule keeps an entry if a page frame is on the stack. Thus a page `console.error` call through an extension wrapper of `console.error` stays. A listener of a main-world extension script that page code calls synchronously also stays: the stack cannot show which of the two cases it is.
- The stack rule reads only the synchronous frames (`callFrames`). It does not read the async parent stacks (`parent`). An extension wrapper of a `console` method that runs `await` before it calls the original method thus has only extension frames on its stack. The buffer then drops the page message.
- Our content script also runs in an isolated world. It does not log to the page console. It sends its errors to the service worker as operation errors.
- `Runtime.enable` sends `executionContextCreated` for the contexts that exist before it replays old messages. Thus the context rule also drops replayed entries. Verified in Chromium 1255 (OB-14, first read).
- A service worker that adopted a session runs `Runtime.enable` again. Not verified: whether Chrome then sends `executionContextCreated` again for a session that has `Runtime` on. If it does not, only the stack rule applies to the contexts that existed before, until the next navigation.

### 2.2 Argument formatting

| `RemoteObject` | Text |
|---|---|
| primitive | `value` as a string (strings without quotes) |
| plain object with `preview` | `{a: 1, b: "x", …}` from preview properties |
| array with `preview` | `[1, "x", …]` from preview properties |
| other (errors, nodes, dates, functions, and other subtypes) | `description` |

- `%s`, `%d`, `%i`, `%f`, `%o`, `%O`, `%c` in the first string argument are applied. `%c` is dropped with its argument. `%d` and `%i` give the integer part of a number, else `NaN`. `%%` gives `%` and uses no argument, as in Chrome. A specifier without an argument stays in the text. The arguments that are left follow, separated by spaces.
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
| `Network.requestWillBeSent` | Create an entry: `requestId`, `url`, `method`, `resourceType` (`type`, else `Other`), `startTime` (`wallTime`), `hasPostData`. A redirect (`redirectResponse` present) closes the previous entry with that status and opens a new one. |
| `Network.responseReceived` | `status`, `mimeType`, `fromCache` |
| `Network.loadingFinished` | `encodedBytes` (`encodedDataLength`), `durationMs`, `finished: true` |
| `Network.loadingFailed` | `failed: true`, `errorText`, `durationMs` |

- A redirect chain uses one `requestId` for all hops. The redirect closes the open entry of that `requestId`: `status` and `mimeType` from `redirectResponse`, `encodedBytes` from `redirectResponse.encodedDataLength`, and `durationMs` until the redirect. The entry is marked as redirected.
- `durationMs` is the difference of the CDP `timestamp` values of the start event and the end event, rounded to whole ms.
- `encodedBytes` includes the response headers. For the 27-byte JSON body of `/api/data`, Chromium 1255 gave 201 bytes in the E2E tests.
- `fromCache` is true if `fromDiskCache` or `fromPrefetchCache` is true.
- Events for a `requestId` without an open entry have no effect, for example the events of an ignored request.

Data URLs and requests from extensions are ignored. A request is from an extension if one of these conditions is true:

- Its URL starts with `chrome-extension:`.
- Each frame of `initiator.stack` has a URL that starts with `chrome-extension:` (D-134). If the initiator has no stack frames, `initiator.url` is the only frame. Thus a request that the parser of an extension page starts is from an extension. A request whose initiator has no frames and no URL is not from an extension.

The console buffer uses the same stack rule (section 2.1.1). A page `fetch` call through an extension wrapper of `fetch` has a page frame on the stack, so the request stays. The rule reads only the synchronous frames of `initiator.stack`, not its async parent stacks. If the wrapper runs `await` before it calls the original `fetch`, the stack has only extension frames, and the buffer drops the page request.

Limit: the tab session does not get all Network events of an out-of-process iframe. Site isolation puts a cross-site iframe in a different process. Verified in Chromium 1255 (E2E test "a cross-site iframe"):

- The document request of the iframe has `requestWillBeSent` and `responseReceived`, but no `loadingFinished`. A same-site iframe gets `loadingFinished`.
- The requests that a cross-site iframe makes are missing. The buffer does not show them.

The document request of an iframe thus ends at its response (D-108):

- An iframe document request is a request with `type: "Document"` whose `frameId` is not the main frame id. Verified in Chromium 1255: the `frameId` of a main-frame document request is the id of the tab's debugger target, and an iframe document request has the id of its own frame.
- The main frame id comes from `chrome.debugger.getTargets()`: the `id` of the `page` target with the `tabId`. The lookup runs once per capture state, at the times that section 1 gives. Each main-frame `Page.frameNavigated` also gives the main frame id as `frame.id`, and replaces the value of the lookup. Until the main frame id is known, no request is an iframe document request.
- If more than one `page` target has the `tabId`, the extension uses the first one in the list. Not verified: whether Chrome can give more than one, for example for a prerendered page.
- `responseReceived` ends the entry of an iframe document request. The entry shows the status. It has no duration and no size, so the output shows `…` for the duration and `-` for the size. A later `loadingFinished` fills both, if the entry is still in the buffer.
- An ended entry without `loadingFinished` is not `finished`, so it gets no response body.

### 3.2 Entry

```ts
{ requestId: string, url: string, method: string, resourceType: string, status?: number,
  mimeType?: string, startTime: number, durationMs?: number, encodedBytes?: number,
  fromCache?: boolean, failed?: boolean, errorText?: string, pageUrl: string,
  requestBody?: string, responseBody?: string }
```

- `startTime` is in ms since epoch.
- `requestBody` and `responseBody` are present only with `includeBodies` (section 3.3). The extension cuts them or replaces them with a marker before it sends the result.
- `pageUrl` is the page URL when `requestWillBeSent` arrived. The request that loads a new page starts before `Page.frameNavigated`, so it has the URL of the page before it.

### 3.3 Read

- Ring buffer: 1000 entries per tab. `dropped` counts the overflow.
- Filter order: `urlPattern` (`new RegExp(urlPattern, "i")` on `url`; an invalid pattern gives `INVALID_ARGUMENT`), then the last `limit` entries.
- `clear: true` runs after the body commands. It removes the entries that had ended when the read started: finished, failed, closed by a redirect (D-105), or an iframe document request with a response (D-108, section 3.1). It subtracts the `dropped` value of the result from `dropped`. `captureSince` does not change.
  - A pending entry stays in the buffer. The next read shows it again, with its result if it ended.
  - `clear` also removes the ended entries that `urlPattern` or `limit` kept out of the result.
  - The entries of events that arrive during the body commands stay for the next read.
  - If a body command gives a gate error or `DEBUGGER_DETACHED`, the call fails and `clear` removes nothing.
- `includeBodies`, for each entry in the result:
  - The extension sends the body commands one at a time. After a gate error or `DEBUGGER_DETACHED`, it sends no more commands. Thus no body command attaches again after the user ended the session.
  - Request body: `Network.getRequestPostData` if `hasPostData`.
  - Response body: `Network.getResponseBody` if `finished` and the type is not `Image`, `Media`, `Font`, or `Stylesheet`. Other entries have no response body.
  - The body commands take a `requestId`, and all hops of a redirect chain use the same one. Thus the extension asks for the bodies of the last hop only. A redirected entry gets no response body. If it has `hasPostData`, its request body is `<body not available>`. What Chrome returns for an earlier hop is not verified.
  - Base64 bodies are shown as `<binary, n bytes>`. `n` is the decoded size.
  - Truncate each text body to `maxBodyBytes` UTF-8 bytes. The cut does not split a character, so it can keep fewer bytes. A new line with `[truncated: <n> more bytes; use a larger maxBodyBytes]` follows the text.
  - With `maxBodyBytes: 0`, a text body is only `<body omitted, n bytes>`, where `n` is the full size in UTF-8 bytes (D-098).
  - Chrome discards bodies after some time or memory use. Then the body shows as `<body not available>`. This is not an error. Any CDP error of a body command gives this marker. Gate errors and `DEBUGGER_DETACHED` stay errors of the call.

Output line: `<METHOD> <status or ERR> <resourceType> <duration>ms <size> <url>`.

- A request without a status shows `…` for the status. A request without a duration shows `…` for the duration, without `ms`. A pending request thus shows `…` for both. An iframe document request that ended at its response shows its status, `…` for the duration, and `-` for the size.
- A failed request shows `ERR <errorText>` for the status.
- `<size>` is `encodedBytes`: `<n>B` below 1000 bytes, `<n/1000>kB` with one decimal below 999950 bytes, else `<n/1000000>MB` with one decimal. An unknown size is `-`.
- With `includeBodies`, the bodies follow the line: `  request body: <text>`, then `  response body: <text>`. Each later line of a body starts with 4 spaces.

The server writes the output:

```
requests: 4; dropped: 0; captureSince: 12:03:40.120; times in UTC
capture started at 12:03:40.120; reload the page to capture page-load requests
page: https://app.acme.test/login
POST 200 Fetch 142ms 3.1kB https://app.acme.test/api/login
  request body: {"user":"ann"}
  response body: {"ok":true}
GET 302 Fetch 12ms 155B https://app.acme.test/go
GET 200 Fetch 8ms 201B https://app.acme.test/home
GET ERR net::ERR_CONNECTION_REFUSED Fetch 3ms - http://127.0.0.1:9/x
```

- The header line gives the number of requests in the output, `dropped`, and `captureSince` in UTC (D-101).
- The second line shows only on the first read of a capture, as in section 2.4.
- The line `page: <url>` comes before the first request, and before each request whose `pageUrl` differs from the request before it (D-102).
- The output cap is 40000 characters. The truncation marker tells the agent to use a smaller `limit`, a `urlPattern`, or a smaller `maxBodyBytes`.

### 3.4 Network idle (used by `navigate`)

`observe.ts` keeps an in-flight count per tab: +1 on `requestWillBeSent` (not redirects), -1 on `loadingFinished` or `loadingFailed`. TSD-04 section 10 uses it for `networkidle`. WebSocket and EventSource connections are excluded, because they never finish.

Implementation rules:

- The count is a set of open requests by `requestId`. A redirect hop keeps the `requestId`, so it adds nothing. An end event for an unknown `requestId` changes nothing.
- The count does not use the buffer. A dropped entry or a `clear` does not change it.
- The count includes data URLs and requests from extensions, which the buffer ignores. These requests also end with `loadingFinished` or `loadingFailed`.
- An iframe document request (section 3.1) leaves the count when its response arrives (D-108). The document request of a cross-site iframe gets no `loadingFinished` in the tab session, so it would keep the count above 0. The other requests of an iframe count until they end. While the main frame id is unknown, an iframe document request counts until it ends. When the main frame id becomes known, the count can change.
- A main-frame `Page.frameNavigated` removes each request whose `loaderId` differs from the `loaderId` of the new document. Chrome does not always send an end event for a request of the old document. The requests of the new document keep their place, also when they arrive before `Page.frameNavigated`.
- The end of the debugger session deletes the count, with the buffers.
- `whenNetworkIdle(tabId, quietMs, onIdle)` calls `onIdle` after the count was 0 for `quietMs`. A change of the count starts the time again.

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
| OB-12 | Entries of an isolated-world context and of a `chrome-extension:` origin are dropped, also without a stack. After `executionContextDestroyed` and `executionContextsCleared`, entries of those ids stay | Unit |
| OB-13 | Entries whose stack frames, or whose `url` without a stack, all start with `chrome-extension:` are dropped. An entry with a page frame on the stack, or with no frames and no `url`, stays | Unit |
| OB-14 | A second extension logs and throws from its content script, also in a listener that the page calls, and from a main-world `chrome-extension:` script. None of these entries appear, also on a first read that gets them from the replay. The page entries appear | E2E |
| OB-15 | A request whose initiator stack has only `chrome-extension:` frames is dropped. A request with a page frame on the initiator stack stays, also with the extension frame on top (a `fetch` wrapper) or with a `chrome-extension:` `initiator.url`. A request from a `parser` initiator with no URL stays | Unit |
