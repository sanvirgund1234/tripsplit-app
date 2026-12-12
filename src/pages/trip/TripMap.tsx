import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MapPin, Navigation, Search, Trash2, X } from "lucide-react";
import { Spinner, useToast } from "@/components/ui";
import { geocode, searchPlaces, type Place, type PlaceHit } from "@/lib/places";
import { errorMessage, rpc } from "@/lib/supabase";
import type { TripPin } from "@/lib/types";
import { useTripContext } from "./TripLayout";

type Kind = TripPin["kind"];
export const PIN_KINDS: { id: Kind; label: string; emoji: string; color: string }[] = [
  { id: "stay", label: "Stay", emoji: "🛏️", color: "#2563EB" },
  { id: "food", label: "Food & drinks", emoji: "🍽️", color: "#F97316" },
  { id: "activity", label: "Things to do", emoji: "🎉", color: "#10B981" },
  { id: "transport", label: "Transport", emoji: "🚕", color: "#8B5CF6" },
  { id: "other", label: "Other", emoji: "📍", color: "#64748B" },
];
const kindInfo = (k: Kind) => PIN_KINDS.find((x) => x.id === k) ?? PIN_KINDS[4];

interface Point { id: string; label: string; kind: Kind; lat: number; lon: number; address: string | null; note: string | null; by: string | null; pin?: TripPin; fromStay?: boolean }

const directions = (p: { lat: number; lon: number }) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;

/** Shared trip map: pins anyone in the trip adds, plus stay ideas that have a location. */
export function TripMap() {
  const { trip, pins, stays, me, isOrganizer, memberName, reload } = useTripContext();
  const toast = useToast();
  const [center, setCenter] = useState<Place | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [draft, setDraft] = useState<{ lat: number; lon: number; label: string; address: string; kind: Kind; note: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!trip?.destination) return;
    const ac = new AbortController();
    geocode(trip.destination, ac.signal).then((p) => p && setCenter(p)).catch(() => {});
    return () => ac.abort();
  }, [trip?.destination]);

  const points = useMemo<Point[]>(() => {
    const out: Point[] = pins.map((p) => ({ id: p.id, label: p.label, kind: p.kind, lat: p.lat, lon: p.lon, address: p.address, note: p.note, by: p.created_by_member, pin: p }));
    for (const s of stays) {
      if (s.status === "removed" || s.lat == null || s.lon == null) continue;
      out.push({ id: `stay-${s.id}`, label: s.name + (s.status === "booked" ? " (booked)" : ""), kind: "stay", lat: s.lat, lon: s.lon, address: s.address, note: s.note, by: s.added_by_member, fromStay: true });
    }
    return out;
  }, [pins, stays]);
  const visible = points.filter((p) => !hidden.has(p.kind));

  if (!trip) return null;

  async function search(e: FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    setSearching(true);
    try { setHits(await searchPlaces(q.trim(), center)); } catch (err) { toast(errorMessage(err), "error"); } finally { setSearching(false); }
  }

  function startDraft(h: { lat: number; lon: number; name?: string; address?: string; category?: string }) {
    const cat = h.category ?? "";
    const kind: Kind = /restaurant|cafe|bar|pub|food|bakery|ice cream/.test(cat) ? "food"
      : /hotel|resort|motel|hostel|guest/.test(cat) ? "stay"
      : /station|airport|aerodrome|bus|ferry|parking|rental/.test(cat) ? "transport" : "activity";
    setDraft({ lat: h.lat, lon: h.lon, label: h.name ?? "", address: h.address ?? "", kind, note: "" });
    setHits(null);
  }

  async function savePin(e: FormEvent) {
    e.preventDefault();
    if (!draft || !draft.label.trim()) return;
    setSaving(true);
    try {
      await rpc("add_trip_pin", { p_trip: trip!.id, p_label: draft.label, p_kind: draft.kind, p_lat: draft.lat, p_lon: draft.lon, p_address: draft.address, p_note: draft.note });
      toast("Pinned to the trip map");
      setDraft(null); setQ("");
      await reload();
    } catch (err) { toast(errorMessage(err), "error"); } finally { setSaving(false); }
  }

  async function remove(p: Point) {
    if (!p.pin) return;
    try { await rpc("delete_trip_pin", { p_pin: p.pin.id }); toast("Pin removed"); await reload(); } catch (err) { toast(errorMessage(err), "error"); }
  }

  const toggle = (k: Kind) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <section>
      <div className="mb-3">
        <h2 className="text-lg font-bold">Trip map</h2>
        <p className="text-sm text-slate-500">Pin the places the group wants to go. Search for a place, or tap the map to drop a pin. Stay ideas with a location show up here too.</p>
      </div>

      <form onSubmit={search} className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search places near ${trip.destination}`} maxLength={120} />
        </div>
        <button className="btn-primary" disabled={searching || !q.trim()}>{searching ? <Spinner /> : "Search"}</button>
      </form>

      {hits && (
        <div className="card mb-3 divide-y divide-slate-100">
          <div className="flex items-center justify-between px-4 py-2 text-xs font-semibold text-slate-500">
            <span>{hits.length ? "Pick a result to pin it" : "No places found. Try a different name, or tap the map."}</span>
            <button type="button" onClick={() => setHits(null)} className="text-slate-400 hover:text-ink" aria-label="Close results"><X size={15} /></button>
          </div>
          {hits.map((h, i) => (
            <button key={i} type="button" onClick={() => startDraft(h)} className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
              <MapPin size={16} className="mt-0.5 shrink-0 text-brand" />
              <span className="min-w-0"><span className="block truncate text-sm font-semibold">{h.name}</span><span className="block truncate text-xs text-slate-500">{[h.category, h.address].filter(Boolean).join(" · ")}</span></span>
            </button>
          ))}
        </div>
      )}

      {draft && (
        <form onSubmit={savePin} className="card mb-3 grid gap-3 p-4 sm:grid-cols-2">
          <div className="sm:col-span-2 flex items-center justify-between">
            <span className="text-sm font-bold">New pin</span>
            <button type="button" onClick={() => setDraft(null)} className="text-slate-400 hover:text-ink" aria-label="Cancel"><X size={16} /></button>
          </div>
          <label className="block"><span className="label">Name</span><input className="input" autoFocus required maxLength={120} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="e.g. Joe's Stone Crab" /></label>
          <label className="block"><span className="label">Type</span>
            <select className="input" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Kind })}>
              {PIN_KINDS.map((k) => <option key={k.id} value={k.id}>{k.emoji} {k.label}</option>)}
            </select>
          </label>
          <label className="block"><span className="label">Address (optional)</span><input className="input" maxLength={240} value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} /></label>
          <label className="block"><span className="label">Note (optional)</span><input className="input" maxLength={500} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="Reservation at 8pm, ask for patio" /></label>
          <div className="sm:col-span-2 flex justify-end"><button className="btn-primary" disabled={saving || !draft.label.trim()}>{saving ? <Spinner /> : <><MapPin size={15} /> Save pin</>}</button></div>
        </form>
      )}

      <div className="mb-3 flex flex-wrap gap-2">
        {PIN_KINDS.map((k) => {
          const n = points.filter((p) => p.kind === k.id).length;
          return (
            <button key={k.id} type="button" onClick={() => toggle(k.id)} className={`chip border transition ${hidden.has(k.id) ? "border-slate-200 bg-white text-slate-400 line-through" : "border-transparent bg-slate-100 text-slate-700"}`}>
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: k.color }} /> {k.label} {n > 0 && <span className="text-slate-500">{n}</span>}
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <PinsMap center={center} points={visible} selected={selected} onSelect={setSelected} draft={draft}
          onMapClick={(lat, lon) => startDraft({ lat, lon })} />
        <div className="card max-h-[480px] divide-y divide-slate-100 overflow-y-auto">
          {visible.length === 0 && <p className="p-5 text-sm text-slate-500">No pins yet. Search above or tap the map to add the first one.</p>}
          {visible.map((p) => {
            const k = kindInfo(p.kind);
            const canDelete = p.pin && (p.pin.created_by_member === me?.id || isOrganizer);
            return (
              <div key={p.id} onClick={() => setSelected(p.id)} className={`cursor-pointer px-4 py-3 ${selected === p.id ? "bg-brand-50" : "hover:bg-slate-50"}`}>
                <div className="flex items-start gap-2">
                  <span className="mt-1 inline-block h-3 w-3 shrink-0 rounded-full" style={{ background: k.color }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{p.label}</div>
                    {p.address && <div className="truncate text-xs text-slate-500">{p.address}</div>}
                    {p.note && <div className="mt-0.5 text-xs text-slate-600">{p.note}</div>}
                    <div className="mt-1 flex items-center gap-3 text-xs text-slate-400">
                      <span>{p.fromStay ? "Stay idea" : k.label} · {memberName(p.by)}</span>
                      <a href={directions(p)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"><Navigation size={11} /> Directions</a>
                    </div>
                  </div>
                  {canDelete && <button type="button" onClick={(e) => { e.stopPropagation(); remove(p); }} className="text-slate-300 hover:text-red-500" aria-label={`Delete ${p.label}`}><Trash2 size={15} /></button>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function PinsMap({ center, points, selected, onSelect, draft, onMapClick }: {
  center: Place | null; points: Point[]; selected: string | null; onSelect: (id: string) => void;
  draft: { lat: number; lon: number } | null; onMapClick: (lat: number, lon: number) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const draftLayer = useRef<L.LayerGroup | null>(null);
  const markers = useRef(new Map<string, L.CircleMarker>());
  const clickRef = useRef(onMapClick);
  clickRef.current = onMapClick;
  const fitted = useRef(false);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { scrollWheelZoom: false }).setView([20, 0], 2);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    draftLayer.current = L.layerGroup().addTo(map.current);
    map.current.on("click", (e: L.LeafletMouseEvent) => clickRef.current(e.latlng.lat, e.latlng.lng));
    return () => { map.current?.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    markers.current.clear();
    const pts: L.LatLngTuple[] = [];
    for (const p of points) {
      const mk = L.circleMarker([p.lat, p.lon], { radius: 8, color: "#fff", weight: 2, fillColor: kindInfo(p.kind).color, fillOpacity: 0.95 })
        .bindTooltip(p.label)
        .on("click", (ev) => { L.DomEvent.stopPropagation(ev); onSelect(p.id); })
        .addTo(g);
      markers.current.set(p.id, mk);
      pts.push([p.lat, p.lon]);
    }
    if (!fitted.current) {
      if (pts.length > 1) { m.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 }); fitted.current = true; }
      else if (pts.length === 1) { m.setView(pts[0], 14); fitted.current = true; }
      else if (center) { m.setView([center.lat, center.lon], 12); fitted.current = true; }
    }
  }, [points, center, onSelect]);

  useEffect(() => {
    const g = draftLayer.current;
    if (!g || !map.current) return;
    g.clearLayers();
    if (draft) {
      L.circleMarker([draft.lat, draft.lon], { radius: 10, color: "#0F172A", weight: 3, fillColor: "#FACC15", fillOpacity: 1 }).bindTooltip("New pin").addTo(g);
      map.current.panTo([draft.lat, draft.lon]);
    }
  }, [draft]);

  useEffect(() => {
    for (const [id, mk] of markers.current) mk.setStyle({ radius: id === selected ? 12 : 8, weight: id === selected ? 3 : 2 } as L.CircleMarkerOptions);
    const mk = selected ? markers.current.get(selected) : undefined;
    if (mk && map.current) { mk.bringToFront(); mk.openTooltip(); map.current.panTo(mk.getLatLng()); }
  }, [selected]);

  return <div ref={el} className="card h-[360px] overflow-hidden lg:h-[480px]" style={{ cursor: "crosshair" }} />;
}
