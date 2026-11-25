/** MS-3: a server writes only JSON-RPC messages to stdout. This checker reads the raw bytes. */
export class StdoutChecker {
  readonly violations: string[] = [];
  private pending = "";

  /** Feed a chunk of stdout data. Each complete line must be one JSON-RPC 2.0 message. */
  feed(chunk: Buffer | string): void {
    this.pending += chunk.toString();
    let index = this.pending.indexOf("\n");
    while (index !== -1) {
      this.checkLine(this.pending.slice(0, index).replace(/\r$/, ""));
      this.pending = this.pending.slice(index + 1);
      index = this.pending.indexOf("\n");
    }
  }

  /** Call it when stdout ends. Bytes without a final newline are a violation too. */
  end(): void {
    if (this.pending !== "") this.violations.push(`unterminated line: ${preview(this.pending)}`);
    this.pending = "";
  }

  private checkLine(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.violations.push(`not JSON: ${preview(line)}`);
      return;
    }
    if (
      typeof message !== "object" ||
      message === null ||
      (message as { jsonrpc?: unknown }).jsonrpc !== "2.0"
    ) {
      this.violations.push(`not a JSON-RPC 2.0 message: ${preview(line)}`);
    }
  }
}

function preview(text: string): string {
  return JSON.stringify(text.length > 200 ? `${text.slice(0, 200)}...` : text);
}

const checkers: StdoutChecker[] = [];

/** Register a checker so that `assertStdoutClean` also covers servers that a test closed by itself. */
export function trackStdout(checker: StdoutChecker): void {
  checkers.push(checker);
}

/** Throw if any server that this process started wrote a line that is not JSON-RPC. Reset the list. */
export function assertStdoutClean(): void {
  assertNoViolations(checkers.splice(0).flatMap((c) => c.violations));
}

/** Throw if `violations` is not empty. */
export function assertNoViolations(violations: string[]): void {
  if (violations.length > 0) {
    throw new Error(
      `MS-3: the server wrote to stdout something that is not JSON-RPC:\n${violations.join("\n")}`,
    );
  }
}
