/**
 * Circle domain logic. Every function after authentication is scoped by the
 * caller's own circle id, never by an id taken from the request body.
 */
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import type { z } from "zod";
import { haversine, locate } from "../shared/geo.ts";
import {
  INVITE_ALPHABET,
  INVITE_LENGTH,
  LIMITS,
  type createCircleSchema,
  type createInviteSchema,
  type createPlaceSchema,
  type CreatedInvite,
  type EventDto,
  type EventKind,
  type Invite,
  type locationSchema,
  type redeemInviteSchema,
  type Session,
  type Snapshot,
  type updateMemberSchema,
  type updatePlaceSchema,
} from "../shared/schemas.ts";
import type { Database } from "./db.ts";
import { ApiError, notFound } from "./errors.ts";
import {
  checkInRow,
  circleRow,
  countRow,
  eventRow,
  inviteRow,
  memberRow,
  placeRow,
  trailSchema,
  type EventRow,
  type MemberRow,
  type PlaceRow,
} from "./rows.ts";

const DAY = 24 * 3600 * 1000;
export const PING_COOLDOWN_MS = 15_000;
const SNAPSHOT_EVENTS = 60;

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

function newInviteCode(): string {
  return Array.from({ length: INVITE_LENGTH }, () =>
    INVITE_ALPHABET.charAt(randomInt(INVITE_ALPHABET.length)),
  ).join("");
}

function toEvent(row: EventRow): EventDto {
  return {
    id: String(row.seq),
    kind: row.kind,
    memberId: row.member_id,
    memberName: row.member_name,
    at: row.at,
    placeId: row.place_id,
    placeName: row.place_name,
    note: row.note,
  };
}

interface EventExtra {
  readonly place?: Pick<PlaceRow, "id" | "name"> | undefined;
  readonly note?: string;
}

export function createService(db: Database, now: () => number) {
  function record(
    circleId: string,
    kind: EventKind,
    member: { id: string; name: string },
    at: number,
    extra: EventExtra = {},
  ): void {
    db.run(
      `INSERT INTO events (circle_id, kind, member_id, member_name, at, place_id, place_name, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      circleId,
      kind,
      member.id,
      member.name,
      at,
      extra.place?.id ?? null,
      extra.place?.name ?? null,
      extra.note ?? null,
    );
    db.run(
      `DELETE FROM events WHERE circle_id = ? AND seq <=
         (SELECT seq FROM events WHERE circle_id = ? ORDER BY seq DESC LIMIT 1 OFFSET ?)`,
      circleId,
      circleId,
      LIMITS.events,
    );
  }

  const bump = (circleId: string): void => {
    db.run("UPDATE circles SET version = version + 1 WHERE id = ?", circleId);
  };

  const placesOf = (circleId: string): PlaceRow[] =>
    db.all(placeRow, "SELECT * FROM places WHERE circle_id = ? ORDER BY rowid", circleId);

  const membersOf = (circleId: string): MemberRow[] =>
    db.all(
      memberRow,
      "SELECT * FROM members WHERE circle_id = ? ORDER BY joined_at, rowid",
      circleId,
    );

  const count = (sql: string, circleId: string): number =>
    db.get(countRow, sql, circleId)?.n ?? 0;

  function member(circleId: string, id: string): MemberRow {
    const row = db.get(
      memberRow,
      "SELECT * FROM members WHERE circle_id = ? AND id = ?",
      circleId,
      id,
    );
    if (!row) throw notFound("Member");
    return row;
  }

  function requireOwner(me: MemberRow): void {
    if (!me.is_owner) throw new ApiError(403, "owner_only", "Only the circle owner can do that.");
  }

  /** Writes arrive/leave events when a sharing member's place changes. */
  function movePlace(m: MemberRow, next: string | null, places: PlaceRow[], at: number): void {
    if (next === m.place_id) return;
    db.run("UPDATE members SET place_id = ? WHERE id = ?", next, m.id);
    if (!m.sharing) return;
    const from = places.find((p) => p.id === m.place_id);
    const to = places.find((p) => p.id === next);
    if (from) record(m.circle_id, "leave", m, at, { place: from });
    if (to) record(m.circle_id, "arrive", m, at, { place: to });
  }

  /** Re-evaluates every member after the set of places changed. */
  function refence(circleId: string, removed?: PlaceRow): void {
    const places = placesOf(circleId);
    const known = removed ? [...places, removed] : places;
    for (const m of membersOf(circleId)) {
      if (m.lat === null || m.lng === null) continue;
      movePlace(m, locate(m.lat, m.lng, places, m.place_id), known, now());
    }
  }

  function insertMember(
    circleId: string,
    input: { name: string; role: string; owner: boolean },
  ): Session {
    const id = randomUUID();
    const token = randomBytes(32).toString("base64url");
    db.run(
      `INSERT INTO members (id, circle_id, name, role, detail, is_owner, token_hash, joined_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      circleId,
      input.name,
      input.role,
      input.role.charAt(0).toUpperCase() + input.role.slice(1),
      input.owner ? 1 : 0,
      sha256(token),
      now(),
    );
    record(circleId, "joined", { id, name: input.name }, now());
    return { token, circleId, memberId: id };
  }

  function activeInvite(code: string) {
    return db.get(
      inviteRow.extend({ circle_name: circleRow.shape.name, circle_id: circleRow.shape.id }),
      `SELECT invites.*, circles.name AS circle_name FROM invites
       JOIN circles ON circles.id = invites.circle_id
       WHERE code_hash = ? AND revoked_at IS NULL AND expires_at > ? AND uses < max_uses`,
      sha256(code),
      now(),
    );
  }

  const invalidInvite = (): ApiError =>
    new ApiError(404, "invite_invalid", "This invite is wrong, used up, expired or revoked.");

  return {
    authenticate(token: string): MemberRow | undefined {
      return db.get(memberRow, "SELECT * FROM members WHERE token_hash = ?", sha256(token));
    },

    createCircle(input: z.output<typeof createCircleSchema>): Session {
      return db.transaction(() => {
        const circleId = randomUUID();
        db.run(
          "INSERT INTO circles (id, name, created_at) VALUES (?, ?, ?)",
          circleId,
          input.circleName,
          now(),
        );
        return insertMember(circleId, { name: input.memberName, role: input.role, owner: true });
      });
    },

    previewInvite(code: string): { circleName: string; expiresAt: number } {
      const row = activeInvite(code);
      if (!row) throw invalidInvite();
      return { circleName: row.circle_name, expiresAt: row.expires_at };
    },

    redeemInvite(input: z.output<typeof redeemInviteSchema>): Session {
      return db.transaction(() => {
        const invite = activeInvite(input.code);
        if (!invite) throw invalidInvite();
        const used = db.run(
          `UPDATE invites SET uses = uses + 1
           WHERE id = ? AND revoked_at IS NULL AND expires_at > ? AND uses < max_uses`,
          invite.id,
          now(),
        );
        if (used !== 1) throw invalidInvite();
        const size = count("SELECT COUNT(*) AS n FROM members WHERE circle_id = ?", invite.circle_id);
        if (size >= LIMITS.members) {
          throw new ApiError(409, "circle_full", "This circle is full.");
        }
        const session = insertMember(invite.circle_id, {
          name: input.memberName,
          role: input.role,
          owner: false,
        });
        bump(invite.circle_id);
        return session;
      });
    },

    version(circleId: string): number {
      const row = db.get(circleRow, "SELECT * FROM circles WHERE id = ?", circleId);
      if (!row) throw notFound("Circle");
      return row.version;
    },

    snapshot(me: MemberRow): Snapshot {
      const circle = db.get(circleRow, "SELECT * FROM circles WHERE id = ?", me.circle_id);
      if (!circle) throw notFound("Circle");
      return {
        version: circle.version,
        serverTime: now(),
        selfId: me.id,
        isOwner: me.is_owner === 1,
        circle: { id: circle.id, name: circle.name },
        members: this.members(me),
        places: placesOf(me.circle_id),
        events: this.events(me, SNAPSHOT_EVENTS),
        checkins: db
          .all(
            checkInRow,
            `SELECT * FROM checkins WHERE circle_id = ? AND (from_id = ? OR to_id = ?)
             AND created_at > ? ORDER BY created_at`,
            me.circle_id,
            me.id,
            me.id,
            now() - DAY,
          )
          .map((c) => ({ id: c.id, fromId: c.from_id, toId: c.to_id, createdAt: c.created_at })),
      };
    },

    members(me: MemberRow): Snapshot["members"] {
      return membersOf(me.circle_id).map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
        detail: m.detail,
        isOwner: m.is_owner === 1,
        lat: m.lat,
        lng: m.lng,
        accuracy: m.accuracy,
        speed: m.speed,
        battery: m.battery,
        sharing: m.sharing === 1,
        placeId: m.place_id,
        updatedAt: m.location_at ?? m.joined_at,
        trail: trailSchema.parse(JSON.parse(m.trail)),
      }));
    },

    /** Newest first. `before` is the id of the oldest event already held. */
    events(me: MemberRow, limit: number, before?: number): EventDto[] {
      return db
        .all(
          eventRow,
          "SELECT * FROM events WHERE circle_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?",
          me.circle_id,
          before ?? Number.MAX_SAFE_INTEGER,
          limit,
        )
        .map(toEvent);
    },

    renameCircle(me: MemberRow, name: string): void {
      db.run("UPDATE circles SET name = ? WHERE id = ?", name, me.circle_id);
      bump(me.circle_id);
    },

    createInvite(me: MemberRow, input: z.output<typeof createInviteSchema>): CreatedInvite {
      requireOwner(me);
      return db.transaction(() => {
        if (this.invites(me).length >= LIMITS.activeInvites) {
          throw new ApiError(409, "too_many_invites", "Revoke an invite before making another.");
        }
        const code = newInviteCode();
        const invite: Invite = {
          id: randomUUID(),
          hint: code.slice(-4),
          createdAt: now(),
          expiresAt: now() + input.ttlSeconds * 1000,
          maxUses: input.maxUses,
          uses: 0,
        };
        db.run(
          `INSERT INTO invites (id, circle_id, code_hash, hint, created_at, expires_at, max_uses)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          invite.id,
          me.circle_id,
          sha256(code),
          invite.hint,
          invite.createdAt,
          invite.expiresAt,
          invite.maxUses,
        );
        return { ...invite, code };
      });
    },

    invites(me: MemberRow): Invite[] {
      requireOwner(me);
      return db
        .all(
          inviteRow,
          `SELECT * FROM invites WHERE circle_id = ? AND revoked_at IS NULL
           AND expires_at > ? AND uses < max_uses ORDER BY created_at DESC`,
          me.circle_id,
          now(),
        )
        .map((i) => ({
          id: i.id,
          hint: i.hint,
          createdAt: i.created_at,
          expiresAt: i.expires_at,
          maxUses: i.max_uses,
          uses: i.uses,
        }));
    },

    revokeInvite(me: MemberRow, inviteId: string): void {
      requireOwner(me);
      const changed = db.run(
        "UPDATE invites SET revoked_at = ? WHERE id = ? AND circle_id = ? AND revoked_at IS NULL",
        now(),
        inviteId,
        me.circle_id,
      );
      if (!changed) throw notFound("Invite");
    },

    updateMember(me: MemberRow, id: string, patch: z.output<typeof updateMemberSchema>): void {
      db.transaction(() => {
        const target = member(me.circle_id, id);
        if (target.id !== me.id) requireOwner(me);
        db.run(
          "UPDATE members SET name = ?, detail = ?, role = ? WHERE id = ?",
          patch.name ?? target.name,
          patch.detail ?? target.detail,
          patch.role ?? target.role,
          target.id,
        );
        bump(me.circle_id);
      });
    },

    /** Removing yourself is leaving. The last member out deletes the circle. */
    removeMember(me: MemberRow, id: string): void {
      db.transaction(() => {
        const target = member(me.circle_id, id);
        if (target.id !== me.id) requireOwner(me);
        db.run("DELETE FROM members WHERE id = ?", target.id);
        const rest = membersOf(me.circle_id);
        const heir = rest[0];
        if (!heir) {
          db.run("DELETE FROM circles WHERE id = ?", me.circle_id);
          return;
        }
        if (!rest.some((m) => m.is_owner)) {
          db.run("UPDATE members SET is_owner = 1 WHERE id = ?", heir.id);
        }
        record(me.circle_id, "left", target, now(), { note: target.name });
        bump(me.circle_id);
      });
    },

    updateLocation(me: MemberRow, input: z.output<typeof locationSchema>): void {
      db.transaction(() => {
        const current = member(me.circle_id, me.id);
        if (!current.sharing) {
          throw new ApiError(409, "sharing_paused", "Sharing is paused; location was not saved.");
        }
        const time = now();
        const at = Math.min(time, Math.max(time - DAY, input.recordedAt ?? time));
        // A fix queued offline must not overwrite a newer one.
        if (current.location_at !== null && at < current.location_at) return;

        let speed = input.speed ?? 0;
        let trail = trailSchema.parse(JSON.parse(current.trail));
        if (current.lat !== null && current.lng !== null) {
          const meters = haversine(current.lat, current.lng, input.lat, input.lng);
          const seconds = current.location_at === null ? 0 : (at - current.location_at) / 1000;
          if (input.speed === null && input.source === "gps" && seconds >= 1) {
            speed = Math.min(400, meters / seconds);
          }
          if (meters > 4) {
            trail = [...trail, { lat: input.lat, lng: input.lng }].slice(-LIMITS.trail);
          }
        } else {
          trail = [{ lat: input.lat, lng: input.lng }];
        }
        db.run(
          `UPDATE members SET lat = ?, lng = ?, accuracy = ?, speed = ?, battery = ?,
             location_at = ?, trail = ? WHERE id = ?`,
          input.lat,
          input.lng,
          input.accuracy,
          speed,
          input.battery,
          at,
          JSON.stringify(trail),
          current.id,
        );
        const places = placesOf(current.circle_id);
        movePlace(current, locate(input.lat, input.lng, places, current.place_id), places, at);
        bump(current.circle_id);
      });
    },

    setSharing(me: MemberRow, sharing: boolean): void {
      db.transaction(() => {
        const current = member(me.circle_id, me.id);
        if (Boolean(current.sharing) === sharing) return;
        db.run(
          "UPDATE members SET sharing = ?, speed = 0 WHERE id = ?",
          sharing ? 1 : 0,
          current.id,
        );
        record(current.circle_id, sharing ? "resume" : "pause", current, now());
        bump(current.circle_id);
      });
    },

    createPlace(me: MemberRow, input: z.output<typeof createPlaceSchema>): PlaceRow {
      return db.transaction(() => {
        const id = input.id ?? randomUUID();
        const existing = placesOf(me.circle_id).find((p) => p.id === id);
        // Replays of an offline create are harmless.
        if (existing) return existing;
        const size = count("SELECT COUNT(*) AS n FROM places WHERE circle_id = ?", me.circle_id);
        if (size >= LIMITS.places) {
          throw new ApiError(409, "too_many_places", "This circle has the most places it can.");
        }
        const place: PlaceRow = {
          id,
          name: input.name,
          kind: input.kind,
          lat: input.lat,
          lng: input.lng,
          radius: input.radius,
        };
        db.run(
          `INSERT INTO places (circle_id, id, name, kind, lat, lng, radius)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          me.circle_id,
          id,
          place.name,
          place.kind,
          place.lat,
          place.lng,
          place.radius,
        );
        refence(me.circle_id);
        bump(me.circle_id);
        return place;
      });
    },

    updatePlace(me: MemberRow, id: string, patch: z.output<typeof updatePlaceSchema>): void {
      db.transaction(() => {
        const place = placesOf(me.circle_id).find((p) => p.id === id);
        if (!place) throw notFound("Place");
        db.run(
          `UPDATE places SET name = ?, kind = ?, lat = ?, lng = ?, radius = ?
           WHERE circle_id = ? AND id = ?`,
          patch.name ?? place.name,
          patch.kind ?? place.kind,
          patch.lat ?? place.lat,
          patch.lng ?? place.lng,
          patch.radius ?? place.radius,
          me.circle_id,
          id,
        );
        refence(me.circle_id);
        bump(me.circle_id);
      });
    },

    removePlace(me: MemberRow, id: string): void {
      db.transaction(() => {
        const place = placesOf(me.circle_id).find((p) => p.id === id);
        if (!place) throw notFound("Place");
        db.run("DELETE FROM places WHERE circle_id = ? AND id = ?", me.circle_id, id);
        refence(me.circle_id, place);
        bump(me.circle_id);
      });
    },

    askCheckIn(me: MemberRow, targetId: string): void {
      db.transaction(() => {
        const target = member(me.circle_id, targetId);
        if (target.id === me.id) {
          throw new ApiError(400, "self_checkin", "You cannot ask yourself for a check-in.");
        }
        db.run(
          "DELETE FROM checkins WHERE circle_id = ? AND created_at <= ?",
          me.circle_id,
          now() - DAY,
        );
        const open = db.get(
          checkInRow,
          "SELECT * FROM checkins WHERE from_id = ? AND to_id = ?",
          me.id,
          target.id,
        );
        if (open) return;
        db.run(
          "INSERT INTO checkins (id, circle_id, from_id, to_id, created_at) VALUES (?, ?, ?, ?, ?)",
          randomUUID(),
          me.circle_id,
          me.id,
          target.id,
          now(),
        );
        record(me.circle_id, "ask", target, now());
        bump(me.circle_id);
      });
    },

    replyCheckIn(me: MemberRow, checkInId: string, note: string): void {
      db.transaction(() => {
        const removed = db.run(
          "DELETE FROM checkins WHERE id = ? AND circle_id = ? AND to_id = ?",
          checkInId,
          me.circle_id,
          me.id,
        );
        if (!removed) throw notFound("Check-in request");
        const place = placesOf(me.circle_id).find((p) => p.id === me.place_id);
        record(me.circle_id, "checkin", me, now(), {
          note,
          place: me.sharing ? place : undefined,
        });
        bump(me.circle_id);
      });
    },

    ping(me: MemberRow): void {
      db.transaction(() => {
        const changed = db.run(
          "UPDATE members SET last_ping_at = ? WHERE id = ? AND last_ping_at <= ?",
          now(),
          me.id,
          now() - PING_COOLDOWN_MS,
        );
        if (!changed) throw new ApiError(429, "ping_cooldown", "Wait a moment before pinging again.");
        record(me.circle_id, "ping", me, now());
        bump(me.circle_id);
      });
    },
  };
}

export type Service = ReturnType<typeof createService>;
