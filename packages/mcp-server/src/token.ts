import { loadConfig } from "./config.js";

// CLI for `npm run token`. It is the only server file that may write to stdout (D-037).
const { token } = loadConfig();
if (!token.ok) {
  process.stderr.write(`${token.reason}\n`);
  process.exit(1);
}
if (token.createdAt) process.stderr.write(`Created token file ${token.createdAt}\n`);
process.stdout.write(`${token.token}\n`);
