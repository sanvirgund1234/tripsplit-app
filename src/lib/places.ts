/**
 * Real lodging data from OpenStreetMap (no API key needed).
 * - Photon (or Nominatim as a backup) turns a typed destination into coordinates.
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
const OVERPASS = "https://overpass-api.de/api/interpreter";

const PHOTON = "https://photon.komoot.io/api/";

interface PhotonFeature { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> }

async function geocodePhoton(query: string, signal?: AbortSignal): Promise<Place | null> {
  const res = await fetch(`${PHOTON}?limit=1&q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) throw new Error(`Location search failed (${res.status})`);
  const json = (await res.json()) as { features: PhotonFeature[] };
  const f = json.features?.[0];
  if (!f) return null;
  const p = f.properties;
  const label = [p.name, p.city !== p.name ? p.city : undefined, p.state, p.country].filter(Boolean).join(", ");
  return { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], label: label || query };
}

async function geocodeNominatim(query: string, signal?: AbortSignal): Promise<Place | null> {
  const res = await fetch(`${NOMINATIM}?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) throw new Error(`Location search failed (${res.status})`);
  const rows = (await res.json()) as { lat: string; lon: string; display_name: string }[];
  if (!rows.length) return null;
  return { lat: Number(rows[0].lat), lon: Number(rows[0].lon), label: rows[0].display_name };
}

/** Photon first (generous for apps), Nominatim as a backup. */
export async function geocode(query: string, signal?: AbortSignal): Promise<Place | null> {
  try {
    return await geocodePhoton(query, signal);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    try {
      return await geocodeNominatim(query, signal);
    } catch (e2) {
      if ((e2 as Error).name === "AbortError") throw e2;
      throw new Error("Couldn't look up that location right now. Please try again in a moment.");
    }
  }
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

async function findStaysOverpass(center: Place, radiusKm: number, signal?: AbortSignal): Promise<Stay[]> {
  const r = Math.round(radiusKm * 1000);
  const around = `(around:${r},${center.lat},${center.lon})`;
  const query = `[out:json][timeout:15];(nwr["tourism"~"^(hotel|resort|motel|guest_house|hostel|apartment)$"]${around};nwr["leisure"="resort"]${around};);out center tags 300;`;
  // Overpass can be slow when busy; give up after 12s and use Photon instead.
  const timeout = AbortSignal.timeout(12000);
  const res = await fetch(OVERPASS, { method: "POST", body: new URLSearchParams({ data: query }), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`Map data service returned ${res.status}`);
  const json = (await res.json()) as { elements: OsmElement[] };
  return parseStays(json.elements ?? [], center);
}

const PHOTON_SEARCHES: { q: string; tags: string[] }[] = [
  { q: "hotel", tags: ["tourism:hotel"] },
  { q: "resort", tags: ["tourism:resort", "leisure:resort", "tourism:hotel"] },
  { q: "motel", tags: ["tourism:motel"] },
  { q: "guest house", tags: ["tourism:guest_house"] },
  { q: "hostel", tags: ["tourism:hostel"] },
  { q: "apartment", tags: ["tourism:apartment"] },
];

/** Converts Photon results into the same shape Overpass gives, so one parser handles both. */
export function photonToOsm(features: PhotonFeature[]): OsmElement[] {
  return features.map((f) => {
    const p = f.properties;
    return {
      type: p.osm_type ?? "x", id: Number(p.osm_id ?? 0),
      lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
      tags: {
        name: p.name, [p.osm_key ?? "tourism"]: p.osm_value,
        "addr:housenumber": p.housenumber, "addr:street": p.street, "addr:city": p.city,
      },
    };
  });
}

async function findStaysPhoton(center: Place, radiusKm: number, signal?: AbortSignal): Promise<Stay[]> {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.cos((center.lat * Math.PI) / 180));
  const bbox = [center.lon - dLon, center.lat - dLat, center.lon + dLon, center.lat + dLat].map((n) => n.toFixed(5)).join(",");
  const results = await Promise.allSettled(PHOTON_SEARCHES.map(async ({ q, tags }) => {
    const tagParams = tags.map((t) => `&osm_tag=${encodeURIComponent(t)}`).join("");
    const res = await fetch(`${PHOTON}?q=${encodeURIComponent(q)}&lat=${center.lat}&lon=${center.lon}&bbox=${bbox}${tagParams}&limit=50`, { signal });
    if (!res.ok) throw new Error(`Location service returned ${res.status}`);
    return ((await res.json()) as { features: PhotonFeature[] }).features ?? [];
  }));
  const ok = results.filter((r): r is PromiseFulfilledResult<PhotonFeature[]> => r.status === "fulfilled");
  if (!ok.length) throw (results[0] as PromiseRejectedResult).reason;
  return parseStays(photonToOsm(ok.flatMap((r) => r.value)), center).filter((s) => s.distanceKm <= radiusKm * 1.05);
}

/** Overpass first (it has websites, stars and phone numbers), Photon if Overpass is busy or down. */
export async function findStays(center: Place, radiusKm: number, signal?: AbortSignal): Promise<Stay[]> {
  try {
    return await findStaysOverpass(center, radiusKm, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  try {
    return await findStaysPhoton(center, radiusKm, signal);
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error("Couldn't load places right now. Please try again in a moment.");
  }
}

/** Links to real booking/search sites. TripSplit never books or quotes prices itself. */
export function bookingLinks(stay: Stay, area: string, checkin?: string, checkout?: string) {
  const q = encodeURIComponent(`${stay.name}, ${area}`);
  const dates = checkin && checkout ? `&checkin=${checkin}&checkout=${checkout}` : "";
  return {
    booking: `https://www.booking.com/searchresults.html?ss=${q}${dates}`,
    google: `https://www.google.com/travel/search?q=${q}`,
    map: `https://www.openstreetmap.org/?mlat=${stay.lat}&mlon=${stay.lon}#map=17/${stay.lat}/${stay.lon}`,
    photos: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${stay.name} ${stay.address ?? area}`)}`,
  };
}

export const KIND_LABEL: Record<StayKind, string> = {
  hotel: "Hotel", resort: "Resort", motel: "Motel", guest_house: "Guest house / B&B", hostel: "Hostel", apartment: "Apartment",
};

export interface PlaceHit extends Place { name: string; address?: string; category?: string }

/** Several search hits for a place name, biased toward a point (the trip destination). */
export async function searchPlaces(query: string, near?: Place | null, signal?: AbortSignal): Promise<PlaceHit[]> {
  try {
    return await searchPhoton(query, near, signal);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    try { return await searchNominatim(query, near, signal); } catch (e2) {
      if ((e2 as Error).name === "AbortError") throw e2;
      throw new Error("Couldn't search places right now. Please try again in a moment, or tap the map to drop a pin.");
    }
  }
}

async function searchNominatim(query: string, near?: Place | null, signal?: AbortSignal): Promise<PlaceHit[]> {
  const box = near ? `&viewbox=${near.lon - 0.5},${near.lat + 0.5},${near.lon + 0.5},${near.lat - 0.5}` : "";
  const res = await fetch(`${NOMINATIM}?format=jsonv2&limit=8&addressdetails=1&q=${encodeURIComponent(query)}${box}`, { signal });
  if (!res.ok) throw new Error(`Place search failed (${res.status})`);
  const rows = (await res.json()) as { lat: string; lon: string; name?: string; display_name: string; type?: string }[];
  return rows.map((r) => {
    const name = r.name || r.display_name.split(",")[0];
    return { lat: Number(r.lat), lon: Number(r.lon), name, label: name, address: r.display_name, category: r.type?.replace(/_/g, " ") };
  });
}

async function searchPhoton(query: string, near?: Place | null, signal?: AbortSignal): Promise<PlaceHit[]> {
  const bias = near ? `&lat=${near.lat}&lon=${near.lon}&location_bias_scale=0.4` : "";
  const res = await fetch(`${PHOTON}?limit=8&q=${encodeURIComponent(query)}${bias}`, { signal });
  if (!res.ok) throw new Error("Couldn't search places right now. Please try again in a moment.");
  const json = (await res.json()) as { features: PhotonFeature[] };
  return (json.features ?? []).map((f) => {
    const p = f.properties;
    const street = [p.housenumber, p.street].filter(Boolean).join(" ");
    const address = [street, p.city, p.state, p.country].filter(Boolean).join(", ") || undefined;
    const name = p.name || street || p.city || query;
    return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], name, label: [name, p.city].filter(Boolean).join(", "), address, category: p.osm_value?.replace(/_/g, " ") };
  });
}
