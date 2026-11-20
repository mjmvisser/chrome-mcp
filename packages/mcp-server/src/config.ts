import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PORT, TOKEN_REGEX } from "@local-browser-mcp/shared";

export const LOG_LEVELS = ["error", "warn", "info", "debug"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type TokenResult =
  { ok: true; token: string; createdAt?: string } | { ok: false; reason: string };

export interface Config {
  dataDir: string;
  port: number;
  host: string;
  extensionId: string | undefined;
  imageTier: "standard" | "high";
  sessionLabel: string | undefined;
  connectGraceMs: number;
  logLevel: LogLevel;
  token: TokenResult;
  /** Messages about invalid values. The server uses the default and logs each one. */
  warnings: string[];
}

const LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"];

type Env = Record<string, string | undefined>;

/** The module is in `<root>/packages/mcp-server/{src,dist}`, three levels below the root. */
export function defaultDataDir(moduleUrl: string = import.meta.url): string {
  const moduleDir = dirname(fileURLToPath(moduleUrl));
  return join(resolve(moduleDir, "..", "..", ".."), ".local-browser-mcp");
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code ? `${code}: ${error.message}` : error.message;
  }
  return String(error);
}

/** Never throws. Returns the token, or the reason it is not usable (TSD-03 section 2). */
export function loadToken(env: Env, dataDir: string): TokenResult {
  const fromEnv = env.LOCAL_BROWSER_MCP_TOKEN;
  if (fromEnv !== undefined) {
    return TOKEN_REGEX.test(fromEnv)
      ? { ok: true, token: fromEnv }
      : {
          ok: false,
          reason:
            "LOCAL_BROWSER_MCP_TOKEN is not 43 base64url characters (A-Z, a-z, 0-9, _, -). " +
            "Unset it to use the token file.",
        };
  }
  const file = join(dataDir, "token");
  try {
    const token = readFileSync(file, "utf8").trim();
    return TOKEN_REGEX.test(token)
      ? { ok: true, token }
      : {
          ok: false,
          reason: `token file ${file} is not 43 base64url characters. Run "npm run token" or delete the file.`,
        };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      return { ok: false, reason: `cannot read token file ${file} (${describe(error)})` };
    }
  }
  const token = randomBytes(32).toString("base64url");
  try {
    mkdirSync(dataDir, { recursive: true });
    // Write a temp file first, then link it: `token` never exists in a partial state.
    const temp = join(dataDir, `.token.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    writeFileSync(temp, token + "\n", { mode: 0o600, flag: "wx" });
    try {
      linkSync(temp, file);
    } finally {
      try {
        unlinkSync(temp);
      } catch {
        // The temp file is already gone.
      }
    }
    return { ok: true, token, createdAt: file };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return loadToken(env, dataDir);
    return { ok: false, reason: `cannot create token file ${file} (${describe(error)})` };
  }
}

function parseInteger(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
  warnings: string[],
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (/^\d+$/.test(raw) && value >= min && value <= max) return value;
  warnings.push(`${name}="${raw}" is not an integer from ${min} to ${max}; using ${fallback}`);
  return fallback;
}

function parseChoice<T extends string>(
  env: Env,
  name: string,
  choices: readonly T[],
  fallback: T,
  warnings: string[],
): T {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const match = choices.find((choice) => choice === raw);
  if (match) return match;
  warnings.push(`${name}="${raw}" is not one of ${choices.join(", ")}; using ${fallback}`);
  return fallback;
}

export function loadConfig(env: Env = process.env, moduleUrl: string = import.meta.url): Config {
  const warnings: string[] = [];
  const dataDir = resolve(env.LOCAL_BROWSER_MCP_DATA_DIR || defaultDataDir(moduleUrl));
  const nonEmpty = (name: string): string | undefined => env[name] || undefined;
  const host = nonEmpty("LOCAL_BROWSER_MCP_HOST") ?? "127.0.0.1";
  if (!LOOPBACK_HOSTS.includes(host.toLowerCase())) {
    warnings.push(
      `LOCAL_BROWSER_MCP_HOST="${host}" is not a loopback address. The bridge is reachable from other machines and the token is the only protection (D-002).`,
    );
  }
  return {
    dataDir,
    port: parseInteger(env, "LOCAL_BROWSER_MCP_PORT", DEFAULT_PORT, 1, 65535, warnings),
    host,
    extensionId: nonEmpty("LOCAL_BROWSER_MCP_EXTENSION_ID"),
    imageTier: parseChoice(
      env,
      "LOCAL_BROWSER_MCP_IMAGE_TIER",
      ["standard", "high"],
      "standard",
      warnings,
    ),
    sessionLabel: nonEmpty("LOCAL_BROWSER_MCP_SESSION_LABEL"),
    connectGraceMs: parseInteger(
      env,
      "LOCAL_BROWSER_MCP_CONNECT_GRACE_MS",
      5000,
      0,
      600_000,
      warnings,
    ),
    logLevel: parseChoice(env, "LOCAL_BROWSER_MCP_LOG", LOG_LEVELS, "info", warnings),
    token: loadToken(env, dataDir),
    warnings,
  };
}
