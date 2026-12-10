import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeBalances, simplifyDebts } from "@shared/money.ts";
import { errorMessage, supabase } from "./supabase";
import { useAuth } from "./auth";
import type { Activity, Expense, JoinRequest, Member, Payment, PaymentRequest, StayIdea, StayVote, Trip } from "./types";

export interface TripData {
  trip: Trip | null;
  members: Member[];          // active members
  allMembers: Member[];       // including removed (for history)
  expenses: Expense[];        // not deleted
  deletedExpenses: Expense[];
  payments: Payment[];
  requests: PaymentRequest[];
  joinRequests: JoinRequest[];
  activity: Activity[];
  stays: StayIdea[];
  stayVotes: StayVote[];
  me: Member | null;
  isOrganizer: boolean;
  balances: Map<string, number>;
  debts: { from: string; to: string; amount_cents: number }[];
  memberName: (id: string | null | undefined) => string;
  loading: boolean;
  error: string | null;
  live: boolean;
  reload: () => Promise<void>;
}

const EXPENSE_SELECT = "*, expense_payers(member_id, amount_cents), expense_participants(member_id, share_cents, percent)";

type RawExpense = Omit<Expense, "payers" | "participants"> & {
  expense_payers: Expense["payers"]; expense_participants: Expense["participants"];
};

/** Loads everything for one trip and keeps it in sync in real time. */
export function useTrip(tripId: string | undefined): TripData {
  const { user } = useAuth();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [allMembers, setAllMembers] = useState<Member[]>([]);
  const [rawExpenses, setRawExpenses] = useState<Expense[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [requests, setRequests] = useState<PaymentRequest[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [stays, setStays] = useState<StayIdea[]>([]);
  const [stayVotes, setStayVotes] = useState<StayVote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const reload = useCallback(async () => {
    if (!tripId || !user) return;
    const [t, m, e, p, r, j, a, si, sv] = await Promise.all([
      supabase.from("trips").select("*").eq("id", tripId).maybeSingle(),
      supabase.from("trip_members").select("*").eq("trip_id", tripId).order("created_at"),
      supabase.from("expenses").select(EXPENSE_SELECT).eq("trip_id", tripId).order("expense_date", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("payments").select("*").eq("trip_id", tripId).order("created_at", { ascending: false }),
      supabase.from("payment_requests").select("*").eq("trip_id", tripId).order("created_at", { ascending: false }),
      supabase.from("join_requests").select("*").eq("trip_id", tripId).eq("status", "pending").order("created_at"),
      supabase.from("activity_logs").select("id, trip_id, actor_user_id, action, details, created_at").eq("trip_id", tripId).order("created_at", { ascending: false }).limit(60),
      supabase.from("stay_ideas").select("*").eq("trip_id", tripId).neq("status", "removed").order("created_at"),
      supabase.from("stay_votes").select("stay_id, trip_id, member_id").eq("trip_id", tripId),
    ]);
    const firstError = [t, m, e, p, r, j, a].find((x) => x.error)?.error;
    if (firstError) setError(errorMessage(firstError));
    else if (!t.data) setError("You don't have access to this trip, or it doesn't exist.");
    else setError(null);
    setTrip((t.data as Trip) ?? null);
    setAllMembers((m.data as Member[]) ?? []);
    setRawExpenses(((e.data as RawExpense[]) ?? []).map(({ expense_payers, expense_participants, ...rest }) => ({
      ...rest, payers: expense_payers ?? [], participants: expense_participants ?? [],
    })));
    setPayments((p.data as Payment[]) ?? []);
    setRequests((r.data as PaymentRequest[]) ?? []);
    setJoinRequests((j.data as JoinRequest[]) ?? []);
    setActivity((a.data as Activity[]) ?? []);
    // Stay ideas are optional: if the stay tables are not set up yet, the rest of the trip still works.
    setStays(si.error ? [] : ((si.data as StayIdea[]) ?? []));
    setStayVotes(sv.error ? [] : ((sv.data as StayVote[]) ?? []));
    setLoading(false);
  }, [tripId, user]);

  useEffect(() => { setLoading(true); void reload(); }, [reload]);

  // Realtime: any change to this trip's rows triggers a (debounced) reload. RLS filters what we receive.
  useEffect(() => {
    if (!tripId || !user) return;
    const schedule = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void reload(), 250); };
    const channel = supabase.channel(`trip-${tripId}`);
    for (const table of ["expenses", "expense_payers", "expense_participants", "payments", "payment_requests", "trip_members", "join_requests", "stay_ideas", "stay_votes"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `trip_id=eq.${tripId}` }, schedule);
    }
    channel.on("postgres_changes", { event: "*", schema: "public", table: "trips", filter: `id=eq.${tripId}` }, schedule);
    channel.subscribe((status) => setLive(status === "SUBSCRIBED"));
    const onFocus = () => schedule();
    window.addEventListener("focus", onFocus);
    return () => { window.removeEventListener("focus", onFocus); window.clearTimeout(timer.current); void supabase.removeChannel(channel); };
  }, [tripId, user, reload]);

  return useMemo(() => {
    const members = allMembers.filter((m) => m.status === "active");
    const expenses = rawExpenses.filter((e) => !e.deleted_at);
    const deletedExpenses = rawExpenses.filter((e) => e.deleted_at);
    const me = members.find((m) => m.user_id && m.user_id === user?.id) ?? null;
    const balances = computeBalances(allMembers.map((m) => m.id), expenses, payments);
    const debts = simplifyDebts(balances);
    const names = new Map(allMembers.map((m) => [m.id, m.display_name]));
    return {
      trip, members, allMembers, expenses, deletedExpenses, payments, requests, joinRequests, activity, stays, stayVotes, me,
      isOrganizer: me?.role === "organizer", balances, debts,
      memberName: (id) => (id ? names.get(id) ?? "Former member" : "—"),
      loading, error, live, reload,
    };
  }, [trip, allMembers, rawExpenses, payments, requests, joinRequests, activity, stays, stayVotes, user?.id, loading, error, live, reload]);
}
