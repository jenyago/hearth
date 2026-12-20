import { useEffect, useRef, useState, type ReactNode } from "react";
import L, { type LayerGroup, type Map as LeafletMap, type Marker } from "leaflet";
import { LocateFixed, Minus, Plus, Users } from "lucide-react";
import { escapeHtml } from "@/lib/hearth/geo";
import { registerCenter } from "@/lib/hearth/map-bridge";
import { HOME } from "@/lib/hearth/seed";
import { basemap } from "@/lib/hearth/tiles";
import { ME, type Member } from "@/lib/hearth/types";
import { useUi } from "@/lib/hearth/ui";
import type { CircleView } from "@/lib/hearth/view";
import "leaflet/dist/leaflet.css";

function copperColor(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--color-copper").trim();
  return value || "rgb(224, 138, 69)";
}

const point = (p: { lat: number; lng: number }): [number, number] => [p.lat, p.lng];

export function MapCanvas({ view }: { view: CircleView }) {
  const holderRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const decorRef = useRef<LayerGroup | null>(null);
  const markerRef = useRef(new Map<string, { marker: Marker; sig: string }>());
  const peopleRef = useRef<Member[]>([]);
  const [ready, setReady] = useState(false);

  const { members, places, mode } = view;
  const selectedId = useUi((s) => s.selectedId);
  const dropping = useUi((s) => s.dropping);
  const fitNonce = useUi((s) => s.fitNonce);
  const locateNonce = useUi((s) => s.locateNonce);
  const select = useUi((s) => s.select);
  const fit = useUi((s) => s.fit);
  const locateMe = useUi((s) => s.locateMe);
  const anyone = members.some((m) => !m.noFix);

  useEffect(() => {
    peopleRef.current = members.filter((m) => !m.noFix);
  }, [members]);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    const markers = markerRef.current;
    const map = L.map(holder, { zoomControl: false, attributionControl: true }).setView(point(HOME), 14);
    const tiles = basemap(import.meta.env.VITE_CARTO_KEY);
    L.tileLayer(tiles.url, {
      attribution: tiles.attribution,
      className: tiles.className,
      maxNativeZoom: tiles.maxNativeZoom,
      maxZoom: 20,
      crossOrigin: "anonymous",
    }).addTo(map);
    map.attributionControl.setPosition("bottomleft");
    decorRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const release = registerCenter(() => {
      const center = map.getCenter().wrap();
      return { lat: center.lat, lng: center.lng };
    });
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(holder);
    setReady(true);

    return () => {
      release();
      observer.disconnect();
      markers.forEach((entry) => entry.marker.remove());
      markers.clear();
      map.remove();
      mapRef.current = null;
      decorRef.current = null;
      setReady(false);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const decor = decorRef.current;
    if (!ready || !map || !decor) return;
    const ink = copperColor();
    decor.clearLayers();

    for (const place of places) {
      L.circle(point(place), {
        radius: place.radius,
        color: ink,
        weight: 1,
        opacity: 0.9,
        fillColor: ink,
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(decor);
      L.marker(point(place), {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: "pin-wrap",
          html: `<div class="place-tag">${escapeHtml(place.name)}</div>`,
          iconSize: [1, 1],
          iconAnchor: [0, 0],
        }),
      }).addTo(decor);
    }

    const me = members.find((m) => m.id === ME);
    if (me && !me.noFix && me.accuracy) {
      L.circle(point(me), {
        radius: me.accuracy,
        color: ink,
        weight: 1,
        dashArray: "4 4",
        fill: false,
        interactive: false,
      }).addTo(decor);
    }

    const selected = members.find((m) => m.id === selectedId);
    if (selected && selected.trail.length > 1) {
      L.polyline(selected.trail.map(point), {
        color: ink,
        weight: 3,
        opacity: 0.8,
        interactive: false,
      }).addTo(decor);
    }

    const seen = new Set<string>();
    for (const member of members) {
      if (member.noFix) continue;
      seen.add(member.id);
      const on = member.id === selectedId;
      const live = member.sharing && member.speed > 0.8;
      const sig = [member.initials, member.name, member.sharing, on, live].join("|");
      const existing = markerRef.current.get(member.id);
      if (existing && existing.sig === sig) {
        existing.marker.setLatLng(point(member));
        continue;
      }
      existing?.marker.remove();
      const marker = L.marker(point(member), {
        icon: L.divIcon({
          className: "pin-wrap",
          html: `<div class="pin${on ? " is-on" : ""}${member.sharing ? "" : " is-paused"}${live ? " is-live" : ""}"><span>${escapeHtml(member.initials)}</span></div>`,
          iconSize: [40, 40],
          iconAnchor: [20, 20],
        }),
        zIndexOffset: on ? 800 : live ? 400 : 0,
        title: member.name,
        keyboard: false,
      }).addTo(map);
      marker.on("click", () => select(member.id));
      markerRef.current.set(member.id, { marker, sig });
    }
    for (const [id, entry] of markerRef.current) {
      if (!seen.has(id)) {
        entry.marker.remove();
        markerRef.current.delete(id);
      }
    }
  }, [members, places, selectedId, ready, select]);

  // Frame everyone on first load, on request, on switching circles, and when the first fix lands.
  useEffect(() => {
    const map = mapRef.current;
    const people = peopleRef.current;
    if (!ready || !map || people.length === 0) return;
    const bounds = L.latLngBounds(people.map(point));
    map.fitBounds(bounds.pad(0.35), { animate: false, maxZoom: 16 });
  }, [ready, fitNonce, mode, anyone]);

  useEffect(() => {
    const map = mapRef.current;
    const member = peopleRef.current.find((m) => m.id === selectedId);
    if (!ready || !map || !member) return;
    map.flyTo(point(member), Math.max(map.getZoom(), 16), { duration: 0.45 });
  }, [selectedId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    const member = peopleRef.current.find((m) => m.id === ME);
    if (!ready || locateNonce === 0 || !map || !member) return;
    map.flyTo(point(member), 16, { duration: 0.45 });
  }, [locateNonce, ready]);

  return (
    <div className="relative h-full min-h-0 w-full">
      <div ref={holderRef} className="h-full w-full" role="application" aria-label="Family map" />
      {dropping ? (
        <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
          <div className="relative size-10">
            <span className="absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-copper" />
            <span className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-copper" />
          </div>
        </div>
      ) : null}
      <div className="absolute top-3 right-3 z-[500] flex flex-col gap-2 [@media(max-height:700px)]:hidden">
        <MapButton label="Zoom in" onClick={() => mapRef.current?.zoomIn()}>
          <Plus className="size-5" />
        </MapButton>
        <MapButton label="Zoom out" onClick={() => mapRef.current?.zoomOut()}>
          <Minus className="size-5" />
        </MapButton>
      </div>
      <div className="absolute right-3 bottom-3 z-[500] flex gap-2">
        <MapButton label="Show everyone" onClick={fit}>
          <Users className="size-5" />
        </MapButton>
        <MapButton label="Find me" onClick={locateMe}>
          <LocateFixed className="size-5" />
        </MapButton>
      </div>
    </div>
  );
}

function MapButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="flex size-11 items-center justify-center rounded-full border border-line bg-panel text-paper">
      {children}
    </button>
  );
}
