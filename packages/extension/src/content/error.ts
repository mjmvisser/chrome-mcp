import type { ErrorCode } from "@local-chrome-mcp/shared";

/** An op failure with a shared error code. The reply keeps the code. */
export class ContentError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ContentError";
  }
}
