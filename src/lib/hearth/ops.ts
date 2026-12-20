/**
 * Offline-capable writes. Each operation can be applied to a snapshot (for an
 * immediate, optimistic screen) and turned into an API request (for sync).
 */
import { z } from "zod";
import { PLACE_KINDS, type Session, type Snapshot, type SnapshotMember } from "@shared/schemas";
import { locate } from "@/lib/hearth/geo";
import type { ApiRequest } from "@/lib/hearth/api";

const placeFields = {
  name: z.string(),
  kind: z.enum(PLACE_KINDS),
  lat: z.number(),
  lng: z.number(),
  radius: z.number(),
};

export const opSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("renameCircle"), name: z.string() }),
  z.object({ type: z.literal("sharing"), sharing: z.boolean() }),
  z.object({
    type: z.literal("location"),
    lat: z.number(),
    lng: z.number(),
    accuracy: z.number().nullable(),
    speed: z.number().nullable(),
    battery: z.number().nullable(),
    source: z.enum(["gps", "manual"]),
    recordedAt: z.number(),
  }),
  z.object({
    type: z.literal("renameMember"),
    memberId: z.string(),
    name: z.string().optional(),
    detail: z.string().optional(),
  }),
  z.object({ type: z.literal("removeMember"), memberId: z.string() }),
  z.object({ type: z.literal("addPlace"), place: z.object({ id: z.string(), ...placeFields }) }),
  z.object({
    type: z.literal("updatePlace"),
    placeId: z.string(),
    patch: z.object(placeFields).partial(),
  }),
  z.object({ type: z.literal("removePlace"), placeId: z.string() }),
  z.object({ type: z.literal("askCheckIn"), memberId: z.string() }),
  z.object({ type: z.literal("reply"), checkInId: z.string(), note: z.string() }),
  z.object({ type: z.literal("ping") }),
]);

export const queuedSchema = z.object({ key: z.string(), at: z.number(), op: opSchema });

export type Op = z.infer<typeof opSchema>;
export type Queued = z.infer<typeof queuedSchema>;

/** A nudge sent long after it was tapped would mislead, so these expire. */
const TRANSIENT_MS = 5 * 60_000;

export function isExpired(item: Queued, now: number): boolean {
  const transient = item.op.type === "ping" || item.op.type === "askCheckIn";
  return transient && now - item.at > TRANSIENT_MS;
}

/** Adds an operation, replacing queued ones that it supersedes. */
export function enqueue(outbox: readonly Queued[], next: Queued): Queued[] {
  const { op } = next;
  const kept = outbox.filter(({ op: queued }) => {
    if (op.type === "location" || op.type === "renameCircle") return queued.type !== op.type;
    if (op.type === "sharing") {
      // Pausing must also discard any position still waiting to be sent.
      return queued.type !== "sharing" && !(queued.type === "location" && !op.sharing);
    }
    return true;
  });
  return [...kept, next];
}

export function applyOp(snapshot: Snapshot, op: Op, now: number): Snapshot {
  const self = (change: (m: SnapshotMember) => SnapshotMember): Snapshot => ({
    ...snapshot,
    members: snapshot.members.map((m) => (m.id === snapshot.selfId ? change(m) : m)),
  });
  const refence = (places: Snapshot["places"]): Snapshot => ({
    ...snapshot,
    places,
    members: snapshot.members.map((m) =>
      m.lat === null || m.lng === null
        ? m
        : { ...m, placeId: locate(m.lat, m.lng, places, m.placeId) },
    ),
  });

  switch (op.type) {
    case "renameCircle":
      return { ...snapshot, circle: { ...snapshot.circle, name: op.name } };
    case "sharing":
      return self((m) => ({ ...m, sharing: op.sharing, speed: 0 }));
    case "location":
      return self((m) =>
        m.sharing
          ? {
              ...m,
              lat: op.lat,
              lng: op.lng,
              accuracy: op.accuracy,
              speed: op.speed ?? 0,
              battery: op.battery,
              updatedAt: op.recordedAt,
              placeId: locate(op.lat, op.lng, snapshot.places, m.placeId),
              trail: [...m.trail, { lat: op.lat, lng: op.lng }].slice(-30),
            }
          : m,
      );
    case "renameMember":
      return {
        ...snapshot,
        members: snapshot.members.map((m) =>
          m.id === op.memberId
            ? { ...m, name: op.name ?? m.name, detail: op.detail ?? m.detail }
            : m,
        ),
      };
    case "removeMember":
      return { ...snapshot, members: snapshot.members.filter((m) => m.id !== op.memberId) };
    case "addPlace":
      return refence([...snapshot.places.filter((p) => p.id !== op.place.id), op.place]);
    case "updatePlace":
      return refence(
        snapshot.places.map((p) => (p.id === op.placeId ? { ...p, ...op.patch } : p)),
      );
    case "removePlace":
      return refence(snapshot.places.filter((p) => p.id !== op.placeId));
    case "askCheckIn":
      if (snapshot.checkins.some((c) => c.toId === op.memberId && c.fromId === snapshot.selfId)) {
        return snapshot;
      }
      return {
        ...snapshot,
        checkins: [
          ...snapshot.checkins,
          {
            id: `local-${op.memberId}`,
            fromId: snapshot.selfId,
            toId: op.memberId,
            createdAt: now,
          },
        ],
      };
    case "reply":
      return { ...snapshot, checkins: snapshot.checkins.filter((c) => c.id !== op.checkInId) };
    case "ping":
      return snapshot;
  }
}

export function toRequest(op: Op, session: Session): ApiRequest {
  const root = `/circles/${encodeURIComponent(session.circleId)}`;
  const at = (path: string): string => `${root}${path}`;
  const id = encodeURIComponent;
  const req = (method: ApiRequest["method"], path: string, body?: unknown): ApiRequest => ({
    method,
    path,
    body,
    token: session.token,
  });

  switch (op.type) {
    case "renameCircle":
      return req("PATCH", root, { name: op.name });
    case "sharing":
      return req("PUT", at("/sharing"), { sharing: op.sharing });
    case "location": {
      const { type: _type, ...fix } = op;
      return req("PUT", at("/location"), fix);
    }
    case "renameMember":
      return req("PATCH", at(`/members/${id(op.memberId)}`), {
        name: op.name,
        detail: op.detail,
      });
    case "removeMember":
      return req("DELETE", at(`/members/${id(op.memberId)}`));
    case "addPlace":
      return req("POST", at("/places"), op.place);
    case "updatePlace":
      return req("PATCH", at(`/places/${id(op.placeId)}`), op.patch);
    case "removePlace":
      return req("DELETE", at(`/places/${id(op.placeId)}`));
    case "askCheckIn":
      return req("POST", at("/checkins"), { memberId: op.memberId });
    case "reply":
      return req("POST", at(`/checkins/${id(op.checkInId)}/reply`), { note: op.note });
    case "ping":
      return req("POST", at("/ping"));
  }
}
