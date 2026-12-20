import { haversine } from "@shared/geo";
import type { CircleEvent, Member, Place } from "@/lib/hearth/types";

export { haversine, locate } from "@shared/geo";

export function formatDistance(meters: number): string {
  if (meters < 35) return "Here";
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}

/** Distance between two people, or a dash while either has no position. */
export function distanceBetween(a: Member | undefined, b: Member): string {
  if (!a || a.noFix || b.noFix) return "—";
  return formatDistance(haversine(a.lat, a.lng, b.lat, b.lng));
}

export function formatMotion(mps: number): string {
  const kmh = mps * 3.6;
  if (kmh < 1) return "Still";
  if (kmh < 8) return `Walking · ${Math.round(kmh)} km/h`;
  return `On the way · ${Math.round(kmh)} km/h`;
}

export function formatUpdated(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 15) return "Just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hr ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function formatClock(ts: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ts);
}

export function whereLine(member: Member, places: Place[]): string {
  if (member.noFix) return "No location yet";
  const place = places.find((p) => p.id === member.placeId);
  if (place) return `At ${place.name}`;
  let best: { name: string; d: number } | null = null;
  for (const p of places) {
    const d = haversine(member.lat, member.lng, p.lat, p.lng);
    if (!best || d < best.d) best = { name: p.name, d };
  }
  if (best && best.d < 900) return `${formatDistance(best.d)} from ${best.name}`;
  return "Away from saved places";
}

/** A position older than this is shown with its age instead of as motion. */
const STALE_MS = 3 * 60_000;

export function statusLine(member: Member, places: Place[], now = Date.now()): string {
  if (!member.sharing) return `Paused · ${formatUpdated(member.updatedAt, now)}`;
  if (member.noFix) return "No location yet";
  const fresh = now - member.updatedAt < STALE_MS || member.route.length > 0 || member.hold;
  const tail = fresh ? formatMotion(member.speed) : formatUpdated(member.updatedAt, now);
  return `${whereLine(member, places)} · ${tail}`;
}

export function describeEvent(event: CircleEvent, members: Member[], places: Place[]): string {
  const name =
    members.find((m) => m.id === event.memberId)?.name ?? event.memberName ?? event.note ?? "Someone";
  const place =
    event.placeName ?? (event.placeId ? places.find((p) => p.id === event.placeId)?.name : undefined);
  switch (event.kind) {
    case "arrive":
      return place ? `${name} arrived at ${place}` : `${name} arrived`;
    case "leave":
      return place ? `${name} left ${place}` : `${name} left a saved place`;
    case "checkin":
      return event.note ? `${name} checked in — ${event.note}` : `${name} checked in`;
    case "ask":
      return `Check-in sent to ${name}`;
    case "ping":
      return `${name} pinged the circle`;
    case "pause":
      return `${name} paused sharing`;
    case "resume":
      return `${name} is sharing again`;
    case "joined":
      return `${name} joined the circle`;
    case "left":
      return `${event.note ?? name} left the circle`;
  }
}

export function makeInitials(name: string): string {
  const clean = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  const [first, ...rest] = clean.split(/\s+/).filter(Boolean);
  if (!first) return "?";
  const last = rest.at(-1);
  if (!last) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "\u0026amp;")
    .replaceAll("<", "\u0026lt;")
    .replaceAll(">", "\u0026gt;")
    .replaceAll('"', "\u0026quot;")
    .replaceAll("'", "\u0026#39;");
}

let seq = 0;

/** Local list keys only. Secrets and server ids come from the server's CSPRNG. */
export function uid(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}`;
}
