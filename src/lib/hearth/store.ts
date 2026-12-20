/** The demo circle: a simulated Madrid family that lives entirely on this device. */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { cleanText } from "@shared/text";
import { LIMITS } from "@shared/schemas";
import { haversine, locate, makeInitials, uid } from "@/lib/hearth/geo";
import { createSeed, HOME } from "@/lib/hearth/seed";
import type {
  AddRole,
  CircleActions,
  CircleData,
  CircleEvent,
  Member,
  Place,
} from "@/lib/hearth/types";
import { ME } from "@/lib/hearth/types";

export interface Pending {
  memberId: string;
  resolveAt: number;
  note: string;
}

export interface HearthState extends CircleData, CircleActions {
  pending: Pending[];
  pingLockedUntil: number;
  lastTick: number;
  addMember: (input: { name: string; role: AddRole; detail: string }) => string | null;
  tick: (now?: number) => void;
  reset: () => void;
}

const MAX_EVENTS = 60;

function event(
  kind: CircleEvent["kind"],
  memberId: string,
  at: number,
  extra?: Partial<CircleEvent>,
): CircleEvent {
  return { id: uid("ev"), kind, memberId, at, ...extra };
}

function prepend(fresh: CircleEvent[], events: CircleEvent[]): CircleEvent[] {
  return fresh.length ? [...fresh.reverse(), ...events].slice(0, MAX_EVENTS) : events;
}

const clip = (value: string, max: number): string => cleanText(value).slice(0, max);

function placeChange(
  fresh: CircleEvent[],
  member: Member,
  nextPlace: string | null,
  places: Place[],
  at: number,
) {
  if (!member.sharing || nextPlace === member.placeId) return;
  for (const [kind, id] of [
    ["leave", member.placeId],
    ["arrive", nextPlace],
  ] as const) {
    const place = places.find((p) => p.id === id);
    if (place) fresh.push(event(kind, member.id, at, { placeId: place.id, placeName: place.name }));
  }
}

function movedTo(
  member: Member,
  lat: number,
  lng: number,
  speed: number,
  now: number,
  places: Place[],
  fresh: CircleEvent[],
  recordTrail: boolean,
): Member {
  const placeId = member.sharing ? locate(lat, lng, places, member.placeId) : member.placeId;
  placeChange(fresh, member, placeId, places, now);
  const moved = haversine(member.lat, member.lng, lat, lng);
  const trail =
    recordTrail && moved > 4 ? [...member.trail, { lat, lng }].slice(-30) : member.trail;
  return {
    ...member,
    lat,
    lng,
    speed: member.sharing ? speed : 0,
    placeId,
    updatedAt: member.sharing ? now : member.updatedAt,
    trail,
  };
}

function advance(
  member: Member,
  dt: number,
  now: number,
  places: Place[],
  fresh: CircleEvent[],
): Member {
  const stay = () => movedTo(member, member.lat, member.lng, 0, now, places, fresh, false);
  // This phone moves only from GPS or a dropped pin, and keeps its real "last updated" time.
  if (member.id === ME) return member;
  if (!member.sharing || member.hold || member.dwellUntil > now) return stay();
  const target = member.route[member.routeIndex];
  if (!target) return stay();

  const meters = haversine(member.lat, member.lng, target.lat, target.lng);
  const step = Math.max(0.4, member.mps * dt);
  if (meters <= Math.max(10, step)) {
    const next = movedTo(member, target.lat, target.lng, 0, now, places, fresh, true);
    return {
      ...next,
      routeIndex: (member.routeIndex + 1) % (member.route.length || 1),
      dwellUntil: target.pauseMs ? now + target.pauseMs : 0,
      speed: 0,
    };
  }
  const t = step / meters;
  return movedTo(
    member,
    member.lat + (target.lat - member.lat) * t,
    member.lng + (target.lng - member.lng) * t,
    member.mps,
    now,
    places,
    fresh,
    true,
  );
}

function loopAround(lat: number, lng: number): Member["route"] {
  const d = 0.00032;
  return [
    { lat, lng, pauseMs: 12_000 },
    { lat: lat + d, lng: lng + d * 0.7, pauseMs: 6_000 },
    { lat: lat - d * 0.4, lng: lng + d, pauseMs: 6_000 },
    { lat: lat - d * 0.5, lng: lng - d * 0.6, pauseMs: 6_000 },
  ];
}

/** Re-evaluates everyone after places changed, logging arrivals and departures. */
function refence(
  members: Member[],
  places: Place[],
  known: Place[],
  fresh: CircleEvent[],
  now: number,
): Member[] {
  return members.map((m) => {
    const placeId = locate(m.lat, m.lng, places, m.placeId);
    placeChange(fresh, m, placeId, known, now);
    return placeId === m.placeId ? m : { ...m, placeId };
  });
}

function initialData() {
  return { ...createSeed(), pending: [], pingLockedUntil: 0, lastTick: 0 };
}

export const useHearth = create<HearthState>()(
  persist(
    (set, get) => ({
      ...initialData(),

      renameCircle: (name) => {
        const circleName = clip(name, LIMITS.circleName);
        if (circleName) set({ circleName });
      },

      toggleMySharing: () =>
        set((state) => {
          const me = state.members.find((m) => m.id === ME);
          if (!me) return state;
          const sharing = !me.sharing;
          return {
            members: state.members.map((m) =>
              m.id === ME ? { ...m, sharing, speed: 0 } : m,
            ),
            events: prepend([event(sharing ? "resume" : "pause", ME, Date.now())], state.events),
          };
        }),

      setMyFix: (fix) =>
        set((state) => {
          const me = state.members.find((m) => m.id === ME);
          if (!me || !me.sharing) return state;
          const now = Date.now();
          const fresh: CircleEvent[] = [];
          const dt = Math.max(1, (now - me.updatedAt) / 1000);
          const speed =
            fix.speed != null && fix.speed >= 0
              ? fix.speed
              : haversine(me.lat, me.lng, fix.lat, fix.lng) / dt;
          const members = state.members.map((m) =>
            m.id === ME
              ? {
                  ...movedTo(m, fix.lat, fix.lng, speed, now, state.places, fresh, true),
                  accuracy: fix.accuracy,
                  battery: fix.battery ?? m.battery,
                }
              : m,
          );
          return { members, events: prepend(fresh, state.events) };
        }),

      dropMeAt: (center) =>
        set((state) => {
          const me = state.members.find((m) => m.id === ME);
          if (!me) return state;
          const now = Date.now();
          const fresh: CircleEvent[] = [];
          if (!me.sharing) fresh.push(event("resume", ME, now));
          const members = state.members.map((m) =>
            m.id === ME
              ? {
                  ...movedTo(
                    { ...m, sharing: true },
                    center.lat,
                    center.lng,
                    0,
                    now,
                    state.places,
                    fresh,
                    true,
                  ),
                  accuracy: null,
                }
              : m,
          );
          return { members, events: prepend(fresh, state.events) };
        }),

      renameMember: (id, patch) =>
        set((state) => ({
          members: state.members.map((m) => {
            if (m.id !== id) return m;
            const name = (patch.name && clip(patch.name, LIMITS.memberName)) || m.name;
            const detail = (patch.detail && clip(patch.detail, LIMITS.memberDetail)) || m.detail;
            return { ...m, name, detail, initials: makeInitials(name) };
          }),
        })),

      addMember: (input) => {
        const name = clip(input.name, LIMITS.memberName);
        if (!name) return null;
        const id = uid("m");
        set((state) => {
          const saved = state.places.find((p) => p.kind === "home") ?? state.places[0];
          const home = saved ?? HOME;
          const now = Date.now();
          const detail = clip(input.detail, LIMITS.memberDetail) || input.role;
          const person: Member = {
            id,
            name,
            role: input.role,
            detail: detail.charAt(0).toUpperCase() + detail.slice(1),
            initials: makeInitials(name),
            lat: home.lat + (Math.random() - 0.5) * 0.0004,
            lng: home.lng + (Math.random() - 0.5) * 0.0004,
            mps: input.role === "child" ? 1.2 : 3.2,
            speed: 0,
            battery: 55 + Math.floor(Math.random() * 40),
            sharing: true,
            hold: false,
            placeId: saved?.id ?? null,
            updatedAt: now,
            trail: [],
            route: loopAround(home.lat, home.lng),
            routeIndex: 1,
            dwellUntil: now + 8_000,
          };
          return {
            members: [...state.members, person],
            events: prepend([event("joined", id, now)], state.events),
          };
        });
        return id;
      },

      removeMember: (id) =>
        set((state) => {
          const person = state.members.find((m) => m.id === id);
          if (id === ME || !person) return state;
          return {
            members: state.members.filter((m) => m.id !== id),
            pending: state.pending.filter((p) => p.memberId !== id),
            events: prepend([event("left", id, Date.now(), { note: person.name })], state.events),
          };
        }),

      addPlace: (input) =>
        set((state) => {
          const name = clip(input.name, LIMITS.placeName);
          if (!name || state.places.length >= LIMITS.places) return state;
          const places = [...state.places, { ...input, name, id: uid("p") }];
          const fresh: CircleEvent[] = [];
          const members = refence(state.members, places, places, fresh, Date.now());
          return { places, members, events: prepend(fresh, state.events) };
        }),

      updatePlace: (id, patch) =>
        set((state) => {
          const places = state.places.map((p) => {
            if (p.id !== id) return p;
            const name = (patch.name && clip(patch.name, LIMITS.placeName)) || p.name;
            return { ...p, ...patch, name };
          });
          const fresh: CircleEvent[] = [];
          const members = refence(state.members, places, places, fresh, Date.now());
          return { places, members, events: prepend(fresh, state.events) };
        }),

      removePlace: (id) =>
        set((state) => {
          if (!state.places.some((p) => p.id === id)) return state;
          const places = state.places.filter((p) => p.id !== id);
          const fresh: CircleEvent[] = [];
          const members = refence(state.members, places, state.places, fresh, Date.now());
          return { places, members, events: prepend(fresh, state.events) };
        }),

      askCheckIn: (memberId) => {
        const state = get();
        const person = state.members.find((m) => m.id === memberId);
        if (!person || person.id === ME) return;
        if (state.pending.some((p) => p.memberId === memberId)) return;
        const now = Date.now();
        const here = state.places.find((p) => p.id === person.placeId);
        const note = !person.sharing
          ? "Sharing is paused. I’ll answer when I’m back."
          : here
            ? `I’m at ${here.name}. All good.`
            : "I’m out, and I’m fine.";
        set({
          pending: [...state.pending, { memberId, resolveAt: now + 2200, note }],
          events: prepend([event("ask", memberId, now)], state.events),
        });
      },

      ping: () => {
        const state = get();
        const now = Date.now();
        if (now < state.pingLockedUntil) return;
        const responder = state.members.find((m) => m.id !== ME && m.sharing);
        set({
          pingLockedUntil: now + 15_000,
          pending: responder
            ? [
                ...state.pending,
                { memberId: responder.id, resolveAt: now + 2400, note: "Saw your ping. I’m here." },
              ]
            : state.pending,
          events: prepend([event("ping", ME, now)], state.events),
        });
      },

      tick: (now = Date.now()) =>
        set((state) => {
          const dt = state.lastTick ? Math.min(2, (now - state.lastTick) / 1000) : 1;
          const fresh: CircleEvent[] = [];
          const members = state.members.map((m) => advance(m, dt, now, state.places, fresh));
          for (const item of state.pending) {
            if (item.resolveAt <= now && members.some((m) => m.id === item.memberId)) {
              fresh.push(event("checkin", item.memberId, now, { note: item.note }));
            }
          }
          return {
            members,
            pending: state.pending.filter((p) => p.resolveAt > now),
            lastTick: now,
            events: prepend(fresh, state.events),
          };
        }),

      reset: () => set(initialData()),
    }),
    {
      name: "hearth-circle-v2",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        circleName: state.circleName,
        members: state.members,
        places: state.places,
        events: state.events,
        pending: state.pending,
        pingLockedUntil: state.pingLockedUntil,
      }),
    },
  ),
);
