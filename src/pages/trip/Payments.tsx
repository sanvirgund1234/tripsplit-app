import { useState } from "react";
import { BellRing, CheckCircle2, CircleDollarSign, HandCoins, Inbox, Send, XCircle } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import PaymentDialog, { type PaymentDialogState } from "@/components/PaymentDialogs";
import { errorMessage, rpc } from "@/lib/supabase";
import type { Payment } from "@/lib/types";
import { Avatar, EmptyState, formatDate, Notice, PageHeader, Spinner, timeAgo, useToast } from "@/components/ui";
import { useTripContext } from "./TripLayout";

const STATUS: Record<Payment["status"], { label: string; cls: string }> = {
  pending: { label: "Pending", cls: "bg-slate-100 text-slate-600" },
  awaiting_confirmation: { label: "Waiting for confirmation", cls: "bg-amber-50 text-amber-700" },
  succeeded: { label: "Verified", cls: "bg-mint-50 text-emerald-700" },
  failed: { label: "Not received", cls: "bg-rose-50 text-rose-700" },
  canceled: { label: "Canceled", cls: "bg-slate-100 text-slate-500" },
};

export default function Payments() {
  const t = useTripContext();
  const { trip, me, members, debts, payments, requests, memberName, isOrganizer, expenses } = t;
  const toast = useToast();
  const [dialog, setDialog] = useState<PaymentDialogState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!trip) return null;
  const active = trip.status === "active" && !!me;

  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try { await fn(); toast(msg); await t.reload(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };

  const myDebts = debts.filter((d) => d.from === me?.id);
  const owedToMe = debts.filter((d) => d.to === me?.id);
  const otherDebts = debts.filter((d) => d.from !== me?.id && d.to !== me?.id);
  const needsMyConfirmation = payments.filter((p) => p.status === "awaiting_confirmation" &&
    (p.to_member_id === me?.id || (isOrganizer && !members.find((m) => m.id === p.to_member_id)?.user_id)));
  const myPendingOutgoing = payments.filter((p) => p.status === "awaiting_confirmation" && p.from_member_id === me?.id);
  const incomingRequests = requests.filter((r) => r.status === "open" && r.payer_member_id === me?.id);
  const outgoingRequests = requests.filter((r) => r.status === "open" && r.requester_member_id === me?.id);
  const expenseName = (id: string | null) => (id ? expenses.find((e) => e.id === id)?.description : undefined);

  return (
    <div className="space-y-6">
      <PageHeader title="Payments" subtitle="Settle up and keep a verified record of who paid whom."
        actions={active && <>
          <button className="btn-secondary" onClick={() => setDialog({ mode: "received" })}><CircleDollarSign size={16} /> I received money</button>
          <button className="btn-primary" onClick={() => setDialog({ mode: "paid" })}><HandCoins size={16} /> I paid someone</button>
        </>} />

      <Notice>
        TripSplit doesn't move money yet. Pay each other the way you normally do (cash, bank transfer, PayPal, Venmo…), then record it here.
        A payment only reduces a debt after <b>the person who received it confirms</b>. Clicking "I paid" alone never marks a debt as paid.
      </Notice>

      {needsMyConfirmation.length > 0 && (
        <section className="card border-amber-200 p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-lg font-bold"><Inbox size={18} /> Confirm payments you received</h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {needsMyConfirmation.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                <Avatar name={memberName(p.from_member_id)} size={32} />
                <div className="flex-1 text-sm">
                  <b>{memberName(p.from_member_id)}</b> says they paid {p.to_member_id === me?.id ? "you" : <b>{memberName(p.to_member_id)}</b>} <b>{formatMoney(p.amount_cents, p.currency)}</b>
                  <div className="text-xs text-slate-500">{timeAgo(p.created_at)}{p.note && ` · “${p.note}”`}{expenseName(p.expense_id) && ` · for ${expenseName(p.expense_id)}`}</div>
                </div>
                <button className="btn-green py-2" disabled={!!busy} onClick={() => void run(p.id, () => rpc("confirm_offline_payment", { p_payment: p.id, p_received: true }), "Payment confirmed")}>
                  {busy === p.id ? <Spinner /> : <CheckCircle2 size={16} />} Received
                </button>
                <button className="btn-secondary py-2" disabled={!!busy} onClick={() => void run(p.id + "n", () => rpc("confirm_offline_payment", { p_payment: p.id, p_received: false }), "Marked as not received")}>
                  <XCircle size={16} /> Not received
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold">You owe</h2>
          {myDebts.length === 0 ? <p className="mt-3 text-sm text-slate-500">You don't owe anyone. 🙌</p> : (
            <ul className="mt-3 space-y-3">
              {myDebts.map((d) => (
                <li key={d.to} className="rounded-2xl bg-rose-50/60 p-4">
                  <div className="flex items-center gap-3">
                    <Avatar name={memberName(d.to)} size={34} />
                    <div className="flex-1"><div className="text-sm font-semibold">{memberName(d.to)}</div></div>
                    <div className="font-display text-lg font-extrabold text-rose-600">{formatMoney(d.amount_cents, trip.currency)}</div>
                  </div>
                  {active && <button className="btn-primary mt-3 w-full py-2" onClick={() => setDialog({ mode: "paid", otherMemberId: d.to, amountCents: d.amount_cents })}><HandCoins size={16} /> Pay now</button>}
                </li>
              ))}
            </ul>
          )}
          {incomingRequests.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-bold text-slate-600">Requests sent to you</h3>
              <ul className="mt-2 space-y-2">
                {incomingRequests.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 text-sm">
                    <div className="flex-1"><b>{memberName(r.requester_member_id)}</b> requested <b>{formatMoney(r.amount_cents, trip.currency)}</b>
                      <div className="text-xs text-slate-500">{timeAgo(r.created_at)}{r.message && ` · “${r.message}”`}{r.reminder_count > 0 && ` · ${r.reminder_count} reminder${r.reminder_count > 1 ? "s" : ""}`}</div>
                    </div>
                    {active && <button className="btn-primary py-1.5 text-xs" onClick={() => setDialog({ mode: "paid", otherMemberId: r.requester_member_id, amountCents: r.amount_cents, expenseId: r.expense_id })}>Pay now</button>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold">Owed to you</h2>
          {owedToMe.length === 0 ? <p className="mt-3 text-sm text-slate-500">Nobody owes you anything right now.</p> : (
            <ul className="mt-3 space-y-3">
              {owedToMe.map((d) => {
                const req = outgoingRequests.find((r) => r.payer_member_id === d.from);
                return (
                  <li key={d.from} className="rounded-2xl bg-mint-50/60 p-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={memberName(d.from)} size={34} />
                      <div className="flex-1 text-sm font-semibold">{memberName(d.from)}</div>
                      <div className="font-display text-lg font-extrabold text-emerald-600">{formatMoney(d.amount_cents, trip.currency)}</div>
                    </div>
                    {active && (
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        {req
                          ? <button className="btn-secondary py-2" disabled={!!busy} onClick={() => void run(req.id, () => rpc("send_payment_reminder", { p_request: req.id }), "Reminder sent")}><BellRing size={15} /> Send reminder</button>
                          : <button className="btn-secondary py-2" onClick={() => setDialog({ mode: "request", otherMemberId: d.from, amountCents: d.amount_cents })}><Send size={15} /> Request</button>}
                        <button className="btn-green py-2" onClick={() => setDialog({ mode: "received", otherMemberId: d.from, amountCents: d.amount_cents })}><CheckCircle2 size={15} /> Got paid</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {outgoingRequests.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-bold text-slate-600">Your open requests</h3>
              <ul className="mt-2 space-y-2">
                {outgoingRequests.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-100 p-3 text-sm">
                    <div className="flex-1">{formatMoney(r.amount_cents, trip.currency)} from <b>{memberName(r.payer_member_id)}</b>
                      <div className="text-xs text-slate-500">sent {timeAgo(r.created_at)}{r.last_reminded_at && ` · reminded ${timeAgo(r.last_reminded_at)}`}</div>
                    </div>
                    {active && <>
                      <button className="btn-ghost py-1.5 text-xs" disabled={!!busy} onClick={() => void run(r.id, () => rpc("send_payment_reminder", { p_request: r.id }), "Reminder sent")}><BellRing size={14} /> Remind</button>
                      <button className="btn-ghost py-1.5 text-xs text-slate-500" disabled={!!busy} onClick={() => void run(r.id + "c", () => rpc("cancel_payment_request", { p_request: r.id }), "Request canceled")}>Cancel</button>
                    </>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>

      {myPendingOutgoing.length > 0 && (
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold">Your payments waiting for confirmation</h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {myPendingOutgoing.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-3 text-sm">
                <div className="flex-1">{formatMoney(p.amount_cents, p.currency)} to <b>{memberName(p.to_member_id)}</b><div className="text-xs text-slate-500">{timeAgo(p.created_at)}</div></div>
                <button className="btn-ghost py-1.5 text-xs" disabled={!!busy} onClick={() => void run(p.id, () => rpc("cancel_payment", { p_payment: p.id }), "Payment canceled")}>Cancel</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {otherDebts.length > 0 && (
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold">Between other members</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {otherDebts.map((d) => <li key={d.from + d.to}><b>{memberName(d.from)}</b> owes <b>{memberName(d.to)}</b> {formatMoney(d.amount_cents, trip.currency)}</li>)}
          </ul>
        </section>
      )}

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">Payment history</h2>
        {payments.length === 0 ? <div className="mt-4"><EmptyState icon={<HandCoins />} title="No payments yet" body="Recorded and confirmed payments will show up here." /></div> : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">From</th><th className="py-2 pr-3">To</th><th className="py-2 pr-3">For</th><th className="py-2 pr-3 text-right">Amount</th><th className="py-2">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{formatDate(p.created_at)}</td>
                    <td className="py-2.5 pr-3">{memberName(p.from_member_id)}</td>
                    <td className="py-2.5 pr-3">{memberName(p.to_member_id)}</td>
                    <td className="py-2.5 pr-3 text-slate-500">{expenseName(p.expense_id) ?? p.note ?? "—"}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold">{formatMoney(p.amount_cents, p.currency)}</td>
                    <td className="py-2.5"><span className={`chip whitespace-nowrap ${STATUS[p.status].cls}`}>{STATUS[p.status].label}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <PaymentDialog state={dialog} onClose={() => setDialog(null)} trip={trip} members={members} me={me} onDone={() => void t.reload()} />
    </div>
  );
}
