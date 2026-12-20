/** Single source for the security headers used by the API server, Vite and static hosting. */

// CARTO when an API key is configured, OpenStreetMap otherwise.
const TILES = ["https://basemaps.cartocdn.com", "https://tile.openstreetmap.org"];

function csp(directives: Record<string, readonly string[]>): string {
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

function policy(apiOrigin: string | undefined, dev: boolean): string {
  const api = apiOrigin ? [apiOrigin] : [];
  // Vite dev needs an inline React refresh preamble, injected styles and a websocket.
  const inline = dev ? ["'unsafe-inline'"] : [];
  const sockets = dev ? ["ws:"] : [];
  return csp({
    "default-src": ["'self'"],
    "script-src": ["'self'", ...inline],
    "style-src": ["'self'", ...inline],
    "img-src": ["'self'", "data:", ...TILES],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...TILES, ...api, ...sockets],
    "worker-src": ["'self'"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  });
}

function headers(apiOrigin: string | undefined, dev: boolean): Record<string, string> {
  return {
    "Content-Security-Policy": policy(apiOrigin, dev),
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(self), camera=(), microphone=(), payment=()",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
  };
}

export function securityHeaders(apiOrigin?: string): Record<string, string> {
  return headers(apiOrigin, false);
}

export function devSecurityHeaders(): Record<string, string> {
  return headers(undefined, true);
}

/** Cloudflare Pages `_headers` file. */
export function renderHeadersFile(apiOrigin?: string): string {
  const all = Object.entries(securityHeaders(apiOrigin)).map(([k, v]) => `  ${k}: ${v}`);
  return [
    "/*",
    ...all,
    "",
    "/assets/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
    "/sw.js",
    "  Cache-Control: no-cache",
    "",
  ].join("\n");
}
