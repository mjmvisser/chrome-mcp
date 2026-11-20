// Mutual HMAC authentication (D-040, TSD-01 section 2). The helpers use WebCrypto
// (`globalThis.crypto.subtle`), which Node 22 and Chrome both provide.

// This package builds without DOM or Node types. These are the globals that Node 22 and
// Chrome both have.
declare function btoa(data: string): string;
declare class TextEncoder {
  encode(input: string): Uint8Array;
}
interface WebCrypto {
  getRandomValues(array: Uint8Array): Uint8Array;
  subtle: {
    importKey(
      format: "raw",
      key: Uint8Array,
      algorithm: { name: "HMAC"; hash: "SHA-256" },
      extractable: boolean,
      usages: string[],
    ): Promise<unknown>;
    sign(algorithm: "HMAC", key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
  };
}
const webCrypto = (): WebCrypto => (globalThis as unknown as { crypto: WebCrypto }).crypto;

export const AUTH_SUBPROTOCOL_PREFIX = "lbm-auth.";
/** Largest accepted difference between the client `ts` and the server clock, in seconds. */
export const AUTH_WINDOW_SECONDS = 120;
/** How long the server remembers a nonce, in seconds. */
export const AUTH_REPLAY_SECONDS = 300;
export const AUTH_NONCE_BYTES = 16;

const NONCE_REGEX = /^[A-Za-z0-9_-]{22}$/;
const MAC_REGEX = /^[A-Za-z0-9_-]{43}$/;
const TS_REGEX = /^[0-9]{1,15}$/;

export interface AuthParts {
  ts: number;
  nonce: string;
  mac: string;
}

export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A new random nonce: 16 bytes, base64url, 22 characters. */
export function generateNonce(): string {
  return base64url(webCrypto().getRandomValues(new Uint8Array(AUTH_NONCE_BYTES)));
}

/** The HMAC message of the client proof. `role` is the role subprotocol. */
export function clientProofMessage(role: string, ts: number | string, nonce: string): string {
  return `lbm-client|${role}|${ts}|${nonce}`;
}

/** The HMAC message of the server proof. */
export function serverProofMessage(nonce: string): string {
  return `lbm-server|${nonce}`;
}

async function hmac(token: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await webCrypto().subtle.importKey(
    "raw",
    encoder.encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await webCrypto().subtle.sign("HMAC", key, encoder.encode(message));
  return base64url(new Uint8Array(mac));
}

/** The `mac` part of the auth subprotocol. */
export function computeClientMac(
  token: string,
  role: string,
  ts: number | string,
  nonce: string,
): Promise<string> {
  return hmac(token, clientProofMessage(role, ts, nonce));
}

/** The `serverProof` value of the `hello` and `bridge.release` results. */
export function computeServerProof(token: string, nonce: string): Promise<string> {
  return hmac(token, serverProofMessage(nonce));
}

/** Builds `lbm-auth.<ts>.<nonce>.<mac>`. */
export async function buildAuthSubprotocol(input: {
  token: string;
  role: string;
  ts: number;
  nonce: string;
}): Promise<string> {
  const mac = await computeClientMac(input.token, input.role, input.ts, input.nonce);
  return `${AUTH_SUBPROTOCOL_PREFIX}${input.ts}.${input.nonce}.${mac}`;
}

/** Parses an auth subprotocol. Returns undefined if it is not well formed. */
export function parseAuthSubprotocol(protocol: string): AuthParts | undefined {
  if (!protocol.startsWith(AUTH_SUBPROTOCOL_PREFIX)) return undefined;
  const parts = protocol.slice(AUTH_SUBPROTOCOL_PREFIX.length).split(".");
  const [ts, nonce, mac] = parts;
  if (parts.length !== 3 || ts === undefined || nonce === undefined || mac === undefined) {
    return undefined;
  }
  if (!TS_REGEX.test(ts) || !NONCE_REGEX.test(nonce) || !MAC_REGEX.test(mac)) return undefined;
  return { ts: Number(ts), nonce, mac };
}
