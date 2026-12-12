import { useState, type FormEvent } from "react";
import { CalendarDays, CalendarPlus, Clock, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { EmptyState, ErrorBox, formatDate, Modal, Spinner, useToast } from "@/components/ui";
import { errorMessage, rpc } from "@/lib/supabase";
import type { ItineraryItem, Trip } from "@/lib/types";
import { useTripContext } from "./TripLayout";
import { download, icsFilename, itineraryIcs } from "@/lib/exporters";

const DAY_MS = 86_400_000;

function utcDay(d: string) { return new Date(`${d}T00:00:00Z`).getTime(); }
function todayIso() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}

export function tripDays(trip: Pick<Trip, "start_date" | "end_date">): string[] {
  const out: string[] = [];
  for (let t = utcDay(trip.start_date); t <= utcDay(trip.end_date) && out.length < 60; t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Days until the trip starts (negative once it has started), using the person's local date. */
export function countdown(trip: Pick<Trip, "start_date" | "end_date">) {
  const today = utcDay(todayIso());
  const start = utcDay(trip.start_date), end = utcDay(trip.end_date);
  if (today < start) {
    const days = Math.round((start - today) / DAY_MS);
    return { phase: "before" as const, days, label: days === 1 ? "Leaving tomorrow!" : `${days} days to go` };
  }
  if (today <= end) {
    const day = Math.round((today - start) / DAY_MS) + 1;
    const total = Math.round((end - start) / DAY_MS) + 1;
    return { phase: "during" as const, days: 0, label: `Day ${day} of ${total}` };
  }
  return { phase: "after" as const, days: 0, label: "Trip complete" };
}

function fmtTime(t: string | null) {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function CountdownBanner({ trip }: { trip: Trip }) {
  const c = countdown(trip);
  const big = c.phase === "before" ? String(c.days) : c.phase === "during" ? "🌴" : "✓";
  return (
    <div className="card flex items-center gap-4 bg-gradient-to-r from-brand to-sky-500 p-5 text-white">
      <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl bg-white/15 font-display text-2xl font-extrabold">
        {big}
        {c.phase === "before" && <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">{c.days === 1 ? "day" : "days"}</span>}
      </div>
      <div>
        <div className="font-display text-xl font-extrabold">{c.phase === "before" ? `${c.label} until ${trip.destination}` : c.label}</div>
        <div className="text-sm opacity-90">{formatDate(trip.start_date, { weekday: "short", month: "short", day: "numeric" })} – {formatDate(trip.end_date, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}</div>
      </div>
    </div>
  );
}

export function Itinerary() {
  const { trip, itinerary, me, isOrganizer, memberName, reload } = useTripContext();
  const toast = useToast();
  const [editing, setEditing] = useState<Partial<ItineraryItem> | null>(null);
  if (!trip) return null;
  const days = tripDays(trip);
  const today = todayIso();
  const outside = itinerary.filter((i) => !days.includes(i.day));

  async function remove(i: ItineraryItem) {
    try { await rpc("delete_itinerary_item", { p_item: i.id }); toast("Removed from the plan"); await reload(); }
    catch (e) { toast(errorMessage(e), "error"); }
  }

  const renderItem = (i: ItineraryItem) => {
    const canEdit = !!me && (i.created_by_member === me.id || isOrganizer);
    return (
      <li key={i.id} className="flex gap-3 rounded-xl bg-white p-3 ring-1 ring-slate-100">
        <div className="w-20 shrink-0 pt-0.5 text-sm font-semibold text-brand">{fmtTime(i.start_time) ?? <span className="text-slate-400">Any time</span>}</div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-ink">{i.title}</div>
          {i.location && <div className="mt-0.5 flex items-center gap-1 text-xs text-slate-500"><MapPin size={11} />
            <a className="hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${i.location} ${trip.destination}`)}`}>{i.location}</a></div>}
          {i.notes && <p className="mt-1 text-sm text-slate-600">{i.notes}</p>}
          <div className="mt-1 text-[11px] text-slate-400">Added by {memberName(i.created_by_member)}</div>
        </div>
        {canEdit && (
          <div className="flex shrink-0 gap-1">
            <button className="btn-ghost p-1.5" aria-label="Edit" onClick={() => setEditing(i)}><Pencil size={14} /></button>
            <button className="btn-ghost p-1.5 hover:text-red-600" aria-label="Delete" onClick={() => void remove(i)}><Trash2 size={14} /></button>
          </div>
        )}
      </li>
    );
  };

  return (
    <section>
      <CountdownBanner trip={trip} />
      <div className="mb-3 mt-6 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Day by day</h2>
          <p className="text-sm text-slate-500">Anyone in the group can add plans. Everyone sees changes right away.</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button className="btn-secondary py-2 text-sm" title="Download a calendar file for Google Calendar, Apple Calendar or Outlook" onClick={() => download(icsFilename(trip), itineraryIcs(trip, itinerary), "text/calendar;charset=utf-8")}><CalendarPlus size={15} /> Add to calendar</button>
          {me && <button className="btn-primary py-2 text-sm" onClick={() => setEditing({ day: days.includes(today) ? today : days[0] })}><Plus size={15} /> Add plan</button>}
        </div>
      </div>

      {itinerary.length === 0 && (
        <div className="mb-4"><EmptyState icon={<CalendarDays size={28} />} title="Nothing planned yet" body="Add flights, check-in, dinners and activities so everyone knows what's happening when." /></div>
      )}

      <ol className="space-y-4">
        {days.map((d, idx) => {
          const items = itinerary.filter((i) => i.day === d);
          return (
            <li key={d} className={`card p-4 ${d === today ? "ring-2 ring-brand" : ""}`}>
              <div className="mb-2 flex items-center justify-between">
                <div className="font-bold">
                  Day {idx + 1} <span className="font-normal text-slate-500">· {formatDate(d, { weekday: "long", month: "short", day: "numeric" })}</span>
                  {d === today && <span className="chip ml-2 bg-brand text-white">Today</span>}
                </div>
                {me && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setEditing({ day: d })}><Plus size={13} /> Add</button>}
              </div>
              {items.length ? <ul className="space-y-2">{items.map(renderItem)}</ul> : <p className="text-sm text-slate-400">No plans yet.</p>}
            </li>
          );
        })}
        {outside.length > 0 && (
          <li className="card p-4">
            <div className="mb-2 font-bold">Before or after the trip</div>
            <ul className="space-y-2">{outside.map(renderItem)}</ul>
          </li>
        )}
      </ol>

      {editing && <ItineraryForm item={editing} trip={trip} days={days} onClose={() => setEditing(null)} onSaved={() => void reload()} />}
    </section>
  );
}

function ItineraryForm({ item, trip, days, onClose, onSaved }: {
  item: Partial<ItineraryItem>; trip: Trip; days: string[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const [day, setDay] = useState(item.day ?? days[0]);
  const [time, setTime] = useState(item.start_time?.slice(0, 5) ?? "");
  const [title, setTitle] = useState(item.title ?? "");
  const [location, setLocation] = useState(item.location ?? "");
  const [notes, setNotes] = useState(item.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setErr("Add a title.");
    setBusy(true); setErr(null);
    try {
      await rpc("save_itinerary_item", {
        p_trip: trip.id, p_item: item.id ?? null, p_day: day, p_start_time: time || null,
        p_title: title, p_location: location || null, p_notes: notes || null,
      });
      toast(item.id ? "Plan updated" : "Added to the plan");
      onSaved(); onClose();
    } catch (e2) { setErr(errorMessage(e2)); } finally { setBusy(false); }
  }

  const dayOptions = days.includes(day) ? days : [day, ...days];
  return (
    <Modal open onClose={onClose} title={item.id ? "Edit plan" : "Add to the plan"}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="it-title">What</label>
          <input id="it-title" className="input" maxLength={200} autoFocus placeholder="Check in at the hotel" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="it-day">Day</label>
            <select id="it-day" className="input" value={day} onChange={(e) => setDay(e.target.value)}>
              {dayOptions.map((d) => <option key={d} value={d}>{formatDate(d, { weekday: "short", month: "short", day: "numeric" })}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="it-time"><Clock size={12} className="inline" /> Time <span className="font-normal text-slate-400">(optional)</span></label>
            <input id="it-time" type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="it-loc">Where <span className="font-normal text-slate-400">(optional)</span></label>
          <input id="it-loc" className="input" maxLength={200} placeholder="Joe's Stone Crab" value={location} onChange={(e) => setLocation(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="it-notes">Notes <span className="font-normal text-slate-400">(optional)</span></label>
          <textarea id="it-notes" className="input" rows={2} maxLength={1000} placeholder="Reservation under Alex" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {err && <ErrorBox message={err} />}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy && <Spinner />} {item.id ? "Save" : "Add"}</button>
        </div>
      </form>
    </Modal>
  );
}
