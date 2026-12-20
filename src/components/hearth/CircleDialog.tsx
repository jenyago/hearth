import { useEffect, useState, type FormEvent } from "react";
import { ADD_ROLES, inviteCodeSchema, invitePreviewSchema, LIMITS, type AddRole } from "@shared/schemas";
import { chip, FIELD, PRIMARY, SECONDARY } from "@/components/hearth/classes";
import { Dialog } from "@/components/hearth/Dialog";
import { HttpError, NetworkError, request } from "@/lib/hearth/api";
import { useLive } from "@/lib/hearth/live";
import { ROLE_LABEL } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";

function message(error: unknown): string {
  if (error instanceof HttpError || error instanceof NetworkError) return error.message;
  console.error(error);
  return "Something went wrong. Try again.";
}

/** Create, join or leave a synced circle. */
export function CircleDialog({ code }: { code?: string }) {
  const close = () => useUi.getState().openDialog(null);
  const session = useLive((s) => s.session);
  const [tab, setTab] = useState<"create" | "join">(code ? "join" : "create");

  if (session) {
    return (
      <Dialog title="Your live circle" onClose={close}>
        <Leave joining={code !== undefined} />
      </Dialog>
    );
  }

  return (
    <Dialog title={code ? "Join a circle" : "Start a live circle"} onClose={close}>
      <p className="text-sm text-clay">
        A live circle syncs through the Hearth server. Members see your location only while your
        Sharing is on.
      </p>
      <div className="flex gap-2" role="group" aria-label="Create or join">
        <button type="button" className={chip(tab === "create")} aria-pressed={tab === "create"} onClick={() => setTab("create")}>
          Create
        </button>
        <button type="button" className={chip(tab === "join")} aria-pressed={tab === "join"} onClick={() => setTab("join")}>
          Join with invite
        </button>
      </div>
      {tab === "create" ? <CircleForm key="create" /> : <CircleForm key="join" initialCode={code ?? ""} />}
    </Dialog>
  );
}

/** With `initialCode` defined this joins; without it, it creates. */
function CircleForm({ initialCode }: { initialCode?: string }) {
  const joining = initialCode !== undefined;
  const createCircle = useLive((s) => s.createCircle);
  const joinCircle = useLive((s) => s.joinCircle);
  const [circleName, setCircleName] = useState("Home circle");
  const [code, setCode] = useState(initialCode ?? "");
  const [memberName, setMemberName] = useState("");
  const [role, setRole] = useState<AddRole>("parent");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ code: string; text: string; ok: boolean } | null>(null);
  const parsed = inviteCodeSchema.safeParse(code);
  const validCode = joining && parsed.success ? parsed.data : null;

  useEffect(() => {
    if (!validCode) return;
    let cancelled = false;
    request(
      { method: "POST", path: "/invites/preview", body: { code: validCode } },
      invitePreviewSchema,
    ).then(
      (found) => {
        if (!cancelled) {
          setPreview({ code: validCode, text: `Invite to “${found.circleName}”`, ok: true });
        }
      },
      (e: unknown) => {
        if (!cancelled) setPreview({ code: validCode, text: message(e), ok: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [validCode]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!memberName.trim()) return setError("Add your name.");
    if (joining && !validCode) return setError("Enter the 16-character invite code.");
    if (!joining && !circleName.trim()) return setError("Name your circle.");
    setBusy(true);
    setError("");
    try {
      if (validCode) await joinCircle({ code: validCode, memberName, role });
      else await createCircle({ circleName, memberName, role });
      useUi.getState().openDialog(null);
    } catch (failure) {
      setError(message(failure));
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      {joining ? (
        <label className="flex flex-col gap-1 text-sm text-clay">
          Invite code
          <input
            className={`${FIELD} tracking-widest uppercase`}
            value={code}
            maxLength={24}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
      ) : (
        <label className="flex flex-col gap-1 text-sm text-clay">
          Circle name
          <input className={FIELD} value={circleName} maxLength={LIMITS.circleName} onChange={(e) => setCircleName(e.target.value)} />
        </label>
      )}
      {validCode && preview?.code === validCode ? (
        <p role="status" className={`text-sm ${preview.ok ? "text-paper" : "text-copper"}`}>
          {preview.text}
        </p>
      ) : null}
      <label className="flex flex-col gap-1 text-sm text-clay">
        Your name
        <input className={FIELD} value={memberName} maxLength={LIMITS.memberName} autoComplete="given-name" onChange={(e) => setMemberName(e.target.value)} />
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm text-clay">You are</legend>
        <div className="flex flex-wrap gap-2">
          {ADD_ROLES.map((key) => (
            <button key={key} type="button" aria-pressed={role === key} className={chip(role === key)} onClick={() => setRole(key)}>
              {ROLE_LABEL[key]}
            </button>
          ))}
        </div>
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-copper">
          {error}
        </p>
      ) : null}
      <button type="submit" className={PRIMARY} disabled={busy}>
        {busy ? "One moment…" : joining ? "Join circle" : "Create circle"}
      </button>
    </form>
  );
}

function Leave({ joining }: { joining: boolean }) {
  const leaveCircle = useLive((s) => s.leaveCircle);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function leave() {
    setBusy(true);
    setError("");
    try {
      await leaveCircle();
      // With an invite link still pending, the join form appears next.
      if (!joining) useUi.getState().openDialog(null);
    } catch (failure) {
      setError(message(failure));
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-clay">
        {joining
          ? "This phone is already in a live circle. Leave it before joining another."
          : "This phone is signed in to a live circle. Leaving removes your location and name from it. If you are the last one, the circle is deleted."}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-copper">
          {error}
        </p>
      ) : null}
      {confirm ? (
        <div className="flex gap-2">
          <button type="button" className={`${PRIMARY} flex-1`} disabled={busy} onClick={() => void leave()}>
            {busy ? "Leaving…" : "Yes, leave"}
          </button>
          <button type="button" className={`${SECONDARY} flex-1`} onClick={() => setConfirm(false)}>
            Stay
          </button>
        </div>
      ) : (
        <button type="button" className={SECONDARY} onClick={() => setConfirm(true)}>
          Leave this circle
        </button>
      )}
    </div>
  );
}
