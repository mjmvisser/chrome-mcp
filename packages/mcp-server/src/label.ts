import { basename } from "node:path";

const MAX_LABEL_BYTES = 100;

/** Cut to `maxBytes` UTF-8 bytes without splitting a character. */
export function truncateUtf8(text: string, maxBytes: number): string {
  let bytes = 0;
  let out = "";
  for (const char of text) {
    bytes += Buffer.byteLength(char);
    if (bytes > maxBytes) break;
    out += char;
  }
  return out;
}

/** TSD-03 section 8. `clientName` is undefined before `initialize`. */
export function sessionLabel(
  override: string | undefined,
  clientName: string | undefined,
  cwd: string,
  pid: number,
): string {
  const base = `${basename(cwd)}#${pid}`;
  const label = override ?? (clientName ? `${clientName} ${base}` : base);
  return truncateUtf8(label, MAX_LABEL_BYTES);
}
