import { useCallback, useEffect, useState } from "react";
import { createdInviteSchema, inviteListSchema, type CreatedInvite, type Invite } from "@shared/schemas";
import { FIELD, PRIMARY, SECONDARY } from "@/components/hearth/classes";
import { Dialog } from "@/components/hearth/Dialog";
import { command, HttpError, NetworkError, request } from "@/lib/hearth/api";
import { useLive } from "@/lib/hearth/live";
import { useUi } from "@/lib/hearth/ui";

function message(error: unknown): string {
  if (error instanceof HttpError || error instanceof NetworkError) return error.message;
  console.error(error);
  return "Something went wrong. Try again.";
}

const groups = (code: string): string => code.match(/.{1,4}/g)?.join(" ") ?? code;

async function copy(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    useUi.getState().toast(`${label} copied.`);
  } catch {
    // Clipboard access can be refused; the value stays selectable on screen.
    useUi.getState().toast("Couldn’t copy. Select the text instead.", "error");
  }
}

export function InviteDialog() {
  const session = useLive((s) => s.session);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [ttl, setTtl] = useState(86_400);
  const [uses, setUses] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => useUi.getState().openDialog(null);
  const path = session ? `/circles/${session.circleId}/invites` : "";
  const token = session?.token;

  const load = useCallback(
    () =>
      request({ method: "GET", path, token }, inviteListSchema).then(
        (list) => setInvites(list.invites),
        (failure: unknown) => setError(message(failure)),
      ),
    [path, token],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
      await load();
    } catch (failure) {
      setError(message(failure));
    }
    setBusy(false);
  }

  const create = () =>
    run(async () => {
      const body = { ttlSeconds: ttl, maxUses: uses };
      setCreated(await request({ method: "POST", path, token, body }, createdInviteSchema));
    });

  const revoke = (id: string) =>
    run(async () => {
      await command({ method: "DELETE", path: `${path}/${id}`, token });
      if (created?.id === id) setCreated(null);
    });

  const link = created ? `${window.location.origin}/join/${created.code}` : "";

  return (
    <Dialog title="Invite someone" onClose={close}>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-sm text-clay">
          Expires after
          <select className={FIELD} value={ttl} onChange={(e) => setTtl(Number(e.target.value))}>
            <option value={3600}>1 hour</option>
            <option value={86_400}>24 hours</option>
            <option value={604_800}>7 days</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-clay">
          Can be used
          <select className={FIELD} value={uses} onChange={(e) => setUses(Number(e.target.value))}>
            <option value={1}>Once</option>
            <option value={5}>5 times</option>
            <option value={10}>10 times</option>
          </select>
        </label>
      </div>
      <button type="button" className={PRIMARY} disabled={busy} onClick={() => void create()}>
        Create invite
      </button>

      {created ? (
        <section className="flex flex-col gap-2 rounded-2xl border border-copper p-3" aria-label="New invite">
          <p className="text-center font-mono text-lg tracking-widest select-all">{groups(created.code)}</p>
          <p className="text-center text-xs break-all text-clay select-all">{link}</p>
          <div className="flex gap-2">
            <button type="button" className={`${SECONDARY} flex-1`} onClick={() => void copy(created.code, "Code")}>
              Copy code
            </button>
            <button type="button" className={`${SECONDARY} flex-1`} onClick={() => void copy(link, "Link")}>
              Copy link
            </button>
            {typeof navigator.share === "function" ? (
              <button
                type="button"
                className={`${SECONDARY} flex-1`}
                onClick={() => {
                  // Closing the share sheet rejects; that is not an error.
                  navigator.share({ title: "Join my Hearth circle", url: link }).catch(() => undefined);
                }}
              >
                Share
              </button>
            ) : null}
          </div>
          <p className="text-xs text-clay">Shown once. Anyone with it can join, so send it only to family.</p>
        </section>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-copper">
          {error}
        </p>
      ) : null}

      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-medium tracking-wide text-clay uppercase">Active invites</h3>
        {invites === null ? (
          <p className="text-sm text-clay">{error ? "Couldn’t load invites." : "Loading…"}</p>
        ) : invites.length === 0 ? (
          <p className="text-sm text-clay">None. Create one above.</p>
        ) : (
          invites.map((invite) => (
            <div key={invite.id} className="flex items-center gap-3 rounded-2xl border border-line px-3 py-2">
              <p className="min-w-0 flex-1 text-sm">
                Ends in <span className="font-mono">{invite.hint}</span>
                <span className="block text-clay">
                  {invite.uses}/{invite.maxUses} used · expires{" "}
                  {new Date(invite.expiresAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                </span>
              </p>
              <button type="button" className={SECONDARY} disabled={busy} onClick={() => void revoke(invite.id)}>
                Revoke
              </button>
            </div>
          ))
        )}
      </section>
    </Dialog>
  );
}
