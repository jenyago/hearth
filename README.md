# Hearth

Hearth is a family circle for checking where kids and relatives are. Open it and the first thing you see is a short answer: who is home, who is at school, and where grandpa is. The map sits beside that list. Saved places light up when someone arrives or leaves.

It is a web app and installable PWA with its own small sync server. Nobody is tracked without opting in: a person appears only after they join, and their location is sent only while their **Sharing** switch is on.

## Two circles

| | Demo circle | Live circle |
| --- | --- | --- |
| Who | A fictional, simulated Madrid family | People who joined with an invite |
| Where data lives | This browser only | The Hearth server, cached in each browser |
| Location | This phone's GPS stays on the phone | Sent to the circle while Sharing is on |

The demo is there so the app is useful before anyone joins. Switch between them with the bar under the header. Live location updates pause while the demo is on screen, and the bar says so.

## Features

- **People**: "Where are they" cards for kids and grandpa, distance, battery, last update, accuracy and recent path.
- **Invites**: single- or multi-use codes and `/join/<code>` links, with expiry and revocation. A code is shown once.
- **Places**: home, school, work, family or other; 70 / 140 / 240 m presets or 30–2000 m; create, edit, delete. Arrivals and departures are logged, with a 1.15× exit margin so edges do not flicker.
- **Check-ins, pings and a log**: ask someone to check in, they reply from their phone; ping the circle (once per 15 s); paged event history (newest 500 kept).
- **GPS**: explicit opt-in, with requesting, active, denied, unavailable, timeout and unsupported states. Without GPS you can drop yourself on the map center.
- **Offline**: the app shell loads without a network; changes queue and send on reconnect.

### Roles

The person who creates a circle owns it. Only the owner can create or revoke invites, remove other people, or edit their names. Everyone can manage places, rename the circle, ask for check-ins, ping, edit themselves and leave. If the owner leaves, the longest-standing member takes over. When the last person leaves, the circle and its data are deleted.

### Limits

- **Not an emergency service.** A ping does not call anyone.
- **No background tracking or push.** Browsers suspend GPS and timers when the app is closed or the screen is locked. Others see your last position and its age, and notice pings and check-ins only while the app is open.
- **Pausing keeps your last position visible**, marked as paused. Nothing newer is read or sent. A pause made offline reaches the circle when you reconnect.
- **Offline movement is not replayed.** Only the latest position is queued, so places crossed while offline are not logged. Queued pings and check-in requests expire after 5 minutes.
- Use one tab per browser: two tabs share one offline queue.
- Accounts are per device. Clearing browser data signs that device out; ask the owner for a new invite. If the owner's device is lost, the circle has no way to hand ownership over.

## Run it locally

Needs Node 24 or newer (it runs TypeScript directly and uses the built-in `node:sqlite`).

```sh
npm ci
cp .env.example .env      # optional
npm run dev:server        # API on http://127.0.0.1:8787
npm run dev               # app on http://localhost:5173, proxies /api
```

Production on one host:

```sh
npm run build
npm start                 # serves dist/ and the API on PORT
```

| Script | Does |
| --- | --- |
| `dev`, `dev:server` | Vite dev server; API with reload |
| `build`, `preview`, `start` | Build; preview the build (needs the API running); production server |
| `lint`, `typecheck`, `test` | ESLint with zero warnings; `tsc` strict; Vitest |
| `icons` | Re-render the app icons |

Geolocation and service workers need HTTPS everywhere except `localhost`, so testing on a real phone needs a TLS front end.

## Environment variables

| Variable | Used by | Default | Meaning |
| --- | --- | --- | --- |
| `PORT`, `HOST` | server | `8787`, `127.0.0.1` | Listen address |
| `DB_PATH` | server | `./data/hearth.db` | SQLite file (WAL). Put it on a persistent volume |
| `CORS_ORIGINS` | server | empty | Comma-separated origins allowed cross-origin |
| `TRUST_PROXY` | server | `0` | `1` reads the client address from the last `X-Forwarded-For` entry |
| `STATIC_DIR` | server | `./dist` | Built app to serve |
| `VITE_CARTO_KEY` | build | empty | CARTO basemap key (public by design) |
| `VITE_API_URL` | build | empty | API origin, only if hosted apart from the app |

There are no server secrets: tokens and invite codes are random, and only their hashes are stored.

## Map

[Leaflet](https://leafletjs.org/) with attribution always on screen.

CARTO's dark tiles now require an API key: without one, every tile is stamped "API key required". Get a key at <https://carto.com/basemaps/apikey> and set `VITE_CARTO_KEY` before building. It is free for non-commercial use and, within a monthly limit, for commercial use; read [their terms](https://carto.com/legal/basemap-terms/).

Without a key the map uses OpenStreetMap's standard tiles, darkened with a CSS filter. That server is donation-funded with a [usage policy](https://operations.osmfoundation.org/policies/tiles/) and no guarantee, so use a key or another provider for more than family-scale traffic.

Either provider sees the viewer's IP address and which map area is on screen.

## Architecture

```
shared/   zod schemas, geofencing, text cleaning, security headers (used by both sides)
server/   Hono on Node: app.ts (HTTP), service.ts (rules), db.ts (SQLite), ratelimit.ts
src/
  lib/hearth/        store.ts (demo), live.ts + ops.ts (sync), view.ts (one view of either),
                     gps.ts + use-gps.ts, pwa.ts, tiles.ts
  components/hearth/ shell, banners, dialogs, panels, map
public/   manifest, service worker, icons, _headers
tests/    server API, shared logic, stores, sync, GPS, components
```

React 19, TypeScript (strict), Vite, Tailwind CSS v4, Zustand, Leaflet, Lucide, Zod, Hono. Fonts (Fraunces, Outfit) are bundled, not loaded from a third party.

**Sync.** The client polls every 5 s while visible; an unchanged circle costs one small reply. Writes go into an outbox that is applied on top of the last server state, so the screen updates at once. Network errors, 429 and 5xx keep the item queued; other refusals drop it and say why. The server is the authority for arrivals and departures.

### API

All bodies are JSON. Circle routes need `Authorization: Bearer <token>`; a token only ever reaches its own circle.

| Route | |
| --- | --- |
| `GET /api/health` | Health check |
| `POST /api/circles` | Create a circle, returns a session |
| `POST /api/invites/preview`, `/redeem` | Look up or use an invite code |
| `GET /api/circles/:id[?since=version]`, `PATCH` | State; rename |
| `GET …/events?before=&limit=` | Paged log |
| `GET`, `POST …/invites`; `DELETE …/invites/:inviteId` | Invites (owner) |
| `GET …/members`; `PATCH`, `DELETE …/members/:memberId` | Members |
| `PUT …/location`, `PUT …/sharing` | Your own position and sharing switch |
| `POST …/places`; `PATCH`, `DELETE …/places/:placeId` | Places |
| `POST …/checkins`, `…/checkins/:id/reply`, `…/ping` | Check-ins and pings |

## Security

- Device tokens are 256-bit random values, stored as SHA-256. Invite codes are about 79 bits, stored hashed, with expiry, use limits and revocation.
- Every circle route checks membership; another circle answers 404.
- Zod validates and bounds all input; unknown fields, out-of-range coordinates and bodies over 16 KB are rejected. Control and bidi characters are stripped. React and an HTML escaper handle output.
- Rate limits per address (tightest on invite guessing and circle creation) and per member. They are in memory, so run one server process.
- Errors never carry stack traces or internals.
- The browser keeps its token in `localStorage`, protected by the content policy below.
- Data at rest is not encrypted by the app. Protect the database file and its backups: they hold family locations.

### Headers

Defined once in `shared/security.ts`, applied by the server and `vite preview`, and written to `public/_headers` (a test keeps them identical):

- `Content-Security-Policy`: `'self'`, plus the two tile hosts for images and connections; no inline or `eval` script; `frame-ancestors 'none'`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: geolocation=(self), camera=(), microphone=(), payment=()`
- `Cross-Origin-Opener-Policy: same-origin`

The Vite **dev** server alone also allows inline scripts, styles and websockets, which hot reload needs. HSTS with `preload` and `includeSubDomains` affects the whole domain; check that before serving from a shared one.

## PWA

`public/manifest.webmanifest` with any and maskable icons. `public/sw.js` precaches the app shell, serves it when navigation fails, and caches up to 300 viewed map tiles for 7 days. API responses are never cached. A new version waits until the person taps **Reload**.

## Deployment

**One Node host (simplest).** `npm ci && npm run build && npm start` behind a TLS reverse proxy. Set `HOST`, `DB_PATH` on a persistent volume, and `TRUST_PROXY=1` if the proxy overwrites `X-Forwarded-For`. Without it, everyone behind the proxy shares one rate limit. Back up the database with `sqlite3 hearth.db ".backup copy.db"`.

**Static host plus API.** The server needs a real Node process and a disk, so Cloudflare Pages can host only the app. Build with `VITE_API_URL=https://api.example.com` (which also adds that origin to `dist/_headers`), deploy `dist/`, and set `CORS_ORIGINS` on the API to the app's origin. Pages serves `index.html` for `/join/<code>` as long as the build has no `404.html`.

## Design notes

One accent (copper) on warm ink; Fraunces for display, Outfit for text. Tap targets are at least 44 px. On a phone the map is on top and the circle is a sheet; from 768 px the circle is a 24 rem column. Motion is reduced when the system asks.
