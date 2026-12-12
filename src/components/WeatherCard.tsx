import { useEffect, useState } from "react";
import { Clock, CloudSun } from "lucide-react";
import { describe, getForecast, type Forecast } from "@/lib/weather";
import type { Trip } from "@/lib/types";
import { formatDate, Spinner } from "./ui";

const UNIT_KEY = "tripsplit.tempUnit";

/** Destination forecast for the trip dates (when within 16 days) and the local time there. */
export function WeatherCard({ trip }: { trip: Trip }) {
  const [unit, setUnit] = useState<"F" | "C">(() => (localStorage.getItem(UNIT_KEY) as "F" | "C") || (trip.currency === "USD" ? "F" : "C"));
  const [data, setData] = useState<Forecast | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const ac = new AbortController();
    setLoading(true); setError(null);
    getForecast(trip.destination, unit, ac.signal)
      .then((f) => { setData(f); if (!f) setError("We couldn't find this destination on the map."); })
      .catch((e) => { if ((e as Error).name !== "AbortError") setError("Weather isn't available right now."); })
      .finally(() => setLoading(false));
    return () => ac.abort();
  }, [trip.destination, unit]);

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(t); }, []);

  const switchUnit = () => { const u = unit === "F" ? "C" : "F"; localStorage.setItem(UNIT_KEY, u); setUnit(u); };

  if (loading && !data) return <div className="card flex items-center justify-center p-5"><Spinner /></div>;
  if (error || !data) return null;

  const inTrip = data.days.filter((d) => d.date >= trip.start_date && d.date <= trip.end_date);
  const lastForecast = data.days[data.days.length - 1]?.date;
  const tripOver = trip.end_date < data.days[0].date;
  const shown = inTrip.length ? inTrip.slice(0, 7) : [];
  let localTime = "";
  try { localTime = now.toLocaleTimeString([], { timeZone: data.timezone, hour: "numeric", minute: "2-digit" }); } catch { /* unknown zone */ }

  return (
    <div className="card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-bold"><CloudSun size={18} className="text-brand" /> Weather in {trip.destination}</h2>
        <div className="flex items-center gap-3 text-xs text-slate-500">
          {localTime && <span className="flex items-center gap-1"><Clock size={12} /> {localTime} there</span>}
          <button type="button" onClick={switchUnit} className="rounded-lg bg-slate-100 px-2 py-1 font-semibold hover:bg-slate-200" aria-label="Switch temperature unit">°{unit}</button>
        </div>
      </div>
      {shown.length > 0 ? (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {shown.map((d) => {
            const w = describe(d.code);
            return (
              <div key={d.date} className="min-w-[76px] flex-1 rounded-xl bg-slate-50 px-2 py-2.5 text-center" title={w.label}>
                <div className="text-[11px] font-semibold text-slate-500">{formatDate(d.date, { weekday: "short", month: "numeric", day: "numeric" })}</div>
                <div className="my-1 text-2xl">{w.emoji}</div>
                <div className="text-sm font-bold">{d.max}° <span className="font-normal text-slate-400">{d.min}°</span></div>
                {d.rain != null && d.rain >= 20 && <div className="text-[11px] text-sky-600">💧 {d.rain}%</div>}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mt-2 text-sm text-slate-500">
          {tripOver ? "This trip is over." : `Forecasts reach 16 days ahead, so the trip forecast shows up around ${formatDate(addDays(trip.start_date, -15), { month: "short", day: "numeric" })}. Today there: ${describe(data.days[0].code).emoji} ${data.days[0].max}°/${data.days[0].min}°.`}
        </p>
      )}
      <p className="mt-2 text-[11px] text-slate-400">Forecast by <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline">Open-Meteo</a>{lastForecast && inTrip.length > 0 && trip.end_date > lastForecast ? ". Later days appear as they come into range." : ""}</p>
    </div>
  );
}

function addDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
