/**
 * Real lodging data from OpenStreetMap (no API key needed).
 * - Nominatim turns a typed destination into coordinates.
 * - Overpass returns hotels, resorts, motels and guest houses mapped around that point.
 * Nothing here is invented: no prices, ratings or availability. Those live on booking sites.
 */

export type StayKind = "hotel" | "resort" | "motel" | "guest_house" | "hostel" | "apartment";

export interface Place {
  lat: number;
  lon: number;
  label: string;
}

export interface Stay {
  id: string;
  name: string;
  kind: StayKind;
  lat: number;
  lon: number;
  distanceKm: number;
  stars?: number;
  address?: string;
  website?: string;
  phone?: string;
}

const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];

export async function geocode(query: string, signal?: AbortSignal): Promise<Place | null> {
  const url = `${NOMINATIM}?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal, headers: { "Accept-Language": navigator.language || "en" } });
  if (!res.ok) throw new Error(`Location search failed (${res.status}). Try again in a moment.`);
  const rows = (await res.json()) as { lat: string; lon: string; display_name: string }[];
  if (!rows.length) return null;
  return { lat: Number(rows[0].lat), lon: Number(rows[0].lon), label: rows[0].display_name };
}

function haversineKm(aLat: number, aLon: number, bLat: number, bLon: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(bLat - aLat), dLon = r(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

type OsmTags = Record<string, string | undefined>;
interface OsmElement { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: OsmTags }

function kindOf(t: OsmTags): StayKind | null {
  if (t.leisure === "resort" || t.tourism === "resort") return "resort";
  switch (t.tourism) {
    case "hotel": return "hotel";
    case "motel": return "motel";
    case "guest_house": return "guest_house";
    case "hostel": return "hostel";
    case "apartment": return "apartment";
  }
  return null;
}

function addressOf(t: OsmTags) {
  const street = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ");
  const parts = [street, t["addr:city"]].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

export function parseStays(elements: OsmElement[], center: Place): Stay[] {
  const seen = new Set<string>();
  const out: Stay[] = [];
  for (const el of elements) {
    const t = el.tags ?? {};
    const name = t.name?.trim();
    const kind = kindOf(t);
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (!name || !kind || lat == null || lon == null) continue;
    const key = `${name.toLowerCase()}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const stars = Number.parseFloat(t.stars ?? "");
    let website = t.website ?? t["contact:website"];
    if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
    out.push({
      id: `${el.type}/${el.id}`,
      name, kind, lat, lon,
      distanceKm: haversineKm(center.lat, center.lon, lat, lon),
      stars: Number.isFinite(stars) && stars > 0 && stars <= 7 ? stars : undefined,
      address: addressOf(t),
      website,
      phone: t.phone ?? t["contact:phone"],
    });
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm);
}

export async function findStays(center: Place, radiusKm: number, signal?: AbortSignal): Promise<Stay[]> {
  const r = Math.round(radiusKm * 1000);
  const around = `(around:${r},${center.lat},${center.lon})`;
  const query = `[out:json][timeout:25];(nwr["tourism"~"^(hotel|resort|motel|guest_house|hostel|apartment)$"]${around};nwr["leisure"="resort"]${around};);out center tags 300;`;
  let lastError: unknown;
  for (const endpoint of OVERPASS) {
    try {
      const res = await fetch(endpoint, { method: "POST", body: new URLSearchParams({ data: query }), signal });
      if (!res.ok) throw new Error(`Map data service returned ${res.status}`);
      const json = (await res.json()) as { elements: OsmElement[] };
      return parseStays(json.elements ?? [], center);
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      lastError = e;
    }
  }
  throw new Error(`Couldn't load places right now. ${lastError instanceof Error ? lastError.message : ""}`.trim());
}

/** Links to real booking/search sites. TripSplit never books or quotes prices itself. */
export function bookingLinks(stay: Stay, area: string, checkin?: string, checkout?: string) {
  const q = encodeURIComponent(`${stay.name}, ${area}`);
  const dates = checkin && checkout ? `&checkin=${checkin}&checkout=${checkout}` : "";
  return {
    booking: `https://www.booking.com/searchresults.html?ss=${q}${dates}`,
    google: `https://www.google.com/travel/search?q=${q}`,
    map: `https://www.openstreetmap.org/?mlat=${stay.lat}&mlon=${stay.lon}#map=17/${stay.lat}/${stay.lon}`,
  };
}

export const KIND_LABEL: Record<StayKind, string> = {
  hotel: "Hotel", resort: "Resort", motel: "Motel", guest_house: "Guest house / B&B", hostel: "Hostel", apartment: "Apartment",
};
