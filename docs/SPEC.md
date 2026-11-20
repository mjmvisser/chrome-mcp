# Original specification (record)

This file is the original request for the project, as the product owner gave it. It is a record. Do not change it.

Where the PRD differs from this file, the PRD is correct. PRD section 9 and [DECISIONS.md](DECISIONS.md) explain each change.

---

Build a clean-room Chrome Manifest V3 extension and local Model Context Protocol (MCP) server that provides full browser inspection, automation, and debugging capabilities to Claude Code running inside a VS Code Dev Container on macOS.

### Hard Constraints & Environment Architecture
1. **Clean-Room Implementation:** Do not reference, copy, or depend on any proprietary Anthropic Chrome extension code, branding, extension IDs, or remote endpoints. Name the project `local-browser-mcp`.
2. **100% Local Execution (Zero Cloud Proxies):** All traffic must remain strictly local between the macOS host Chrome browser and the local Dev Container. Never route screenshots, DOM trees, or commands through external servers.
3. **Zero Slash-Command Dependency:** Do not implement or rely on custom `/claude` or `/chrome` slash commands. Expose all functionality purely through standard MCP tools over `stdio`.
4. **Dev Container + macOS Host Topology:**
   - **MCP Server (Inside Linux Dev Container):** Spawned by Claude Code (`claude` CLI) via `stdio` transport. It binds a WebSocket bridge server to `0.0.0.0:<PORT>` (default `9229`) inside the container, which VS Code Dev Containers automatically forwards to `127.0.0.1:<PORT>` on the macOS host.
   - **Chrome Extension (On macOS Host):** Manifest V3 extension running in Google Chrome on macOS. Its background service worker connects as a WebSocket client to `ws://127.0.0.1:<PORT>` with exponential backoff reconnection and `chrome.alarms` keep-alive handling.
   - **Local Security:** Require a shared secret token (`LOCAL_BROWSER_MCP_TOKEN`) passed via WebSocket subprotocol or `Authorization` header during handshake, rejecting unauthenticated connections. Include a `.devcontainer/devcontainer.json` snippet showing `"forwardPorts": [9229]` and `.mcp.json` configuration.

---

### Monorepo Structure
Use a TypeScript monorepo (`npm workspaces`) with three packages:
- `packages/shared`: Shared TypeScript types, WebSocket JSON-RPC request/response/event envelopes, element `ref_id` schemas, and Zod validation schemas.
- `packages/mcp-server`: Node.js MCP server using `@modelcontextprotocol/sdk` (`StdioServerTransport`) and `ws`.
- `packages/extension`: Chrome Manifest V3 extension built with Vite or esbuild (`manifest.json`, background service worker, content scripts, and extension popup/options UI for configuring port and auth token).

---

### Complete MCP Tool Specification (16 Tools)
Implement full parity with standard browser agent workflows:

1. **`tabs_context_mcp`**: Return metadata (`tabId`, `title`, `url`, `active`, `groupId`) for all tabs in the current MCP-managed Chrome Tab Group. Accepts `createIfEmpty: boolean` to initialize a dedicated colored Tab Group (`"MCP Agent"`) if none exists.
2. **`tabs_create_mcp`**: Create a new tab inside the MCP-managed Tab Group and return its `tabId`.
3. **`read_page`**: Extract the accessibility tree and interactive DOM elements of a `tabId`. Assign deterministic `ref_id` strings (`ref_1`, `ref_2`, ...) stored in a WeakMap/map in the content script so subsequent calls can target elements without brittle CSS selectors. Support `filter: "interactive" | "all"`, `depth: number`, and `ref_id` subtree scoping.
4. **`find`**: Search elements on `tabId` matching a natural-language `query` (by ARIA role, label, text content, placeholder, or alt text) and return matching elements with their `ref_id` and bounding boxes.
5. **`get_page_text`**: Extract clean, readable main/article text content from `tabId` (stripping nav, footer, and script noise).
6. **`javascript_tool`**: Execute arbitrary JavaScript expressions in the main world of `tabId` (using `chrome.scripting.executeScript` with `world: "MAIN"` or `chrome.debugger` `Runtime.evaluate` with `awaitPromise: true`) and return serialized results.
7. **`computer`**: Unified mouse, keyboard, and viewport tool supporting actions:
   - `screenshot` (capture visible tab as base64 PNG/JPEG via `chrome.tabs.captureVisibleTab` and return as MCP `ImageContent`)
   - `left_click`, `right_click`, `double_click`, `triple_click`, `hover` (accepting either `[x, y]` coordinates or `ref` element ID, plus optional modifier keys `shift`, `ctrl`, `alt`, `meta`)
   - `left_click_drag` (`start_coordinate` to `coordinate`)
   - `type` (insert text string into focused element)
   - `key` (press key combinations like `Enter`, `Tab`, `Escape`, `Backspace`, `cmd+a`, `ctrl+c` via `chrome.debugger` `Input.dispatchKeyEvent`)
   - `scroll` (`coordinate`, `scroll_direction`: `up|down|left|right`, `scroll_amount`)
   - `scroll_to` (scroll target `ref` into view)
   - `zoom` (capture cropped high-res region `[x0, y0, x1, y1]` for inspecting small UI details)
   - `wait` (`duration` in seconds, capped at 30s)
8. **`form_input`**: Set values on form controls identified by `ref` (`input`, `textarea`, `select`, `checkbox`, `radio`, `contenteditable`), dispatching realistic `input`, `change`, and `blur` events so React/Vue/Angular state updates properly.
9. **`upload_image`**: Attach a captured screenshot (`imageId`) or local base64 file to a file input (`ref`) or drag-and-drop coordinate via `chrome.debugger` `DOM.setFileInputFiles`.
10. **`navigate`**: Navigate `tabId` to a `url` (or `"back"` / `"forward"` / `"reload"`) and wait for `DOMContentLoaded` or network idle.
11. **`resize_window`**: Resize the Chrome window containing `tabId` to `width` and `height` via `chrome.windows.update`.
12. **`read_console_messages`**: Attach `chrome.debugger` (`Runtime` / `Log` domains) on demand per tab to buffer console logs/errors (`log`, `warn`, `error`, `info`, `debug`), supporting regex `pattern`, `onlyErrors`, `limit`, and `clear`.
13. **`read_network_requests`**: Use `chrome.debugger` (`Network` domain) to capture HTTP/XHR/Fetch requests (`url`, `method`, `status`, `resourceType`, timing, and optional response bodies), supporting `urlPattern`, `limit`, and `clear`.
14. **`gif_creator`**: Record screenshots automatically after each `computer` action when recording is active (`start_recording`, `stop_recording`), and encode frames into an animated GIF (`export`) using a pure-JS GIF encoder (`gifenc`), returning the GIF or saving it to disk.
15. **`shortcuts_list` & `shortcuts_execute`**: Store and execute user-defined reusable browser macro workflows (stored in `chrome.storage.local`).
16. **`update_plan`**: Structured planning tool allowing the agent to declare multi-step browser automation plans and domain permissions before execution.

---

### Implementation Details & Deliverables
1. **Chrome Debugger Lifecycle Management:** Attach `chrome.debugger` lazily when CDP-dependent tools (`key`, `read_console_messages`, `read_network_requests`, `upload_image`) are invoked, track attached tabs cleanly, and handle `chrome.debugger.onDetach` events gracefully.
2. **Service Worker Resilience:** MV3 service workers terminate after 30 seconds of inactivity. Maintain the WebSocket connection cleanly when active, reconnect immediately on wake-up, and surface connection status via the extension's toolbar badge (`ON` green / `OFF` red).
3. **Extension Popup UI:** Provide a clean popup (`popup.html` / `popup.ts`) allowing the user on macOS to view connection status, set the WebSocket port (default `9229`), paste/generate the auth token, and toggle domain allowlists.
4. **Build & Setup Instructions:** Provide complete, runnable code for all files, a root `package.json` with build scripts (`npm run build`), `.mcp.json` configuration for Claude Code, and step-by-step instructions to load the unpacked extension in Chrome on macOS and verify connection from the Dev Container.
