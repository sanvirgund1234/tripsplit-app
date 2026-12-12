import { useState, type FormEvent } from "react";
import { PiggyBank, Pencil } from "lucide-react";
import { CATEGORIES, formatMoney, parseMoneyToCents } from "@shared/money.ts";
import { Modal, Spinner, todayISO, useToast } from "@/components/ui";
import { errorMessage, rpc } from "@/lib/supabase";
import { useTripContext } from "./TripLayout";

const DAY = 86400000;
const dayNum = (iso: string) => Math.floor(new Date(iso + "T00:00:00Z").getTime() / DAY);

/** Where the trip stands against its budget: remaining, daily allowance, pace and category limits. */
export function BudgetTracker() {
  const { trip, expenses, members, me, isOrganizer, categoryBudgets } = useTripContext();
  const [editing, setEditing] = useState(false);
  if (!trip) return null;
  const money = (c: number) => formatMoney(c, trip.currency);
  const total = expenses.reduce((a, e) => a + e.amount_cents, 0);
  const budget = trip.budget_cents;
  const mine = me ? expenses.reduce((a, e) => a + (e.participants.find((p) => p.member_id === me.id)?.share_cents ?? 0), 0) : 0;

  const tripDays = Math.max(1, dayNum(trip.end_date) - dayNum(trip.start_date) + 1);
  const today = dayNum(todayISO());
  const elapsed = Math.min(tripDays, Math.max(0, today - dayNum(trip.start_date) + 1));
  const phase = today < dayNum(trip.start_date) ? "before" : today > dayNum(trip.end_date) ? "after" : "during";
  const daysLeft = tripDays - elapsed + (phase === "during" ? 1 : 0); // today still counts while the trip is on

  const catSpent = new Map<string, number>();
  for (const e of expenses) catSpent.set(e.category, (catSpent.get(e.category) ?? 0) + e.amount_cents);
  const catRows = CATEGORIES.map((c) => ({ ...c, spent: catSpent.get(c.id) ?? 0, limit: categoryBudgets.find((b) => b.category === c.id)?.amount_cents ?? null }))
    .filter((c) => c.limit != null);

  if (!budget && !catRows.length) {
    return (
      <div className="card flex flex-wrap items-center gap-4 p-5 sm:p-6">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand"><PiggyBank size={22} /></div>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold">Budget tracker</h2>
          <p className="text-sm text-slate-500">{isOrganizer ? "Set a trip budget to see what's left, a daily allowance and whether you're on pace." : "No budget yet. An organizer can set one."}</p>
        </div>
        {isOrganizer && trip.status === "active" && <button className="btn-primary py-2" onClick={() => setEditing(true)}>Set a budget</button>}
        <BudgetEditor open={editing} onClose={() => setEditing(false)} />
      </div>
    );
  }

  const left = budget ? budget - total : 0;
  const pct = budget ? Math.round((total / budget) * 100) : 0;
  const perDay = budget ? (phase === "before" ? Math.round(budget / tripDays) : daysLeft > 0 ? Math.round(Math.max(0, left) / daysLeft) : 0) : 0;
  const projected = phase === "during" && elapsed > 0 ? Math.round((total / elapsed) * tripDays) : null;
  const tone = (spent: number, limit: number) => (spent > limit ? "bg-rose-500" : spent > limit * 0.85 ? "bg-amber-400" : "bg-mint");

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold"><PiggyBank size={18} className="text-brand" /> Budget tracker</h2>
          {budget && <p className="mt-0.5 text-sm text-slate-500">{money(total)} spent of {money(budget)} ({pct}%)</p>}
        </div>
        {isOrganizer && trip.status === "active" && <button className="btn-secondary py-1.5 text-xs" onClick={() => setEditing(true)}><Pencil size={13} /> Edit</button>}
      </div>

      {budget && (
        <>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-slate-100">
            <div className={`h-full rounded-full transition-all ${tone(total, budget)}`} style={{ width: `${Math.min(100, pct)}%` }} />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Fig label={left >= 0 ? "Left to spend" : "Over budget"} value={money(Math.abs(left))} tone={left < 0 ? "text-rose-600" : "text-emerald-600"} />
            <Fig label={phase === "before" ? "Daily allowance" : phase === "during" ? `Per day, ${daysLeft} day${daysLeft === 1 ? "" : "s"} left` : "Trip finished"}
              value={phase === "after" ? `${tripDays} days` : money(perDay)} />
            <Fig label="Budget per person" value={money(Math.round(budget / Math.max(1, members.length)))} hint={`${members.length} people`} />
            <Fig label="Your share so far" value={money(mine)} />
          </div>
          {projected != null && (
            <p className={`mt-3 rounded-xl px-3 py-2 text-sm ${projected > budget ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
              At this pace the trip will cost about <b>{money(projected)}</b>, {projected > budget ? `${money(projected - budget)} over budget.` : `${money(budget - projected)} under budget.`}
            </p>
          )}
        </>
      )}

      {catRows.length > 0 && (
        <div className="mt-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-700">Category limits</h3>
          {catRows.map((c) => (
            <div key={c.id}>
              <div className="flex justify-between text-xs font-semibold"><span>{c.label}</span><span className={c.spent > c.limit! ? "text-rose-600" : "text-slate-600"}>{money(c.spent)} / {money(c.limit!)}</span></div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${tone(c.spent, c.limit!)}`} style={{ width: `${Math.min(100, (c.spent / c.limit!) * 100)}%` }} /></div>
            </div>
          ))}
        </div>
      )}
      <BudgetEditor open={editing} onClose={() => setEditing(false)} />
    </div>
  );
}

function Fig({ label, value, hint, tone = "" }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-3 py-2.5">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`font-display text-lg font-extrabold ${tone}`}>{value}</div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

function BudgetEditor({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <EditorInner onClose={onClose} />;
}

function EditorInner({ onClose }: { onClose: () => void }) {
  const { trip, categoryBudgets, reload } = useTripContext();
  const toast = useToast();
  const toText = (c: number | null | undefined) => (c ? (c / 100).toFixed(2) : "");
  const [total, setTotal] = useState(toText(trip?.budget_cents));
  const [cats, setCats] = useState<Record<string, string>>(() =>
    Object.fromEntries(CATEGORIES.map((c) => [c.id, toText(categoryBudgets.find((b) => b.category === c.id)?.amount_cents)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!trip) return null;

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const totalCents = total.trim() ? parseMoneyToCents(total) : null;
    if (total.trim() && (!totalCents || totalCents <= 0)) return setError("Enter a valid trip budget, or leave it empty.");
    const changes: [string, number | null][] = [];
    for (const c of CATEGORIES) {
      const v = cats[c.id].trim();
      const cents = v ? parseMoneyToCents(v) : null;
      if (v && (!cents || cents <= 0)) return setError(`Enter a valid amount for ${c.label}.`);
      const before = categoryBudgets.find((b) => b.category === c.id)?.amount_cents ?? null;
      if ((cents ?? null) !== before) changes.push([c.id, cents ?? null]);
    }
    setBusy(true);
    try {
      if ((totalCents ?? null) !== (trip!.budget_cents ?? null)) await rpc("set_trip_budget", { p_trip: trip!.id, p_budget_cents: totalCents });
      for (const [cat, cents] of changes) await rpc("set_category_budget", { p_trip: trip!.id, p_category: cat, p_amount_cents: cents });
      toast("Budget saved");
      await reload();
      onClose();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }

  return (
    <Modal open onClose={onClose} title="Trip budget">
      <form onSubmit={save} className="space-y-4">
        <label className="block">
          <span className="label">Whole trip ({trip.currency})</span>
          <input className="input text-lg font-bold" inputMode="decimal" placeholder="e.g. 3,000" value={total} onChange={(e) => setTotal(e.target.value)} />
        </label>
        <div>
          <div className="label">Category limits <span className="font-normal text-slate-400">(optional)</span></div>
          <div className="grid grid-cols-2 gap-2">
            {CATEGORIES.map((c) => (
              <label key={c.id} className="block">
                <span className="text-xs text-slate-600">{c.label}</span>
                <input className="input py-1.5" inputMode="decimal" placeholder="No limit" value={cats[c.id]} onChange={(e) => setCats({ ...cats, [c.id]: e.target.value })} />
              </label>
            ))}
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy && <Spinner />} Save budget</button>
        </div>
      </form>
    </Modal>
  );
}
