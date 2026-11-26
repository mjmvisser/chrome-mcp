# TSD-03: MCP server

Parent: [SDD](../SDD.md) · Package: `packages/mcp-server` · Decisions: D-008, D-014, D-015, D-018, D-021, D-022, D-029

## 1. Dependencies

| Package | Use |
|---|---|
| `@modelcontextprotocol/server` `2.4.0` (SDK v2, exact pin) | MCP server and stdio transport (D-022) |
| `@modelcontextprotocol/client` `2.4.0` (SDK v2, dev, exact pin) | E2E and integration tests |
| `zod` `4.6.7` (exact pin) | Schemas. The SDK depends on `zod` `^4.2.0`, so npm installs one copy. Import from `"zod"`. |
| `ws` | Bridge server and control client |
| `gifenc` | GIF palette quantization and encoding |
| `jpeg-js`, `pngjs` | Decode frames to RGBA for GIF export and resize |
| `@local-chrome-mcp/shared` | Workspace package |

Section 3.1 gives the SDK class and method names. This document uses the names "MCP server", "stdio transport", and "register tool" for them. The server package does not depend on an HTTP framework, so stdio-only use needs no other packages.

Output: ESM, `target: node22`, `engines.node: ">=22"` (D-029), compiled with `tsc` to `dist/`. The entry file has a `#!/usr/bin/env node` line and is listed in `bin` as `local-chrome-mcp`.

## 2. Process lifecycle

1. Parse config (SDD section 8).
2. Load the token (D-021):
   1. If `LOCAL_CHROME_MCP_TOKEN` is set: it must match `^[A-Za-z0-9_-]{43}$`. Else the token is invalid. A value such as the literal text `${LOCAL_CHROME_MCP_TOKEN}` is invalid.
   2. Else read `<data dir>/token` and trim whitespace. Same format check.
   3. If the file does not exist: create the data directory, generate 32 random bytes, write them as base64url with mode 0600, and log `token created at <path>; run "npm run token" and paste it in the extension popup` to stderr.
   4. On any failure, the process still starts. Each tool that needs the bridge returns `CONFIG_INVALID_TOKEN` with the reason, so Claude can tell the user.
3. Create the MCP server (`name: "local-chrome-mcp"`, `version`). Register the 18 tools.
4. Connect the stdio transport.
5. Start `Ownership` (TSD-01 section 8). Try to bind.
6. Shut down when stdin ends, when the MCP transport closes, or on `SIGINT` or `SIGTERM`: close the extension socket with 1000, close the listener, exit 0 within 1 s.
   The transport closes on a stdin or stdout error without a stdin `end`. The server must shut down in this case too. Else the bridge listener keeps the process running.

The data directory default is computed from the location of `dist/index.js` (three levels up to the repository root, then `.local-chrome-mcp`). It does not depend on the working directory, because Claude Code can start the server from any directory.

Rules:

- **Never write to stdout** except through the transport. `console.log` is banned by a lint rule in this package. `log.ts` writes to stderr.
- Unhandled rejections are logged and do not exit the process.

## 3. Tool layer

### 3.1 Registration

Each tool is registered with its name, its description, and its `z.object` input schema from `shared/tools.ts`. The callback is `(args, mcpCtx) => dispatch(name, args, ctx)`, where `ctx.signal` is `mcpCtx.mcpReq.signal`.

SDK v2 names (`2.4.0`):

| Name in this document | SDK v2 |
|---|---|
| MCP server | `import { McpServer } from "@modelcontextprotocol/server"`; `new McpServer({ name, version })` |
| stdio transport | `import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"`; `await server.connect(new StdioServerTransport())`. The package root does not export it. |
| register tool | `server.registerTool(name, { description, inputSchema }, (args, mcpCtx) => CallToolResult)`. Pass the `z.object` as `inputSchema`. The overload that takes a raw shape is deprecated. Do not use it. |
| cancel signal | `mcpCtx.mcpReq.signal` (`AbortSignal`) |
| `clientInfo` (section 8) | `server.server.getClientVersion()` returns `{ name, version }` after `initialize`, else `undefined`. The SDK marks it deprecated for the 2026-07-28 protocol era. It works on stdio with the default `Client`. |
| test client | `import { Client } from "@modelcontextprotocol/client"`; `import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"`; `new StdioClientTransport({ command, args, env, stderr })` spawns the server. |

The SDK validates input against the schema. Invalid input gives a result with `isError: true` and the text `Input validation error: ...`. The handler is not called.

All 18 tools are registered from M1 (D-033). Each tool has a handler in `tools/handlers.ts`.

- `description` text lives next to the schema. It states the coordinate rules, the dialog rule, and the main errors, because the agent reads it.
- `dispatch(name, args, ctx)` is the one entry point. MCP calls and shortcut steps both use it.
- Rules that involve more than one field are checked at the start of each handler with a shared helper that returns `INVALID_ARGUMENT` (D-022).

### 3.2 Bridge need per tool

| `needsBridge` | Tools | Behavior |
|---|---|---|
| `never` | `computer` with `action: "wait"` | No token check, no ownership, no extension. |
| `optional` | `update_plan` | Does not take over. If this server is the owner and the extension is connected, it sends `plan.set`. Else it succeeds, and the output says the domain check did not run. |
| `always` | All other tools, including `gif_creator` (captures frames), `shortcuts_execute` (reads the definition), `shortcuts_list`, `shortcuts_save` | Token check, `ownership.ensure()`, wait for the extension. |

### 3.3 Dispatch pipeline

```
dispatch(name, args, ctx)
  ├─ cross-field checks           else INVALID_ARGUMENT
  ├─ needsBridge == never?        run handler, skip the rest
  ├─ needsBridge == always:
  │    ├─ token valid?            else CONFIG_INVALID_TOKEN
  │    ├─ ownership.ensure()      takeover if needed (TSD-01 §8)
  │    └─ bridge.waitReady(grace) else NOT_CONNECTED / PROTOCOL_MISMATCH
  ├─ handler(args, ctx)           zero or more bridge requests
  ├─ recorder.afterAction()       if name == "computer" and recording this tab
  └─ format(result)               CallToolResult
```

- Bridge errors map to `isError: true` results. Exceptions from code bugs map to `INTERNAL`, and the stack is logged.
- A bridge result that matches `InterruptionSchema` replaces the tool output. `dispatch` gives each handler a bridge that checks every result. A `dialog` result is formatted as `Dialog open: <type> "<message>"` plus the hint to use `handle_dialog`, and does not set `isError` (D-074). The message is a JSON string. A `fileChooser` result is formatted as its note, and does not set `isError`.
- `ctx` carries `depth` (shortcut nesting guard) and `signal` (cancel on MCP request cancel).

### 3.4 Output formatting

- Text uses compact single-line records (TSD-02 examples). There is no JSON in output unless the tool returns data from the page (`javascript_tool`).
- Each formatter applies its cap and appends the shared truncation marker (TSD-02 section 1).
- Screenshot and zoom results return `[ImageContent, TextContent]`.

## 4. Screenshot store

- LRU map of 50 entries: `imageId → { tabId, mimeType, base64, width, height, scale, createdAt }`.
- Ids: `img_<n>`, increasing per server process.
- `upload_image` reads from it. `gif_creator` does not: for a `screenshot` action, the recorder takes the image from the `computer` result.
- When an entry is evicted, a later use returns `INVALID_ARGUMENT: imageId expired`.

## 5. GIF recorder (D-014)

| Item | Value |
|---|---|
| State | `{ tabId, recording: boolean, frames: Frame[], dropped }`, one recording per server (`media/recorder.ts`) |
| Frame | `{ base64, mimeType, width, height, at: epoch ms }`. A frame is JPEG, or PNG if it reuses a PNG `screenshot` image. |
| Capture | After each `computer` action on the recorded tab that does not return `isError`: reuse the screenshot if the action was `screenshot`. Otherwise request `capture.screenshot { format: "jpeg", quality: 60, maxEdge: 1280 }` after 150 ms (lets the page repaint). Skip `wait` and `handle_dialog`. The action waits for the frame. If the recording stops, moves to another tab, or starts again during the capture, the server discards the frame. |
| Failed capture | The server logs a warning to stderr and adds no frame. The result of the `computer` action does not change. |
| Limit | 300 frames. The oldest frame is dropped and a counter goes up. |
| Rate limit | `captureVisibleTab` allows about 2 calls per second. The extension queues captures (TSD-06 section 5.3), so recording adds up to 550 ms to an action. |

Export:

1. Check `filename` (D-111). The default is `recording-<ISO time with ":" and "." changed to "-">.gif`.
2. Copy the frame list and the dropped count. If a recording runs, it continues, and frames that it adds during the export go to the next export (D-113).
3. Decode each frame to RGBA: JPEG with `jpeg-js`, PNG with `pngjs`.
4. Export size: width = the smaller of `width` and the width of the first frame (D-114). Height keeps the aspect ratio of the first frame.
5. Resize each frame to the export size (bilinear, in-house function). A frame with another size, for example after `resize_window`, is scaled down to fit (never up) and centered on black. A frame that is not narrower than the export and has its aspect ratio (`round(frame height × export width ÷ frame width)` = export height) is resized to fill the export size, so the rounded height gives no black line.
6. Build one global palette from up to 8 frames, evenly spaced, with `gifenc` `quantize(…, 256, { format: "rgb444" })` (D-116). This avoids palette flicker between frames. `applyPalette` uses `rgb565` bins for its lookup. It maps each pixel to the nearest palette color, so its format does not need to match the palette format. `quantize` gets at most 250000 pixels (`PALETTE_MAX_PIXELS`): every n-th pixel of the sample frames, with n = ceil(sample pixels / 250000). The export keeps the RGBA pixels of the sample frames for the frame encode, so it decodes each frame one time.
7. Frame delay = time to the next frame, clamped to 200-2000 ms. The last frame shows for 1500 ms. The GIF loops forever.
8. Write `<data dir>/recordings/<filename>`. Create the directory if needed. Replace a file with the same name (D-112).
9. Return `Exported <path>: frames=<n> size=<w>x<h> bytes=<n> dropped=<n>`. If the export replaced a file, a second line says `replaced an existing file`. The GIF is not returned as image content, because Claude reads only the first frame of a GIF.

The export yields to the event loop after each frame and after the palette, so bridge and MCP messages are not held while it encodes.

Load `gifenc` with `createRequire`. The package has a CommonJS build and an ES build with different default exports, and Vitest selects the ES build. `src/types/gifenc.d.ts` gives the types.

## 6. Shortcut runner (D-015)

The handler is `tools/shortcutsExecute.ts`.

1. If `id` is empty, fail with `INVALID_ARGUMENT: id is empty`. `checkToolArgs` in `packages/shared` does this check, and `dispatch` runs it before the bridge check (section 3.3). The result has the default hint of `INVALID_ARGUMENT`.
2. If `ctx.depth` is 1 or more, fail with `INVALID_ARGUMENT: a shortcut cannot run a shortcut`. A step runs at `ctx.depth + 1`, and a step depth more than 1 is rejected.
3. `shortcuts.get { id }` from the extension. An unknown id fails in the extension with `INVALID_ARGUMENT` (D-120).
4. Check the stored shortcut again with `validateShortcut`, because the options page also writes the storage. This check also rejects a step that calls a tool in `SHORTCUT_FORBIDDEN_TOOLS`. A failure gives `INVALID_ARGUMENT`, and no step runs.
5. Validate params (D-117, TSD-02 section 3.16): required present, defaults applied, unknown names rejected. Fail if a placeholder that a step uses has no value. `resolveShortcutParams` in `packages/shared` does these checks. The error names the parameter.
6. For each step:
   1. If `ctx.signal` aborted, stop and add `cancelled before step <n>`.
   2. Replace the `{{name}}` placeholders (`substitutePlaceholders`).
   3. Parse the args with the tool schema (`toolDefinitions[tool].inputSchema`). The MCP SDK validates only the top-level call, so the runner does this parse. The parse applies the schema defaults, as the SDK does for a call. A failure gives `INVALID_ARGUMENT` with the issue paths (`args.<path>: <issue>`) for this step, and `dispatch` is not called.
   4. Call `dispatch(step.tool, args, { ...ctx, depth: ctx.depth + 1 })`. `dispatch` checks the cross-field rules and `needsBridge`, runs the recorder hook, and formats interruptions, as for an MCP call.
7. Stop at the first `isError` result. Stop at a `dialog` interruption. Continue after a `fileChooser` interruption (D-123). `interruptionOf(result)` in `tools/interruption.ts` gives the interruption behind a result.
8. Format the output as TSD-02 section 3.16 says.

## 7. Plan state

- The server keeps no plan (D-129). The extension stores the plan in `chrome.storage.session` key `plan`. `update_plan` sends `plan.set` when section 3.2 allows it.
- The server sends `plan.set` only if `bridge.ready` is true. `ready` is true only while this server owns the port and the extension has completed `hello`.
- The server does not send a stored plan again after a later takeover or `hello`. The agent calls `update_plan` again.
- The server finds the rejected domains with `validatePattern` from `shared/allowlist.ts`. The `plan.set` result gives the blocked domains. The other domains are allowed (TSD-02 section 3.18).

## 8. Session label

The default label is `<clientInfo.name> <cwd basename>#<pid>`. `clientInfo.name` comes from the MCP `initialize` request. The server sends the label in the `hello` result and in `bridge.release`. It is cut to 100 bytes.

## 9. Logging

| Level | Content |
|---|---|
| `error` | Bridge failures, unhandled exceptions |
| `warn` | Takeover events, extension replaced (4003), timeouts, invalid token |
| `info` | Ownership changes, extension connect and disconnect with versions, token file created |
| `debug` | Each bridge request: method, id, duration, size. No params, no tokens, no page content. |

## 10. Tests

| ID | Test |
|---|---|
| MS-1 | MCP `listTools` returns 18 tools. Each input schema has `type: "object"`. |
| MS-2 | A tool call with no extension returns `NOT_CONNECTED` within the grace period plus 200 ms. |
| MS-3 | Nothing except JSON-RPC lines appears on stdout during a full E2E run. `startServer` in `e2e/harness.ts` starts every E2E server, also the servers of `e2e/bench.ts`. A read-only tap on the child stdout (`e2e/stdout-check.ts`) parses each line as JSON and checks `jsonrpc: "2.0"`. The tap reads the raw bytes, because the SDK transport drops a non-JSON line without an error. A bad line fails `McpServer.close`, the harness fixture, and the benchmark. `e2e/stdout-check.spec.ts` shows that a bad line fails. |
| MS-4 | Shortcut with a `{{tabId}}` number placeholder passes a number, not a string. |
| MS-5 | Shortcut step 2 fails: step 3 does not run, and the output names step 2. |
| MS-6 | GIF export of 3 synthetic frames gives a valid GIF89a with 3 frames (parse the header and count image descriptors). |
| MS-7 | Token cases: no env and no file → file created with mode 0600 and a valid token; env set to the literal `${LOCAL_CHROME_MCP_TOKEN}` → `CONFIG_INVALID_TOKEN`; unreadable data directory → server starts, `listTools` works, tool calls return `CONFIG_INVALID_TOKEN`. |
| MS-8 | `SIGTERM` closes the port within 1 s, so a second server can bind it. |
| MS-9 | E2E over the MCP client: `computer` `wait` works with no token and no extension. |
| MS-10 | `computer` with `action: "left_click"` and neither `coordinate` nor `ref` returns `INVALID_ARGUMENT`. `upload_image` with two sources returns `INVALID_ARGUMENT`. |
| MS-11 | The server started from another working directory finds the same data directory. |
| MS-12 | E2E over the MCP client: `update_plan` with no extension succeeds and says the domain check did not run. |
| MS-13 | Tool names, parameter names, optional markers, defaults, types, enum members, and integer versus number in `shared/tools.ts` match the TypeScript blocks and the integer list in TSD-02 (the test parses the markdown, D-046). |
| GF-1 | E2E: `start_recording`, three clicks, `stop_recording`, `export`: the file exists in `<data dir>/recordings/`, has at least 4 frames, and is under 5 MiB. The harness sets `LOCAL_CHROME_MCP_DATA_DIR` to a temporary directory, so the file is not in the repository. |
| SC-1 | E2E: `shortcuts_save` a 4-step login shortcut with `{{email}}`, `shortcuts_list` shows it, `shortcuts_execute` logs in on the fixture, `shortcuts_save { deleteId }` removes it, and `shortcuts_list` does not show it. The steps use no ref, because refs exist only after `read_page` or `find` at run time: `navigate`, `javascript_tool` focuses the email field, `computer` `type`, `computer` `key` `Enter`. A submit of the login fixture adds `Signed in as <email>` to the page, and the test checks this text. |
| SC-2 | Unit: `validateShortcut` accepts a value at each length limit of `ShortcutSchema` and rejects a value one over it (D-133, D-138): `name` 1-100, `description` 1000, `params` 20, parameter `name` 1-64, parameter `description` 500, string parameter `default` 500. |
| PL-1 | E2E: `update_plan` with one allowed and one blocked domain lists the blocked one. After Approve in the popup (driven by the test), `navigate` to it succeeds. |
