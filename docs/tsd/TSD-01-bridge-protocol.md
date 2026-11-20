# TSD-01: Bridge protocol, authentication, and takeover

Parent: [SDD](../SDD.md) · Decisions: D-001, D-002, D-003, D-008, D-018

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
| Extension | `local-browser-mcp.v1, lbm-token.<token>` | `local-browser-mcp.v1` |
| Control (another server) | `local-browser-mcp.control.v1, lbm-token.<token>` | `local-browser-mcp.control.v1` |

- The server must never echo the token subprotocol back. `ws` selects the first offered subprotocol by default, so the server passes an explicit `handleProtocols` that returns only the role subprotocol. If no role subprotocol is offered, the upgrade fails (Chrome also fails a connection when the server selects none).
- Non-browser clients can send `Authorization: Bearer <token>` instead of `lbm-token.<token>`.
- Token format: 32 random bytes, base64url, no padding (43 characters). All base64url characters are valid in a subprotocol token (RFC 7230 `tchar`; check in BP-11).

### 2.2 Server checks (in `verifyClient`, before upgrade)

| Check | Failure response |
|---|---|
| Token present in subprotocol or header | HTTP 401 |
| Token equal to `LOCAL_BROWSER_MCP_TOKEN`: compare `sha256(a)` and `sha256(b)` with `crypto.timingSafeEqual` | HTTP 401 |
| Exactly one known role subprotocol | HTTP 400 |
| Extension role: `Origin` starts with `chrome-extension://`. If `LOCAL_BROWSER_MCP_EXTENSION_ID` is set, the Origin must equal `chrome-extension://<id>`. | HTTP 403 |
| Control role: no `Origin` header (Node clients send none) | HTTP 403 |

The logger never prints the `Sec-WebSocket-Protocol` or `Authorization` header values.

### 2.3 Application handshake

After the socket opens, the extension sends `hello`. The extension stores `imageTier` from the result in `chrome.storage.session` and uses it for all coordinate conversion (TSD-06 section 1). The server ignores all other extension messages until `hello` succeeds.

```jsonc
// extension → server
{"jsonrpc":"2.0","id":1,"method":"hello","params":{
  "protocolVersion":1,"extensionVersion":"0.1.0",
  "chromeVersion":"131.0.6778.86","platform":"mac"}}
// server → extension
{"jsonrpc":"2.0","id":1,"result":{
  "protocolVersion":1,"serverVersion":"0.1.0","sessionLabel":"claude-code chrome-mcp#4127",
  "imageTier":"standard"}}
```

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

### 5.2 Server → extension

All requests carry `tabId` where they act on a tab. The extension applies the permission gate (TSD-04 section 6) before it runs any method marked "gated". Any gated method can return `dialog: { type, message, defaultPrompt }` in its result if a dialog opened during the call (D-026).

| Method | Gated | Params (summary) | Result (summary) | Default timeout |
|---|---|---|---|---|
| `tabs.context` | no | `createIfEmpty` | `groupId`, `windowId` (both null if no group exists), `tabs[]` (`tabId`, `title`, `url`, `active`) | 10 s |
| `tabs.create` | allowlist on `url` | `url?`, `active?` | `groupId`, `windowId`, `tab` | 10 s |
| `tabs.navigate` | yes, allowlist on target `url` | `tabId`, `url` (URL or `back`/`forward`/`reload`), `waitUntil`, `timeoutMs` | `url`, `title`, `waited`, `tabId` (new id if the tab was replaced), `dialog?` | `timeoutMs` + 2 s |
| `window.resize` | yes | `tabId`, `width`, `height` | `windowId`, `width`, `height` | 5 s |
| `page.read` | yes | `tabId`, `filter`, `depth`, `refId?`, `maxChars` | `text`, `refCount`, `truncated` | 15 s |
| `page.find` | yes | `tabId`, `query`, `limit` | `matches[]` | 15 s |
| `page.text` | yes | `tabId`, `maxChars` | `title`, `url`, `text`, `source`, `truncated` | 15 s |
| `page.formInput` | yes | `tabId`, `ref`, `value` | `description`, `finalValue` | 10 s |
| `page.upload` | yes | `tabId`, `ref` or `coordinate`, `files[]` (`name`, `mimeType`, `base64`) | `target`, `fileCount` | 20 s |
| `upload.path` | yes | `tabId`, `ref`, `path` (host path, CDP) | `target` | 10 s |
| `js.evaluate` | yes | `tabId`, `code`, `timeoutMs` | `type`, `value`, `exception?` | `timeoutMs` + 2 s |
| `input.mouse` | yes | `tabId`, `action`, `coordinate` or `ref`, `modifiers` | `x`, `y`, `target?` | 10 s |
| `input.drag` | yes | `tabId`, `from`, `to`, `modifiers` | `mode` (`mouse` or `dnd`) | 10 s |
| `input.type` | yes | `tabId`, `text` | `length` | 15 s |
| `input.key` | yes | `tabId`, `keys`, `repeat` | `pressed[]` | 10 s |
| `input.scroll` | yes | `tabId`, `coordinate?`, `direction`, `amount` | `scrollX`, `scrollY` | 5 s |
| `input.scrollTo` | yes | `tabId`, `ref` | `rect` | 5 s |
| `dialog.handle` | yes (allowed while a dialog is open) | `tabId`, `accept`, `text?` | `type`, `message` | 5 s |
| `capture.screenshot` | yes (allowed while a dialog is open) | `tabId`, `format`, `quality`, `tier` or `maxEdge` | `base64`, `mimeType`, `width`, `height`, `scale` | 10 s |
| `capture.zoom` | yes | `tabId`, `region`, `format`, `quality` | `base64`, `mimeType`, `width`, `height` | 10 s |
| `console.read` | yes | `tabId`, `pattern?`, `onlyErrors`, `limit`, `clear` | `entries[]`, `dropped`, `captureSince` | 5 s |
| `network.read` | yes | `tabId`, `urlPattern?`, `limit`, `clear`, `includeBodies`, `maxBodyBytes` | `requests[]`, `dropped`, `captureSince` | 20 s |
| `shortcuts.list` | no | none | `shortcuts[]` (summary) | 5 s |
| `shortcuts.get` | no | `id` | `shortcut` | 5 s |
| `shortcuts.save` | no | `shortcut` or `{id, delete: true}` (the server translates the tool's `deleteId`) | `id` | 5 s |
| `plan.set` | no | `plan` | `blockedDomains[]` | 5 s |

Field-level schemas live in `packages/shared/src/methods.ts`. Tool-level semantics are in [TSD-02](TSD-02-tool-catalog.md).

### 5.3 Control role (server → server)

| Method | Params | Result |
|---|---|---|
| `bridge.release` | `{ requesterLabel: string }` | `{ released: true, previousLabel: string }` |

A control connection accepts only this method. It closes after the response.

## 6. Close codes

| Code | Sender | Meaning | Extension reaction |
|---|---|---|---|
| 1000 | either | Normal close (server shutdown) | Backoff reconnect |
| 4000 | server | Heartbeat timeout | Backoff reconnect |
| 4001 | server | Takeover. Reason is JSON `{"newOwner":"<label>"}`, truncated so the reason is at most 123 bytes (WebSocket limit). | Fast reconnect: every 250 ms for 5 s, then backoff |
| 4002 | server | Protocol version mismatch | Stop. Show the error in the popup. Retry only when settings change or on the next 30 s alarm. |
| 4003 | server | Replaced by a newer extension connection | Stop. Show "Another browser profile connected". Do not reconnect from the alarm. Reconnect only on a settings change or a popup action, so two profiles do not replace each other every 30 s. |

## 7. Reconnect policy (extension)

- Backoff delays: 0.5 s, 1 s, 2 s, 4 s, 8 s, 16 s, 30 s, then 30 s. Each delay gets ±20% random jitter.
- The backoff resets after a successful `hello`.
- A popup open, a settings change, or an alarm while disconnected triggers an immediate attempt.
- HTTP 401 or 403 during the upgrade: the browser reports only a close with code 1006. The extension cannot read the status, so after 3 consecutive failures before `open`, the popup shows "Cannot connect: check the port, the token, and the VS Code port forward".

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
     └─ connect refused (port now free) ──► go to step "retry bind"
     └─ other failure / timeout ──► nonOwner, PORT_IN_USE
owner ── receives bridge.release ──► reply, close extension socket 4001,
                                     reject pending requests with BRIDGE_TAKEN_OVER,
                                     close listener ──► nonOwner
```

- After it becomes `owner`, the tool call waits up to `LOCAL_BROWSER_MCP_CONNECT_GRACE_MS` for the extension `hello`.
- Concurrent tool calls in one server share one `acquiring` promise.
- An `owner` does not release the port on its own while it runs. It releases on `bridge.release`, on stdin close, or on `SIGTERM`/`SIGINT`.

## 9. Request handling (server)

- Pending map: `id → { resolve, reject, timer, method }`.
- On socket close, all pending requests reject with `NOT_CONNECTED` (or `BRIDGE_TAKEN_OVER` for 4001).
- A tool call made while the extension is disconnected waits up to the connect grace period, then fails with `NOT_CONNECTED`.
- Requests are not retried automatically. Input actions are not idempotent.
- The extension runs gated requests for one tab in arrival order (D-034, TSD-04 section 2). The server may send requests for one tab in parallel.

## 10. Test cases

| ID | Case | Expected |
|---|---|---|
| BP-1 | Correct token in subprotocol | Open. Selected protocol is `local-browser-mcp.v1`. |
| BP-2 | Wrong or missing token | HTTP 401. No `connection` event on the server. |
| BP-3 | Origin `https://evil.example` with a correct token | HTTP 403 |
| BP-4 | Extension id pin set, other extension id | HTTP 403 |
| BP-5 | Request with no response before timeout | Rejects with `TIMEOUT`. A late response is dropped and logged at debug level. |
| BP-6 | Second extension connection | First closes with 4003 |
| BP-7 | No ping for 60 s | Server closes with 4000 |
| BP-8 | Two server processes, B calls a tool | A releases, B owns, fake extension reconnects to B within 1.5 s |
| BP-9 | Port held by a plain HTTP server | B fails with `PORT_IN_USE` |
| BP-10 | Token string appears in any log line at `debug` level | Never |
| BP-11 | Client offers `lbm-token.<token>` first, then `local-browser-mcp.v1`. Token contains `-` and `_`. | Open. Selected protocol is `local-browser-mcp.v1`, never the token. |
| BP-12 | Session label of 300 bytes, takeover | Close reason is at most 123 bytes. Extension parses it. |
| BP-13 | Three servers, two call tools at the same moment | Both calls finish. One may get `BRIDGE_TAKEN_OVER`. Neither gets `PORT_IN_USE`. |
| BP-14 | Server B with a different token calls a tool while A holds the port | B's call fails with `TOKEN_MISMATCH`. A keeps the extension. |
| BP-15 | Fake extension sends `hello` with `protocolVersion: 2` | Socket closes with 4002. A tool call returns `PROTOCOL_MISMATCH`. |
