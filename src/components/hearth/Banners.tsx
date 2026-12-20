import { useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { chip, FIELD, ICON_BUTTON, PRIMARY, SECONDARY } from "@/components/hearth/classes";
import { gpsMessage } from "@/lib/hearth/gps";
import { useLive } from "@/lib/hearth/live";
import { useOnline, useUpdate } from "@/lib/hearth/pwa";
import { ME } from "@/lib/hearth/types";
import { useUi, type Toast } from "@/lib/hearth/ui";
import type { CircleView } from "@/lib/hearth/view";

export function ModeBar({ view }: { view: CircleView }) {
  const signedIn = useLive((s) => s.session !== null);
  const setMode = useUi((s) => s.setMode);
  const openDialog = useUi((s) => s.openDialog);
  const demo = view.mode === "demo";
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-1" role="group" aria-label="Which circle">
      <button type="button" aria-pressed={demo} className={chip(demo)} onClick={() => setMode("demo")}>
        Demo circle
      </button>
      <button
        type="button"
        aria-pressed={!demo}
        className={chip(!demo)}
        onClick={() => (signedIn ? setMode("live") : openDialog({ kind: "circle" }))}
      >
        {signedIn ? "Live circle" : "Create or join"}
      </button>
      <p className="min-w-0 flex-1 text-right text-xs leading-tight text-clay">
        {!demo
          ? "Synced with your family."
          : signedIn
            ? "Your live circle gets no location while the demo is open."
            : "Sample family. Stays on this phone."}
      </p>
    </div>
  );
}

/** Always says whether this phone's location is being shared, and why not. */
export function PrivacyStrip({ view }: { view: CircleView }) {
  const gps = useUi((s) => s.gps);
  const wantGps = useUi((s) => s.wantGps);
  const sharing = view.members.find((m) => m.id === ME)?.sharing ?? false;
  const state = !sharing
    ? "Sharing is OFF — your location is not read or sent."
    : wantGps
      ? gpsMessage(gps)
      : "GPS is off. Location is only shared while Sharing is ON.";
  return (
    <p role="status" data-testid="privacy-strip" className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-1 text-xs text-clay">
      <span className={`size-2 shrink-0 rounded-full ${sharing && gps.state === "active" ? "bg-copper" : "border border-clay"}`} aria-hidden />
      <span className="min-w-0">{state}</span>
    </p>
  );
}

export function ConnectionBanner({ view }: { view: CircleView }) {
  const online = useOnline();
  const connection = useLive((s) => s.connection);
  const waiting = useLive((s) => s.outbox.length);
  const sync = useLive((s) => s.sync);
  const live = view.mode === "live";
  if (online && !(live && connection === "offline")) return null;
  return (
    <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-line bg-panel-2 px-4 py-1">
      <p className="min-w-0 flex-1 text-sm">
        {online ? "Can’t reach the Hearth server." : "You’re offline."}
        {live
          ? waiting > 0
            ? ` ${waiting} change${waiting === 1 ? "" : "s"} will send when you reconnect.`
            : " Showing the last known positions."
          : " The demo still works."}
      </p>
      {live && online ? (
        <button type="button" className="min-h-11 shrink-0 text-sm font-medium" onClick={() => void sync()}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function UpdateBanner() {
  const apply = useUpdate((s) => s.apply);
  if (!apply) return null;
  return (
    <div role="status" className="flex shrink-0 items-center gap-3 border-b border-line bg-panel-2 px-4 py-1">
      <p className="min-w-0 flex-1 text-sm">A new version of Hearth is ready.</p>
      <button type="button" className="min-h-11 shrink-0 text-sm font-medium text-copper" onClick={apply}>
        Reload
      </button>
    </div>
  );
}

export function CheckInRequests({ view }: { view: CircleView }) {
  const reply = useLive((s) => s.replyCheckIn);
  const [note, setNote] = useState("");
  const request = view.requests[0];
  if (!request) return null;
  const send = (e: FormEvent) => {
    e.preventDefault();
    reply(request.id, note.trim() || "All good.");
    setNote("");
  };
  return (
    <form onSubmit={send} className="flex flex-col gap-2 border-b border-copper px-4 py-2" aria-label="Check-in request">
      <p className="text-sm">{request.fromName} asked you to check in.</p>
      <div className="flex gap-2">
        <input className={FIELD} value={note} maxLength={120} placeholder="All good." aria-label="Your reply" onChange={(e) => setNote(e.target.value)} />
        <button type="submit" className={PRIMARY}>
          Reply
        </button>
      </div>
    </form>
  );
}

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useUi((s) => s.dismissToast);
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(toast.id), 6000);
    return () => window.clearTimeout(timer);
  }, [toast.id, dismiss]);
  return (
    <div role={toast.tone === "error" ? "alert" : "status"} className={`${SECONDARY} pointer-events-auto justify-between! bg-panel-2 pr-1 ${toast.tone === "error" ? "border-copper" : ""}`}>
      <span className="min-w-0">{toast.message}</span>
      <button type="button" aria-label="Dismiss" className={ICON_BUTTON} onClick={() => dismiss(toast.id)}>
        <X className="size-4" />
      </button>
    </div>
  );
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    <div className="hearth-toasts">
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} />
      ))}
    </div>
  );
}
