/** One view of whichever circle is on screen. */
import { useMemo } from "react";
import { project, toCircleData, useLive } from "@/lib/hearth/live";
import { useHearth } from "@/lib/hearth/store";
import type { CircleActions, CircleData, CheckIn } from "@/lib/hearth/types";
import { ME } from "@/lib/hearth/types";
import { useUi, type Mode } from "@/lib/hearth/ui";

export function useMode(): Mode {
  const mode = useUi((s) => s.mode);
  const signedIn = useLive((s) => s.session !== null);
  return mode === "live" && signedIn ? "live" : "demo";
}

export function circleActions(mode: Mode): CircleActions {
  return mode === "live" ? useLive.getState() : useHearth.getState();
}

export interface CircleView extends CircleData {
  mode: Mode;
  /** May manage invites and remove people. Always true in the demo. */
  isOwner: boolean;
  /** True while a live circle has not arrived from the server yet. */
  loading: boolean;
  /** Ids of people with a check-in request still open. */
  waiting: string[];
  /** Requests addressed to this person. */
  requests: (CheckIn & { fromName: string })[];
  actions: CircleActions;
}

export function useCircle(): CircleView {
  const mode = useMode();
  const circleName = useHearth((s) => s.circleName);
  const members = useHearth((s) => s.members);
  const places = useHearth((s) => s.places);
  const events = useHearth((s) => s.events);
  const pending = useHearth((s) => s.pending);
  const base = useLive((s) => s.base);
  const outbox = useLive((s) => s.outbox);
  const snapshot = useMemo(() => base && project(base, outbox), [base, outbox]);
  const live = useMemo(() => snapshot && toCircleData(snapshot), [snapshot]);

  return useMemo(() => {
    const actions = circleActions(mode);
    if (mode === "demo") {
      return {
        mode,
        circleName,
        members,
        places,
        events,
        actions,
        isOwner: true,
        loading: false,
        waiting: pending.map((p) => p.memberId),
        requests: [],
      };
    }
    const checkins = snapshot?.checkins ?? [];
    const self = snapshot?.selfId;
    return {
      ...(live ?? { circleName: "Your circle", members: [], places: [], events: [] }),
      mode,
      actions,
      isOwner: snapshot?.isOwner ?? false,
      loading: !live,
      waiting: checkins.filter((c) => c.fromId === self).map((c) => c.toId),
      requests: checkins
        .filter((c) => c.toId === self)
        .map((c) => ({
          ...c,
          fromName: live?.members.find((m) => m.id === c.fromId && m.id !== ME)?.name ?? "Someone",
        })),
    };
  }, [mode, circleName, members, places, events, pending, snapshot, live]);
}
