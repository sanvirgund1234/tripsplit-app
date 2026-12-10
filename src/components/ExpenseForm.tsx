import { useMemo, useState, type FormEvent } from "react";
import { CATEGORIES, formatMoney, parseMoneyToCents, splitEqual, splitPercent, validateExpense, type SplitType } from "@shared/money.ts";
import { errorMessage, reportError, rpc } from "@/lib/supabase";
import type { Expense, Member, Trip } from "@/lib/types";
import { ErrorBox, Modal, Spinner, todayISO, useToast } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  trip: Trip;
  members: Member[];
  me: Member | null;
  expense?: Expense | null;    // editing when provided
  onSaved?: () => void;
}

const centsToInput = (c: number) => (c / 100).toFixed(2);

export default function ExpenseForm(props: Props) {
  // Remount the inner form every time it opens so state resets and a new idempotency key is used.
  if (!props.open) return null;
  return <ExpenseFormInner key={props.expense?.id ?? "new"} {...props} />;
}

function ExpenseFormInner({ onClose, trip, members, me, expense, onSaved }: Props) {
  const toast = useToast();
  const [requestId] = useState(() => crypto.randomUUID());
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount, setAmount] = useState(expense ? centsToInput(expense.amount_cents) : "");
  const [date, setDate] = useState(expense?.expense_date ?? todayISO());
  const [category, setCategory] = useState(expense?.category ?? "food");
  const [notes, setNotes] = useState(expense?.notes ?? "");
  const [splitType, setSplitType] = useState<SplitType>(expense?.split_type ?? "equal");
  const [multiPay, setMultiPay] = useState((expense?.payers.length ?? 1) > 1);
  const [singlePayer, setSinglePayer] = useState(expense?.payers[0]?.member_id ?? me?.id ?? members[0]?.id ?? "");
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>(
    Object.fromEntries((expense?.payers ?? []).map((p) => [p.member_id, centsToInput(p.amount_cents)])));
  const [included, setIncluded] = useState<Set<string>>(new Set(expense ? expense.participants.map((p) => p.member_id) : members.map((m) => m.id)));
  const [exact, setExact] = useState<Record<string, string>>(
    Object.fromEntries((expense?.participants ?? []).map((p) => [p.member_id, centsToInput(p.share_cents)])));
  const [percent, setPercent] = useState<Record<string, string>>(
    Object.fromEntries((expense?.participants ?? []).map((p) => [p.member_id, p.percent != null ? String(p.percent) : ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalCents = parseMoneyToCents(amount) ?? 0;
  const includedMembers = members.filter((m) => included.has(m.id));

  const computed = useMemo(() => {
    const payers = multiPay
      ? members.filter((m) => payerAmounts[m.id]?.trim()).map((m) => ({ member_id: m.id, amount_cents: parseMoneyToCents(payerAmounts[m.id]) ?? -1 }))
      : singlePayer ? [{ member_id: singlePayer, amount_cents: totalCents }] : [];
    let participants: { member_id: string; share_cents: number; percent: number | null }[] = [];
    let splitError: string | null = null;
    try {
      if (splitType === "equal" && includedMembers.length) {
        const shares = splitEqual(totalCents, includedMembers.length);
        participants = includedMembers.map((m, i) => ({ member_id: m.id, share_cents: shares[i], percent: null }));
      } else if (splitType === "exact") {
        participants = includedMembers.map((m) => ({ member_id: m.id, share_cents: parseMoneyToCents(exact[m.id] ?? "") ?? -1, percent: null }));
      } else if (splitType === "percent" && includedMembers.length) {
        const pcts = includedMembers.map((m) => Number(percent[m.id] || 0));
        const sum = pcts.reduce((a, b) => a + b, 0);
        if (Math.abs(sum - 100) > 0.01) splitError = `Percentages add up to ${Math.round(sum * 100) / 100}%, they need to total 100%.`;
        else {
          const shares = splitPercent(totalCents, pcts);
          participants = includedMembers.map((m, i) => ({ member_id: m.id, share_cents: shares[i], percent: pcts[i] }));
        }
      }
    } catch (e) { splitError = errorMessage(e); }
    const problems = splitError ? [splitError] : validateExpense(totalCents, splitType, payers, participants);
    return { payers, participants, problems };
  }, [multiPay, members, payerAmounts, singlePayer, totalCents, splitType, includedMembers, exact, percent]);

  const toggle = (id: string) => setIncluded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!description.trim()) return setError("Add a description.");
    if (computed.problems.length) return setError(computed.problems[0]);
    setBusy(true);
    try {
      await rpc("save_expense", {
        p_trip: trip.id, p_expense_id: expense?.id ?? null, p_description: description, p_amount_cents: totalCents,
        p_category: category, p_expense_date: date, p_notes: notes, p_split_type: splitType,
        p_payers: computed.payers, p_participants: computed.participants, p_client_request_id: expense ? null : requestId,
      });
      toast(expense ? "Expense updated" : "Expense added");
      onSaved?.();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      reportError("save_expense", err);
    } finally { setBusy(false); }
  };

  const assigned = splitType === "exact" ? includedMembers.reduce((a, m) => a + (parseMoneyToCents(exact[m.id] ?? "") ?? 0), 0) : 0;
  const paidAssigned = multiPay ? members.reduce((a, m) => a + (parseMoneyToCents(payerAmounts[m.id] ?? "") ?? 0), 0) : 0;

  return (
    <Modal open onClose={onClose} title={expense ? "Edit expense" : "Add expense"} wide>
      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="desc">Description</label>
            <input id="desc" className="input" required maxLength={200} placeholder="Dinner at Joe's" value={description} onChange={(e) => setDescription(e.target.value)} autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="amt">Total ({trip.currency})</label>
            <input id="amt" className="input text-lg font-bold" required inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="date">Date</label>
            <input id="date" type="date" className="input" required value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="cat">Category</label>
            <select id="cat" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">Who paid?</span>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              <input type="checkbox" className="accent-brand" checked={multiPay} onChange={(e) => setMultiPay(e.target.checked)} /> Multiple people paid
            </label>
          </div>
          {!multiPay ? (
            <select className="input mt-3" value={singlePayer} onChange={(e) => setSinglePayer(e.target.value)}>
              {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}{m.id === me?.id ? " (you)" : ""}</option>)}
            </select>
          ) : (
            <div className="mt-3 space-y-2">
              {members.map((m) => (
                <div key={m.id} className="flex items-center gap-3">
                  <span className="flex-1 text-sm">{m.display_name}{m.id === me?.id ? " (you)" : ""}</span>
                  <input className="input w-32 text-right" inputMode="decimal" placeholder="0.00" value={payerAmounts[m.id] ?? ""}
                    onChange={(e) => setPayerAmounts((p) => ({ ...p, [m.id]: e.target.value }))} />
                </div>
              ))}
              <p className={`text-right text-xs font-semibold ${paidAssigned === totalCents ? "text-emerald-600" : "text-amber-600"}`}>
                {formatMoney(paidAssigned, trip.currency)} of {formatMoney(totalCents, trip.currency)} paid
              </p>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-slate-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold">Split between</span>
            <div className="flex rounded-xl bg-white p-1 shadow-sm">
              {(["equal", "exact", "percent"] as SplitType[]).map((t) => (
                <button type="button" key={t} onClick={() => setSplitType(t)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold capitalize ${splitType === t ? "bg-brand text-white" : "text-slate-600"}`}>
                  {t === "exact" ? "Custom" : t === "percent" ? "Percent" : "Equal"}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3 space-y-2">
            {members.map((m) => {
              const share = computed.participants.find((p) => p.member_id === m.id)?.share_cents;
              return (
                <div key={m.id} className="flex items-center gap-3">
                  <label className="flex flex-1 items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4 accent-brand" checked={included.has(m.id)} onChange={() => toggle(m.id)} />
                    {m.display_name}{m.id === me?.id ? " (you)" : ""}
                  </label>
                  {included.has(m.id) && splitType === "exact" && (
                    <input className="input w-32 text-right" inputMode="decimal" placeholder="0.00" value={exact[m.id] ?? ""} onChange={(e) => setExact((x) => ({ ...x, [m.id]: e.target.value }))} />
                  )}
                  {included.has(m.id) && splitType === "percent" && (
                    <div className="flex items-center gap-1">
                      <input className="input w-20 text-right" inputMode="decimal" placeholder="0" value={percent[m.id] ?? ""} onChange={(e) => setPercent((x) => ({ ...x, [m.id]: e.target.value }))} />
                      <span className="text-sm text-slate-500">%</span>
                    </div>
                  )}
                  {included.has(m.id) && share != null && share >= 0 && splitType !== "exact" && (
                    <span className="w-24 text-right text-sm font-semibold text-slate-700">{formatMoney(share, trip.currency)}</span>
                  )}
                </div>
              );
            })}
            {splitType === "exact" && (
              <p className={`text-right text-xs font-semibold ${assigned === totalCents ? "text-emerald-600" : "text-amber-600"}`}>
                {formatMoney(assigned, trip.currency)} of {formatMoney(totalCents, trip.currency)} assigned
              </p>
            )}
          </div>
        </div>

        <div>
          <label className="label" htmlFor="notes">Notes <span className="font-normal text-slate-400">(optional)</span></label>
          <textarea id="notes" className="input" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        {error && <ErrorBox message={error} />}
        {!error && totalCents > 0 && computed.problems.length > 0 && <p className="text-sm text-amber-700">{computed.problems[0]}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy && <Spinner />} {expense ? "Save changes" : "Add expense"}</button>
        </div>
      </form>
    </Modal>
  );
}
