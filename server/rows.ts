/** Row shapes read from SQLite, validated at the boundary. */
import { z } from "zod";
import { ADD_ROLES, EVENT_KINDS, PLACE_KINDS } from "../shared/schemas.ts";

export const circleRow = z.object({ id: z.string(), name: z.string(), version: z.number() });

export const memberRow = z.object({
  id: z.string(),
  circle_id: z.string(),
  name: z.string(),
  role: z.enum(ADD_ROLES),
  detail: z.string(),
  is_owner: z.number(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  accuracy: z.number().nullable(),
  speed: z.number(),
  battery: z.number().nullable(),
  sharing: z.number(),
  place_id: z.string().nullable(),
  location_at: z.number().nullable(),
  trail: z.string(),
  joined_at: z.number(),
  last_ping_at: z.number(),
});

export const placeRow = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(PLACE_KINDS),
  lat: z.number(),
  lng: z.number(),
  radius: z.number(),
});

export const eventRow = z.object({
  seq: z.number(),
  kind: z.enum(EVENT_KINDS),
  member_id: z.string(),
  member_name: z.string(),
  at: z.number(),
  place_id: z.string().nullable(),
  place_name: z.string().nullable(),
  note: z.string().nullable(),
});

export const inviteRow = z.object({
  id: z.string(),
  hint: z.string(),
  created_at: z.number(),
  expires_at: z.number(),
  max_uses: z.number(),
  uses: z.number(),
});

export const checkInRow = z.object({
  id: z.string(),
  from_id: z.string(),
  to_id: z.string(),
  created_at: z.number(),
});

export const countRow = z.object({ n: z.number() });

export const trailSchema = z.array(z.object({ lat: z.number(), lng: z.number() }));

export type MemberRow = z.infer<typeof memberRow>;
export type PlaceRow = z.infer<typeof placeRow>;
export type EventRow = z.infer<typeof eventRow>;
