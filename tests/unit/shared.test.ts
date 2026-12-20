import { describe, expect, it } from "vitest";
import { haversine, isValidLatLng, locate } from "../../shared/geo.ts";
import { inviteCodeSchema, locationSchema } from "../../shared/schemas.ts";
import { securityHeaders } from "../../shared/security.ts";
import { cleanText } from "../../shared/text.ts";
import { distanceBetween, escapeHtml, formatDistance, formatMotion, formatUpdated, makeInitials, statusLine } from "@/lib/hearth/geo";
import { createSeed } from "@/lib/hearth/seed";
import { basemap } from "@/lib/hearth/tiles";

const places = [
  { id: "campus", lat: 0, lng: 0, radius: 240 },
  { id: "door", lat: 0.0003, lng: 0, radius: 70 },
];

describe("geometry", () => {
  it("measures distance", () => {
    expect(haversine(0, 0, 0, 0)).toBe(0);
    expect(haversine(0, 0, 0, 1)).toBeCloseTo(111_195, -1);
    expect(haversine(0, 179.9995, 0, -179.9995)).toBeLessThan(120);
  });

  it("validates coordinates", () => {
    expect(isValidLatLng(90, -180)).toBe(true);
    expect(isValidLatLng(90.1, 0)).toBe(false);
    expect(isValidLatLng(0, Number.NaN)).toBe(false);
    expect(isValidLatLng(Number.POSITIVE_INFINITY, 0)).toBe(false);
  });

  it("picks the smallest containing place and holds it until well outside", () => {
    expect(locate(0.0003, 0, places, null)).toBe("door");
    expect(locate(-0.001, 0, places, null)).toBe("campus");
    expect(locate(0.01, 0, places, null)).toBeNull();
    // 242 m from the campus centre: outside, but inside the exit margin.
    expect(locate(-0.00218, 0, places, "campus")).toBe("campus");
    expect(locate(-0.00218, 0, places, null)).toBeNull();
    expect(locate(0.0003, 0, places, "gone")).toBe("door");
  });
});

describe("text and schemas", () => {
  it("strips control and invisible characters but keeps markup as text", () => {
    expect(cleanText("  Ma\u0000ya\n\t \u200B\u202E ")).toBe("Ma ya");
    expect(cleanText("<b>x</b>")).toBe("<b>x</b>");
    expect(cleanText("👨‍👩‍👧")).toBe("👨‍👩‍👧");
  });

  it("escapes map marker HTML", () => {
    expect(escapeHtml(`<img src=x onerror='a("&")'>`)).not.toMatch(/[<>"']/);
  });

  it("normalises invite codes and rejects look-alike characters", () => {
    expect(inviteCodeSchema.parse("abcd-efgh jkmn-pqrs")).toBe("ABCDEFGHJKMNPQRS");
    expect(inviteCodeSchema.safeParse("ABCDEFGHJKMNPQR0").success).toBe(false);
    expect(inviteCodeSchema.safeParse("SHORT").success).toBe(false);
  });

  it("rejects non-finite coordinates", () => {
    expect(locationSchema.safeParse({ lat: Number.NaN, lng: 0 }).success).toBe(false);
    expect(locationSchema.safeParse({ lat: 0, lng: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(locationSchema.parse({ lat: 1, lng: 2 })).toMatchObject({ source: "gps", speed: null });
  });
});

describe("wording", () => {
  it("formats distance, motion, age and initials", () => {
    expect([10, 420, 1500, 25_000].map(formatDistance)).toEqual(["Here", "420 m", "1.5 km", "25 km"]);
    expect([0, 1.4, 12].map(formatMotion)).toEqual(["Still", "Walking · 5 km/h", "On the way · 43 km/h"]);
    expect(formatUpdated(0, 10_000)).toBe("Just now");
    expect(formatUpdated(0, 3_600_000)).toBe("1 hr ago");
    expect([makeInitials("June Park"), makeInitials("Theo"), makeInitials("—")]).toEqual(["JP", "TH", "?"]);
  });

  it("never invents a position for someone without one", () => {
    const [me, other] = createSeed().members;
    if (!me || !other) throw new Error("seed");
    const unseen = { ...other, noFix: true };
    expect(distanceBetween(me, unseen)).toBe("—");
    expect(statusLine(unseen, [])).toBe("No location yet");
  });
});

describe("basemap", () => {
  it("uses CARTO only with a key, and every tile host is allowed by the CSP", () => {
    const csp = securityHeaders()["Content-Security-Policy"] ?? "";
    for (const key of [undefined, "", "k&y"]) {
      const { url } = basemap(key);
      expect(csp).toContain(new URL(url.replace(/\{.\}/g, "1")).origin);
    }
    expect(basemap("k&y").url).toContain("?key=k%26y");
    expect(basemap(undefined).url).toContain("openstreetmap");
  });
});
