/*
 * Hearth service worker: app-shell precache, map tile cache, offline fallback.
 * The build replaces the two placeholders below. API responses are never cached:
 * they carry family locations.
 */
const BUILD_ID = "__BUILD_ID__";
const PRECACHE = /*__PRECACHE__*/ [];

const SHELL = `hearth-shell-${BUILD_ID}`;
const TILES = "hearth-tiles-v1";
const TILE_LIMIT = 300;
// CARTO allows browser caching for up to 30 days; OpenStreetMap asks for at least 7.
const TILE_MAX_AGE = 7 * 24 * 3600 * 1000;
const TILE_HOSTS = ["basemaps.cartocdn.com", "tile.openstreetmap.org"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" })))),
  );
  // No skipWaiting here: the page asks the person before switching versions.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("hearth-shell-") && key !== SHELL)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

async function navigation(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const shell = await caches.match("/index.html", { cacheName: SHELL, ignoreVary: true });
    if (shell) return shell;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

/** Cache-first for map tiles, each stamped so it can be expired. */
async function tile(request) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(request, { ignoreVary: true });
  if (hit) {
    if (Date.now() - Number(hit.headers.get("x-cached-at")) < TILE_MAX_AGE) return hit;
    await cache.delete(request, { ignoreVary: true });
  }
  const response = await fetch(request);
  if (response.ok) {
    const headers = new Headers(response.headers);
    headers.set("x-cached-at", String(Date.now()));
    const body = await response.clone().blob();
    await cache.put(request, new Response(body, { status: response.status, headers }));
    const keys = await cache.keys();
    await Promise.all(
      keys.slice(0, Math.max(0, keys.length - TILE_LIMIT)).map((key) => cache.delete(key)),
    );
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (TILE_HOSTS.includes(url.hostname)) {
    event.respondWith(tile(request));
    return;
  }
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") {
    event.respondWith(navigation(request));
    return;
  }
  if (url.pathname.startsWith("/assets/") || PRECACHE.includes(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});
