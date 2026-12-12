import { useState, type FormEvent } from "react";
import { formatMoney, parseMoneyToCents } from "@shared/money.ts";
import { errorMessage, rpc } from "@/lib/supabase";
import { payLinks } from "@/lib/payLinks";
import { ExternalLink } from "lucide-react";
import type { Member, Trip } from "@/lib/types";
import { ErrorBox, Modal, Spinner, useToast } from "./ui";

export type PaymentMode = "paid" | "received" | "request";

export interface PaymentDialogState {
  mode: PaymentMode;
  otherMemberId?: string;
  amountCents?: number;
  expenseId?: string | null;
  expenseLabel?: string;
}

const COPY: Record<PaymentMode, { title: string; who: string; button: string; help: string }> = {
  paid: {
    title: "Pay now", who: "Who did you pay?", button: "Record payment",
    help: "Send the money with the app you normally use (cash, bank transfer, PayPal, Venmo…), then record it here. It only counts once the person you paid confirms they received it.",
  },
  received: {
    title: "Record money you received", who: "Who paid you?", button: "Confirm I received it",
    help: "Use this when someone paid you outside the app. Because you're the one confirming receipt, it counts toward balances immediately.",
  },
  request: {
    title: "Request payment", who: "Who should pay you?", button: "Send request",
    help: "They'll get a notification. You can send a reminder every 12 hours.",
  },
};

export default function PaymentDialog({ state, onClose, trip, members, me, onDone }: {
  state: PaymentDialogState | null; onClose: () => void; trip: Trip; members: Member[]; me: Member | null; onDone?: () => void;
}) {
  if (!state) return null;
  return <Inner key={JSON.stringify(state)} state={state} onClose={onClose} trip={trip} members={members} me={me} onDone={onDone} />;
}

function Inner({ state, onClose, trip, members, me, onDone }: {
  state: PaymentDialogState; onClose: () => void; trip: Trip; members: Member[]; me: Member | null; onDone?: () => void;
}) {
  const toast = useToast();
  const others = members.filter((m) => m.id !== me?.id);
  const [requestId] = useState(() => crypto.randomUUID());
  const [other, setOther] = useState(state.otherMemberId ?? others[0]?.id ?? "");
  const [amount, setAmount] = useState(state.amountCents ? (state.amountCents / 100).toFixed(2) : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = COPY[state.mode];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cents = parseMoneyToCents(amount);
    if (!cents || cents <= 0) return setError("Enter a valid amount.");
    if (!other) return setError("Choose a person.");
    setBusy(true); setError(null);
    try {
      if (state.mode === "paid") {
        await rpc("record_offline_payment", { p_trip: trip.id, p_to_member: other, p_amount_cents: cents, p_expense_id: state.expenseId ?? null, p_note: note, p_client_request_id: requestId });
        toast("Payment recorded. Waiting for them to confirm.");
      } else if (state.mode === "received") {
        await rpc("record_received_payment", { p_trip: trip.id, p_from_member: other, p_amount_cents: cents, p_expense_id: state.expenseId ?? null, p_note: note, p_client_request_id: requestId });
        toast("Payment confirmed");
      } else {
        await rpc("create_payment_request", { p_trip: trip.id, p_payer_member: other, p_amount_cents: cents, p_expense_id: state.expenseId ?? null, p_message: note });
        toast("Request sent");
      }
      onDone?.();
      onClose();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={c.title}>
      <form onSubmit={submit} className="space-y-4">
        {state.expenseLabel && <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">For: <b>{state.expenseLabel}</b></p>}
        <div>
          <label className="label" htmlFor="pm-who">{c.who}</label>
          <select id="pm-who" className="input" value={other} onChange={(e) => setOther(e.target.value)}>
            {others.map((m) => <option key={m.id} value={m.id}>{m.display_name}{!m.user_id ? " (hasn't joined yet)" : ""}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pm-amt">Amount ({trip.currency})</label>
          <input id="pm-amt" className="input text-lg font-bold" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          {state.amountCents ? <p className="mt-1 text-xs text-slate-500">Suggested: {formatMoney(state.amountCents, trip.currency)}</p> : null}
        </div>
        {state.mode === "paid" && <PayApps member={others.find((m) => m.id === other)} cents={parseMoneyToCents(amount) ?? 0} trip={trip} label={state.expenseLabel} />}
        <div>
          <label className="label" htmlFor="pm-note">{state.mode === "request" ? "Message" : "Note"} <span className="font-normal text-slate-400">(optional)</span></label>
          <input id="pm-note" className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={state.mode === "paid" ? "e.g. Sent with PayPal" : ""} />
        </div>
        <p className="text-xs text-slate-500">{c.help}</p>
        {error && <ErrorBox message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className={state.mode === "received" ? "btn-green" : "btn-primary"} disabled={busy}>{busy && <Spinner />} {c.button}</button>
        </div>
      </form>
    </Modal>
  );
}

function PayApps({ member, cents, trip, label }: { member?: Member; cents: number; trip: Trip; label?: string }) {
  if (!member) return null;
  const links = payLinks(member, cents, trip.currency, `TripSplit: ${label ?? trip.name}`);
  if (!links.length) return <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">{member.display_name} hasn't added Venmo, Cash App or PayPal on the Payments page yet.</p>;
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <div className="text-xs font-semibold text-slate-600">Send it with</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {links.map((l) => (
          <a key={l.app} href={l.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold text-white" style={{ background: l.color }}>
            {l.label} <ExternalLink size={13} />
          </a>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">This opens the app with the amount filled in. TripSplit can't see the transfer, so come back and tap <b>Record payment</b>. {member.display_name} then confirms they got it.</p>
    </div>
  );
}
