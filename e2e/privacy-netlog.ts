// Privacy check, part 2 (B-094, D-136): filter a Chrome net-log to the requests that the extension
// started, and fail on a host that is not loopback. Run it with
// `npm run privacy:netlog -- <net-log file> --extension-id <id>`. Procedure: docs/PLAN.md 5.2.
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

interface NetLogRequest {
  url: string;
  method: string;
  /** For example `other` (the bridge WebSocket) or `main frame` (a navigation of a tab). */
  requestType: string;
  host: string;
  loopback: boolean;
}

export type NetLogResult = "PASS" | "FAIL" | "INCONCLUSIVE";

/** Exit codes: 0 PASS, 1 FAIL, 2 INCONCLUSIVE (D-136). */
export const EXIT_CODES: Record<NetLogResult, number> = { PASS: 0, FAIL: 1, INCONCLUSIVE: 2 };

/**
 * The URL hostname (IPv6 with or without brackets) is `localhost`, `*.localhost`, `127.0.0.0/8`,
 * or `::1`. The bundle scan uses it too.
 */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    /^127\.\d+\.\d+\.\d+$/.test(host) ||
    host === "::1"
  );
}

/**
 * Reads a net-log line by line. Chrome writes the constants on the first line and one event on
 * each later line, so a log larger than the V8 string limit can be read. A log that Chrome did not
 * close (no final `]}`) can be read too. Lines that are not one JSON object are skipped.
 */
export class NetLogFilter {
  readonly requests: NetLogRequest[] = [];
  /** All `URL_REQUEST_START_JOB` events, of any initiator. */
  startJobs = 0;
  hasConstants = false;
  private startJobType: number | undefined;
  private readonly origin: string;

  constructor(extensionId: string) {
    this.origin = `chrome-extension://${extensionId}`;
  }

  feed(line: string): void {
    const text = line.trim().replace(/,$/, "");
    if (!this.hasConstants && text.startsWith('{"constants"')) {
      const constants = (
        JSON.parse(`${text}}`) as { constants: { logEventTypes: Record<string, number> } }
      ).constants;
      this.startJobType = constants.logEventTypes["URL_REQUEST_START_JOB"];
      this.hasConstants = true;
      return;
    }
    if (this.startJobType === undefined || !text.startsWith("{")) return;
    let event: {
      type?: number;
      params?: { url?: string; method?: string; initiator?: string; request_type?: string };
    };
    try {
      event = JSON.parse(text) as typeof event;
    } catch {
      return; // The last line of a log that Chrome did not close.
    }
    if (event.type !== this.startJobType || event.params?.url === undefined) return;
    this.startJobs++;
    if (event.params.initiator !== this.origin) return;
    let host: string;
    try {
      host = new URL(event.params.url).hostname;
    } catch {
      host = "";
    }
    this.requests.push({
      url: event.params.url,
      method: event.params.method ?? "",
      requestType: event.params.request_type ?? "",
      host,
      loopback: isLoopbackHostname(host),
    });
  }

  /** FAIL on a host that is not loopback. INCONCLUSIVE without any extension request (D-136). */
  result(): NetLogResult {
    if (this.requests.length === 0) return "INCONCLUSIVE";
    return this.requests.every((r) => r.loopback) ? "PASS" : "FAIL";
  }
}

/** `<scheme>//<host>` of a request URL. An unparseable URL gives itself, and its host is not loopback. */
function requestOrigin(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return url;
  }
}

/** One summary row for each origin and request type: `ok` or `FAIL`, the key, and the count. */
export function requestRows(requests: readonly NetLogRequest[]): string[] {
  const groups = new Map<string, { count: number; loopback: boolean }>();
  for (const request of requests) {
    const key = `${requestOrigin(request.url)}  ${request.requestType || "?"}`;
    const group = groups.get(key) ?? { count: 0, loopback: request.loopback };
    group.count++;
    groups.set(key, group);
  }
  return [...groups].map(
    ([key, group]) => `  ${group.loopback ? "ok  " : "FAIL"}  ${key}  (${group.count})`,
  );
}

const USAGE = "Usage: npm run privacy:netlog -- <net-log file> --extension-id <id>";

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const idIndex = argv.indexOf("--extension-id");
  const extensionId = idIndex === -1 ? undefined : argv[idIndex + 1];
  const files = argv.filter((_, i) => i !== idIndex && i !== idIndex + 1);
  if (!extensionId || !/^[a-p]{32}$/.test(extensionId) || files.length !== 1) {
    console.log(`${USAGE}\nThe extension id has 32 letters a-p. chrome://extensions shows it.`);
    return 1;
  }
  const filter = new NetLogFilter(extensionId);
  const lines = createInterface({
    input: createReadStream(files[0] as string),
    crlfDelay: Infinity,
  });
  for await (const line of lines) filter.feed(line);
  if (!filter.hasConstants) {
    console.log("RESULT: FAIL (the file has no net-log constants on its first line)");
    return 1;
  }

  console.log(`URL requests in the log: ${filter.startJobs}`);
  console.log(`requests started by chrome-extension://${extensionId}: ${filter.requests.length}`);
  for (const row of requestRows(filter.requests)) console.log(row);
  const result = filter.result();
  const reasons: Record<NetLogResult, string> = {
    PASS: "",
    FAIL: " (a request of the extension went to a host that is not loopback)",
    INCONCLUSIVE:
      " (no request of the extension; the bridge request is missing, so the log cannot show that" +
      " the filter works: check the extension id and that the soak ran while Chrome logged)",
  };
  console.log(`RESULT: ${result}${reasons[result]}`);
  return EXIT_CODES[result];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
