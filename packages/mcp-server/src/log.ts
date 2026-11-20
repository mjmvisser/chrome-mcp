import type { LogLevel } from "./config.js";

const ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };

export interface Logger {
  error(message: string): void;
  warn(message: string): void;
  info(message: string): void;
  debug(message: string): void;
}

export interface LoggerOptions {
  level: LogLevel;
  /** Returns the configured token, if any. Its value is redacted in every line. */
  secret?: () => string | undefined;
  /** Output function. The default writes to stderr. */
  write?: (line: string) => void;
}

export function redact(text: string, secret?: string): string {
  let out = text
    .replace(/lbm-token\.[^\s,;"']*/g, "lbm-token.[redacted]")
    .replace(/lbm-auth\.[^\s,;"']*/g, "lbm-auth.[redacted]")
    .replace(/Bearer\s+[^\s,;"']+/gi, "Bearer [redacted]");
  if (secret) out = out.split(secret).join("[redacted]");
  return out;
}

export function createLogger(options: LoggerOptions): Logger {
  const write = options.write ?? ((line: string) => process.stderr.write(line));
  const emit = (level: LogLevel, message: string): void => {
    if (ORDER[level] > ORDER[options.level]) return;
    write(`${new Date().toISOString()} ${level} ${redact(message, options.secret?.())}\n`);
  };
  return {
    error: (message) => emit("error", message),
    warn: (message) => emit("warn", message),
    info: (message) => emit("info", message),
    debug: (message) => emit("debug", message),
  };
}
