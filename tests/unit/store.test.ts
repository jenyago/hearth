// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { HOME } from "@/lib/hearth/seed";
import { useHearth } from "@/lib/hearth/store";

const state = () => useHearth.getState();
const me = () => state().members.find((m) => m.id === "me");

beforeEach(() => {
  localStorage.clear();
  state().reset();
});

describe("demo circle", () => {
  it("starts with the Madrid family and persists changes", () => {
    expect(state().members).toHaveLength(7);
    state().renameCircle("  Casa ");
    expect(state().circleName).toBe("Casa");
    expect(localStorage.getItem("hearth-circle-v2")).toContain("Casa");
  });

  it("ignores GPS while paused and logs both toggles", () => {
    state().toggleMySharing();
    state().setMyFix({ lat: 1, lng: 1, accuracy: 5, speed: 0, battery: null, source: "gps" });
    expect(me()?.lat).toBe(HOME.lat);
    state().toggleMySharing();
    expect(state().events.slice(0, 2).map((e) => e.kind)).toEqual(["resume", "pause"]);
  });

  it("logs leaving and arriving as this phone moves", () => {
    state().dropMeAt({ lat: 40.4396, lng: -3.6972 });
    expect(state().events.slice(0, 2).map((e) => [e.kind, e.placeName])).toEqual([
      ["arrive", "North School"],
      ["leave", "Home"],
    ]);
  });

  it("adds, edits and removes places, re-evaluating who is inside", () => {
    state().addPlace({ name: "Park", kind: "other", lat: 40.45, lng: -3.69, radius: 100 });
    const park = state().places.at(-1);
    if (!park) throw new Error("no place");
    state().dropMeAt(park);
    expect(me()?.placeId).toBe(park.id);
    state().updatePlace(park.id, { lat: 40.46, radius: 70 });
    expect(me()?.placeId).toBeNull();
    state().removePlace(park.id);
    expect(state().places.some((p) => p.id === park.id)).toBe(false);
  });

  it("adds and removes people, never this phone", () => {
    const id = state().addMember({ name: "Maya", role: "child", detail: "" });
    expect(state().members).toHaveLength(8);
    state().removeMember(id ?? "");
    state().removeMember("me");
    expect(state().members).toHaveLength(7);
    expect(state().addMember({ name: "   ", role: "child", detail: "" })).toBeNull();
  });

  it("answers check-ins and pings on the next ticks, with a ping cooldown", () => {
    state().askCheckIn("isla");
    state().ping();
    state().ping();
    expect(state().events.filter((e) => e.kind === "ping")).toHaveLength(1);
    state().tick(Date.now() + 5000);
    expect(state().events.filter((e) => e.kind === "checkin").length).toBeGreaterThanOrEqual(2);
    expect(state().pending).toHaveLength(0);
  });
});
