import { z } from "zod";

export const PROTOCOL_VERSION = 1;

export const SUBPROTOCOL_EXTENSION = "local-browser-mcp.v1";
export const SUBPROTOCOL_CONTROL = "local-browser-mcp.control.v1";
export const TOKEN_SUBPROTOCOL_PREFIX = "lbm-token.";
export const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

export const DEFAULT_PORT = 18765;
export const MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;

export const PING_INTERVAL_MS = 20_000;
export const SERVER_IDLE_TIMEOUT_MS = 60_000;
export const EXTENSION_PONG_TIMEOUT_MS = 45_000;

export const CLOSE_CODES = {
  NORMAL: 1000,
  HEARTBEAT_TIMEOUT: 4000,
  TAKEOVER: 4001,
  PROTOCOL_MISMATCH: 4002,
  REPLACED: 4003,
} as const;
export type CloseCode = (typeof CLOSE_CODES)[keyof typeof CLOSE_CODES];

export const MAX_CLOSE_REASON_BYTES = 123;

export const JSONRPC_ERRORS = {
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  APPLICATION: -32000,
} as const;

const JsonRpcVersion = z.literal("2.0");

export const RequestSchema = z.object({
  jsonrpc: JsonRpcVersion,
  id: z.number(),
  method: z.string(),
  params: z.unknown().optional(),
});
export type Request = z.infer<typeof RequestSchema>;

export const NotificationSchema = z.object({
  jsonrpc: JsonRpcVersion,
  method: z.string(),
  params: z.unknown().optional(),
});
export type Notification = z.infer<typeof NotificationSchema>;

export const SuccessSchema = z.object({
  jsonrpc: JsonRpcVersion,
  id: z.number(),
  result: z.unknown(),
});
export type Success = z.infer<typeof SuccessSchema>;

export const FailureSchema = z.object({
  jsonrpc: JsonRpcVersion,
  id: z.number(),
  error: z.object({
    code: z.number(),
    message: z.string(),
    // `code` is any string: an extension of another version may send a code this server does not know.
    data: z.object({ code: z.string(), hint: z.string().optional() }).optional(),
  }),
});
export type Failure = z.infer<typeof FailureSchema>;

export const MessageSchema = z.union([
  RequestSchema,
  NotificationSchema,
  SuccessSchema,
  FailureSchema,
]);
export type Message = z.infer<typeof MessageSchema>;
