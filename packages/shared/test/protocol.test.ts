import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  FailureSchema,
  HelloParamsSchema,
  HelloResultSchema,
  MessageSchema,
  NotificationSchema,
  RequestSchema,
  SuccessSchema,
  TOKEN_REGEX,
  defaultHint,
} from "../src/index.js";

const sddCodes = [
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
];

const helloParams = {
  protocolVersion: 1,
  extensionVersion: "0.1.0",
  chromeVersion: "131.0.6778.86",
  platform: "mac",
};
const helloResult = {
  protocolVersion: 1,
  serverVersion: "0.1.0",
  sessionLabel: "claude-code chrome-mcp#4127",
  sessionId: "AAAAAAAAAAAAAAAAAAAAAA",
  imageTier: "standard",
  serverProof: "a".repeat(43),
};

describe("hello", () => {
  it("parses the TSD-01 request example", () => {
    const msg = { jsonrpc: "2.0", id: 1, method: "hello", params: helloParams };
    expect(RequestSchema.safeParse(msg).success).toBe(true);
    expect(HelloParamsSchema.safeParse(msg.params).success).toBe(true);
  });
  it("parses the TSD-01 result example", () => {
    const msg = { jsonrpc: "2.0", id: 1, result: helloResult };
    expect(SuccessSchema.safeParse(msg).success).toBe(true);
    expect(HelloResultSchema.safeParse(msg.result).success).toBe(true);
  });
  it("rejects a non-integer protocolVersion", () => {
    expect(HelloParamsSchema.safeParse({ ...helloParams, protocolVersion: 1.5 }).success).toBe(
      false,
    );
  });
  it("rejects an unknown imageTier", () => {
    expect(HelloResultSchema.safeParse({ ...helloResult, imageTier: "low" }).success).toBe(false);
  });
});

describe("envelopes", () => {
  it("parses each kind", () => {
    expect(
      MessageSchema.safeParse({ jsonrpc: "2.0", id: 2, method: "m", params: {} }).success,
    ).toBe(true);
    expect(NotificationSchema.safeParse({ jsonrpc: "2.0", method: "ping" }).success).toBe(true);
    expect(MessageSchema.safeParse({ jsonrpc: "2.0", method: "pong" }).success).toBe(true);
    expect(MessageSchema.safeParse({ jsonrpc: "2.0", id: 3, result: null }).success).toBe(true);
    const failure = {
      jsonrpc: "2.0",
      id: 4,
      error: { code: -32000, message: "x", data: { code: "TIMEOUT", hint: "h" } },
    };
    expect(FailureSchema.safeParse(failure).success).toBe(true);
    expect(MessageSchema.safeParse(failure).success).toBe(true);
  });
  it("rejects a message with no method, result, or error", () => {
    expect(MessageSchema.safeParse({ jsonrpc: "2.0", id: 5 }).success).toBe(false);
  });
  it("accepts a Failure with any string data.code and rejects a non-string one", () => {
    const failure = (data: unknown) => ({
      jsonrpc: "2.0",
      id: 6,
      error: { code: -32000, message: "x", data },
    });
    expect(FailureSchema.safeParse(failure({ code: "NEW_CODE" })).success).toBe(true);
    expect(MessageSchema.safeParse(failure({ code: "NEW_CODE" })).success).toBe(true);
    expect(MessageSchema.safeParse(failure(undefined)).success).toBe(true);
    expect(FailureSchema.safeParse(failure({ code: 7 })).success).toBe(false);
  });
});

describe("error codes", () => {
  it("has exactly the 20 codes of SDD section 7, in order", () => {
    expect([...ERROR_CODES]).toEqual(sddCodes);
  });
  it("has a non-empty hint for every code", () => {
    for (const code of ERROR_CODES) expect(defaultHint[code].length).toBeGreaterThan(0);
  });
});

describe("token regex", () => {
  it("accepts 43 base64url characters including - and _", () => {
    expect(TOKEN_REGEX.test(`-_${"a".repeat(41)}`)).toBe(true);
  });
  it("rejects 42 characters", () => {
    expect(TOKEN_REGEX.test("a".repeat(42))).toBe(false);
  });
});
