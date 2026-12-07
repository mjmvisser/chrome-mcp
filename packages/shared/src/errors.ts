import { z } from "zod";

export const ERROR_CODES = [
  "NOT_CONNECTED",
  "PORT_IN_USE",
  "TOKEN_MISMATCH",
  "BRIDGE_TAKEN_OVER",
  "PROTOCOL_MISMATCH",
  "CONFIG_INVALID_TOKEN",
  "TAB_NOT_FOUND",
  "TAB_NOT_IN_GROUP",
  "DOMAIN_NOT_ALLOWED",
  "RESTRICTED_URL",
  "DIALOG_OPEN",
  "WINDOW_MINIMIZED",
  "REF_NOT_FOUND",
  "ELEMENT_NOT_VISIBLE",
  "DEBUGGER_DETACHED",
  "DEBUGGER_ATTACH_FAILED",
  "DEBUGGER_BLOCKED",
  "FILE_ACCESS_REQUIRED",
  "TIMEOUT",
  "INVALID_ARGUMENT",
  "INTERNAL",
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const defaultHint: Record<ErrorCode, string> = {
  NOT_CONNECTED: "Ask the user to open Chrome and check the extension badge and port.",
  PORT_IN_USE: "Ask the user to free the port or change `LOCAL_CHROME_MCP_PORT`.",
  TOKEN_MISMATCH: "Ask the user to use one token file, or to stop the other server.",
  BRIDGE_TAKEN_OVER: "Retry. The call takes the bridge back.",
  PROTOCOL_MISMATCH: "Ask the user to rebuild and reload the extension.",
  CONFIG_INVALID_TOKEN: "Ask the user to run `npm run token` and check the message.",
  TAB_NOT_FOUND: "Call `tabs_context_mcp`.",
  TAB_NOT_IN_GROUP: "Use `tabs_create_mcp` or a tab from `tabs_context_mcp`.",
  DOMAIN_NOT_ALLOWED:
    "The user denied this host. Do not try the host again. Ask the user how to continue.",
  RESTRICTED_URL: "Navigate to a normal page.",
  DIALOG_OPEN: "Use `computer` `handle_dialog`.",
  WINDOW_MINIMIZED: "Ask the user to restore the agent window.",
  REF_NOT_FOUND: "Call `read_page` or `find` again.",
  ELEMENT_NOT_VISIBLE: "Scroll, or wait for it to appear.",
  DEBUGGER_DETACHED: "Ask the user before retrying.",
  DEBUGGER_ATTACH_FAILED: "Close DevTools on that tab, or use another page.",
  DEBUGGER_BLOCKED:
    "Another extension, for example a password manager, has a frame in the page. Ask the user to turn off the inline menu of that extension for this site. read_page, find, get_page_text, form_input, and computer screenshot still work.",
  FILE_ACCESS_REQUIRED:
    'Ask the user to turn on "Allow access to file URLs" for the extension, or use `imageId`/`base64`.',
  TIMEOUT: "Retry, or use a longer `timeout`.",
  INVALID_ARGUMENT: "Fix the arguments as the message says.",
  INTERNAL: "Report the message to the user.",
};
