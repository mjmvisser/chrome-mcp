import type { ErrorCode } from "@local-browser-mcp/shared";

/** An error with an `ErrorCode` from the SDD error model. */
export class BridgeError extends Error {
  readonly code: ErrorCode;
  readonly hint: string | undefined;

  constructor(code: ErrorCode, message: string, hint?: string) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.hint = hint;
  }
}
