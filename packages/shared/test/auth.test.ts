import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  AUTH_REPLAY_SECONDS,
  AUTH_SUBPROTOCOL_PREFIX,
  AUTH_WINDOW_SECONDS,
  buildAuthSubprotocol,
  computeClientMac,
  computeServerProof,
  generateNonce,
  parseAuthSubprotocol,
  SUBPROTOCOL_CONTROL,
  SUBPROTOCOL_EXTENSION,
} from "../src/index.js";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCde";
const TS = 1_700_000_000;
const NONCE = "AAECAwQFBgcICQoLDA0ODw";
// Fixed vector, computed with node:crypto createHmac.
const VECTOR_MAC = "ZtwE9FzLb4M1jbr_6i0-KJfo44t6rP5nbi8eJdhkCyw";
const VECTOR_PROOF = "wPmW8Mc2E1UYPG7V2SP4uMr3OPCWSOPhF3o53m86-TY";

function reference(message: string): string {
  return createHmac("sha256", TOKEN).update(message).digest("base64url");
}

describe("auth helpers", () => {
  it("has the D-040 constants", () => {
    expect(AUTH_SUBPROTOCOL_PREFIX).toBe("lbm-auth.");
    expect(AUTH_WINDOW_SECONDS).toBe(120);
    expect(AUTH_REPLAY_SECONDS).toBe(300);
  });

  it("matches the fixed vectors", async () => {
    expect(await computeClientMac(TOKEN, SUBPROTOCOL_EXTENSION, TS, NONCE)).toBe(VECTOR_MAC);
    expect(await computeServerProof(TOKEN, NONCE)).toBe(VECTOR_PROOF);
  });

  it("computes the client mac like node:crypto for both roles", async () => {
    for (const role of [SUBPROTOCOL_EXTENSION, SUBPROTOCOL_CONTROL]) {
      const expected = reference(`lbm-client|${role}|${TS}|${NONCE}`);
      expect(await computeClientMac(TOKEN, role, TS, NONCE)).toBe(expected);
      expect(expected).toHaveLength(43);
    }
  });

  it("computes the server proof like node:crypto", async () => {
    expect(await computeServerProof(TOKEN, NONCE)).toBe(reference(`lbm-server|${NONCE}`));
  });

  it("builds and parses the auth subprotocol", async () => {
    const built = await buildAuthSubprotocol({
      token: TOKEN,
      role: SUBPROTOCOL_EXTENSION,
      ts: TS,
      nonce: NONCE,
    });
    expect(built).toBe(`lbm-auth.${TS}.${NONCE}.${VECTOR_MAC}`);
    expect(parseAuthSubprotocol(built)).toEqual({ ts: TS, nonce: NONCE, mac: VECTOR_MAC });
    expect(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(built)).toBe(true);
  });

  it("rejects malformed auth subprotocols", () => {
    const mac = "a".repeat(43);
    expect(parseAuthSubprotocol(`lbm-token.${TOKEN}`)).toBeUndefined();
    expect(parseAuthSubprotocol(`lbm-auth.${TS}.${NONCE}`)).toBeUndefined();
    expect(parseAuthSubprotocol(`lbm-auth.${TS}.${NONCE}.${mac}.x`)).toBeUndefined();
    expect(parseAuthSubprotocol(`lbm-auth.x.${NONCE}.${mac}`)).toBeUndefined();
    expect(parseAuthSubprotocol(`lbm-auth.${TS}.short.${mac}`)).toBeUndefined();
    expect(parseAuthSubprotocol(`lbm-auth.${TS}.${NONCE}.short`)).toBeUndefined();
  });

  it("generates 22-character base64url nonces that differ", () => {
    const a = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(generateNonce()).not.toBe(a);
  });
});
