import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Clock, Luggage, MapPin, Plus, Ticket, Users } from "lucide-react";
import { computeBalances, formatMoney } from "@shared/money.ts";
import { useAuth } from "@/lib/auth";
import { errorMessage, supabase } from "@/lib/supabase";
import type { Trip } from "@/lib/types";
import { EmptyState, ErrorBox, formatDate, Notice, PageHeader, PageLoader } from "@/components/ui";
import { TravelPhoto } from "./Home";

interface TripCard { trip: Trip; myMemberId: string; memberCount: number; total: number; myBalance: number }

const FALLBACK_COVERS = ["from-brand to-mint", "from-violet-500 to-brand", "from-amber-400 to-rose-500", "from-cyan-500 to-emerald-500"];

export function TripCover({ trip, className = "" }: { trip: Pick<Trip, "id" | "cover_photo_url" | "name">; className?: string }) {
  const g = FALLBACK_COVERS[trip.id.charCodeAt(0) % FALLBACK_COVERS.length];
  if (trip.cover_photo_url) return <TravelPhoto src={trip.cover_photo_url} alt={trip.name} className={className} gradient={g} />;
  return <div className={`bg-gradient-to-br ${g} ${className}`} />;
}

export default function MyTrips() {
  const { user, loading: authLoading } = useAuth();
  const [cards, setCards] = useState<TripCard[] | null>(null);
  const [pending, setPending] = useState<{ id: string; trip_id: string; created_at: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const { data: mine, error: e1 } = await supabase.from("trip_members").select("id, trip_id, trips(*)").eq("user_id", user.id).eq("status", "active");
        if (e1) throw e1;
        const { data: reqs } = await supabase.from("join_requests").select("id, trip_id, created_at").eq("user_id", user.id).eq("status", "pending");
        setPending(reqs ?? []);
        const rows = (mine ?? []) as unknown as { id: string; trip_id: string; trips: Trip }[];
        const tripIds = rows.map((r) => r.trip_id);
        if (tripIds.length === 0) { setCards([]); return; }
        const [members, expenses, payments] = await Promise.all([
          supabase.from("trip_members").select("id, trip_id, status").in("trip_id", tripIds),
          supabase.from("expenses").select("id, trip_id, amount_cents, deleted_at, expense_payers(member_id, amount_cents), expense_participants(member_id, share_cents)").in("trip_id", tripIds).is("deleted_at", null),
          supabase.from("payments").select("trip_id, from_member_id, to_member_id, amount_cents, status").in("trip_id", tripIds).eq("status", "succeeded"),
        ]);
        const result = rows.map((r) => {
          const tMembers = (members.data ?? []).filter((m) => m.trip_id === r.trip_id);
          const tExpenses = (expenses.data ?? []).filter((x) => x.trip_id === r.trip_id).map((x) => ({
            id: x.id, amount_cents: x.amount_cents, payers: x.expense_payers ?? [], participants: x.expense_participants ?? [],
          }));
          const bal = computeBalances(tMembers.map((m) => m.id), tExpenses, (payments.data ?? []).filter((p) => p.trip_id === r.trip_id));
          return {
            trip: r.trips, myMemberId: r.id, memberCount: tMembers.filter((m) => m.status === "active").length,
            total: tExpenses.reduce((a, x) => a + x.amount_cents, 0), myBalance: bal.get(r.id) ?? 0,
          };
        }).sort((a, b) => b.trip.start_date.localeCompare(a.trip.start_date));
        setCards(result);
      } catch (e) { setError(errorMessage(e)); }
    })();
  }, [user]);

  if (authLoading) return <PageLoader />;
  if (!user) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <PageHeader title="My trips" />
        <EmptyState icon={<Luggage />} title="No trips on this device yet" body="Create a trip or join one with a code. Already have an account? Sign in to see your trips."
          action={<div className="flex flex-wrap justify-center gap-2"><Link to="/trips/new" className="btn-primary">Create trip</Link><Link to="/join" className="btn-secondary">Join trip</Link><Link to="/login" className="btn-ghost">Sign in</Link></div>} />
      </div>
    );
  }

  const visible = (cards ?? []).filter((c) => showArchived || c.trip.status !== "archived");
  const archivedCount = (cards ?? []).filter((c) => c.trip.status === "archived").length;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <PageHeader title="My trips" subtitle="Every trip you're part of, with your current balance."
        actions={<><Link to="/join" className="btn-secondary"><Ticket size={16} /> Join</Link><Link to="/trips/new" className="btn-primary"><Plus size={16} /> New trip</Link></>} />
      {error && <ErrorBox message={error} />}
      {pending.length > 0 && <div className="mb-6"><Notice><Clock size={14} className="mr-1 inline" /> You have {pending.length} join request{pending.length > 1 ? "s" : ""} waiting for an organizer's approval.</Notice></div>}
      {!cards && !error && <PageLoader />}
      {user.is_anonymous && cards && cards.length > 0 && (
        <div className="mb-6"><Notice>These trips are saved to this browser. <Link to="/settings" className="font-semibold underline">Create a free account</Link> to keep them on all your devices.</Notice></div>
      )}
      {cards && cards.length === 0 && (
        <EmptyState icon={<Luggage />} title="No trips yet" body="Create your first trip or join your friends with their invite code."
          action={<div className="flex gap-2"><Link to="/trips/new" className="btn-primary">Create trip</Link><Link to="/join" className="btn-secondary">Join trip</Link></div>} />
      )}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map(({ trip, memberCount, total, myBalance }) => (
          <Link key={trip.id} to={`/trips/${trip.id}`} className="card group overflow-hidden transition hover:-translate-y-0.5 hover:shadow-lift">
            <div className="relative h-36">
              <TripCover trip={trip} className="h-full w-full" />
              {trip.status !== "active" && (
                <span className="chip absolute left-3 top-3 bg-white/90 text-slate-700">{trip.status === "pending_approval" ? "Awaiting approval" : trip.status}</span>
              )}
            </div>
            <div className="p-5">
              <h3 className="text-lg font-bold group-hover:text-brand">{trip.name}</h3>
              <div className="mt-1 space-y-1 text-sm text-slate-500">
                <div className="flex items-center gap-1.5"><MapPin size={14} /> {trip.destination}</div>
                <div className="flex items-center gap-1.5"><CalendarDays size={14} /> {formatDate(trip.start_date, { month: "short", day: "numeric" })} – {formatDate(trip.end_date)}</div>
                <div className="flex items-center gap-1.5"><Users size={14} /> {memberCount} people · {formatMoney(total, trip.currency)} spent</div>
              </div>
              <div className={`mt-4 rounded-xl px-3 py-2 text-sm font-semibold ${myBalance > 0 ? "bg-mint-50 text-emerald-700" : myBalance < 0 ? "bg-rose-50 text-rose-700" : "bg-slate-50 text-slate-600"}`}>
                {myBalance > 0 ? `You are owed ${formatMoney(myBalance, trip.currency)}` : myBalance < 0 ? `You owe ${formatMoney(-myBalance, trip.currency)}` : "You're all settled up"}
              </div>
            </div>
          </Link>
        ))}
      </div>
      {archivedCount > 0 && (
        <button className="btn-ghost mt-6" onClick={() => setShowArchived((s) => !s)}>{showArchived ? "Hide" : "Show"} {archivedCount} archived trip{archivedCount > 1 ? "s" : ""}</button>
      )}
    </div>
  );
}
