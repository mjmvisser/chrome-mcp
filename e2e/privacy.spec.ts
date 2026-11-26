import { expect, test } from "@playwright/test";
import { classifyUrl, scanJs, scanText, urlHost } from "./privacy-bundles.js";
import { EXIT_CODES, NetLogFilter, requestRows } from "./privacy-netlog.js";
import { addressHost, serverSockets } from "./privacy-sockets.js";

// B-094: the pure parts of the privacy check (D-136). No browser.
test("classifyUrl separates loopback, non-network schemes, reviewed, and other URLs", () => {
  expect(classifyUrl("ws://127.0.0.1:${}/")).toBe("loopback");
  expect(classifyUrl("http://localhost/")).toBe("loopback");
  expect(classifyUrl("http://app.localhost:3000/x")).toBe("loopback");
  expect(classifyUrl("http://[::1]:80/")).toBe("loopback");
  expect(classifyUrl("chrome-extension://${}/options.html")).toBe("non-network scheme");
  expect(classifyUrl("https://json-schema.org/draft/2020-12/schema")).toBe("reviewed");
  expect(classifyUrl("http://[${}]")).toBe("reviewed");
  expect(classifyUrl("https://example.com/collect")).toBe("unreviewed");
  expect(classifyUrl("http://${}/")).toBe("unreviewed");
  expect(classifyUrl("//cdn.example.com/x.js")).toBe("unreviewed");
  expect(classifyUrl("http://localhost.example.com/")).toBe("unreviewed");
  expect(urlHost("http://user@127.0.0.1:8080/a")).toBe("127.0.0.1");
});

test("scanJs classifies URLs in literals and ignores URLs in comments", () => {
  const source = [
    "// see https://developer.example.org/docs",
    'const a = "https://tracker.example.com/t";',
    "const b = `ws://127.0.0.1:${port}/`;",
    "/* https://other.example.net/ */ const c = /https:\\/\\/x/;",
    'const d = "//cdn.example.com/lib.js";',
    'const e = "a /* https://in-string.example.com/ */ b";',
  ].join("\n");
  const found = scanJs(source).map((f) => `${f.line} ${f.class} ${f.url}`);
  expect(found.sort()).toEqual(
    [
      "1 comment https://developer.example.org/docs",
      "2 unreviewed https://tracker.example.com/t",
      "3 loopback ws://127.0.0.1:${}/",
      "4 comment https://other.example.net/",
      "5 unreviewed //cdn.example.com/lib.js",
      "6 unreviewed https://in-string.example.com/",
    ].sort(),
  );
  expect(scanText('<link href="https://fonts.example.com/a.css">').map((f) => f.class)).toEqual([
    "unreviewed",
  ]);
});

test("serverSockets keeps the server sockets and fails on non-loopback addresses", () => {
  const ss = [
    'tcp   LISTEN 0 511 127.0.0.1:18765 0.0.0.0:* users:(("node",pid=10,fd=18))',
    'tcp   ESTAB  0 0   127.0.0.1:18765 127.0.0.1:40216 users:(("node",pid=10,fd=19))',
    'tcp   ESTAB  0 0   [::1]:5000 [::ffff:127.0.0.1]:6000 users:(("node",pid=11,fd=3))',
    'tcp   ESTAB  0 0   172.17.0.7:47950 34.149.66.165:443 users:(("node",pid=11,fd=14))',
    'udp   UNCONN 0 0   0.0.0.0:5353 0.0.0.0:* users:(("node",pid=10,fd=20))',
    'tcp   ESTAB  0 0   127.0.0.1:41511 1.2.3.4:443 users:(("claude",pid=99,fd=20))',
    'tcp   ESTAB  0 0   127.0.0.1:41000 0.0.0.0:* users:(("node",pid=10,fd=21))',
  ].join("\n");
  const sockets = serverSockets(ss, new Set([10, 11]));
  expect(sockets.map((s) => s.violation)).toEqual([
    undefined,
    undefined,
    undefined,
    "local address 172.17.0.7:47950 is not loopback",
    "local address 0.0.0.0:5353 is not loopback",
    "peer address 0.0.0.0:* is not loopback",
  ]);
  expect(addressHost("127.0.0.53%lo:53")).toBe("127.0.0.53");
  expect(addressHost("[::1]:80")).toBe("::1");
});

/** A small net-log in Chrome's line layout. */
function netLog(events: object[], closed = true): string[] {
  const constants = { logEventTypes: { URL_REQUEST_START_JOB: 2, REQUEST_ALIVE: 1 } };
  const lines = [`{"constants":${JSON.stringify(constants)},`, '"events": ['];
  for (const event of events) lines.push(`${JSON.stringify(event)},`);
  if (closed) lines.push("{}],", '"polledData": {}', "}");
  else lines.push('{"params":{"url":"ws://127.0.0.1:1/","initi');
  return lines;
}

const ID = "gncnabnjnpkmbdcekjmjkfooleidigdk";
const start = (url: string, initiator?: string): object => ({
  params: { initiator, method: "GET", url, request_type: "other" },
  phase: 1,
  source: { id: 1, type: 1 },
  type: 2,
});

function run(lines: string[]): NetLogFilter {
  const filter = new NetLogFilter(ID);
  for (const line of lines) filter.feed(line);
  return filter;
}

test("NetLogFilter keeps the extension requests and judges the hosts (D-136)", () => {
  const bridge = start("ws://127.0.0.1:18765/", `chrome-extension://${ID}`);
  const page = start("https://example.com/", "https://example.com");
  const pass = run(netLog([bridge, page, { phase: 2, source: { id: 1, type: 1 }, type: 2 }]));
  expect(pass.startJobs).toBe(2);
  expect(pass.requests.map((r) => r.host)).toEqual(["127.0.0.1"]);
  expect(pass.result()).toBe("PASS");

  const leak = start("https://telemetry.example.com/x", `chrome-extension://${ID}`);
  expect(run(netLog([bridge, leak])).result()).toBe("FAIL");
  expect(run(netLog([page])).result()).toBe("INCONCLUSIVE");
  expect(run(netLog([bridge], false)).result()).toBe("PASS");
  expect(run(['"events": [', `${JSON.stringify(bridge)},`]).hasConstants).toBe(false);
  expect(EXIT_CODES).toEqual({ PASS: 0, FAIL: 1, INCONCLUSIVE: 2 });
});

test("an unparseable URL of the extension gives a FAIL row with the raw URL", () => {
  const bridge = start("ws://127.0.0.1:18765/", `chrome-extension://${ID}`);
  const broken = start("http://exa mple.com:99999/", `chrome-extension://${ID}`);
  const filter = run(netLog([bridge, broken]));
  expect(filter.result()).toBe("FAIL");
  expect(requestRows(filter.requests)).toEqual([
    "  ok    ws://127.0.0.1:18765  other  (1)",
    "  FAIL  http://exa mple.com:99999/  other  (1)",
  ]);
});
