// Parent process for the B-026 parent-death test. The test SIGKILLs this process.
// argv: server file, mode ("raw" or "sdk"), stage, preload (URL-encoded, may be empty).
// Env: the server environment. Prints "pid <n>" when the stage is reached.
import { spawn } from "node:child_process";
import { writeSync } from "node:fs";

const [serverFile, mode, stage, preload] = process.argv.slice(2);
const nodeArgs = preload ? ["--import", `data:text/javascript,${preload}`] : [];

function reached(pid) {
  writeSync(1, `pid ${pid}\n`);
}

if (mode === "raw") {
  const child = spawn(process.execPath, [...nodeArgs, serverFile], {
    env: process.env,
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    if (stage === "listening" && stderr.includes("bridge listening")) reached(child.pid);
  });
  if (stage === "initialized") {
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "orphan-parent", version: "0.0.0" },
        },
      }) + "\n",
    );
    child.stderr.on("data", () => {
      if (stderr.includes("server started")) reached(child.pid);
    });
  } else if (stage === "start") {
    reached(child.pid);
  }
} else {
  const { Client } = await import("@modelcontextprotocol/client");
  const { StdioClientTransport } = await import("@modelcontextprotocol/client/stdio");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [...nodeArgs, serverFile],
    env: process.env,
    stderr: "ignore",
  });
  if (stage === "start") {
    // The transport starts the child in connect(); do not wait for initialize.
    const client = new Client({ name: "orphan-parent", version: "0.0.0" });
    void client.connect(transport);
    reached(transport.pid);
  } else {
    const client = new Client({ name: "orphan-parent", version: "0.0.0" });
    await client.connect(transport);
    if (stage === "listening") await client.listTools();
    reached(transport.pid);
  }
}
setInterval(() => {}, 1000);
