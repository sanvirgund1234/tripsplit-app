/**
 * Real forecasts from Open-Meteo (free, no key). Forecasts only reach 16 days ahead,
 * so for trips further out we say so instead of guessing.
 */
import { geocode, type Place } from "./places";

export interface DayForecast { date: string; code: number; max: number; min: number; rain: number | null }
export interface Forecast { place: Place; timezone: string; days: DayForecast[]; unit: "F" | "C" }

const placeCache = new Map<string, Promise<Place | null>>();
export function cachedGeocode(q: string) {
  if (!placeCache.has(q)) placeCache.set(q, geocode(q).catch((e) => { placeCache.delete(q); throw e; }));
  return placeCache.get(q)!;
}

export async function getForecast(destination: string, unit: "F" | "C", signal?: AbortSignal): Promise<Forecast | null> {
  const place = await cachedGeocode(destination);
  if (!place) return null;
  const u = unit === "F" ? "&temperature_unit=fahrenheit" : "";
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=16${u}`, { signal });
  if (!res.ok) throw new Error("Weather isn't available right now.");
  const j = await res.json() as { timezone: string; daily: { time: string[]; weather_code: number[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] } };
  const d = j.daily;
  return {
    place, timezone: j.timezone, unit,
    days: d.time.map((date, i) => ({ date, code: d.weather_code[i], max: Math.round(d.temperature_2m_max[i]), min: Math.round(d.temperature_2m_min[i]), rain: d.precipitation_probability_max[i] })),
  };
}

/** WMO weather codes, as Open-Meteo documents them. */
export function describe(code: number): { emoji: string; label: string } {
  if (code === 0) return { emoji: "☀️", label: "Clear" };
  if (code <= 2) return { emoji: "🌤️", label: "Partly cloudy" };
  if (code === 3) return { emoji: "☁️", label: "Cloudy" };
  if (code === 45 || code === 48) return { emoji: "🌫️", label: "Fog" };
  if (code >= 51 && code <= 57) return { emoji: "🌦️", label: "Drizzle" };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { emoji: "🌧️", label: "Rain" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { emoji: "🌨️", label: "Snow" };
  if (code >= 95) return { emoji: "⛈️", label: "Thunderstorms" };
  return { emoji: "🌡️", label: "Mixed" };
}
