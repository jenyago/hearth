import { useState } from "react";
import { Bell, ChevronLeft, Trash2 } from "lucide-react";
import { Avatar } from "@/components/hearth/CirclePanel";
import { FIELD, PRIMARY, SECONDARY } from "@/components/hearth/classes";
import { distanceBetween, formatUpdated, statusLine } from "@/lib/hearth/geo";
import { gpsMessage } from "@/lib/hearth/gps";
import { readCenter } from "@/lib/hearth/map-bridge";
import { ME, type Member } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";
import type { CircleView } from "@/lib/hearth/view";

const PING_LOCK_MS = 15_000;

/** A text field that saves when you leave it, not on every keystroke. */
function Field({ label, value, max, onSave }: { label: string; value: string; max: number; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  function commit() {
    const next = draft?.trim();
    if (next && next !== value) onSave(next);
    setDraft(null);
  }
  return (
    <label className="flex flex-col gap-1 text-sm text-clay">
      {label}
      <input
        className={FIELD}
        value={draft ?? value}
        maxLength={max}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}

export function MemberDetail({ view, member, onBack }: { view: CircleView; member: Member; onBack: () => void }) {
  const { actions, places, members } = view;
  const [confirm, setConfirm] = useState(false);
  const me = members.find((m) => m.id === ME);
  const isMe = member.id === ME;
  const canEdit = isMe || view.isOwner;
  const waiting = view.waiting.includes(member.id);

  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={onBack} className="flex min-h-11 items-center gap-1 self-start text-sm text-clay">
        <ChevronLeft className="size-4" />
        People
      </button>
      <div className="flex items-center gap-3">
        <Avatar member={member} />
        <div className="min-w-0">
          <h2 className="font-display truncate text-3xl leading-tight">{member.name}</h2>
          <p className="text-sm text-clay">{statusLine(member, places)}</p>
        </div>
      </div>

      {canEdit ? (
        <>
          <Field label="Name" value={member.name} max={32} onSave={(name) => actions.renameMember(member.id, { name })} />
          {/* A live device labels itself "This phone", so there is no own label to edit. */}
          {view.mode === "live" && isMe ? null : (
            <Field label="Label" value={member.detail} max={40} onSave={(detail) => actions.renameMember(member.id, { detail })} />
          )}
        </>
      ) : null}

      <dl className="grid grid-cols-2 gap-2">
        <Stat label="Battery" value={member.battery === null ? "—" : `${member.battery}%`} />
        <Stat label="From you" value={isMe ? "This phone" : distanceBetween(me, member)} />
        <Stat label="Updated" value={member.noFix ? "Never" : formatUpdated(member.updatedAt)} />
        <Stat label="Accuracy" value={member.accuracy == null ? "—" : `±${Math.round(member.accuracy)} m`} />
        <Stat label="Sharing" value={member.sharing ? "On" : "Off"} />
      </dl>
      {member.battery === null ? null : (
        <div className="h-1 overflow-hidden rounded-full bg-panel-2" aria-hidden>
          <div className="h-full rounded-full bg-copper" style={{ width: `${Math.max(0, Math.min(100, member.battery))}%` }} />
        </div>
      )}
      <p className="text-sm text-clay">The recent path shows on the map while this person is open.</p>

      {isMe ? (
        <MyControls view={view} sharing={member.sharing} />
      ) : (
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => actions.askCheckIn(member.id)} disabled={waiting} className={PRIMARY}>
            {waiting ? "Waiting for a reply…" : "Ask for a check-in"}
          </button>
          <p className="text-sm text-clay">
            You can’t switch off their phone. {view.isOwner ? "Remove them if they shouldn’t be in the circle." : ""}
          </p>
          {!view.isOwner ? null : confirm ? (
            <div className="flex flex-col gap-2 rounded-2xl border border-line p-3">
              <p className="text-sm">Remove {member.name} from the circle?</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    actions.removeMember(member.id);
                    onBack();
                  }}
                  className={`${PRIMARY} flex-1`}
                >
                  Remove
                </button>
                <button type="button" onClick={() => setConfirm(false)} className={`${SECONDARY} flex-1`}>
                  Keep
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirm(true)} className="flex min-h-11 items-center justify-center gap-2 text-sm text-clay">
              <Trash2 className="size-4" />
              Remove from circle
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function MyControls({ view, sharing }: { view: CircleView; sharing: boolean }) {
  const gps = useUi((s) => s.gps);
  const wantGps = useUi((s) => s.wantGps);
  const setWantGps = useUi((s) => s.setWantGps);
  const [pingedAt, setPingedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const pingLocked = now - pingedAt < PING_LOCK_MS;

  function ping() {
    view.actions.ping();
    const time = Date.now();
    setPingedAt(time);
    setNow(time);
    window.setTimeout(() => setNow(Date.now()), PING_LOCK_MS + 50);
  }

  const problem = gps.state === "denied" || gps.state === "unavailable" || gps.state === "timeout";

  return (
    <div className="flex flex-col gap-2">
      {!wantGps || gps.state === "denied" || gps.state === "unsupported" ? (
        <button type="button" onClick={() => setWantGps(true)} className={PRIMARY} disabled={gps.state === "unsupported"}>
          {gps.state === "denied" ? "Try location again" : "Use this phone’s GPS"}
        </button>
      ) : (
        <button type="button" onClick={() => setWantGps(false)} className={SECONDARY}>
          Turn GPS off
        </button>
      )}
      {wantGps || problem ? (
        <p role={problem ? "alert" : "status"} className="text-sm text-clay">
          {sharing ? gpsMessage(gps) : "GPS rests while sharing is paused."}
          {gps.state === "active" ? ` · updated ${formatUpdated(gps.at)}` : ""}
          {gps.state === "active" && gps.speed !== null && gps.speed > 0.3 ? ` · ${Math.round(gps.speed * 3.6)} km/h` : ""}
        </p>
      ) : null}
      <button type="button" onClick={() => view.actions.dropMeAt(readCenter())} className={SECONDARY}>
        {sharing ? "Put me at the map center" : "Share the map center as my spot"}
      </button>
      <button type="button" onClick={view.actions.toggleMySharing} className={SECONDARY}>
        {sharing ? "Pause my location" : "Share my location again"}
      </button>
      <button type="button" onClick={ping} disabled={pingLocked} className={SECONDARY}>
        <Bell className="size-4" />
        {pingLocked ? "Ping sent" : "Ping the circle"}
      </button>
      <p className="text-sm text-clay">
        Location is only shared while Sharing is ON. A ping does not call emergency services.
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-ink px-3 py-2">
      <dt className="text-xs text-clay">{label}</dt>
      <dd className="text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}
