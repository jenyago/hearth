import { useEffect, useState, type ReactNode } from "react";
import { BatteryWarning, MapPin, Plus, ScrollText, UserPlus, Users, X } from "lucide-react";
import { ADD_ROLES } from "@shared/schemas";
import { CheckInRequests } from "@/components/hearth/Banners";
import { chip, FIELD, ICON_BUTTON, PRIMARY } from "@/components/hearth/classes";
import { LogList } from "@/components/hearth/LogList";
import { MemberDetail } from "@/components/hearth/MemberDetail";
import { PlaceForm, PlacesList } from "@/components/hearth/Places";
import { distanceBetween, haversine, statusLine, whereLine } from "@/lib/hearth/geo";
import { useHearth } from "@/lib/hearth/store";
import { ME, ROLE_LABEL, type AddRole, type Member, type Place, type Tab } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";
import type { CircleView } from "@/lib/hearth/view";

/** "add" is the demo add-a-person form; "new" and an id open the place form. */
type Form = { kind: "add" } | { kind: "place"; id: string | null } | null;

export function CirclePanel({ view }: { view: CircleView }) {
  const tab = useUi((s) => s.tab);
  const setTab = useUi((s) => s.setTab);
  const selectedId = useUi((s) => s.selectedId);
  const select = useUi((s) => s.select);
  const introSeen = useUi((s) => s.introSeen);
  const dismissIntro = useUi((s) => s.dismissIntro);
  const setDropping = useUi((s) => s.setDropping);
  const [form, setForm] = useState<Form>(null);
  const [seenMode, setSeenMode] = useState(view.mode);

  // A half-filled form belongs to the circle it was opened in.
  if (seenMode !== view.mode) {
    setSeenMode(view.mode);
    setForm(null);
  }

  useEffect(() => {
    setDropping(form?.kind === "place");
    return () => setDropping(false);
  }, [form, setDropping]);

  const selected = view.members.find((m) => m.id === selectedId) ?? null;

  function open(next: Tab) {
    setForm(null);
    if (next !== "people") select(null);
    setTab(next);
  }

  function body(): ReactNode {
    if (view.loading) {
      return (
        <p role="status" className="text-sm text-clay">
          Loading your circle…
        </p>
      );
    }
    if (tab === "log") return <LogList view={view} />;
    if (tab === "places") {
      return form?.kind === "place" ? (
        <PlaceForm key={form.id ?? "new"} view={view} placeId={form.id} onClose={() => setForm(null)} />
      ) : (
        <PlacesList view={view} onAdd={() => setForm({ kind: "place", id: null })} onEdit={(id) => setForm({ kind: "place", id })} />
      );
    }
    if (form?.kind === "add") return <AddPerson onClose={() => setForm(null)} />;
    if (selected) {
      return <MemberDetail key={selected.id} view={view} member={selected} onBack={() => select(null)} />;
    }
    return (
      <PeopleList
        view={view}
        onAdd={() => {
          if (view.mode === "live") useUi.getState().openDialog({ kind: "invite" });
          else setForm({ kind: "add" });
        }}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {view.mode === "demo" && !introSeen ? (
        <div className="flex items-center gap-2 border-b border-line px-4 py-1">
          <p className="min-w-0 flex-1 text-sm text-clay">Explore the sample family, then create your own.</p>
          <button type="button" onClick={dismissIntro} className="min-h-11 shrink-0 text-sm font-medium text-paper">
            Dismiss
          </button>
        </div>
      ) : null}
      <CheckInRequests view={view} />

      <div className="flex shrink-0 border-b border-line" role="tablist" aria-label="Circle sections">
        <TabButton id="people" label="People" icon={<Users className="size-4" />} active={tab === "people"} onClick={() => open("people")} />
        <TabButton id="places" label="Places" icon={<MapPin className="size-4" />} active={tab === "places"} onClick={() => open("places")} />
        <TabButton id="log" label="Log" icon={<ScrollText className="size-4" />} active={tab === "log"} onClick={() => open("log")} />
      </div>

      <div id="circle-tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {body()}
      </div>

      <p className="shrink-0 border-t border-line px-4 py-2 text-xs leading-snug text-clay">
        Not an emergency service. People show up only after they join.
      </p>
    </div>
  );
}

function TabButton({ id, label, icon, active, onClick }: { id: Tab; label: string; icon: ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={active}
      aria-controls="circle-tabpanel"
      onClick={onClick}
      className={`flex min-h-11 flex-1 items-center justify-center gap-2 text-sm font-medium ${active ? "border-b-2 border-copper text-paper" : "text-clay"}`}
    >
      {icon}
      {label}
    </button>
  );
}

function PeopleList({ view, onAdd }: { view: CircleView; onAdd: () => void }) {
  const selectedId = useUi((s) => s.selectedId);
  const select = useUi((s) => s.select);
  const { members, places } = view;
  const me = members.find((m) => m.id === ME);
  const rest = members.filter((m) => m.id !== ME);
  const near = (a: Member, b: Member) => dist(a, me) - dist(b, me);
  const kids = rest.filter((m) => m.role === "child").sort(near);
  const grandpas = rest.filter(isGrandpa);
  const relatives = rest.filter((m) => m.role !== "child" && !isGrandpa(m)).sort(near);
  const checks = [
    ...kids.map((member) => ({ member, label: "Kid" })),
    ...grandpas.map((member) => ({ member, label: "Grandpa" })),
  ];
  const canAdd = view.mode === "demo" || view.isOwner;
  const row = (m: Member) => <PersonRow key={m.id} member={m} me={me} places={places} onOpen={select} />;

  return (
    <div className="flex flex-col gap-3">
      {checks.length > 0 ? (
        <section className="flex flex-col gap-1.5">
          <h2 className="text-xs font-medium tracking-wide text-clay uppercase">Where are they</h2>
          <div className="grid grid-cols-2 gap-2">
            {checks.map(({ member, label }) => (
              <button
                key={member.id}
                type="button"
                onClick={() => select(member.id)}
                aria-pressed={selectedId === member.id}
                className={`flex min-h-20 min-w-0 flex-col items-start justify-center rounded-2xl border px-3 py-2 text-left ${selectedId === member.id ? "border-copper bg-panel-2" : "border-line bg-ink"}`}
              >
                <span className="text-xs font-medium tracking-wide text-clay uppercase">{label}</span>
                <span className="max-w-full truncate font-medium">{member.name}</span>
                <span className="line-clamp-2 text-sm text-paper">
                  {member.sharing ? whereLine(member, places) : "Sharing paused"}
                </span>
                <span className="text-sm text-clay tabular-nums">{distanceBetween(me, member)}</span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-clay">{members.filter((m) => m.sharing).length} sharing</p>
        {canAdd ? (
          <button type="button" onClick={onAdd} className={PRIMARY}>
            {view.mode === "live" ? <UserPlus className="size-4" /> : <Plus className="size-4" />}
            {view.mode === "live" ? "Invite" : "Add"}
          </button>
        ) : null}
      </div>
      {kids.length > 0 ? <Group title="Kids">{kids.map(row)}</Group> : null}
      {grandpas.length > 0 ? <Group title="Grandpa">{grandpas.map(row)}</Group> : null}
      {relatives.length > 0 ? <Group title="Relatives">{relatives.map(row)}</Group> : null}
      {me ? <Group title="This phone">{row(me)}</Group> : null}
      {rest.length === 0 ? (
        <p className="text-sm text-clay">
          {view.mode === "live"
            ? view.isOwner
              ? "You’re the only one here. Send an invite to bring your family in."
              : "You’re the only one here."
            : "The circle is just this phone. Add a child or a relative."}
        </p>
      ) : null}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="text-xs font-medium tracking-wide text-clay uppercase">{title}</h2>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

function PersonRow({ member, me, places, onOpen }: { member: Member; me: Member | undefined; places: Place[]; onOpen: (id: string) => void }) {
  return (
    <button type="button" onClick={() => onOpen(member.id)} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-line bg-ink px-3 py-2 text-left">
      <Avatar member={member} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">{member.name}</span>
          <span className="truncate text-sm text-clay">{member.detail}</span>
          {member.battery !== null && member.battery <= 20 ? (
            <BatteryWarning className="size-4 shrink-0 text-copper" aria-label="Low battery" />
          ) : null}
        </span>
        <span className="block truncate text-sm text-paper">{statusLine(member, places)}</span>
      </span>
      <span className="shrink-0 text-sm text-clay tabular-nums">
        {member.id === ME ? "You" : distanceBetween(me, member)}
      </span>
    </button>
  );
}

export function Avatar({ member }: { member: Member }) {
  return (
    <span
      className={`flex size-11 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${member.sharing ? "border-copper text-paper" : "border-line text-clay"}`}
      aria-hidden
    >
      {member.initials}
    </span>
  );
}

function AddPerson({ onClose }: { onClose: () => void }) {
  const addMember = useHearth((s) => s.addMember);
  const select = useUi((s) => s.select);
  const [name, setName] = useState("");
  const [role, setRole] = useState<AddRole>("child");
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const id = addMember({ name, role, detail: detail.trim() || ROLE_LABEL[role] });
        if (!id) return setError("Add a name.");
        select(id);
        onClose();
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-display text-2xl">Add someone</h2>
        <button type="button" onClick={onClose} aria-label="Close" className={ICON_BUTTON}>
          <X className="size-4" />
        </button>
      </div>
      <p className="text-sm text-clay">
        This is the demo, so they are simulated. In a live circle people join from their own phone with an invite.
      </p>
      <label className="flex flex-col gap-1 text-sm text-clay">
        Name
        <input className={FIELD} value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="Maya" />
      </label>
      <fieldset>
        <legend className="mb-2 text-sm text-clay">They are</legend>
        <div className="flex flex-wrap gap-2">
          {ADD_ROLES.map((key) => (
            <button key={key} type="button" aria-pressed={role === key} onClick={() => setRole(key)} className={chip(role === key)}>
              {ROLE_LABEL[key]}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-sm text-clay">
        Label
        <input className={FIELD} value={detail} maxLength={40} onChange={(e) => setDetail(e.target.value)} placeholder="Daughter · 8" />
      </label>
      {error ? (
        <p role="alert" className="text-sm text-copper">
          {error}
        </p>
      ) : null}
      <button type="submit" className={PRIMARY}>
        Add to the circle
      </button>
    </form>
  );
}

function dist(member: Member, me: Member | undefined): number {
  if (!me || me.noFix || member.noFix) return Number.MAX_SAFE_INTEGER;
  return haversine(me.lat, me.lng, member.lat, member.lng);
}

function isGrandpa(member: Member): boolean {
  return /\b(grandpa|grandfather|grandad|granddad|abuelo)\b/i.test(`${member.name} ${member.detail}`);
}
