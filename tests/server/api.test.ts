import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { openDatabase } from "../../server/db.ts";
import { DEFAULT_LIMITS } from "../../server/ratelimit.ts";
import { createService } from "../../server/service.ts";
import { makeServer, OPEN_LIMITS } from "../helpers.ts";

const HOUR = 3_600_000;
const MADRID = { lat: 40.4352, lng: -3.7048 };
const idOf = z.object({ id: z.string() });

describe("circles", () => {
  it("creates a circle owned by its creator and renames it", async () => {
    const s = makeServer();
    const owner = await s.create("Casa");
    const first = await s.state(owner);
    expect(first.circle.name).toBe("Casa");
    expect(first.isOwner).toBe(true);
    expect(first.members).toHaveLength(1);
    expect(first.members[0]?.lat).toBeNull();

    await s.call("PATCH", s.root(owner), { token: owner.token, body: { name: "  New \u202Ename " } });
    expect((await s.state(owner)).circle.name).toBe("New name");
  });

  it("answers `unchanged` until something changes", async () => {
    const s = makeServer();
    const owner = await s.create();
    const { version } = await s.state(owner);
    const same = await s.call("GET", `${s.root(owner)}?since=${version}`, { token: owner.token });
    expect(same.json).toEqual({ version, unchanged: true });
    await s.call("POST", `${s.root(owner)}/ping`, { token: owner.token });
    const changed = await s.call("GET", `${s.root(owner)}?since=${version}`, { token: owner.token });
    expect(changed.json).toHaveProperty("members");
  });

  it("persists across a restart and never stores raw tokens or codes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hearth-"));
    try {
      const path = join(dir, "hearth.db");
      const service = createService(openDatabase(path), () => 1_000);
      const session = service.createCircle({ circleName: "Kept", memberName: "A", role: "parent" });
      const me = service.authenticate(session.token);
      if (!me) throw new Error("no member");
      const invite = service.createInvite(me, { ttlSeconds: 60, maxUses: 1 });

      const reopened = openDatabase(path);
      expect(createService(reopened, () => 2_000).authenticate(session.token)?.id).toBe(me.id);
      const dump = JSON.stringify([
        ...reopened.all(z.unknown(), "SELECT * FROM members"),
        ...reopened.all(z.unknown(), "SELECT * FROM invites"),
      ]);
      expect(dump).not.toContain(session.token);
      expect(dump).not.toContain(invite.code);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("invites", () => {
  it("previews, redeems once and then refuses", async () => {
    const s = makeServer();
    const owner = await s.create("Casa");
    const { code } = await s.invite(owner);
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{16}$/);

    const preview = await s.call("POST", "/api/invites/preview", { body: { code } });
    expect(preview.json).toMatchObject({ circleName: "Casa" });

    // Codes are accepted with spacing and in lower case.
    const typed = code.toLowerCase().replace(/(.{4})/g, "$1 ");
    const first = await s.call("POST", "/api/invites/redeem", {
      body: { code: typed, memberName: "Maya", role: "child" },
    });
    expect(first.status).toBe(201);
    const second = await s.call("POST", "/api/invites/redeem", {
      body: { code, memberName: "Eve", role: "child" },
    });
    expect(second.status).toBe(404);
    expect((await s.state(owner)).members.map((m) => m.name)).toEqual(["Alex", "Maya"]);
  });

  it("honours max uses, expiry and revocation", async () => {
    const s = makeServer();
    const owner = await s.create();
    const redeem = (code: string) =>
      s.call("POST", "/api/invites/redeem", { body: { code, memberName: "M", role: "child" } });

    const twice = await s.invite(owner, { maxUses: 2 });
    expect((await redeem(twice.code)).status).toBe(201);
    expect((await redeem(twice.code)).status).toBe(201);
    expect((await redeem(twice.code)).status).toBe(404);

    const short = await s.invite(owner, { ttlSeconds: 60 });
    s.clock.t += 61_000;
    expect((await redeem(short.code)).status).toBe(404);

    const revoked = await s.invite(owner);
    const list = await s.call("GET", `${s.root(owner)}/invites`, { token: owner.token });
    expect(list.json).toMatchObject({ invites: [{ id: revoked.id }] });
    expect(list.text).not.toContain(revoked.code);
    await s.call("DELETE", `${s.root(owner)}/invites/${revoked.id}`, { token: owner.token });
    expect((await redeem(revoked.code)).status).toBe(404);
  });

  it("lets only the owner manage invites", async () => {
    const s = makeServer();
    const owner = await s.create();
    const kid = await s.join(owner);
    const made = await s.call("POST", `${s.root(kid)}/invites`, { token: kid.token, body: {} });
    expect(made.status).toBe(403);
    const list = await s.call("GET", `${s.root(kid)}/invites`, { token: kid.token });
    expect(list.status).toBe(403);
  });
});

describe("authorization", () => {
  it("rejects missing and wrong tokens", async () => {
    const s = makeServer();
    const owner = await s.create();
    expect((await s.call("GET", s.root(owner))).status).toBe(401);
    expect((await s.call("GET", s.root(owner), { token: "x".repeat(43) })).status).toBe(401);
  });

  it("isolates circles on every route and every resource id", async () => {
    const s = makeServer();
    const a = await s.create("A", "Ann");
    const b = await s.create("B", "Bob");
    const bKid = await s.join(b);
    const bInvite = await s.invite(b);
    const bPlace = await s.call("POST", `${s.root(b)}/places`, {
      token: b.token,
      body: { name: "Home", kind: "home", ...MADRID, radius: 100 },
    });
    const bPlaceId = idOf.parse(bPlace.json).id;
    await s.call("POST", `${s.root(b)}/checkins`, {
      token: b.token,
      body: { memberId: bKid.memberId },
    });
    const bCheckIn = (await s.state(b)).checkins[0]?.id;
    const before = await s.state(b);

    // A's token on B's circle: indistinguishable from a circle that does not exist.
    for (const [method, path, body] of [
      ["GET", ""],
      ["PATCH", "", { name: "x" }],
      ["GET", "/events"],
      ["GET", "/members"],
      ["GET", "/invites"],
      ["POST", "/invites", {}],
      ["PUT", "/location", MADRID],
      ["PUT", "/sharing", { sharing: false }],
      ["POST", "/ping"],
      ["DELETE", `/members/${bKid.memberId}`],
      ["DELETE", `/places/${bPlaceId}`],
    ] as const) {
      const res = await s.call(method, `${s.root(b)}${path}`, { token: a.token, body });
      expect(res.status, `${method} ${path}`).toBe(404);
    }

    // B's resource ids used through A's own circle.
    for (const [method, path, body] of [
      ["DELETE", `/members/${bKid.memberId}`],
      ["PATCH", `/members/${bKid.memberId}`, { name: "Hacked" }],
      ["DELETE", `/invites/${bInvite.id}`],
      ["PATCH", `/places/${bPlaceId}`, { name: "Hacked" }],
      ["DELETE", `/places/${bPlaceId}`],
      ["POST", "/checkins", { memberId: bKid.memberId }],
      ["POST", `/checkins/${bCheckIn}/reply`, { note: "hi" }],
    ] as const) {
      const res = await s.call(method, `${s.root(a)}${path}`, { token: a.token, body });
      expect(res.status, `${method} ${path}`).toBe(404);
    }

    expect(await s.state(b)).toEqual(before);
    expect((await s.state(a)).events.every((e) => e.memberName === "Ann")).toBe(true);
  });

  it("revokes a removed member's token and protects the owner", async () => {
    const s = makeServer();
    const owner = await s.create();
    const kid = await s.join(owner);
    const coup = await s.call("DELETE", `${s.root(kid)}/members/${owner.memberId}`, {
      token: kid.token,
    });
    expect(coup.status).toBe(403);
    const removed = await s.call("DELETE", `${s.root(owner)}/members/${kid.memberId}`, {
      token: owner.token,
    });
    expect(removed.status).toBe(200);
    expect((await s.call("GET", s.root(kid), { token: kid.token })).status).toBe(401);
    expect((await s.state(owner)).events[0]).toMatchObject({ kind: "left", note: "Kid" });
  });

  it("passes ownership on, and deletes the circle with its last member", async () => {
    const s = makeServer();
    const owner = await s.create();
    const kid = await s.join(owner);
    await s.call("DELETE", `${s.root(owner)}/members/${owner.memberId}`, { token: owner.token });
    expect((await s.state(kid)).isOwner).toBe(true);
    await s.call("DELETE", `${s.root(kid)}/members/${kid.memberId}`, { token: kid.token });
    expect((await s.call("GET", s.root(kid), { token: kid.token })).status).toBe(401);
  });
});

describe("location, places and check-ins", () => {
  it("records arrivals and departures with hysteresis", async () => {
    const s = makeServer();
    const owner = await s.create();
    const move = async (lat: number, lng = MADRID.lng) => {
      s.clock.t += 30_000;
      return s.call("PUT", `${s.root(owner)}/location`, {
        token: owner.token,
        body: { lat, lng, accuracy: 8, battery: 55 },
      });
    };
    await s.call("POST", `${s.root(owner)}/places`, {
      token: owner.token,
      body: { name: "Home", kind: "home", ...MADRID, radius: 100 },
    });
    await move(MADRID.lat);
    // ~108 m out: beyond the radius but inside the 1.15 exit margin.
    await move(MADRID.lat + 0.00097);
    expect((await s.state(owner)).events.filter((e) => e.kind === "leave")).toHaveLength(0);
    await move(MADRID.lat + 0.002);

    const snap = await s.state(owner);
    expect(snap.events.map((e) => e.kind).slice(0, 2)).toEqual(["leave", "arrive"]);
    expect(snap.members[0]).toMatchObject({ accuracy: 8, battery: 55, placeId: null });
    expect(snap.members[0]?.speed).toBeGreaterThan(0);
    expect(snap.members[0]?.trail).toHaveLength(3);
  });

  it("ignores a queued fix that is older than the stored one", async () => {
    const s = makeServer();
    const owner = await s.create();
    const put = (lat: number, recordedAt: number) =>
      s.call("PUT", `${s.root(owner)}/location`, {
        token: owner.token,
        body: { lat, lng: 0, recordedAt },
      });
    await put(10, s.clock.t);
    await put(20, s.clock.t - 60_000);
    expect((await s.state(owner)).members[0]?.lat).toBe(10);
  });

  it("refuses positions while sharing is paused", async () => {
    const s = makeServer();
    const owner = await s.create();
    await s.call("PUT", `${s.root(owner)}/sharing`, {
      token: owner.token,
      body: { sharing: false },
    });
    const res = await s.call("PUT", `${s.root(owner)}/location`, {
      token: owner.token,
      body: MADRID,
    });
    expect(res.status).toBe(409);
    const snap = await s.state(owner);
    expect(snap.members[0]).toMatchObject({ lat: null, sharing: false });
    expect(snap.events[0]?.kind).toBe("pause");
  });

  it("creates idempotently, updates and deletes places", async () => {
    const s = makeServer();
    const owner = await s.create();
    await s.call("PUT", `${s.root(owner)}/location`, { token: owner.token, body: MADRID });
    const id = "6f1c3a4e-9d0b-4a55-9b1e-1f2f3a4b5c6d";
    const body = { id, name: "Home", kind: "home", ...MADRID, radius: 100 };
    for (let i = 0; i < 2; i += 1) {
      await s.call("POST", `${s.root(owner)}/places`, { token: owner.token, body });
    }
    expect((await s.state(owner)).places).toHaveLength(1);
    expect((await s.state(owner)).members[0]?.placeId).toBe(id);

    await s.call("PATCH", `${s.root(owner)}/places/${id}`, {
      token: owner.token,
      body: { radius: 240, name: "Nest" },
    });
    expect((await s.state(owner)).places[0]).toMatchObject({ name: "Nest", radius: 240 });

    await s.call("DELETE", `${s.root(owner)}/places/${id}`, { token: owner.token });
    const snap = await s.state(owner);
    expect(snap.places).toHaveLength(0);
    expect(snap.members[0]?.placeId).toBeNull();
    expect(snap.events[0]).toMatchObject({ kind: "leave", placeName: "Nest" });
  });

  it("round-trips a check-in that only its target can answer", async () => {
    const s = makeServer();
    const owner = await s.create();
    const kid = await s.join(owner);
    const ask = () =>
      s.call("POST", `${s.root(owner)}/checkins`, {
        token: owner.token,
        body: { memberId: kid.memberId },
      });
    await ask();
    await ask();
    const open = (await s.state(kid)).checkins;
    expect(open).toHaveLength(1);
    const path = `${s.root(owner)}/checkins/${open[0]?.id}/reply`;
    const own = await s.call("POST", path, { token: owner.token, body: { note: "no" } });
    expect(own.status).toBe(404);
    await s.call("POST", path, { token: kid.token, body: { note: "At school" } });
    const snap = await s.state(owner);
    expect(snap.checkins).toHaveLength(0);
    expect(snap.events[0]).toMatchObject({ kind: "checkin", note: "At school" });
  });

  it("limits pings and paginates the event log", async () => {
    const s = makeServer();
    const owner = await s.create();
    const ping = () => s.call("POST", `${s.root(owner)}/ping`, { token: owner.token });
    expect((await ping()).status).toBe(200);
    expect((await ping()).status).toBe(429);
    for (let i = 0; i < 4; i += 1) {
      s.clock.t += 16_000;
      await ping();
    }
    const page = async (query: string) => {
      const res = await s.call("GET", `${s.root(owner)}/events?${query}`, { token: owner.token });
      return z.object({ events: z.array(idOf) }).parse(res.json).events;
    };
    const first = await page("limit=3");
    const rest = await page(`limit=50&before=${first.at(-1)?.id}`);
    expect(first).toHaveLength(3);
    expect(rest).toHaveLength(3);
    expect(new Set([...first, ...rest].map((e) => e.id)).size).toBe(6);
  });
});

describe("input validation and errors", () => {
  it.each([
    ["latitude out of range", { lat: 91, lng: 0 }],
    ["longitude out of range", { lat: 0, lng: -181 }],
    ["non-numeric", { lat: "40", lng: 0 }],
    ["null island as NaN", { lat: null, lng: 0 }],
    ["unknown field", { lat: 0, lng: 0, admin: true }],
  ])("rejects a location with %s", async (_label, body) => {
    const s = makeServer();
    const owner = await s.create();
    const res = await s.call("PUT", `${s.root(owner)}/location`, { token: owner.token, body });
    expect(res.status).toBe(400);
  });

  it("rejects empty, oversized and malformed input without leaking details", async () => {
    const s = makeServer();
    const post = (body: unknown) => s.call("POST", "/api/circles", { body });
    const base = { circleName: "A", memberName: "B", role: "parent" };
    expect((await post({ ...base, circleName: "   " })).status).toBe(400);
    expect((await post({ ...base, memberName: "x".repeat(33) })).status).toBe(400);
    expect((await post({ ...base, role: "admin" })).status).toBe(400);
    expect((await post("{not json")).status).toBe(400);
    expect((await post({ ...base, circleName: "x".repeat(20_000) })).status).toBe(413);
    const noType = await s.app.request("/api/circles", {
      method: "POST",
      body: JSON.stringify(base),
    });
    expect(noType.status).toBe(400);
  });

  it("hides internal errors", async () => {
    const logged: unknown[] = [];
    const s = makeServer({ logError: (e) => logged.push(e) });
    s.db.close();
    const res = await s.call("POST", "/api/circles", {
      body: { circleName: "A", memberName: "B", role: "parent" },
    });
    expect(res.status).toBe(500);
    expect(res.json).toEqual({ error: { code: "internal", message: "Something went wrong." } });
    expect(logged).toHaveLength(1);
  });

  it("rate limits invite guessing and reports when to retry", async () => {
    const s = makeServer({ limits: { ...OPEN_LIMITS, invite: DEFAULT_LIMITS.invite } });
    const guess = () =>
      s.call("POST", "/api/invites/preview", { body: { code: "2222222222222222" } });
    for (let i = 0; i < DEFAULT_LIMITS.invite.max; i += 1) expect((await guess()).status).toBe(404);
    const blocked = await guess();
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    s.clock.t += HOUR;
    expect((await guess()).status).toBe(404);
  });
});
