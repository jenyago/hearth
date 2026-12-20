import { useCallback, useEffect, useState } from "react";
import { Settings, UserPlus } from "lucide-react";
import { ConnectionBanner, ModeBar, PrivacyStrip, Toasts, UpdateBanner } from "@/components/hearth/Banners";
import { CircleDialog } from "@/components/hearth/CircleDialog";
import { CirclePanel } from "@/components/hearth/CirclePanel";
import { ICON_BUTTON } from "@/components/hearth/classes";
import { InviteDialog } from "@/components/hearth/InviteDialog";
import { MapCanvas } from "@/components/hearth/MapCanvas";
import { useLive } from "@/lib/hearth/live";
import { useHearth } from "@/lib/hearth/store";
import type { Fix } from "@/lib/hearth/types";
import { ME } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";
import { useGps } from "@/lib/hearth/use-gps";
import { circleActions, useCircle, useMode, type CircleView } from "@/lib/hearth/view";

const POLL_MS = 5000;

export function AppShell() {
  const view = useCircle();
  const mode = useMode();
  const dialog = useUi((s) => s.dialog);
  const sharing = view.members.find((m) => m.id === ME)?.sharing ?? false;
  const signedIn = useLive((s) => s.session !== null);

  useEffect(() => {
    if (mode !== "demo") return;
    const id = window.setInterval(() => useHearth.getState().tick(), 1000);
    return () => window.clearInterval(id);
  }, [mode]);

  // Sync while signed in, even with the demo on screen, so queued writes (a pause) go out.
  useEffect(() => {
    if (!signedIn) return;
    const sync = () => {
      if (document.visibilityState === "visible") void useLive.getState().sync();
    };
    sync();
    const id = window.setInterval(sync, POLL_MS);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [signedIn]);

  const onFix = useCallback((fix: Fix) => circleActions(mode).setMyFix(fix), [mode]);
  useGps(sharing, onFix);

  return (
    <div className="hearth-app text-paper">
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Header view={view} />
        <ModeBar view={view} />
        <UpdateBanner />
        <ConnectionBanner view={view} />
        <PrivacyStrip view={view} />
        <div className="relative min-h-[8rem] flex-1">
          <MapCanvas view={view} />
        </div>
      </main>
      <section className="hearth-sheet" aria-label="Circle">
        <CirclePanel view={view} />
      </section>
      <Toasts />
      {dialog?.kind === "circle" ? <CircleDialog code={dialog.code} /> : null}
      {dialog?.kind === "invite" && mode === "live" ? <InviteDialog /> : null}
    </div>
  );
}

function Header({ view }: { view: CircleView }) {
  const openDialog = useUi((s) => s.openDialog);
  const sharing = view.members.find((m) => m.id === ME)?.sharing ?? false;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  function commit() {
    const next = draft.trim();
    if (next && next !== view.circleName) view.actions.renameCircle(next);
    setEditing(false);
  }

  return (
    <header className="hearth-header flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="size-2 rounded-full bg-copper" aria-hidden />
          <h1 className="font-display text-2xl leading-none font-semibold">Hearth</h1>
        </div>
        {editing ? (
          <input
            autoFocus
            value={draft}
            maxLength={32}
            aria-label="Circle name"
            className="mt-1 w-full rounded-lg border border-line bg-ink px-2 py-2 text-base text-paper outline-none"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : (
          <button
            type="button"
            title="Rename circle"
            onClick={() => {
              setDraft(view.circleName);
              setEditing(true);
            }}
            className="mt-1 max-w-full truncate text-left text-sm text-clay"
          >
            {view.circleName}
          </button>
        )}
      </div>
      {view.mode === "live" && view.isOwner ? (
        <button type="button" aria-label="Invite someone" className={ICON_BUTTON} onClick={() => openDialog({ kind: "invite" })}>
          <UserPlus className="size-5" />
        </button>
      ) : null}
      {view.mode === "live" ? (
        <button type="button" aria-label="Circle settings" className={ICON_BUTTON} onClick={() => openDialog({ kind: "circle" })}>
          <Settings className="size-5" />
        </button>
      ) : null}
      <button
        type="button"
        aria-pressed={sharing}
        aria-label={sharing ? "Sharing is on. Pause sharing" : "Sharing is paused. Resume sharing"}
        disabled={view.loading}
        onClick={view.actions.toggleMySharing}
        className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-medium ${sharing ? "bg-copper text-copper-ink" : "border border-line text-clay"}`}
      >
        {sharing ? "Sharing" : "Paused"}
      </button>
    </header>
  );
}
