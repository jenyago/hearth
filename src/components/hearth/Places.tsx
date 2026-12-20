import { useState } from "react";
import { Briefcase, GraduationCap, Heart, House, MapPin, Pencil, Plus, Trash2, X } from "lucide-react";
import { LIMITS, PLACE_KINDS } from "@shared/schemas";
import { chip, FIELD, ICON_BUTTON, PRIMARY, SECONDARY } from "@/components/hearth/classes";
import { readCenter } from "@/lib/hearth/map-bridge";
import { PLACE_LABEL, RADIUS_CHOICES, type PlaceKind } from "@/lib/hearth/types";
import type { CircleView } from "@/lib/hearth/view";

const ICONS = { home: House, school: GraduationCap, work: Briefcase, family: Heart, other: MapPin };

export function PlacesList({ view, onAdd, onEdit }: { view: CircleView; onAdd: () => void; onEdit: (id: string) => void }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-2xl">Places</h2>
        <button type="button" onClick={onAdd} className={PRIMARY} disabled={view.places.length >= LIMITS.places}>
          <Plus className="size-4" />
          Save
        </button>
      </div>
      <p className="text-sm text-clay">Arrivals and departures are noted when someone crosses a place.</p>
      {view.places.length === 0 ? <p className="text-sm text-clay">No places yet. Save home first.</p> : null}
      {view.places.map((place) => {
        const here = view.members.filter((m) => m.sharing && m.placeId === place.id);
        const Icon = ICONS[place.kind];
        return (
          <article key={place.id} className="flex flex-col gap-2 rounded-2xl border border-line bg-ink px-3 py-3">
            <div className="flex items-start gap-3">
              <Icon className="mt-0.5 size-5 shrink-0 text-copper" aria-hidden />
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-medium">{place.name}</h3>
                <p className="text-sm text-clay">
                  {PLACE_LABEL[place.kind]} · {place.radius} m
                </p>
                <p className="text-sm text-paper">
                  {here.length > 0 ? here.map((m) => m.name).join(", ") : "No one here"}
                </p>
              </div>
              <button type="button" aria-label={`Edit ${place.name}`} onClick={() => onEdit(place.id)} className={ICON_BUTTON}>
                <Pencil className="size-4" />
              </button>
              <button type="button" aria-label={`Remove ${place.name}`} onClick={() => setConfirming(place.id)} className={ICON_BUTTON}>
                <Trash2 className="size-4" />
              </button>
            </div>
            {confirming === place.id ? (
              <div className="flex gap-2">
                <button type="button" onClick={() => view.actions.removePlace(place.id)} className={`${PRIMARY} flex-1`}>
                  Delete place
                </button>
                <button type="button" onClick={() => setConfirming(null)} className={`${SECONDARY} flex-1`}>
                  Keep
                </button>
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

export function PlaceForm({ view, placeId, onClose }: { view: CircleView; placeId: string | null; onClose: () => void }) {
  const existing = view.places.find((p) => p.id === placeId);
  const [name, setName] = useState(existing?.name ?? "");
  const [kind, setKind] = useState<PlaceKind>(existing?.kind ?? "home");
  const [radius, setRadius] = useState(String(existing?.radius ?? RADIUS_CHOICES[1].meters));
  const [move, setMove] = useState(false);
  const [error, setError] = useState("");

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const meters = Number(radius);
        if (!name.trim()) return setError("Name this place.");
        if (!Number.isInteger(meters) || meters < LIMITS.radiusMin || meters > LIMITS.radiusMax) {
          return setError(`Radius must be ${LIMITS.radiusMin}–${LIMITS.radiusMax} m.`);
        }
        const fields = { name, kind, radius: meters };
        if (existing) {
          view.actions.updatePlace(existing.id, move ? { ...fields, ...readCenter() } : fields);
        } else {
          view.actions.addPlace({ ...fields, ...readCenter() });
        }
        onClose();
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-display text-2xl">{existing ? "Edit place" : "Save a place"}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className={ICON_BUTTON}>
          <X className="size-4" />
        </button>
      </div>
      <p className="text-sm text-clay">Drag the map. The crosshair is the spot that gets saved.</p>
      <label className="flex flex-col gap-1 text-sm text-clay">
        Name
        <input className={FIELD} value={name} maxLength={LIMITS.placeName} onChange={(e) => setName(e.target.value)} placeholder="School" />
      </label>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Kind">
        {PLACE_KINDS.map((key) => (
          <button key={key} type="button" aria-pressed={kind === key} onClick={() => setKind(key)} className={chip(kind === key)}>
            {PLACE_LABEL[key]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Radius presets">
        {RADIUS_CHOICES.map((choice) => (
          <button key={choice.id} type="button" aria-pressed={radius === String(choice.meters)} onClick={() => setRadius(String(choice.meters))} className={chip(radius === String(choice.meters))}>
            {choice.label}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-sm text-clay">
        Radius in meters
        <input className={FIELD} type="number" inputMode="numeric" min={LIMITS.radiusMin} max={LIMITS.radiusMax} value={radius} onChange={(e) => setRadius(e.target.value)} />
      </label>
      {existing ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5 accent-copper" checked={move} onChange={(e) => setMove(e.target.checked)} />
          Move it to the map center
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-copper">
          {error}
        </p>
      ) : null}
      <button type="submit" className={PRIMARY}>
        {existing ? "Save changes" : "Save place"}
      </button>
    </form>
  );
}
