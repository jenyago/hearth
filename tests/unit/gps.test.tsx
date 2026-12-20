// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GPS_IDLE, gpsReducer, type GpsEvent } from "@/lib/hearth/gps";
import { useUi } from "@/lib/hearth/ui";
import { useGps } from "@/lib/hearth/use-gps";

const run = (...events: GpsEvent[]) => events.reduce(gpsReducer, GPS_IDLE);
const fix: GpsEvent = { type: "fix", accuracy: 12, speed: 1, at: 5 };

describe("gpsReducer", () => {
  it("walks through every state", () => {
    expect(run({ type: "start" }).state).toBe("requesting");
    expect(run({ type: "start" }, fix)).toMatchObject({ state: "active", accuracy: 12, at: 5 });
    expect(run({ type: "start" }, { type: "error", code: 1 }).state).toBe("denied");
    expect(run({ type: "start" }, { type: "error", code: 2 }).state).toBe("unavailable");
    expect(run({ type: "start" }, { type: "error", code: 3 }).state).toBe("timeout");
    expect(run({ type: "unsupported" }, { type: "start" }).state).toBe("unsupported");
    expect(run({ type: "start" }, fix, { type: "stop" }).state).toBe("off");
  });

  it("ignores late fixes and keeps a block visible", () => {
    expect(run(fix).state).toBe("off");
    expect(run({ type: "permission", permission: "denied" }, { type: "stop" }).state).toBe("denied");
    const cleared = run(
      { type: "permission", permission: "denied" },
      { type: "permission", permission: "prompt" },
    );
    expect(cleared.state).toBe("off");
  });
});

describe("useGps", () => {
  let success: (position: unknown) => void;
  let failure: (error: { code: number }) => void;
  const watchPosition = vi.fn((ok: typeof success, bad: typeof failure) => {
    success = ok;
    failure = bad;
    return 7;
  });
  const clearWatch = vi.fn();

  beforeEach(() => {
    watchPosition.mockClear();
    clearWatch.mockClear();
    useUi.setState({ wantGps: false, gps: GPS_IDLE, gpsRetry: 0 });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { watchPosition, clearWatch },
    });
  });
  afterEach(cleanup);

  const position = {
    coords: { latitude: 1, longitude: 2, accuracy: 9, speed: null },
    timestamp: 0,
  };

  it("does not touch geolocation until the person opts in", () => {
    renderHook(() => useGps(true, vi.fn()));
    expect(watchPosition).not.toHaveBeenCalled();
  });

  it("reports fixes, and stops watching the moment sharing is paused", () => {
    const onFix = vi.fn();
    useUi.setState({ wantGps: true });
    const hook = renderHook(({ sharing }) => useGps(sharing, onFix), {
      initialProps: { sharing: true },
    });
    expect(useUi.getState().gps.state).toBe("requesting");
    act(() => success(position));
    expect(onFix).toHaveBeenCalledWith(
      expect.objectContaining({ lat: 1, lng: 2, accuracy: 9, source: "gps" }),
    );
    expect(useUi.getState().gps.state).toBe("active");

    hook.rerender({ sharing: false });
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(useUi.getState().gps.state).toBe("off");
    onFix.mockClear();
    act(() => success(position));
    expect(onFix).not.toHaveBeenCalled();
  });

  it("surfaces a denial", () => {
    useUi.setState({ wantGps: true });
    renderHook(() => useGps(true, vi.fn()));
    act(() => failure({ code: 1 }));
    expect(useUi.getState().gps.state).toBe("denied");
  });

  it("says so when the browser has no location", () => {
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined });
    useUi.setState({ wantGps: true });
    renderHook(() => useGps(true, vi.fn()));
    expect(useUi.getState().gps.state).toBe("unsupported");
  });
});
