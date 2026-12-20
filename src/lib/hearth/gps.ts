/** The GPS state machine, kept pure so every transition can be tested. */

export type GpsStatus =
  | { state: "off" }
  | { state: "requesting" }
  | { state: "active"; accuracy: number; speed: number | null; at: number }
  | { state: "denied" }
  | { state: "unavailable" }
  | { state: "timeout" }
  | { state: "unsupported" };

export type GpsEvent =
  | { type: "start" }
  | { type: "stop" }
  | { type: "unsupported" }
  | { type: "fix"; accuracy: number; speed: number | null; at: number }
  | { type: "error"; code: number }
  | { type: "permission"; permission: PermissionState };

export const GPS_IDLE: GpsStatus = { state: "off" };

export function gpsReducer(status: GpsStatus, event: GpsEvent): GpsStatus {
  if (status.state === "unsupported") return status;
  switch (event.type) {
    case "unsupported":
      return { state: "unsupported" };
    case "start":
      return { state: "requesting" };
    case "stop":
      // A block by the browser stays visible even when we are not listening.
      return status.state === "denied" ? status : { state: "off" };
    case "fix":
      if (status.state === "off") return status;
      return { state: "active", accuracy: event.accuracy, speed: event.speed, at: event.at };
    case "error":
      if (event.code === 1) return { state: "denied" };
      if (status.state === "off") return status;
      return { state: event.code === 3 ? "timeout" : "unavailable" };
    case "permission":
      if (event.permission === "denied") return { state: "denied" };
      return status.state === "denied" ? { state: "off" } : status;
  }
}

export function gpsMessage(status: GpsStatus): string {
  switch (status.state) {
    case "off":
      return "GPS is off.";
    case "requesting":
      return "Waiting for your location…";
    case "active":
      return `GPS on · accurate to ${Math.round(status.accuracy)} m`;
    case "denied":
      return "Location is blocked. Allow it in your browser settings, or drop yourself on the map.";
    case "unavailable":
      return "Your position is unavailable right now. Still trying.";
    case "timeout":
      return "Location is taking too long. Still trying.";
    case "unsupported":
      return "This browser has no location. You can drop yourself on the map.";
  }
}
