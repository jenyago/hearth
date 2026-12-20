/** Geometry shared by the browser and the API server. */

const EARTH = 6_371_000;

/** Leaving a place needs this much more than its radius, so the log does not flicker. */
export const EXIT_FACTOR = 1.15;

export interface Fence {
  readonly id: string;
  readonly lat: number;
  readonly lng: number;
  readonly radius: number;
}

export function isValidLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function haversine(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const φ1 = (aLat * Math.PI) / 180;
  const φ2 = (bLat * Math.PI) / 180;
  const Δφ = ((bLat - aLat) * Math.PI) / 180;
  const Δλ = ((bLng - aLng) * Math.PI) / 180;
  const s = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** The id of the place containing the point, honouring hysteresis for the previous one. */
export function locate(
  lat: number,
  lng: number,
  places: readonly Fence[],
  prevId: string | null,
): string | null {
  const prev = prevId ? places.find((p) => p.id === prevId) : undefined;
  if (prev && haversine(lat, lng, prev.lat, prev.lng) <= prev.radius * EXIT_FACTOR) return prev.id;
  let best: Fence | null = null;
  for (const place of places) {
    if (haversine(lat, lng, place.lat, place.lng) > place.radius) continue;
    if (!best || place.radius < best.radius) best = place;
  }
  return best?.id ?? null;
}
