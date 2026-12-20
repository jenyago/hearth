/**
 * Watches this device's position only while the person opted in AND sharing is
 * on. Pausing clears the browser watch, so nothing is read, let alone sent.
 */
import { useEffect } from "react";
import { gpsReducer, type GpsEvent } from "@/lib/hearth/gps";
import type { Fix } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";

interface BatteryNavigator {
  getBattery: () => Promise<{ level: number }>;
}

function hasBattery(nav: object): nav is BatteryNavigator {
  return "getBattery" in nav && typeof nav.getBattery === "function";
}

function dispatch(event: GpsEvent): void {
  useUi.setState((s) => ({ gps: gpsReducer(s.gps, event) }));
}

export function useGps(sharing: boolean, onFix: (fix: Fix) => void): void {
  const wantGps = useUi((s) => s.wantGps);
  const retry = useUi((s) => s.gpsRetry);
  const enabled = wantGps && sharing;

  // Reflect the browser's permission, including changes made in its settings.
  useEffect(() => {
    if (!navigator.permissions) return;
    let status: PermissionStatus | null = null;
    let cancelled = false;
    const report = () => {
      if (!status) return;
      const wasBlocked = useUi.getState().gps.state === "denied";
      dispatch({ type: "permission", permission: status.state });
      if (wasBlocked && status.state !== "denied") {
        useUi.setState((s) => ({ gpsRetry: s.gpsRetry + 1 }));
      }
    };
    navigator.permissions.query({ name: "geolocation" }).then(
      (result) => {
        if (cancelled) return;
        status = result;
        status.addEventListener("change", report);
        report();
      },
      // Some browsers reject this query; watchPosition still reports a denial.
      () => undefined,
    );
    return () => {
      cancelled = true;
      status?.removeEventListener("change", report);
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      dispatch({ type: "stop" });
      return;
    }
    if (!navigator.geolocation) {
      dispatch({ type: "unsupported" });
      return;
    }
    dispatch({ type: "start" });
    let battery: number | null = null;
    let active = true;
    if (hasBattery(navigator)) {
      navigator.getBattery().then(
        (b) => {
          battery = Math.round(b.level * 100);
        },
        () => undefined,
      );
    }
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (!active) return;
        dispatch({ type: "fix", accuracy: coords.accuracy, speed: coords.speed, at: Date.now() });
        onFix({
          lat: coords.latitude,
          lng: coords.longitude,
          accuracy: Math.min(100_000, coords.accuracy),
          speed: coords.speed,
          battery,
          source: "gps",
        });
      },
      (error) => {
        if (active) dispatch({ type: "error", code: error.code });
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 15_000 },
    );
    return () => {
      active = false;
      navigator.geolocation.clearWatch(watch);
    };
  }, [enabled, retry, onFix]);
}
