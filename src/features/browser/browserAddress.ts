// Turns what the developer typed into something the browser core will accept, like a normal
// browser: a web address, a DuckDuckGo search, nothing, or an inline refusal.
//
// The address bar never hands a scheme the core would reject to the native layer (A1): file:,
// data:, javascript:, mailto: and every other explicit non-web scheme is refused here first, so a
// typed or pasted value cannot open a local file, run a script or start a download. A bare term
// such as `news today` becomes a URL-encoded search everywhere the web is reachable (A8), while a
// host such as `localhost:3000` or `example.com` is opened as a site (R4).

/** The one search base; a search term is appended URL-encoded. */
export const SEARCH_BASE = "https://duckduckgo.com/?q=";

/** The longest address the core accepts, mirrored here so an over-long field is refused inline. */
export const MAX_ADDRESS_LENGTH = 8192;

/** The neutral start address; it is never shown in the address bar and never a search term. */
export const START_ADDRESS = "about:blank";

export type AddressIntent =
  | { kind: "none" }
  | { kind: "url"; url: string }
  | { kind: "search"; url: string }
  | { kind: "refused"; message: string };

const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const LOCAL_HOST = /^localhost(:\d{1,5})?$/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}(:\d{1,5})?$/;
const IPV6 = /^\[[0-9a-fA-F:.]+\](:\d{1,5})?$/;
const DOMAIN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d{1,5})?$/;

/** The readable scheme of `value`, or `null` when it has none. */
export function schemeOf(value: string): string | null {
  const match = SCHEME.exec(value);
  return match ? match[1] : null;
}

/** True only for a plain web address: http, https or the neutral about:blank (A1). */
export function isWebAddress(value: string): boolean {
  if (value === "" || value.length > MAX_ADDRESS_LENGTH) return false;
  if (value.toLowerCase() === START_ADDRESS) return true;
  const scheme = schemeOf(value);
  if (!scheme) return false;
  const lower = scheme.toLowerCase();
  return lower === "http" || lower === "https";
}

/** What the address bar shows for a page address: nothing for the neutral start page. */
export function displayAddress(url: string): string {
  return url.toLowerCase() === START_ADDRESS ? "" : url;
}

/**
 * Resolve a typed value. Explicit non-web schemes are refused rather than searched (A1, A8); a
 * bare host is given a scheme (http for local hosts and explicit ports, https otherwise); anything
 * else with spaces or no host shape is a web search.
 */
export function resolveAddress(input: string): AddressIntent {
  const raw = input.trim();
  if (raw === "") return { kind: "none" };
  if (raw.length > MAX_ADDRESS_LENGTH) {
    return {
      kind: "refused",
      message: `An address can be at most ${MAX_ADDRESS_LENGTH} characters.`,
    };
  }

  const scheme = schemeOf(raw);
  if (scheme) {
    const lower = scheme.toLowerCase();
    if (lower === "http" || lower === "https") return { kind: "url", url: raw };
    if (lower === "about" && raw.toLowerCase() === START_ADDRESS) {
      return { kind: "url", url: START_ADDRESS };
    }
    const rest = raw.slice(scheme.length + 1);
    // `localhost:3000` and `example.com:8080` read as host:port, not as a scheme. Every other
    // explicit scheme (file:, data:, javascript:, mailto:, ...) is refused before any native call.
    const hostPort = (lower === "localhost" || lower.includes(".")) && isPortOnly(rest);
    if (!hostPort) {
      return {
        kind: "refused",
        message: "Only web addresses (http, https or about:blank) can be opened.",
      };
    }
  }

  const authority = raw.split(/[/?#]/, 1)[0] ?? raw;
  if (looksLikeHost(authority)) {
    return { kind: "url", url: `${schemeFor(authority)}://${raw}` };
  }
  return { kind: "search", url: SEARCH_BASE + encodeURIComponent(raw) };
}

function isPortOnly(rest: string): boolean {
  return /^\d{1,5}(?:[/?#].*)?$/.test(rest);
}

function looksLikeHost(value: string): boolean {
  if (value === "" || /\s/.test(value) || value.includes("@")) return false;
  return (
    LOCAL_HOST.test(value) ||
    IPV4.test(value) ||
    IPV6.test(value) ||
    DOMAIN.test(value)
  );
}

function schemeFor(authority: string): "http" | "https" {
  const port = /:(\d{1,5})$/.exec(authority);
  if (port) return port[1] === "443" ? "https" : "http";
  return LOCAL_HOST.test(authority) || IPV4.test(authority) || IPV6.test(authority)
    ? "http"
    : "https";
}
