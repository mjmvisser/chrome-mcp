// Privacy check, part 3 (B-094, D-136): the server processes use only loopback sockets.
// Run it with `npm run privacy:sockets`. The soak test (B-092) runs the same check after each call.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The end of the server path in the command line of a server process. */
const SERVER_ENTRY = "mcp-server/dist/index.js";

/** Pids of the processes that run the MCP server, from `/proc/<pid>/cmdline`. */
export function serverPids(): Set<number> {
  const pids = new Set<number>();
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    let argv: string[];
    try {
      argv = readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0");
    } catch {
      continue; // The process ended, or it belongs to another user.
    }
    if (argv.some((arg) => arg.endsWith(SERVER_ENTRY))) pids.add(Number(name));
  }
  return pids;
}

/** The host of an `ss` address: `127.0.0.1:80`, `[::1]:80`, `127.0.0.53%lo:53`, or `*:*`. */
export function addressHost(address: string): string {
  const host = address.slice(0, address.lastIndexOf(":"));
  return host.replace(/^\[(.*)\]$/, "$1").replace(/%.*$/, "");
}

export function isLoopbackHost(host: string): boolean {
  return /^127\.\d+\.\d+\.\d+$/.test(host) || host === "::1" || /^::ffff:127\./i.test(host);
}

const WILDCARD_HOSTS = new Set(["*", "0.0.0.0", "::"]);

export interface SocketLine {
  line: string;
  pids: number[];
  violation?: string;
}

/**
 * Parse the output of `ss -tunapH` and keep the sockets of `pids`. A local address must be
 * loopback. A peer address must be loopback, or a wildcard on a `LISTEN` or `UNCONN` socket.
 */
export function serverSockets(ssOutput: string, pids: Set<number>): SocketLine[] {
  const sockets: SocketLine[] = [];
  for (const line of ssOutput.split("\n")) {
    const owners = [...line.matchAll(/pid=(\d+)/g)].map((m) => Number(m[1]));
    if (!owners.some((pid) => pids.has(pid))) continue;
    const [, state, , , local = "", peer = ""] = line.trim().split(/\s+/);
    const localHost = addressHost(local);
    const peerHost = addressHost(peer);
    const unconnected = state === "LISTEN" || state === "UNCONN";
    let violation: string | undefined;
    if (!isLoopbackHost(localHost)) violation = `local address ${local} is not loopback`;
    else if (!isLoopbackHost(peerHost) && !(unconnected && WILDCARD_HOSTS.has(peerHost))) {
      violation = `peer address ${peer} is not loopback`;
    }
    sockets.push({ line: line.trim(), pids: owners, violation });
  }
  return sockets;
}

/** Run `ss -tunapH` (TCP and UDP, all states, D-136) and check the server sockets. */
export function checkServerSockets(): { pids: Set<number>; sockets: SocketLine[] } {
  const pids = serverPids();
  const output = execFileSync("ss", ["-tunapH"], { encoding: "utf8" });
  return { pids, sockets: serverSockets(output, pids) };
}

function main(): number {
  const { pids, sockets } = checkServerSockets();
  console.log(`server processes: ${pids.size > 0 ? [...pids].join(", ") : "none"}`);
  for (const socket of sockets) {
    console.log(`${socket.violation ? "FAIL" : "ok  "}  ${socket.line}`);
    if (socket.violation) console.log(`      ${socket.violation}`);
  }
  if (sockets.length === 0) {
    console.log("RESULT: FAIL (no server socket found; start a server, for example Claude Code)");
    return 1;
  }
  const failed = sockets.filter((s) => s.violation).length;
  console.log(`RESULT: ${failed === 0 ? "PASS" : `FAIL (${failed} sockets not on loopback)`}`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
