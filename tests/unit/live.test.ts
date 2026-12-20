// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { project, toCircleData, useLive } from "@/lib/hearth/live";
import { enqueue, type Queued } from "@/lib/hearth/ops";
import { useUi } from "@/lib/hearth/ui";
import { makeServer } from "../helpers.ts";

let server: ReturnType<typeof makeServer>;
let online = true;

beforeEach(() => {
  server = makeServer();
  online = true;
  localStorage.clear();
  useLive.setState({ session: null, base: null, outbox: [], connection: "idle" });
  useUi.setState({ mode: "demo", toasts: [] });
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    online ? server.app.request(url, init) : Promise.reject(new TypeError("offline")),
  );
});

const live = () => useLive.getState();
const view = () => {
  const { base, outbox } = live();
  if (!base) throw new Error("no circle");
  return toCircleData(project(base, outbox));
};
const fix = (lat: number) => ({
  lat,
  lng: -3.7,
  accuracy: 10,
  speed: null,
  battery: 50,
  source: "gps" as const,
});
const start = () => live().createCircle({ circleName: "Casa", memberName: "Ana", role: "parent" });

describe("live circle", () => {
  it("creates a circle and shows this person as `me`", async () => {
    await start();
    expect(useUi.getState().mode).toBe("live");
    expect(view().members).toMatchObject([{ id: "me", role: "you", name: "Ana", noFix: true }]);
    expect(live().connection).toBe("online");
  });

  it("queues writes while offline, shows them at once, then sends them", async () => {
    await start();
    online = false;
    live().renameCircle("Nest");
    live().addPlace({ name: "Home", kind: "home", lat: 40.4, lng: -3.7, radius: 100 });
    live().setMyFix(fix(40.4));
    await live().sync();
    expect(live().connection).toBe("offline");
    expect(live().outbox).toHaveLength(3);
    expect(view().circleName).toBe("Nest");
    expect(view().members[0]?.placeId).toBe(view().places[0]?.id);
    expect(localStorage.getItem("hearth-live-v1")).toContain("Nest");

    online = true;
    await live().sync();
    expect(live().outbox).toHaveLength(0);
    const session = live().session;
    if (!session) throw new Error("signed out");
    const remote = await server.state(session);
    expect(remote.circle.name).toBe("Nest");
    expect(remote.places).toHaveLength(1);
    expect(remote.members[0]?.lat).toBe(40.4);
  });

  it("drops an unsent position when sharing is paused", async () => {
    await start();
    online = false;
    live().setMyFix(fix(41));
    live().toggleMySharing();
    await live().sync();
    expect(live().outbox.map((q) => q.op.type)).toEqual(["sharing"]);
    online = true;
    await live().sync();
    const session = live().session;
    if (!session) throw new Error("signed out");
    expect((await server.state(session)).members[0]).toMatchObject({ lat: null, sharing: false });
  });

  it("drops a ping refused by the cooldown instead of jamming the queue", async () => {
    await start();
    live().ping();
    await live().sync();
    live().ping();
    live().renameCircle("Still syncing");
    await live().sync();
    expect(live().outbox).toEqual([]);
    expect(live().connection).toBe("online");
    expect(view().circleName).toBe("Still syncing");
  });

  it("sees another member join and move", async () => {
    await start();
    const session = live().session;
    if (!session) throw new Error("signed out");
    const kid = await server.join(session, "Maya");
    await server.call("PUT", `${server.root(kid)}/location`, {
      token: kid.token,
      body: { lat: 40.41, lng: -3.69 },
    });
    await live().sync();
    expect(view().members[1]).toMatchObject({ name: "Maya", lat: 40.41, noFix: false });
  });

  it("returns to the demo when removed from the circle", async () => {
    await start();
    const owner = live().session;
    if (!owner) throw new Error("signed out");
    await server.call("DELETE", `${server.root(owner)}/members/${owner.memberId}`, {
      token: owner.token,
    });
    await live().sync();
    expect(live().session).toBeNull();
    expect(useUi.getState().mode).toBe("demo");
    expect(useUi.getState().toasts[0]?.message).toContain("no longer");
  });

  it("discards corrupted stored state", async () => {
    localStorage.setItem("hearth-live-v1", JSON.stringify({ state: { session: 5, outbox: "x" } }));
    await useLive.persist.rehydrate();
    expect(live().session).toBeNull();
    expect(live().outbox).toEqual([]);
  });

  it("keeps only the newest queued position", () => {
    const queued = (key: string, lat: number): Queued => ({
      key,
      at: 0,
      op: { type: "location", ...fix(lat), recordedAt: 0 },
    });
    expect(enqueue([queued("a", 1)], queued("b", 2)).map((q) => q.key)).toEqual(["b"]);
  });
});
