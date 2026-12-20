/**
 * The synced circle. `base` is the last server state, `outbox` holds writes not
 * yet accepted; the screen shows the outbox applied on top of the base.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { z } from "zod";
import {
  LIMITS,
  sessionSchema,
  snapshotSchema,
  stateResponseSchema,
  type AddRole,
  type Session,
  type Snapshot,
} from "@shared/schemas";
import { cleanText } from "@shared/text";
import { command, HttpError, NetworkError, request } from "@/lib/hearth/api";
import { describeEvent, haversine, makeInitials } from "@/lib/hearth/geo";
import {
  applyOp,
  enqueue,
  isExpired,
  queuedSchema,
  toRequest,
  type Op,
  type Queued,
} from "@/lib/hearth/ops";
import type { CircleActions, CircleData, CircleEvent, Fix, Member } from "@/lib/hearth/types";
import { ME } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";

export type Connection = "idle" | "online" | "offline";

export interface LiveState extends CircleActions {
  session: Session | null;
  base: Snapshot | null;
  outbox: Queued[];
  connection: Connection;
  createCircle: (input: { circleName: string; memberName: string; role: AddRole }) => Promise<void>;
  joinCircle: (input: { code: string; memberName: string; role: AddRole }) => Promise<void>;
  leaveCircle: () => Promise<void>;
  replyCheckIn: (checkInId: string, note: string) => void;
  sync: () => Promise<void>;
}

/** Skip GPS uploads that add nothing: same spot, recently reported. */
const MIN_MOVE_M = 10;
const HEARTBEAT_MS = 30_000;
/** Server limit on a single speed reading, in metres per second. */
const MAX_SPEED = 400;

const SIGNED_OUT = { session: null, base: null, outbox: [], connection: "idle" as const };

let lastFix: { lat: number; lng: number; at: number; circleId: string } | null = null;
let running: Promise<void> | null = null;
let again = false;

const clip = (value: string, max: number): string => cleanText(value).slice(0, max);

export function project(snapshot: Snapshot, outbox: readonly Queued[]): Snapshot {
  return outbox.reduce((state, item) => applyOp(state, item.op, item.at), snapshot);
}

/** Converts a server snapshot to the shape the screens use; this person becomes `me`. */
export function toCircleData(snapshot: Snapshot): CircleData {
  const local = (id: string): string => (id === snapshot.selfId ? ME : id);
  const members: Member[] = snapshot.members.map((m) => ({
    id: local(m.id),
    name: m.name,
    role: m.id === snapshot.selfId ? "you" : m.role,
    detail: m.id === snapshot.selfId ? "This phone" : m.detail,
    initials: makeInitials(m.name),
    lat: m.lat ?? 0,
    lng: m.lng ?? 0,
    noFix: m.lat === null || m.lng === null,
    accuracy: m.accuracy,
    isOwner: m.isOwner,
    mps: 0,
    speed: m.speed,
    battery: m.battery,
    sharing: m.sharing,
    hold: false,
    placeId: m.placeId,
    updatedAt: m.updatedAt,
    trail: m.trail,
    route: [],
    routeIndex: 0,
    dwellUntil: 0,
  }));
  const events: CircleEvent[] = snapshot.events.map((e) => ({
    id: e.id,
    kind: e.kind,
    memberId: local(e.memberId),
    memberName: e.memberName,
    at: e.at,
    placeId: e.placeId ?? undefined,
    placeName: e.placeName ?? undefined,
    note: e.note ?? undefined,
  }));
  return { circleName: snapshot.circle.name, members, places: snapshot.places, events };
}

/** Toasts the pings, check-ins and arrivals that happened since the last sync. */
function announce(before: Snapshot, after: Snapshot): void {
  const newest = Number(before.events[0]?.id ?? 0);
  const data = toCircleData(after);
  const relevant = new Set(["ping", "checkin", "arrive", "leave"]);
  data.events
    .filter((e) => Number(e.id) > newest && e.memberId !== ME && relevant.has(e.kind))
    .slice(0, 3)
    .reverse()
    .forEach((e) => useUi.getState().toast(describeEvent(e, data.members, data.places)));
}

export const useLive = create<LiveState>()(
  persist(
    (set, get) => {
      const resolve = (id: string): string => (id === ME ? (get().session?.memberId ?? id) : id);

      function push(...ops: Op[]): void {
        if (!get().session) return;
        const at = Date.now();
        set((s) => ({
          outbox: ops.reduce(
            (box, op) => enqueue(box, { key: crypto.randomUUID(), at, op }),
            s.outbox,
          ),
        }));
        void get().sync();
      }

      function signOut(message: string): void {
        set(SIGNED_OUT);
        useUi.getState().setMode("demo");
        useUi.getState().toast(message, "error");
      }

      const current = (session: Session): boolean => get().session?.token === session.token;

      async function flush(session: Session): Promise<boolean> {
        for (;;) {
          if (!current(session)) return false;
          const item = get().outbox[0];
          if (!item) return true;
          const drop = () => set((s) => ({ outbox: s.outbox.filter((q) => q.key !== item.key) }));
          if (isExpired(item, Date.now())) {
            drop();
            continue;
          }
          try {
            await command(toRequest(item.op, session));
            if (!current(session)) return false;
            // Fold into the base so the change does not flicker before the next pull.
            set((s) => ({ base: s.base && applyOp(s.base, item.op, item.at) }));
            drop();
          } catch (error) {
            if (error instanceof NetworkError) throw error;
            if (!(error instanceof HttpError) || error.retryable || error.status === 401) {
              throw error;
            }
            // The server refused it for good; keeping it would block the queue.
            drop();
            const silent = error.code === "sharing_paused" || error.status === 404;
            if (!silent) useUi.getState().toast(error.message, "error");
          }
        }
      }

      async function pull(session: Session): Promise<void> {
        const before = get().base;
        const since = before ? `?since=${before.version}` : "";
        const next = await request(
          {
            method: "GET",
            path: `/circles/${encodeURIComponent(session.circleId)}${since}`,
            token: session.token,
          },
          stateResponseSchema,
        );
        if (!current(session) || "unchanged" in next) return;
        set({ base: next });
        if (before) announce(before, next);
      }

      async function cycle(session: Session): Promise<void> {
        try {
          if (await flush(session)) await pull(session);
          if (current(session)) set({ connection: "online" });
        } catch (error) {
          if (!current(session)) return;
          if (error instanceof HttpError && error.status === 401) {
            signOut("You are no longer in that circle.");
          } else if (error instanceof HttpError || error instanceof NetworkError) {
            set({ connection: "offline" });
          } else {
            throw error;
          }
        }
      }

      async function enter(session: Session): Promise<void> {
        lastFix = null;
        set({ session, base: null, outbox: [], connection: "idle" });
        useUi.getState().setMode("live");
        await get().sync();
        useUi.getState().fit();
      }

      return {
        ...SIGNED_OUT,

        createCircle: async (input) => {
          const session = await request(
            { method: "POST", path: "/circles", body: input },
            sessionSchema,
          );
          await enter(session);
        },

        joinCircle: async (input) => {
          const session = await request(
            { method: "POST", path: "/invites/redeem", body: input },
            sessionSchema,
          );
          await enter(session);
        },

        leaveCircle: async () => {
          const { session } = get();
          if (!session) return;
          try {
            await command(
              toRequest({ type: "removeMember", memberId: session.memberId }, session),
            );
          } catch (error) {
            // Already gone is fine; otherwise stay signed in so leaving can be retried.
            if (!(error instanceof HttpError && error.status === 401)) throw error;
          }
          set(SIGNED_OUT);
          useUi.getState().setMode("demo");
        },

        sync: () => {
          if (running) {
            again = true;
            return running;
          }
          running = (async () => {
            do {
              again = false;
              const { session } = get();
              if (session) await cycle(session);
            } while (again);
          })().finally(() => {
            running = null;
          });
          return running;
        },

        renameCircle: (value) => {
          const name = clip(value, LIMITS.circleName);
          if (name) push({ type: "renameCircle", name });
        },

        toggleMySharing: () => {
          const { base, outbox } = get();
          if (!base) return;
          const me = project(base, outbox).members.find((m) => m.id === base.selfId);
          if (!me) return;
          // The next fix must go out even if it matches the last one.
          lastFix = null;
          push({ type: "sharing", sharing: !me.sharing });
        },

        setMyFix: (fix: Fix) => {
          const { base, outbox, session } = get();
          if (!base || !session) return;
          const me = project(base, outbox).members.find((m) => m.id === base.selfId);
          if (!me?.sharing) return;
          const now = Date.now();
          if (
            fix.source === "gps" &&
            lastFix?.circleId === session.circleId &&
            now - lastFix.at < HEARTBEAT_MS &&
            haversine(lastFix.lat, lastFix.lng, fix.lat, fix.lng) < MIN_MOVE_M
          ) {
            return;
          }
          lastFix = { lat: fix.lat, lng: fix.lng, at: now, circleId: session.circleId };
          push({
            type: "location",
            ...fix,
            speed: fix.speed === null || fix.speed < 0 ? null : Math.min(MAX_SPEED, fix.speed),
            recordedAt: now,
          });
        },

        dropMeAt: (center) => {
          const fix: Op = {
            type: "location",
            lat: center.lat,
            lng: center.lng,
            accuracy: null,
            speed: 0,
            battery: null,
            source: "manual",
            recordedAt: Date.now(),
          };
          push({ type: "sharing", sharing: true }, fix);
        },

        renameMember: (id, patch) => {
          const name = patch.name ? clip(patch.name, LIMITS.memberName) : undefined;
          const detail = patch.detail ? clip(patch.detail, LIMITS.memberDetail) : undefined;
          if (name || detail) {
            push({ type: "renameMember", memberId: resolve(id), name, detail });
          }
        },

        removeMember: (id) => {
          if (id !== ME) push({ type: "removeMember", memberId: id });
        },

        addPlace: (input) => {
          const name = clip(input.name, LIMITS.placeName);
          if (name) push({ type: "addPlace", place: { ...input, name, id: crypto.randomUUID() } });
        },

        updatePlace: (id, patch) => {
          const name = patch.name === undefined ? undefined : clip(patch.name, LIMITS.placeName);
          push({
            type: "updatePlace",
            placeId: id,
            patch: { ...patch, name: name || undefined },
          });
        },

        removePlace: (id) => push({ type: "removePlace", placeId: id }),
        askCheckIn: (id) => push({ type: "askCheckIn", memberId: id }),
        replyCheckIn: (checkInId, value) => {
          const note = clip(value, LIMITS.note);
          if (note) push({ type: "reply", checkInId, note });
        },
        ping: () => push({ type: "ping" }),
      };
    },
    {
      name: "hearth-live-v1",
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ session: s.session, base: s.base, outbox: s.outbox }),
      // Stored data is untrusted: anything malformed is discarded.
      merge: (stored, initial) => {
        const saved = z
          .object({
            session: sessionSchema.nullable().catch(null),
            base: snapshotSchema.nullable().catch(null),
            outbox: z.array(queuedSchema).catch([]),
          })
          .safeParse(stored);
        return saved.success ? { ...initial, ...saved.data } : initial;
      },
    },
  ),
);
