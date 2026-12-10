import { useState } from "react";
import { Link } from "react-router-dom";
import { BedDouble, Camera, CheckCircle2, ExternalLink, Globe, Heart, MapPin, Plus, Trash2 } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import { EmptyState, useToast } from "@/components/ui";
import { KIND_LABEL, type StayKind } from "@/lib/places";
import { errorMessage, rpc } from "@/lib/supabase";
import type { StayIdea } from "@/lib/types";
import { useTripContext } from "./TripLayout";

function nightsBetween(start: string, end: string) {
  const ms = new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime();
  return Math.max(1, Math.round(ms / 86_400_000));
}

/** Places the group shared from Find Stays, with the price someone found and a simple vote. */
export function StayIdeas() {
  const { trip, members, me, isOrganizer, stays, stayVotes, memberName, reload } = useTripContext();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!trip) return null;

  const nights = nightsBetween(trip.start_date, trip.end_date);
  const people = Math.max(1, members.length);
  const votesFor = (id: string) => stayVotes.filter((v) => v.stay_id === id);
  const sorted = [...stays].sort((a, b) =>
    (a.status === "booked" ? -1 : 0) - (b.status === "booked" ? -1 : 0) || votesFor(b.id).length - votesFor(a.id).length);
  const findUrl = `/stays?q=${encodeURIComponent(trip.destination)}&checkin=${trip.start_date}&checkout=${trip.end_date}&trip=${trip.id}`;

  async function act(key: string, fn: () => Promise<unknown>, msg?: string) {
    setBusy(key);
    try { await fn(); if (msg) toast(msg); await reload(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  }

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Places to stay</h2>
          <p className="text-sm text-slate-500">Shared by your group. Like the ones you want, and the organizer can mark one as booked.</p>
        </div>
        <Link to={findUrl} className="btn-primary shrink-0 py-2 text-sm"><Plus size={15} /> Find & share</Link>
      </div>

      {sorted.length === 0 ? (
        <EmptyState icon={<BedDouble size={28} />} title="No places shared yet"
          body={`Search hotels and resorts near ${trip.destination}, then tap "Share to trip" on the ones you like.`} />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {sorted.map((s) => <StayIdeaCard key={s.id} s={s} nights={nights} people={people} currency={trip.currency}
            voters={votesFor(s.id).map((v) => v.member_id)} meId={me?.id} isOrganizer={isOrganizer} memberName={memberName}
            busy={busy} act={act} />)}
        </ul>
      )}
    </section>
  );
}

function StayIdeaCard({ s, nights, people, currency, voters, meId, isOrganizer, memberName, busy, act }: {
  s: StayIdea; nights: number; people: number; currency: string; voters: string[]; meId?: string; isOrganizer: boolean;
  memberName: (id: string) => string; busy: string | null; act: (key: string, fn: () => Promise<unknown>, msg?: string) => Promise<void>;
}) {
  const liked = !!meId && voters.includes(meId);
  const total = s.price_cents == null ? null : s.price_basis === "night" ? s.price_cents * nights : s.price_cents;
  const photos = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name} ${s.address ?? ""}`)}`;
  const canRemove = isOrganizer || s.added_by_member === meId;
  const checked = s.price_checked_at ? new Date(s.price_checked_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";

  return (
    <li className={`card flex flex-col p-5 ${s.status === "booked" ? "ring-2 ring-mint" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-bold text-ink">{s.name}</h3>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
            <span className="font-semibold text-brand">{KIND_LABEL[s.kind as StayKind] ?? "Place to stay"}</span>
            <span>Shared by {memberName(s.added_by_member)}</span>
          </div>
          {s.address && <p className="mt-1 flex items-center gap-1 text-xs text-slate-500"><MapPin size={11} /> {s.address}</p>}
        </div>
        {s.status === "booked" && <span className="chip shrink-0 bg-emerald-50 text-emerald-700"><CheckCircle2 size={12} /> Booked</span>}
      </div>

      <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm">
        {s.price_cents == null ? (
          <span className="text-slate-500">No price added yet. Tap "Check prices" to see live rates.</span>
        ) : (
          <>
            <div className="font-bold text-ink">
              {formatMoney(s.price_cents, currency)} <span className="font-normal text-slate-500">{s.price_basis === "night" ? "per night" : "for the whole stay"}</span>
            </div>
            {total != null && (
              <div className="mt-0.5 text-slate-600">
                About {formatMoney(total, currency)} for {nights} {nights === 1 ? "night" : "nights"}, or {formatMoney(Math.round(total / people), currency)} each for {people} {people === 1 ? "person" : "people"}
              </div>
            )}
            <div className="mt-1 text-xs text-slate-500">
              {memberName(s.added_by_member)} saw this{s.price_source ? ` on ${s.price_source}` : ""}{checked ? ` on ${checked}` : ""}. Prices change, so check before booking.
            </div>
          </>
        )}
      </div>

      {s.note && <p className="mt-2 text-sm text-slate-600">“{s.note}”</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy === `v${s.id}` || !meId}
          onClick={() => act(`v${s.id}`, () => rpc("toggle_stay_vote", { p_stay: s.id }))}
          title={voters.length ? voters.map((id) => memberName(id)).join(", ") : "No likes yet"}
          className={`chip px-3 py-1.5 text-xs ${liked ? "bg-rose-50 text-rose-600 ring-1 ring-rose-200" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
          <Heart size={13} fill={liked ? "currentColor" : "none"} /> {voters.length}
        </button>
        {s.booking_url && <a href={s.booking_url} target="_blank" rel="noreferrer" className="btn-primary px-3 py-1.5 text-xs">Check prices <ExternalLink size={12} /></a>}
        <a href={photos} target="_blank" rel="noreferrer" className="btn-secondary px-3 py-1.5 text-xs"><Camera size={12} /> Photos &amp; reviews</a>
        {s.website && <a href={s.website} target="_blank" rel="noreferrer" className="btn-secondary px-3 py-1.5 text-xs"><Globe size={12} /> Website</a>}
      </div>
      {voters.length > 0 && <p className="mt-2 text-xs text-slate-500">Liked by {voters.map((id) => memberName(id)).join(", ")}</p>}

      {(isOrganizer || canRemove) && (
        <div className="mt-3 flex gap-3 border-t border-slate-100 pt-3 text-xs">
          {isOrganizer && (
            <button type="button" className="font-semibold text-brand hover:underline" disabled={!!busy}
              onClick={() => act(`b${s.id}`, () => rpc("set_stay_status", { p_stay: s.id, p_status: s.status === "booked" ? "idea" : "booked" }),
                s.status === "booked" ? "Marked as not booked" : "Marked as booked")}>
              {s.status === "booked" ? "Unmark booked" : "Mark as booked"}
            </button>
          )}
          {canRemove && (
            <button type="button" className="flex items-center gap-1 font-semibold text-slate-500 hover:text-red-600" disabled={!!busy}
              onClick={() => act(`r${s.id}`, () => rpc("set_stay_status", { p_stay: s.id, p_status: "removed" }), "Removed")}>
              <Trash2 size={12} /> Remove
            </button>
          )}
        </div>
      )}
    </li>
  );
}
