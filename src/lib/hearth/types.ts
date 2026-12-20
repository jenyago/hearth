import type { AddRole, EventKind, PlaceKind } from "@shared/schemas";

export type { AddRole, EventKind, PlaceKind };

export type Role = "you" | AddRole;

export type Tab = "people" | "places" | "log";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Waypoint extends LatLng {
  pauseMs?: number;
}

export type TrailPoint = LatLng;

export interface Member {
  id: string;
  name: string;
  role: Role;
  detail: string;
  initials: string;
  lat: number;
  lng: number;
  /** True until a live member has shared a first position; lat/lng are meaningless then. */
  noFix?: boolean;
  accuracy?: number | null;
  isOwner?: boolean;
  mps: number;
  speed: number;
  /** Null when the device cannot report it. */
  battery: number | null;
  sharing: boolean;
  hold: boolean;
  placeId: string | null;
  updatedAt: number;
  trail: TrailPoint[];
  route: Waypoint[];
  routeIndex: number;
  dwellUntil: number;
}

export interface Place extends LatLng {
  id: string;
  name: string;
  kind: PlaceKind;
  radius: number;
}

export interface CircleEvent {
  id: string;
  kind: EventKind;
  memberId: string;
  /** Snapshot of the name, for people who have since left. */
  memberName?: string;
  at: number;
  placeId?: string;
  placeName?: string;
  note?: string;
}

export interface CheckIn {
  id: string;
  fromId: string;
  toId: string;
  createdAt: number;
}

export interface CircleData {
  circleName: string;
  members: Member[];
  places: Place[];
  events: CircleEvent[];
}

export interface Fix extends LatLng {
  accuracy: number | null;
  speed: number | null;
  battery: number | null;
  source: "gps" | "manual";
}

export type PlaceInput = Omit<Place, "id">;

export interface MemberPatch {
  name?: string;
  detail?: string;
}

/** The actions the UI needs from either circle: the on-device demo or a synced one. */
export interface CircleActions {
  renameCircle(name: string): void;
  toggleMySharing(): void;
  setMyFix(fix: Fix): void;
  dropMeAt(center: LatLng): void;
  renameMember(id: string, patch: MemberPatch): void;
  removeMember(id: string): void;
  addPlace(input: PlaceInput): void;
  updatePlace(id: string, patch: Partial<PlaceInput>): void;
  removePlace(id: string): void;
  askCheckIn(memberId: string): void;
  ping(): void;
}

/** Client-side id of the person using this device, in both circles. */
export const ME = "me";

export const ROLE_LABEL: Record<AddRole, string> = {
  child: "Child",
  partner: "Partner",
  parent: "Parent",
  sibling: "Sibling",
  relative: "Relative",
};

export const PLACE_LABEL: Record<PlaceKind, string> = {
  home: "Home",
  school: "School",
  work: "Work",
  family: "Family",
  other: "Other",
};

export const RADIUS_CHOICES = [
  { id: "door", label: "Doorstep", meters: 70 },
  { id: "block", label: "Block", meters: 140 },
  { id: "campus", label: "Campus", meters: 240 },
] as const;
