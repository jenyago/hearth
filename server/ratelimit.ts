/** In-memory fixed-window limiter. One server process, so no shared store is needed. */

export interface Limit {
  readonly max: number;
  readonly windowMs: number;
}

export interface RateLimits {
  /** All API requests, per client address. */
  readonly ip: Limit;
  /** New circles, per client address. */
  readonly create: Limit;
  /** Invite preview and redeem (unauthenticated guessing surface), per client address. */
  readonly invite: Limit;
  /** Authenticated requests, per member. */
  readonly member: Limit;
}

export const DEFAULT_LIMITS: RateLimits = {
  ip: { max: 1200, windowMs: 60_000 },
  create: { max: 10, windowMs: 3_600_000 },
  invite: { max: 20, windowMs: 600_000 },
  member: { max: 240, windowMs: 60_000 },
};

export type Limiter = (key: string, limit: Limit) => number;

/** Returns 0 when allowed, otherwise the seconds to wait. */
export function createLimiter(now: () => number): Limiter {
  const hits = new Map<string, { count: number; resetAt: number }>();
  let sweepAt = 0;
  return (key, limit) => {
    const time = now();
    if (time >= sweepAt) {
      for (const [k, v] of hits) if (v.resetAt <= time) hits.delete(k);
      sweepAt = time + 60_000;
    }
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= time) {
      hits.set(key, { count: 1, resetAt: time + limit.windowMs });
      return 0;
    }
    entry.count += 1;
    return entry.count > limit.max ? Math.max(1, Math.ceil((entry.resetAt - time) / 1000)) : 0;
  };
}
