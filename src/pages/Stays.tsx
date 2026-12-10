import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { BedDouble, Camera, ExternalLink, Globe, MapPin, Phone, Search, Share2, Star } from "lucide-react";
import { ShareStayDialog } from "@/components/ShareStayDialog";
import { EmptyState, ErrorBox, PageHeader, Spinner } from "@/components/ui";
import { bookingLinks, findStays, geocode, KIND_LABEL, type Place, type Stay, type StayKind } from "@/lib/places";

const FILTERS: { key: "all" | StayKind; label: string }[] = [
  { key: "all", label: "All" },
  { key: "hotel", label: "Hotels" },
  { key: "resort", label: "Resorts" },
  { key: "motel", label: "Motels" },
  { key: "guest_house", label: "Guest houses" },
  { key: "hostel", label: "Hostels" },
  { key: "apartment", label: "Apartments" },
];

const KIND_COLOR: Record<StayKind, string> = {
  hotel: "#2563EB", resort: "#10B981", motel: "#F59E0B", guest_house: "#8B5CF6", hostel: "#EC4899", apartment: "#64748B",
};

function fmtKm(km: number) {
  return km < 1 ? `${Math.round(km * 1000)} m away` : `${km.toFixed(1)} km away`;
}

export default function Stays() {
  const [params, setParams] = useSearchParams();
  const initial = params.get("q") ?? "";
  const checkin = params.get("checkin") ?? undefined;
  const checkout = params.get("checkout") ?? undefined;
  const fromTrip = params.get("trip") ?? undefined;
  const [sharing, setSharing] = useState<Stay | null>(null);

  const [query, setQuery] = useState(initial);
  const [radius, setRadius] = useState(5);
  const [filter, setFilter] = useState<"all" | StayKind>("all");
  const [place, setPlace] = useState<Place | null>(null);
  const [stays, setStays] = useState<Stay[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  async function run(q: string, km: number) {
    const text = q.trim();
    if (!text) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true); setError(null); setSelected(null);
    try {
      const p = await geocode(text, ac.signal);
      if (!p) { setPlace(null); setStays(null); setError(`We couldn't find "${text}". Try a city, area or address.`); return; }
      setPlace(p);
      setStays(await findStays(p, km, ac.signal));
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      if (abortRef.current === ac) setLoading(false);
    }
  }

  useEffect(() => {
    if (initial) run(initial, radius);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const next = new URLSearchParams(params);
    next.set("q", query.trim());
    setParams(next, { replace: true });
    run(query, radius);
  }

  const counts = useMemo(() => {
    const c: Partial<Record<StayKind, number>> = {};
    for (const s of stays ?? []) c[s.kind] = (c[s.kind] ?? 0) + 1;
    return c;
  }, [stays]);
  const shown = useMemo(() => (stays ?? []).filter((s) => filter === "all" || s.kind === filter), [stays, filter]);
  const area = place?.label.split(",").slice(0, 2).join(",") ?? query;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <PageHeader
        title="Find hotels & resorts"
        subtitle="Type a destination to see places to stay nearby. Compare prices and book on the sites you already use."
      />

      <form onSubmit={submit} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label className="label" htmlFor="stay-q">Destination</label>
          <div className="relative">
            <MapPin size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input id="stay-q" className="input pl-9" placeholder="Miami Beach, Florida" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
        <div className="sm:w-40">
          <label className="label" htmlFor="stay-r">Within</label>
          <select id="stay-r" className="input" value={radius} onChange={(e) => { const km = Number(e.target.value); setRadius(km); if (place) run(query, km); }}>
            {[1, 2, 5, 10, 20].map((k) => <option key={k} value={k}>{k} km</option>)}
          </select>
        </div>
        <button className="btn-primary" disabled={loading || !query.trim()}>
          {loading ? <Spinner /> : <Search size={16} />} Search
        </button>
      </form>

      {error && <div className="mt-6"><ErrorBox message={error} onRetry={place || query ? () => run(query, radius) : undefined} /></div>}

      {!stays && !loading && !error && (
        <div className="mt-8">
          <EmptyState icon={<BedDouble size={28} />} title="Where are you headed?" body="Search a city, beach, neighborhood or address to see hotels, resorts and other places to stay." />
        </div>
      )}

      {loading && !stays && <div className="mt-10 flex justify-center"><Spinner /></div>}

      {stays && place && (
        <>
          <div className="mt-6 flex flex-wrap gap-2">
            {FILTERS.map((f) => {
              const n = f.key === "all" ? stays.length : counts[f.key] ?? 0;
              if (f.key !== "all" && n === 0) return null;
              return (
                <button key={f.key} type="button" onClick={() => setFilter(f.key)}
                  className={`chip px-3 py-1.5 text-sm ${filter === f.key ? "bg-brand text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
                  {f.label} <span className="opacity-70">{n}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_1.1fr]">
            <div className="order-2 lg:order-1">
              <p className="mb-3 text-sm text-slate-500">
                {shown.length} {shown.length === 1 ? "place" : "places"} within {radius} km of {area}
                {loading && <span className="ml-2 inline-block align-middle"><Spinner /></span>}
              </p>
              {shown.length === 0 ? (
                <EmptyState icon={<BedDouble size={28} />} title="No places found here" body="Try a bigger radius or a nearby town." />
              ) : (
                <ul className="space-y-3 lg:max-h-[640px] lg:overflow-y-auto lg:pr-1">
                  {shown.map((s) => <StayCard key={s.id} stay={s} area={area} checkin={checkin} checkout={checkout}
                    active={selected === s.id} onSelect={() => setSelected(s.id)} onShare={() => setSharing(s)} />)}
                </ul>
              )}
            </div>
            <div className="order-1 lg:order-2">
              <StaysMap center={place} stays={shown} selected={selected} onSelect={setSelected} />
            </div>
          </div>

          <ShareStayDialog stay={sharing} defaultTripId={fromTrip} onClose={() => setSharing(null)}
            bookingUrl={sharing ? bookingLinks(sharing, area, checkin, checkout).booking : ""} />

          <p className="mt-6 text-xs text-slate-500">
            Places come from OpenStreetMap, so a few may be missing or out of date. TripSplit doesn't make bookings.
            Use "Check prices" to see live rates{checkin && checkout ? " for your trip dates" : ""}, then "Share to trip" to add a place and the price you found for your group to vote on.
          </p>
        </>
      )}
    </div>
  );
}

function StayCard({ stay, area, checkin, checkout, active, onSelect, onShare }: {
  stay: Stay; area: string; checkin?: string; checkout?: string; active: boolean; onSelect: () => void; onShare: () => void;
}) {
  const links = bookingLinks(stay, area, checkin, checkout);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [active]);
  return (
    <li ref={ref} onClick={onSelect} className={`card cursor-pointer p-4 transition ${active ? "ring-2 ring-brand" : "hover:shadow-md"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-bold text-ink">{stay.name}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span className="font-semibold" style={{ color: KIND_COLOR[stay.kind] }}>{KIND_LABEL[stay.kind]}</span>
            {stay.stars && <span className="flex items-center gap-0.5 text-amber-500">{Array.from({ length: Math.round(stay.stars) }, (_, i) => <Star key={i} size={11} fill="currentColor" />)}</span>}
            <span>{fmtKm(stay.distanceKm)}</span>
          </div>
          {stay.address && <p className="mt-1 truncate text-xs text-slate-500">{stay.address}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
        <a href={links.booking} target="_blank" rel="noreferrer" className="btn-primary px-3 py-1.5 text-xs">Check prices <ExternalLink size={12} /></a>
        <button type="button" onClick={onShare} className="btn-secondary px-3 py-1.5 text-xs"><Share2 size={12} /> Share to trip</button>
        <a href={links.photos} target="_blank" rel="noreferrer" className="btn-secondary px-3 py-1.5 text-xs"><Camera size={12} /> Photos &amp; reviews</a>
        <a href={links.google} target="_blank" rel="noreferrer" className="btn-secondary px-3 py-1.5 text-xs">Google prices <ExternalLink size={12} /></a>
        {stay.website && <a href={stay.website} target="_blank" rel="noreferrer" className="btn-secondary px-3 py-1.5 text-xs"><Globe size={12} /> Website</a>}
        {stay.phone && <a href={`tel:${stay.phone.replace(/[^\d+]/g, "")}`} className="btn-secondary px-3 py-1.5 text-xs"><Phone size={12} /> Call</a>}
      </div>
    </li>
  );
}

function StaysMap({ center, stays, selected, onSelect }: { center: Place; stays: Stay[]; selected: string | null; onSelect: (id: string) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const markers = useRef(new Map<string, L.CircleMarker>());

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { scrollWheelZoom: false }).setView([center.lat, center.lon], 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => { map.current?.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    markers.current.clear();
    L.circleMarker([center.lat, center.lon], { radius: 6, color: "#0F172A", fillColor: "#0F172A", fillOpacity: 1, weight: 2 })
      .bindTooltip("Search center").addTo(g);
    const pts: L.LatLngTuple[] = [[center.lat, center.lon]];
    for (const s of stays) {
      const mk = L.circleMarker([s.lat, s.lon], { radius: 7, color: "#fff", weight: 2, fillColor: KIND_COLOR[s.kind], fillOpacity: 0.95 })
        .bindTooltip(s.name)
        .on("click", () => onSelect(s.id))
        .addTo(g);
      markers.current.set(s.id, mk);
      pts.push([s.lat, s.lon]);
    }
    if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
    else m.setView([center.lat, center.lon], 13);
  }, [center, stays, onSelect]);

  useEffect(() => {
    for (const [id, mk] of markers.current) mk.setStyle({ radius: id === selected ? 11 : 7, weight: id === selected ? 3 : 2 } as L.CircleMarkerOptions);
    const mk = selected ? markers.current.get(selected) : undefined;
    if (mk && map.current) { mk.bringToFront(); mk.openTooltip(); map.current.panTo(mk.getLatLng()); }
  }, [selected]);

  return <div ref={el} className="card h-[360px] overflow-hidden lg:sticky lg:top-20 lg:h-[640px]" />;
}
