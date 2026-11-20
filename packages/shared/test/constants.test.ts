import { describe, expect, it } from "vitest";
import {
  EXTENSION_PONG_TIMEOUT_MS,
  MAX_PAYLOAD_BYTES,
  PING_INTERVAL_MS,
  SERVER_IDLE_TIMEOUT_MS,
} from "../src/index.js";

describe("TSD-01 bridge constants", () => {
  it("matches the heartbeat and payload values", () => {
    expect(SERVER_IDLE_TIMEOUT_MS).toBe(60 * 1000);
    expect(PING_INTERVAL_MS).toBe(20 * 1000);
    expect(EXTENSION_PONG_TIMEOUT_MS).toBe(45 * 1000);
    expect(MAX_PAYLOAD_BYTES).toBe(64 * 1024 * 1024);
  });
});
