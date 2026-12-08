# TSD-01: Bridge protocol, authentication, and takeover

Parent: [SDD](../SDD.md) · Decisions: D-001, D-002, D-008, D-018, D-040, D-107, D-148, D-149, D-152, D-155, D-156, D-159

## 1. Transport

| Item | Value |
|---|---|
| Transport | WebSocket (RFC 6455), text frames, UTF-8 JSON |
| Server | `ws` 8.x in `packages/mcp-server` |
| Client | Browser `WebSocket` in the extension service worker |
| URL | `ws://127.0.0.1:<port>/` (extension); `ws://127.0.0.1:<port>/` (control connections from other servers) |
| Max message | 64 MiB (`maxPayload`). Screenshots and uploads are base64 in JSON. |
| Compression | Off (`perMessageDeflate: false`). Localhost does not need it, and JPEG/PNG do not compress. |

## 2. Handshake and authentication

### 2.1 Subprotocols

| Role | `Sec-WebSocket-Protocol` offered | Server selects |
|---|---|---|
| Extension | `local-chrome-mcp.v1, lcm-auth.<ts>.<nonce>.<mac>` | `local-chrome-mcp.v1` |
| Control (another server) | `local-chrome-mcp.control.v1, lcm-auth.<ts>.<nonce>.<mac>` | `local-chrome-mcp.control.v1` |

The auth subprotocol proves that the client knows the token, without sending the token (D-040):

| Part | Value |
|---|---|
| `ts` | Unix time in seconds, decimal |
| `nonce` | 16 random bytes, base64url, no padding (22 characters). A new nonce for each connection attempt. |
| `mac` | HMAC-SHA256, base64url, no padding (43 characters). Key: the UTF-8 bytes of the 43-character token. Message: `lcm-client\|<role subprotocol>\|<ts>\|<nonce>`. |

- All parts use only RFC 7230 `tchar` characters (check in BP-11).
- The server must never echo the auth subprotocol back. `ws` selects the first offered subprotocol by default, so the server passes an explicit `handleProtocols` that returns only the role subprotocol. If no role subprotocol is offered, the upgrade fails (Chrome also fails a connection when the server selects none).
- Token format: 32 random bytes, base64url, no padding (43 characters).

### 2.2 Server checks (in `verifyClient`, before upgrade)

| Check | Failure response |
|---|---|
| Exactly one well-formed `lcm-auth.` subprotocol | HTTP 401 |
| Exactly one known role subprotocol | HTTP 400 |
| `ts` within 120 s of the server clock | HTTP 401 |
| `nonce` not used in an accepted handshake in the last 300 s (replay cache) | HTTP 401 |
| `mac` equal to the expected value, compared with `crypto.timingSafeEqual` | HTTP 401 |
| Extension role: `Origin` starts with `chrome-extension://`. If `LOCAL_CHROME_MCP_EXTENSION_ID` is set, the Origin must equal `chrome-extension://<id>`. | HTTP 403 |
| Control role: no `Origin` header (Node clients send none) | HTTP 403 |

- The server adds a nonce to the replay cache only after the `mac` check passes, so failed attempts cannot fill the cache. Entries expire after 300 s.
- The server keeps the nonce of each accepted connection for the `serverProof` (section 2.3).
- `lcm-token.<token>` and `Authorization: Bearer` are not accepted (D-040).

The logger never prints the `Sec-WebSocket-Protocol` or `Authorization` header values.

### 2.3 Application handshake

After the socket opens, the extension sends `hello`. The extension stores `imageTier` from the result in `chrome.storage.session` and uses it for all coordinate conversion (TSD-06 section 1). The server ignores all other extension messages until `hello` succeeds.

The server proves that it knows the token (D-040). The `hello` result carries `serverProof`: HMAC-SHA256 with the token as the key over `lcm-server|<nonce>`, base64url without padding, where `<nonce>` is the nonce from the auth subprotocol of this connection.

- The extension computes the expected value with WebCrypto and compares it.
- Until the proof checks out, the extension runs no server request and does not show `ON`.
- A request that arrives before the `hello` result gets -32600 "Hello is not complete".
- A request that arrives after the `hello` result, during the proof check, waits for the check (D-090). If the proof checks out, the request runs. If not, the request gets no answer.
- On a wrong or missing proof, the extension closes the socket with 1008, sets the last error to "The server failed authentication: check the token", and reconnects with the backoff.

```jsonc
// extension → server
{"jsonrpc":"2.0","id":1,"method":"hello","params":{
  "protocolVersion":1,"extensionVersion":"0.1.0",
  "chromeVersion":"131.0.6778.86","platform":"mac"}}
// server → extension
{"jsonrpc":"2.0","id":1,"result":{
  "protocolVersion":1,"serverVersion":"0.1.0","sessionLabel":"claude-code chrome-mcp#4127",
  "sessionId":"<22 base64url characters>","imageTier":"standard",
  "serverProof":"<43 base64url characters>"}}
```

`sessionId` identifies the server process (D-149):

- The server makes it once at process start: 16 random bytes, base64url, no padding (22 characters).
- The value does not change while the process runs. A reconnect of the extension and a takeover back to this server send the same value.
- The extension keeps the Allow Once hosts and the denied hosts with this value (TSD-04 section 6.4). A `hello` result with a different value removes them.
- `sessionLabel` is not unique, so it is not a key. The popup shows it.

If the protocol versions differ, the server closes the socket with 4002. The popup shows "Protocol mismatch: rebuild the extension or the server". Tool calls fail with `PROTOCOL_MISMATCH` until a compatible extension connects.

## 3. Message envelopes

JSON-RPC 2.0. Both sides can send requests and notifications. Zod schemas live in `packages/shared/src/protocol.ts`.

```ts
type Request      = { jsonrpc: "2.0"; id: number; method: string; params?: unknown };
type Notification = { jsonrpc: "2.0"; method: string; params?: unknown };
type Success      = { jsonrpc: "2.0"; id: number; result: unknown };
type Failure      = { jsonrpc: "2.0"; id: number; error: { code: number; message: string; data?: { code: ErrorCode; hint?: string } } };
```

- Each side numbers its own request ids from 1 per connection.
- `error.code` uses JSON-RPC numbers: -32700 parse, -32600 invalid request, -32601 method not found, -32602 invalid params, -32000 application error.
- For -32000, `error.data.code` holds the `ErrorCode` from the SDD error model.
- The receiver validates `params` with the method's zod schema. A failure returns -32602 with the zod issues in `message`.

## 4. Heartbeat

| Item | Value |
|---|---|
| Extension sends | Notification `ping` every 20 s while connected |
| Server replies | Notification `pong` |
| Server idle limit | No message from the extension for 60 s: the server closes with 4000 |
| Extension idle limit | No `pong` for 45 s: the extension closes and reconnects |

App-level messages are necessary. WebSocket control frames (ping/pong) do not reset the MV3 service worker idle timer, but data messages do (Chrome ≥ 116).

## 5. Methods

### 5.1 Extension → server

| Method | Kind | Purpose |
|---|---|---|
| `hello` | request | Version exchange (2.3) |
| `ping` | notification | Heartbeat |
| `approval.waitStarted` | notification | A gated request waits for an approval (section 9.1). Params: `requestId` (the id of the server request), `tabId`, `host`. |
| `approval.waitStopped` | notification | The approval wait of that request stopped. Params: `requestId`, `tabId`. |

### 5.2 Server → extension

All requests carry `tabId` where they act on a tab. The extension applies the permission gate (TSD-04 section 6) before it runs any method marked "gated". If a dialog opened during a gated call, the result is `{ dialog: { type, message, defaultPrompt? } }` and has no other fields (D-026). If a file chooser opened, the result is `{ fileChooser: { note } }`. `InterruptionSchema` in `packages/shared/src/methods.ts` defines both shapes (TSD-04 section 8).

| Method | Gated | Params (summary) | Result (summary) | Default timeout |
|---|---|---|---|---|
| `tabs.context` | no | `createIfEmpty` | `groupId`, `windowId` (both null if no group exists), `tabs[]` (`tabId`, `title`, `url`, `active`) | 10 s |
| `tabs.create` | allowlist on `url` | `url?`, `active?` | `groupId`, `windowId`, `tab` | 10 s |
| `tabs.close` | yes, no URL checks (allowed while a dialog is open) | `tabId` | `url` (the URL of the tab before it closed) | 5 s |
| `tabs.navigate` | yes, allowlist on target `url` | `tabId`, `url` (URL or `back`/`forward`/`reload`), `waitUntil`, `timeoutMs` | `url`, `title`, `waited`, `tabId` (new id if the tab was replaced), `error?` (D-049) | `timeoutMs` + 2 s |
| `window.resize` | yes | `tabId`, `width`, `height` | `windowId`, `width`, `height`, `viewportWidth?`, `viewportHeight?` | 5 s |
| `page.read` | yes | `tabId`, `filter`, `depth`, `refId?`, `maxChars` | `text`, `refCount`, `truncated` | 15 s |
| `page.find` | yes | `tabId`, `query`, `limit` | `matches[]` | 15 s |
| `page.text` | yes | `tabId`, `maxChars` | `title`, `url`, `text`, `source`, `truncated` | 15 s |
| `page.formInput` | yes | `tabId`, `ref`, `value` | `description`, `finalValue` | 10 s |
| `page.upload` | yes | `tabId`, `ref` or `coordinate` (screenshot px), `files[]` (`name`, `mimeType`, `base64`) | `target`, `fileCount`, `mode` (`input` or `drop`), `warning?` | 20 s |
| `upload.path` | yes | `tabId`, `ref`, `path` (host path, CDP) | `target` | 10 s |
| `js.evaluate` | yes | `tabId`, `code`, `timeoutMs` | `type` and `value`, or `exception` | `timeoutMs` + 2 s |
| `input.mouse` | yes | `tabId`, `action`, `coordinate` or `ref`, `modifiers` | `x`, `y`, `target?`, `warning?` | 10 s |
| `input.drag` | yes | `tabId`, `from`, `to`, `modifiers` | `mode` (`mouse` or `dnd`) | 10 s |
| `input.type` | yes | `tabId`, `text` | `length`, `warning?` | 15 s |
| `input.key` | yes | `tabId`, `keys`, `repeat` | `pressed[]` | 10 s |
| `input.scroll` | yes | `tabId`, `coordinate?`, `direction`, `amount` | `x`, `y`, `scrollX`, `scrollY` | 5 s |
| `input.scrollTo` | yes | `tabId`, `ref` | `rect` | 5 s |
| `dialog.handle` | yes (allowed while a dialog is open) | `tabId`, `accept`, `text?` | `type`, `message` | 5 s |
| `capture.screenshot` | yes (allowed while a dialog is open) | `tabId`, `format`, `quality`, `tier` or `maxEdge`, `imageScale?` (0.1-1) | `base64`, `mimeType`, `width`, `height`, `scale`, `scaled?` (`base64`, `mimeType`, `width`, `height`; only if `imageScale` is below 1, D-161) | 10 s |
| `capture.zoom` | yes | `tabId`, `region`, `format`, `quality`, `imageScale?` (0.1-1) | `base64`, `mimeType`, `width`, `height`, `scaled?` (as for `capture.screenshot`) | 10 s |
| `console.read` | yes | `tabId`, `pattern?`, `onlyErrors`, `limit`, `clear` | `entries[]`, `dropped`, `captureSince` | 5 s |
| `network.read` | yes | `tabId`, `urlPattern?`, `limit`, `clear`, `includeBodies`, `maxBodyBytes` | `requests[]`, `dropped`, `captureSince` | 20 s |
| `plan.set` | no | `plan` | `blockedDomains[]` | 5 s |

The default timeout does not include the time of an approval wait on the tab of the request (section 9.1, D-152). For `tabs.create`, the tab is the new tab of the request.

Server → extension notifications:

| Method | Params | Purpose |
|---|---|---|
| `pong` | none | Heartbeat (section 4) |
| `request.cancel` | `requestId` | The MCP client cancelled the tool call of this server request (section 9.2, D-148). |

Field-level schemas live in `packages/shared/src/methods.ts`. Tool-level semantics are in [TSD-02](TSD-02-tool-catalog.md).

### 5.3 Control role (server → server)

| Method | Params | Result |
|---|---|---|
| `bridge.release` | `{ requesterLabel: string }` | `{ released: true, previousLabel: string, serverProof: string }` |

A control connection accepts only this method. Other methods get -32601. It closes after the response. A control connection that sends nothing for 5 s is closed. A server that has already released the port answers `bridge.release` with the application error `not the owner` (D-043). A control message has at most 4096 bytes: the requester sets this limit on its socket, and the holder closes a control connection with 1009 when its first message is larger. `requesterLabel` has at most 256 characters; the holder cuts it to 100 bytes before it logs it or puts it in the 4001 reason. `serverProof` is computed as in section 2.3 with the nonce of the control connection. The requester checks it before it treats the port as released.

## 6. Close codes

| Code | Sender | Meaning | Extension reaction |
|---|---|---|---|
| 1000 | either | Normal close (server shutdown) | Backoff reconnect |
| 4000 | server | Heartbeat timeout | Backoff reconnect |
| 4001 | server | Takeover. Reason is JSON `{"newOwner":"<label>"}`, truncated so the reason is at most 123 bytes (WebSocket limit). | Fast reconnect: every 250 ms for 5 s, then backoff |
| 4002 | server | Protocol version mismatch | Stop. Show the error in the popup. Retry when settings change, on the next 30 s alarm, on a worker start (an alarm wake starts the worker), or when the popup opens. |
| 4003 | server | Replaced by a newer extension connection | Only from a socket whose server passed the `serverProof` check; a 4003 from any other socket is a normal close with backoff (D-042). Then: stop. Show "Another browser profile connected". Do not reconnect from the alarm, on a worker start, or when the popup opens. Reconnect only on a settings change or the popup "Save and reconnect" button, so two profiles do not replace each other every 30 s. |

## 7. Reconnect policy (extension)

- Backoff delays: 0.5 s, 1 s, 2 s, 4 s, 8 s, 16 s, 30 s, then 30 s. Each delay gets ±20% random jitter.
- The backoff resets after a successful `hello`.
- A popup open, a settings change, or an alarm while disconnected triggers an immediate attempt.
- HTTP 401 or 403 during the upgrade: the browser reports only a close with code 1006. The extension cannot read the status, so after 3 failures, the popup shows "Cannot connect: check the port, the token, and the VS Code port forward".
  - A failure is a close before `open`, an attempt that ends at the connect deadline, or a socket or auth subprotocol that the extension cannot create.
  - A verified `hello` result resets the count (D-109). A settings change also resets it. An `open` does not reset it.
  - In the 5 s fast reconnect window after 4001 (section 6), the popup does not show the hint.
- Connect deadline (D-107): if the extension has not verified the `hello` result of a socket within 10 s after `new WebSocket`, it closes the socket with 1000. The attempt counts as a failure for the popup hint, also when the socket opened (D-109), and the backoff continues. The 10 s value is an estimate.
  - The deadline includes the `serverProof` check (D-090). A request that waits for that check gets no answer when the deadline closes the socket.
  - The deadline is longer than the 5 s fast reconnect window after 4001 (section 6). An attempt that hangs in that window thus ends after the window, and the next delay is a backoff step.
  - While an attempt exists, the alarm, the backoff timer, and a popup open do not start another attempt. These events end an attempt: a close, the deadline, a settings change (it closes the socket and starts a new attempt at once), a failed `serverProof` check (1008), a `hello` error, and an invalid `hello` result.
- Not verified: the VS Code host port forward accepts each connection on the host. When no server listens in the container, it can keep the browser socket open with no reply. Chrome then keeps the WebSocket in the connecting state, so the deadline is necessary (B-112). A stand-in forward in BP-18 does this.

## 8. Ownership and takeover (server)

States: `owner`, `nonOwner`, `acquiring`.

```
start ── try bind ──┬─ ok ───────────────► owner
                    └─ EADDRINUSE ───────► nonOwner
nonOwner ── tool call ──► acquiring
acquiring:
  1. connect control role, send bridge.release (timeout 2 s)
     ├─ released ──► retry bind every 100 ms for 2 s ─┬─ ok ──► owner
     │                                                 └─ fail ─► step 1 once more (another server
     │                                                            may have won the race), then
     │                                                            nonOwner, PORT_IN_USE
     ├─ HTTP 401 ──► nonOwner, TOKEN_MISMATCH
     ├─ connect refused (port now free), "not the owner", HTTP 503 or 426,
     │  ECONNRESET, or close 1000 with no reply (D-043) ──► go to step "retry bind"
     └─ other failure / timeout ──► nonOwner, PORT_IN_USE
owner ── receives bridge.release ──► close listener, close extension socket 4001,
                                     reject pending requests with BRIDGE_TAKEN_OVER,
                                     reply ──► nonOwner
```

- After it becomes `owner`, the tool call waits up to `LOCAL_CHROME_MCP_CONNECT_GRACE_MS` for the extension `hello`.
- Concurrent tool calls in one server share one `acquiring` promise.
- The owner closes the listener before it replies, so the port is free when the requester reads the reply.
- A `not the owner` reply, HTTP 503 or 426, ECONNRESET during the upgrade, or a close 1000 with no reply mean that the holder released the port a moment ago, or is releasing it. The requester goes to the bind retries (D-043). Two servers that call tools at the same moment then do not get `PORT_IN_USE` (BP-13). A holder that is not a local-chrome-mcp server ends in `PORT_IN_USE` after at most about 8 s (two rounds of release timeout plus bind window).
- A release result with a wrong `serverProof` means the holder is not a local-chrome-mcp server with this token: `PORT_IN_USE`.
- An `owner` does not release the port on its own while it runs. It releases on `bridge.release`, on stdin close, or on `SIGTERM`/`SIGINT`.

## 9. Request handling (server)

- Pending map: `id → { resolve, reject, timer, method }`.
- On socket close, all pending requests reject with `NOT_CONNECTED` (or `BRIDGE_TAKEN_OVER` for 4001).
- A tool call made while the extension is disconnected waits up to the connect grace period, then fails with `NOT_CONNECTED`.
- Requests are not retried automatically. Input actions are not idempotent.
- The server counts the bridge as ready when it sends the `hello` result. The extension holds the requests that arrive during its `serverProof` check (section 2.3, D-090).
- The extension runs gated requests for one tab in arrival order (D-034, TSD-04 section 2). The server may send requests for one tab in parallel.
- The default timeouts in section 5.2 are constants in `packages/shared`. The extension uses them as deadlines from the arrival of a request: a gated request that starts after its deadline fails with `TIMEOUT` and does not run (D-051). The time of an approval wait on the tab does not count (section 9.1, D-152).

### 9.1 Approval wait

A gated request waits for an approval if the allowlist does not match its host (TSD-04 section 6.4, D-148). The wait has no time limit (D-151).

- When the wait starts, the extension sends `approval.waitStarted` with the request id, the tab, and the host. When the wait stops, it sends `approval.waitStopped`.
- An approval wait exists on a tab from `approval.waitStarted` until the `approval.waitStopped` of the same request.
- While a tab has an approval wait, the server stops the clock of each pending gated request on the tab. This includes the waiting request and requests that the server sends during the wait.
- After the last wait on the tab stops, each clock continues with the time that remained.
- The extension stops its own deadlines (D-051) for the same requests in the same way (TSD-04 section 2).
- On a socket close, all approval waits of that socket end. The pending requests reject as in the rules above.

Progress messages (D-152):

- While the clock of a request is stopped, the server sends MCP `notifications/progress` on the tool call of that request. This includes requests in the queue behind the waiting request (D-156).
- The server sends the first message when the wait starts, then one message each 60 s. The 60 s interval is an estimate.
- The server sends progress messages only if the tool call has a `progressToken` in `_meta`.
- Params: `progressToken`, `progress` (the number of the message: 1, 2, 3, and so on), and `message`.
- `message`: `Waiting for the user to answer the approval prompt for <host> in Chrome.`
- The messages reset the Claude Code idle limit of 30 minutes. Claude Code does not show the text (D-146).

### 9.2 Cancel

- The MCP client can send `notifications/cancelled` for a tool call. The server then removes each pending bridge request of that tool call. For each one, it sends `request.cancel` with the request id.
- If the request waits for an approval, the extension stops the wait and sends `approval.waitStopped`. The request gets no response. The approval prompt stays open (D-148).
- A request that waits in the tab queue (D-034) leaves the queue and does not run (D-155).
- A request that waits for an approval stops the wait (TSD-04 section 6.4).
- A request that runs continues to its end. The extension sends no response for it (D-155).
- The extension ignores `request.cancel` for an unknown request id. It looks for the id only in the requests of the socket that sent the cancel. A request of an earlier socket can have the same id.
- A response that arrives after the cancel is dropped and logged at debug level, as for a timeout (BP-5).
- Claude Code sends `notifications/cancelled` at its total time limit for a tool call (D-146). The same rules then apply.

## 10. Test cases

| ID | Case | Expected |
|---|---|---|
| BP-1 | Correct token in subprotocol | Open. Selected protocol is `local-chrome-mcp.v1`. |
| BP-2 | Wrong or missing token | HTTP 401. No `connection` event on the server. |
| BP-3 | Origin `https://evil.example` with a correct token | HTTP 403 |
| BP-4 | Extension id pin set, other extension id | HTTP 403 |
| BP-5 | Request with no response before timeout | Rejects with `TIMEOUT`. A late response is dropped and logged at debug level. |
| BP-6 | Second extension connection | First closes with 4003 |
| BP-7 | No ping for 60 s | Server closes with 4000 |
| BP-8 | Two server processes, B calls a tool | A releases, B owns, fake extension reconnects to B within 1.5 s |
| BP-9 | Port held by a plain HTTP server | B fails with `PORT_IN_USE` |
| BP-10 | Token string appears in any log line at `debug` level | Never |
| BP-11 | Client offers the subprotocols in either order: role first (as the extension does) and `lcm-auth.` first. Token, nonce, and mac contain `-` and `_`. | Open. Selected protocol is `local-chrome-mcp.v1`, never the auth subprotocol. |
| BP-12 | Session label of 300 bytes, takeover | Close reason is at most 123 bytes. Extension parses it. |
| BP-13 | Three servers, two call tools at the same moment | Both calls finish. One may get `BRIDGE_TAKEN_OVER`. Neither gets `PORT_IN_USE`. |
| BP-14 | Server B with a different token calls a tool while A holds the port | B's call fails with `TOKEN_MISMATCH`. A keeps the extension. |
| BP-15 | Fake extension sends `hello` with `protocolVersion: 2` | Socket closes with 4002. A tool call returns `PROTOCOL_MISMATCH`. |
| BP-16 | Auth proofs: the same auth subprotocol twice; `ts` 121 s old; a `mac` made with another token; a raw `lcm-token.<token>`; an `Authorization: Bearer <token>` header | Each gets HTTP 401. The first use of a valid proof opens. The `hello` result has a `serverProof` that matches section 2.3. |
| BP-17 | Extension against a fake server that does not know the token: the `hello` result has a wrong or missing `serverProof`, and the fake server sends a request | The extension runs no handler, gives the request no answer, closes with 1008, does not show `ON`, and sets the last error. With a correct `serverProof`, a request sent directly after the `hello` result runs (D-090). Unit test with a fake socket. |
| BP-18 | The extension connects through a forward that keeps the socket open when the target port refuses. The server stops, the next attempt hangs, and a new server binds the port. | The hung attempt closes at the 10 s deadline. The next attempt starts at least 10 s and at most 10 s plus the second backoff step (1 s, +20% jitter) after the hung attempt, and connects. The E2E test (`e2e/reconnect.spec.ts`) measures the attempt starts as the accept times in the forward. It adds 1 s for scheduling (an estimate): browser timers fire no earlier than their delay, but can fire late in a loaded service worker. Without the deadline, no next attempt starts. Unit tests with fake timers check the exact deadline. |
| BP-19 | Two `hello` results from one server process, with a reconnect between them; then a `hello` result from a second process | The first two have the same `sessionId`, 22 base64url characters. The second process sends a different value. |
| BP-20 | A gated request on tab T, then `approval.waitStarted` for T for a time longer than the default timeout, then `approval.waitStopped` | No `TIMEOUT` during the wait. A second gated request on T, sent during the wait, also gets no `TIMEOUT`. After the stop, each request gets `TIMEOUT` only when its remaining time ends. Unit test with fake timers. |
| BP-21 | A tool call with a `progressToken` waits for an approval | The client gets a progress message at the start of the wait, then one each 60 s. `progress` is 1, 2, 3. `message` has the host. A tool call without a `progressToken` gets none. Unit test with fake timers; one E2E case for the first message. |
| BP-22 | The MCP client cancels a tool call that waits for an approval | The server sends `request.cancel` with the request id. The extension stops the wait and sends `approval.waitStopped`. The approval prompt stays open. |
