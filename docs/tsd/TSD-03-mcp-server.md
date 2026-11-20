# TSD-03: MCP server

Parent: [SDD](../SDD.md) · Package: `packages/mcp-server` · Decisions: D-008, D-014, D-015, D-018

## 1. Dependencies

| Package | Use |
|---|---|
| `@modelcontextprotocol/sdk` | `McpServer`, `StdioServerTransport` |
| `zod` | Schemas (version must match what the SDK accepts; check at M0) |
| `ws` | Bridge server and control client |
| `gifenc` | GIF palette quantization and encoding |
| `jpeg-js`, `pngjs` | Decode frames to RGBA for GIF export and resize |
| `@local-browser-mcp/shared` | Workspace package |

Output: ESM, `target: node20`, compiled with `tsc` to `dist/`. The entry file has a `#!/usr/bin/env node` line and is listed in `bin` as `local-browser-mcp`.

## 2. Process lifecycle

1. Parse config (SDD section 8). A missing token does not stop the process. Each tool call returns `CONFIG_MISSING_TOKEN`, so Claude can tell the user.
2. Create `McpServer({ name: "local-browser-mcp", version })`. Register the 18 tools.
3. `await server.connect(new StdioServerTransport())`.
4. Start `Ownership` (TSD-01 section 8). Try to bind.
5. Shut down on stdin `end`, `SIGINT`, or `SIGTERM`: close the extension socket with 1000, close the listener, exit 0 within 1 s.

Rules:

- **Never write to stdout** except through the transport. `console.log` is banned by a lint rule in this package. `log.ts` writes to stderr.
- Unhandled rejections are logged and do not exit the process.

## 3. Tool layer

### 3.1 Registration

```ts
server.registerTool(name, { description, inputSchema: shapes[name] }, (args) => dispatch(name, args));
```

- `description` text lives next to the schema in `shared/tools.ts`. It states the coordinate rules and the main errors, because the agent reads it.
- `dispatch(name, args, ctx)` is the one entry point. MCP calls and shortcut steps both use it.

### 3.2 Dispatch pipeline

```
dispatch(name, args, ctx)
  ├─ token configured?           else CONFIG_MISSING_TOKEN
  ├─ server-only tool?           wait, gif_creator, update_plan (partly), shortcuts_execute
  ├─ ownership.ensure()          takeover if needed (TSD-01 §8)
  ├─ bridge.waitReady(grace)     else NOT_CONNECTED
  ├─ handler(args, ctx)          one or more bridge requests
  ├─ recorder.afterAction()      if name == "computer" and recording this tab
  └─ format(result)              CallToolResult
```

- Bridge errors map to `isError: true` results. Exceptions from code bugs map to `INTERNAL`, and the stack is logged.
- `ctx` carries `depth` (shortcut nesting guard) and `signal` (cancel on MCP request cancel).

### 3.3 Output formatting

- Text uses compact single-line records (TSD-02 examples). There is no JSON in output unless the tool returns data from the page (`javascript_tool`).
- Each formatter applies its cap and appends the truncation marker.
- Screenshot and zoom results return `[ImageContent, TextContent]`.

## 4. Screenshot store

- LRU map of 50 entries: `imageId → { tabId, mimeType, base64, width, height, scale, createdAt }`.
- Ids: `img_<n>`, increasing per server process.
- `upload_image` and `gif_creator` read from it.
- When an entry is evicted, a later use returns `INVALID_ARGUMENT: imageId expired`.

## 5. GIF recorder (D-014)

| Item | Value |
|---|---|
| State | `{ tabId, recording: boolean, frames: Frame[] }`, one recording per server |
| Frame | `{ jpegBase64, width, height, at: epoch ms, click?: [x, y] }` |
| Capture | After each `computer` action on the recorded tab: reuse the screenshot if the action was `screenshot`. Otherwise request `capture.screenshot { format: "jpeg", quality: 60, maxEdge: 1280 }` after 150 ms (lets the page repaint). |
| Limit | 300 frames. The oldest frame is dropped and a counter goes up. |
| Rate limit | `captureVisibleTab` allows about 2 calls per second. The extension queues captures (TSD-06 section 6), so recording adds up to 500 ms to an action. |

Export:

1. Decode each JPEG with `jpeg-js` to RGBA.
2. Resize to the export `width` (bilinear, in-house function, about 30 lines).
3. Build one global palette from a sample of frames with `gifenc.quantize(…, 256)`. This avoids palette flicker between frames.
4. Frame delay = time to the next frame, clamped to 200-2000 ms. The last frame shows for 1500 ms.
5. Write the file with `fs.writeFile`. Create the directory if needed.
6. Return the path, frame count, byte size, and dropped-frame count. With `inline`, also return `ImageContent` with `mimeType: "image/gif"` if the file is under 5 MiB.

## 6. Shortcut runner (D-015)

1. `shortcuts.get { id }` from the extension.
2. Validate params: required present, defaults applied, unknown names rejected.
3. For each step: interpolate `{{name}}` placeholders, validate against the tool schema, then call `dispatch(step.tool, args, { depth: ctx.depth + 1 })`.
4. `depth > 1` is rejected, so a shortcut cannot run a shortcut.
5. Stop at the first `isError` result. Report the step index and error.

## 7. Plan state

- `update_plan` stores the plan in memory and sends `plan.set` to the extension.
- If the extension is not connected, the tool still succeeds. The output says that the domain check did not run.

## 8. Logging

| Level | Content |
|---|---|
| `error` | Bridge failures, unhandled exceptions |
| `warn` | Takeover events, extension replaced (4003), timeouts |
| `info` | Ownership changes, extension connect and disconnect with versions |
| `debug` | Each bridge request: method, id, duration, size. No params, no tokens, no page content. |

## 9. Tests

| ID | Test |
|---|---|
| MS-1 | MCP `listTools` returns 18 tools with JSON schemas generated from zod. |
| MS-2 | A tool call with no extension returns `NOT_CONNECTED` within the grace period plus 200 ms. |
| MS-3 | Nothing except JSON-RPC lines appears on stdout during a full E2E run. Check by parsing every stdout line. |
| MS-4 | Shortcut with a `{{tabId}}` number placeholder passes a number, not a string. |
| MS-5 | Shortcut step 2 fails: step 3 does not run, and the output names step 2. |
| MS-6 | GIF export of 3 synthetic frames gives a valid GIF89a with 3 frames (parse the header and count image descriptors). |
| MS-7 | Missing token: server starts, `listTools` works, tool calls return `CONFIG_MISSING_TOKEN`. |
| MS-8 | `SIGTERM` closes the port within 1 s, so a second server can bind it. |
