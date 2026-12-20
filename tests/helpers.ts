import { z } from "zod";
import { createApp, type AppOptions } from "../server/app.ts";
import { openDatabase } from "../server/db.ts";
import type { RateLimits } from "../server/ratelimit.ts";
import { sessionSchema, snapshotSchema, type Session, type Snapshot } from "../shared/schemas.ts";

const HUGE = { max: 100_000, windowMs: 60_000 };
export const OPEN_LIMITS: RateLimits = { ip: HUGE, create: HUGE, invite: HUGE, member: HUGE };

export function makeServer(options: Partial<AppOptions> = {}) {
  const clock = { t: Date.UTC(2026, 11, 20, 12) };
  const db = openDatabase(":memory:");
  const app = createApp({ db, now: () => clock.t, limits: OPEN_LIMITS, ...options });

  async function call(
    method: string,
    path: string,
    { token, body }: { token?: string; body?: unknown } = {},
  ) {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await app.request(path, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await response.text();
    const json: unknown = text.startsWith("{") ? JSON.parse(text) : null;
    return { status: response.status, headers: response.headers, json, text };
  }

  async function create(circleName = "Home", memberName = "Alex"): Promise<Session> {
    const res = await call("POST", "/api/circles", {
      body: { circleName, memberName, role: "parent" },
    });
    return sessionSchema.parse(res.json);
  }

  const root = (s: Session): string => `/api/circles/${s.circleId}`;

  async function invite(owner: Session, extra: object = {}): Promise<{ id: string; code: string }> {
    const res = await call("POST", `${root(owner)}/invites`, { token: owner.token, body: extra });
    if (res.status !== 201) throw new Error(res.text);
    return z.object({ id: z.string(), code: z.string() }).parse(res.json);
  }

  async function join(owner: Session, memberName = "Kid"): Promise<Session> {
    const { code } = await invite(owner);
    const res = await call("POST", "/api/invites/redeem", {
      body: { code, memberName, role: "child" },
    });
    return sessionSchema.parse(res.json);
  }

  async function state(session: Session): Promise<Snapshot> {
    const res = await call("GET", root(session), { token: session.token });
    return snapshotSchema.parse(res.json);
  }

  return { app, db, clock, call, create, invite, join, state, root };
}
