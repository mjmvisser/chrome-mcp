import { parseHostUrl, parseUrl } from "./urlApi.js";

export type NormalizedUrl = { ok: true; url: string } | { ok: false; message: string };

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/** `host:port` without a scheme, for example `localhost:3000/app`. The host has a dot or is `localhost`. */
const HOST_PORT = /^(localhost|[^:/?#\s]+\.[^:/?#\s]*)(?::\d+)?(?:[/?#]|$)/i;

function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost");
}

/**
 * The URL rules that `navigate` and `tabs_create_mcp` share (TSD-02 section 3.10, D-044).
 * Allowed: `http`, `https`, `about:blank`, `file`. Other schemes fail.
 * A `file` URL passes here. The gate in the extension decides if file access is on.
 * The caller handles the keywords `back`, `forward`, and `reload` before this call.
 */
export function normalizeUrl(input: string): NormalizedUrl {
  const text = input.trim();
  if (text === "") return { ok: false, message: "The url is empty." };

  if (SCHEME.test(text) && !HOST_PORT.test(text)) {
    const url = parseUrl(text);
    if (url?.protocol === "http:" || url?.protocol === "https:" || url?.protocol === "file:") {
      return { ok: true, url: url.href };
    }
    if (text.toLowerCase() === "about:blank") return { ok: true, url: "about:blank" };
    const scheme = text.slice(0, text.indexOf(":") + 1).toLowerCase();
    return {
      ok: false,
      message: `The scheme "${scheme}" is not allowed. Use http, https, file, or about:blank.`,
    };
  }

  // No scheme: probe the host with https, then use http for local hosts.
  const rest = text.replace(/^\/\//, "");
  const probe = parseHostUrl("https", rest);
  if (!probe || probe.hostname === "") {
    return { ok: false, message: `"${text}" is not a valid URL.` };
  }
  const url = parseHostUrl(isLocalHost(probe.hostname) ? "http" : "https", rest);
  if (!url) return { ok: false, message: `"${text}" is not a valid URL.` };
  return { ok: true, url: url.href };
}
