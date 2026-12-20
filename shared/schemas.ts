/** Zod schemas for every API request and response. */
import { z } from "zod";
import { cleanText } from "./text.ts";

export const LIMITS = {
  circleName: 32,
  memberName: 32,
  memberDetail: 40,
  placeName: 32,
  note: 120,
  radiusMin: 30,
  radiusMax: 2000,
  members: 30,
  places: 50,
  activeInvites: 10,
  events: 500,
  trail: 30,
} as const;

export const ADD_ROLES = ["child", "partner", "parent", "sibling", "relative"] as const;
export const PLACE_KINDS = ["home", "school", "work", "family", "other"] as const;
export const EVENT_KINDS = [
  "arrive",
  "leave",
  "checkin",
  "ask",
  "ping",
  "pause",
  "resume",
  "joined",
  "left",
] as const;

/** Unambiguous alphabet: no 0/O, 1/I/L. */
export const INVITE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const INVITE_LENGTH = 16;

function text(max: number) {
  return z
    .string()
    .max(max * 4)
    .transform(cleanText)
    .pipe(z.string().min(1).max(max));
}

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const radius = z.number().int().min(LIMITS.radiusMin).max(LIMITS.radiusMax);
const role = z.enum(ADD_ROLES);
const placeKind = z.enum(PLACE_KINDS);

export const inviteCodeSchema = z
  .string()
  .max(64)
  .transform((v) => v.replace(/[\s-]/g, "").toUpperCase())
  .pipe(z.string().regex(new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_LENGTH}}$`)));

export const createCircleSchema = z.strictObject({
  circleName: text(LIMITS.circleName),
  memberName: text(LIMITS.memberName),
  role,
});

export const previewInviteSchema = z.strictObject({ code: inviteCodeSchema });

export const redeemInviteSchema = z.strictObject({
  code: inviteCodeSchema,
  memberName: text(LIMITS.memberName),
  role,
});

export const createInviteSchema = z.strictObject({
  ttlSeconds: z.number().int().min(60).max(7 * 24 * 3600).default(24 * 3600),
  maxUses: z.number().int().min(1).max(20).default(1),
});

export const renameCircleSchema = z.strictObject({ name: text(LIMITS.circleName) });

export const updateMemberSchema = z
  .strictObject({
    name: text(LIMITS.memberName).optional(),
    detail: text(LIMITS.memberDetail).optional(),
    role: role.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const locationSchema = z.strictObject({
  lat,
  lng,
  accuracy: z.number().min(0).max(100_000).nullable().default(null),
  speed: z.number().min(0).max(400).nullable().default(null),
  battery: z.number().int().min(0).max(100).nullable().default(null),
  source: z.enum(["gps", "manual"]).default("gps"),
  recordedAt: z.number().int().positive().optional(),
});

export const sharingSchema = z.strictObject({ sharing: z.boolean() });

export const createPlaceSchema = z.strictObject({
  id: z.uuid().optional(),
  name: text(LIMITS.placeName),
  kind: placeKind,
  lat,
  lng,
  radius,
});

export const updatePlaceSchema = z
  .strictObject({
    name: text(LIMITS.placeName).optional(),
    kind: placeKind.optional(),
    lat: lat.optional(),
    lng: lng.optional(),
    radius: radius.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const checkInRequestSchema = z.strictObject({ memberId: z.uuid() });
export const checkInReplySchema = z.strictObject({ note: text(LIMITS.note) });

// ---- Responses ----

const placeSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: placeKind,
  lat,
  lng,
  radius: z.number(),
});

const memberSchema = z.object({
  id: z.string(),
  name: z.string(),
  role,
  detail: z.string(),
  isOwner: z.boolean(),
  lat: lat.nullable(),
  lng: lng.nullable(),
  accuracy: z.number().nullable(),
  speed: z.number(),
  battery: z.number().nullable(),
  sharing: z.boolean(),
  placeId: z.string().nullable(),
  updatedAt: z.number(),
  trail: z.array(z.object({ lat, lng })),
});

export const eventSchema = z.object({
  id: z.string(),
  kind: z.enum(EVENT_KINDS),
  memberId: z.string(),
  memberName: z.string(),
  at: z.number(),
  placeId: z.string().nullable(),
  placeName: z.string().nullable(),
  note: z.string().nullable(),
});

const checkInSchema = z.object({
  id: z.string(),
  fromId: z.string(),
  toId: z.string(),
  createdAt: z.number(),
});

export const snapshotSchema = z.object({
  version: z.number(),
  serverTime: z.number(),
  selfId: z.string(),
  isOwner: z.boolean(),
  circle: z.object({ id: z.string(), name: z.string() }),
  members: z.array(memberSchema),
  places: z.array(placeSchema),
  events: z.array(eventSchema),
  checkins: z.array(checkInSchema),
});

export const stateResponseSchema = z.union([
  snapshotSchema,
  z.object({ version: z.number(), unchanged: z.literal(true) }),
]);

export const sessionSchema = z.object({
  token: z.string(),
  circleId: z.string(),
  memberId: z.string(),
});

export const invitePreviewSchema = z.object({ circleName: z.string(), expiresAt: z.number() });

export const inviteSchema = z.object({
  id: z.string(),
  hint: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  maxUses: z.number(),
  uses: z.number(),
});

export const createdInviteSchema = inviteSchema.extend({ code: z.string() });
export const inviteListSchema = z.object({ invites: z.array(inviteSchema) });

export const errorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export type AddRole = z.infer<typeof role>;
export type PlaceKind = z.infer<typeof placeKind>;
export type EventKind = (typeof EVENT_KINDS)[number];
export type Snapshot = z.infer<typeof snapshotSchema>;
export type SnapshotMember = z.infer<typeof memberSchema>;
export type PlaceDto = z.infer<typeof placeSchema>;
export type EventDto = z.infer<typeof eventSchema>;
export type CheckInDto = z.infer<typeof checkInSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type Invite = z.infer<typeof inviteSchema>;
export type CreatedInvite = z.infer<typeof createdInviteSchema>;
export type LocationInput = z.input<typeof locationSchema>;
