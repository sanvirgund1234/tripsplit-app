import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { parseMoneyToCents } from "@shared/money.ts";
import { useAuth } from "@/lib/auth";
import { errorMessage, rpc, supabase } from "@/lib/supabase";
import type { Stay } from "@/lib/places";
import type { Trip } from "@/lib/types";
import { Modal, Spinner, useToast } from "./ui";

type TripOption = Pick<Trip, "id" | "name" | "destination" | "currency" | "status">;

const SOURCES = ["Booking.com", "Google", "Hotel website", "Expedia", "Airbnb", "Other"];

/** Shares a place with one of the user's trips. The price is optional and is what the person saw themselves. */
export function ShareStayDialog({ stay, bookingUrl, defaultTripId, onClose }: {
  stay: Stay | null; bookingUrl: string; defaultTripId?: string; onClose: () => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const [trips, setTrips] = useState<TripOption[] | null>(null);
  const [tripId, setTripId] = useState(defaultTripId ?? "");
  const [price, setPrice] = useState("");
  const [basis, setBasis] = useState<"night" | "total">("night");
  const [source, setSource] = useState("Booking.com");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!stay || !user) return;
    let cancelled = false;
    setPrice(""); setNote(""); setErr(null);
    (async () => {
      const { data, error } = await supabase.from("trip_members")
        .select("trips(id, name, destination, currency, status)").eq("user_id", user.id).eq("status", "active");
      if (cancelled) return;
      if (error) { setErr(errorMessage(error)); setTrips([]); return; }
      const list = ((data ?? []) as unknown as { trips: TripOption | null }[])
        .map((r) => r.trips).filter((t): t is TripOption => !!t && t.status === "active");
      setTrips(list);
      setTripId((cur) => (cur && list.some((t) => t.id === cur) ? cur : list[0]?.id ?? ""));
    })();
    return () => { cancelled = true; };
  }, [stay, user]);

  const currency = trips?.find((t) => t.id === tripId)?.currency ?? "USD";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!stay || !tripId) return;
    let cents: number | null = null;
    if (price.trim()) {
      cents = parseMoneyToCents(price);
      if (!cents || cents <= 0) { setErr("Enter the price as a number, like 249 or 249.99."); return; }
    }
    setBusy(true); setErr(null);
    try {
      await rpc("share_stay", {
        p_trip: tripId, p_name: stay.name, p_kind: stay.kind, p_address: stay.address ?? null,
        p_lat: stay.lat, p_lon: stay.lon, p_website: stay.website ?? null, p_booking_url: bookingUrl, p_osm_id: stay.id,
        p_price_cents: cents, p_price_basis: cents ? basis : null, p_price_source: cents ? source : null, p_note: note || null,
      });
      toast(`Shared ${stay.name} with your trip`);
      onClose();
    } catch (e2) {
      const msg = errorMessage(e2);
      setErr(/share_stay|schema cache|does not exist/i.test(msg)
        ? "Sharing isn't switched on yet. The site owner needs to run the latest database update (see SETUP.md)."
        : msg);
    } finally { setBusy(false); }
  }

  return (
    <Modal open={!!stay} onClose={onClose} title={stay ? `Share ${stay.name}` : "Share"}>
      {!user || (trips && trips.length === 0) ? (
        <div className="space-y-3 text-sm text-slate-600">
          <p>Places are shared with a trip, so everyone in the group can see them and vote.</p>
          <p>You're not in an active trip on this device yet.</p>
          <div className="flex gap-2">
            <Link to="/trips/new" className="btn-primary py-2 text-sm" onClick={onClose}>Create a trip</Link>
            <Link to="/join" className="btn-secondary py-2 text-sm" onClick={onClose}>Join a trip</Link>
          </div>
        </div>
      ) : !trips ? (
        <div className="flex justify-center py-6"><Spinner /></div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="label" htmlFor="share-trip">Trip</label>
            <select id="share-trip" className="input" value={tripId} onChange={(e) => setTripId(e.target.value)}>
              {trips.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.destination})</option>)}
            </select>
          </div>

          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-sm font-semibold text-ink">Price you found <span className="font-normal text-slate-500">(optional)</span></div>
            <p className="mt-0.5 text-xs text-slate-500">
              Check the price on <a href={bookingUrl} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">Booking.com</a> or
              the hotel's site, then type it here. Your group will see who found it, where, and when.
            </p>
            <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
              <input className="input" inputMode="decimal" placeholder={`Amount in ${currency}`} value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Price" />
              <select className="input" value={basis} onChange={(e) => setBasis(e.target.value as "night" | "total")} aria-label="Price is per">
                <option value="night">per night</option>
                <option value="total">whole stay</option>
              </select>
            </div>
            {price.trim() && (
              <select className="input mt-2" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Where you saw the price">
                {SOURCES.map((s) => <option key={s} value={s}>Seen on {s}</option>)}
              </select>
            )}
          </div>

          <div>
            <label className="label" htmlFor="share-note">Note <span className="font-normal text-slate-400">(optional)</span></label>
            <input id="share-note" className="input" maxLength={500} placeholder="Free breakfast, right on the beach…" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          {err && <p className="text-sm text-red-600">{err}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={busy || !tripId}>{busy && <Spinner />} Share with trip</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
